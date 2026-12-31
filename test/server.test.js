import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startServer } from '../src/server.js'
import { createDemo, createZotero } from '../src/zotero.js'

const demo = JSON.parse(await readFile(new URL('demo-items.json', import.meta.url)))
const listen = (h) => new Promise((ok) => { const s = createServer(h).listen(0, '127.0.0.1', () => ok([s, `http://127.0.0.1:${s.address().port}`])) })

test('点検では、読み取りの要求だけを送る', async (t) => {
  const seen = []
  const [s, base] = await listen((q, r) => { seen.push(`${q.method} ${q.url}`); r.end(JSON.stringify([...demo, { data: { itemType: 'note' } }])) })
  t.after(() => s.close())
  assert.equal((await createZotero({ base }).load()).length, demo.length)
  assert.deepEqual(seen, ['GET /users/0/items/top?format=json'])
})
test('接続できない理由を伝える', async (t) => {
  const [s, base] = await listen((q, r) => { r.statusCode = 403; r.end() })
  t.after(() => s.close())
  await assert.rejects(createZotero({ base }).load(), /許可していません/)
  await assert.rejects(createZotero({ base: 'http://127.0.0.1:1' }).load(), /起動/)
})
test('画面の接続口：合言葉を確かめ、読みを保存する', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'zjc-'))
  const file = path.join(dir, 'sub', 'readings.json')
  const { server, token, url } = await startServer({ zotero: createDemo(demo), readingsFile: file, historyDir: path.join(dir, 'h') })
  t.after(() => server.close())
  const base = url.split('/#')[0]
  const post = (name, body, tk = token) => fetch(`${base}/api/${name}`, { method: 'POST', headers: { 'X-Token': tk }, body: JSON.stringify(body) })
  assert.equal((await post('check', {}, 'x')).status, 403)
  const host = await new Promise((ok) => request(`${base}/`, { headers: { Host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode) }).end())
  assert.equal(host, 403)
  assert.equal((await (await post('check', {})).json()).authors[0].key, '青木|花子')
  assert.equal((await post('confirm', { key: '青木|花子', family: '青木', given: 'はなこ' })).status, 500)
  assert.equal((await post('confirm', { key: '青木|花子', family: 'あおき||', given: 'はなこ' })).status, 500)
  // 1人でも誤りがあれば、どの読みも保存しない
  assert.equal((await post('confirm', { list: [{ key: '青木|花子', family: 'あおき', given: 'はなこ' }, { key: '佐藤|次郎', family: '', given: 'じろう' }] })).status, 500)
  assert.equal((await (await post('check', {})).json()).confirmed.length, 0)
  assert.equal((await (await post('latin', { family: 'あおき', given: 'はなこ' })).json()).latin, 'Aoki || Hanako')
  const r = await (await post('confirm', { key: '青木|花子', family: 'アオキ', given: 'はなこ' })).json()
  assert.ok(!r.authors.some((a) => a.key === '青木|花子'))
  assert.deepEqual(JSON.parse(await readFile(file)), { '青木|花子': { family: 'あおき', given: 'はなこ' } })
})

// Zoteroの書き込みの受け口をまねたもの。許可、版の照合、1回だけの鍵を再現する
async function fakeZotero(t, { remember = false, deny = false, server = 'S1' } = {}) {
  const items = new Map(demo.map((i) => [i.key, structuredClone({ ...i.data, version: 1 })]))
  const s = { items, asked: 0, posts: [], keys: new Map(), server, cut: false }
  const [h, base] = await listen(async (q, r) => {
    let b = ''; for await (const c of q) b += c
    const send = (code, v) => { r.writeHead(code, s.server ? { 'Zotero-Server-ID': s.server } : {}); r.end(typeof v === 'string' ? v : JSON.stringify(v)) }
    if (q.url.startsWith('/itemTypeFields')) return send(200, ['title', 'date', 'originalDate', 'extra', 'language'].map((field) => ({ field })))
    if (q.method === 'GET') return send(200, [...items.values()].map((data) => ({ key: data.key, data })))
    if (q.headers['zotero-server-id'] !== s.server) return send(412, 'server')
    if (q.url === '/local/authorize') { s.asked++; if (deny) return send(403, { denied: true }); const key = `k${s.asked}`; s.keys.set(key, remember); return send(200, { key, remember }) }
    const key = q.headers['zotero-api-key']
    if (!s.keys.has(key)) return send(401, 'key')
    if (!s.keys.get(key)) s.keys.delete(key)
    const list = JSON.parse(b); s.posts.push(list)
    assert.ok(list.length <= 50)
    const out = { successful: {}, unchanged: {}, failed: {} }
    list.forEach((e, i) => {
      const d = items.get(e.key)
      if (d.version !== e.version) { out.failed[i] = { key: e.key, code: 412, message: 'version' }; return }
      Object.assign(d, e, { version: d.version + 1 })
      for (const f of Object.keys(d)) if (d[f] === '') delete d[f]
      out.successful[i] = { key: d.key, data: structuredClone(d) }
    })
    if (s.cut) { s.cut = false; return r.destroy() }
    send(200, out)
  })
  t.after(() => h.close())
  const dir = await mkdtemp(path.join(tmpdir(), 'zjc-'))
  const { server: app, token, url } = await startServer({ zotero: createZotero({ base, keyFile: path.join(dir, 'key.json') }), readingsFile: path.join(dir, 'r.json'), historyDir: path.join(dir, 'h') })
  t.after(() => app.close())
  const call = async (name, body = {}) => { const r = await fetch(`${url.split('/#')[0]}/api/${name}`, { method: 'POST', headers: { 'X-Token': token }, body: JSON.stringify(body) }); const v = await r.json(); if (!r.ok) throw new Error(v.error); return v }
  return Object.assign(s, { call, dir, pick: (r, n = 99) => r.results.filter((x) => x.changes.length).slice(0, n).map(({ key, changes }) => ({ key, changes })) })
}
const plain = (m) => JSON.stringify([...m.values()].map(({ version, ...d }) => Object.entries(d).filter(([, v]) => v !== '').sort()))

test('選んだ文献だけを書き込み、元に戻せる', async (t) => {
  const z = await fakeZotero(t)
  const before = plain(z.items)
  const sel = z.pick(await z.call('check'), 2)
  const r = await z.call('write', { selected: sel })
  assert.deepEqual(r.done.map((d) => d.status), ['written', 'written'])
  assert.deepEqual(z.posts[0].map((e) => e.key), sel.map((x) => x.key))
  assert.ok(z.posts[0].every((e) => e.originalDate === '' && e.version === 1))
  assert.ok(!r.results.filter((x) => sel.some((s) => s.key === x.key)).some((x) => x.changes.length))
  const u = await z.call('undo', { id: r.history[0].id })
  assert.deepEqual(u.done.map((d) => d.status), ['undone', 'undone'])
  assert.equal(plain(z.items), before)
  assert.equal(z.asked, 2)
})
test('控えを保存してから書き込み、許可されなければ何も変えない', async (t) => {
  const z = await fakeZotero(t, { deny: true })
  const before = plain(z.items)
  const r = await z.call('write', { selected: z.pick(await z.call('check')) })
  assert.ok(r.done.every((d) => d.status === 'failed' && /許可されなかった/.test(d.message)))
  assert.equal(plain(z.items), before)
  assert.equal((await readdir(path.join(z.dir, 'h'))).length, 1)
})
test('点検後や書き込み後にZoteroで変わった文献には触れない', async (t) => {
  const z = await fakeZotero(t, { remember: true })
  const sel = z.pick(await z.call('check'), 2)
  const first = z.items.get(sel[0].key); first.version++; first.date = '1999'
  const r = await z.call('write', { selected: sel })
  assert.deepEqual(r.done.map((d) => d.status), ['failed', 'written'])
  const second = z.items.get(sel[1].key); second.version++; second.extra = '手で直した'; second.language = 'fr'; second.creators = []; second.pages = '9'
  const u = await z.call('undo', { id: r.history[0].id })
  assert.deepEqual(u.done.map((d) => d.status), ['failed'])
  assert.equal(second.extra, '手で直した')
  assert.equal(z.asked, 1)
})
test('見せた案と違う案、文献の種類が変わる文献は書き込まない', async (t) => {
  const z = await fakeZotero(t)
  z.items.get('DEMO0004').extra += '\ntype: thesis'
  const sel = z.pick(await z.call('check'))
  const type = sel.find((x) => x.key === 'DEMO0004'); const other = sel.find((x) => x.key !== 'DEMO0004'); other.changes[0].after += 'x'
  const r = await z.call('write', { selected: [type, other] })
  assert.ok(r.done.length === 2 && r.done.every((d) => d.status === 'failed'))
  assert.equal(z.posts.length, 0)
})
test('返事が途切れても、書き込まれた分は元に戻せる', async (t) => {
  const z = await fakeZotero(t)
  const before = plain(z.items)
  const sel = z.pick(await z.call('check'), 1); z.cut = true
  const r = await z.call('write', { selected: sel })
  assert.match(r.done[0].message, /途切れました/)
  assert.notEqual(plain(z.items), before)
  await z.call('undo', { id: r.history[0].id })
  assert.equal(plain(z.items), before)
})
test('50件を超えたら分け、古いZoteroと別のZoteroには書き込まない', async (t) => {
  const z = await fakeZotero(t, { remember: true })
  for (let i = 0; i < 60; i++) { const key = `MANY${1000 + i}`; z.items.set(key, { ...structuredClone(demo[7].data), extra: 'name-kana: さとう じろう', key, version: 1 }) }
  const r = await z.call('write', { selected: z.pick(await z.call('check')) })
  assert.ok(r.done.every((d) => d.status === 'written') && z.posts.length === 2)
  z.server = 'S2'
  assert.match((await z.call('undo', { id: r.history[0].id })).done[0].message || '', /^$/)
  const old = await fakeZotero(t, { server: '' })
  const c = await old.call('check')
  assert.equal(c.writable, false)
  await assert.rejects(old.call('write', { selected: old.pick(c) }), /Zotero 10以降/)
})
test('名前の確定を保存し、取り消せる', async (t) => {
  const z = await fakeZotero(t)
  const find = (r) => r.results.find((x) => x.key === 'DEMO0017')
  assert.equal(find(await z.call('check')).changes.length, 0)
  await assert.rejects(z.call('name', { name: '高橋三郎', family: '高橋' }), /両方/)
  const r = await z.call('name', { name: '高橋三郎', family: '高橋', given: '三郎' })
  await z.call('write', { selected: [{ key: 'DEMO0017', changes: find(r).changes }] })
  assert.deepEqual(z.items.get('DEMO0017').creators, [{ creatorType: 'author', lastName: '高橋', firstName: '三郎' }])
  assert.deepEqual(JSON.parse(await readFile(path.join(z.dir, 'r-names.json'))), { 高橋三郎: { family: '高橋', given: '三郎' } })
  assert.deepEqual((await z.call('unname', { name: '高橋三郎' })).names, [])
})
test('足りない読みを全員分まとめて確定し、書き込む', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'zjc-'))
  const item = { data: { key: 'K1', version: 1, itemType: 'book', title: '架空の三人', date: '2020', publisher: '架空書店', language: 'ja', extra: 'name-kana: あおき, はなこ', creators: [['青木', '花子'], ['佐藤', '次郎'], ['鈴木', '一郎']].map(([lastName, firstName]) => ({ creatorType: 'editor', lastName, firstName })) } }
  const { server, token, url } = await startServer({ zotero: createDemo([item]), readingsFile: path.join(dir, 'r.json'), historyDir: path.join(dir, 'h') })
  t.after(() => server.close())
  const post = async (name, body = {}) => (await fetch(`${url.split('/#')[0]}/api/${name}`, { method: 'POST', headers: { 'X-Token': token }, body: JSON.stringify(body) })).json()
  const read = (await post('check')).results[0].rows.find((x) => x.field === 'extra').read
  assert.deepEqual(read, ['佐藤|次郎', '鈴木|一郎'])
  const r = await post('confirm', { list: [{ key: read[0], family: 'さとう', given: 'じろう' }, { key: read[1], family: 'すずき', given: 'いちろう' }] })
  const { changes } = r.results[0]
  assert.equal(changes[0].after, 'name-kana: あおき || はなこ、さとう || じろう、すずき || いちろう')
  assert.equal((await post('write', { selected: [{ key: 'K1', changes }] })).done[0].status, 'written')
})
test('修正案を項目ごとに書き換え、同じ著者の文献にも使う', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'zjc-'))
  const book = (key, title) => ({ data: { key, version: 1, itemType: 'book', title, date: '2020', publisher: '架空書店', language: 'ja', extra: 'name-kana: ナジ, ペーテル', creators: [{ creatorType: 'author', lastName: 'Nagy', firstName: 'Péter' }] } })
  const { server, token, url } = await startServer({ zotero: createDemo([book('K1', '架空の丘'), book('K2', '架空の谷')]), readingsFile: path.join(dir, 'r.json'), historyDir: path.join(dir, 'h') })
  t.after(() => server.close())
  const styles = { notes: true, apa: true }
  const raw = (name, body = {}) => fetch(`${url.split('/#')[0]}/api/${name}`, { method: 'POST', headers: { 'X-Token': token }, body: JSON.stringify({ styles, ...body }) })
  const post = async (name, body) => (await raw(name, body)).json()
  const extra = (r, i = 0) => r.results[i].changes.find((c) => c.field === 'extra').after
  let r = await post('check')
  assert.match(extra(r), /name-full: ペーテル・ナジ/)
  assert.equal(r.results[0].people, '著者：Nagy Péter'); assert.equal(r.results[0].type, '書籍')
  r = await post('edit', { key: 'K1', id: 'extra:name-full:0', value: 'ナジ・ペーテル' })
  assert.match(extra(r), /name-full: ナジ・ペーテル/); assert.match(extra(r, 1), /name-full: ナジ・ペーテル/)
  assert.deepEqual(r.results.map((x) => x.edited), [1, 0])
  // 2件目で別の案にしても、1件目の案は変わらない
  r = await post('edit', { key: 'K2', id: 'extra:name-full:0', value: 'ナジ＝ペーテル' })
  assert.match(extra(r), /ナジ・ペーテル/); assert.match(extra(r, 1), /ナジ＝ペーテル/)
  r = await post('unedit', { key: 'K2' }); assert.match(extra(r, 1), /ナジ・ペーテル/)
  // 原著者名を書き換えると、そこから作る name-apa も変わる
  r = await post('edit', { key: 'K1', id: 'extra:original-author:0', value: 'Nagy || Zoltán' })
  assert.match(extra(r), /Original Author: Nagy \|\| Zoltán/); assert.match(extra(r), /name-apa: ナジ \|\| Z\./)
  // 著者名を書き換えられる。空にした項目は加えない
  r = await post('edit', { key: 'K1', id: 'creators:0', family: 'ナギ', given: 'ペーテル' })
  assert.match(r.results[0].changes.find((c) => c.field === 'creators').after, /ナギ／ペーテル/)
  r = await post('edit', { key: 'K1', id: 'extra:name-apa:0', value: '' }); assert.doesNotMatch(extra(r), /name-apa/)
  for (const bad of [{ id: 'extra:name-kana:0', value: '' }, { id: 'extra:name-kana:0', value: 'ナジ ペーテル' }, { id: 'extra:name-kana:0', value: 'ナジ || ペーテル、アオキ || ハナコ' }, { id: 'extra:original-author:0', value: 'Péter Nagy' }, { id: 'language', value: '日本語' }, { id: 'creators:0', family: '', given: 'x' }, { id: 'title', value: 'x' }]) assert.equal((await raw('edit', { key: 'K1', ...bad })).status, 500, JSON.stringify(bad))
  const { changes } = r.results[0]
  r = await post('write', { selected: [{ key: 'K1', changes }] })
  assert.equal(r.done[0].status, 'written')
  assert.match((await post('check')).results[1].changes.find((c) => c.field === 'extra').after, /name-full/)
  r = await post('undo', { id: r.history[0].id }); assert.equal(r.done[0].status, 'undone')
})
