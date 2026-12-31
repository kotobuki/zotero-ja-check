// 読みの辞書（UniDic）。初回だけダウンロードし、内容が想定どおりか確かめてから展開する
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { unzipSync } from 'fflate'

const VERSION = '5.3.0'
const URL_ = `https://github.com/lindera/lindera/releases/download/v${VERSION}/lindera-unidic-${VERSION}.zip`
const SHA256 = 'ce2874908c9897259173432e1b3aa0ef959d96a7826000e862c207bca1ae9120'

export async function ensureDictionary(home, log = () => {}) {
  const dir = path.join(home, `unidic-${VERSION}`)
  const inner = path.join(dir, 'lindera-unidic')
  if (existsSync(path.join(inner, 'metadata.json'))) return inner
  log('読みの辞書をダウンロードしています（約46MB、初回だけ）…')
  const res = await fetch(URL_)
  if (!res.ok) throw new Error(`辞書をダウンロードできませんでした（HTTP ${res.status}）`)
  const zip = Buffer.from(await res.arrayBuffer())
  if (createHash('sha256').update(zip).digest('hex') !== SHA256) throw new Error('ダウンロードした辞書の内容が、想定と違います')
  const tmp = `${dir}.tmp`
  await rm(tmp, { recursive: true, force: true })
  for (const [name, data] of Object.entries(unzipSync(zip))) {
    const file = path.join(tmp, name)
    if (!file.startsWith(tmp + path.sep) || name.endsWith('/')) continue
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, data)
  }
  await rename(tmp, dir)
  return inner
}
