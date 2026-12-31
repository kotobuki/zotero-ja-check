export const toHiragana = (s) => String(s).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96))
export const isKanaName = (s) => /^[゠-ヿ＝=\-－\s.．]+$/.test(s || '') && /[ァ-ヶ]/.test(s)
export const hasKanji = (s) => /[\p{Script=Han}々〆ヶ]/u.test(s || '')
export const hasJapanese = (s) => /[\p{Script=Han}ぁ-ゖァ-ヺ]/u.test(s || '')
export const isReading = (s) => /^[ぁ-ゖァ-ヺー・゠=＝，,、;；|\s]+$/.test(s || '') && /[ぁ-ゖァ-ヺ]/.test(s)

const BASE = {}
const rows = [
  ['', 'あいうえお', 'a i u e o'], ['', 'かきくけこ', 'ka ki ku ke ko'], ['', 'さしすせそ', 'sa shi su se so'],
  ['', 'たちつてと', 'ta chi tsu te to'], ['', 'なにぬねの', 'na ni nu ne no'], ['', 'はひふへほ', 'ha hi fu he ho'],
  ['', 'まみむめも', 'ma mi mu me mo'], ['', 'やゆよ', 'ya yu yo'], ['', 'らりるれろ', 'ra ri ru re ro'],
  ['', 'わゐゑをん', 'wa i e o n'], ['', 'がぎぐげご', 'ga gi gu ge go'], ['', 'ざじずぜぞ', 'za ji zu ze zo'],
  ['', 'だぢづでど', 'da ji zu de do'], ['', 'ばびぶべぼ', 'ba bi bu be bo'], ['', 'ぱぴぷぺぽ', 'pa pi pu pe po'], ['', 'ぁぃぅぇぉゔ', 'a i u e o vu'],
]
for (const [, k, r] of rows) r.split(' ').forEach((v, i) => { BASE[k[i]] = v })
const SMALL = { ゃ: 'a', ゅ: 'u', ょ: 'o' }

// 文献でよく使われる、長音を省くヘボン式。長音かどうかは読みだけでは決まらないため、あくまで候補
export function toLatin(reading) {
  const s = toHiragana(reading).replace(/[\sー]/g, '')
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === 'っ') { const n = BASE[s[i + 1]]; if (n) out += n.startsWith('ch') ? 't' : n[0]; continue }
    if (SMALL[c]) {
      out = out.replace(/i$/, '')
      out += (/(sh|ch|j)$/.test(out) ? '' : 'y') + SMALL[c]
      continue
    }
    const inoue = c === 'う' && s[i - 1] === 'の' && s[i + 1] === 'え'
    if (c === 'う' && /[ou]$/.test(out) && !inoue) continue
    if (c === 'お' && /o$/.test(out)) continue
    out += BASE[c] ?? ''
  }
  return out && out[0].toUpperCase() + out.slice(1)
}
