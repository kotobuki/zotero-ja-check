const token = location.hash.slice(1)
const $ = (id) => document.getElementById(id)
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) k.includes('-') || k === 'role' ? e.setAttribute(k, v) : (e[k] = v)
  e.append(...kids.flat().filter((x) => x != null)); return e
}
const FIX = { auto: '修正案あり', choose: '読みを選ぶ', name: '名前を確認', manual: '手で確認' }
let data = null
let filter = 'all'
let query = ''
const drafts = {}
const selected = new Map() // 文献のキー → 選んだときの修正案
let shownItems = []
try { const s = JSON.parse(localStorage.styles || '{}'); $('notes').checked = !!s.notes; $('apa').checked = !!s.apa } catch { /* 初期値のまま */ }
const styles = () => ({ notes: $('notes').checked, apa: $('apa').checked })
const person = (key) => key.replace('|', ' ')

async function call(name, body = {}) {
  const res = await fetch(`/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': token }, body: JSON.stringify({ styles: styles(), ...body }) })
  const v = await res.json()
  if (!res.ok) throw new Error(v.error)
  return v
}
async function load(name, body) {
  try { data = await call(name, body); render() } catch (e) { $('summary').textContent = e.message || '点検ツールに接続できません。ターミナルで動いているか確かめてください。'; $('summary').className = 'error' }
}
const print = (r) => JSON.stringify(r.changes)
const picks = () => data.results.filter((r) => selected.has(r.key))
const authorsOf = (r) => r.creators.filter((c) => c.creatorType === 'author' || c.creatorType === 'editor').map((c) => `${c.lastName || c.name}|${(c.firstName || '').replace(/^[，,]\s*/, '')}`)
function renderPick() {
  $('pick').hidden = !data.writable || $('items').hidden || !data.results.some((r) => r.changes.length)
  $('count').textContent = `${selected.size}件を選択中`
  $('review').disabled = $('pick-none').disabled = !selected.size
}
const STATUS = { written: '書き込みました', unchanged: '変更はありませんでした', differs: '要確認', failed: '書き込めませんでした', undone: '元に戻しました', pending: '結果が不明です' }
function renderDone(done) {
  const n = (s) => done.filter((d) => d.status === s).length
  const bad = done.filter((d) => d.message)
  $('done').replaceChildren(h('article', { className: 'result' },
    h('strong', {}, ['written', 'undone', 'unchanged', 'differs', 'failed'].filter(n).map((s) => `${s === 'failed' ? '処理できなかった文献' : STATUS[s]}：${n(s)}件`).join('、') || '対象の文献はありませんでした'),
    data.demo ? h('p', { className: 'sub' }, '見本なので、Zoteroには書き込んでいません。') : null,
    bad.length ? h('ul', {}, bad.map((d) => h('li', {}, `${d.title || '（題名なし）'}：${d.message}`))) : null,
    h('button', { onclick: () => $('done').replaceChildren() }, '閉じる')))
  scrollTo({ top: 0 })
}
// 書き込みと取り消し。Zoteroの許可を待つ間は、画面を操作できないようにする
async function act(name, body, box, buttons) {
  const msg = h('p', { role: 'status' }, data.demo ? '処理しています…' : 'Zoteroの画面に許可を求める確認が出たら、許可してください。出ていないときは、そのままお待ちください。')
  box.append(msg); buttons.forEach((b) => { b.disabled = true })
  try {
    data = await call(name, body)
    const done = data.done
    if (name === 'write') selected.clear()
    if ($('confirm').open) $('confirm').close()
    render(); renderDone(done)
  } catch (e) { msg.className = 'error'; msg.textContent = e.message || '点検ツールに接続できません。ターミナルで動いているか確かめてください。'; buttons.forEach((b) => { b.disabled = false }) }
}
function review() {
  const list = picks()
  const mine = new Set(list.flatMap(authorsOf))
  const left = data.results.filter((r) => r.changes.length && !selected.has(r.key) && authorsOf(r).some((a) => mine.has(a)))
  const wait = list.filter((r) => r.rows.some((c) => c.read || c.ask || c.edit?.some((q) => /^print:/.test(q.id))))
  const ok = h('button', { className: 'main' }, `${list.length}件を書き込む`)
  const no = h('button', { onclick: () => $('confirm').close() }, 'やめる')
  const box = h('div')
  ok.onclick = () => act('write', { selected: list.map((r) => ({ key: r.key, changes: r.changes })) }, box, [ok, no])
  $('confirm').replaceChildren(h('h2', { id: 'confirm-title' }, `${list.length}件をZoteroに書き込みます`),
    h('p', { className: 'sub' }, '（　）で示した未入力の部分は書き込みません。書き込んだ後は「書き込みの履歴」から元に戻せます。'),
    wait.length ? h('p', { className: 'error' }, `読みか名前の確認が残っている文献が${wait.length}件あり、その部分は書き込まれません。先に「文献」の欄で確定すると、一度に書き込めます：${wait.slice(0, 3).map((r) => r.title).join('／')}${wait.length > 3 ? ' ほか' : ''}`) : '',
    left.length ? h('p', { className: 'error' }, `同じ著者や編者の文献が、ほかに${left.length}件残っています。新旧の書き方が混ざると、本文中の引用に氏名全体が出ることがあります：${left.slice(0, 3).map((r) => r.title).join('／')}${left.length > 3 ? ' ほか' : ''}`) : '',
    h('div', { className: 'scroll' }, list.map((r) => h('section', {}, h('h3', {}, r.title || '（題名なし）'), about(r), diff(r.changes)))),
    box, h('div', { className: 'actions' }, no, ok))
  $('confirm').showModal()
}
function renderHistory() {
  $('history').replaceChildren(h('p', { className: 'sub' }, '新しい順に20回分を表示します。元に戻すと、書き込んだ欄だけが前の内容に戻ります。書き込んだ後に変更した文献は戻しません。'),
    ...(data.history.length ? data.history : []).map((x) => {
      const can = x.items.some((i) => ['written', 'differs', 'pending', 'failed'].includes(i.status))
      const b = h('button', { disabled: !can }, '元に戻す'); const box = h('div')
      b.onclick = () => act('undo', { id: x.id }, box, [b])
      return h('article', {}, h('h2', {}, `${new Date(x.at).toLocaleString('ja-JP')}　${x.items.length}件`), h('details', {}, h('summary', {}, '文献の一覧'), h('ul', {}, x.items.map((i) => h('li', {}, `${i.title || '（題名なし）'}：${STATUS[i.status] || i.status}`)))), box, b)
    }), data.history.length ? '' : h('p', {}, 'まだ書き込んでいません。'))
}
// 変わる部分だけを目立たせる。変わらない行は薄くし、変わる行は、変わる語や記号に印を付ける
const words = (s) => s.match(/[—―─]+|\s+|\|+|[^\s|,，、：:／・—―─]+|./gu) || []
function common(a, b) {
  const t = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  const A = new Set(); const B = new Set()
  for (let i = 0, j = 0; i < a.length && j < b.length;) { if (a[i] === b[j]) { A.add(i++); B.add(j++) } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++ }
  return [A, B]
}
const marked = (list, keep) => {
  const out = []
  list.forEach((w, i) => { const on = !keep.has(i); const last = out.at(-1); if (last?.on === on) last.s += w; else out.push({ on, s: w }) })
  return out.map(({ on, s }) => (on ? h('mark', { className: /^[—―─]+$/.test(s) ? 'dash' : '' }, s) : s))
}
function compare(before, after) {
  const a = before.split('\n'); const b = after.split('\n')
  const [A, B] = common(a, b)
  const head = (s) => s.match(/^[^:：]+[:：]/)?.[0].toLowerCase()
  const one = a.length === 1 && b.length === 1
  const free = b.map((_, i) => i).filter((i) => !B.has(i))
  const pair = new Map()
  a.forEach((s, i) => { if (A.has(i)) return; const k = free.findIndex((j) => one || (head(s) && head(b[j]) === head(s))); if (k >= 0) pair.set(i, free.splice(k, 1)[0]) })
  const left = a.map((s, i) => (A.has(i) ? h('span', { className: 'line same' }, s) : null)); const right = b.map((s, i) => (B.has(i) ? h('span', { className: 'line same' }, s) : null))
  for (const [i, j] of pair) { const x = words(a[i]); const y = words(b[j]); const [X, Y] = common(x, y); left[i] = h('span', { className: 'line' }, marked(x, X)); right[j] = h('span', { className: 'line' }, marked(y, Y)) }
  const rest = (lines, texts) => lines.map((l, i) => l || h('span', { className: 'line' }, texts[i] ? h('mark', {}, texts[i]) : ''))
  return [rest(left, a), rest(right, b)]
}
// 文献の欄の中での確定。この文献は利用者がいま確かめたので、選択とスクロールの位置を保つ
async function settle(r, name, body, err) {
  const mine = selected.has(r.key); const y = scrollY
  try {
    data = await call(name, body)
    const now = data.results.find((x) => x.key === r.key)
    if (mine && now?.changes.length) selected.set(r.key, print(now))
    render(); scrollTo({ top: y })
  } catch (e) { err.textContent = e.message }
}
// 1つの欄に入った名前を、その場で確定する。候補が正しければ「OK」だけでよい
function nameForm(q, r) {
  const f = h('input', { value: q.family, lang: 'ja', 'aria-label': `「${q.name}」の姓` }); const g = h('input', { value: q.given, lang: 'ja', 'aria-label': `「${q.name}」の名` })
  const err = h('span', { className: 'error', role: 'alert' })
  const send = (body) => settle(r, 'name', { name: q.name, ...body }, err)
  const ok = h('button', { type: 'submit', className: q.group ? '' : 'main' }, 'OK')
  const keep = h('button', { type: 'button', className: q.group ? 'main' : '', onclick: () => send({ single: true }) }, '1つの欄のまま')
  return h('form', { className: 'ask', onsubmit: (e) => { e.preventDefault(); send({ family: f.value, given: g.value }) } },
    h('span', { className: 'sub' }, `「${q.name}」を確かめる`), h('label', {}, '姓', f), h('label', {}, '名', g), ok, keep, err)
}
// 読みの下書き。「文献」と「著者の読み」で共用する
const draftOf = (a) => (drafts[a.key] ??= { family: a.family[0] || '', given: a.given[0] || '', latin: '' })
function readingField(a, k, label, changed = () => {}) {
  const d = draftOf(a)
  const mark = () => [...chips.children].forEach((b) => b.setAttribute('aria-pressed', b.textContent === d[k]))
  const input = h('input', { value: d[k], lang: 'ja', oninput: (e) => { d[k] = e.target.value; mark(); changed() } })
  const chips = h('div', { className: 'chips' }, a[k].map((v) => h('button', { type: 'button', onclick: () => { d[k] = v; input.value = v; mark(); changed() } }, v)))
  mark()
  return h('div', {}, h('label', {}, label, h('br'), input), chips)
}
// 足りない読みを、修正案の下で確定する。この文献の全員分をまとめて確定する
function readingForm(keys, r) {
  const people = keys.map((k) => data.authors.find((a) => a.key === k)).filter(Boolean)
  const err = h('span', { className: 'error', role: 'alert' })
  const list = () => people.map((a) => { const d = draftOf(a); return { key: a.key, family: d.family, given: d.given, latin: $('apa').checked && d.edited ? d.latin : '' } })
  return h('form', { className: 'ask read', onsubmit: (e) => { e.preventDefault(); settle(r, 'confirm', { list: list() }, err) } },
    h('span', { className: 'sub' }, data.dictionary ? '読みを確かめ、違えば候補から選ぶか、書き換えてください' : '読みをひらがなで入力してください'),
    people.map((a) => {
      const [f, g] = a.key.split('|')
      return h('div', { className: 'names', role: 'group', 'aria-label': `${person(a.key)}の読み` }, readingField(a, 'family', `姓「${f}」`), g ? readingField(a, 'given', `名「${g}」`) : null,
        a.used.length ? h('span', { className: 'sub' }, `ほかの文献で使っている読み：${a.used.join('／')}`) : null)
    }),
    h('button', { type: 'submit', className: 'main' }, people.length > 1 ? `この読みで確定（${people.length}人）` : 'この読みで確定'), err)
}
// （　）の部分の入力。ほかの項目を確定しても消えないように、書き込むまで覚えておく
const typing = {}
const typingOf = (q, r) => (typing[`${r.key} ${q.id}`] ??= 'family' in q ? { family: q.family, given: q.given } : { value: q.value })
function blankInput(q, r) {
  const t = typingOf(q, r)
  const mk = (k, label, wide) => h('input', { value: t[k], className: wide ? 'wide' : '', placeholder: q.hint || '', 'aria-label': `${q.lead} ${label}`, oninput: (e) => { t[k] = e.target.value } })
  const err = h('span', { className: 'error', role: 'alert' })
  const acts = (q.acts || []).map((a) => h('button', { type: 'button', onclick: () => settle(r, 'edit', { key: r.key, id: a.id, text: q.text, act: a.label }, err) }, a.label))
  return h('span', { className: 'family' in q ? 'line fill person' : 'line fill' }, q.lead ? h('span', { className: 'sub' }, q.lead) : null,
    'family' in q ? [h('label', {}, '姓', mk('family', '姓')), h('label', {}, '名', mk('given', '名'))] : mk('value', q.hint, true), acts, err)
}
// この文献の入力欄のうち、入力したものをまとめて使う
function useTyped(r, err) {
  const list = r.rows.flatMap((c) => c.edit || []).filter((q) => q.fill).map((q) => ({ q, t: typingOf(q, r) }))
    .filter(({ q, t }) => ('family' in q ? t.family.trim() || t.given.trim() : t.value.trim() && t.value !== q.value)).map(({ q, t }) => ({ id: q.id, ...t }))
  if (!list.length) { err.textContent = '入力欄に内容を入れてください'; return }
  settle(r, 'edit', { key: r.key, list }, err)
}
// 修正案の1行と、操作のボタン。「書き換える」を押すと入力欄に変わる
function editable(q, r, content) {
  const box = h('span', { className: 'line' })
  const err = h('span', { className: 'error', role: 'alert' })
  const view = (focus) => {
    const b = q.same ? null : h('button', { type: 'button', className: 'edit', 'aria-label': `「${q.text}」を書き換える`, onclick: form }, '書き換える')
    const acts = (q.acts || []).map((a) => h('button', { type: 'button', className: 'edit', 'aria-label': `「${q.text}」：${a.label}`, onclick: () => settle(r, 'edit', { key: r.key, id: a.id, text: q.text, act: a.label }, err) }, a.label))
    box.replaceChildren(...(q.same ? [h('span', { className: 'same' }, ...content)] : content), ' ', h('span', { className: 'acts' }, b, acts), err); if (focus) b.focus()
  }
  const form = () => {
    const two = 'family' in q
    const lead = q.text.slice(0, q.text.lastIndexOf(two ? `${q.family}／` : q.value))
    const mk = (value, label, wide) => h('input', { value, className: wide ? 'wide' : '', 'aria-label': label })
    const inputs = two ? [mk(q.family, '姓'), mk(q.given, '名')] : [mk(q.value, lead || '内容', true)]
    err.textContent = ''
    box.replaceChildren(h('form', { className: 'ask', onsubmit: (e) => { e.preventDefault(); settle(r, 'edit', two ? { key: r.key, id: q.id, family: inputs[0].value, given: inputs[1].value } : { key: r.key, id: q.id, value: inputs[0].value }, err) } },
      lead ? h('span', { className: 'sub' }, lead) : null, two ? [h('label', {}, '姓', inputs[0]), h('label', {}, '名', inputs[1])] : inputs,
      h('button', { type: 'submit', className: 'main' }, 'この内容にする'), h('button', { type: 'button', onclick: () => { err.textContent = ''; view(true) } }, 'やめる'),
      two ? h('span', { className: 'sub' }, '出版物に姓だけが載っているときは、名を空欄にします。') : null, err))
    inputs[0].focus()
  }
  view(); return box
}
function cells(c, r) {
  const edits = r && c.edit ? [...c.edit] : []
  const plain = (t) => h('span', { className: 'line' }, t)
  let a; let b
  if (!c.before && !c.ask && !c.read && !edits.length) return [['（空）'], [c.todo ? c.after : h('mark', {}, c.after)]]
  if (c.todo && /^（[^）]*）$/.test(c.after)) {
    a = c.dash ? marked(words(c.before), new Set(words(c.before).map((w, i) => (/^[—―─]+$/.test(w) && w.length !== 2 ? -1 : i)))) : [c.before || '（空）']
    b = [plain(c.after)]
  } else [a, b] = compare(c.before, c.after || '（空）')
  if (c.ask && r) {
    const wait = [...c.ask]
    b.forEach((l, i) => { const k = wait.findIndex((q) => l.textContent === q.text); if (k >= 0) b[i] = nameForm(wait.splice(k, 1)[0], r) })
  }
  let fill = false
  b.forEach((l, i) => {
    const k = edits.findIndex((q) => l.textContent === q.text && (q.same || q.fill || !l.classList.contains('same')))
    if (k < 0) return
    const [q] = edits.splice(k, 1)
    if (q.fill) fill = true
    b[i] = q.fill ? blankInput(q, r) : editable(q, r, [...l.childNodes])
  })
  if (fill) {
    const err = h('span', { className: 'error', role: 'alert' })
    // 変換を確定するEnterでは送らない（Safariでは keyCode が229になる）
    b = [h('div', { className: 'fills', onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && e.target.closest('.fill')) { e.preventDefault(); useTyped(r, err) } } }, b, h('button', { type: 'button', className: 'main', onclick: () => useTyped(r, err) }, '入力した内容を使う'), err)]
  }
  return [c.before ? a : ['（空）'], b]
}
const diff = (rows, r) => h('div', { className: 'diff' }, ['', '今の内容', '修正案'].map((t) => h('span', { className: 'h hh' }, t)),
  rows.flatMap((c) => { const [a, b] = cells(c, r); return [h('span', { className: 'h' }, c.label), h('div', { className: 'pre before' }, a), h('div', { className: c.todo ? 'pre after todo' : 'pre after' }, b), c.read && r ? readingForm(c.read, r) : null] }))
const link = (key) => h('a', { href: `zotero://select/library/items/${encodeURIComponent(key)}` }, 'Zoteroで開く')
const names = (cs) => cs.map((c) => c.name || (/^[A-Za-zÀ-ɏ]/.test(c.lastName) ? `${c.lastName} ${c.firstName}` : `${c.lastName}${c.firstName}`)).join('、')

function render() {
  const found = data.results.filter((r) => r.issues.length)
  // 読みの確定などで案が変わった文献は、選択を外して見直してもらう
  for (const [k, v] of selected) { const r = data.results.find((x) => x.key === k); if (!r?.changes.length || print(r) !== v) selected.delete(k) }
  if (!data.writable) $('note').textContent = 'このZoteroは、ほかのアプリからの書き込みに対応していないため、点検だけを行います。書き込むには、Zotero 10以降が必要です。'
  $('summary').className = ''
  $('summary').textContent = `和文文献 ${data.targets}件のうち、${found.length}件に指摘があります。読みの確認が必要な著者・編者は ${data.authors.length}人です。`
  $('tab-items').textContent = `文献（${found.length}）`
  $('tab-authors').textContent = `著者・編者の読み（${data.authors.length}）`
  $('tab-other').textContent = `言語の確認（${data.other.length}）`
  renderItems(found); renderAuthors(); renderOther(); renderHistory(); renderPick()
}

function renderItems(found) {
  const list = h('div')
  const draw = () => {
    const shown = found.filter((r) => (filter === 'all' || r.issues.some((i) => i.fix === filter)) && `${r.title}${names(r.creators)}`.includes(query))
    shownItems = shown
    const seen = data.checked.length ? h('details', {}, h('summary', {}, `確認済みにした指摘（${data.checked.length}件）`), h('ul', {}, data.checked.map((c) => h('li', {}, h('span', {}, `${c.title}：${c.text}　`, h('button', { onclick: () => load('unack', { key: c.key, text: c.text }) }, '取り消す')))))) : null
    list.replaceChildren(h('p', { className: 'sub' }, `${shown.length}件を表示`), ...shown.map(itemCard), ...(seen ? [seen] : []))
  }
  const sel = h('select', { onchange: (e) => { filter = e.target.value; draw() } }, [['all', 'すべての指摘'], ...Object.entries(FIX)].map(([value, t]) => h('option', { value, selected: value === filter }, t)))
  const box = h('input', { type: 'search', placeholder: '題名・著者で絞り込む', value: query, 'aria-label': '題名・著者で絞り込む', oninput: (e) => { query = e.target.value; draw() } })
  $('items').replaceChildren(h('div', { className: 'filter' }, h('label', {}, '表示：', sel), box), list)
  draw()
}
// 文献の種類、人、年。書籍の章や記事では、載っている本や雑誌も示す
const about = (r, more) => h('p', { className: 'sub' }, h('span', { className: 'kind' }, r.type), [r.people, r.date].filter(Boolean).join('　'), r.within ? h('span', {}, `　掲載：${r.within}`) : null, more ? ['　', more] : null)
// 直す必要のない指摘を、一覧から外す。書き込む案が残っている指摘には出さない
function ackButton(r, i) {
  if (i.fix !== 'manual' && r.changes.length) return null
  const err = h('span', { className: 'error', role: 'alert' })
  return [' ', h('button', { type: 'button', className: 'edit', onclick: () => settle(r, 'ack', { key: r.key, text: i.text }, err) }, '確認済みにする'), err]
}
function itemCard(r) {
  const box = r.changes.length && data.writable ? h('label', { className: 'pick' }, h('input', { type: 'checkbox', checked: selected.has(r.key), onchange: (e) => { e.target.checked ? selected.set(r.key, print(r)) : selected.delete(r.key); renderPick() } }), 'この修正案を書き込む') : null
  return h('article', {}, box, h('h2', {}, r.title || '（題名なし）'), about(r, link(r.key)),
    h('ul', {}, r.issues.map((i) => h('li', {}, h('span', { className: `tag ${i.fix}` }, FIX[i.fix]), h('span', {}, i.text, ackButton(r, i))))),
    r.rows.length ? diff(r.rows, r) : null,
    r.edited ? h('p', { className: 'sub edited' }, r.changes.length ? `${r.edited}項目を書き換えました。` : '今の内容のままにするため、書き込む内容はありません。', h('button', { type: 'button', onclick: (e) => settle(r, 'unedit', { key: r.key }, e.target.parentNode) }, '元の案に戻す')) : null,
    r.rows.some((c) => c.todo) ? h('p', { className: 'sub' }, '点線の欄は、確認や入力が必要です。わからない項目は、空欄のままで構いません。') : null)
}

function renderAuthors() {
  const intro = h('p', { className: 'sub' }, data.dictionary ? '辞書による候補です。誤りもあるため、必ず確かめてから確定してください。候補になければ、直接入力できます。' : '辞書を使えないため、読みを直接入力してください。')
  const done = data.confirmed.length ? h('details', {}, h('summary', {}, `確認済みの読み（${data.confirmed.length}人）`), h('ul', {}, data.confirmed.map((c) => h('li', {}, `${person(c.key)}：${c.family} ${c.given}　`, h('button', { onclick: () => load('forget', { key: c.key }) }, '取り消す'))))) : null
  const fixed = data.names.length ? h('details', {}, h('summary', {}, `確認済みの名前（${data.names.length}件）`), h('ul', {}, data.names.map((n) => h('li', {}, `${n.name}：${n.single ? '1つの欄のまま' : `${n.family}／${n.given}`}　`, h('button', { onclick: () => load('unname', { name: n.name }) }, '取り消す'))))) : null
  $('authors').replaceChildren(intro, ...data.authors.map(authorCard), ...[done, fixed].filter(Boolean))
}
function authorCard(a) {
  const d = draftOf(a)
  const [f, g] = a.key.split('|')
  const err = h('p', { className: 'error', role: 'alert' })
  const latin = h('input', { value: d.latin, oninput: (e) => { d.latin = e.target.value; d.edited = true } })
  const suggest = async () => {
    if (!$('apa').checked || d.edited) return
    try { d.latin = (await call('latin', d)).latin; latin.value = d.latin } catch { /* 確定のときに分かる */ }
  }
  suggest()
  const titles = data.results.filter((r) => a.items.includes(r.key)).map((r) => r.title)
  return h('article', {}, h('h2', {}, person(a.key)), h('p', { className: 'sub' }, `${titles.length}件：${titles.slice(0, 3).join('／')}${titles.length > 3 ? ' ほか' : ''}`),
    a.used.length ? h('p', { className: 'sub' }, `ほかの文献で使っている読み：${a.used.join('／')}`) : null,
    h('div', { className: 'names' }, readingField(a, 'family', `姓「${f}」の読み`, suggest), g ? readingField(a, 'given', `名「${g}」の読み`, suggest) : null, $('apa').checked ? h('div', {}, h('label', {}, 'ローマ字（APA用）', h('br'), latin)) : null),
    h('button', { className: 'main', onclick: async () => { try { data = await call('confirm', { key: a.key, family: d.family, given: d.given, latin: $('apa').checked ? d.latin : '' }); render() } catch (e) { err.textContent = e.message } } }, 'この読みで確定'), err)
}

function renderOther() {
  $('other').replaceChildren(h('p', { className: 'sub' }, '日本語の題名ですが、言語欄が ja か jpn ではない文献です。今の引用スタイルでは欧文の書式になります。言語欄を直すと、点検の対象になります。'),
    ...data.other.map((o) => h('article', {}, h('h2', {}, o.title), h('p', { className: 'sub' }, `言語：${o.language || '（空）'}　`, link(o.key)))))
}

function save() {
  if (!data) return
  const out = ['# 和文文献の点検結果', '', $('summary').textContent, '']
  for (const r of data.results.filter((x) => x.issues.length)) {
    out.push(`## ${r.title || '（題名なし）'}`, '', `${r.type}　${r.people}　${r.date || ''}（キー：${r.key}）`, '', ...r.issues.map((i) => `- ${FIX[i.fix]}：${i.text}`), '')
    for (const c of r.rows) out.push(`**${c.label}**${c.todo ? '（手での確認や入力が必要）' : ''}`, '', '````', '今の内容', c.before || '（空）', '', '修正案', c.after || '（空）', '````', '')
  }
  if (data.other.length) out.push('## 言語欄の確認が必要な文献', '', ...data.other.map((o) => `- ${o.title}（言語：${o.language || '空'}、キー：${o.key}）`), '')
  const url = URL.createObjectURL(new Blob([out.join('\n')], { type: 'text/markdown' }))
  h('a', { href: url, download: '和文文献の点検結果.md' }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const tabs = ['items', 'authors', 'other', 'history']
for (const t of tabs) $(`tab-${t}`).onclick = () => { tabs.forEach((x) => { $(x).hidden = x !== t; $(`tab-${x}`).setAttribute('aria-selected', x === t) }); if (data) renderPick() }
$('pick-all').onclick = () => { for (const r of shownItems) if (r.changes.length) selected.set(r.key, print(r)); render() }
$('pick-none').onclick = () => { selected.clear(); render() }
$('review').onclick = review
for (const id of ['notes', 'apa']) $(id).onchange = () => { localStorage.styles = JSON.stringify(styles()); load('check') }
$('reload').onclick = () => load('check', { reload: true })
$('save').onclick = save
load('check')
