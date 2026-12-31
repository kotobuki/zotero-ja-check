// 書き込む前の値の控え。書き込みの前に必ず保存し、元に戻すときに使う
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

export function createHistory(dir) {
  const file = (id) => path.join(dir, `${id}.json`)
  const save = async (h) => {
    await mkdir(dir, { recursive: true })
    await writeFile(`${file(h.id)}.tmp`, JSON.stringify(h, null, 2), { mode: 0o600 })
    await rename(`${file(h.id)}.tmp`, file(h.id))
  }
  const get = async (id) => {
    if (!/^[\w-]+$/.test(String(id))) throw new Error('控えを特定できません')
    return JSON.parse(await readFile(file(id), 'utf8'))
  }
  return {
    save, get,
    async start(items) {
      const now = new Date()
      const h = { id: `${now.toISOString().replace(/\D/g, '').slice(0, 17)}`, at: now.toISOString(), items }
      await save(h)
      return h
    },
    async list() {
      let names = []
      try { names = (await readdir(dir)).filter((f) => /^\d+\.json$/.test(f)).sort().reverse() } catch (e) { if (e.code !== 'ENOENT') throw e }
      const out = []
      for (const n of names.slice(0, 20)) { try { out.push(await get(n.slice(0, -5))) } catch { /* 壊れた控えは一覧に出さない */ } }
      return out
    },
  }
}
