import test from 'node:test'
import assert from 'node:assert/strict'
import { check, checkAll } from '../src/rules.js'
import { guessName } from '../src/names.js'
import { toLatin } from '../src/kana.js'
import { Extra } from '../src/extra.js'

const c = (lastName, firstName, creatorType = 'author') => ({ creatorType, lastName, firstName })
const book = (o) => ({ key: 'K', itemType: 'book', title: '架空の本', publisher: '架空書店', date: '2020', language: 'ja', extra: '', creators: [c('青木', '花子')], ...o })
const codes = (r) => r.issues.map((i) => i.code)
const same = (o, opt) => { const d = book(o); const r = check(d, opt); assert.deepEqual(codes(r), []); assert.deepEqual(r.changes, []) }

test('正しい入力には何も言わない', () => {
  same({ extra: 'name-kana: あおき || はなこ\n購入済み' })
  same({ pages: '61–72', extra: 'name-kana: あおき || はなこ' })
  same({ language: 'ja-JP', extra: 'name-kana: あおき || はなこ' })
  same({ language: 'jpn', creators: [c('アルバ', 'マリア'), c('山田', '太郎', 'translator')], extra: 'name-kana: アルバ || マリア\nOriginal Author: Alba || Maria\nOriginal Title: Il giardino\nOriginal Date: 2018' })
  same({ creators: [c('青木', '花子'), c('アルバ', '，マリア')], extra: 'name-kana: あおき || はなこ、アルバ || マリア' })
})
test('Annote は、読みのときだけ name-kana に移す', () => {
  assert.equal(check(book({ extra: 'Annote: あおき || はなこ' })).next.extra, 'name-kana: あおき || はなこ')
  const memo = check(book({ extra: 'Annote: 第3章が重要' }))
  assert.equal(memo.next.extra, 'Annote: 第3章が重要')
  assert.ok(codes(memo).includes('kana-missing'))
  assert.ok(codes(check(book({ extra: 'name-kana: あおき || はなこ\nAnnote: あおき はるこ' }))).includes('annote-conflict'))
})
test('カナの著者の古い書き方を直す', () => {
  const r = check(book({ creators: [c('アルバ', '，マリア')], extra: 'Original Author: Maria Alba' }), { styles: { notes: true, apa: true } })
  assert.equal(r.next.language, 'jpn')
  assert.equal(r.next.creators[0].firstName, 'マリア')
  assert.equal(r.next.extra, 'name-kana: アルバ || マリア\nOriginal Author: Alba || Maria\nname-full: マリア・アルバ\nname-apa: アルバ || M.')
})
test('漢字の著者と共著のカナの著者は、「，」を残す', () => {
  const r = check(book({ creators: [c('青木', '花子'), c('アルバ', '，マリア')] }))
  assert.equal(r.next.creators[1].firstName, '，マリア')
  assert.equal(r.next.language, 'ja')
})
test('監訳者を Editorial Director に移す', () => {
  const r = check(book({ language: 'jpn', creators: [c('ベルナ', 'ルカ'), c('鈴木', '一郎：監訳', 'translator'), c('山田', '太郎', 'translator')], extra: 'name-kana: ベルナ || ルカ' }))
  assert.equal(r.next.creators.length, 2)
  assert.match(r.next.extra, /^Editorial Director: 鈴木 \|\| 一郎$/m)
})
test('読まれない位置の項目を先頭に集め、メモは残す', () => {
  const r = check(book({ extra: 'Citation Key: aoki\n購入済み\nName-Kana： あおき || はなこ\n\nhttps://example.com/' }))
  assert.equal(r.next.extra, 'Citation Key: aoki\nname-kana: あおき || はなこ\n購入済み\n\nhttps://example.com/')
})
test('確認していない読みは入れず、確認済みの読みは入れる', () => {
  const d = book()
  assert.deepEqual(check(d).need, ['青木|花子'])
  assert.equal(check(d).next.extra, '')
  const r = check(d, { styles: { apa: true }, readings: { '青木|花子': { family: 'あおき', given: 'はなこ' } } })
  assert.equal(r.next.extra, 'name-kana: あおき || はなこ\nname-latin: Aoki || Hanako')
})
test('3語以上の原著者名は推測しない', () => {
  const r = check(book({ language: 'jpn', creators: [c('アルバ', 'マリア')], extra: 'name-kana: アルバ || マリア\nOriginal Author: Maria van Alba' }))
  assert.match(r.next.extra, /Maria van Alba$/)
  assert.equal(r.issues.find((i) => i.code === 'original-author').fix, 'manual')
})
test('巻・号・ページをそろえ、数字でない号は残す', () => {
  const r = check(book({ itemType: 'journalArticle', publicationTitle: '架空雑誌', volume: '第１２巻', issue: '3・4', pages: 'pp. 1–20', extra: 'name-kana: あおき || はなこ' }))
  assert.deepEqual([r.next.volume, r.next.issue, r.next.pages], ['12', '3-4', '1-20'])
  assert.equal(check(book({ issue: '春号' })).next.issue, '春号')
})
test('元のデータを変えず、もう一度直しても変わらない', () => {
  const d = book({ language: 'jpn', creators: [c('アルバ', '，マリア'), c('鈴木', '一郎：監訳', 'translator')], extra: 'memo\nOriginal Author: Maria Alba' })
  const copy = structuredClone(d)
  const opt = { styles: { notes: true, apa: true } }
  const once = check(d, opt)
  assert.deepEqual(d, copy)
  assert.deepEqual(check(once.next, opt).changes, [])
})
test('同じ著者の読みの食い違いと、言語欄が違う和文を見つける', () => {
  const r = checkAll([book({ key: '1', extra: 'name-kana: あおき || はなこ' }), book({ key: '2', extra: 'name-kana: あおき はるこ' }), book({ key: '3' }), book({ key: '4', language: '', title: '架空の話' }), book({ key: '5', language: 'zh', title: '虚构' })])
  assert.ok(r.results[0].issues.some((i) => i.code === 'kana-differs'))
  assert.deepEqual(r.authors[0].used, ['あおき はなこ', 'あおき はるこ'])
  assert.deepEqual(r.other.map((o) => o.key), ['4'])
})
test('ローマ字の候補', () => {
  for (const [k, v] of [['おおの', 'Ono'], ['ゆうこ', 'Yuko'], ['いのうえ', 'Inoue'], ['しょうた', 'Shota'], ['はっとり', 'Hattori'], ['じゅんいち', 'Junichi'], ['いっちょう', 'Itcho'], ['きょうこ', 'Kyoko'], ['ちづこ', 'Chizuko'], ['にいがた', 'Niigata']]) assert.equal(toLatin(k), v)
})
test('知らない行だけの「その他」欄は1文字も変えない', () => {
  const s = 'DOI: 10.0000/x\n\ntex.ids= a\n  メモ：続き \nPMID: 1'
  assert.equal(new Extra(s).toString(), s)
})
test('姓と名の区切りを「||」にそろえる', () => {
  const kanji = check(book({ creators: [c('青木', '花子'), c('佐藤', '次郎')], extra: 'name-kana: あおき はなこ、さとう, じろう\nname-latin: Aoki, Hanako' }))
  assert.equal(kanji.next.extra, 'name-kana: あおき || はなこ、さとう || じろう\nname-latin: Aoki || Hanako')
  assert.ok(kanji.issues.every((i) => i.level === 'check' && i.fix === 'auto'))
  const kana = { language: 'jpn', creators: [c('アルバ', 'マリア'), c('ベルナ', 'ルカ')] }
  const level = (extra) => check(book({ ...kana, extra })).issues.find((i) => i.code === 'kana-form').level
  assert.equal(level('name-kana: アルバ，マリア、ベルナ，ルカ'), 'check')
  assert.equal(level('name-kana: アルバ，マリア、ベルナ ルカ'), 'output')
  assert.equal(check(book({ ...kana, extra: 'name-kana: アルバ || マリア、ベルナ || ルカ\nname-apa: アルバ, M.-J.・ベルナ, L.' })).next.extra, 'name-kana: アルバ || マリア、ベルナ || ルカ\nname-apa: アルバ || M.-J.・ベルナ || L.')
})
test('区切りの形が決められないもの、漢字の著者との共著の name-apa は変えない', () => {
  same({ extra: 'name-kana: あおき || はなこ\nname-latin: Aoki, Hanako, Jr.' })
  same({ creators: [c('青木', '花子'), c('アルバ', '，マリア')], extra: 'name-kana: あおき || はなこ、アルバ || マリア\nname-apa: 青木 花子・アルバ, M.' })
})
test('名に空白を含む読みも、「||」で分ける', () => {
  same({ language: 'jpn', creators: [c('アルバ', 'マリア デル')], extra: 'name-kana: アルバ || マリア デル' })
})
test('以前の版で確定したローマ字も「||」で入れる', () => {
  const r = check(book(), { styles: { apa: true }, readings: { '青木|花子': { family: 'あおき', given: 'はなこ', latin: 'Aoki, Hanako' } } })
  assert.match(r.next.extra, /^name-latin: Aoki \|\| Hanako$/m)
})
const only = (r, code) => { const i = r.issues.filter((x) => x.code === code); assert.equal(i.length, 1, `${code}: ${codes(r)}`); return i[0] }
const row = (r, f) => r.rows.find((x) => x.field === f)
const two = { creators: [c('青木', '花子', 'editor'), c('佐藤', '次郎', 'editor')] }
const conf = { '佐藤|次郎': { family: 'さとう', given: 'じろう' } }

test('区切りの指摘に、その文献の著者名を使う', () => {
  const r = check(book({ language: 'jpn', creators: [c('ベルナ', 'ルカ')], extra: 'name-kana: ベルナ, ルカ' }))
  assert.match(only(r, 'kana-form').text, /「ベルナ，ルカ」の形になりません/)
})
test('name-kana より Annote のほうが多くの人の読みを持つとき、Annote を採る', () => {
  const r = check(book({ ...two, extra: 'name-kana: あおき, はなこ\nAnnote: あおき はなこ、さとう じろう' }))
  assert.deepEqual(codes(r), ['annote-more'])
  assert.equal(r.next.extra, 'name-kana: あおき || はなこ、さとう || じろう')
  const dup = check(book({ ...two, extra: 'name-kana: あおき || はなこ、さとう || じろう\nAnnote: あおき はなこ' }))
  assert.equal(dup.next.extra, 'name-kana: あおき || はなこ、さとう || じろう')
})
test('読みが足りないときは途中までの案を示し、書き換え案には入れない', () => {
  const d = book({ ...two, extra: 'name-kana: あおき はなこ' })
  const r = check(d)
  assert.equal(only(r, 'kana-short').fix, 'choose')
  assert.ok(r.rows.find((x) => x.field === 'extra').read.length)
  assert.ok(!r.changes.some((x) => /の読み）/.test(x.after)))
  assert.deepEqual(r.need, ['佐藤|次郎'])
  assert.equal(r.next.extra, d.extra)
  assert.deepEqual(r.changes, [])
  assert.deepEqual([row(r, 'extra').after, row(r, 'extra').todo], ['name-kana: あおき || はなこ、（佐藤次郎の読み）', true])
  assert.equal(check(d, { styles: { apa: true } }).next.extra, 'name-kana: あおき はなこ\nname-latin: Aoki || Hanako')
  const done = check(d, { readings: conf })
  assert.equal(done.next.extra, 'name-kana: あおき || はなこ、さとう || じろう')
  assert.ok(done.rows.every((x) => !x.todo))
})
test('読みが食い違うときは両方を候補にし、選んだ読みにそろえる', () => {
  const d = book({ extra: 'name-kana: あおき はなこ\nAnnote: あおき はるこ' })
  const all = checkAll([d])
  assert.deepEqual(all.authors[0].used, ['あおき はなこ', 'あおき はるこ'])
  const r = check(d, { readings: { '青木|花子': { family: 'あおき', given: 'はるこ' } } })
  assert.equal(r.next.extra, 'name-kana: あおき || はるこ')
})
test('欧文で書かれた和文文献には、言語の変更だけを提案する', () => {
  const r = check(book({ title: 'An Imaginary Book', creators: [c('Aoki', 'Hanako'), { creatorType: 'editor', name: 'Imaginary Society' }], publisher: '' }))
  assert.deepEqual(codes(r), ['western'])
  assert.equal(r.next.language, 'en')
  assert.ok(!codes(check(book({ title: 'UX', extra: 'name-kana: あおき || はなこ' }))).includes('western'))
  assert.ok(!codes(check(book({ creators: [c('Aoki', 'Hanako')] }))).includes('western'))
})
test('ローマ字の著者名をカナに直し、つづりを原著者名に移す', () => {
  const d = { creators: [c('Rossi', 'Anna'), c('鈴木', '一郎：監修', 'translator'), c('山田', '太郎', 'translator')], extra: 'original-title: Teoria 1\nname-kana: ロッシ, アンナ' }
  const r = check(book(d), { styles: { apa: true } })
  assert.deepEqual([r.next.creators[0].lastName, r.next.creators[0].firstName, r.next.language], ['ロッシ', 'アンナ', 'jpn'])
  assert.equal(r.next.creators[1].firstName, '太郎'); assert.match(r.next.extra, /translation-supervisor: 鈴木一郎/)
  assert.equal(r.next.extra, 'original-title: Teoria 1\nname-kana: ロッシ || アンナ\ntranslation-supervisor: 鈴木一郎\nOriginal Author: Rossi || Anna\nname-apa: ロッシ || A.')
  only(r, 'supervisor')
  assert.ok(codes(check(book(d))).includes('supervisor'))
  assert.match(check(book({ ...d, extra: `${d.extra}\nOriginal Author: Rossi || Anna Maria` })).next.extra, /Rossi \|\| Anna Maria$/m)
  assert.equal(check(book({ creators: [c('Aoki', 'Hanako')], extra: 'name-kana: あおき || はなこ' })).next.creators[0].lastName, 'Aoki')
})
test('和文の題名のダッシュをそろえる', () => {
  const ok = { extra: 'name-kana: あおき || はなこ' }
  for (const t of ['架空――副題', '架空—―副題', '架空──副題']) assert.equal(check(book({ ...ok, title: t })).next.title, '架空——副題')
  same({ ...ok, title: '架空——副題' })
  const one = check(book({ ...ok, title: '架空―副題' }))
  assert.equal(only(one, 'dash-single').fix, 'manual')
  assert.equal(one.next.title, '架空―副題')
  assert.equal(check(book({ ...ok, title: '架空', shortTitle: 'A――B' })).next.shortTitle, 'A――B')
})
test('手で確認する指摘にも今の内容を並べ、書き換え案は変えない', () => {
  const d = book({ language: 'jpn', creators: [c('アルバ', 'マリア'), c('山田', '太郎', 'translator')], publisher: '', extra: 'name-kana: アルバ || マリア\nOriginal Author: Maria van Alba' })
  const r = check(d)
  assert.deepEqual(r.changes, [])
  assert.match(row(r, 'extra').after, /Original Author: （Maria van Alba を、姓 \|\| 名 の形に）\nOriginal Title: （原題）\nOriginal Date: （原著の出版年）/)
  assert.equal(row(r, 'publisher').after, '（入力が必要）')
  for (const x of [d, book({ creators: [c('Aoki', 'Hanako')] }), book({ creators: [{ creatorType: 'author', name: '青木花子' }] }), book({ creators: [] })]) assert.ok(check(x).rows.length, JSON.stringify(x.creators))
})
test('1つの欄に入った名前は、確定してから分ける。団体名はそのまま残す', () => {
  const d = book({ creators: [{ creatorType: 'author', name: '青木花子' }], extra: 'name-kana: あおき || はなこ' })
  const r = check(d)
  assert.equal(only(r, 'single-field').fix, 'name')
  assert.deepEqual(r.changes, [])
  assert.deepEqual(row(r, 'creators').ask, [{ name: '青木花子', text: '著者：青木花子', family: '青木', given: '花子', group: false }])
  const split = check(d, { names: { 青木花子: { family: '青木', given: '花子' } } })
  assert.deepEqual(split.next.creators, [{ creatorType: 'author', lastName: '青木', firstName: '花子' }])
  assert.deepEqual(check(split.next).issues, [])
  const group = check(book({ creators: [{ creatorType: 'author', name: '架空省' }] }), { names: { 架空省: { single: true } } })
  assert.deepEqual([group.issues, group.rows], [[], []])
})
test('カナの訳者は1つの欄が正しい。分けてあればまとめる', () => {
  const d = (t) => book({ creators: [c('青木', '花子'), t], extra: 'name-kana: あおき || はなこ\nOriginal Author: A || B\nOriginal Title: C\nOriginal Date: 2000' })
  const ok = { creatorType: 'translator', name: 'アンナ・ロッシ' }
  assert.deepEqual(check(d(ok)).issues, [])
  assert.deepEqual(check(d(c('ロッシ', 'アンナ', 'translator'))).next.creators[1], ok)
  assert.deepEqual(check(d(c('ロッシ', '，アンナ', 'translator'))).changes, [])
})
test('名前の候補', () => {
  for (const [n, f, g] of [['ジャン・マリア・ロッシ', 'ロッシ', 'ジャン・マリア'], ['ロッシ，アンナ', 'ロッシ', 'アンナ'], ['青木 花子', '青木', '花子'], ['山田一', '山田', '一']]) assert.deepEqual(guessName(n), { family: f, given: g, group: false })
  for (const n of ['架空省', '架空学会', '架空研究所', 'アルバ', '架空の本を読む集い']) assert.equal(guessName(n).group, true, n)
})
test('ダッシュの指摘に、今の文字の番号を書く', () => {
  assert.match(only(check(book({ title: '架空――副題', extra: 'name-kana: あおき || はなこ' })), 'dash').text, /今はU\+2015を2個です/)
  assert.match(only(check(book({ title: '架空—―副題', extra: 'name-kana: あおき || はなこ' })), 'dash').text, /今はU\+2014とU\+2015です/)
  assert.equal(row(check(book({ title: '架空―副題' })), 'title').dash, true)
})
test('編者だけの本では「編者」と示し、同じ著者の登録済みの内容を使う', () => {
  const ed = (lastName, firstName, creatorType = 'editor') => ({ creatorType, lastName, firstName })
  const base = { itemType: 'book', title: '架空の本', date: '2020', publisher: '架空書店', language: 'ja' }
  const r = check({ ...base, creators: [ed('青木', '花子'), ed('佐藤', '次郎')], extra: 'name-kana: あおき || はなこ' })
  assert.match(r.issues.find((i) => i.code === 'kana-short').text, /編者は2人/)
  const kana = { ...base, language: 'jpn', creators: [ed('ナジ', 'ペーテル', 'author')], extra: 'name-kana: ナジ || ペーテル' }
  const all = (...full) => checkAll([{ ...kana, key: 'A' }, ...full.map((f, i) => ({ ...kana, key: `B${i}`, extra: `${kana.extra}\nname-full: ${f}` }))], { styles: { notes: true } }).results[0].changes.find((c) => c.field === 'extra').after
  assert.match(all('ナジ・ペーテル'), /name-full: ナジ・ペーテル/)
  assert.match(all('ナジ・ペーテル', 'ナジ'), /name-full: ペーテル・ナジ/)
  const w = { ...base, title: 'An Imaginary Book', creators: [ed('Berna', 'Luca', 'author')] }
  assert.equal(check(w, { edits: { language: { base: 'en', value: 'fr' } } }).changes[0].after, 'fr')
})
test('カナの著者名と name-kana の食い違いを、著者名にそろえる', () => {
  const d = { itemType: 'book', title: '架空の本', date: '2020', publisher: '架空書店', language: 'jpn', creators: [{ creatorType: 'author', lastName: 'ベルッナ', firstName: 'ルカ' }], extra: 'name-kana: ベルナ || ルカ' }
  const r = check(d)
  assert.deepEqual(r.issues.map((i) => i.code), ['kana-name']); assert.equal(r.changes[0].after, 'name-kana: ベルッナ || ルカ')
  assert.deepEqual(check({ ...d, extra: 'name-kana: ベルッナ || ルカ' }).issues, [])
})
