// 姓と名の読みの候補を出す。姓だけ、名だけでは人名と判定されにくいので、ありふれた名や姓を補って解析する
import { loadDictionary, Tokenizer } from 'lindera-nodejs'
import { toHiragana } from './kana.js'

export function createReader(dir) {
  const tokenizer = new Tokenizer(loadDictionary(dir), 'normal')
  const reading = (tokens) => toHiragana(tokens.map((t) => { const v = t.details[6]; return v && v !== '*' ? v : t.surface }).join(''))
  const list = (text, cut) => {
    const all = [tokenizer.tokenize(text), ...tokenizer.tokenizeNbest(text, 20).map((r) => r.tokens)].map(reading)
    return [...new Set(all.filter((r) => cut.test(r)).map((r) => r.replace(cut, '')))].filter((r) => /^[ぁ-ゖー]+$/.test(r)).slice(0, 5)
  }
  return (key) => {
    const [family, given] = key.split('|')
    return { family: family ? list(`${family}太郎`, /たろう$/) : [], given: given ? list(`田中${given}`, /^たなか/) : [] }
  }
}
