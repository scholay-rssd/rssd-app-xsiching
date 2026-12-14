import {
  BriefcaseBusiness,
  CalendarDays,
  Coins,
  Compass,
  Dices,
  Hand,
  Heart,
  MessageSquareText,
  ScanFace,
  ScrollText,
} from 'lucide-react'
import { METHOD_LABELS } from '../../lib/thread.js'

export const HOME_CARD_COVER = (id) => `/stage/motifs/home-cards/${id}.webp`
// 立绘文件名不带 hash，nginx 会缓存 WebP 七天；版本参数确保换装后老客户端立即刷新。
export const DAOZHANG_PORTRAIT = (emotion) => `/stage/daozhang/emotion-${emotion}.webp?v=20260805`
// 每个入口一张示意底图（256px webp，够 2 倍屏用）：图观类垫在待上传位，
// 其余入口垫在预备态卡的图位上，文件名即入口 id。
export const ENTRY_PLATE = (id) => `/stage/motifs/vision/${id}.webp`

// 每类问事备几句开场白：预备态先填第一句，输入框里的骰子可换一句。
// 都写成缘主的口气（这是要发给大师的话，不是界面文案），简体不转繁——
// textarea 的值本就不参与简繁折算，也该原样交给后端。
export const PROMPT_SETS = {
  general: [
    '有件事我拿不定主意，想请您帮我看看。',
    '最近心里不太踏实，又说不清缘由，想请您指点一二。',
    '眼下有个选择摆在面前，想请您帮我掂量掂量。',
    '想问问近来的运势起落，该收还是该放。',
  ],
  love: [
    '想请您帮我看看姻缘与感情上的进退，我心里有些拿不准。',
    '和一个人相处得不太顺，想请您看看这段缘分的走向。',
    '眼下还没遇到合适的人，想问问姻缘什么时候到。',
    '想请您看看我与对方合不合，是该进还是该退。',
  ],
  career: [
    '最近事业上有些迷茫，想请您帮我理一理方向与时机。',
    '手上有个机会要不要接，想请您帮我看看时机。',
    '想问问近来在职场上是该守成，还是该进取。',
    '与同事上司相处得别扭，想请您看看我该如何自处。',
  ],
  wealth: [
    '想请您参详一下财运与用度上的得失，我该如何稳一步。',
    '手头有笔钱想做打算，想请您看看宜动还是宜守。',
    '想问问近来的财星走向，有没有该避开的坑。',
    '开销总是压不住，想请您帮我看看症结在哪。',
  ],
}

// 通用问事：承接不落专类的随心所问（欢迎页「开始问卦」也落此入口）
// 不预填开场白（随心而问，进来就是空白），但骰子照样能摇一句出来。
export const GENERAL_ENTRY = {
  id: 'general',
  label: '問事',
  note: '凡事皆可 · 隨心而問',
  kind: 'chat',
  prompts: PROMPT_SETS.general,
  Icon: MessageSquareText,
  cover: HOME_CARD_COVER('general'),
}

// 常用问卦：纯文开场 + 需图观察
export const COMMON_ENTRIES = [
  {
    id: 'love',
    label: '問姻緣',
    note: '相處困惑 · 感情進退',
    kind: 'chat',
    prompt: PROMPT_SETS.love[0],
    prompts: PROMPT_SETS.love,
    Icon: Heart,
    cover: HOME_CARD_COVER('love'),
  },
  {
    id: 'career',
    label: '問事業',
    note: '機會選擇 · 職場進退',
    kind: 'chat',
    prompt: PROMPT_SETS.career[0],
    prompts: PROMPT_SETS.career,
    Icon: BriefcaseBusiness,
    cover: HOME_CARD_COVER('career'),
  },
  {
    id: 'wealth',
    label: '問財運',
    note: '收支節奏 · 風險取捨',
    kind: 'chat',
    prompt: PROMPT_SETS.wealth[0],
    prompts: PROMPT_SETS.wealth,
    Icon: Coins,
    cover: HOME_CARD_COVER('wealth'),
  },
  {
    id: 'palm',
    label: '看手相',
    note: '掌形掌紋 · 趣味參詳',
    kind: 'vision',
    purpose: 'palm',
    Icon: Hand,
    cover: HOME_CARD_COVER('palm'),
  },
  {
    id: 'face',
    label: '看面相',
    note: '五官神態 · 趣味參詳',
    kind: 'vision',
    purpose: 'face',
    Icon: ScanFace,
    cover: HOME_CARD_COVER('face'),
  },
  {
    id: 'fengshui',
    label: '看風水',
    note: '住宅佈局 · 方位參考',
    kind: 'vision',
    purpose: 'fengshui',
    Icon: Compass,
    cover: HOME_CARD_COVER('fengshui'),
  },
]

// 特色术数：欢迎页只展示入口，提交时一律把自然语言意图交给 Agent。
export const RITUAL_ENTRIES = [
  {
    id: 'huangli',
    label: '今日一籤',
    note: '僅作提示 · 不會保存',
    kind: 'ritual',
    prompt: '请为我看看今日黄历与今日宜忌，并点明今日卦象大意。',
    Icon: CalendarDays,
    cover: HOME_CARD_COVER('huangli'),
  },
  {
    id: 'liuyao',
    label: '六爻起卦',
    note: '一事一卦 · 進退參考',
    kind: 'ritual',
    prompt: '想请您为我起一卦六爻，参详眼前这件事的进退吉凶。',
    Icon: Dices,
    cover: HOME_CARD_COVER('liuyao'),
  },
  {
    id: 'bazi',
    label: '命理八字',
    note: '五行結構 · 階段趨勢',
    kind: 'ritual',
    prompt: '想请您为我排八字，看看五行结构与阶段趋势。',
    Icon: ScrollText,
    cover: HOME_CARD_COVER('bazi'),
  },
]

// 欢迎页全站广播：脱敏缘主 + 实时行为（本地轮播示意）
// 首页走马灯。这里从前是 20 条写死的假广播（「缘主 李* 刚刚问了姻缘走向」之类），
// 挂着「全站缘主动态」在滚——那不是占位文案，是**伪造的社交证明**，
// 出海版尤其碰不得（各地消费者保护口径都把「编造用户活动」算作欺骗性做法）。
// 现在取自 /api/activity 的真事件，且一个人都不指名：只报「刚才有人起了一卦六爻」。
// 取不到或还没有活动，整条灯带就不出现——不拿假的填。

// 状态2入口条：通用问事 + 常用 + 术数（单行居中轮播，三倍铺开做无尽循环）
export const PREP_ENTRIES = [GENERAL_ENTRY, ...COMMON_ENTRIES, ...RITUAL_ENTRIES]
export const PREP_LOOP_COPIES = 3
export const PREP_LOOP_ENTRIES = Array.from({ length: PREP_LOOP_COPIES }, (_, copy) => (
  PREP_ENTRIES.map((entry) => ({
    ...entry,
    copy,
    key: `${copy}-${entry.id}`,
  }))
)).flat()

// 预备态顶部介绍：起源 / 易学原理 / 问事心法（随横向入口切换）
// 配图与首页卡片同一套金线motif，按入口 id 取（HOME_CARD_COVER）
export const PREP_INTROS = {
  general: {
    origin: '你可以直接說眼前最困擾的一件事，不必先懂術數，也不必自己挑方法。',
    principle: '把發生了什麼、你最在意什麼，以及想看清哪一步說具體，道長會據此選擇合適的參詳方式。',
    mindset: '解讀用來幫你整理思路與下一步，不替你作決定。',
  },
  love: {
    origin: '適合梳理曖昧、相處困惑、復合或關係進退等感情問題。',
    principle: '請說清彼此目前的關係、最近發生的事，以及你最想確認的問題。',
    mindset: '解讀只作參考，不替代坦誠溝通，也不替任何一方作承諾。',
  },
  career: {
    origin: '適合比較工作機會、轉職方向、合作選擇或一件職場難題的進退。',
    principle: '請補充你的現況、正在比較的選項，以及最晚需要在何時作決定。',
    mindset: '把結果當作整理條件與風險的另一個視角，重要決定仍要結合現實資訊。',
  },
  wealth: {
    origin: '適合梳理收支節奏、資源安排與風險取捨，不提供買賣指令或收益承諾。',
    principle: '請說清你面對的具體選擇、可承受的損失，以及希望改善的時間範圍。',
    mindset: '涉及投資、借貸或稅務時，請以持牌專業人士和正式資料為準。',
  },
  palm: {
    origin: '上傳清晰的手掌照片，可按傳統手相觀察掌形與看得清的主線。',
    principle: '請讓掌心自然攤開、光線均勻；看不清的地方不會補猜。',
    mindset: '手相只作民俗趣味參詳，不代表你的真實性格、健康、壽命或關係結果。',
  },
  face: {
    origin: '上傳正面、清晰、自然光且無遮擋的面部照片，可作傳統面相趣味參詳。',
    principle: '只觀察照片中看得清的三停、五官與神態，不以膚色、妝容或光線推斷健康。',
    mindset: '面相不評美醜，也不代表你的真實性格、貧富或人生結果。',
  },
  fengshui: {
    origin: '適合查看房間可見佈局、門窗床灶的相對位置，或結合明確坐向作八宅方位參考。',
    principle: '只看照片時不會猜坐向；需要個人化方位時，還要補充出生年份與出生性別。',
    mindset: '任何調整都應先服從採光、通風、消防、結構與日常使用安全。',
  },
  huangli: {
    origin: '可查今天或指定日期的日干支、建除與通書宜忌。',
    principle: '請說清日期和要辦的事，道長會優先解釋與搬家、簽約、出行等所問相關的條目。',
    mindset: '黃曆提供公共日宜忌，不判斷個人成敗；這張今日一籤也不會保存到問卦記錄。',
  },
  liuyao: {
    origin: '適合問一件具體事情能否推進、阻力在哪裡，或一段關係接下來如何發展。',
    principle: '先把問題說具體，再按提示擲六次銅錢；同一件事只保留這一卦。',
    mindset: '卦象用來看趨勢、助力與阻力，不為了得到更滿意的答案反覆重擲。',
  },
  bazi: {
    origin: '適合了解八字的五行結構、日主強弱與十年大運等階段趨勢。',
    principle: '需要完整出生日期與時辰；要看大運時，還需補充排盤所用的出生性別。',
    mindset: '生辰屬敏感資料，提交前會說明保存方式；解讀提供參考，不把你定成一種人。',
  },
}

export const OPENING_LINES = {
  late: '夜深了，心裡還放不下的事，多半值得認真聽一聽。',
  dawn: '天將明，正適合把紛亂的念頭慢慢理清。',
  morning: '晨氣清明。坐吧，今日想從哪件事說起？',
  day: '爐上茶溫。你心裡裝著什麼，慢慢說。',
  dusk: '日影漸斜，正好靜下來聽聽自己的心。',
  night: '掌燈了。今夜想起的事，不妨說與貧道聽。',
}

// 欢迎页主标题：逐字浮现（'\n' 处换行）
export const HERO_HEADLINE = Array.from('心有所問，\n不妨細細道來。')

export const PREP_HISTORY_LIMIT = 10

export function fmtPrepHistoryDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const md = `${d.getMonth() + 1}/${d.getDate()}`
  return d.getFullYear() === new Date().getFullYear() ? md : `${String(d.getFullYear()).slice(2)}/${md}`
}

export function prepHistoryTitle(item) {
  // 没落过消息的空壳会话后端已不返回，所以 preview 一定有内容
  const summary = item?.reader_summary || {}
  return summary.question || item?.title || item?.preview || ''
}

// 起卦时落定的术数属性（卡片右上角）
export function prepHistoryMethod(item) {
  return METHOD_LABELS[item?.reader_summary?.method] || '問卦'
}

export function openingLine(now = new Date()) {
  const hour = now.getHours()
  if (hour < 1 || hour >= 23) return OPENING_LINES.late
  if (hour < 5) return OPENING_LINES.dawn
  if (hour < 10) return OPENING_LINES.morning
  if (hour < 17) return OPENING_LINES.day
  if (hour < 19) return OPENING_LINES.dusk
  return OPENING_LINES.night
}

export const AWAITING_STATUS_LINES = [
  '收图入观…',
  '先看轮廓…',
  '再理脉络…',
  '参详未完…',
]
