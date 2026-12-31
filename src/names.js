// 1つの欄に入った日本語の名前を、姓と名に分ける候補。確定するのは利用者
import { isKanaName } from './kana.js'

const GROUP = /(会|会議|省|庁|局|部|課|室|社|所|館|院|校|大学|学部|学科|研究科|研究室|研究会|協会|学会|財団|法人|機構|組合|連盟|連合|委員|委員会|編集部|事務局|センター|グループ|プロジェクト|チーム|ラボ|新聞|放送|出版|書店|書房|銀行|政府|内閣|[都道府県市区町村])$/

export function guessName(name) {
  const n = String(name || '').trim()
  const none = { family: '', given: '', group: true }
  if (GROUP.test(n)) return none
  const comma = n.split(/\s*[，,]\s*/)
  if (comma.length === 2 && comma.every(Boolean)) return { family: comma[0], given: comma[1], group: false }
  if (isKanaName(n)) {
    // 「アンナ・マリア・ロッシ」は、最後を姓とみなす
    const m = n.match(/^(.+)[・\s　]+([^・\s　]+)$/)
    return m ? { family: m[2], given: m[1], group: false } : none
  }
  const parts = n.split(/[\s　]+/)
  if (parts.length === 2) return { family: parts[0], given: parts[1], group: false }
  const c = [...n]
  if (parts.length > 1 || c.length < 2 || c.length > 6) return none
  const at = c.length === 2 ? 1 : 2
  return { family: c.slice(0, at).join(''), given: c.slice(at).join(''), group: false }
}
