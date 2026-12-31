// リリースに添付するZIPと、説明の文を dist/ に作る。ZIPにはコミット済みのファイルだけが入る
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const section = readFileSync('CHANGELOG.md', 'utf8').split(/^## /m).find((s) => s.startsWith(`${version} `) || s.startsWith(`${version}\n`))
if (!section) throw new Error(`CHANGELOG.md に ${version} の項目がありません`)
rmSync('dist', { recursive: true, force: true })
mkdirSync('dist')
writeFileSync('dist/notes.md', `${section.split('\n').slice(1).join('\n').trim()}\n`)
execFileSync('git', ['archive', '--prefix=zotero-ja-check/', '-o', `dist/zotero-ja-check-${version}.zip`, 'HEAD'])
console.log(`dist/zotero-ja-check-${version}.zip`)
