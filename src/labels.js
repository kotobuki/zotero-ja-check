// 文献の種類と役割の表示名。種類の名前は、Zotero 10の日本語表示に合わせる
export const TYPE = {
  artwork: '芸術作品', audioRecording: '録音', bill: '議案', blogPost: 'ブログ記事', book: '書籍', bookSection: '書籍の章', case: '訴訟', computerProgram: 'ソフトウェア',
  conferencePaper: '学会発表', dataset: 'データセット', dictionaryEntry: '辞書項目', document: '文書', email: '電子メール', encyclopediaArticle: '百科事典項目', film: '映画',
  forumPost: '掲示板への投稿', hearing: '公聴会', instantMessage: 'インスタントメッセージ', interview: 'インタビュー', journalArticle: '学術論文', letter: '手紙', magazineArticle: '雑誌記事',
  manuscript: '原稿', map: '地図', newspaperArticle: '新聞記事', patent: '特許', podcast: 'ポッドキャスト', preprint: 'プレプリント', presentation: 'プレゼンテーション',
  radioBroadcast: 'ラジオ放送', report: 'レポート', standard: '標準', statute: '法律', thesis: '学位論文', tvBroadcast: 'テレビ放送', videoRecording: '録画', webpage: 'ウェブページ',
}
export const ROLE = {
  author: '著者', editor: '編者', translator: '訳者', contributor: '寄稿者', bookAuthor: '書籍の著者', seriesEditor: '叢書の編者', reviewedAuthor: '書評対象の著者',
  commenter: '評者', presenter: '発表者', director: '監督', interviewee: '話し手', interviewer: '聞き手', recipient: '受取人', artist: '作者', programmer: '開発者', podcaster: '配信者',
}
export const roleOf = (type) => ROLE[type] || type
