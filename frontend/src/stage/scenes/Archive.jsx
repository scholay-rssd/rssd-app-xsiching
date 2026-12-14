// 卦历（案卷阁 /dossier）：你问过的每一卦在此成卷存档（重设计提案 §4.1 案卷 / 应验回访）。
// 列表（卷轴条目）→ 点开卷轴回放（events 静态对话记录）→「就此事再问」回大殿续问。
// 「验」印已后端化：PATCH /api/v2/agent/conversations/{id} {"verify"}，列表响应带 verify 初值；
// v1 的 localStorage 旧印（st:verify:<id>）首次进阁批量迁给后端后清除，出错静默回退本地。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  BookUser,
  Brain,
  CalendarClock,
  Check,
  Network,
  Pencil,
  Plus,
  Save,
  ScrollText,
  Trash2,
  UserRound,
  UsersRound,
} from 'lucide-react'
import { requestJson } from '../../core/api.js'
import { useAuth } from '../../core/auth.jsx'
import { useSceneNav } from '../transition'
import { ScrollOverlay, JadeModal, toast, useModal } from '../components/overlays.jsx'
import MemoryVault from '../components/MemoryVault.jsx'
import ArchiveVault from '../components/ArchiveVault.jsx'
// 「给人看的那份正文」与对话页同一口径（见 thread.js）
import { readerText } from '../lib/thread.js'
import { patchVerify } from '../lib/convo.js'
import { archivePresentation } from '../lib/agentPresentation.js'
import { BAZI_SHICHEN, shichenOfTime } from '../lib/baziShichen.js'
import { confirmAction } from '../lib/embed.js'
import './archive.css'

// ---------- 请求统一走设备会话层：静默续期 + 401 单次重试 ----------
const req = requestJson

// ---------- 「验」印三态（事实源在后端 verify 字段；本地只作旧账与降级） ----------
const MARKS = ['pending', 'hit', 'miss']
const MARK_PREFIX = 'st:verify:'
const markKey = (id) => MARK_PREFIX + id

function readLocalMark(id) {
  try {
    const v = localStorage.getItem(markKey(id))
    return MARKS.includes(v) ? v : 'pending'
  } catch {
    return 'pending'
  }
}

// v1 旧印迁移：本地 st:verify:* 批量 PATCH 给后端，成了就清；
// 后端没接住的留在本地，下次进阁再迁（全程静默，不打扰用户）。
async function migrateLocalMarks(shouldContinue = () => true) {
  let keys = []
  try {
    keys = Object.keys(localStorage).filter((k) => k.startsWith(MARK_PREFIX))
  } catch {
    return
  }
  for (const key of keys) {
    if (!shouldContinue()) return
    let value = null
    try { value = localStorage.getItem(key) } catch { value = null }
    if (!MARKS.includes(value)) {
      try { localStorage.removeItem(key) } catch { /* 清不掉也无碍 */ }
      continue
    }
    try {
      await patchVerify(key.slice(MARK_PREFIX.length), value)
      localStorage.removeItem(key)
    } catch {
      /* 静默：留着下次再迁 */
    }
  }
}

// ---------- 回放数据整理 ----------
const EMOTIONS = new Set(['calm', 'muse', 'surprise', 'grave', 'delight', 'admonish', 'smile', 'solemn'])
const RITUAL_TEXT = {
  liuyao_toss: '——銅錢三擲，六爻乃成——',
  meihua_nianzhi: '——捻指起數——',
}

// 事件按 done 分段成一轮轮演出；第 i 轮配第 i 条用户消息（后端一问一轮，末尾必发 done/error）。
// 消息与事件的 seq 各自独立计数，不能混排，只能按轮配对。
function buildTurns(data) {
  const asks = (data?.messages || []).filter((m) => m.role === 'user')
  const segments = []
  let cur = []
  for (const ev of data?.events || []) {
    // **error 也是一轮的收口。** 失败轮没有 done（轮体抛异常时外壳只发 error），
    // 只认 done 的话那一轮不会闭合，后面每一轮的「缘主问」都跟着错位一格——
    // 缘主翻案卷看到的是「问 A 配答 B」。而失败轮现在是常规路径
    // （流中途断会先落库再发 error、部署关停也发 error）。
    if (ev.event === 'done' || ev.event === 'error') {
      if (ev.event === 'error') cur.push(ev)   // 那句「没能算完」要留在这一轮里
      segments.push(cur)
      cur = []
    } else if (ev.event === 'rewind') {
      // executor 作废重打（模型输出过协议乱码）：撤掉的那段残缺 say 是垃圾，
      // 完整重打版在后面。不滤的话，案卷里「残缺前缀 + 重打全文」连着展示。
      //
      // **只撤一个 round**：data.kept 是后端回滚之后剩下的正文。从前这里无条件
      // 滤掉整轮的 say——而 executor 撤的只是一个 round，round 1 里那句缘主真正
      // 需要的话跟着一起没了；落库的正文里它还在，于是案卷阁的事件流与断语正文
      // 长期对不上。逐条按 kept 前缀留：拼接规则与后端 Rhythm.parts、
      // 对话页 appendSay 三处同款（同段连读、换段空行）。
      const kept = typeof ev.data?.kept === 'string' ? ev.data.kept : null
      if (!kept) {
        // kept 缺失（老后端）或撤干净了：整轮清，与从前逐字相同
        cur = cur.filter((e) => e.event !== 'say')
      } else {
        let acc = ''
        cur = cur.filter((e) => {
          if (e.event !== 'say') return true
          const text = ((e.data || {}).text || '').trim()
          if (!text) return false
          const merged = acc + (acc ? ((e.data || {}).sep ? '\n\n' : '') : '') + text
          if (kept.startsWith(merged)) { acc = merged; return true }
          return false
        })
      }
    } else {
      cur.push(ev)
    }
  }
  if (cur.length) segments.push(cur)
  const turns = []
  for (let i = 0; i < Math.max(asks.length, segments.length); i++) {
    // 取「给人看的那份」：落库的 content 是给模型的，可能带 ask 协议尾巴
    // （【缘主已完成】{...}），也可能整段是机器载荷（图观摘要、组件排出的盘）。
    // 案卷是给缘主翻的，不该在这里露出这些。
    turns.push({ ask: readerText(asks[i]), events: segments[i] || [] })
  }
  return turns
}

// ---------- 回放里的 Agent presentation 缩略卡 ----------
function PresentationYao({ yang, moving }) {
  return (
    <span className="st-arc-yao-row">
      <i className={yang ? 'st-arc-yao' : 'st-arc-yao st-arc-yao-yin'} aria-hidden="true" />
      <em className="st-arc-yao-marks">{moving ? '動' : ''}</em>
    </span>
  )
}

function ChartCard({ card }) {
  const payload = card?.payload && typeof card.payload === 'object' ? card.payload : {}
  // 盘面 card 与图观记录都走同一个通用 presentation 投影。
  const {
    summary, details, graphNodes, yao, moving, tags, title,
  } = archivePresentation(payload)

  return (
    <div className="st-arc-card" role="group" aria-label={title}>
      <p className="st-arc-card-title">
        <b>{title}</b>
        {summary.sub && <span className="st-arc-card-sub-inline">{summary.sub}</span>}
      </p>
      {yao && (
        <div className="st-arc-hex" aria-hidden="true">
          {yao.map((yang, index) => (
            <PresentationYao
              key={index}
              yang={yang}
              moving={moving.includes(6 - index)}
            />
          ))}
        </div>
      )}
      {summary.verdict && <p className="st-arc-card-sub">{summary.verdict}</p>}
      {tags.length > 0 && <p className="st-arc-card-sub">{tags.join(' · ')}</p>}
      {details.slice(0, 4).map((item, index) => (
        typeof item?.label === 'string' && (typeof item?.value === 'string' || typeof item?.value === 'number')
          ? <p className="st-arc-card-sub" key={`${item.label}-${index}`}>{item.label}：{item.value}</p>
          : null
      ))}
      {!summary.verdict && tags.length === 0 && details.length === 0 && (
        <p className="st-arc-card-sub">
          {graphNodes.length > 0 ? '盤面資料已保存在這次問卦記錄中。' : '相關資料已保存在這次問卦記錄中。'}
        </p>
      )}
    </div>
  )
}

// 卦书卷轴（card:reading_scroll）：分节标题 + 正文
function ReadingScrollCard({ payload }) {
  const sections = Array.isArray(payload?.sections) ? payload.sections : []
  if (!sections.length) return null
  return (
    <section className="st-arc-book" aria-label="解讀詳情">
      {sections.map((s, i) => (
        <div className="st-arc-book-sec" key={i}>
          {s.title && <h4>{s.title}</h4>}
          <p>{s.text}</p>
        </div>
      ))}
    </section>
  )
}

// 一轮演出的静态记录：say 按情绪着色、ritual 作分隔句、card 立卡；choices/meta 略过
function TurnEvents({ events }) {
  return events.map((ev) => {
    const d = ev.data || {}
    if (ev.event === 'say') {
      const emo = EMOTIONS.has(d.emotion) ? d.emotion : 'calm'
      // **认 sep**：它标着「这一句另起一段」，是后端按模型写的空行判出来的
      // （见 daozhang.Rhythm）。案卷阁从前不认，于是同一段断语在对话页是分段的、
      // 在这里是每句一段——同一份文字两种排版，缘主会以为看错了卷。
      return (
        <p
          key={ev.seq}
          className={`st-arc-say st-arc-emo-${emo}${d.sep ? ' is-para' : ''}`}
        >
          {d.text}
        </p>
      )
    }
    if (ev.event === 'ritual') {
      return <p key={ev.seq} className="st-arc-ritual">{RITUAL_TEXT[d.kind] || '——起卦——'}</p>
    }
    if (ev.event === 'card') {
      if (d.card_type === 'reading_scroll') return <ReadingScrollCard key={ev.seq} payload={d.payload} />
      return <ChartCard key={ev.seq} card={d} />
    }
    if (ev.event === 'error') {
      return <p key={ev.seq} className="st-arc-note">（這一段當時中斷，沒有留下完整回覆。）</p>
    }
    // 红线②：这一轮的断语当时被判定不依盘面、已经撤回过。
    // 案卷阁从前不认这个事件——同一段话在对话页里压暗标着存疑，翻到案卷阁却是
    // 一段没有任何说明的权威断语。**存疑必须跟着话走到每一个显示它的地方。**
    if (ev.event === 'retract') {
      return (
        <p key={ev.seq} className="st-arc-note st-arc-retract" role="status">
          {d.reason || '剛才的解讀與盤面不一致，已標記為不再採用。請以最新解讀為準。'}
        </p>
      )
    }
    return null // choices / meta：回放不再摆签条，略过
  })
}

// 「记录」= 问卦会话的 markdown 镜像（kind=case），可回放/续问，无应验、不可编辑。
// 「记忆」里的应验只挂在 kind=prophecy（预言）上。
const TABS = [
  { id: 'overview', label: '我的', longLabel: '我的資料', icon: BookUser },
  { id: 'memory', label: '筆記', longLabel: '我的筆記', icon: Brain },
  { id: 'records', label: '問卦', longLabel: '問卦記錄', icon: ScrollText },
  { id: 'relationships', label: '關係', longLabel: '關係冊', icon: UsersRound },
  { id: 'birth', label: '生辰', longLabel: '生辰檔', icon: CalendarClock },
]

// 档案页的快捷标签，不是后端闭集。Agent 可按 memory-curator Skill 选择其他
// 安全标签；后端只做通用长度与控制字符校验。左边是标签，右边是给缘主看的话。
const FACT_CATEGORIES = [
  ['称呼偏好', '怎麼稱呼我'],
  ['表达偏好', '希望道長怎麼說話'],
  ['术数口径', '我偏好的術數方式'],
  ['家庭', '家裡人'],
  ['事业', '事業'],
  ['未了之事', '正掛心的事'],
  ['断语', '曾有的判斷'],
]

// 这是用户亲手维护/确认关系时的快捷枚举，与公开档案 API 一致。
// Agent 可按用户原话自动建立 status=auto 的关系；语义由 Agent Skill 判断，
// UI 只显示来源，并在用户修改时要求选定一个可确认的结构化关系。
const RELATION_TYPES = [
  ['父母', '父母'],
  ['子女', '子女'],
  ['丈夫', '丈夫'],
  ['妻子', '妻子'],
  ['男友', '男友'],
  ['女友', '女友'],
  ['兄弟姐妹', '兄弟姐妹'],
  ['朋友', '朋友'],
  ['同事', '同事'],
  ['合伙人', '合夥人'],
  ['师长', '師長'],
  ['其他', '其他'],
]

const METHOD_LABELS = {
  liuyao: '六爻',
  meihua: '梅花易數',
  bazi: '八字',
  ziwei: '紫微斗數',
  huangli: '黃曆',
  qiufu: '求籤',
  fengshui: '風水',
  face: '面相',
  palm: '手相',
}

const FIELD_LABELS = {
  birth_date: '出生日期',
  birth_time: '出生時辰',
  birth_place: '出生地點',
  gender: '性別',
}

const emptyProfile = {
  display_name: '',
  preferred_address: '',
  bio: '',
  gender: '',
  timezone: 'Asia/Shanghai',
}

const PROFILE_FIELDS = [
  { key: 'display_name', label: '你的名字', maxLength: 80, multiline: false },
  { key: 'preferred_address', label: '希望如何稱呼', maxLength: 40, multiline: false },
  { key: 'gender', label: '性別', options: ['女', '男', '其他'] },
  { key: 'bio', label: '近況與偏好', maxLength: 2000, multiline: true },
]

const BAZI_YEARS = Array.from({ length: 120 }, (_, i) => 2030 - i)

const emptyBaziDraft = () => ({ year: '', month: '', day: '', hour: '' })

function daysInMonth(year, month) {
  const y = Number(year)
  const m = Number(month)
  if (!y || !m) return 31
  return new Date(y, m, 0).getDate()
}

function baziDraftToDate(draft) {
  const y = Number(draft.year)
  const m = Number(draft.month)
  const d = Number(draft.day)
  if (!y || !m || !d) return ''
  if (d > daysInMonth(y, m)) return ''
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function parseBaziDraft(solarDate = '', solarTime = '') {
  const [year = '', month = '', day = ''] = solarDate ? solarDate.split('-') : []
  const shichen = shichenOfTime(solarTime)
  return {
    year: year ? String(Number(year)) : '',
    month: month ? String(Number(month)) : '',
    day: day ? String(Number(day)) : '',
    hour: shichen?.value || '',
  }
}

const emptyFact = {
  category: '未了之事',   // UI 默认建议；后端并不限定事实分类词表
  content: '',
  importance: '3',
  person_id: '',
}

const emptyRelationship = {
  display_name: '',
  relation_type: '朋友',   // key 与 RELATION_TYPES 同一套（见那里的注释）
  closeness: '3',
  notes: '',
}

const emptyBirth = {
  label: '我的生辰',
  is_self: true,
  date: '',
  time: '',
  place: '',
  gender: '',
  consent: false,
}

const emptyCompanion = () => ({
  status: 'loading',
  error: '',
  profile: null,
  memory: null,
  facts: [],
  // 显式 opt-in：接口尚未返回前必须按关闭渲染，不能把未知状态画成已授权。
  memoryConsent: { enabled: false },
  relationships: [],
  births: [],
  graph: { nodes: [], edges: [] },
  // 道长发现「这里好像变了」时提的更替，等缘主拍板（旧 X → 新 Y）。
  supersedes: [],
})

function normalizedSummary(source = {}, item = {}) {
  return {
    question: source.question || item.title || '',
    context: source.context || '',
    method: source.method || '',
    key_findings: Array.isArray(source.key_findings) ? source.key_findings.join('\n') : '',
    recommendations: Array.isArray(source.recommendations) ? source.recommendations.join('\n') : '',
    follow_up_at: source.follow_up_at || '',
    verification: MARKS.includes(source.verification)
      ? source.verification
      : (MARKS.includes(item.verify) ? item.verify : 'pending'),
  }
}

function splitLines(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 12)
}

function categoryLabel(value) {
  return FACT_CATEGORIES.find(([key]) => key === value)?.[1] || value || '其他'
}

function relationLabel(value) {
  return RELATION_TYPES.find(([key]) => key === value)?.[1] || value || '關係'
}

function SectionHead({ icon: Icon, id, title, note }) {
  return (
    <header className="st-arc-section-head">
      <span className="st-arc-section-icon" aria-hidden="true"><Icon size={17} /></span>
      <div>
        <h3 id={id}>{title}</h3>
        {note && <p>{note}</p>}
      </div>
    </header>
  )
}

function EmptyBlock({ children }) {
  return <p className="st-arc-empty-block">{children}</p>
}

// ---------- 场景 ----------
export default function Archive() {
  const goScene = useSceneNav()
  const {
    user,
    isGuest,
    ready: authReady,
    logout,
    openAuth,
  } = useAuth()
  const modal = useModal('archive-replay')
  const profileModal = useModal('archive-profile-field')
  const baziModal = useModal('archive-bazi-field')
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab = searchParams.get('tab')
  const [activeTab, setActiveTab] = useState(
    TABS.some((tab) => tab.id === initialTab) ? initialTab : 'overview',
  )

  const selectTab = useCallback((id) => {
    setActiveTab(id)
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (id === 'overview') next.delete('tab')
      else next.set('tab', id)
      return next
    }, { replace: true })
  }, [setSearchParams])

  useEffect(() => {
    const tab = searchParams.get('tab')
    if (tab && TABS.some((item) => item.id === tab) && tab !== activeTab) {
      setActiveTab(tab)
    }
  }, [searchParams, activeTab])

  // 旧版在档案页另造了一套 localStorage 手机“身份”。它既没有登录后端，也把
  // 完整手机号留在浏览器里。新版只认 AuthProvider 的服务端身份；进到旧深链时，
  // 访客直接打开真实登录弹窗。
  useEffect(() => {
    const openIdentity = () => {
      if (authReady && isGuest && window.location.hash === '#identity') {
        openAuth({ returnTo: '/dossier' })
      }
    }
    openIdentity()
    window.addEventListener('hashchange', openIdentity)
    return () => window.removeEventListener('hashchange', openIdentity)
  }, [authReady, isGuest, openAuth])

  const [list, setList] = useState(null) // null = 取卷中
  const [opened, setOpened] = useState(null)
  const [detail, setDetail] = useState({ status: 'idle' })
  const [summaryDraft, setSummaryDraft] = useState(normalizedSummary())
  const [companion, setCompanion] = useState(emptyCompanion)
  const [profileForm, setProfileForm] = useState(emptyProfile)
  const [profileEdit, setProfileEdit] = useState(null) // { key, label, maxLength, multiline, draft }
  const [baziDraft, setBaziDraft] = useState(emptyBaziDraft)
  const [baziLive, setBaziLive] = useState({ status: 'idle', data: null, error: '' })
  const [baziSaved, setBaziSaved] = useState(null) // 写好后展示的换算结果（明文仅本机会话）
  const [summaryText, setSummaryText] = useState('')
  const [summaryConfirmed, setSummaryConfirmed] = useState(false)
  const [factForm, setFactForm] = useState(emptyFact)
  const [factEdit, setFactEdit] = useState(null)
  const [relationshipForm, setRelationshipForm] = useState(emptyRelationship)
  // 改关系（不是只能建和删）。关系类型直接决定断卦取哪个用神——
  // 「小李是合伙人」记成「小李是丈夫」，用神从兄弟变官鬼，整卦断反且盘面自洽。
  // 关系会变（分手、散伙、改称呼），只能删了重建等于让缘主自己去想「删哪条」。
  const [relationshipEdit, setRelationshipEdit] = useState(null)
  const [birthForm, setBirthForm] = useState(emptyBirth)
  const [actionKey, setActionKey] = useState('')
  const [actionError, setActionError] = useState('')
  const [graphRevision, setGraphRevision] = useState(0)
  const openIdRef = useRef(null)
  const aliveRef = useRef(true)
  const migratedRef = useRef(new Set())
  const ownerKeyRef = useRef('')
  const ownerKey = authReady && user?.id ? `${user.role}:${user.id}` : ''

  useEffect(() => () => { aliveRef.current = false }, [])

  const loadList = useCallback(async (expectedOwner = ownerKeyRef.current) => {
    if (!expectedOwner) return
    setList(null)
    if (!migratedRef.current.has(expectedOwner)) {
      await migrateLocalMarks(() => ownerKeyRef.current === expectedOwner)
      if (ownerKeyRef.current !== expectedOwner) return
      migratedRef.current.add(expectedOwner)
    }
    try {
      const rows = await req('/api/v2/agent/conversations')
      if (!aliveRef.current || ownerKeyRef.current !== expectedOwner) return
      const sorted = [...rows].sort(
        (a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')),
      )
      setList(sorted)
    } catch {
      if (aliveRef.current && ownerKeyRef.current === expectedOwner) setList([])
    }
  }, [])

  const loadCompanion = useCallback(async (expectedOwner = ownerKeyRef.current) => {
    if (!expectedOwner) return
    setCompanion((current) => ({ ...current, status: 'loading', error: '' }))
    try {
      const [profile, memory, facts, relationships, births, graph, memoryConsent, supersedes] = await Promise.all([
        req('/api/me/profile'),
        req('/api/me/memory/summary'),
        req('/api/me/memory/facts'),
        req('/api/me/relationships'),
        req('/api/me/birth-profiles'),
        req('/api/me/memory/graph'),
        req('/api/me/memory/consent'),
        req('/api/me/memory/pending-supersedes'),
      ])
      if (!aliveRef.current || ownerKeyRef.current !== expectedOwner) return
      setCompanion({
        status: 'ready',
        error: '',
        profile,
        memoryConsent,
        memory,
        facts,
        relationships,
        births,
        graph,
        supersedes,
      })
      setProfileForm({
        display_name: profile.display_name || '',
        preferred_address: profile.preferred_address || '',
        bio: profile.bio || '',
        gender: profile.communication_preferences?.gender || '',
        timezone: profile.timezone || 'Asia/Shanghai',
      })
      setSummaryText(memory.summary || '')
      setSummaryConfirmed(memory.status === 'confirmed')
    } catch (e) {
      if (aliveRef.current && ownerKeyRef.current === expectedOwner) {
        setCompanion((current) => ({ ...current, status: 'error', error: e.message }))
      }
    }
  }, [])

  const refreshMemory = useCallback(async (expectedOwner = ownerKeyRef.current) => {
    if (!expectedOwner) return
    const [memory, facts, graph, memoryConsent, supersedes] = await Promise.all([
      req('/api/me/memory/summary'),
      req('/api/me/memory/facts'),
      req('/api/me/memory/graph'),
      req('/api/me/memory/consent'),
      req('/api/me/memory/pending-supersedes'),
    ])
    if (!aliveRef.current || ownerKeyRef.current !== expectedOwner) return
    setCompanion((current) => ({
      ...current,
      memory,
      facts,
      graph,
      memoryConsent,
      supersedes,
    }))
    setGraphRevision((revision) => revision + 1)
    setSummaryText(memory.summary || '')
    setSummaryConfirmed(memory.status === 'confirmed')
  }, [])

  const refreshGraph = useCallback(async (expectedOwner = ownerKeyRef.current) => {
    if (!expectedOwner) return
    const graph = await req('/api/me/memory/graph')
    if (aliveRef.current && ownerKeyRef.current === expectedOwner) {
      setCompanion((current) => ({ ...current, graph }))
      setGraphRevision((revision) => revision + 1)
    }
  }, [])

  // 身份切换属于隐私边界：在浏览器绘制新身份之前，同步卸掉旧档案。
  // 普通 effect 会留下一帧“新账号标题 + 旧账号内容”的混合界面。
  useLayoutEffect(() => {
    ownerKeyRef.current = ownerKey
    openIdRef.current = null
    modal.close()
    setOpened(null)
    setDetail({ status: 'idle' })
    setList(null)
    setCompanion(emptyCompanion())
    setProfileForm(emptyProfile)
    setBaziDraft(emptyBaziDraft())
    setBaziLive({ status: 'idle', data: null, error: '' })
    setBaziSaved(null)
    setSummaryText('')
    setSummaryConfirmed(false)
    setFactEdit(null)
    setRelationshipEdit(null)
    setActionError('')
    setGraphRevision((revision) => revision + 1)
    // 退出后重建访客会话还需一次网络请求；这个窗口必须已经
    // 清掉上一身份的档案。若访客重建失败，也不能继续展示旧账号数据。
    if (!ownerKey) return undefined
    loadList(ownerKey)
    loadCompanion(ownerKey)
    return () => {
      if (ownerKeyRef.current === ownerKey) ownerKeyRef.current = ''
    }
  }, [loadCompanion, loadList, modal.close, ownerKey])

  const runAction = async (key, action, successMessage) => {
    const expectedOwner = ownerKeyRef.current
    if (!expectedOwner) return false
    const assertSameOwner = () => {
      if (ownerKeyRef.current !== expectedOwner) {
        const error = new Error('登入身分已變更，這次操作已停止。')
        error.archiveIdentityChanged = true
        throw error
      }
    }
    const ownedReq = async (...args) => {
      assertSameOwner()
      const result = await req(...args)
      assertSameOwner()
      return result
    }
    setActionKey(key)
    setActionError('')
    try {
      await action(ownedReq, expectedOwner)
      assertSameOwner()
      if (successMessage) toast(successMessage)
      return true
    } catch (e) {
      if (
        aliveRef.current
        && ownerKeyRef.current === expectedOwner
        && !e.archiveIdentityChanged
      ) setActionError(e.message)
      return false
    } finally {
      // 身份切换 effect 已经清过旧 actionKey；不要让旧请求的 finally
      // 把新身份刚开始的同名操作也一并清掉。
      if (aliveRef.current && ownerKeyRef.current === expectedOwner) setActionKey('')
    }
  }

  const loadDetail = useCallback(async (id) => {
    const expectedOwner = ownerKeyRef.current
    if (!expectedOwner) return
    setDetail({ status: 'loading' })
    try {
      const data = await req(`/api/v2/agent/conversations/${encodeURIComponent(id)}`)
      if (aliveRef.current && ownerKeyRef.current === expectedOwner && openIdRef.current === id) {
        setDetail({ status: 'ready', data })
        setSummaryDraft(normalizedSummary(data.reader_summary, data))
      }
    } catch (e) {
      if (aliveRef.current && ownerKeyRef.current === expectedOwner && openIdRef.current === id) {
        setDetail({ status: 'error', message: e.message })
      }
    }
  }, [])

  const openEntry = (item) => {
    openIdRef.current = item.id
    setOpened(item)
    setSummaryDraft(normalizedSummary(item.reader_summary, item))
    modal.open()
    loadDetail(item.id)
  }

  // 「记录」卡片：打开回放 / 继续问（应验已不再挂在问卦记录上）。
  const openRecordFromNote = (note) => {
    const match = list?.find((row) => row.id === note?.source_ref)
    if (!match) {
      toast('這筆問卦記錄暫時找不到，請稍後再試。')
      return
    }
    openEntry(match)
  }

  const continueRecordFromNote = (note) => {
    if (!note?.source_ref) {
      toast('這筆問卦記錄無法繼續，請重新發起提問。')
      return
    }
    goScene(`/?conv=${note.source_ref}`)
  }

  const openProfileEdit = (field) => {
    setProfileEdit({
      key: field.key,
      label: field.label,
      maxLength: field.maxLength,
      multiline: field.multiline,
      options: field.options || null,
      draft: profileForm[field.key] || '',
    })
    profileModal.open()
  }

  const saveProfile = async (nextForm = profileForm) => {
    const prefs = {
      ...(companion.profile?.communication_preferences || {}),
    }
    if (nextForm.gender?.trim()) prefs.gender = nextForm.gender.trim()
    else delete prefs.gender

    const ok = await runAction('profile', async (ownedReq) => {
      const profile = await ownedReq('/api/me/profile', {
        method: 'PATCH',
        body: {
          display_name: nextForm.display_name.trim() || null,
          preferred_address: nextForm.preferred_address.trim() || null,
          bio: nextForm.bio.trim() || null,
          timezone: nextForm.timezone || 'Asia/Shanghai',
          communication_preferences: prefs,
        },
      })
      setCompanion((current) => ({ ...current, profile }))
      setProfileForm({
        display_name: profile.display_name || '',
        preferred_address: profile.preferred_address || '',
        bio: profile.bio || '',
        gender: profile.communication_preferences?.gender || '',
        timezone: profile.timezone || 'Asia/Shanghai',
      })
    }, '個人資料已保存。')
    return ok
  }

  const commitProfileEdit = async () => {
    if (!profileEdit) return
    const nextForm = {
      ...profileForm,
      [profileEdit.key]: profileEdit.draft,
    }
    const ok = await saveProfile(nextForm)
    if (ok) {
      setProfileEdit(null)
      profileModal.close()
    }
  }

  const openBaziEdit = () => {
    setBaziDraft(parseBaziDraft(baziSaved?.solarDate || '', baziSaved?.solarTime || ''))
    setBaziLive(baziSaved?.preview
      ? { status: 'ready', data: baziSaved.preview, error: '' }
      : { status: 'idle', data: null, error: '' })
    baziModal.open()
  }

  const fetchBaziConvert = useCallback(async (date, time) => {
    if (!date) {
      setBaziLive({ status: 'idle', data: null, error: '' })
      return
    }
    setBaziLive((current) => ({ ...current, status: 'loading', error: '' }))
    try {
      const q = new URLSearchParams({ date })
      if (time) q.set('time', time)
      const data = await req(`/api/huangli/birth?${q}`, { auth: false })
      setBaziLive({ status: 'ready', data, error: '' })
    } catch (e) {
      setBaziLive({ status: 'error', data: null, error: e.message || '暫時無法換算，請稍後再試。' })
    }
  }, [])

  const baziDate = baziDraftToDate(baziDraft)
  const baziDayMax = daysInMonth(baziDraft.year, baziDraft.month)
  const selectedShichen = shichenOfTime(baziDraft.hour)

  useEffect(() => {
    if (!baziModal.isOpen) return undefined
    if (!baziDate) {
      setBaziLive({ status: 'idle', data: null, error: '' })
      return undefined
    }
    const timer = window.setTimeout(() => {
      fetchBaziConvert(baziDate, baziDraft.hour || '')
    }, 280)
    return () => window.clearTimeout(timer)
  }, [baziDate, baziDraft.hour, baziModal.isOpen, fetchBaziConvert])

  const patchBaziDraft = (patch) => {
    setBaziDraft((draft) => {
      const next = { ...draft, ...patch }
      const maxDay = daysInMonth(next.year, next.month)
      if (Number(next.day) > maxDay) next.day = String(maxDay)
      return next
    })
  }

  const commitBaziDisplay = () => {
    if (baziLive.status !== 'ready' || !baziLive.data || !baziDate) return
    setBaziSaved({
      solarDate: baziDate,
      solarTime: baziDraft.hour || '',
      preview: baziLive.data,
      sealed: false,
    })
    baziModal.close()
  }

  const saveMemorySummary = async (event) => {
    event?.preventDefault?.()
    setSummaryConfirmed(true)
    await runAction('memory-summary', async (ownedReq) => {
      const memory = await ownedReq('/api/me/memory/summary', {
        method: 'PUT',
        body: { summary: summaryText.trim(), confirmed: true },
      })
      setCompanion((current) => ({ ...current, memory }))
    }, '長期摘要已保存。')
  }

  const clearMemorySummary = async () => {
    if (!(await confirmAction('確定清除這份長期摘要嗎？你已確認的單條筆記不會被刪除。'))) return
    const ok = await runAction('memory-summary-delete', async (ownedReq, expectedOwner) => {
      await ownedReq('/api/me/memory/summary', { method: 'DELETE' })
      await refreshMemory(expectedOwner)
    }, '長期摘要已清除。')
    if (ok) {
      setSummaryText('')
      setSummaryConfirmed(false)
    }
  }

  const addFact = async (event) => {
    event.preventDefault()
    const ok = await runAction('fact-add', async (ownedReq, expectedOwner) => {
      await ownedReq('/api/me/memory/facts', {
        method: 'POST',
        body: {
          category: factForm.category,
          content: factForm.content.trim(),
          importance: Number(factForm.importance),
          person_id: factForm.person_id ? Number(factForm.person_id) : null,
        },
      })
      await refreshMemory(expectedOwner)
    }, '這條內容已按你的原話保存。')
    if (ok) setFactForm(emptyFact)
  }

  const saveFactCorrection = async (eventOrEdit) => {
    const edit = eventOrEdit?.preventDefault
      ? (eventOrEdit.preventDefault(), factEdit)
      : eventOrEdit
    if (!edit) return
    const ok = await runAction(`fact-edit-${edit.id}`, async (ownedReq, expectedOwner) => {
      await ownedReq(`/api/me/memory/facts/${edit.id}`, {
        method: 'PATCH',
        body: {
          category: edit.category,
          content: edit.content.trim(),
          importance: Number(edit.importance),
        },
      })
      await refreshMemory(expectedOwner)
    }, '修改已保存。')
    if (ok) setFactEdit(null)
    return ok
  }

  // 裁决一条「这里好像变了」。accept = 换成新说法（旧的转 retired 不再注入），
  // reject = 维持原样（提议走墓碑，下一卷不再拿同一件事来烦）。
  const decideSupersede = async (item, accept) => {
    const path = accept ? 'accept-supersede' : 'reject-supersede'
    await runAction(`supersede-${item.id}`, async (ownedReq, expectedOwner) => {
      await ownedReq(`/api/me/memory/facts/${item.id}/${path}`, { method: 'POST' })
      await refreshMemory(expectedOwner)
    }, accept ? '已改為新的說法。' : '已保留原來的說法。')
  }

  const deleteFact = async (fact) => {
    if (!(await confirmAction(`確定刪除這條內容嗎？\n\n${fact.content}`))) return
    await runAction(`fact-delete-${fact.id}`, async (ownedReq, expectedOwner) => {
      await ownedReq(`/api/me/memory/facts/${fact.id}`, { method: 'DELETE' })
      await refreshMemory(expectedOwner)
    }, '這條內容已刪除。')
  }

  const addRelationship = async (event) => {
    event.preventDefault()
    const ok = await runAction('relationship-add', async (ownedReq, expectedOwner) => {
      const row = await ownedReq('/api/me/relationships', {
        method: 'POST',
        body: {
          display_name: relationshipForm.display_name.trim(),
          relation_type: relationshipForm.relation_type,
          closeness: Number(relationshipForm.closeness),
          notes: relationshipForm.notes.trim() || null,
        },
      })
      setCompanion((current) => ({
        ...current,
        relationships: [row, ...current.relationships],
      }))
      await refreshGraph(expectedOwner)
    }, '這段關係已保存。')
    if (ok) setRelationshipForm(emptyRelationship)
  }

  const saveRelationshipEdit = async (event) => {
    event.preventDefault()
    if (!relationshipEdit) return
    const ok = await runAction(`relationship-edit-${relationshipEdit.id}`, async (ownedReq, expectedOwner) => {
      await ownedReq(`/api/me/relationships/${relationshipEdit.id}`, {
        method: 'PATCH',
        body: {
          display_name: relationshipEdit.display_name.trim(),
          relation_type: relationshipEdit.relation_type,
          // 用户亲手保存即成为权威档案；后续 Agent 不得静默覆盖。
          status: 'active',
          closeness: Number(relationshipEdit.closeness),
          notes: relationshipEdit.notes.trim() || null,
        },
      })
      // 同一个 Person 可以挂多段关系；改称呼会更新共享 Person，必须整表重取，
      // 否则只有当前卡片变名，其余卡片仍显示旧称呼。
      const relationships = await ownedReq('/api/me/relationships')
      setCompanion((current) => ({ ...current, relationships }))
      await refreshGraph(expectedOwner)
    }, '這段關係已更新。')
    if (ok) setRelationshipEdit(null)
  }

  const deleteRelationship = async (relationship) => {
    if (!(await confirmAction(`確定移除與「${relationship.person.display_name}」的這段關係嗎？`))) return
    await runAction(`relationship-delete-${relationship.id}`, async (ownedReq, expectedOwner) => {
      await ownedReq(`/api/me/relationships/${relationship.id}`, { method: 'DELETE' })
      setCompanion((current) => ({
        ...current,
        relationships: current.relationships.filter((row) => row.id !== relationship.id),
      }))
      await refreshGraph(expectedOwner)
    }, '這段關係已移除。')
  }

  const addBirthProfile = async (formOrEvent) => {
    let form = birthForm
    if (formOrEvent && typeof formOrEvent.preventDefault === 'function') {
      formOrEvent.preventDefault()
    } else if (formOrEvent && typeof formOrEvent === 'object') {
      form = formOrEvent
    }
    const [year, month, day] = String(form.date || '').split('-').map(Number)
    const [hourText, minuteText] = form.time ? String(form.time).split(':') : []
    const ok = await runAction('birth-add', async (ownedReq) => {
      let preview = form.preview || null
      if (!preview && form.date) {
        try {
          const q = new URLSearchParams({ date: form.date })
          if (form.time) q.set('time', form.time)
          preview = await req(`/api/huangli/birth?${q}`, { auth: false })
        } catch {
          preview = null
        }
      }
      const shichen = shichenOfTime(form.time)
      const dossier = {
        name: String(form.label || '').trim(),
        gender: form.gender || '',
        age: form.age ?? null,
        birthDate: form.date || '',
        time: form.time || '',
        shichenName: shichen?.name || '',
        shichenRange: shichen?.range || '',
        pillarsText: preview?.pillarsText || '',
        pillars: preview?.pillars || [],
        lunarText: preview?.lunar?.text || '',
        solarText: preview?.solar?.text || '',
        notes: String(form.notes || '').trim(),
      }
      const row = await ownedReq('/api/me/birth-profiles', {
        method: 'POST',
        body: {
          label: dossier.name,
          is_self: Boolean(form.is_self),
          year,
          month,
          day,
          hour: hourText === undefined || hourText === '' ? null : Number(hourText),
          minute: minuteText === undefined || minuteText === '' ? null : Number(minuteText),
          timezone: companion.profile?.timezone || 'Asia/Shanghai',
          place: String(form.place || '').trim() || null,
          gender: form.gender || null,
          calendar: 'solar',
          consent: true,
          notes: dossier.notes || null,
          dossier,
        },
      })
      setCompanion((current) => ({
        ...current,
        births: [...current.births, { ...row, dossier: row.dossier || dossier, notes: row.notes || dossier.notes }],
      }))
    }, '生辰資料已加密保存。')
    if (ok) setBirthForm(emptyBirth)
    return ok
  }

  const deleteBirthProfile = async (profile) => {
    if (!(await confirmAction(`確定刪除「${profile.label}」嗎？刪除後無法恢復。`))) return
    await runAction(`birth-delete-${profile.id}`, async (ownedReq) => {
      await ownedReq(`/api/me/birth-profiles/${profile.id}`, { method: 'DELETE' })
      setCompanion((current) => ({
        ...current,
        births: current.births.filter((row) => row.id !== profile.id),
      }))
    }, '生辰檔已刪除。')
  }

  const saveReaderSummary = async (event) => {
    event.preventDefault()
    if (!opened) return
    await runAction('reader-summary', async (ownedReq, expectedOwner) => {
      const result = await ownedReq(`/api/v2/agent/conversations/${encodeURIComponent(opened.id)}`, {
        method: 'PATCH',
        body: {
          reader_summary: {
            question: summaryDraft.question.trim() || null,
            context: summaryDraft.context.trim() || null,
            method: summaryDraft.method || null,
            key_findings: splitLines(summaryDraft.key_findings),
            recommendations: splitLines(summaryDraft.recommendations),
            follow_up_at: summaryDraft.follow_up_at || null,
            // 应验已迁到「预言」记忆；摘要里不再改印，只保留原值以免冲掉会话字段。
            verification: opened?.verify || summaryDraft.verification || 'pending',
          },
        },
      })
      const readerSummary = result.reader_summary || {}
      setOpened((item) => ({ ...item, verify: result.verify, reader_summary: readerSummary }))
      setList((rows) => rows?.map((item) => (
        item.id === opened.id
          ? { ...item, verify: result.verify, reader_summary: readerSummary }
          : item
      )))
      setDetail((current) => (
        current.status === 'ready'
          ? { ...current, data: { ...current.data, verify: result.verify, reader_summary: readerSummary } }
          : current
      ))
      await refreshMemory(expectedOwner)
    }, '問卦摘要已保存。')
  }

  const deleteCase = async (item) => {
    if (!item || !(await confirmAction(`確定刪除「${item.title || '未命名問卦'}」嗎？相關對話與排盤也會一併刪除，且無法恢復。`))) return
    const ok = await runAction(`case-delete-${item.id}`, async (ownedReq, expectedOwner) => {
      await ownedReq(`/api/v2/agent/conversations/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
      setList((rows) => rows?.filter((row) => row.id !== item.id))
      await refreshMemory(expectedOwner)
    }, '問卦記錄已刪除。')
    if (ok && openIdRef.current === item.id) {
      modal.close()
      openIdRef.current = null
      setOpened(null)
      setDetail({ status: 'idle' })
    }
  }

  // 就此事再问：直接转场回大殿并带上案卷号。
  // 弹窗不必先 close：转场把新路由压上历史栈顶后，useModal 的卸载兜底只收拢弹窗、不再回退历史。
  const askAgain = () => {
    if (opened) goScene(`/?conv=${opened.id}`)
  }

  const turns = detail.status === 'ready' ? buildTurns(detail.data) : []
  const supersedeIds = new Set((companion.supersedes || []).map((item) => item.id))
  const visibleFacts = companion.facts.filter((fact) => !supersedeIds.has(fact.id))
  const relatedPeople = [...new Map(
    companion.relationships.map((relationship) => [relationship.person.id, relationship.person]),
  ).values()]

  const baziLineValue = [
    baziSaved?.preview?.pillarsText,
    shichenOfTime(baziSaved?.solarTime)?.name,
  ].filter(Boolean).join(' · ')

  const renderOverview = () => (
    <div className="st-arc-sections">
      <section className="st-arc-panel st-arc-profile-panel" aria-labelledby="arc-profile-title">
        <SectionHead id="arc-profile-title" icon={UserRound} title="我的資料" />
        <div className="st-arc-profile-rows">
          {PROFILE_FIELDS.map((field) => {
            const value = String(profileForm[field.key] || '').trim()
            const preview = value
              ? (field.multiline && value.length > 36 ? `${value.slice(0, 36)}…` : value)
              : '填寫'
            return (
              <button
                key={field.key}
                type="button"
                className={`st-arc-profile-row${value ? ' is-filled' : ''}`}
                onClick={() => openProfileEdit(field)}
                aria-label={value ? `修改${field.label}` : `填寫${field.label}`}
              >
                <span className="st-arc-profile-row-label">{field.label}</span>
                <span className={`st-arc-profile-row-value${value ? '' : ' is-empty'}`}>
                  {preview}
                </span>
              </button>
            )
          })}

          <button
            type="button"
            className={`st-arc-profile-row${baziLineValue ? ' is-filled' : ''}`}
            onClick={openBaziEdit}
            aria-label={baziLineValue ? '修改生辰八字' : '填寫生辰八字'}
          >
            <span className="st-arc-profile-row-label">生辰八字</span>
            <span className={`st-arc-profile-row-value${baziLineValue ? '' : ' is-empty'}`}>
              {baziLineValue || '填寫'}
            </span>
          </button>
        </div>
        {baziSaved?.preview?.lunar?.text && (
          <p className="st-arc-bazi-hint">
            農曆 {baziSaved.preview.lunar.text}
            {baziSaved.preview.solar?.text ? ` · 公曆 ${baziSaved.preview.solar.text}` : ''}
          </p>
        )}
      </section>
    </div>
  )

  const renderMemory = () => (
    <div className="st-arc-sections">
      <datalist id="st-arc-fact-categories">
        {FACT_CATEGORIES.map(([value]) => <option key={value} value={value} />)}
      </datalist>

      <MemoryVault
        graphRevision={graphRevision}
        onGraphChange={() => setGraphRevision((revision) => revision + 1)}
        facts={visibleFacts}
        onSaveFact={saveFactCorrection}
        onDeleteFact={deleteFact}
        categoryLabel={categoryLabel}
      />

      {companion.supersedes?.length > 0 && (
        <section className="st-arc-panel st-arc-supersede-panel">
          <SectionHead
            icon={Pencil}
            title="這些內容有變化嗎？"
            note={`有 ${companion.supersedes.length} 處前後不一致，請你確認。`}
          />
          <p className="st-arc-supersede-hint">
            你前後說過的內容不一致。在你確認前，會先保留<b>原來</b>的說法。
          </p>
          <ul className="st-arc-supersede-list">
            {companion.supersedes.map((item) => (
              <li key={item.id}>
                <div className="st-arc-supersede-pair">
                  <div className="st-arc-supersede-side is-old">
                    <span>原來保存的</span>
                    <p>{item.旧.content}</p>
                  </div>
                  <div className="st-arc-supersede-side is-new">
                    <span>後來提到的</span>
                    <p>{item.新.content}</p>
                    {item.新.凭哪句话 && (
                      <blockquote className="st-arc-quote">「{item.新.凭哪句话}」</blockquote>
                    )}
                  </div>
                </div>
                <div className="st-arc-record-actions">
                  <button
                    className="st-arc-inline-btn st-arc-inline-btn-primary"
                    type="button"
                    disabled={actionKey === `supersede-${item.id}`}
                    onClick={() => decideSupersede(item, true)}
                  >
                    <Save size={14} aria-hidden="true" />改為新的說法
                  </button>
                  <button
                    className="st-arc-inline-btn"
                    type="button"
                    disabled={actionKey === `supersede-${item.id}`}
                    onClick={() => decideSupersede(item, false)}
                  >
                    沒有變，保留原來的
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )

  const renderRecords = () => (
    <div className="st-arc-sections">
      <ArchiveVault
        domain="records"
        graphRevision={graphRevision}
        onOpenRecord={openRecordFromNote}
        onContinueRecord={continueRecordFromNote}
      />
    </div>
  )

  const renderRelationships = () => (
    <div className="st-arc-sections">
      <ArchiveVault
        domain="relations"
        graphRevision={graphRevision}
        onGraphChange={() => setGraphRevision((revision) => revision + 1)}
        relationships={companion.relationships}
        relationLabel={relationLabel}
      />
    </div>
  )

  const renderBirth = () => (
    <div className="st-arc-sections">
      <ArchiveVault
        domain="birth"
        graphRevision={graphRevision}
        onGraphChange={() => setGraphRevision((revision) => revision + 1)}
        births={companion.births}
        fieldLabels={FIELD_LABELS}
        onDeleteBirth={deleteBirthProfile}
        onCreateBirth={addBirthProfile}
      />
    </div>
  )

  const panels = {
    overview: renderOverview,
    memory: renderMemory,
    records: renderRecords,
    relationships: renderRelationships,
    birth: renderBirth,
  }
  const ActivePanel = panels[activeTab]
  const signedIn = authReady && Boolean(user) && !isGuest
  const publicEmail = user?.email && !user.email.endsWith('@anon.local') ? user.email : ''
  const identityLabel = signedIn
    ? (user.phone_masked
      || user.nickname
      || publicEmail
      || companion.profile?.display_name
      || '已登入帳號')
    : (user && isGuest ? '本機訪客' : '身分暫未確認')

  return (
    <section className="st-scene st-archive" aria-label="我的檔案">
      <div className="st-archive-bg" aria-hidden="true" />

      <header className="st-arc-head" id="identity">
        <h2>我的檔案</h2>
      </header>

      {import.meta.env.VITE_LOCAL_MODE !== '1' && authReady && !signedIn && (
        <div className="st-arc-identity st-arc-identity--urgent" aria-label="綁定手機號並保存檔案">
          <button
            type="button"
            className="st-arc-identity-cta"
            onClick={() => openAuth({ returnTo: '/dossier' })}
          >
            綁定手機號
          </button>
          <strong className="st-arc-identity-warn">綁定手機號，換裝置也能找回檔案。</strong>
        </div>
      )}

      {/* APP 包（本地模式）：没有账号这回事，档案就存在这台手机里；也就没有「退出」 */}
      {import.meta.env.VITE_LOCAL_MODE === '1' && (
        <div className="st-arc-identity st-arc-identity--ok" aria-label="目前檔案身分">
          <span className="st-arc-identity-summary">
            <span>本機檔案</span>
            <strong>{import.meta.env.VITE_MINIAPP === '1' || import.meta.env.VITE_SITE_MODE === '1' ? '只存在這個瀏覽器裡' : '只存在這台手機裡'}</strong>
          </span>
          {import.meta.env.VITE_SITE_MODE === '1' && (
            <button type="button" className="st-arc-btn" onClick={() => goScene('/account')}>帳號</button>
          )}
        </div>
      )}

      {import.meta.env.VITE_LOCAL_MODE !== '1' && authReady && signedIn && (
        <div className="st-arc-identity st-arc-identity--ok" aria-label="目前檔案身分">
          <button
            type="button"
            className="st-arc-identity-summary"
            onClick={() => goScene('/account')}
          >
            <span>已驗證</span>
            <strong>{identityLabel}</strong>
          </button>
          <button
            type="button"
            className="st-arc-btn"
            onClick={async () => {
              try {
                await logout()
                toast('已退出帳號')
              } catch {
                toast('退出未完成，請稍後再試')
              }
            }}
          >
            退出
          </button>
        </div>
      )}

      <nav className="st-arc-tabs" aria-label="檔案欄目" role="tablist">
        {TABS.map((tab) => {
          const Icon = tab.icon
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`arc-panel-${tab.id}`}
              onClick={() => selectTab(tab.id)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </nav>

      <main
        className="st-arc-body"
        role="tabpanel"
        id={`arc-panel-${activeTab}`}
        aria-label={TABS.find((tab) => tab.id === activeTab)?.longLabel}
      >
        {companion.status === 'loading' && (
          <p className="st-arc-hint st-arc-loading" role="status">
            正在載入檔案
            <span className="st-arc-loading-dots" aria-hidden="true"><i /><i /><i /></span>
          </p>
        )}
        {companion.status === 'error' && (
          <div className="st-arc-hint">
            <p>個人資料暫時無法載入，問卦記錄仍可查看。</p>
            <button type="button" className="st-arc-btn" onClick={loadCompanion}>再試一次</button>
          </div>
        )}
        {companion.status === 'ready' && <ActivePanel />}
        {actionError && <p className="st-arc-action-error" role="alert">{actionError}</p>}
      </main>

      {/* 案卷回放：保留原半全屏卷轴，并补充可编辑的用户可读摘要。 */}
      <ScrollOverlay modal={modal} title={opened?.title || '問卦回放'}>
        {detail.status === 'loading' && (
          <p className="st-arc-hint" role="status">正在載入問卦回放…</p>
        )}
        {detail.status === 'error' && (
          <div className="st-arc-hint">
            <p>問卦回放暫時無法載入，請稍後再試。</p>
            <button
              type="button"
              className="st-arc-btn"
              onClick={() => opened && loadDetail(opened.id)}
            >
              再試一次
            </button>
          </div>
        )}
        {detail.status === 'ready' && (
          <div className="st-arc-replay">
            <section className="st-arc-summary-editor" aria-labelledby="arc-reader-summary">
              <SectionHead id="arc-reader-summary" icon={Pencil} title="問卦摘要" note="你可以補充或修改，方便以後回看。" />
              <form className="st-arc-form" onSubmit={saveReaderSummary}>
                <label className="st-arc-field">
                  <span>當時所問</span>
                  <input
                    value={summaryDraft.question}
                    onChange={(event) => setSummaryDraft((draft) => ({ ...draft, question: event.target.value }))}
                    maxLength={500}
                  />
                </label>
                <label className="st-arc-field">
                  <span>事情背景</span>
                  <textarea
                    value={summaryDraft.context}
                    onChange={(event) => setSummaryDraft((draft) => ({ ...draft, context: event.target.value }))}
                    maxLength={2000}
                    rows={2}
                    placeholder="補上以後回看時需要知道的背景。"
                  />
                </label>
                <label className="st-arc-field">
                  <span>所用方法</span>
                  <select
                    value={summaryDraft.method}
                    onChange={(event) => setSummaryDraft((draft) => ({ ...draft, method: event.target.value }))}
                  >
                    <option value="">未註明</option>
                    {Object.entries(METHOD_LABELS).map(([value, label]) => (
                      <option value={value} key={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label className="st-arc-field">
                  <span>這次看清了什麼（每行一條）</span>
                  <textarea
                    value={summaryDraft.key_findings}
                    onChange={(event) => setSummaryDraft((draft) => ({ ...draft, key_findings: event.target.value }))}
                    rows={3}
                    placeholder={'先看清了什麼\n仍需留意什麼'}
                  />
                </label>
                <label className="st-arc-field">
                  <span>下一步（每行一條）</span>
                  <textarea
                    value={summaryDraft.recommendations}
                    onChange={(event) => setSummaryDraft((draft) => ({ ...draft, recommendations: event.target.value }))}
                    rows={3}
                    placeholder={'接下來可以做什麼\n何時回來核對'}
                  />
                </label>
                <label className="st-arc-field">
                  <span>回訪日期（可選）</span>
                  <input
                    type="date"
                    value={summaryDraft.follow_up_at}
                    onChange={(event) => setSummaryDraft((draft) => ({ ...draft, follow_up_at: event.target.value }))}
                  />
                </label>
                <button className="st-arc-inline-btn st-arc-inline-btn-primary" type="submit" disabled={actionKey === 'reader-summary'}>
                  <Save size={15} aria-hidden="true" />
                  {actionKey === 'reader-summary' ? '保存中' : '保存問卦摘要'}
                </button>
              </form>
            </section>

            <section className="st-arc-replay-content" aria-label="當時對話回放">
              <h3>當時對話</h3>
              {turns.length === 0 ? (
                <p className="st-arc-hint">這筆記錄目前沒有可回看的對話。</p>
              ) : (
                turns.map((turn, i) => (
                  <article className="st-arc-turn" key={i}>
                    {turn.ask && (
                      <p className="st-arc-ask"><b>你問</b>{turn.ask}</p>
                    )}
                    <TurnEvents events={turn.events} />
                  </article>
                ))
              )}
            </section>
            <footer className="st-arc-replay-foot">
              <button type="button" className="st-arc-btn st-arc-btn-primary" onClick={askAgain}>
                就此事再問
              </button>
              <button type="button" className="st-arc-btn st-arc-btn-danger" onClick={() => deleteCase(opened)}>
                <Trash2 size={15} aria-hidden="true" />刪除這筆記錄
              </button>
            </footer>
          </div>
        )}
      </ScrollOverlay>

      <JadeModal
        modal={profileModal}
        title={profileEdit?.label || '我的資料'}
        footer={(
          <div className="st-arc-profile-edit-actions">
            <button type="button" className="st-arc-inline-btn" onClick={() => { setProfileEdit(null); profileModal.close() }}>
              取消
            </button>
            <button
              type="button"
              className="st-arc-inline-btn st-arc-inline-btn-primary"
              disabled={actionKey === 'profile'}
              onClick={commitProfileEdit}
            >
              {actionKey === 'profile' ? '保存中' : '保存'}
            </button>
          </div>
        )}
      >
        {profileEdit && (
          <div className="st-arc-field st-arc-profile-edit-field">
            <span className="st-visually-hidden">{profileEdit.label}</span>
            {profileEdit.options ? (
              <div className="st-arc-profile-choice" role="radiogroup" aria-label={profileEdit.label}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!profileEdit.draft}
                  className={!profileEdit.draft ? 'is-on' : ''}
                  onClick={() => setProfileEdit((edit) => (edit ? { ...edit, draft: '' } : edit))}
                >
                  不填寫
                </button>
                {profileEdit.options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={profileEdit.draft === option}
                    className={profileEdit.draft === option ? 'is-on' : ''}
                    onClick={() => setProfileEdit((edit) => (edit ? { ...edit, draft: option } : edit))}
                  >
                    {option}
                  </button>
                ))}
              </div>
            ) : profileEdit.multiline ? (
              <textarea
                value={profileEdit.draft}
                onChange={(event) => setProfileEdit((edit) => (edit ? { ...edit, draft: event.target.value } : edit))}
                maxLength={profileEdit.maxLength}
                rows={5}
                placeholder="寫下近況或偏好"
                autoFocus
              />
            ) : (
              <input
                value={profileEdit.draft}
                onChange={(event) => setProfileEdit((edit) => (edit ? { ...edit, draft: event.target.value } : edit))}
                maxLength={profileEdit.maxLength}
                placeholder="請填寫"
                autoFocus
              />
            )}
          </div>
        )}
      </JadeModal>

      <JadeModal
        modal={baziModal}
        title="生辰八字"
        footer={(
          <div className="st-arc-profile-edit-actions">
            <button type="button" className="st-arc-inline-btn" onClick={baziModal.close}>
              取消
            </button>
            <button
              type="button"
              className="st-arc-inline-btn st-arc-inline-btn-primary"
              disabled={baziLive.status !== 'ready' || !baziLive.data}
              onClick={commitBaziDisplay}
            >
              確認
            </button>
          </div>
        )}
      >
        <div className="st-arc-bazi-edit">
          <div className="st-arc-bazi-ymd" role="group" aria-label="公曆出生年月日時">
            <label className="st-arc-field">
              <span>年</span>
              <select
                value={baziDraft.year}
                onChange={(event) => patchBaziDraft({ year: event.target.value })}
              >
                <option value="">年</option>
                {BAZI_YEARS.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </label>
            <label className="st-arc-field">
              <span>月</span>
              <select
                value={baziDraft.month}
                onChange={(event) => patchBaziDraft({ month: event.target.value })}
              >
                <option value="">月</option>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((month) => (
                  <option key={month} value={month}>{month}</option>
                ))}
              </select>
            </label>
            <label className="st-arc-field">
              <span>日</span>
              <select
                value={baziDraft.day}
                onChange={(event) => patchBaziDraft({ day: event.target.value })}
                disabled={!baziDraft.year || !baziDraft.month}
              >
                <option value="">日</option>
                {Array.from({ length: baziDayMax }, (_, i) => i + 1).map((day) => (
                  <option key={day} value={day}>{day}</option>
                ))}
              </select>
            </label>
            <label className="st-arc-field">
              <span>時</span>
              <select
                value={baziDraft.hour}
                onChange={(event) => patchBaziDraft({ hour: event.target.value })}
              >
                <option value="">時辰</option>
                {BAZI_SHICHEN.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.name} {item.range}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="st-arc-bazi-preview" aria-live="polite">
            {!baziDate && (
              <p className="st-arc-bazi-preview-empty">
                選定年、月、日（及時辰）後，農曆與四柱會在此換算。
              </p>
            )}
            {baziDate && baziLive.status === 'loading' && <p>正在換算…</p>}
            {baziLive.status === 'error' && <p className="st-arc-action-error">{baziLive.error}</p>}
            {baziLive.status === 'ready' && baziLive.data && (
              <>
                <dl className="st-arc-bazi-facts">
                  <div>
                    <dt>公曆</dt>
                    <dd>{baziLive.data.solar?.text}</dd>
                  </div>
                  <div>
                    <dt>農曆</dt>
                    <dd>{baziLive.data.lunar?.text}</dd>
                  </div>
                  <div>
                    <dt>日主</dt>
                    <dd>{baziLive.data.dayMaster}</dd>
                  </div>
                  {selectedShichen ? (
                    <div>
                      <dt>時辰</dt>
                      <dd>
                        {selectedShichen.name}
                        {' '}
                        <small>{selectedShichen.range}</small>
                      </dd>
                    </div>
                  ) : null}
                </dl>
                <ul className="st-arc-bazi-pillars" aria-label="四柱">
                  {(baziLive.data.pillars || []).map((pillar) => (
                    <li key={pillar.name}>
                      <small>{pillar.name}</small>
                      <b>{pillar.ganzhi}</b>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <p className="st-arc-bazi-note">
            時辰依二十四小時制分為十二段；確認後會與年月日一併換算四柱，也可隨時回來修改。
          </p>
        </div>
      </JadeModal>

    </section>
  )
}
