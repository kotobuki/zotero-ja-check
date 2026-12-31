#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { ensureDictionary } from './dictionary.js'
import { startServer } from './server.js'
import { createDemo, createZotero } from './zotero.js'

const HELP = `使い方: npm start -- [オプション]

  --input <file>      Zoteroの代わりに、JSONファイルの文献を点検する（書き込みは試すだけで、保存しない）
  --readings <file>   確認済みの読みを保存する場所
  --port <番号>       画面を開くポート（省略すると空いている番号）
  --no-dictionary     辞書を使わない（読みは手で入力する）
  --no-open           ブラウザーを自動で開かない`

try {
  const { values: o } = parseArgs({ options: { input: { type: 'string' }, readings: { type: 'string' }, port: { type: 'string' }, 'no-dictionary': { type: 'boolean' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean' } } })
  if (o.help) { console.log(HELP); process.exit(0) }
  const home = path.join(homedir(), '.zotero-ja-check')
  let reader = null
  if (!o['no-dictionary']) {
    try { reader = (await import('./readings.js')).createReader(await ensureDictionary(home, console.log)) }
    catch (e) { console.error(`読みの候補は出ません。読みは手で入力できます。\n  理由: ${e.message}`) }
  }
  // 見本の書き込みの控えは、本物の控えと混ざらないように一時フォルダーへ置く
  const zotero = o.input ? createDemo(JSON.parse(await readFile(o.input, 'utf8'))) : createZotero({ keyFile: path.join(home, 'zotero-key.json') })
  const historyDir = o.input ? await mkdtemp(path.join(tmpdir(), 'zotero-ja-check-')) : path.join(home, 'history')
  const { url } = await startServer({ zotero, historyDir, reader, readingsFile: o.readings || path.join(home, 'readings.json'), port: Number(o.port || 0) })
  console.log(`\n次のアドレスをブラウザーで開いてください。終了するには Ctrl+C を押します。\n\n  ${url}\n`)
  if (!o['no-open'] && process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore' }).on('error', () => {})
} catch (e) { console.error(e.message); process.exit(1) }
