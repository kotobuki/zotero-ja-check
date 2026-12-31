// 点検ルール。基準は csl-ja-mixed v0.2.0 の「入力のルール」。
// 文献を1件受け取り、指摘と、書き換え案（元のデータは変えない）を返す
import { Extra } from './extra.js'
import { ROLE, TYPE, roleOf } from './labels.js'
import { guessName } from './names.js'
import { hasJapanese, hasKanji, isKanaName, isReading, toHiragana, toLatin } from './kana.js'

export const isTarget = (d) => /^(ja(-.*)?|jpn)$/i.test((d.language || '').trim())
export const looksJapanese = (d) => !isTarget(d) && hasJapanese(d.title) &&
  (/[ぁ-ゖァ-ヺ]/.test(d.title) || /^(jp|jpn|japanese|日本語|ja_jp)/i.test(d.language || ''))

const REQUIRED = {
  book: ['title', 'date', 'publisher'],
  bookSection: ['title', 'date', 'bookTitle', 'publisher'],
  journalArticle: ['title', 'date', 'publicationTitle', 'pages'],
  magazineArticle: ['title', 'date', 'publicationTitle'],
  newspaperArticle: ['title', 'date', 'publicationTitle'],
  conferencePaper: ['title', 'date', 'proceedingsTitle'],
  thesis: ['title', 'date', 'thesisType', 'university'],
  report: ['title', 'date', 'institution'],
  webpage: ['title', 'websiteTitle', 'url', 'accessDate'],
}
export const LABEL = {
  language: '言語', extra: 'その他', creators: '著者・編者・訳者', title: '題名', date: '出版年月日', publisher: '出版社',
  bookTitle: '書名', publicationTitle: '雑誌・新聞名', proceedingsTitle: '会議録名', pages: 'ページ', thesisType: '種類（博士論文など）',
  university: '大学', institution: '機関', websiteTitle: 'ウェブサイト名', shortTitle: '短縮題名', series: '叢書名', seriesTitle: '叢書の題名', url: 'URL', accessDate: 'アクセス日時', volume: '巻', issue: '号',
}
const TITLES = ['title', 'shortTitle', 'bookTitle', 'publicationTitle', 'proceedingsTitle', 'websiteTitle', 'series', 'seriesTitle']
const CHANGEABLE = ['language', 'extra', ...TITLES, 'date', 'publisher', 'volume', 'issue', 'pages', 'thesisType', 'university', 'institution', 'url']
const NAME = { 'original-author': 'Original Author', 'original-title': 'Original Title', 'original-date': 'Original Date', 'editorial-director': 'Editorial Director' }
// 同じ著者なら、ほかの文献でも同じ内容になる項目。name-latin は筆頭の著者だけで決まる
const SHARED = ['name-full', 'name-apa', 'name-latin', 'original-author']
// 空にして取り下げると、元の内容が失われる項目
const NEEDED = new Set(['name-kana', 'original-author', 'editorial-director', 'supervisor'])
const CODE = (m) => (new Set(m).size > 1 ? [...m].map((x) => `U+${x.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join('と') : `U+${m.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}を${m.length}個`)
const NOT_MAIN = new Set(['editor', 'translator', 'seriesEditor', 'contributor', 'bookAuthor', 'reviewedAuthor', 'commenter', 'recipient'])

// 目録の先頭に出る人。著者がいなければ編者
export function mainCreators(d) {
  const cs = d.creators || []
  const main = cs.filter((c) => !NOT_MAIN.has(c.creatorType))
  return main.length ? main : cs.filter((c) => c.creatorType === 'editor')
}
// 名の先頭の「，」と「・」は、出力を整えるための記号。名前を比べるときは除く
const bare = (s) => (s || '').replace(/^[，,・]\s*/, '').trim()
const dotted = (c) => /^・/.test(c.firstName || '')
export const nameKey = (c) => (c.name ? null : `${(c.lastName || '').trim()}|${bare(c.firstName)}`)

// name-kana を人ごとに分ける。人数が合わないか、姓と名に分けられないときは null
// creators を渡すと、名が空欄の人だけは、姓だけの読みも認める
export function splitKana(value, count = null, creators = []) {
  if (!value) return null
  const people = value.split(/[、;；]/).map((s) => s.trim()).filter(Boolean)
  if (count !== null && people.length !== count) return null
  // 「||」がなければ、以前の書き方（「，」「,」空白）とみなす
  const parts = people.map((p) => p.split(p.includes('||') ? /\s*\|\|\s*/ : /[，,\s　]+/).filter(Boolean))
  const mono = (i) => creators[i] && !bare(creators[i].firstName)
  return parts.every((p, i) => p.length === 2 || (p.length === 1 && mono(i))) ? parts.map(([family, given = '']) => ({ family, given })) : null
}
const sameKana = (a, b) => toHiragana(a.family + a.given) === toHiragana(b.family + b.given)
const fullName = (c) => c.name || (/^[A-Za-zÀ-ɏ]/.test(c.lastName || '') ? `${c.lastName} ${c.firstName}` : `${c.lastName}${dotted(c) ? '・' : ''}${bare(c.firstName)}`)
const join = (...parts) => parts.filter(Boolean).join(' || ')
// 「Aoki, Hanako」のように、カンマが1つだけの氏名を「Aoki || Hanako」にする。ほかの形は null
const splitComma = (s) => { const m = s.match(/^([^,，|]+)[,，]\s*([^,，|]+)$/); return m && join(m[1].trim(), m[2].trim()) }
const half = (s) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
const initials = (given) => given.trim().split(/\s+/).map((w) => w.split('-').map((p) => `${p[0].toUpperCase()}.`).join('-')).join(' ')

// 人名の並びを表す鍵。同じ著者の文献どうしで、項目の内容をそろえるために使う
const shareKey = (name, people) => `${name}:${(name === 'name-latin' ? people.slice(0, 1) : people).map(nameKey).join('/')}`

// edits: 利用者が書き換えた案 { 行のID: { base: 書き換える前の案, value } }　案が変わっていたら使わない
// shared: 同じ著者のほかの文献にある内容 { session: 今回書き換えたもの, library: 登録済みのもの }
export function check(d, { styles = {}, readings = {}, names = {}, edits = {}, shared = {} } = {}) {
  const issues = []
  // level: output（出力に影響）/ check（要確認）　fix: auto（案あり）/ choose（読みを選ぶ）/ manual（手で直す）
  const add = (code, level, fix, text) => issues.push({ code, level, fix, text })
  const next = { ...d, creators: (d.creators || []).map((c) => ({ ...c })) }
  const extra = new Extra(d.extra)
  const original = new Extra(d.extra)
  const todo = {} // 「その他」欄で、人が埋める必要のある項目。書き換え案（next）には入れず、画面にだけ出す
  const dashes = new Set() // 2個並びではないダッシュのある欄
  const applied = new Set() // 利用者の書き換えを使った行
  const autos = {}
  const borrowed = new Set()
  const pick = (id, auto, before) => {
    if (id in autos) return undefined
    autos[id] = auto
    const e = edits[id]
    if (!e || (JSON.stringify(e.base) !== JSON.stringify(auto) && !borrowed.has(id))) return auto
    applied.add(id)
    return e.value === '' ? before : e.value
  }
  const editExtra = (key) => {
    const lines = extra.all(key)
    if (!lines.length || `extra:${key}:0` in autos) return
    const old = original.all(key)
    const values = lines.map((l, i) => pick(`extra:${key}:${i}`, l.value, old[i]?.value))
    if (values.every((v, i) => v === lines[i].value)) return
    const left = values.filter(Boolean)
    if (left.length) extra.set(key, left, lines[0].name); else extra.remove(key)
  }
  // 同じ著者のほかの文献にある内容。なければ null
  const borrow = (name, saved) => {
    const k = shareKey(name, people)
    const v = shared.session?.[k] || saved || shared.library?.[k]
    if (v) borrowed.add(`extra:${name}:0`)
    return v || null
  }
  // 人が埋める項目。入力済みなら書き換え案に加え、まだなら入力欄として画面に出す
  const blanks = []
  const typed = (id, base) => { const e = edits[id]; if (!e || e.base !== base) return null; applied.add(id); return e.value }
  const fillIn = (key, marks, now = '') => {
    const got = marks.map((m, i) => {
      if (!m.includes('（')) return m
      const id = `fill:${key}:${i}`; const v = typed(id, m)
      if (v === null) blanks.push({ field: 'extra', id, auto: m, text: `${NAME[key] || key}: ${m}`, lead: `${NAME[key] || key}:`, hint: m.replace(/[（）]/g, ''), value: key === 'name-apa' ? m.replace(/（.*?）/g, '') : now, fill: true })
      return v
    })
    if (got.includes(null)) { todo[key] = marks.map((m, i) => got[i] ?? m); return false }
    extra.set(key, got, NAME[key] || key); return true
  }
  // 人名の行の操作。元の文献での位置と内容で特定する
  const index = new Map(next.creators.map((c, i) => [c, i]))
  const origin = (c) => JSON.stringify(d.creators[index.get(c)])
  const flag = (kind, c) => typed(`${kind}:${index.get(c)}`, origin(c))
  const kept = (c) => flag('keep', c) !== null
  const swaps = {} // 「姓を先にする」で入れ替える2つの書き方
  const reason = (name) => (edits[`extra:${name}:0`] ? '書き換えた内容を使います' : `同じ${who}のほかの文献や、確認済みの内容にそろえます`)
  const look = {} // 人が確かめる欄。今の内容と、どうすべきかを画面に出す

  // 英語論文などのために、訳題とローマ字で登録した和文文献。和文の書式の対象にしない
  if (d.title && !hasJapanese(d.title) && !next.creators.some((c) => hasJapanese(`${c.name || ''}${c.lastName || ''}${c.firstName || ''}`)) && !extra.has('name-kana') && !isReading(extra.get('annote'))) {
    add('western', 'output', 'auto', `題名にも著者名にも日本語がなく、欧文として書かれた書誌情報のようです。言語を ${d.language} から en にします。英語でなければ、その言語（fr など）にしてください`)
    next.language = pick('language', 'en', d.language)
    const changes = next.language === d.language ? [] : [{ field: 'language', label: LABEL.language, before: d.language, after: next.language }]
    return { issues, changes, rows: changes.map((c) => ({ ...c, edit: [{ id: 'language', text: c.after, value: c.after, auto: 'en', blank: true, acts: [{ id: 'language', auto: 'en', value: '', label: '元に戻す' }] }] })), next, need: [], candidates: {}, edited: applied.size, share: {} }
  }

  const bad = extra.unreadable()
  if (bad.length) {
    add('extra-position', 'output', 'auto', `「その他」欄の ${[...new Set(bad.map((l) => l.name))].join('、')} が、スタイルに読まれない位置か書き方になっています`)
    extra.tidy()
  }

  // 監訳者
  const moved = []
  const supers = []
  const movers = {} // 「その他」欄に移した人。1回で元に戻せるようにする
  next.creators = next.creators.filter((c) => {
    if (c.creatorType !== 'translator' || c.name) return true
    if (kept(c)) return true
    const sup = (c.firstName || '').match(/^(.*?)\s*[：:]\s*監修$/)
    if (sup) {
      add('supervisor', 'output', 'auto', `監修者の${c.lastName}${sup[1]}が、訳者の欄に入っています。「その他」欄の supervisor: に移します。csl-ja-mixed v0.3.0から監修者として出力されます。それより前のスタイルでは、監修者が出力されなくなります`)
      supers.push({ c, value: `${c.lastName}${sup[1]}` }); return false
    }
    const m = (c.firstName || '').match(/^(.*?)\s*[：:]\s*監訳$/)
    if (m) add('editorial-director', 'output', 'auto', `監訳者の${c.lastName}${m[1]}が、訳者の名の欄に古い書き方で入っています`)
    else if (flag('director', c) !== null) add('director-moved', 'output', 'auto', `${fullName(c)}を、訳者から監訳者に移します`)
    else return true
    const v = `${c.lastName} || ${m ? m[1] : bare(c.firstName)}`
    moved.push(v); (movers[`editorial-director ${v}`] ??= []).push(c)
    return false
  })
  const flat = (v) => v.replace(/[\s　|]/g, '')
  if (moved.length) {
    const had = extra.all('editorial-director').map((l) => l.value)
    extra.set('editorial-director', [...had, ...moved.filter((v) => !had.some((x) => flat(x) === flat(v)))], NAME['editorial-director'])
  }
  // v0.4.5で使った仮の項目名を直す
  const former = extra.all('translation-supervisor').map((l) => l.value)
  if (former.length) {
    extra.remove('translation-supervisor'); extra.set('supervisor', [...extra.all('supervisor').map((l) => l.value), ...former].join('、'))
    add('supervisor-name', 'output', 'auto', '監修者の項目名を、translation-supervisor: から supervisor: に直します')
  }
  if (supers.length) {
    const v = [...extra.all('supervisor').map((l) => l.value), ...supers.map((x) => x.value)].join('、')
    extra.set('supervisor', v); movers[`supervisor ${v}`] = supers.map((x) => x.c)
  }
  editExtra('editorial-director')
  const directors = new Set(extra.all('editorial-director').map((l) => flat(l.value)))
  const twice = next.creators.filter((c) => c.creatorType === 'translator' && !c.name && directors.has(flat(`${c.lastName}${bare(c.firstName)}`)))
  if (twice.length) add('director-twice', 'check', 'manual', `${twice.map(fullName).join('、')}が、訳者と監訳者の両方に入っています。監訳だけなら「訳者から外す」を押してください。両方の役なら、このままで構いません`)

  // 1つの欄に入った名前。カナの訳者などは、分けると姓と名がつながって出るので、1つの欄が正しい
  const ask = []
  const first = new Set(mainCreators(next))
  for (const c of next.creators) {
    if (c.name && hasJapanese(c.name)) {
      if (!first.has(c) && isKanaName(c.name)) continue
      const known = names[c.name]
      if (known?.single) continue
      if (known) {
        add('split-name', 'output', 'auto', `「${c.name}」を、確定した姓と名に分けます`)
        c.lastName = known.family; c.firstName = known.given; delete c.name
      } else {
        add('single-field', 'check', 'name', `「${c.name}」が1つの欄に入っています。人名なら姓と名を確かめて「OK」を、団体名なら「1つの欄のまま」を押してください`)
        ask.push({ name: c.name, text: `${roleOf(c.creatorType)}：${c.name}`, ...guessName(c.name) })
      }
    } else if (!first.has(c) && !c.name && isKanaName(c.lastName) && isKanaName(c.firstName)) {
      if (kept(c)) continue
      const both = [`${bare(c.firstName)}・${c.lastName.trim()}`, `${c.lastName.trim()}・${bare(c.firstName)}`]
      swaps[`creators:${index.get(c)}`] = both
      const name = dotted(c) || (shared.kana?.(both[1]) && !shared.kana(both[0])) ? both[1] : both[0]
      add('kana-split', 'output', 'auto', `${roleOf(c.creatorType)}の「${c.lastName}／${c.firstName}」は、目録で「${c.lastName}${c.firstName}」とつながって出ます。1つの欄の「${name}」にまとめます。${name === both[1] ? '「・」の付け方か、ほかの文献に合わせて、姓を先にします' : '姓を先に書く人名なら、「姓を先にする」を押してください'}`)
      delete c.lastName; delete c.firstName; c.name = name
    }
  }

  // 人名
  const main = mainCreators(next)
  const people = main.filter((c) => !c.name)
  // 目録の先頭に出る人の呼び方
  const who = main.length && main.every((c) => c.creatorType === main[0].creatorType) ? ROLE[main[0].creatorType] || '著者' : '著者'
  if (!main.length) look.creators = '（著者か編者を入力）'
  if (!main.length) add('no-creator', 'check', 'manual', '著者も編者も入っていません')
  // 著者名がローマ字で、カナの表記が name-kana にあるもの
  const isLatin = (c) => /^[A-Za-zÀ-ɏ]/.test(c.lastName || '')
  const allLatin = people.length === main.length && people.length > 0 && people.every(isLatin)
  const keepLatin = people.some((c) => isLatin(c) && kept(c))
  // 出版物でも著者名がローマ字の文献。利用者がそう確かめたか、name-kana と言語がその形になっているもの
  const spelled = people.map((c) => [(c.lastName || '').trim(), bare(c.firstName)])
  const asIs = allLatin && typed('roman:0', JSON.stringify(spelled)) !== null
  const settled = allLatin && (d.language || '').trim() === 'jpn' && (extra.get('name-kana') || '').includes('||') && extra.get('name-kana') === spelled.map((v) => join(...v)).join('、')
  const roman = asIs || settled
  const asIsLabel = people.length > 1 ? '全員をローマ字のまま使う' : 'ローマ字のまま使う'
  const romaji = people.map((c) => join((c.lastName || '').trim(), (c.firstName || '').trim()))
  const printed = allLatin && !keepLatin && !roman ? splitKana(extra.get('name-kana'), people.length) : null
  if (printed?.every((k) => isKanaName(k.family))) {
    add('latin-to-kana', 'output', 'auto', `${who}名がローマ字です。name-kana: にあるカナの表記（${printed.map((k) => `${k.family}，${k.given}`).join('、')}）を${who}名にし、ローマ字のつづりは原著者名に移します`)
    if (!extra.has('original-author')) extra.set('original-author', romaji, NAME['original-author'])
    people.forEach((c, i) => { c.lastName = printed[i].family; c.firstName = printed[i].given })
  } else if (roman) {
    if (!settled) add('latin-as-is', 'output', 'auto', `${who}名を、出版物どおりローマ字のまま使います`)
    if (!extra.has('original-author') && (directors.size || next.creators.some((c) => c.creatorType === 'translator'))) extra.set('original-author', romaji, NAME['original-author'])
  } else {
    // 利用者が入力した和文の表記
    for (const c of people.filter(isLatin)) {
      const v = flag('print', c)
      if (v) { c.lastName = v.family; c.firstName = v.given; delete autos[`creators:${index.get(c)}`] }
    }
    if (people.length && !people.some(isLatin) && people.some((c) => flag('print', c) !== null)) {
      add('latin-typed', 'output', 'auto', `${who}名を、入力した和文の表記にします${allLatin && people.every((c) => isKanaName(c.lastName)) ? '。ローマ字のつづりは原著者名に移します' : ''}`)
      if (allLatin && people.every((c) => isKanaName(c.lastName)) && !extra.has('original-author')) extra.set('original-author', romaji, NAME['original-author'])
      // 漢字の著者との共著では、カナの名を「，」から始める
      if (people.some((c) => hasKanji(c.lastName))) for (const c of people) if (flag('print', c) !== null && isKanaName(c.lastName) && c.firstName) c.firstName = `，${bare(c.firstName)}`
    }
  }
  if (next.creators.some((c) => c.creatorType === 'translator' && /[：:]\s*監修$/.test(c.firstName || ''))) add('supervisor', 'check', 'manual', '監修者が訳者の欄に入っています。APAでは訳者の1人として出力され、シカゴでも役割が二重に出ることがあります')
  // name-kana の表記が目録に出る文献（カナの著者と、ローマ字のまま使う著者）
  const allKana = roman || (people.length > 0 && people.length === main.length && people.every((c) => isKanaName(c.lastName)))
  const anyKanji = people.some((c) => hasKanji(c.lastName))
  const latinName = roman ? undefined : people.find(isLatin)
  if (latinName) add('latin-name', 'check', 'manual', `和文の文献ですが、${who}名がローマ字です（${latinName.lastName}）。出版物に載っている和文の表記を入力してください${allLatin ? `。今のつづりは原著者名に移します。出版物でもローマ字なら、「${asIsLabel}」を押してください` : ''}`)

  const lang = (d.language || '').trim()
  if (allKana) {
    if (people.some((c) => /^[，,]/.test(c.firstName || '') && !kept(c))) {
      add('comma-given', 'output', 'auto', '名の欄が「，」から始まる、古い書き方です')
      people.forEach((c) => { if (!kept(c)) c.firstName = bare(c.firstName) })
    }
    if (lang !== 'jpn') { add('language-kana', 'output', 'auto', `${roman ? 'ローマ字' : 'カナ'}の${who}の文献なので、言語は ${lang} ではなく jpn にします`); next.language = 'jpn' }
  } else if (anyKanji && !/^ja(-[A-Z]{2})?$/.test(lang)) {
    add('language-kanji', 'output', 'auto', `漢字の${who}の文献なので、言語は ${lang} ではなく ja にします`)
    next.language = 'ja'
  } else if (lang !== d.language || !/^(ja(-[A-Z]{2})?|jpn)$/.test(lang)) {
    add('language-form', 'output', 'auto', '言語は小文字で ja または jpn と書きます')
    next.language = /^jpn/i.test(lang) ? 'jpn' : 'ja'
  }

  // 姓を先に書くカナの人名は、名の前に「・」を付ける。同じ姓の別人も引用すると、引用エンジンが姓と名をつなげて出すため
  if (allKana && !roman) {
    const typedFull = edits['extra:name-full:0']?.value
    const fullNames = `、${typedFull || extra.get('name-full') || shared.session?.[shareKey('name-full', people)] || shared.library?.[shareKey('name-full', people)] || ''}`
    const dot = people.filter((c) => {
      const g = bare(c.firstName)
      if (!g || dotted(c) || kept(c)) return false
      return fullNames.includes(`、${c.lastName}・${g}`) || shared.dots?.has(nameKey(c))
    })
    if (dot.length) {
      if (typedFull) applied.add('extra:name-full:0')
      add('dot', 'check', 'auto', `姓を先に書く人名なので、名の前に「・」を付けます（${dot.map((c) => `${c.lastName}・${bare(c.firstName)}`).join('、')}）。同じ姓の別の著者も引用したときに、氏名がつながって出るのを防ぎます。同じ${who}の文献は、すべてそろえてください`)
      dot.forEach((c) => { c.firstName = `・${bare(c.firstName)}` })
    }
  }

  // 著者名などの書き換え。ここから先の案（name-full など）は、書き換えた名前から作る
  next.creators.forEach((c) => {
    if (kept(c)) return
    const v = pick(`creators:${index.get(c)}`, c.name || { family: c.lastName, given: c.firstName })
    if (typeof v === 'string') { if (c.name) c.name = v } else if (!c.name) { c.lastName = v.family; c.firstName = v.given }
  })

  // 読み
  const annote = isReading(extra.get('annote')) ? extra.get('annote') : null
  const kana = extra.get('name-kana')
  const usable = people.length > 0 && people.length === main.length && !latinName
  const need = []
  const candidates = {} // 食い違う読み。どちらかを選べるように、画面へ渡す
  const known = (c) => (roman || isKanaName(c.lastName) ? { family: c.lastName.trim(), given: bare(c.firstName) } : readings[nameKey(c)])
  let resolved = null
  // 決まっている読みで name-kana を作る。足りない人がいれば、案を途中まで示す
  const fill = (got) => {
    people.forEach((c, i) => { if (!got[i]) need.push(nameKey(c)) })
    if (!need.length) { resolved = got; return true }
    todo['name-kana'] = [got.map((g, i) => (g ? join(g.family, g.given) : `（${fullName(people[i])}の読み）`)).join('、')]
    return false
  }
  const missing = () => need.map((k) => k.replace('|', '')).join('、')
  const write = () => { const v = resolved.map((r) => join(r.family, r.given)).join('、'); if (v !== extra.get('name-kana')) extra.set('name-kana', v) }

  if (!kana && annote) {
    add('annote', 'output', 'auto', '読みが Annote: に入っています。name-kana: に移します')
    extra.set('name-kana', annote); extra.remove('annote')
  }
  const now = extra.get('name-kana')
  const inKana = splitKana(now, null, people)
  const inAnnote = kana && annote ? splitKana(annote, null, people) : null
  const prefix = (a, b) => a && b && a.length <= b.length && a.every((x, i) => sameKana(x, b[i]))
  if (kana && annote) {
    if (prefix(inAnnote, inKana) || toHiragana(annote).replace(/[^ぁ-ゖー]/g, '') === toHiragana(kana).replace(/[^ぁ-ゖー]/g, '')) {
      add('annote-dup', 'check', 'auto', 'Annote: の読みは、name-kana: にもあります。Annote: を消します')
      extra.remove('annote')
    } else if (usable && prefix(inKana, inAnnote) && inAnnote.length === people.length) {
      add('annote-more', 'output', 'auto', `name-kana: に${inKana.length}人分の読みしかありません（${who}は${people.length}人）。Annote: にある全員分の読みを移します`)
      extra.remove('annote'); resolved = inAnnote
    } else if (usable && inKana?.length === people.length && inAnnote?.length === people.length) {
      const got = people.map((c, i) => (sameKana(inKana[i], inAnnote[i]) ? inKana[i] : readings[nameKey(c)]))
      if (fill(got)) { add('annote-conflict', 'output', 'auto', 'Annote: と name-kana: の読みが違います。確認済みの読みにそろえ、Annote: を消します'); extra.remove('annote') }
      else {
        people.forEach((c, i) => { if (!got[i]) candidates[nameKey(c)] = [inKana[i], inAnnote[i]].map((x) => `${toHiragana(x.family)} ${toHiragana(x.given)}`) })
        add('annote-conflict', 'check', 'choose', `Annote:（${annote}）と name-kana:（${kana}）の読みが違います：${missing()}`)
      }
    } else { add('annote-conflict', 'check', 'manual', `Annote:（${annote}）と name-kana:（${kana}）の読みが違います`); look.extra = '（どちらの読みが正しいか確かめる）' }
  }
  // カナの著者では、name-kana がそのまま目録に出る。著者名の欄と違うときは、著者名にそろえる
  if (usable && allKana && now && !resolved && !need.length && !look.extra && (roman || people.every((c) => isKanaName(c.lastName) && (!bare(c.firstName) || isKanaName(bare(c.firstName)))))) {
    const want = people.map(known)
    if (!(inKana?.length && inKana.length <= want.length && inKana.every((k, i) => k.family === want[i].family.trim() && k.given === want[i].given))) {
      add('kana-name', 'output', 'auto', `name-kana: の「${now}」が、${who}名の欄（${want.map((w) => [w.family, w.given].filter(Boolean).join('，')).join('、')}）と違います。目録には name-kana: の表記が出るため、${who}名の欄にそろえます`)
      resolved = want
    }
  }
  if (usable && !resolved && !need.length) {
    if (!now) {
      if (fill(people.map(known))) add('kana-missing', 'output', 'auto', allKana ? `目録の${who}名（name-kana:）がありません。姓と名の欄から作ります` : '読み（name-kana:）がありません。確認済みの読みを入れます')
      else add('kana-missing', 'output', 'choose', `読み（name-kana:）がありません：${missing()}`)
    } else if (inKana && inKana.length < people.length) {
      const text = `name-kana: に${inKana.length}人分の読みしかありません（${who}は${people.length}人）。先頭の${who}から順に入っているとみなし、`
      if (fill(people.map((c, i) => inKana[i] || known(c)))) add('kana-short', 'output', 'auto', `${text}残りを補います`)
      else add('kana-short', 'output', 'choose', `${text}残りの読みを確かめてください：${missing()}`)
    } else if (inKana?.length === people.length) {
      resolved = inKana
      if (resolved.map((r) => join(r.family, r.given)).join('、') !== now) {
        // 空白や半角カンマで区切ったカナの著者名は、目録にもそのまま出てしまう
        const shown = allKana && now.split(/[、;；]/).some((p) => !/\|\||，/.test(p))
        const form = resolved.map((r) => `${r.family}，${r.given}`).join('、')
        add('kana-form', shown ? 'output' : 'check', 'auto', `name-kana: の区切りを、姓と名の間は「||」、人と人の間は「、」にそろえます。${shown ? `今のままでは、目録の${who}名が「${form}」の形になりません` : allKana ? '今の書き方でも使えますが、五十音順がずれることがあります' : '今の書き方でも、出力は変わりません'}`)
      }
    } else { 
      const ok = fillIn('name-kana', [people.map((c) => `（${fullName(c)}の読み）`).join('、')], now)
      add('kana-count', 'check', ok ? 'auto' : 'manual', `name-kana: の人数か区切りが、${who}（${people.length}人）と合いません${ok ? '。入力した内容に直します' : `：${now}`}`)
      if (ok) resolved = splitKana(extra.get('name-kana'), people.length, people)
    }
  }
  if (resolved) { write(); editExtra('name-kana'); resolved = splitKana(extra.get('name-kana'), people.length, people) || resolved }

  // 訳書
  const authors = extra.all('original-author').map((l) => l.value)
  if (authors.some((a) => !a.includes('||') && /[\s,]/.test(a))) {
    const fixed = authors.map((a) => {
      if (a.includes('||') || !/[\s,]/.test(a)) return a
      let m
      if ((m = a.match(/^([^,]+),\s*([^,]+)$/))) return `${m[1].trim()} || ${m[2].trim()}`
      if ((m = a.match(/^([^\s,]+)\s+([^\s,]+)$/))) return `${m[2]} || ${m[1]}`
      return null
    })
    if (hasKanji(people[0]?.lastName)) { /* 漢字の著者の訳書では「名 姓」の順が正しい */ }
    else if (fixed.includes(null)) {
      const ok = fillIn('original-author', fixed.map((f, i) => f || `（${authors[i]} を、姓 || 名 の形に）`), authors[fixed.indexOf(null)])
      add('original-author', 'output', ok ? 'auto' : 'manual', ok ? '原著者名を、入力した「姓 || 名」の形にします' : `原著者名を「姓 || 名」の形にしてください：${authors.filter((_, i) => !fixed[i]).join('、')}`)
    }
    else { add('original-author', 'output', 'auto', '原著者名を「姓 || 名」の形にします。姓と名の順を確かめてください'); extra.set('original-author', fixed, 'Original Author') }
  }
  const native = (name) => Object.entries(d).some(([k, v]) => k.toLowerCase() === name && v)
  if (next.creators.some((c) => c.creatorType === 'translator') || extra.has('editorial-director')) {
    const miss = []; const filled = []
    for (const [k, l, hint] of [['original-author', '原著者名（Original Author）', '原著者の姓 || 名'], ['original-title', '原題（Original Title）', '原題'], ['original-date', '原著の出版年（Original Date）', '原著の出版年']]) {
      if (extra.has(k) || native(k.replace('-', ''))) continue
      if (k === 'original-author') {
        if (allLatin && latinName) continue // 和文の表記を入力すると、今のつづりを移す
        const same = !edits[`fill:${k}:0`] && people.length === 1 && main.length === 1 && borrow(k)
        if (same) { extra.set(k, same, NAME[k]); add('original-same', 'output', 'auto', `${l}がありません。${reason(k)}`); continue }
      }
      if (fillIn(k, [`（${hint}）`])) filled.push(l); else miss.push(l)
    }
    if (filled.length) add('original-filled', 'output', 'auto', `入力した${filled.join('、')}を加えます`)
    if (miss.length) add('original-missing', 'check', 'manual', `訳された文献ですが、${miss.join('、')}がありません。わかれば入力してください`)
  }
  editExtra('original-author')

  // 方式ごとに必要な項目
  if (styles.notes && allKana && !extra.has('name-full')) {
    const full = (order) => { const all = people.map((c) => order(bare(c.firstName), c.lastName, c).filter(Boolean).join(roman ? ' ' : '・')); return all.length >= 3 ? `${all[0]}ほか` : all.join('、') }
    const both = [full((g, f) => [g, f]), full((g, f) => [f, g])]
    if (both[0] !== both[1] && !roman) swaps['extra:name-full:0'] = both
    const base = full((g, f, c) => (dotted(c) ? [f, g] : [g, f])) // 「・」のある人は、姓を先にする
    const same = borrow('name-full')
    add('name-full', 'output', 'auto', `注方式で使う name-full: がありません。${same ? reason('name-full') : both[0] === both[1] || roman || people.some(dotted) ? '著者名から作ります' : '姓を先に書く人名なら、「姓を先にする」を押してください'}`)
    extra.set('name-full', same || base)
  }
  if (styles.apa && allKana && !extra.has('name-apa')) {
    const orig = extra.all('original-author').map((l) => l.value.split('||').map((s) => s.trim()))
    const same = borrow('name-apa')
    if (same) {
      add('name-apa', 'output', 'auto', `APAで使う name-apa: がありません。${reason('name-apa')}`)
      extra.set('name-apa', same)
    } else if (people.every((c, i) => !bare(c.firstName) || (orig.length === people.length && orig[i][1]))) {
      add('name-apa', 'output', 'auto', 'APAで使う name-apa: がありません')
      extra.set('name-apa', people.map((c, i) => (bare(c.firstName) ? join(c.lastName, initials(orig[i][1])) : c.lastName)).join('・'))
    } else {
      const ok = fillIn('name-apa', [people.map((c) => (bare(c.firstName) ? `${c.lastName} || （名の頭文字）` : c.lastName)).join('・')])
      add('name-apa', 'output', ok ? 'auto' : 'manual', `APAで使う name-apa: がありません${ok ? '。入力した内容を加えます' : ''}`)
    }
  }
  const apaName = extra.get('name-apa')
  if (apaName && allKana && !apaName.includes('||')) {
    const names = apaName.split(/・(?=[^・]*[,，])/).map((s) => splitComma(s.trim()))
    if (names.length === people.length && !names.includes(null)) {
      add('apa-form', 'check', 'auto', 'name-apa: の姓と名の区切りを「||」にそろえます。今の書き方でも、出力は変わりません')
      extra.set('name-apa', names.join('・'))
    }
  }
  const latinValue = extra.get('name-latin')
  if (latinValue && splitComma(latinValue)) {
    add('latin-form', 'check', 'auto', 'name-latin: の姓と名の区切りを「||」にそろえます。今の書き方でも、出力は変わりません')
    extra.set('name-latin', splitComma(latinValue))
  }
  if (styles.apa && !extra.has('name-latin') && !extra.has('original-author') && people.length && !latinName) {
    const r = allKana ? null : resolved?.[0] || (!candidates[nameKey(people[0])] && inKana?.[0])
    const saved = readings[nameKey(people[0])]
    const same = borrow('name-latin', saved?.latin && (splitComma(saved.latin) || saved.latin))
    const value = same || (r && join(toLatin(r.family), toLatin(r.given || '')))
    if (value) { add('name-latin', 'output', 'auto', `APAの並べ替えで使う name-latin: がありません。${same ? reason('name-latin') : '長音の扱いなど、つづりを確かめてください'}`); extra.set('name-latin', value) }
    else if (allKana || !need.length) { const ok = fillIn('name-latin', ['（ローマ字の姓 || 名）']); add('name-latin', 'output', ok ? 'auto' : 'manual', `APAの並べ替えで使う name-latin: がありません${ok ? '。入力した内容を加えます' : ''}`) }
    else { add('name-latin', 'output', 'choose', 'APAの並べ替えで使う name-latin: がありません。読みを確定すると、案を作ります'); todo['name-latin'] = ['（ローマ字の姓 || 名）'] }
  }

  // 題名のダッシュ。U+2014（—）を2個並べた形にそろえる
  for (const f of TITLES) {
    const v = d[f]
    if (!hasJapanese(v)) continue
    const n = v.replace(/[—―─]+/g, (m) => (m.length === 2 ? '——' : m))
    if (n !== v) { add('dash', 'check', 'auto', `「${LABEL[f]}」欄のダッシュを、——（U+2014を2個）にそろえます。今は${[...new Set((v.match(/[—―─]+/g) || []).filter((m) => m.length === 2 && m !== '——').map(CODE))].join('、')}です`); next[f] = n }
    if ((n.match(/[—―─]+/g) || []).some((m) => m.length !== 2)) { 
      const v2 = typed(`fill:${f}:0`, n)
      if (v2 !== null) { next[f] = v2; add('dash-typed', 'check', 'auto', `「${LABEL[f]}」欄を、入力した内容に直します`) } else {
        add('dash-single', 'check', 'manual', `「${LABEL[f]}」欄に、2個並びではないダッシュがあります。副題の区切りなら —— に直してください`)
        look[f] = '（意図した書き方か確かめる）'; dashes.add(f)
        blanks.push({ field: f, id: `fill:${f}:0`, auto: n, text: look[f], lead: '意図した書き方なら、このままで構いません', hint: LABEL[f], value: n, fill: true })
      }
    }
  }

  // 数字の欄とそのほかの欠け
  for (const f of ['volume', 'issue', 'pages']) {
    const v = d[f]
    if (!v) continue
    if (f === 'pages' && /^\d+[-–]\d+$/.test(v)) continue
    let n = half(String(v)).trim()
    if (f === 'pages') n = n.replace(/^pp?\.\s*/i, '').replace(/\s*[－―–—〜～‐−]\s*/g, '-').replace(/\s*(頁|ページ)$/, '')
    else n = n.replace(/^第?\s*(\d+)\s*[巻号]$/, '$1').replace(/^(\d+)\s*[・／/－–]\s*(\d+)$/, '$1-$2')
    if (n !== v && /^\d+(-\d+)?$/.test(n)) { add(`${f}-form`, 'check', 'auto', `「${LABEL[f]}」欄の書き方をそろえます`); next[f] = n }
  }
  const empty = []; const given = []
  for (const f of (REQUIRED[d.itemType] || []).filter((x) => !String(d[x] || '').trim())) {
    const v = typed(`fill:${f}:0`, '（入力が必要）')
    if (v !== null) { next[f] = v; given.push(LABEL[f]); continue }
    empty.push(LABEL[f]); look[f] = '（入力が必要）'
    if (CHANGEABLE.includes(f)) blanks.push({ field: f, id: `fill:${f}:0`, auto: look[f], text: look[f], lead: '', hint: LABEL[f], value: '', fill: true })
  }
  if (given.length) add('empty-filled', 'check', 'auto', `入力した${given.join('、')}を加えます`)
  if (empty.length) add('empty', 'check', 'manual', `次の欄が空です：${empty.join('、')}`)

  for (const key of new Set(extra.lines.filter((l) => l.known).map((l) => l.key))) editExtra(key)
  next.extra = extra.toString()
  for (const f of CHANGEABLE) if (f !== 'extra' && (d[f] || '') !== (next[f] || '')) next[f] = pick(f, next[f], d[f] || '')
  const changes = []
  const line = (c) => `${roleOf(c.creatorType)}：${c.name || `${c.lastName}／${c.firstName}`}`
  const show = (cs) => cs.map(line).join('\n')
  if (show(d.creators || []) !== show(next.creators)) changes.push({ field: 'creators', label: LABEL.creators, before: show(d.creators || []), after: show(next.creators) })
  for (const f of CHANGEABLE) if ((d[f] || '') !== (next[f] || '')) changes.push({ field: f, label: LABEL[f], before: d[f] || '', after: next[f] || '' })

  // 画面に並べる行。人が埋める部分は（　）で示し、todo を付けて書き換え案と区別する
  const rows = changes.map((c) => ({ ...c }))
  const put = (field, before, after) => {
    const row = rows.find((c) => c.field === field)
    if (row) { row.after = field === 'extra' ? after : `${row.after}\n${after}`; row.todo = true } else rows.push({ field, label: LABEL[field], before, after, todo: true })
  }
  for (const [f, text] of Object.entries(look)) put(f, f === 'creators' ? show(d.creators || []) : String(d[f] || ''), f === 'extra' ? `${next.extra}\n${text}` : text)
  for (const row of rows) if (dashes.has(row.field)) row.dash = true
  const romans = latinName ? people.filter(isLatin) : []
  if (ask.length || romans.length || twice.length) {
    let row = rows.find((c) => c.field === 'creators')
    if (!row) rows.unshift(row = { field: 'creators', label: LABEL.creators, before: show(d.creators || []), after: show(next.creators) })
    if (ask.length) row.ask = ask
    row.todo = true
  }
  if (Object.keys(todo).length) {
    const draft = new Extra(next.extra)
    for (const [k, v] of Object.entries(todo)) draft.set(k, v, NAME[k] || k)
    put('extra', d.extra || '', look.extra ? `${draft}\n${look.extra}` : draft.toString())
    // 読みを確かめる著者。画面では name-kana の行の下に入力欄を出す
    if (need.length) rows.find((c) => c.field === 'extra').read = [...new Set(need)]
  }
  // 書き換えられる行。変わる行だけを対象にする
  const old = new Set((d.creators || []).map(line)); const oldLines = new Set(original.lines.map((l) => l.raw)); const asked = new Set(ask.map((q) => q.text))
  // 1回押すだけで済む操作。id と value は、書き換えと同じ形で保存する
  const swapAct = (id, value) => { const b = swaps[id]; const i = b ? b.indexOf(value) : -1; return i < 0 ? [] : [{ id, auto: autos[id], value: b[1 - i], label: i ? '名を先にする' : '姓を先にする' }] }
  const editable = {
    creators: next.creators.flatMap((c) => {
      const text = line(c); const i = index.get(c); const base = origin(c)
      if (asked.has(text)) return []
      if (romans.includes(c)) {
        const hint = shared.session?.[`latin:${nameKey(c)}`]
        return [{ id: `print:${i}`, auto: base, text, lead: `${text}　の和文の表記`, family: hint?.family || '', given: hint?.given || '', fill: true, acts: allLatin && c === romans[0] ? [{ id: 'roman:0', auto: JSON.stringify(spelled), value: true, label: asIsLabel }] : [] }]
      }
      const director = c.creatorType === 'translator' && !c.name && directors.size && !isKanaName(c.lastName) ? [{ id: `director:${i}`, auto: base, value: true, label: twice.includes(c) ? '訳者から外す' : '監訳者にする' }] : []
      if (old.has(text)) return director.length ? [{ text, same: true, acts: director }] : []
      const id = `creators:${i}`
      return [{ id, auto: autos[id], text, ...(c.name ? { value: c.name } : { family: c.lastName, given: c.firstName }), acts: [...swapAct(id, c.name), { id: `keep:${i}`, auto: base, value: true, label: '元に戻す' }, ...director] }]
    }),
    extra: extra.lines.filter((l) => l.known && l.value).map((l, _, all) => {
      const n = all.filter((x) => x.key === l.key).indexOf(l); const id = `extra:${l.key}:${n}`
      const before = original.all(l.key)[n]
      const blank = !NEEDED.has(l.key) || (l.key !== 'editorial-director' && !!before && !(l.key === 'name-kana' && original.has('annote'))) || !!edits[`fill:${l.key}:${n}`]
      return { id, auto: autos[id], text: l.raw, value: l.value, blank, solo: people.map((c) => !bare(c.firstName)), roman, acts: [...swapAct(id, l.value), ...(movers[`${l.key} ${l.value}`] || []).map((c, _i, all2) => ({ id: `keep:${index.get(c)}`, auto: origin(c), value: true, label: all2.length > 1 ? `${c.lastName}を元に戻す` : '元に戻す' })), ...(blank ? [{ id, auto: autos[id], value: '', label: before ? '元に戻す' : '加えない' }] : [])] }
    }).filter((e) => !oldLines.has(e.text)),
  }
  for (const c of rows) {
    const changed = changes.some((x) => x.field === c.field)
    const list = editable[c.field] || (changed ? [{ id: c.field, auto: autos[c.field], text: next[c.field], value: next[c.field], blank: true, acts: [{ id: c.field, auto: autos[c.field], value: '', label: '元に戻す' }] }] : [])
    const all = [...list, ...blanks.filter((b) => b.field === c.field).map((b) => ({ ...b, solo: people.map((x) => !bare(x.firstName)) }))]
    if (all.length) c.edit = all
  }
  const share = people.length ? Object.fromEntries(SHARED.filter((n) => n !== 'original-author').map((n) => [`extra:${n}:0`, shareKey(n, people)])) : {}
  if (people.length === 1 && main.length === 1) share['extra:original-author:0'] = share['fill:original-author:0'] = shareKey('original-author', people)
  for (const n of ['name-apa', 'name-latin']) if (share[`extra:${n}:0`]) share[`fill:${n}:0`] = share[`extra:${n}:0`]
  for (const c of romans) share[`print:${index.get(c)}`] = `latin:${nameKey(c)}`
  return { issues, changes, rows, next, need, candidates, edited: Object.keys(edits).length ? applied.size : 0, share }
}

// 「著者：山田太郎　編者：佐藤花子、鈴木一郎」のように、役割ごとに並べる
const byRole = (cs) => [...new Set(cs.map((c) => c.creatorType))].map((t) => `${roleOf(t)}：${cs.filter((c) => c.creatorType === t).map(fullName).join('、')}`).join('　')

// 文献全体を点検する。著者ごとの読みと、文献どうしの食い違いも調べる
export function checkAll(items, options = {}) {
  const targets = items.filter((d) => isTarget(d))
  const used = {}
  for (const d of targets) {
    const people = mainCreators(d).filter((c) => !c.name)
    const e = new Extra(d.extra)
    const r = splitKana(e.get('name-kana') || (isReading(e.get('annote')) ? e.get('annote') : ''), people.length, people)
    r?.forEach((x, i) => {
      if (isKanaName(people[i].lastName) || !isReading(x.family)) return // ローマ字のまま使う著者の name-kana は、読みではない
      const k = nameKey(people[i]); const v = `${toHiragana(x.family)} ${toHiragana(x.given)}`
      ;(used[k] ??= {})[v] = (used[k][v] || 0) + 1
    })
  }
  // 同じ著者のほかの文献にある name-full などを集める。食い違うものは使わない
  const found = {}
  for (const d of targets) {
    const all = mainCreators(d); const e = new Extra(d.extra)
    if (!all.length || all.some((c) => c.name)) continue
    for (const n of SHARED) { if (n === 'original-author' && (all.length > 1 || e.all(n).length > 1)) continue; const v = e.get(n); if (v && (n === 'name-full' || v.includes('||'))) (found[shareKey(n, all)] ??= new Set()).add(v) }
  }
  const library = Object.fromEntries(Object.entries(found).filter(([, v]) => v.size === 1).map(([k, v]) => [k, [...v][0]]))
  const dots = new Set(targets.flatMap((d) => mainCreators(d)).filter((c) => !c.name && isKanaName(c.lastName) && dotted(c)).map(nameKey))
  const singles = new Set(items.flatMap((d) => (d.creators || []).map((c) => c.name)).filter((n) => n && isKanaName(n)))
  // その文献自身の書き換えは除く。自分の案の元になると、書き換えと元の案を区別できなくなる
  const sharedFor = (key) => {
    const session = {}; const kana = new Set(singles)
    for (const [k, mine] of Object.entries(options.edits || {})) if (k !== key) for (const [id, e] of Object.entries(mine)) { if (e.share && e.value) session[e.share] = e.value; if (/^creators:/.test(id) && typeof e.value === 'string') kana.add(e.value) }
    return { session, library, dots, kana: (v) => kana.has(v) }
  }
  const authors = {}
  const results = targets.map((d) => {
    const r = check(d, { ...options, edits: options.edits?.[d.key], shared: sharedFor(d.key) })
    for (const c of mainCreators(d)) {
      const k = nameKey(c)
      if (!k) continue
      if (used[k] && Object.keys(used[k]).length > 1) r.issues.push({ code: 'kana-differs', level: 'check', fix: 'manual', text: `${k.replace('|', '')}の読みが、文献によって違います：${Object.keys(used[k]).join('／')}` })
      if (used[k] && Object.keys(used[k]).length > 1 && !r.rows.some((x) => x.field === 'extra')) r.rows.push({ field: 'extra', label: LABEL.extra, before: d.extra || '', after: '（どの読みが正しいか確かめる）', todo: true })
    }
    for (const k of r.need) {
      const a = (authors[k] ??= { key: k, items: [], candidates: [] })
      a.items.push(d.key); a.candidates.push(...(r.candidates[k] || []))
    }
    return { key: d.key, itemType: d.itemType, title: d.title, date: d.date, creators: d.creators || [], type: TYPE[d.itemType] || d.itemType, within: d.bookTitle || d.publicationTitle || '', people: byRole(d.creators || []), edited: r.edited, share: r.share, issues: r.issues, changes: r.changes, rows: r.rows, next: r.next }
  })
  for (const a of Object.values(authors)) { a.used = [...new Set([...Object.keys(used[a.key] || {}), ...a.candidates])]; delete a.candidates }
  const other = items.filter(looksJapanese).map((d) => ({ key: d.key, title: d.title, language: d.language || '' }))
  return { total: items.length, targets: targets.length, results, authors: Object.values(authors).sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key, 'ja')), other }
}
