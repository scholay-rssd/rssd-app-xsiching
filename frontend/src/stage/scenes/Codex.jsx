// 万象图鉴（/codex）：书架 → 册视图 → 条目卡（重设计提案 §4.2 场景 + 弹窗五型）。
// 数据：GET /api/cultivation/dex（各册 lit/total + 条目）；六十四卦录另拉
// 甲套「自然之象」与乙套「君子箴言」现已并入 codex-data（gua/junzi 两册，由
// hexagrams-full.json 生成），与其余九册同一条取数路径；
// 通用册科普卡拉 /codex-data/<册>.json（静态科普数据，模块级缓存，缺文件回退占位文案）；
// 六十四卦册尾统计改用 GET /api/cultivation/stats 真实聚合（失败回退本地近似）。
// 「册」视图入 history.state（pushState {stBook}）：安卓返回手势先回书架、不退场景，
// 弹窗垫层（stModal）仍由 overlays 层消化，这里见到只当没看见。
// 鉴权照抄 core/api.js 的 Bearer 模式；访客令牌自动领取照抄 auth.jsx（不改那两个文件）。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { requestJson } from '../../core/api.js'
import { JadeModal, ScrollOverlay, toast, useModal } from '../components/overlays.jsx'
import { CAN_USE_HISTORY } from '../lib/embed.js'
import './codex.css'

// —— 请求：统一设备会话、静默续期与 401 单次重试 ——
const req = requestJson

// —— 册目条目名单（与后端数据资产同源；六十四卦录由 codex-data/gua.json 提供） ——
// 三爻自下而上，1=阳 0=阴
// 上下卦名：库里 gua.data 用繁体（兌/離），册内名单与部分入口用简体（兑/离），两边都认。
const TRIGRAM_LINES = {
  乾: [1, 1, 1], 兑: [1, 1, 0], 兌: [1, 1, 0], 离: [1, 0, 1], 離: [1, 0, 1],
  震: [1, 0, 0], 巽: [0, 1, 1], 坎: [0, 1, 0], 艮: [0, 0, 1], 坤: [0, 0, 0],
}
const BAGUA = ['乾', '兑', '离', '震', '巽', '坎', '艮', '坤']
const GAN = '甲乙丙丁戊己庚辛壬癸'
const ZHI = '子丑寅卯辰巳午未申酉戌亥'
const GANZHI = Array.from({ length: 60 }, (_, i) => GAN[i % 10] + ZHI[i % 12])
const WUXING = ['金', '木', '水', '火', '土']
const ZIWEI = ['紫微', '天机', '太阳', '武曲', '天同', '廉贞', '天府', '太阴', '贪狼', '巨门', '天相', '天梁', '七杀', '破军']
const JIANCHU = ['建', '除', '满', '平', '定', '执', '破', '危', '成', '收', '开', '闭']
const JIEQI = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨',
  '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑',
  '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
]
// 法器阁：entry_key 是术数 slug，展示用中文名
const FAQI = [
  { key: 'tongqian', name: '铜钱' }, { key: 'suanchou', name: '算筹' },
  { key: 'mingshu', name: '命书' }, { key: 'xingpan', name: '星盘' },
  { key: 'tongshu', name: '通书' }, { key: 'chaizibi', name: '拆字笔' },
  { key: 'mingtie', name: '名帖' }, { key: 'luopan', name: '罗盘' },
  { key: 'qiantong', name: '签筒' }, { key: 'dunjiapan', name: '遁甲盘' },
  { key: 'shipan', name: '六壬式盘' }, { key: 'tongjing', name: '铜镜' },
  { key: 'taiyichou', name: '太乙筹' },
]
const BOOK_KEYS = {
  bagua: BAGUA.map((k) => ({ key: k, name: k })),
  ganzhi: GANZHI.map((k) => ({ key: k, name: k })),
  wuxing: WUXING.map((k) => ({ key: k, name: k })),
  ziwei: ZIWEI.map((k) => ({ key: k, name: k })),
  jianchu: JIANCHU.map((k) => ({ key: k, name: k })),
  jieqi: JIEQI.map((k) => ({ key: k, name: k })),
  faqi: FAQI,
}
const PALACES = ['乾宫', '坎宫', '艮宫', '震宫', '巽宫', '离宫', '坤宫', '兑宫']

// 备有静态科普数据的册（走 /api/codex/<册>，回落 /codex-data/<册>.json）。
// 六十四卦录的 gua/junzi 两册走专门的多页卷轴渲染（甲乙丙丁四页），故不列此处。
const DATA_BOOKS = ['bagua', 'ganzhi', 'wuxing', 'ziwei', 'jianchu', 'jieqi', 'faqi', 'qianwen', 'shensha']
// 条目名单来自 codex-data 的册（无本地 BOOK_KEYS 名单）
const CATALOG_FROM_DATA = ['qianwen', 'shensha']
// 后端 dex 尚未返回时也要上架的新册书脊（label 以后端为准，这里只是兜底；yulu 为动态册无分母）
const EXTRA_BOOKS = [
  { codex: 'qianwen', label: '靈籤籤文' },
  { codex: 'shensha', label: '神煞譜' },
  { codex: 'yulu', label: '道長語錄' },
]

// —— codex-data 静态科普 json：模块级缓存；取失败不缓存，下次进册自动重试 ——
const sciCache = new Map() // 册 → entries[]
function fetchCodexData(book) {
  if (sciCache.has(book)) return Promise.resolve(sciCache.get(book))
  // 图鉴内容的事实源是 codex_entries 表（初值由 sql/once/ 预置）。
  // **没有静态兜底**：兜底会掩盖「库里播种失败」，也会在后台改过之后
  // 让同一册在两条路上给出不同正文、且都返回 200。取不到就当取不到。
  // 不用 sessionFetch：图鉴是公开科普，不带凭据，不必等登录态就绪。
  return fetch(`/api/codex/${book}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('codex'))))
    .then((d) => {
      const entries = Array.isArray(d?.entries) ? d.entries : []
      sciCache.set(book, entries)
      return entries
    })
    .catch(() => null)
}

// —— 小件 ——

// 卦画剪影：自下而上逐爻画横条（阴爻中断）。字体不吃字形也不破图。
function GuaHua({ lines = [], className }) {
  return (
    <span className={className ? `cdx-guahua ${className}` : 'cdx-guahua'} aria-hidden="true">
      {lines.map((yang, i) => (
        <b key={i} className={yang ? undefined : 'cdx-yao-yin'} />
      ))}
    </span>
  )
}

// 图片兜底：素材缺失时回退到 fallback（卦画剪影），不留破图
function ArtImg({ src, alt, fallback = null }) {
  const [ok, setOk] = useState(true)
  useEffect(() => { setOk(true) }, [src])
  if (!ok || !src) return fallback
  return <img src={src} alt={alt} draggable="false" onError={() => setOk(false)} />
}

// 册尾柱状条（纯 CSS 条，数字随行报读）
function Bars({ title, rows }) {
  const max = Math.max(1, ...rows.map((r) => r.count))
  return (
    <section className="cdx-stats-block">
      <h4>{title}</h4>
      <ul>
        {rows.map((r) => (
          <li key={r.label}>
            <span className="cdx-bar-label">{r.label}</span>
            <span className="cdx-bar-track" aria-hidden="true">
              <i style={{ width: `${Math.round((r.count / max) * 100)}%` }} />
            </span>
            <b className="cdx-bar-count">{r.count}</b>
          </li>
        ))}
      </ul>
    </section>
  )
}

// 科普卡正文（codex-data 条目）：一句提要 + 正文段落 + 出处
function SciBody({ entry }) {
  return (
    <>
      {entry.summary && <p className="cdx-sci-summary">{entry.summary}</p>}
      {String(entry.body || '').split('\n').filter(Boolean).map((para, i) => (
        // eslint-disable-next-line react/no-array-index-key -- 静态段落，顺序恒定
        <p className="cdx-page-p" key={i}>{para}</p>
      ))}
      {entry.source && <p className="cdx-sci-source">出處 · {entry.source}</p>}
    </>
  )
}

// 六十四卦录 · 卷轴内容，四页：
// 甲＝自然之象（图）+ 卦辞/大象；乙＝君子箴言；丙＝彖传 + 错综互卦；丁＝六爻爻辞。
// 丙丁两页的经文都取自 data（由 codex 播种带来）；老库若还没刷到新种子，
// 这两页整块不渲染——宁可少两页，也不要画出两张空白页。
// 窄屏优先：插图收成带题签的横幅（限高，不再一张图占满一屏），
// 卦象要素改成一行小签，正文紧随其后——一屏之内先看见字。
function HexPages({ gua, junzi, litInfo, onOpenGua }) {
  const lines = [...(TRIGRAM_LINES[gua.lower] || []), ...(TRIGRAM_LINES[gua.upper] || [])]
  const yaoci = gua.yaoci || []
  // 错综互三卦：取自 data，key 是简体（与 entry_key 对匹），name 是繁体（显示）。
  // 自指的那一条不列——乾的综卦、互卦都是自己，画成可点的链接只会让人白点一下。
  const related = [['錯', gua.cuo], ['綜', gua.zong], ['互', gua.hu]]
    .filter(([, r]) => r && r.key && r.key !== gua.name)
  const chips = [
    `上${gua.upper}`,
    `下${gua.lower}`,
    `五行屬${gua.wuxing}`,
    gua.palaceName,
    gua.rank,
  ].filter(Boolean)

  return (
    <div className="cdx-pages">
      <article className="cdx-page">
        <figure className="cdx-page-art">
          <ArtImg
            src={gua.img}
            alt={`${gua.name}卦 · ${gua.imagery}`}
            fallback={<GuaHua lines={lines} className="cdx-guahua-lg" />}
          />
          <figcaption>甲 · 自然之象</figcaption>
        </figure>
        <ul className="cdx-gua-chips">
          {chips.map((chip) => <li key={chip}>{chip}</li>)}
        </ul>
        <h4 className="cdx-page-h">卦辭</h4>
        <p className="cdx-page-p">{gua.guaci}</p>
        <h4 className="cdx-page-h">大象</h4>
        <p className="cdx-page-p">{gua.daxiang}</p>
      </article>

      <article className="cdx-page">
        {junzi ? (
          <>
            <figure className="cdx-page-art">
              <ArtImg src={junzi.img} alt={`${gua.name}卦 · ${junzi.subj}以${junzi.action}`} />
              <figcaption>乙 · 君子箴言</figcaption>
            </figure>
            <p className="cdx-junzi">{junzi.subj}以{junzi.action}。</p>
          </>
        ) : (
          <>
            <h3 className="cdx-page-tag">乙 · 君子箴言</h3>
            <p className="cdx-note">這一頁仍在整理，稍後再來看。</p>
          </>
        )}
        {litInfo && (
          <p className="cdx-collect">
            {litInfo.way}收錄{litInfo.at ? ` · ${litInfo.at.slice(0, 10)}` : ''}
          </p>
        )}
      </article>

      {gua.tuan && (
        <article className="cdx-page">
          <h3 className="cdx-page-tag">丙 · 彖傳</h3>
          <p className="cdx-page-p">{gua.tuan}</p>
          {related.length > 0 && (
            <>
              <h4 className="cdx-page-h">相關之卦</h4>
              <ul className="cdx-gua-rel">
                {related.map(([label, r]) => (
                  <li key={label}>
                    <button type="button" onClick={() => onOpenGua && onOpenGua(r.key)}>
                      <i>{label}</i>{r.name}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </article>
      )}

      {yaoci.length > 0 && (
        <article className="cdx-page">
          <h3 className="cdx-page-tag">丁 · 爻辭</h3>
          <ol className="cdx-yaoci">
            {yaoci.map((y) => (
              <li key={y.pos}><i>{y.name}</i>{y.text}</li>
            ))}
          </ol>
          {gua.yong && (
            <p className="cdx-yong"><i>{gua.yong.name}</i>{gua.yong.text}</p>
          )}
        </article>
      )}
    </div>
  )
}

// 未点亮条目：研习解锁（POST /api/cultivation/dex/study，花 10 点道行）
function LockedCard({ art, text, busy, onStudy }) {
  return (
    <div className="cdx-locked">
      {art}
      <p className="cdx-locked-text">{text}</p>
      <button type="button" className="cdx-study" onClick={onStudy} disabled={busy}>
        {busy ? '研習中…' : '消耗 10 道行研習並解鎖'}
      </button>
    </div>
  )
}

export default function Codex() {
  const [books, setBooks] = useState(null)      // dex 各冊；null=未取到
  const [dexErr, setDexErr] = useState(false)
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [favorites, setFavorites] = useState([])
  const [favoritesAvailable, setFavoritesAvailable] = useState(null)
  const [favoriteBusy, setFavoriteBusy] = useState(false)
  const [guaList, setGuaList] = useState(null)  // codex-data/gua.json；[]=取失敗
  const [junziMap, setJunziMap] = useState({})  // 卦名 → 君子箴言條目
  const [stats, setStats] = useState(null)      // /api/cultivation/stats；null=回退本地近似
  const [sciMap, setSciMap] = useState({})      // 冊 → codex-data entries（null=取失敗）
  // 刷新/回历史进来时，历史里若还压着册，就直接翻开那一册
  const [view, setView] = useState(() => (window.history.state && window.history.state.stBook) || 'shelf')
  const [selected, setSelected] = useState(null) // { codex, key, name?, gua? }
  const [busy, setBusy] = useState(false)
  const [checkinBusy, setCheckinBusy] = useState(false)
  const entryModal = useModal('codex-hexagram') // 卷軸：六十四卦（甲乙丙丁四頁）
  const cardModal = useModal('codex-card')      // 玉牌：通用科普卡

  // 图鉴各册
  useEffect(() => {
    let alive = true
    setDexErr(false)
    req('/api/cultivation/dex')
      .then((d) => { if (alive) setBooks(d.books || []) })
      .catch(() => { if (alive) setDexErr(true) })
    return () => { alive = false }
  }, [reload])

  // 六十四卦典籍（甲/乙两套）。两册已并入标准图鉴结构：
  // {entries:[{key,title,summary,body,source,img,data}]}，与其余九册同构，
  // 因此也一并进了 kb_assets、被后台管得着、被道长检索得到。
  // 这里把 data 摊平回扁平字段，好让下面的卦录渲染保持原样。
  useEffect(() => {
    let alive = true
    const flatten = (e) => ({ ...e.data, name: e.key, img: e.img })
    fetchCodexData('gua')
      .then((list) => { if (alive) setGuaList(list ? list.map(flatten) : []) })
      .catch(() => { if (alive) setGuaList([]) })
    fetchCodexData('junzi')
      .then((list) => {
        if (alive && list) setJunziMap(Object.fromEntries(list.map((e) => [e.key, flatten(e)])))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  // 起卦统计（castings 历史真实聚合）；失败保持 null → 册尾回退本地近似
  useEffect(() => {
    let alive = true
    req('/api/cultivation/stats')
      .then((d) => { if (alive && d && Array.isArray(d.top_gua)) setStats(d) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  // 通用收藏：后端尚未升级时静默隐藏，不影响图鉴原有浏览与研习。
  useEffect(() => {
    let alive = true
    req('/api/me/favorites')
      .then((d) => {
        if (!alive) return
        const list = Array.isArray(d) ? d : (d.favorites || d.items || [])
        setFavorites(Array.isArray(list) ? list : [])
        setFavoritesAvailable(true)
      })
      .catch(() => {
        if (alive) setFavoritesAvailable(false)
      })
    return () => { alive = false }
  }, [])

  // 进册即取该册静态科普数据（模块级缓存，重复进册不再请求）
  useEffect(() => {
    if (!DATA_BOOKS.includes(view)) return undefined
    let alive = true
    fetchCodexData(view).then((entries) => {
      if (alive) setSciMap((m) => ({ ...m, [view]: entries }))
    })
    return () => { alive = false }
  }, [view])

  // 只在书架开始搜索时补齐静态目录，避免常态浏览多发请求。
  useEffect(() => {
    if (view !== 'shelf' || !query.trim()) return undefined
    let alive = true
    Promise.all(DATA_BOOKS.map(async (codex) => [codex, await fetchCodexData(codex)]))
      .then((pairs) => {
        if (!alive) return
        setSciMap((current) => ({
          ...current,
          ...Object.fromEntries(pairs),
        }))
      })
    return () => { alive = false }
  }, [query, view])

  // —— 册视图入历史：返回手势只回书架、不退场景 ——
  const openBook = useCallback((codex) => {
    setView(codex)
    // 微应用里不碰历史（见 lib/embed.js），册与书架之间只靠界面按钮切换
    if (CAN_USE_HISTORY) window.history.pushState({ stBook: codex }, '')
  }, [])
  const backToShelf = useCallback(() => {
    // 自己垫的历史自己收：走 back 让 popstate 归位；垫层已被外力消费则直接切回
    if (CAN_USE_HISTORY && window.history.state && window.history.state.stBook) window.history.back()
    else setView('shelf')
  }, [])
  useEffect(() => {
    const onPop = (e) => {
      const s = e.state || {}
      if (s.stModal) return // 彈窗墊層：overlays 的監聽自會關最上層，冊不動
      setView(s.stBook || 'shelf')
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // 书架 = 后端各册 + 兜底新册书脊（后端返回同名册时以后端为准）
  const shelfBooks = useMemo(() => {
    if (!books) return null
    const have = new Set(books.map((b) => b.codex))
    return [
      ...books,
      ...EXTRA_BOOKS.filter((eb) => !have.has(eb.codex)).map((eb) => ({
        ...eb, total: null, lit: 0, studied: 0, entries: [],
      })),
    ]
  }, [books])

  // codex → Map(条目键 → {way, at})
  const litMap = useMemo(() => {
    const m = {}
    for (const b of shelfBooks || []) m[b.codex] = new Map(b.entries.map((e) => [e.key, e]))
    return m
  }, [shelfBooks])

  const book = view === 'shelf' ? null : (shelfBooks || []).find((b) => b.codex === view)
  const selLit = selected ? litMap[selected.codex]?.get(selected.key) : null
  const normalizedQuery = query.trim().toLocaleLowerCase('zh-CN')
  const favoriteKeys = useMemo(
    () => new Set(favorites
      .filter((f) => f.target_type === 'codex_entry')
      .map((f) => String(f.target_key))),
    [favorites],
  )
  const isFavorite = useCallback(
    (codex, key) => favoriteKeys.has(`${codex}:${key}`),
    [favoriteKeys],
  )
  const selectedFavorite = selected
    ? favorites.find((f) => (
      f.target_type === 'codex_entry'
      && String(f.target_key) === `${selected.codex}:${selected.key}`
    ))
    : null
  // 玉牌科普卡对应的静态条目
  const sciEntry = useMemo(() => {
    if (!selected || selected.gua) return null
    const entries = sciMap[selected.codex]
    return entries ? entries.find((e) => e.key === selected.key) : null
  }, [selected, sciMap])
  // 签文/神煞是科普册：不设研习门槛，翻开即读
  const sciOpen = selected ? CATALOG_FROM_DATA.includes(selected.codex) : false

  // 通用册条目名单：本地名单，或（签文/神煞）由 codex-data 提供
  // undefined=载入中，null=数据未到（取失败/尚未铺数据）
  const gridItems = useMemo(() => {
    if (BOOK_KEYS[view]) return BOOK_KEYS[view]
    if (CATALOG_FROM_DATA.includes(view)) {
      const entries = sciMap[view]
      if (entries === undefined) return undefined
      if (!entries) return null
      return entries.map((e) => ({ key: e.key, name: e.title || e.key }))
    }
    return []
  }, [view, sciMap])

  const entryMatches = useCallback((codex, item) => {
    if (onlyFavorites && !isFavorite(codex, item.key)) return false
    if (!normalizedQuery) return true
    return `${item.name || ''} ${item.title || ''} ${item.key || ''}`
      .toLocaleLowerCase('zh-CN')
      .includes(normalizedQuery)
  }, [isFavorite, normalizedQuery, onlyFavorites])

  // 书架搜索也会看进册内条目；点击匹配的册后，原关键词继续筛条目。
  const filteredShelfBooks = useMemo(() => {
    if (!shelfBooks) return null
    return shelfBooks.filter((b) => {
      const titleMatch = `${b.label || ''} ${b.codex || ''}`.toLocaleLowerCase('zh-CN').includes(normalizedQuery)
      const knownItems = b.codex === 'hexagram'
        ? (guaList || []).map((g) => ({ key: g.name, name: `${g.name} ${g.imagery || ''}` }))
        : [
          ...(BOOK_KEYS[b.codex] || []),
          ...(sciMap[b.codex] || []).map((item) => ({
            ...item,
            name: `${item.title || ''} ${item.summary || ''}`,
          })),
          ...(b.entries || []),
        ]
      const entryMatch = knownItems.some((item) => entryMatches(b.codex, item))
      const hasFavorite = [...favoriteKeys].some((key) => key.startsWith(`${b.codex}:`))
      if (onlyFavorites && !hasFavorite) return false
      return !normalizedQuery || titleMatch || entryMatch
    })
  }, [entryMatches, favoriteKeys, guaList, normalizedQuery, onlyFavorites, sciMap, shelfBooks])

  const filteredGuaList = useMemo(
    () => (guaList || []).filter((g) => entryMatches('hexagram', {
      key: g.name,
      name: `${g.name} ${g.imagery || ''} ${g.upper || ''} ${g.lower || ''}`,
    })),
    [entryMatches, guaList],
  )
  const filteredGridItems = useMemo(
    () => (Array.isArray(gridItems) ? gridItems.filter((item) => entryMatches(view, item)) : gridItems),
    [entryMatches, gridItems, view],
  )
  const filteredYuluEntries = useMemo(
    () => (book?.entries || []).filter((entry) => entryMatches('yulu', {
      ...entry,
      name: entry.text || entry.title || entry.key,
    })),
    [book, entryMatches],
  )

  // 册尾小记 · 六十四卦录（本地近似兜底）：宫位与五行的点亮分布（就 dex 条目计数）
  const hexStats = useMemo(() => {
    if (!guaList || !guaList.length) return null
    const lit = litMap.hexagram
    const palace = {}
    const wux = {}
    for (const g of guaList) {
      if (lit?.has(g.name)) {
        palace[g.palaceName] = (palace[g.palaceName] || 0) + 1
        wux[g.wuxing] = (wux[g.wuxing] || 0) + 1
      }
    }
    return {
      palace: PALACES.map((l) => ({ label: l, count: palace[l] || 0 })),
      wuxing: WUXING.map((l) => ({ label: l, count: wux[l] || 0 })),
    }
  }, [guaList, litMap])

  // 册尾小记 · 六十四卦录（真实聚合）：最常得卦前 5 + 五行分布
  const topGuaRows = useMemo(
    () => (stats?.top_gua || []).slice(0, 5).map((g) => ({ label: g.key, count: g.count })),
    [stats],
  )
  const statsWuxingRows = useMemo(
    () => (stats ? WUXING.map((k) => ({ label: k, count: (stats.wuxing && stats.wuxing[k]) || 0 })) : []),
    [stats],
  )

  // 册尾小记 · 通用册：收录途径计数
  const wayRows = useMemo(() => {
    if (!book) return []
    const c = { 遇见: 0, 研习: 0, 时令: 0 }
    book.entries.forEach((e) => { c[e.way] = (c[e.way] || 0) + 1 })
    return Object.entries(c).map(([label, count]) => ({ label, count }))
  }, [book])

  // 研习成功后本地点亮，卷轴/科普卡随之翻开
  const markStudied = useCallback((codex, key) => {
    setBooks((prev) => prev && prev.map((b) => {
      if (b.codex !== codex || b.entries.some((e) => e.key === key)) return b
      return {
        ...b,
        lit: b.lit + 1,
        studied: b.studied + 1,
        entries: [...b.entries, { key, way: '研习', at: new Date().toISOString() }],
      }
    }))
  }, [])

  const study = useCallback(async () => {
    if (!selected || busy) return
    setBusy(true)
    try {
      const res = await req('/api/cultivation/dex/study', {
        method: 'POST',
        body: { codex: selected.codex, key: selected.key },
      })
      markStudied(selected.codex, selected.key)
      toast(res.already ? '這一條早已在冊' : '已錄入圖鑑，消耗 10 道行')
    } catch (e) {
      toast(e.message || '研習未成，稍後再試')
    } finally {
      setBusy(false)
    }
  }, [selected, busy, markStudied])

  // 节气册：打卡收录今日节气（顺带完成当日签到）
  const jieqiCheckin = useCallback(async () => {
    if (checkinBusy) return
    setCheckinBusy(true)
    try {
      const res = await req('/api/cultivation/dex/jieqi/checkin', { method: 'POST' })
      const r = res.jieqi || {}
      toast(r.newly
        ? `節氣「${r.term}」已錄入圖鑑${r.gained ? ` · 道行 +${r.gained}` : ''}`
        : `「${r.term || '今日節氣'}」早已在冊`)
      setReload((n) => n + 1)
    } catch (e) {
      toast(e.message || '打卡未成，稍後再試')
    } finally {
      setCheckinBusy(false)
    }
  }, [checkinBusy])

  const openGua = (g) => {
    setSelected({ codex: 'hexagram', key: g.name, gua: g })
    entryModal.open()
  }
  // 卦录内跳到相关之卦：错综互存的 key 是简体，与 flatten 后的 g.name 同一口径。
  // 找不到就不动——名单没加载完时点一下，总好过把弹层清空。
  const openGuaByKey = (key) => {
    const g = (guaList || []).find((x) => x.name === key)
    if (g) openGua(g)
  }
  const openItem = (codex, item) => {
    setSelected({ codex, key: item.key, name: item.name })
    cardModal.open()
  }

  const toggleFavorite = useCallback(async () => {
    if (!selected || favoriteBusy || !favoritesAvailable) return
    setFavoriteBusy(true)
    const targetKey = `${selected.codex}:${selected.key}`
    try {
      if (selectedFavorite) {
        await req(`/api/me/favorites/${selectedFavorite.id}`, { method: 'DELETE' })
        setFavorites((list) => list.filter((item) => item.id !== selectedFavorite.id))
        toast('已從收藏中移除')
      } else {
        const title = selected.gua ? `${selected.gua.name}卦` : (selected.name || selected.key)
        const created = await req('/api/me/favorites', {
          method: 'POST',
          body: {
            target_type: 'codex_entry',
            target_key: targetKey,
            title,
            meta: { codex: selected.codex, entry_key: selected.key },
          },
        })
        const item = created.favorite || created.item || created
        if (item && item.id != null) setFavorites((list) => [...list, item])
        else {
          const refreshed = await req('/api/me/favorites')
          setFavorites(Array.isArray(refreshed) ? refreshed : (refreshed.favorites || refreshed.items || []))
        }
        toast('已收入收藏')
      }
    } catch (e) {
      if (/404/.test(String(e.message))) setFavoritesAvailable(false)
      else toast(e.message || '收藏沒有記下，稍後再試')
    } finally {
      setFavoriteBusy(false)
    }
  }, [favoriteBusy, favoritesAvailable, selected, selectedFavorite])

  const searchTools = (
    <div className="cdx-tools" role="search">
      <label className="cdx-search">
        <span className="cdx-sr-only">搜索圖鑑</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={view === 'shelf' ? '搜冊名或條目' : '在本冊中查找'}
        />
      </label>
      {favoritesAvailable && (
        <button
          type="button"
          className={onlyFavorites ? 'cdx-filter cdx-filter-active' : 'cdx-filter'}
          aria-pressed={onlyFavorites}
          onClick={() => setOnlyFavorites((value) => !value)}
        >
          只看收藏
        </button>
      )}
    </div>
  )

  const favoriteControl = selected && favoritesAvailable && (
    <div className="cdx-favorite-row">
      <button
        type="button"
        className={selectedFavorite ? 'cdx-favorite cdx-favorite-active' : 'cdx-favorite'}
        aria-pressed={!!selectedFavorite}
        disabled={favoriteBusy}
        onClick={toggleFavorite}
      >
        {favoriteBusy ? '記入中…' : selectedFavorite ? '已收藏 · 移除' : '收藏此條'}
      </button>
    </div>
  )

  // —— 书架 ——
  const shelf = (
    <div className="cdx-panel" key="shelf">
      <header className="cdx-head">
        <h2 className="cdx-title">萬象圖鑑</h2>
      </header>
      <div className="cdx-body">
        {searchTools}
        {!shelfBooks && !dexErr && <p className="cdx-note" role="status">書閣點燈中…</p>}
        {dexErr && (
          <div className="cdx-error">
            <p className="cdx-note">書閣的門沒推開。莫急，再試一次。</p>
            <button type="button" className="cdx-study" onClick={() => setReload((n) => n + 1)}>再試一次</button>
          </div>
        )}
        {filteredShelfBooks && filteredShelfBooks.length > 0 && (
          <ul className="cdx-shelf">
            {filteredShelfBooks.map((b) => {
              const dyn = b.total == null // 動態冊（語錄）/後端未上架：不顯進度分母
              const countText = b.codex === 'yulu'
                ? `已藏 ${b.lit} 句`
                : dyn ? `已錄 ${b.lit} 條` : `${b.lit}/${b.total}`
              return (
                <li key={b.codex}>
                  <button
                    type="button"
                    className="cdx-spine"
                    onClick={() => {
                      if (`${b.label || ''} ${b.codex || ''}`.toLocaleLowerCase('zh-CN').includes(normalizedQuery)) {
                        setQuery('')
                      }
                      openBook(b.codex)
                    }}
                    aria-label={`${b.label}，${countText}`}
                  >
                    <span className="cdx-spine-cover" aria-hidden="true">
                      {/* 籤條文字區：座標按 guoxue-book.webp 實測百分比錨定 */}
                      <strong className="cdx-spine-title">
                        {Array.from(b.label || '').map((ch, index) => (
                          <span key={`${b.codex}-${index}`}>{ch}</span>
                        ))}
                      </strong>
                      <i className="cdx-spine-seal" />
                    </span>
                    <span className="cdx-spine-count">{countText}</span>
                    {!dyn && (
                      <span className="cdx-spine-bar" aria-hidden="true">
                        <i style={{ width: `${Math.round((b.lit / Math.max(1, b.total)) * 100)}%` }} />
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {filteredShelfBooks && filteredShelfBooks.length === 0 && (
          <p className="cdx-note">沒有翻到相合的冊頁，換個詞再找找。</p>
        )}
      </div>
    </div>
  )

  // 册头计数：语录报句数；无分母的册报条数
  const bookTotal = book ? (book.total ?? (gridItems?.length || null)) : null
  const bookCountText = book
    ? (view === 'yulu' ? `已藏 ${book.lit} 句` : bookTotal ? `${book.lit}/${bookTotal}` : `已錄 ${book.lit} 條`)
    : ''

  // —— 册视图 ——
  const bookView = book && (
    <div className="cdx-panel" key={view}>
      <header className="cdx-head cdx-head-book">
        <button type="button" className="cdx-back" onClick={backToShelf} aria-label="返回書架">
          ‹ 書架
        </button>
        <h2 className="cdx-title">{book.label}</h2>
        <span className="cdx-count">{bookCountText}</span>
      </header>
      <div className="cdx-body">
        {searchTools}
        {view === 'jieqi' && (
          <button type="button" className="cdx-checkin" onClick={jieqiCheckin} disabled={checkinBusy}>
            {checkinBusy ? '簽到中…' : '簽到並點亮今日節氣'}
          </button>
        )}

        {view === 'hexagram' ? (
          guaList === null ? (
            <p className="cdx-note" role="status">典籍翻檢中…</p>
          ) : guaList.length === 0 ? (
            <p className="cdx-note">典籍整理中，這一冊暫時翻不開。</p>
          ) : filteredGuaList.length === 0 ? (
            <p className="cdx-note">本冊沒有相合的條目。</p>
          ) : (
            <ul className="cdx-grid cdx-grid-gua">
              {filteredGuaList.map((g) => {
                const lit = litMap.hexagram?.has(g.name)
                const lines = [...(TRIGRAM_LINES[g.lower] || []), ...(TRIGRAM_LINES[g.upper] || [])]
                return (
                  <li key={g.id}>
                    <button
                      type="button"
                      className={lit ? 'cdx-cell cdx-cell-lit' : 'cdx-cell'}
                      onClick={() => openGua(g)}
                      aria-label={`${g.name}卦 · ${lit ? '已點亮' : '未點亮'}`}
                    >
                      <span className="cdx-cell-art">
                        {lit
                          ? <ArtImg src={g.img} alt="" fallback={<GuaHua lines={lines} />} />
                          : <GuaHua lines={lines} />}
                      </span>
                      <span className="cdx-cell-name">{g.name}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )
        ) : view === 'yulu' ? (
          // 语录册：一句一笺，藏多少列多少
          filteredYuluEntries.length ? (
            <ul className="cdx-yulu-list">
              {filteredYuluEntries.map((e) => (
                <li key={e.key} className="cdx-yulu-item">
                  <p className="cdx-yulu-text">「{e.text || e.title || e.key}」</p>
                  <p className="cdx-collect">藏於{e.at ? ` ${e.at.slice(0, 10)}` : '某日'}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cdx-note">這一冊還空着。大殿裏聽到入心的話，點一下便收進來。</p>
          )
        ) : filteredGridItems === undefined ? (
          <p className="cdx-note" role="status">典籍翻檢中…</p>
        ) : filteredGridItems === null || gridItems.length === 0 ? (
          <p className="cdx-note">典籍整理中，這一冊暫時翻不開。</p>
        ) : filteredGridItems.length === 0 ? (
          <p className="cdx-note">本冊沒有相合的條目。</p>
        ) : (
          <ul className="cdx-grid cdx-grid-tiles">
            {filteredGridItems.map((item) => {
              const info = litMap[view]?.get(item.key)
              return (
                <li key={item.key}>
                  <button
                    type="button"
                    className={info ? 'cdx-tile cdx-tile-lit' : 'cdx-tile'}
                    onClick={() => openItem(view, item)}
                    aria-label={`${item.name} · ${info ? '已點亮' : '未點亮'}`}
                  >
                    {view === 'bagua' && <GuaHua lines={TRIGRAM_LINES[item.name] || []} />}
                    <span className="cdx-tile-name">{item.name}</span>
                    {info && <span className="cdx-tile-way">{info.way}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        <footer className="cdx-stats" aria-label="冊尾小記">
          <h3 className="cdx-stats-title">冊尾小記</h3>
          {view === 'hexagram' && stats ? (
            <>
              {topGuaRows.length > 0 && <Bars title="最常得卦" rows={topGuaRows} />}
              <Bars title="五行分佈" rows={statsWuxingRows} />
              <p className="cdx-stats-foot">同你共起卦 {stats.total_casts || 0} 回</p>
            </>
          ) : view === 'hexagram' && hexStats ? (
            <>
              <Bars title="何宮與你緣深" rows={hexStats.palace} />
              <Bars title="五行分佈" rows={hexStats.wuxing} />
            </>
          ) : view === 'yulu' ? (
            <p className="cdx-stats-foot">聽過的話散了就散了，這 {book.lit} 句留了下來。</p>
          ) : (
            <Bars title="收錄途徑" rows={wayRows} />
          )}
          {view !== 'yulu' && book.lit === 0 && (
            <p className="cdx-note">這一冊還空着。去大殿問一卦，遇見的自會亮起來。</p>
          )}
        </footer>
      </div>
    </div>
  )

  return (
    <section className="st-scene cdx-scene" aria-label="萬象圖鑑">
      <div className="cdx-bg" aria-hidden="true" />
      {view === 'shelf' ? shelf : (bookView || shelf)}

      {/* 卷軸彈窗：六十四卦（已點亮）/ 研習解鎖（未點亮） */}
      <ScrollOverlay
        modal={entryModal}
        title={selected?.gua ? `${selected.gua.name}卦 · ${selected.gua.imagery}` : '六十四卦錄'}
      >
        {selected?.gua && (
          <>
            {favoriteControl}
            {selLit ? (
              <HexPages
                gua={selected.gua}
                junzi={junziMap[selected.gua.name]}
                litInfo={selLit}
                onOpenGua={openGuaByKey}
              />
            ) : (
              <LockedCard
                art={(
                  <GuaHua
                    className="cdx-guahua-lg"
                    lines={[
                      ...(TRIGRAM_LINES[selected.gua.lower] || []),
                      ...(TRIGRAM_LINES[selected.gua.upper] || []),
                    ]}
                  />
                )}
                text="此卦尚未收錄。你可以消耗 10 道行研習並解鎖。"
                busy={busy}
                onStudy={study}
              />
            )}
          </>
        )}
      </ScrollOverlay>

      {/* 玉牌彈窗：通用冊科普卡（codex-data 正文；籤文/神煞免研習直接讀） */}
      <JadeModal modal={cardModal} title={selected?.name || '圖鑑'}>
        {selected && !selected.gua && (
          <>
            {favoriteControl}
            {(selLit || sciOpen) ? (
              <div className="cdx-cardbody">
                {selLit && (
                  <p className="cdx-collect">
                    {selLit.way}收錄{selLit.at ? ` · ${selLit.at.slice(0, 10)}` : ''}
                  </p>
                )}
                {sciEntry ? (
                  <SciBody entry={sciEntry} />
                ) : (
                  <p className="cdx-page-p">這一條的詳解仍在整理，完成後會顯示在這裡。</p>
                )}
              </div>
            ) : (
              <LockedCard
                art={selected.codex === 'bagua'
                  ? <GuaHua className="cdx-guahua-lg" lines={TRIGRAM_LINES[selected.name] || []} />
                  : null}
                text="此條尚未收錄。你可以消耗 10 道行研習並解鎖。"
                busy={busy}
                onStudy={study}
              />
            )}
          </>
        )}
      </JadeModal>
    </section>
  )
}
