// 「その他（Extra）」欄の読み取りと組み立て。知らない行は、内容も順番も変えない
const LOWER = ['name-kana', 'name-full', 'name-latin', 'name-apa', 'editor-role', 'supervisor', 'translation-supervisor',
  'original-container-title', 'original-volume', 'original-issue', 'original-page', 'original-doi']
const ANY_CASE = ['original-author', 'original-title', 'original-date', 'original-publisher', 'editorial-director', 'annote']
const LINE = /^([A-Za-z][\w .-]*?)\s*([:：])(?!\/\/)[ \t　]*(.*)$/

const norm = (key) => key.trim().toLowerCase().replace(/[ _]+/g, '-')

export function parseExtra(text) {
  let head = true
  return String(text || '').split(/\r?\n/).map((raw) => {
    const m = raw.match(LINE)
    if (!m) { head = false; return { raw } }
    const key = norm(m[1])
    const known = LOWER.includes(key) || ANY_CASE.includes(key)
    // 小文字とハイフンの項目は、書き方が違うとスタイルに認識されない
    const readable = head && m[2] === ':' && (!LOWER.includes(key) || m[1] === key)
    return { raw, key, name: m[1], value: m[3].trim(), known, readable }
  })
}

export class Extra {
  constructor(text) { this.text = String(text || ''); this.lines = parseExtra(text) }
  all(key) { return this.lines.filter((l) => l.known && l.key === key && l.value) }
  get(key) { return this.all(key)[0]?.value }
  has(key) { return this.all(key).length > 0 }
  unreadable() { return this.lines.filter((l) => l.known && l.value && !l.readable) }
  remove(key) { this.lines = this.lines.filter((l) => !(l.known && l.key === key)) }
  // 既存の行があれば同じ場所で置き換え、なければ先頭のまとまりに加える
  set(key, values, name = key) {
    const next = [values].flat().map((v) => ({ raw: `${name}: ${v}`, key, name, value: v, known: true, readable: true }))
    const at = this.lines.findIndex((l) => l.known && l.key === key)
    if (at >= 0) {
      this.lines = this.lines.flatMap((l, i) => (i === at ? next : l.known && l.key === key ? [] : [l]))
      return
    }
    if (this.lines.length === 1 && this.lines[0].raw === '') this.lines = []
    let end = key === 'name-kana' ? 0 : this.lines.findIndex((l) => !l.key)
    if (end < 0) end = this.lines.length
    this.lines.splice(end, 0, ...next)
  }
  // 読まれない位置や書き方の項目を直し、先頭にまとめる
  tidy() {
    if (!this.unreadable().length) return
    const fix = (l) => (l.readable ? l : { ...l, readable: true, raw: `${LOWER.includes(l.key) ? l.key : l.name}: ${l.value}` })
    const split = this.lines.findIndex((l) => !l.key)
    const cut = split < 0 ? this.lines.length : split
    const head = this.lines.slice(0, cut).map((l) => (l.known && l.value ? fix(l) : l))
    const tail = this.lines.slice(cut)
    this.lines = [...head, ...tail.filter((l) => l.known && l.value).map(fix), ...tail.filter((l) => !(l.known && l.value))]
  }
  toString() { return this.lines.map((l) => l.raw).join('\n') }
}
