// Zoteroの公式のローカルAPIで、文献を読み書きする
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const API = 'http://localhost:23119/api'
const APP = '和文文献の点検ツール（zotero-ja-check）'
const BATCH = 50 // Zoteroが1回に受け付ける上限
const NOT_ITEMS = new Set(['attachment', 'note', 'annotation'])
export const toData = (json) => json.map((i) => i.data || i).filter((d) => !NOT_ITEMS.has(d.itemType))

// Zoteroは欄の前後の空白を除いて保存するので、それをそろえて比べる
const text = (v) => String(v ?? '').trim().normalize()
export const canon = (field, v) => (field === 'creators'
  ? JSON.stringify((v || []).map((c) => [c.creatorType, text(c.name), text(c.lastName), text(c.firstName)]))
  : text(v))
export const same = (field, a, b) => canon(field, a) === canon(field, b)

// Zoteroは書き込みのとき、「その他」欄の Original Date: などを専用の欄へ自動で移す。
// 画面に示したとおりに保存するため、空の欄を「空」と明示して送り、移動を防ぐ
export function payload(data, fields, valid) {
  const blank = Object.fromEntries(valid.filter((f) => f !== 'extra' && !data[f]).map((f) => [f, '']))
  return { ...blank, ...fields, key: data.key, version: data.version }
}
// 「その他」欄に type: があると、書き込みのときに文献の種類が変わってしまう
export const changesType = (extra) => /^\s*(\{:)?\s*type\s*:/im.test(extra || '')

export function createZotero({ base = API, keyFile = null } = {}) {
  let server = null // 読み込んだZoteroの識別番号。別のZoteroに書き込まないために使う
  let key = null
  const validFields = {}

  async function request(url, { method = 'GET', headers = {}, body } = {}) {
    try {
      return await fetch(`${base}${url}`, { method, headers: { 'Zotero-API-Version': '3', ...(server && method !== 'GET' ? { 'Zotero-Server-ID': server } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) })
    } catch (e) {
      if (e.cause?.code === 'ECONNREFUSED' || method === 'GET') throw new Error('Zoteroに接続できません。Zoteroを起動してから、もう一度試してください。')
      throw new Error('Zoteroからの返事が途中で途切れました。「Zoteroから読み直す」で、今の内容を確かめてください。')
    }
  }
  async function load() {
    const res = await request('/users/0/items/top?format=json')
    if (res.status === 403) throw new Error('Zoteroが接続を許可していません。Zoteroの設定の「詳細（Advanced）」で「Allow other applications on this computer to communicate with Zotero」にあたる項目を有効にしてください。')
    if (!res.ok) throw new Error(`Zoteroから文献を読めませんでした（HTTP ${res.status}）。`)
    server = res.headers.get('Zotero-Server-ID')
    return toData(await res.json())
  }
  async function authorize() {
    const res = await request('/local/authorize', { method: 'POST', body: { appName: APP } })
    if (res.status === 403) throw new Error('Zoteroで許可されなかったため、書き込みを止めました。')
    if (res.status === 429) throw new Error('許可の確認が短い時間に続いたため、Zoteroが受け付けていません。1分ほど待ってから試してください。')
    if (!res.ok) throw new Error(`Zoteroの許可を得られませんでした（HTTP ${res.status}）。`)
    const r = await res.json()
    key = r.key
    if (r.remember && keyFile) {
      await mkdir(path.dirname(keyFile), { recursive: true })
      await writeFile(keyFile, JSON.stringify({ server, key }), { mode: 0o600 }); await chmod(keyFile, 0o600)
    }
  }
  async function post(body) {
    if (!key && keyFile) { try { const k = JSON.parse(await readFile(keyFile, 'utf8')); if (k.server === server) key = k.key } catch { /* 保存した許可がない */ } }
    for (let i = 0; i < 2; i++) {
      if (!key) await authorize()
      const res = await request('/users/0/items', { method: 'POST', headers: { 'Zotero-API-Key': key }, body })
      if (res.status !== 401) return res
      key = null // 1回だけの許可を使い終えたか、Zotero側で取り消された
      if (keyFile) await rm(keyFile, { force: true })
    }
    throw new Error('Zoteroの許可を確かめられませんでした。もう一度試してください。')
  }
  async function fieldsOf(type) {
    if (!validFields[type]) {
      const res = await request(`/itemTypeFields?itemType=${encodeURIComponent(type)}`)
      if (!res.ok) throw new Error(`Zoteroから欄の一覧を読めませんでした（HTTP ${res.status}）。`)
      validFields[type] = (await res.json()).map((f) => f.field)
    }
    return validFields[type]
  }
  // list: [{ data: 今の文献, fields: { 欄: 新しい値 } }]　結果は1件ずつ { key, status, data, message }
  async function update(list) {
    if (!server) throw new Error('このZoteroは、ほかのアプリからの書き込みに対応していません。Zotero 10以降に更新してください。')
    const out = []
    for (let at = 0; at < list.length; at += BATCH) {
      const part = list.slice(at, at + BATCH)
      try {
        const body = []
        for (const { data, fields } of part) body.push(payload(data, fields, await fieldsOf(data.itemType)))
        const res = await post(body)
        if (res.status === 412) throw new Error('点検したときと別のZoteroにつながっています。「Zoteroから読み直す」を押してください。')
        if (!res.ok) throw new Error(`Zoteroに書き込めませんでした（HTTP ${res.status}：${(await res.text()).slice(0, 200)}）。`)
        const r = await res.json()
        part.forEach(({ data, fields }, i) => {
          const saved = r.successful?.[i]?.data
          if (saved) {
            const all = { ...data, ...fields }
            const odd = [...new Set([...Object.keys(all), ...Object.keys(saved)])].filter((f) => !['version', 'dateModified', 'dateAdded', 'relations', 'collections', 'tags'].includes(f) && !same(f, all[f], saved[f]))
            out.push({ key: data.key, status: odd.length ? 'differs' : 'written', data: saved, message: odd.length ? `Zoteroが、送った内容と違う形で保存しました（${odd.join('、')}）。Zoteroの画面で確かめてください。` : '' })
          } else if (r.unchanged?.[i]) out.push({ key: data.key, status: 'unchanged', data: { ...data, ...fields }, message: '' })
          else {
            const f = r.failed?.[i]
            out.push({ key: data.key, status: 'failed', message: f?.code === 412 ? '点検した後にZoteroで変更されていたため、書き込みませんでした。読み直してから試してください。' : `書き込めませんでした（${f?.message || '理由は不明です'}）。` })
          }
        })
      } catch (e) {
        // ここまでに書き込んだ分の結果を失わないよう、残りを失敗として返す
        for (const { data } of list.slice(at)) out.push({ key: data.key, status: 'failed', message: e.message })
        break
      }
    }
    return out
  }
  return { load, update, writable: () => !!server }
}

// 見本用。ファイルの文献を読み、書き込みはこのプログラムの中だけで行う
export function createDemo(json) {
  const items = toData(structuredClone(json))
  return {
    demo: true,
    writable: () => true,
    load: async () => structuredClone(items),
    update: async (list) => list.map(({ data, fields }) => {
      const d = items.find((x) => x.key === data.key)
      Object.assign(d, structuredClone(fields), { version: (d.version || 0) + 1 })
      return { key: d.key, status: 'written', data: structuredClone(d), message: '' }
    }),
  }
}
