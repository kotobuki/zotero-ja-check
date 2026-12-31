import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { checkAll, splitKana } from './rules.js'
import { createHistory } from './history.js'
import { changesType, same } from './zotero.js'
import { isReading, toHiragana, toLatin } from './kana.js'

const PUBLIC = path.join(import.meta.dirname, '../public')
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] }

export async function startServer({ zotero, reader, readingsFile, historyDir, port = 0 }) {
  const token = randomBytes(18).toString('base64url')
  const history = createHistory(historyDir)
  const load = () => zotero.load()
  let items = null
  let busy = false
  let readings = {}
  const edits = {} // 利用者が書き換えた案 { 文献のキー: { 行のID: { base, value, share } } }　終了すると消える
  try { readings = JSON.parse(await readFile(readingsFile, 'utf8')) } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`確認済みの読みのファイルを読めません：${readingsFile}（${e.message}）`)
  }
  const namesFile = readingsFile.replace(/(\.json)?$/, '-names.json')
  let names = {}
  try { names = JSON.parse(await readFile(namesFile, 'utf8')) } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`確認済みの名前のファイルを読めません：${namesFile}（${e.message}）`)
  }
  const store = async (file, value) => {
    await mkdir(path.dirname(path.resolve(file)), { recursive: true })
    await writeFile(`${file}.tmp`, JSON.stringify(value, null, 2))
    await rename(`${file}.tmp`, file)
  }
  const save = () => store(readingsFile, readings)
  const report = async (styles) => {
    const r = checkAll(items, { styles, readings, names, edits })
    for (const a of r.authors) {
      const c = reader ? reader(a.key) : { family: [], given: [] }
      for (const u of a.used) { const [f, g] = u.split(' '); c.family = [...new Set([f, ...c.family])]; c.given = [...new Set([g, ...c.given])] }
      Object.assign(a, { family: c.family, given: c.given })
    }
    const past = (await history.list()).map((h) => ({ id: h.id, at: h.at, items: h.items.map((i) => ({ key: i.key, title: i.title, status: i.status, message: i.message || '' })) }))
    const results = r.results.map(({ next, ...x }) => x)
    return { ...r, results, history: past, demo: !!zotero.demo, writable: zotero.writable(), dictionary: !!reader, names: Object.entries(names).map(([name, v]) => ({ name, ...v })), confirmed: Object.entries(readings).map(([key, v]) => ({ key, ...v })) }
  }
  // 書き込みや取り消しが重ならないようにする
  const alone = (f) => async (b) => {
    if (busy) throw new Error('前の処理が終わっていません。Zoteroに許可の画面が出ていないか確かめてください。')
    busy = true
    try { return await f(b) } finally { busy = false }
  }
  const keep = (results) => { for (const r of results) if (r.data) { const i = items.findIndex((d) => d.key === r.key); if (i >= 0) items[i] = r.data } }
  const pick = (d, fields) => Object.fromEntries(Object.keys(fields).map((f) => [f, d[f] ?? (f === 'creators' ? [] : '')]))
  const api = {
    // selected: [{ key, changes }]　画面で見せた案と、今の案が同じ文献だけを書き込む
    write: alone(async (b) => {
      if (!items) throw new Error('先に文献を読み込んでください')
      if (!zotero.writable()) throw new Error('このZoteroは、ほかのアプリからの書き込みに対応していません。Zotero 10以降に更新してください。')
      const now = new Map(checkAll(items, { styles: b.styles || {}, readings, names, edits }).results.map((r) => [r.key, r]))
      const list = []; const skipped = []
      for (const { key, changes } of b.selected || []) {
        const data = items.find((d) => d.key === key); const r = now.get(key)
        const refuse = (message) => skipped.push({ key, title: data?.title || key, status: 'failed', message })
        if (!r?.changes.length || JSON.stringify(r.changes) !== JSON.stringify(changes)) refuse('確認した案と今の案が違うため、書き込みませんでした。')
        else if (changesType(data.extra)) refuse('「その他」欄に type: の行があり、書き込むと文献の種類が変わるため、書き込みませんでした。Zoteroの画面で直してください。')
        else list.push({ data, title: data.title, fields: Object.fromEntries(r.changes.map((c) => [c.field, r.next[c.field]])) })
      }
      let results = []
      if (list.length) {
        const h = await history.start(list.map((x) => ({ key: x.data.key, title: x.title, before: pick(x.data, x.fields), after: x.fields, status: 'pending' })))
        results = await zotero.update(list)
        for (const r of results) Object.assign(h.items.find((i) => i.key === r.key), { status: r.status, message: r.message, ...(r.data ? { after: pick(r.data, h.items.find((i) => i.key === r.key).after) } : {}) })
        await history.save(h); keep(results)
      }
      const title = (k) => list.find((x) => x.data.key === k)?.title
      return { ...(await report(b.styles || {})), done: [...results.map(({ key, status, message }) => ({ key, title: title(key), status, message })), ...skipped] }
    }),
    undo: alone(async (b) => {
      const h = await history.get(b.id)
      items = await load()
      const list = []; const done = []
      for (const i of h.items) {
        if (!['written', 'differs', 'pending', 'failed'].includes(i.status)) continue
        const data = items.find((d) => d.key === i.key)
        const is = (v) => data && Object.keys(v).every((f) => same(f, data[f], v[f]))
        // 途中で途切れた書き込みは結果がわからないので、今の値で判断する
        if (is(i.after)) list.push({ data, fields: i.before })
        else if (i.status === 'failed') continue
        else if (is(i.before)) { i.status = 'undone'; done.push({ key: i.key, title: i.title, status: 'undone', message: 'すでに元の値です。' }) }
        else done.push({ key: i.key, title: i.title, status: 'failed', message: data ? '書き込んだ後に変更されているため、戻しませんでした。' : 'Zoteroに見つかりません。' })
      }
      const results = list.length ? await zotero.update(list) : []
      for (const r of results) {
        const i = h.items.find((x) => x.key === r.key); const ok = r.status !== 'failed'
        if (ok) Object.assign(i, { status: 'undone', message: r.message })
        done.push({ key: r.key, title: i.title, status: ok ? 'undone' : 'failed', message: r.message })
      }
      await history.save(h); keep(results)
      return { ...(await report(b.styles || {})), done }
    }),
    check: async (b) => { if (!items || b.reload) items = await load(); return report(b.styles || {}) },
    latin: async (b) => ({ latin: [b.family, b.given].map((s) => toLatin(s || '')).filter(Boolean).join(' || ') }),
    // list: [{ key, family, given, latin }]　1人でも誤りがあれば、どの読みも保存しない
    confirm: async (b) => {
      const clean = (s) => toHiragana(s || '').replace(/[\s　]/g, '')
      const added = {}
      for (const x of b.list || [b]) {
        const [f, g] = String(x.key).split('|')
        if (!f || g === undefined) throw new Error('著者を特定できません')
        if (!isReading(x.family) || (g && !isReading(x.given)) || /[|、，,;；・]/.test(`${x.family}${x.given || ''}`)) throw new Error(`${f}${g}の読みは、姓と名をそれぞれひらがなで入力してください`)
        added[x.key] = { family: clean(x.family), given: clean(x.given), ...(x.latin ? { latin: String(x.latin).trim() } : {}) }
      }
      readings = { ...readings, ...added }
      await save(); return report(b.styles || {})
    },
    // 1つの欄に入った名前の確定。同じ名前のすべての文献に使う
    name: async (b) => {
      const name = String(b.name || ''); const family = String(b.family || '').trim(); const given = String(b.given || '').trim()
      if (!name) throw new Error('名前を特定できません')
      if (!b.single && (!family || !given)) throw new Error('姓と名の両方を入力してください。分けない名前なら「1つの欄のまま」を押してください')
      names = { ...names, [name]: b.single ? { single: true } : { family, given } }
      await store(namesFile, names); return report(b.styles || {})
    },
    // 修正案の1行を書き換える。value を空にすると、その行は加えない（変えない）
    edit: async (b) => {
      const r = (await report(b.styles || {})).results.find((x) => x.key === b.key)
      const e = r?.rows.flatMap((x) => x.edit || []).find((x) => x.id === b.id)
      if (!e) throw new Error('この修正案は、もう変わっています。画面を読み直してください。')
      const clean = (v) => String(v ?? '').replace(/[\s　]+/g, ' ').trim()
      let value
      if ('family' in e) {
        value = { family: clean(b.family), given: clean(b.given) }
        if (!value.family || !value.given) throw new Error('姓と名の両方を入力してください')
      } else {
        value = clean(b.value)
        if (!value && !e.blank) throw new Error('この項目は空にできません')
        if (value && e.id === 'language' && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(value)) throw new Error('言語は、ja、en、fr のような記号で入力してください')
        if (value && String(e.value).includes('||') && !value.includes('||')) throw new Error('姓と名の間を、半角の「||」で区切ってください')
        if (e.id === 'extra:name-kana:0' && (!isReading(value) || value.split('||').length !== String(e.value).split('||').length || !splitKana(value, splitKana(e.value)?.length))) throw new Error('姓と名の間は「||」、人と人の間は「、」で区切り、今の案と同じ人数分の読みを入力してください')
      }
      edits[b.key] = { ...edits[b.key], [e.id]: { base: e.auto, value, share: r.share[e.id] } }
      return report(b.styles || {})
    },
    unedit: async (b) => { delete edits[b.key]; return report(b.styles || {}) },
    unname: async (b) => { const { [b.name]: _, ...rest } = names; names = rest; await store(namesFile, names); return report(b.styles || {}) },
    forget: async (b) => { const { [b.key]: _, ...rest } = readings; readings = rest; await save(); return report(b.styles || {}) },
  }
  const server = createServer(async (req, res) => {
    const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'" }); res.end(body) }
    const json = (code, v) => send(code, 'application/json', JSON.stringify(v))
    try {
      // ほかのウェブサイトから文献データを読まれないようにする
      if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '')) return json(403, { error: '許可されていない接続です' })
      const { pathname } = new URL(req.url, 'http://localhost')
      if (req.method === 'GET' && FILES[pathname]) return send(200, FILES[pathname][1], await readFile(path.join(PUBLIC, FILES[pathname][0])))
      const name = pathname.match(/^\/api\/(\w+)$/)?.[1]
      if (req.method !== 'POST' || !Object.hasOwn(api, name || '')) return json(404, { error: '見つかりません' })
      const given = Buffer.from(String(req.headers['x-token'] || '')); const want = Buffer.from(token)
      if (given.length !== want.length || !timingSafeEqual(given, want)) return json(403, { error: 'ターミナルに表示されたアドレスから開き直してください' })
      let body = ''
      for await (const c of req) { body += c; if (body.length > 2e7) return json(413, { error: '送信内容が大きすぎます' }) }
      json(200, await api[name](JSON.parse(body || '{}')))
    } catch (e) { json(500, { error: e.message }) }
  })
  await new Promise((ok, ng) => { server.once('error', ng); server.listen(port, '127.0.0.1', ok) })
  return { server, token, url: `http://127.0.0.1:${server.address().port}/#${token}` }
}
