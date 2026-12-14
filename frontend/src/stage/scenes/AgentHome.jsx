import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Camera,
  Dices,
  ImagePlus,
  X,
} from 'lucide-react'
import { StopIcon, TaijiIcon } from '../components/ComposerIcons.jsx'
import { api } from '../../core/api.js'
import { useAuth } from '../../core/auth.jsx'
import {
  adoptConversation,
  ensureConversation,
  getConversation,
  listConversations,
  resumeConvId,
  sendAndStream,
  startFreshConversation,
  tailConversation,
} from '../lib/convo.js'
import { onNewChat } from '../lib/bus.js'
import { projectActiveTurnDetail } from '../lib/turn-recovery.js'
// 图观缩略图只落本机：人脸/手掌不进对话记录（见 photostore.js 头部）
import { getPhotoUrl, newPhotoKey, putPhoto } from '../lib/photostore.js'
// 对话树的折叠规则：直播、重进、断线续取三条路共用这一份（见 thread.js 头部注释）
import {
  NET_FALLBACK,
  applyEvent,
  askReceipt,
  emptyThread,
  isNearBottom,
  makeMessage,
  replayConversation,
  sayGlue,
  shouldFollow,
  startTurn,
} from '../lib/thread.js'
import { compressImageFile } from '../lib/compressImage.js'
import {
  presentationRecord as visionPresentation,
  visionAccept,
  visionCapability,
} from '../lib/agentPresentation.js'
import DailyGuaReveal from '../components/DailyGuaReveal.jsx'
import { hasPresentedDailyGua, markDailyGuaPresented, readDailyGuaSeen } from '../lib/dailyGuaPrompt.js'
import { JadeModal, toast, useModal } from '../components/overlays.jsx'
import {
  AWAITING_STATUS_LINES,
  COMMON_ENTRIES,
  DAOZHANG_PORTRAIT,
  ENTRY_PLATE,
  GENERAL_ENTRY,
  HERO_HEADLINE,
  HOME_CARD_COVER,
  PREP_ENTRIES,
  PREP_HISTORY_LIMIT,
  PREP_INTROS,
  PREP_LOOP_ENTRIES,
  RITUAL_ENTRIES,
  fmtPrepHistoryDate,
  openingLine,
  prepHistoryMethod,
  prepHistoryTitle,
} from './home/catalog.js'
import { ChartSheet } from './home/ChartSheet.jsx'
import { Message } from './home/Message.jsx'
import {
  VisionConsentControl,
  VisionComposeSheet,
  stripForRecord,
  visionContinuation,
  visionReceipt,
} from './home/VisionComposeSheet.jsx'
import './agent-home.css'

export default function AgentHome() {
  const { user, ready: authReady, isGuest } = useAuth()
  const durableArchive = authReady && Boolean(user) && !isGuest
  const initialGreeting = useMemo(() => openingLine(), [])
  // 带着 ?prompt= 进来（如黄历「請道長看這一天」）。读路由的 location：网页版它就是地址栏，
  // 微应用里是内存路由（iframe 不能跳转，见 lib/embed.js）
  const routeLocation = useLocation()
  const [linkedPrompt] = useState(() => new URLSearchParams(routeLocation.search).get('prompt') || '') // 只取进场那一刻的
  // 对话树、可点选项、挂起的仪式**收在同一个对象里**（见 stage/lib/thread.js）。
  // 从前是三个各自独立的 useState，于是「重进会话」只能另写一套按消息反推的代码，
  // 两套代码画同一个界面必然漂移——实测漂了十项。收进一个对象，
  // 才折得出「把事件流从头折一遍」的终态，直播与重进也才共用得了同一个 applyEvent。
  const [thread, setThread] = useState(() => ({
    ...emptyThread(),
    messages: [makeMessage('assistant', initialGreeting)],
  }))
  const { messages, choices, pendingAsk } = thread
  const [draft, setDraft] = useState(linkedPrompt)
  const [streaming, setStreaming] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [emotion, setEmotion] = useState('smile')
  const [networkNote, setNetworkNote] = useState('')
  const [visionPurpose, setVisionPurpose] = useState(null)
  // 欢迎页不展示输入框；点能力 / 外链 prompt / 进入会话后再出现
  const [composerRevealed, setComposerRevealed] = useState(() => Boolean(linkedPrompt))
  // 欢迎→预备入场动画令牌：仅从状态1切入时递增，播完清零
  const [prepEnterToken, setPrepEnterToken] = useState(0)
  // 首次发问后先闭目等待；第一句断语一到就解锁进对话层（见 handleEvent 的 say 分支）
  const [threadUnlocked, setThreadUnlocked] = useState(false)
  // 参详痕迹：道长开口前那几秒他在做什么。只在等待层用
  const [traceSteps, setTraceSteps] = useState([])
  // 点凭据条展开的完整盘面（底部抽屉）。研习是主动行为，不该占着断语的位置
  const [openChart, setOpenChart] = useState(null)
  const dailyGuaModal = useModal('daily-gua-first-visit')
  const dailyGuaPromptedRef = useRef(false)
  const [dailyGuaCard, setDailyGuaCard] = useState(() => readDailyGuaSeen())
  const [dailyGuaAutoReveal, setDailyGuaAutoReveal] = useState(false)
  // 状态2：当前选中的常用入口（轮播居中）
  // 带着 ?prompt= 进来时先停在「問事」上：不选的话，轮播的居中定位会在下一帧冒出一个 scroll
  // 事件（程序设 scrollLeft 的标记早已撤掉），90ms 后被当成手划、套用首项的空提示词，把带来的问题冲掉
  const [activePrepId, setActivePrepId] = useState(() => (linkedPrompt ? GENERAL_ENTRY.id : null))
  const [prepVisionFile, setPrepVisionFile] = useState(null)
  const [prepVisionPreview, setPrepVisionPreview] = useState('')
  const [prepVisionNote, setPrepVisionNote] = useState('')
  const [prepVisionConsented, setPrepVisionConsented] = useState(false)
  const [prepVisionBusy, setPrepVisionBusy] = useState(false)
  const [prepVisionError, setPrepVisionError] = useState('')
  const [prepVisionCaps, setPrepVisionCaps] = useState(null)
  const [prepHistory, setPrepHistory] = useState([])
  const [prepHistoryBusy, setPrepHistoryBusy] = useState(false)
  const [activeHistoryId, setActiveHistoryId] = useState(() => resumeConvId()?.id || null)
  const prepCameraRef = useRef(null)
  const prepGalleryRef = useRef(null)
  const prepVisionSelectionEpochRef = useRef(0)
  // 「当前这条道长气泡是哪一条」从前是个 ref（assistantIdRef）。
  // 现在它是 thread.activeId——重进会话时没有 ref 可用，而重放要的正是同一个语义。
  const streamRunRef = useRef(0)
  // 当前这一卷已经折到的事件水位。发一轮时要把它交给 sendAndStream 当续取起点——
  // 从 0 起步的话，POST 到首帧之间断一次网就会把上一轮的断语重放进新气泡。
  // 用 ref 而不是直接读 thread：send 是事件处理器里的闭包，读 state 会读到旧值。
  const threadRef = useRef(thread)
  threadRef.current = thread
  // 缘主此刻正看着哪一卷。尾随循环要拿它比对——作废在途流的手法是「抬令牌不掐流」，
  // 旧流照样把剩下的帧吐完，全靠消费端守卫；这个守卫从前只装在直播那条路上。
  const activeConvIdRef = useRef(null)
  // 在飞那条流的中止句柄。停止键从前渲染了 StopIcon 却同时被 streaming 禁用
  // ——看着能停、点不动，而全链根本没有中止能力。
  const abortRef = useRef(null)
  activeConvIdRef.current = activeHistoryId
  // 重进时按 photoKey 取回的缩略图 object URL。换一卷要先还回去，不然每翻一卷漏一批。
  const restoredPhotoUrlsRef = useRef([])
  const scrollRef = useRef(null)
  const textareaRef = useRef(null)
  const prepRailRef = useRef(null)
  const prepScrollTimerRef = useRef(0)
  const prepProgrammaticRef = useRef(false)
  const activePrepIdRef = useRef(activePrepId)
  // 带着 ?prompt= 进来又要续上本 tab 的旧卷时，那次 hydrate 不清空草稿（只这一次；之后翻别的卷照常清）
  const keepLinkedDraftRef = useRef(Boolean(linkedPrompt && resumeConvId()))
  const prepCenterKeyRef = useRef('')
  const homeHeroRef = useRef(null)
  const homeHeroPortraitRef = useRef(null)
  const composerRevealedRef = useRef(composerRevealed)
  composerRevealedRef.current = composerRevealed

  const hasUserMessage = messages.some((message) => message.role === 'user')
  // 等回复完成再进对话；续卷/历史直接解锁
  const engaged = threadUnlocked && hasUserMessage
  const isAwaitingReply = Boolean(
    prepVisionBusy || (hasUserMessage && !threadUnlocked),
  )
  // 手记里走的是**参详过程**（traceSteps），不是断语。
  // 从前这里取的是 message.content——也就是答案本身：答案先在这个小框里流一遍，
  // 解锁后又在对话页整段出现，同一段话看两遍，第二遍还没有逐字的过程。
  // 框子只装得下四行。装不下时留最近的几条——被裁掉的该是最早那几步，
  // 而不是正在进行的那一步（它是唯一还有信息量的一行）。
  const visibleTraceSteps = useMemo(() => traceSteps.slice(-4), [traceSteps])
  // 最近一条参详痕迹的说法。第二轮起等待层不再出现（它是全屏面板，不该盖住
  // 已有对话），这一句改由对话页里那只 thinking 气泡显示。
  const latestTraceLabel = useMemo(() => {
    const last = traceSteps[traceSteps.length - 1]
    return last?.label || ''
  }, [traceSteps])
  const [awaitingStatusIndex, setAwaitingStatusIndex] = useState(0)
  useEffect(() => {
    // 有痕迹可报就不用轮播垫场了
    if (!isAwaitingReply || traceSteps.length) return undefined
    setAwaitingStatusIndex(0)
    const timer = window.setInterval(() => {
      setAwaitingStatusIndex((index) => (index + 1) % AWAITING_STATUS_LINES.length)
    }, 2200)
    return () => window.clearInterval(timer)
  }, [isAwaitingReply, traceSteps.length])

  const updateAssistant = useCallback((update) => {
    setThread((current) => (current.activeId
      ? {
        ...current,
        messages: current.messages.map((message) => (
          message.id === current.activeId ? update(message) : message
        )),
      }
      : current))
  }, [])

  const hydrateConversation = useCallback((detail, options = {}) => {
    const { enterThread = false } = options
    // 重进 = 把这一卷的事件流从头折一遍（见 stage/lib/thread.js）。
    //
    // 从前这里是「按消息反推」：找最后一条 turn==='agentic' 的消息，
    // 把整卷最后一张卦象卡挂上去，再逐条把 content 还原成气泡。反推是拿结果猜过程，
    // 猜错了三样东西——卦象卡从起卦那一轮搬到最后一条回答上、
    // 仪式回执整块消失只剩一行裸 JSON、被红线②撤回的断语变回权威断语。
    // 事件表才是事实源，且从第一天起就全量落库，旧卷照样折得出来。
    const replayed = replayConversation(detail)
    setThread(replayed.messages.length
      ? replayed
      : { ...emptyThread(), messages: [makeMessage('assistant', openingLine())] })
    // 图观的缩略图存在本机（photostore.js），消息里只有一个键。异步取回来补上：
    // 取不到（换了机子、清过浏览器数据）就没有图，气泡照常显示——不为一张缩略图卡住重进。
    // 上一卷取回来的 object URL 要还回去，否则每翻一卷就漏一批
    restoredPhotoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    restoredPhotoUrlsRef.current = []
    // 先本机、后服务端：本机命中就不走网（快，且不占对象存储的取件额度）；
    // 没命中（换了机子、清过浏览器数据）再凭当前身份从 backend 流式取 Blob。
    // 浏览器永远看不到 MinIO 容器内网地址。
    // 从前只有本机这一条，于是换台设备重进同一卷，图凭空没了——而它一直在库里。
    const withPhoto = replayed.messages.filter((m) => m.photoKey || m.photoId)
    if (withPhoto.length) {
      const resolve = async (m) => {
        if (m.photoKey) {
          const local = await getPhotoUrl(m.photoKey).catch(() => '')
          if (local) return [m.id, local, true]
        }
        if (!m.photoId) return [m.id, '', false]
        const { blob } = await api.visionPhoto(m.photoId).catch(() => ({}))
        return [m.id, blob ? URL.createObjectURL(blob) : '', Boolean(blob)]
      }
      Promise.all(withPhoto.map(resolve)).then((rows) => {
        const urls = new Map(rows.filter(([, url]) => url).map(([id, url]) => [id, url]))
        if (!urls.size) return
        // 本机缓存与 backend Blob 都会变成 object URL，换卷时统一回收。
        restoredPhotoUrlsRef.current.push(...rows.filter(([, url, isLocal]) => url && isLocal).map(([, url]) => url))
        setThread((current) => ({
          ...current,
          messages: current.messages.map((m) => (urls.has(m.id)
            ? { ...m, imageUrl: urls.get(m.id) }
            : m)),
        }))
      })
    }
    if (keepLinkedDraftRef.current) keepLinkedDraftRef.current = false
    else setDraft('')
    setNetworkNote('')
    // 与直播收尾同口径（送完一轮是 calm）。从前这里硬写 'smile'，
    // 于是同一卷对话刷新前后立绘表情不一样。
    setEmotion('calm')
    const hadUser = replayed.messages.some((message) => message.role === 'user')
    setThreadUnlocked(hadUser || enterThread)
    if (enterThread) {
      setComposerRevealed(true)
      setActivePrepId(null)
    }
  }, [])

  useEffect(() => {
    const resume = resumeConvId()
    if (!resume) {
      setLoadingHistory(false)
      return undefined
    }
    setActiveHistoryId(resume.id)
    // 同步设一次：state 要等 re-render 才落到 ref 上，而下面的尾随循环
    // 一启动就要拿它比对归属，读到旧值会当场判成「已翻到别卷」而空转。
    activeConvIdRef.current = resume.id
    let alive = true
    getConversation(resume.id)
      .then(async (detail) => {
        if (!alive) return
        // A reclaimed old job can append its error after the current user message.  Keep
        // complete history, but remove that different-token late event from the active
        // segment before folding it into the current assistant bubble.
        const replayDetail = projectActiveTurnDetail(detail)
        hydrateConversation(replayDetail)
        const events = replayDetail.events || []
        // Whether to keep tailing is server state, not a guess based on the chronologically
        // last event.  That last row may be an old turn's late error while this turn is live.
        if (detail.turn_status === 'running') {
          // 刷新在轮中时，最后一条道长气泡是个只有头像的空壳——
          // 末事件若不是 thinking 就连三个点都没有，缘主看不出这一卷还在跑。
          setThread((current) => {
            if (!current.activeId) return current
            return {
              ...current,
              messages: current.messages.map((m) => (
                m.id === current.activeId && m.role === 'assistant' && !m.content
                  ? { ...m, thinking: true }
                  : m
              )),
            }
          })
          setStreaming(true)
          const lastSeq = events.reduce(
            (n, e) => Math.max(n, e.seq ?? e.id ?? 0),
            Number(detail.event_cursor) || 0,
          )
          // 作废在途流靠「抬令牌」，不掐流——旧流照样把剩下的帧吐完。
          // 这两道守卫从前只装在直播那条路上（handleEvent 入口），尾随这条完全没有，
          // 于是：点 logo 另起一卷，旧轮的 ask 落进全新空卷，输入框被锁成
          // 「先完成道长给你的这一步」而界面上根本没有那一步；翻开另一卷，
          // 上一卷的正文和卦象卡逐条打到这一卷最后一条气泡上。
          const tailRunId = streamRunRef.current
          for await (const evt of tailConversation(
            resume.id,
            lastSeq,
            detail.active_turn_token || null,
          )) {
            if (!alive) return
            if (streamRunRef.current !== tailRunId) return   // 这条流已被作废
            if (activeConvIdRef.current !== resume.id) return  // 缘主已经翻到别卷
            setThread((current) => applyEvent(current, evt))
            if (evt.type === 'done' || evt.type === 'error') break
          }
          setStreaming(false)
        }
      })
      .catch(() => {
        if (!alive) return
        startFreshConversation()
        setActiveHistoryId(null)
        setNetworkNote('上次對話暫時無法接續，已為你開始新的對話。原問卦記錄仍可在檔案中查看。')
      })
      .finally(() => {
        if (alive) setLoadingHistory(false)
      })
    return () => { alive = false }
  }, [hydrateConversation])

  useEffect(() => {
    if (!linkedPrompt || loadingHistory) return
    textareaRef.current?.focus()
  }, [linkedPrompt, loadingHistory])

  // 缘主是不是自己上滑去看前文了。流式期间每来一个字都会触发下面那个 effect，
  // 无条件回底就等于「禁止回看」——手指一上滑，最多 18ms 后视口就被拽回底部，
  // 而长断语正是最需要回头看用神、动爻的场景。一上滑就停止跟随，回到底部再恢复。
  // 断线续取期间的一句话。这一段从前界面完全沉默，而输入框锁着最长三分钟。
  const [reconnecting, setReconnecting] = useState(false)
  const [stickToBottom, setStickToBottom] = useState(true)
  const stickRef = useRef(true)
  stickRef.current = stickToBottom

  // 程序自己滚的那一次不算「缘主介入」。scrollTo 同样会触发 onScroll，
  // 不做区分的话，跟随与判定互相喂：每帧滚一次、每帧再判一次贴底。
  const autoScrollingRef = useRef(false)
  // 上一次跟随时的内容高度。**只有它真的变高了才需要滚**——
  // 打字机每 18ms 一次 setState，但一行写满之前高度是不变的，
  // 那些帧里滚动是纯浪费，而每一次滚动都在跟正在重排的文本抢同一帧。
  const lastHeightRef = useRef(0)

  const handleThreadScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    if (autoScrollingRef.current) return   // 这一次是我们自己滚的，不是缘主的手
    // 阈值给 80px：打字机每帧都在把内容顶高，判「严格贴底」会因为一帧的差值误判成上滑。
    const nearBottom = isNearBottom(element)
    if (nearBottom !== stickRef.current) setStickToBottom(nearBottom)
  }, [])

  useEffect(() => {
    if (!engaged) return
    const element = scrollRef.current
    if (!element) return
    if (!stickToBottom) {
      lastHeightRef.current = element.scrollHeight   // 记着，回到底部时才不会突然跳一大截
      return
    }
    // **高度没变就不滚。** 逐字追加时，绝大多数帧只是把最后一行写长一点，
    // 行数没变、高度没变——那些帧滚动毫无意义，却每次都要打断浏览器正在做的
    // 文本重排，叠起来就是缘主看到的「一直在跳」。
    if (!shouldFollow(element.scrollHeight, lastHeightRef.current)) return
    lastHeightRef.current = element.scrollHeight
    const frame = requestAnimationFrame(() => {
      const el = scrollRef.current
      if (!el) return
      autoScrollingRef.current = true
      // **流式期间也用平滑滚动。**
      //
      // 从前这里流式走瞬时（挂 agh-thread--instant 关掉 CSS 的 smooth），
      // 理由是「每帧一次平滑滚动会互相打断，看着像在抖」——那个理由成立于
      // 「每次 setState 都滚」的前提下：打字机 18ms 一帧，一秒 55 次平滑滚动，
      // 后一次总在打断前一次。
      //
      // 上面那道「高度没变就不滚」的闸把频率降到了换行时才滚（480px 宽、
      // 一行约 30 字、18ms 一个字 → 约两秒一次）。这个频率下平滑滚动不再互相打断，
      // 而换行带来的那 29px（line-height 1.95 × 15px）位移正是缘主看到的「跳」——
      // 让它滑过去而不是瞬移，跳动感就没了。
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      // 下一帧再放开：scrollTo 触发的 onScroll 是异步派发的，同步清标记会漏掉它。
      requestAnimationFrame(() => { autoScrollingRef.current = false })
    })
    return () => cancelAnimationFrame(frame)
  }, [engaged, messages, choices, pendingAsk, streaming, stickToBottom])

  // sep=true 表示这一句另起一段（后端 Rhythm 据模型写的空行判定）。
  // 同段的句子**连读**——中文句子自带句号，各占一行就成了六十个等距单句，
  // 那正是「没有章法、阅读困难」的来源。
  const revealAssistantText = useCallback(async (rawText, nextEmotion, runId, sep = false) => {
    const text = (rawText || '').trim()
    if (!text || streamRunRef.current !== runId) return
    setEmotion(nextEmotion || 'calm')
    // 黏合规则只有 thread.sayGlue 一份（重进重放走的是同一条）。
    // 各写一遍的话，刷新前后的排版迟早不一样——那比一直不分段更像界面坏了。
    const glue = (prev) => sayGlue(prev, sep)

    const glyphs = Array.from(text)
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) {
      updateAssistant((message) => ({
        ...message,
        thinking: false,
        content: `${message.content || ''}${glue(message.content)}${text}`,
      }))
      return
    }

    const chunkSize = glyphs.length > 96 ? 3 : glyphs.length > 42 ? 2 : 1
    const first = glyphs.slice(0, chunkSize).join('')
    updateAssistant((message) => ({
      ...message,
      thinking: false,
      content: `${message.content || ''}${glue(message.content)}${first}`,
    }))

    for (let index = chunkSize; index < glyphs.length; index += chunkSize) {
      if (streamRunRef.current !== runId) return
      const chunk = glyphs.slice(index, index + chunkSize).join('')
      await new Promise((resolve) => {
        window.setTimeout(resolve, /[。！？!?]/.test(chunk) ? 72 : 18)
      })
      if (streamRunRef.current !== runId) return
      updateAssistant((message) => ({
        ...message,
        content: `${message.content || ''}${chunk}`,
      }))
    }
  }, [updateAssistant])

  const handleEvent = useCallback(async (event, runId) => {
    const { type, data = {} } = event
    // 作废的流仍会把剩下的帧吐完——点 logo 回首页 / 另起一卷只抬 runId，**不掐流**。
    // 这道守卫从前只有 say / trace / error 三处有，card、thinking、retract、meta
    // 都漏着：作废那一轮吐出来的卦象卡，会落到缘主刚开的**新一轮**气泡上。
    // 提到入口，一次管全部。
    if (streamRunRef.current !== runId) return
    // 水位要在这里抬，不能只指望 applyEvent：say / trace / quota / conflict / error
    // 全都在到达它之前 return 掉了。正常轮靠末尾的 done 把水位带上去，
    // 但**以 error 收尾的轮没有 done**——而「说了一堆话然后 error 收尾」现在是常规路径
    // （流中途断会先落库再抛、关停会落 error）。水位停在开头，下一轮 POST 前一断网，
    // 续取就把这一轮的断语重放进新气泡。
    if (event.seq) {
      setThread((current) => (
        (current.lastEventSeq || 0) >= event.seq
          ? current
          : { ...current, lastEventSeq: event.seq }
      ))
    }
    if (type === 'reconnecting') {
      setReconnecting(true)
      return
    }
    if (type === 'reconnected') {
      setReconnecting(false)
      return
    }
    if (type === 'say') {
      // 第一句一出等待态就该收；不等 done——否则三点会和正文并排闪一路。
      //
      // 也是在这一刻进对话页：等整轮流完再解锁，正文就全在等待层里流过一遍，
      // 解锁瞬间对话页已是成品，缘主等于看了两遍、且第二遍没有逐字过程。
      // 门槛卡在**第一句**而不是最后一句，正文才是在对话页里从头长出来的。
      //
      //
      // 正文由打字机逐字填（不能整句拍进去），所以 say 是唯一不走 applyEvent 的分支——
      // 但黏合规则与 applyEvent 共用 sayGlue，落点字符串一模一样。
      updateAssistant((message) => ({ ...message, thinking: false }))
      setThreadUnlocked(true)
      await revealAssistantText(data.text, data.emotion, runId, data.sep)
      return
    }
    // 参详痕迹：报道长在做什么（起卦、查典籍），不是他要说什么。
    // 这是**等待层**的瞬时物，不进对话树——重进会话时不该重演一遍参详过程。
    if (type === 'trace') {
      if (!data.label) return
      setTraceSteps((current) => {
        const step = { tool: data.tool, phase: data.phase, label: data.label }
        const at = current.findIndex((s) => s.tool === data.tool)
        if (at < 0) return [...current, step]
        // **就地**更新，不是删了再追加。工具在 executor 那边是并发跑的
        // （runTools 的 Promise.all），A 起、B 起、A 完、B 完这种交错很常见——
        // 删了再追加会让 A 完成时跳到 B 下面，手记看着像在乱蹦。
        const next = [...current]
        next[at] = step
        return next
      })
      return
    }
    // 道行结算的 toast 是**这一刻**的事，不进对话树——
    // 否则重进一卷旧对话，会把一年前那次「道行 +10」再弹一遍。
    if (type === 'meta' && data.merit?.gained > 0) {
      const unlocked = Array.isArray(data.merit.dex_unlocked) ? data.merit.dex_unlocked.length : 0
      toast(`本次参详 · 道行 +${data.merit.gained}${unlocked ? ` · 新收錄 ${unlocked} 条` : ''}`)
    }
    if (['quota', 'conflict', 'error'].includes(type)) {
      // 和 say 同理：不先进对话页，这段话就在等待层背后打完，
      // 解锁瞬间成品出现——报错和超额话术更不该让缘主看两遍
      setThreadUnlocked(true)
      await revealAssistantText(data.message || NET_FALLBACK, 'calm', runId)
      return
    }
    // 其余（thinking / retract / choices / ask / card / done）一律交给同一个折叠函数。
    // 重进会话走的是它、断线续取走的也是它——三条路一个 reducer，
    // 「直播看到的」与「重进看到的」不再是两段各自维护的代码。
    setThread((current) => applyEvent(current, event))
  }, [revealAssistantText, updateAssistant])

  const send = useCallback(async ({
    text, choiceId, askReply, imageUrl, seedCards, receipt, clientView, photoBlob, photoId = 0,
  } = {}) => {
    const clean = (text || '').trim()
    if ((!clean && !askReply) || streaming) return

    const runId = streamRunRef.current + 1
    streamRunRef.current = runId
    setNetworkNote('')
    setTraceSteps([])
    setStreaming(true)
    // muse = 闭目沉思帧（见 tools/prompts/daozhang-emotions.txt）
    setEmotion('muse')
    // 照片在本机留一张缩略图（IndexedDB，见 photostore.js）当**缓存**：
    // 重进这台机子时秒出，不用回服务端取。原图那一份由服务端存进对象存储，
    // 受同意与 30 天保留期约束，账号设置里可随时删（见 routers/vision.py）。
    const photoKey = photoBlob ? newPhotoKey() : ''
    if (photoKey) {
      // 只留一张**缩略图**：气泡里就那么大，没必要在缘主机子上留模型上传尺寸的人脸图。
      // 缩到 480px 也顺带降了敏感度——万一这台机子给别人用了，摊开的东西少一点。
      compressImageFile(photoBlob, { maxEdge: 480, quality: 0.7 })
        .then((thumb) => putPhoto(photoKey, thumb))
        .catch(() => putPhoto(photoKey, photoBlob))
    }
    // 缘主气泡显示的是 clientView.text（人话），发给模型的仍是 clean（机器载荷）
    const view = clientView
      ? {
        ...clientView,
        ...(photoKey ? { photo_key: photoKey } : {}),
        ...(photoId ? { photo_id: photoId } : {}),
      }
      : null
    // 开一轮：缘主气泡（仪式提交没有文字，只有回执——那也得看得见）
    // + 一条等着被填的道长气泡，并把 activeId 指过去。重进重放调的是同一个函数。
    // 缘主自己发了话，当然要看回答：恢复粘底。少了这行，他上滑看过一次前文之后，
    // 此后每一轮的回答都停在视野外，而界面上只有一个「回到最新」按钮暗示。
    setStickToBottom(true)
    setThread((current) => startTurn(current, {
      text: view?.text ?? clean,
      receipt: view?.receipt || receipt,
      imageUrl,
      seedCards,
      photoKey,
      photoId,
    }))

    try {
      const conversationId = await ensureConversation()
      const payload = {
        text: clean,
        choiceId,
        // 断线续取的起点。服务端随后会用 start 帧纠正，这个值管的是「start 帧
        // 都没等到就断了」那一支——没有它就会从整卷开头重放。
        resumeFrom: threadRef.current.lastEventSeq || 0,
        signal: (abortRef.current = new AbortController()).signal,
      }
      if (askReply) {
        payload.askId = askReply.askId
        payload.askResult = askReply.askResult
      }
      if (view) payload.clientView = view
      for await (const event of sendAndStream(conversationId, payload)) {
        await handleEvent(event, runId)
      }
    } catch {
      updateAssistant((message) => ({
        ...message,
        thinking: false,
        content: '窗外起了阵风，方才那句话没接住。请稍后再试一次。',
      }))
      setNetworkNote('連線暫時中斷，請稍後再試。')
    } finally {
      abortRef.current = null
      setReconnecting(false)
      if (streamRunRef.current === runId) {
        updateAssistant((message) => ({ ...message, thinking: false }))
        setStreaming(false)
        setThreadUnlocked(true)
        setEmotion('calm')
      }
    }
  }, [handleEvent, streaming, updateAssistant])

  const submitDraft = useCallback(() => {
    const text = draft.trim()
    if (!text || streaming) return
    setDraft('')
    send({ text })
  }, [draft, send, streaming])

  const submitChoice = useCallback((choice) => {
    send({ text: choice.text, choiceId: choice.id })
  }, [send])

  const submitAsk = useCallback((askResult) => {
    if (!pendingAsk) return
    send({
      askReply: { askId: pendingAsk.askId, askResult },
      receipt: askReceipt(pendingAsk, askResult),
    })
  }, [pendingAsk, send])

  const stopStreaming = useCallback(() => {
    // **只停搬运，不停轮子。** 后台那一轮照跑照落库，缘主回来还能续上——
    // 停的只是「现在别念给我听」。所以不发任何取消给服务端。
    abortRef.current?.abort()
    abortRef.current = null
    streamRunRef.current += 1     // 作废在途流的消费
    setStreaming(false)
    setReconnecting(false)
    updateAssistant((message) => ({ ...message, thinking: false }))
  }, [updateAssistant])

  const resetConversation = useCallback(() => {
    // 抬高 runId，作废进行中的流；logo 回首页也走这条
    streamRunRef.current += 1
    startFreshConversation()
    setStreaming(false)
    setThread({ ...emptyThread(), messages: [makeMessage('assistant', openingLine())] })
    setDraft('')
    setNetworkNote('')
    setEmotion('smile')
    setComposerRevealed(false)
    setActivePrepId(null)
    setActiveHistoryId(null)
    setThreadUnlocked(false)
    setTraceSteps([])
    setStickToBottom(true)
  }, [])

  const focusDraftEnd = useCallback(() => {
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    })
  }, [])

  const clearPrepVision = useCallback(() => {
    prepVisionSelectionEpochRef.current += 1
    setPrepVisionFile(null)
    setPrepVisionPreview((url) => {
      if (url) URL.revokeObjectURL(url)
      return ''
    })
    setPrepVisionNote('')
    setPrepVisionConsented(false)
    setPrepVisionError('')
    setPrepVisionBusy(false)
  }, [])

  // 顶栏 logo：回首页并清空当前问卦态（含跨路由切入时的 pending）
  useEffect(() => onNewChat(() => {
    resetConversation()
    clearPrepVision()
  }), [resetConversation, clearPrepVision])

  const openPrepHistory = useCallback(async (id) => {
    if (!id || prepHistoryBusy || streaming) return
    setPrepHistoryBusy(true)
    setNetworkNote('')
    try {
      // 翻到别卷 = 作废在途流。resetConversation（logo 回首页）一直抬着令牌，
      // 这条路从前没抬，于是上一卷还在飞的轮会把帧吐进这一卷。
      streamRunRef.current += 1
      adoptConversation(id)
      setActiveHistoryId(id)
      activeConvIdRef.current = id
      const detail = await getConversation(id)
      clearPrepVision()
      hydrateConversation(detail, { enterThread: true })
    } catch {
      setNetworkNote('這筆問卦記錄暫時無法開啟，請稍後再試。')
    } finally {
      setPrepHistoryBusy(false)
    }
  }, [clearPrepVision, hydrateConversation, prepHistoryBusy, streaming])

  const applyPrepEntry = useCallback((entry, options = {}) => {
    const { focus = true } = options
    const entering = !composerRevealedRef.current
    if (entering) setPrepEnterToken((n) => n + 1)
    const prevId = activePrepIdRef.current
    setActivePrepId(entry.id)
    if (entry.kind === 'vision') {
      setComposerRevealed(true)
      // 图未上之前不预填提示词；上传后再带出预设
      if (prevId !== entry.id) clearPrepVision()
      return
    }
    if (entry.kind === 'ritual' && entry.prompt) {
      clearPrepVision()
      setDraft(entry.prompt)
      setComposerRevealed(true)
      return
    }
    if (entry.kind === 'chat') {
      clearPrepVision()
      setDraft(entry.prompt || '')
      setComposerRevealed(true)
      // 入场时表单稍晚出现，焦点跟着延后，免得打在透明层上
      if (focus) {
        if (entering) window.setTimeout(focusDraftEnd, 1000)
        else focusDraftEnd()
      }
    }
  }, [clearPrepVision, focusDraftEnd])

  const getPrepSetWidth = useCallback(() => {
    const rail = prepRailRef.current
    if (!rail) return 0
    const copy0 = rail.querySelector('[data-prep-copy="0"]')
    const copy1 = rail.querySelector('[data-prep-copy="1"]')
    if (!copy0 || !copy1) return 0
    return copy1.offsetLeft - copy0.offsetLeft
  }, [])

  // 无感循环：始终把视口平移回中间那一圈，不改变当前对准的业务
  const normalizePrepLoop = useCallback(() => {
    const rail = prepRailRef.current
    const setWidth = getPrepSetWidth()
    if (!rail || setWidth <= 0) return
    const copy1 = rail.querySelector('[data-prep-copy="1"]')
    if (!copy1) return
    const midStart = copy1.offsetLeft
    const midEnd = midStart + setWidth
    let guard = 0
    while (guard < 4) {
      const viewportMid = rail.scrollLeft + rail.clientWidth / 2
      if (viewportMid < midStart) {
        prepProgrammaticRef.current = true
        rail.scrollLeft += setWidth
        prepProgrammaticRef.current = false
      } else if (viewportMid >= midEnd) {
        prepProgrammaticRef.current = true
        rail.scrollLeft -= setWidth
        prepProgrammaticRef.current = false
      } else {
        break
      }
      guard += 1
    }
  }, [getPrepSetWidth])

  const syncPrepRailVisual = useCallback(() => {
    const rail = prepRailRef.current
    if (!rail) return null
    normalizePrepLoop()
    const mid = rail.scrollLeft + rail.clientWidth / 2
    let bestId = null
    let bestSlot = null
    let best = Infinity
    rail.querySelectorAll('[data-prep-id]').forEach((slot) => {
      const center = slot.offsetLeft + slot.offsetWidth / 2
      const dist = Math.abs(center - mid)
      const norm = Math.min(dist / Math.max(slot.offsetWidth, 1), 2.2)
      slot.style.setProperty('--prep-dist', norm.toFixed(3))
      const centered = dist < slot.offsetWidth * 0.45
      slot.dataset.center = centered ? 'true' : 'false'
      if (!centered) slot.classList.remove('is-pop')
      if (dist < best) {
        best = dist
        bestId = slot.dataset.prepId
        bestSlot = slot
      }
    })
    if (bestSlot && bestId) {
      // 只用业务 id 触发弹入，避免循环换圈时误当成「重新开始」
      if (prepCenterKeyRef.current !== bestId && best < (bestSlot.offsetWidth * 0.45)) {
        prepCenterKeyRef.current = bestId
        bestSlot.classList.remove('is-pop')
        void bestSlot.offsetWidth
        bestSlot.classList.add('is-pop')
      }
    }
    return bestId
  }, [normalizePrepLoop])

  // 滚到离当前视口最近的那一枚，避免从末项甩回列表头
  const scrollPrepToId = useCallback((id, behavior = 'smooth') => {
    const rail = prepRailRef.current
    if (!rail || !id) return
    const mid = rail.scrollLeft + rail.clientWidth / 2
    const maxLeft = Math.max(0, rail.scrollWidth - rail.clientWidth)
    const nodes = [...rail.querySelectorAll(`[data-prep-id="${id}"]`)]
    const leftOf = (node) => node.offsetLeft - (rail.clientWidth - node.offsetWidth) / 2
    // 首圈首项、末圈末项滚不到正中（left 越界被夹回 0 / 尽头），停在半路，换圈后居中的就成了邻居，
    // 再被滚动回调当成手划套用邻居的提示词。所以只在滚得到正中的那几枚里挑；一枚都没有才退回全部
    const reachable = nodes.filter((node) => leftOf(node) >= 0 && leftOf(node) <= maxLeft)
    let slot = null
    let best = Infinity
    ;(reachable.length ? reachable : nodes).forEach((node) => {
      const center = node.offsetLeft + node.offsetWidth / 2
      const dist = Math.abs(center - mid)
      if (dist < best) {
        best = dist
        slot = node
      }
    })
    if (!slot) return
    if (best < 8) {
      syncPrepRailVisual()
      return
    }
    prepProgrammaticRef.current = true
    rail.scrollTo({ left: Math.min(maxLeft, Math.max(0, leftOf(slot))), behavior })
    window.setTimeout(() => {
      normalizePrepLoop()
      prepProgrammaticRef.current = false
      syncPrepRailVisual()
    }, behavior === 'smooth' ? 420 : 32)
  }, [normalizePrepLoop, syncPrepRailVisual])

  const handlePrepRailScroll = useCallback(() => {
    syncPrepRailVisual()
    window.clearTimeout(prepScrollTimerRef.current)
    prepScrollTimerRef.current = window.setTimeout(() => {
      if (prepProgrammaticRef.current) return
      const id = syncPrepRailVisual()
      if (!id || id === activePrepIdRef.current) return
      const entry = PREP_ENTRIES.find((item) => item.id === id)
      if (entry) applyPrepEntry(entry, { focus: false })
    }, 90)
  }, [applyPrepEntry, syncPrepRailVisual])

  const handlePrepItemClick = useCallback((entry) => {
    if (activePrepIdRef.current === entry.id) return
    applyPrepEntry(entry, { focus: false })
    scrollPrepToId(entry.id, 'smooth')
  }, [applyPrepEntry, scrollPrepToId])

  const assignPrepVisionFile = useCallback((next) => {
    const epoch = ++prepVisionSelectionEpochRef.current
    setPrepVisionError('')
    // 授权针对「这张图」；换图或清除后必须重新明确选择。
    setPrepVisionConsented(false)
    if (!next) {
      setPrepVisionPreview((url) => {
        if (url) URL.revokeObjectURL(url)
        return ''
      })
      setPrepVisionFile(null)
      setPrepVisionNote('')
      return
    }
    // 先立刻预览原图；压缩完成后再换成上传用的小图，避免手机原图拖垮视觉模型。
    setPrepVisionPreview((url) => {
      if (url) URL.revokeObjectURL(url)
      return URL.createObjectURL(next)
    })
    setPrepVisionFile(next)
    compressImageFile(next, {
      maxPixels: prepVisionCaps?.vision_max_pixels,
      maxBytes: prepVisionCaps?.max_upload_bytes,
    }).then((compressed) => {
      if (prepVisionSelectionEpochRef.current !== epoch) return
      setPrepVisionFile(compressed)
      setPrepVisionPreview((url) => {
        if (url) URL.revokeObjectURL(url)
        return URL.createObjectURL(compressed)
      })
    }).catch(() => {
      /* keep original file if canvas compress fails */
    })
  }, [prepVisionCaps?.max_upload_bytes, prepVisionCaps?.vision_max_pixels])

  // 历史消息里的旧 widget 只作兼容展示；无论组件给出什么结果都不写真实会话。
  // 生产六爻走 AskPanel → submitAsk，回给后端的只有 {revealed:true}。
  const ignoreWidgetPreviewSubmit = useCallback(() => {}, [])

  const submitPrepRitual = useCallback(() => {
    const entry = PREP_ENTRIES.find((item) => item.id === activePrepIdRef.current)
    if (!entry || streaming) return
    if (!entry.prompt) return
    // 只提交缘主意图；日期、卦象、盘面与解读都由 Agent 工具产生并通过 card/ask 返回。
    send({ text: entry.prompt })
  }, [send, streaming])

  const completeVision = useCallback(({ card, note = '', imageUrl = '', photoBlob = null }) => {
    const stub = Boolean(card.payload?.stub)
    setComposerRevealed(true)

    if (stub) {
      const userLine = note.trim() || '请结合这次图像观察继续参详。'
      setThread((current) => ({
        ...current,
        messages: [
          ...current.messages,
          makeMessage('user', userLine, {
            ephemeral: true,
            ...(imageUrl ? { imageUrl } : {}),
          }),
          makeMessage(
            'assistant',
            card.payload?.note || '这次没有看清。',
            { cards: [card], ephemeral: true },
          ),
        ],
      }))
      setThreadUnlocked(true)
      setEmotion('calm')
      return
    }

    const enriched = {
      ...card,
      payload: {
        ...card.payload,
        localImageUrl: imageUrl || card.payload?.localImageUrl || '',
        archived: true,
      },
    }
    const askLine = note.trim() || '请结合这次图像观察继续参详。'
    const text = [askLine, visionContinuation(enriched)].filter(Boolean).join('\n\n')
    // 不先解锁：让解读流先走闭目手记区，send 结束后再进对话层
    setEmotion('muse')
    send({
      text,
      imageUrl,
      seedCards: [enriched],
      // 缘主的气泡只显示他自己那句话 + 一张回执；【图观·…】那一整段是给模型的。
      // 从前没有这一路，重进会话时整段摘要原样当成缘主打的字摆在那儿。
      clientView: {
        text: askLine,
        receipt: visionReceipt(enriched),
        // 结果卡随消息存下来，重进照样看得见（不含原图，只存 Agent 给出的最小观察记录）
        cards: [{ card_type: enriched.kind,
                  // title 要一起存：图观不是盘面 presentation，没有 summary，重进时由
                  // cardFromEvent 读取这个 Agent 返回的标题。
                  payload: { ...stripForRecord(enriched.payload), title: enriched.title } }],
      },
      photoBlob,
      // 服务端把这张图存进对象存储后回的 stored_objects.id。
      // 带着它，这条消息在任何一台设备上都取得回那张图。
      photoId: card.payload?.photo_id || 0,
    })
  }, [send])

  const submitPrepVision = useCallback(async () => {
    const entry = PREP_ENTRIES.find((item) => item.id === activePrepIdRef.current)
    if (!entry || entry.kind !== 'vision' || prepVisionBusy) return
    const capability = visionCapability(prepVisionCaps, entry.purpose)
    if (prepVisionCaps?.enabled !== true || !capability) {
      setPrepVisionError('目前暫不支援這項圖像觀察，請選擇其他問卦方式。')
      return
    }
    if (!prepVisionFile) {
      setPrepVisionError('請先拍照或從相簿選擇圖片。')
      return
    }
    if (!prepVisionConsented) {
      setPrepVisionError('請先閱讀並勾選圖片處理說明。')
      return
    }

    const trimmed = prepVisionNote.trim()
    // 会话内缩略图：另建 URL，避免 clearPrepVision revoke 掉预览。
    // 原文件也要在 clearPrepVision 之前抓住——缩略图要存进本机，好让重进还看得见。
    const shot = prepVisionFile
    const thumbUrl = URL.createObjectURL(shot)

    // 识图也会拉起等待层（isAwaitingReply 认 prepVisionBusy），
    // 不清的话手记里挂的还是上一轮问卦的痕迹
    setTraceSteps([])
    setPrepVisionBusy(true)
    setPrepVisionError('')
    setEmotion('muse')
    try {
      const result = await api.visionAnalyze(
        entry.purpose,
        prepVisionFile,
        prepVisionFile.name || 'capture.jpg',
        {
          consent: prepVisionConsented,
          consentVersion: prepVisionCaps.consent_version,
        },
      )
      clearPrepVision()
      completeVision({
        card: {
          kind: 'vision_analysis',
          title: visionPresentation(result).title || capability.title || '图像观察',
          payload: result,
        },
        note: trimmed,
        imageUrl: thumbUrl,
        photoBlob: shot,
      })
    } catch {
      URL.revokeObjectURL(thumbUrl)
      setPrepVisionError('圖片暫時無法分析，請重新選擇，或稍後再試。')
    } finally {
      setPrepVisionBusy(false)
    }
  }, [
    clearPrepVision,
    completeVision,
    prepVisionBusy,
    prepVisionCaps,
    prepVisionFile,
    prepVisionNote,
    prepVisionConsented,
  ])

  const useVisionResult = useCallback((card) => {
    const imageUrl = card.payload?.localImageUrl || ''
    const enriched = { ...card, payload: { ...card.payload, archived: true } }
    send({
      text: visionContinuation(card),
      imageUrl,
      seedCards: [enriched],
      // 同 completeVision：【图观·…】那段是给模型的，缘主看回执
      clientView: {
        text: '',
        receipt: visionReceipt(enriched),
        cards: [{ card_type: enriched.kind,
                  // title 要一起存：图观不是盘面 presentation，没有 summary，重进时由
                  // cardFromEvent 读取这个 Agent 返回的标题。
                  payload: { ...stripForRecord(enriched.payload), title: enriched.title } }],
      },
    })
    setComposerRevealed(true)
  }, [send])

  const startWelcomeCapability = useCallback((entry) => {
    applyPrepEntry(entry)
  }, [applyPrepEntry])

  // 道观近日动态：真事件，取不到就让整条灯带不出现（见 SITE_BROADCAST 原处的注释）
  const [activity, setActivity] = useState([])
  useEffect(() => {
    let alive = true
    api.recentActivity()
      .then((data) => { if (alive) setActivity(data?.items || []) })
      .catch(() => { /* 拿不到就不滚，不编 */ })
    return () => { alive = false }
  }, [])
  // 少于四条不铺满一屏，跑马灯会一顿一顿；铺两遍才接得上
  const activityLoop = useMemo(
    () => (activity.length >= 4 ? [...activity, ...activity] : []),
    [activity],
  )

  const startFreeChat = useCallback(() => {
    applyPrepEntry(GENERAL_ENTRY)
  }, [applyPrepEntry])

  // 摇一句别的开场白。排掉当前这句再抽，免得摇了半天还是原话。
  // setValue 可指到图观补充说明（prepVisionNote）；默认写进对话草稿。
  const rollPrompt = useCallback((list, setValue) => {
    if (!list?.length) return
    const apply = setValue || setDraft
    apply((current) => {
      const rest = list.filter((line) => line !== String(current || '').trim())
      const pool = rest.length ? rest : list
      return pool[Math.floor(Math.random() * pool.length)]
    })
    if (!setValue) focusDraftEnd()
  }, [focusDraftEnd])

  // Agent 正等待结构化回答时，输入框本来就不可用；彻底收起，给当前组件让出移动端空间。
  const showComposerDock = (engaged || composerRevealed) && !isAwaitingReply && !pendingAsk
  const showComposerInput = showComposerDock
  // 图文弹层叠在欢迎页之上，不切走首页
  const isWelcomeHome = !engaged && !isAwaitingReply && !loadingHistory && !composerRevealed

  useEffect(() => {
    if (!isWelcomeHome || dailyGuaPromptedRef.current || hasPresentedDailyGua()) return
    dailyGuaPromptedRef.current = true
    markDailyGuaPresented()
    setDailyGuaAutoReveal(false)
    dailyGuaModal.open()
  }, [dailyGuaModal.open, isWelcomeHome])

  useEffect(() => {
    if (dailyGuaModal.isOpen) return undefined
    setDailyGuaAutoReveal(false)
    return undefined
  }, [dailyGuaModal.isOpen])

  // 展示签已揭开后：问大师 / 再点首页卦卡 → 只发入口开场白，不把签名写入本卷
  const startDailyGuaChat = useCallback(() => {
    const entry = RITUAL_ENTRIES[0]
    if (!entry?.prompt || streaming) return
    send({ text: entry.prompt })
  }, [send, streaming])
  const askDailyGuaMaster = useCallback(() => {
    dailyGuaModal.close()
    startDailyGuaChat()
  }, [dailyGuaModal.close, startDailyGuaChat])
  const onDailyGuaRevealed = useCallback((card) => {
    setDailyGuaCard({
      name: card.gua.name,
      lines: card.lines,
      clause: card.clause || '',
      img: card.gua.img || '',
    })
  }, [])
  const openDailyGuaFromHome = useCallback(() => {
    dailyGuaPromptedRef.current = true
    markDailyGuaPresented()
    setDailyGuaAutoReveal(true)
    dailyGuaModal.open()
  }, [dailyGuaModal.open])
  const isComposePrep = composerRevealed && !hasUserMessage && !isAwaitingReply
  // 入场动画播完摘掉标记，避免在预备态内切换入口时整屏重演
  useEffect(() => {
    if (!isComposePrep || !prepEnterToken) return undefined
    const timer = window.setTimeout(() => setPrepEnterToken(0), 2400)
    return () => window.clearTimeout(timer)
  }, [isComposePrep, prepEnterToken])
  const activePrepEntry = PREP_ENTRIES.find((item) => item.id === activePrepId) || null
  const ActivePrepIcon = activePrepEntry?.Icon || null
  const activePrepIntro = activePrepEntry ? PREP_INTROS[activePrepEntry.id] : null
  const activeVisionCapability = activePrepEntry?.kind === 'vision'
    ? visionCapability(prepVisionCaps, activePrepEntry.purpose)
    : null
  // 问事类走的是通用输入框（没有专用 dock），图位就嵌在输入框里
  const plateEntry = isComposePrep && activePrepEntry?.kind === 'chat' ? activePrepEntry : null

  // 欢迎页 hero：立绘底边贴卡片，头顶向上溢出；动态量出溢出高度并留白，避免压住上方入口
  useLayoutEffect(() => {
    if (!isWelcomeHome) return undefined
    const hero = homeHeroRef.current
    const portrait = homeHeroPortraitRef.current
    if (!hero || !portrait) return undefined

    const GAP = 10
    const measure = () => {
      const hr = hero.getBoundingClientRect()
      const pr = portrait.getBoundingClientRect()
      const rise = Math.max(0, Math.ceil(hr.top - pr.top))
      hero.style.setProperty('--agh-hero-rise', `${rise + GAP}px`)
    }

    measure()
    const onLoad = () => measure()
    if (!portrait.complete) portrait.addEventListener('load', onLoad)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(hero)
    window.addEventListener('resize', measure)
    return () => {
      portrait.removeEventListener('load', onLoad)
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [isWelcomeHome])

  useEffect(() => {
    activePrepIdRef.current = activePrepId
  }, [activePrepId])

  useEffect(() => {
    // 预备态与对话态都挂着「近问」带，两处都要有数据
    if (!isComposePrep && !engaged) {
      return undefined
    }
    let alive = true
    listConversations()
      .then((rows) => {
        if (!alive) return
        const sorted = [...(rows || [])].sort(
          (a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')),
        )
        setPrepHistory(sorted.slice(0, PREP_HISTORY_LIMIT))
      })
      .catch(() => {
        if (alive) setPrepHistory([])
      })
    return () => { alive = false }
  }, [isComposePrep, engaged])

  useEffect(() => {
    if (!isComposePrep || activePrepEntry?.kind !== 'vision') {
      setPrepVisionCaps(null)
      return undefined
    }
    let alive = true
    api.visionCapabilities()
      .then((data) => {
        if (alive) setPrepVisionCaps(data)
      })
      .catch(() => {
        if (alive) setPrepVisionCaps(null)
      })
    return () => { alive = false }
  }, [activePrepEntry?.kind, activePrepEntry?.purpose, isComposePrep])

  useEffect(() => {
    if (!isComposePrep) return undefined
    const frame = window.requestAnimationFrame(() => {
      const rail = prepRailRef.current
      if (!rail) return
      if (activePrepId) {
        // 已经停在该业务上（任意一圈）就只做无感换圈，绝不甩回列表头
        const centered = rail.querySelector(`[data-prep-id="${activePrepId}"][data-center="true"]`)
        if (centered) {
          normalizePrepLoop()
          syncPrepRailVisual()
          return
        }
        scrollPrepToId(activePrepId, 'auto')
        return
      }
      const midFirst = rail.querySelector('[data-prep-copy="1"]')
      if (midFirst && rail.scrollLeft < 8) {
        prepProgrammaticRef.current = true
        rail.scrollLeft = midFirst.offsetLeft - (rail.clientWidth - midFirst.offsetWidth) / 2
        prepProgrammaticRef.current = false
      }
      syncPrepRailVisual()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [isComposePrep, activePrepId, normalizePrepLoop, scrollPrepToId, syncPrepRailVisual])

  useEffect(() => () => window.clearTimeout(prepScrollTimerRef.current), [])

  // 「近问」横向带：预备态与对话态共用一块
  const prepHistoryPanel = (
    <aside className="agh-prep-history" aria-label="近期问卦">
      <header className="agh-prep-history__head">
        <strong>近問</strong>
        <Link to="/dossier?tab=records" className="agh-prep-history__more">全部</Link>
      </header>
      <div className="agh-prep-history__track" role="list">
        {prepHistory.length === 0 ? (
          <p className="agh-prep-history__empty">暂无近問</p>
        ) : (
          prepHistory.map((item) => {
            const title = prepHistoryTitle(item)
            const active = activeHistoryId === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="listitem"
                className={active ? 'agh-prep-history__item is-active' : 'agh-prep-history__item'}
                disabled={prepHistoryBusy || streaming}
                title={title}
                onClick={() => openPrepHistory(item.id)}
              >
                <span className="agh-prep-history__meta">
                  <span className="agh-prep-history__date">{fmtPrepHistoryDate(item.updated_at)}</span>
                  <span className="agh-prep-history__kind">{prepHistoryMethod(item)}</span>
                </span>
                <span className="agh-prep-history__title">{title}</span>
              </button>
            )
          })
        )}
      </div>
    </aside>
  )

  return (
    <main
      className={[
        engaged
          ? 'agh-root agh-root--engaged'
          : (isAwaitingReply
            ? 'agh-root agh-root--awaiting'
            : (isWelcomeHome ? 'agh-root agh-root--welcome' : (isComposePrep ? 'agh-root agh-root--prep' : 'agh-root'))),
        engaged && pendingAsk ? 'agh-root--pending-ask' : '',
      ].filter(Boolean).join(' ')}
      data-prep-enter={isComposePrep && prepEnterToken ? String(prepEnterToken) : undefined}
    >
      {isWelcomeHome ? (
        <div className="agh-home" aria-label="问卦首页">
          <section className="agh-home-section" aria-label="常用问卦">
            <div className="agh-home-common">
              {COMMON_ENTRIES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="agh-home-card"
                  style={entry.cover ? { '--agh-card-cover': `url('${entry.cover}')` } : undefined}
                  onClick={() => startWelcomeCapability(entry)}
                >
                  <div className="agh-home-card__body">
                    <strong aria-label={entry.label}>
                      {Array.from(entry.label).map((ch, index) => (
                        <span key={`${entry.id}-${index}`}>{ch}</span>
                      ))}
                    </strong>
                  </div>
                  <span className="agh-home-rule" aria-hidden="true" />
                  <small>{entry.note}</small>
                </button>
              ))}
            </div>
          </section>

          <section ref={homeHeroRef} className="agh-home-hero">
            {activityLoop.length > 0 && (
              <aside className="agh-home-ticker" aria-label="道观近日动态">
                <div className="agh-home-ticker__viewport">
                  <div className="agh-home-ticker__track">
                    {activityLoop.map((item, index) => (
                      <span
                        key={`${item.action}-${item.ago}-${index}`}
                        className="agh-home-ticker__item"
                      >
                        <em>{item.ago}</em>
                        <i aria-hidden="true" />
                        {item.action}
                      </span>
                    ))}
                  </div>
                </div>
              </aside>
            )}
            <div className="agh-home-hero__copy">
              <h1 className="agh-home-hero__line" aria-label={HERO_HEADLINE.join('')}>
                {HERO_HEADLINE.map((ch, index) => (
                  ch === '\n'
                    ? <br key={`hero-br-${index}`} />
                    : (
                      <span
                        key={`hero-ch-${index}`}
                        aria-hidden="true"
                        style={{ animationDelay: `${index * 90}ms` }}
                      >
                        {ch}
                      </span>
                    )
                ))}
              </h1>
              <div className="agh-home-hero__acts">
                <button type="button" className="agh-home-hero__cta" onClick={startFreeChat}>
                  開始問卦
                </button>
                <Link to="/dossier?tab=records" className="agh-home-hero__cta agh-home-hero__cta--ghost">
                  近期問卦
                </Link>
              </div>
            </div>
            <div className="agh-home-hero__mark" aria-hidden="true">
              <img
                ref={homeHeroPortraitRef}
                className="agh-home-hero__portrait"
                src={DAOZHANG_PORTRAIT('smile')}
                alt=""
                draggable="false"
              />
            </div>
          </section>

          <section className="agh-home-section agh-home-section--tail" aria-label="選擇問卦方式">
            <div className="agh-home-ritual">
              {(() => {
                const feature = RITUAL_ENTRIES[0]
                const showGua = Boolean(dailyGuaCard)
                return (
                  <button
                    type="button"
                    className={showGua
                      ? 'agh-home-ritual__feature agh-home-ritual__feature--gua'
                      : 'agh-home-ritual__feature'}
                    style={!showGua && feature.cover
                      ? { '--agh-card-cover': `url('${feature.cover}')` }
                      : undefined}
                    onClick={() => {
                      if (showGua) startDailyGuaChat()
                      else openDailyGuaFromHome()
                    }}
                  >
                    {showGua ? (
                      <>
                        <span className="agh-gua-eyebrow">今日一籤</span>
                        <span
                          className="agh-gua-lines"
                          role="img"
                          aria-label={`${dailyGuaCard.name}卦的卦畫`}
                        >
                          {dailyGuaCard.lines.map((yang, index) => (
                            <b
                              key={index}
                              className={yang ? undefined : 'is-yin'}
                              style={{ '--yao': index }}
                            />
                          ))}
                        </span>
                        <strong>{dailyGuaCard.name}卦</strong>
                        <span className="agh-home-rule" aria-hidden="true" />
                        {dailyGuaCard.clause ? <small>{dailyGuaCard.clause}</small> : null}
                        <em className="agh-gua-caption">僅作今日提示，不會保存到問卦記錄</em>
                      </>
                    ) : (
                      <>
                        <strong>{feature.label}</strong>
                        <span className="agh-home-rule" aria-hidden="true" />
                        <small>{feature.note}</small>
                      </>
                    )}
                  </button>
                )
              })()}
              <div className="agh-home-ritual__stack">
                {RITUAL_ENTRIES.slice(1).map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className="agh-home-ritual__side"
                    style={entry.cover ? { '--agh-card-cover': `url('${entry.cover}')` } : undefined}
                    onClick={() => startWelcomeCapability(entry)}
                  >
                    <strong>{entry.label}</strong>
                    <span className="agh-home-rule" aria-hidden="true" />
                    <small>{entry.note}</small>
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>
      ) : (
        <>
          <div className="agh-bg" aria-hidden="true" />
          <div className="agh-grain" aria-hidden="true" />

          <section className="agh-stage" aria-label="與道長對話">
            <div className={isAwaitingReply ? 'agh-portrait-wrap is-awaiting' : 'agh-portrait-wrap'} aria-hidden="true">
              <div className="agh-portrait-glow" />
              <img
                className="agh-portrait"
                src={DAOZHANG_PORTRAIT(isAwaitingReply ? 'muse' : emotion)}
                alt=""
                draggable="false"
              />
            </div>

            {isAwaitingReply && (
              // aria-live 只挂在会变的那块：整块 role=status 隐含 aria-atomic，
              // 每来一条痕迹都会把「道长闭目参详中…」连同整面板重播一遍
              <div className="agh-awaiting-panel">
                <p className="agh-awaiting-note">道长闭目参详中…</p>
                <div className="agh-awaiting-stream" role="status" aria-live="polite">
                  <small>参详手记</small>
                  {traceSteps.length ? (
                    <ul className="agh-awaiting-steps">
                      {visibleTraceSteps.map((step) => (
                        <li key={step.tool} data-phase={step.phase}>{step.label}</li>
                      ))}
                    </ul>
                  ) : (
                    // 还没动工具（读口径、挑术那几秒）只能给个节律，免得看着像卡死
                    <p>{AWAITING_STATUS_LINES[awaitingStatusIndex]}</p>
                  )}
                </div>
              </div>
            )}

            {isComposePrep && (
              <div className="agh-prep-top">
                {activePrepEntry && activePrepIntro && (
                  <article
                    key={activePrepEntry.id}
                    className="agh-prep-intro"
                    aria-label={`${activePrepEntry.label}简介`}
                  >
                    <div className="agh-prep-intro__copy">
                      <header className="agh-prep-intro__head">
                        <strong>{activePrepEntry.label}</strong>
                        <small>{activePrepEntry.note}</small>
                      </header>
                      <ul className="agh-prep-intro__list">
                        <li><p>{activePrepIntro.origin}</p></li>
                        <li><p>{activePrepIntro.principle}</p></li>
                        <li><p>{activePrepIntro.mindset}</p></li>
                      </ul>
                    </div>
                    <div className="agh-prep-intro__media" aria-hidden="true">
                      <img
                        src={activePrepEntry.cover || HOME_CARD_COVER(activePrepEntry.id)}
                        alt=""
                        draggable="false"
                      />
                    </div>
                  </article>
                )}
              </div>
            )}

            {engaged && (
              <div className="agh-thread-top">
                {prepHistoryPanel}
              </div>
            )}

            {/* 断语区挂 aria-live：读屏用户从前只听得到等待层那句「参详中」，
                听不到道长的答案——断语是逐字填进已有节点的，没有 live region
                就不会被播报。polite 而不是 assertive：读完当前内容再播，别打断。 */}
            {engaged && (
              <div
                className="agh-thread"
                ref={scrollRef}
                onScroll={handleThreadScroll}
                aria-live="polite"
                aria-atomic="false"
              >
                <div className="agh-thread__inner">
                  <div className="agh-thread__heading">
                    <div className="agh-thread__heading-main">
                      <small>內容僅供參考；醫療、法律、財務等問題，請諮詢相應專業人士。</small>
                      {import.meta.env.VITE_SITE_MODE === '1' && (
                        <small>你發送的內容會交給第三方模型服務生成回答；問卦記錄只存在這個瀏覽器裡。</small>
                      )}
                    </div>
                  </div>
                  {messages.map((message, index) => (
                    <Message
                      key={message.id}
                      message={message}
                      isLatest={index === messages.length - 1}
                      choices={choices}
                      pendingAsk={pendingAsk}
                      disabled={streaming}
                      onChoice={submitChoice}
                      onAsk={submitAsk}
                      onVisionUse={useVisionResult}
                      onOpenChart={setOpenChart}
                      onWidget={ignoreWidgetPreviewSubmit}
                      traceLabel={latestTraceLabel}
                      durableArchive={durableArchive}
                    />
                  ))}
                </div>
              </div>
            )}
            {reconnecting && (
              <p className="agh-reconnecting" role="status" aria-live="polite">
                网络断了，正在接回道长的话…
              </p>
            )}
            {engaged && !stickToBottom && (
              <button
                type="button"
                className="agh-backtolatest"
                onClick={() => {
                  setStickToBottom(true)
                  const el = scrollRef.current
                  // 瞬时跳到底，不用 smooth：平滑滚动的中间态会触发 onScroll，
                  // 把刚设好的粘底又判回 false，按钮当场闪回来。
                  if (el) el.scrollTop = el.scrollHeight
                }}
              >
                回到最新
              </button>
            )}
          </section>

          {showComposerDock && showComposerInput && (
            <div className={engaged ? 'agh-composer-wrap agh-composer-wrap--engaged' : 'agh-composer-wrap'}>
              {isComposePrep && prepHistoryPanel}

              {isComposePrep && (
                <header className="agh-prep-bar" aria-label="问卦入口">
                  <div className="agh-prep-rail">
                    <div
                      ref={prepRailRef}
                      className="agh-prep-rail__track"
                      role="listbox"
                      aria-label="左右滑动切换问卦入口"
                      aria-orientation="horizontal"
                      onScroll={handlePrepRailScroll}
                    >
                      {PREP_LOOP_ENTRIES.map((entry) => {
                        const Icon = entry.Icon
                        const active = activePrepId === entry.id
                        return (
                          <button
                            key={entry.key}
                            type="button"
                            role="option"
                            data-prep-id={entry.id}
                            data-prep-copy={entry.copy}
                            className="agh-prep-rail__item"
                            aria-label={entry.label}
                            aria-selected={active}
                            title={entry.label}
                            onClick={() => handlePrepItemClick(entry)}
                          >
                            <span className="agh-prep-rail__icon" aria-hidden="true">
                              <Icon size={20} strokeWidth={1.75} />
                            </span>
                            <span className="agh-prep-rail__label">{entry.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </header>
              )}

              {networkNote && <p className="agh-network-note" role="status">{networkNote}</p>}

              {isComposePrep && activePrepEntry?.kind === 'vision' ? (
                <div className="agh-prep-dock agh-prep-dock--vision">
                  <div
                    className={prepVisionPreview ? 'agh-prep-dock__media has-preview' : 'agh-prep-dock__media is-empty'}
                    style={{ '--agh-vision-plate': `url('${ENTRY_PLATE(activePrepEntry.id)}')` }}
                  >
                    {prepVisionPreview ? (
                      <>
                        <img src={prepVisionPreview} alt="" />
                        <button
                          type="button"
                          className="agh-prep-dock__clear"
                          aria-label="清除图片"
                          onClick={(event) => {
                            event.stopPropagation()
                            assignPrepVisionFile(null)
                          }}
                        >
                          <X size={14} strokeWidth={2.4} aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <div className="agh-prep-dock__media-split">
                        <span className="agh-prep-dock__scan" aria-hidden="true" />
                        <button
                          type="button"
                          className="agh-prep-dock__media-half agh-prep-dock__media-half--cam"
                          aria-label="拍照"
                          onClick={() => prepCameraRef.current?.click()}
                        >
                          <Camera size={18} aria-hidden="true" />
                          <small>拍照</small>
                        </button>
                        <button
                          type="button"
                          className="agh-prep-dock__media-half agh-prep-dock__media-half--gal"
                          aria-label="从相册上传"
                          onClick={() => prepGalleryRef.current?.click()}
                        >
                          <ImagePlus size={18} aria-hidden="true" />
                          <small>相册</small>
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="agh-prep-dock__body">
                    <div className="agh-prep-dock__meta">
                      <strong>{activeVisionCapability?.title || '图像观察'}</strong>
                    </div>
                    <div className="agh-prep-dock__field">
                      <textarea
                        rows={2}
                        value={prepVisionNote}
                        disabled={prepVisionBusy || streaming}
                        placeholder={activeVisionCapability?.placeholder || '把想问的事写在这里…'}
                        aria-label="补充说明"
                        onChange={(event) => setPrepVisionNote(event.target.value)}
                      />
                    </div>
                    {activeVisionCapability && (
                      <VisionConsentControl
                        className="agh-prep-dock__consent"
                        checked={prepVisionConsented}
                        onChange={setPrepVisionConsented}
                        purposeTitle={activeVisionCapability.title}
                        retentionDays={Number(prepVisionCaps?.data_handling?.image_retention_days) || 0}
                        imageStored={prepVisionCaps?.data_handling?.raw_image_stored === true}
                        disabled={prepVisionBusy || streaming}
                      />
                    )}
                    {prepVisionError && <p className="agh-prep-dock__error" role="alert">{prepVisionError}</p>}
                  </div>
                  <button
                    type="button"
                    className="agh-send agh-send--hero"
                    disabled={
                      prepVisionBusy
                      || streaming
                      || !prepVisionFile
                      || !prepVisionConsented
                      || prepVisionCaps?.enabled !== true
                      || !activeVisionCapability
                    }
                    aria-label={prepVisionBusy ? '道長正在觀察' : '發送'}
                    onClick={submitPrepVision}
                  >
                    {prepVisionBusy
                      ? <StopIcon size={28} />
                      : <TaijiIcon size={28} className="agh-send__taiji" />}
                  </button>
                  <input
                    ref={prepCameraRef}
                    type="file"
                    accept={visionAccept(prepVisionCaps)}
                    capture={activeVisionCapability?.capture}
                    hidden
                    onChange={(event) => {
                      assignPrepVisionFile(event.target.files?.[0] || null)
                      event.target.value = ''
                    }}
                  />
                  <input
                    ref={prepGalleryRef}
                    type="file"
                    accept={visionAccept(prepVisionCaps)}
                    hidden
                    onChange={(event) => {
                      assignPrepVisionFile(event.target.files?.[0] || null)
                      event.target.value = ''
                    }}
                  />
                </div>
              ) : isComposePrep && activePrepEntry?.kind === 'ritual' && ActivePrepIcon ? (
                <div className="agh-prep-dock agh-prep-dock--ritual">
                  <div
                    className="agh-prep-dock__glyph has-plate"
                    style={{ '--agh-vision-plate': `url('${ENTRY_PLATE(activePrepEntry.id)}')` }}
                    aria-hidden="true"
                  />
                  <div className="agh-prep-dock__body">
                    <div className="agh-prep-dock__meta">
                      <strong>{activePrepEntry.label}</strong>
                      <small>{activePrepEntry.note}</small>
                    </div>
                    <p className="agh-prep-dock__prompt">{activePrepEntry.prompt}</p>
                  </div>
                  <button
                    type="button"
                    className="agh-send agh-send--hero"
                    disabled={streaming || !activePrepEntry.prompt}
                    aria-label={streaming ? '道长正在参详' : '发送'}
                    onClick={submitPrepRitual}
                  >
                    {streaming
                      ? <StopIcon size={28} />
                      : <TaijiIcon size={28} className="agh-send__taiji" />}
                  </button>
                </div>
              ) : (
                <>
                  <div className={plateEntry ? 'agh-composer agh-composer--plated' : 'agh-composer'}>
                    {/* 问事类入口原先没有图位：把示意图嵌进输入框左侧，与图观/术数两类的图位同宽同框 */}
                    {plateEntry && (
                      <span
                        className="agh-composer__plate"
                        style={{ '--agh-vision-plate': `url('${ENTRY_PLATE(plateEntry.id)}')` }}
                        aria-hidden="true"
                      />
                    )}
                    <div className="agh-composer__field">
                      <textarea
                        ref={textareaRef}
                        rows={2}
                        value={draft}
                        disabled={streaming || Boolean(pendingAsk)}
                        placeholder={pendingAsk ? '請先完成上方步驟，再繼續提問。' : '把心裡的事告訴道長…'}
                        aria-label="給道長發送訊息"
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault()
                            submitDraft()
                          }
                        }}
                      />
                      {/* 摇一句：浮在文本框内，不占文档流高度 */}
                      {plateEntry?.prompts?.length > 0 && (
                        <div className="agh-composer__field-bar">
                          <button
                            type="button"
                            className="agh-composer__dice"
                            disabled={streaming || Boolean(pendingAsk)}
                            aria-label="换一句问法"
                            title="换一句问法"
                            onClick={() => rollPrompt(plateEntry.prompts)}
                          >
                            <Dices size={15} aria-hidden="true" />
                            <span>换一句</span>
                          </button>
                        </div>
                      )}
                    </div>
                    {/* 流式期间这个按钮是**停止键**，所以那时不禁用——
                        从前它渲染 StopIcon 却同时 disabled，看着能停、点不动。 */}
                    <button
                      type="button"
                      className="agh-send agh-send--hero"
                      disabled={streaming ? false : (!draft.trim() || Boolean(pendingAsk))}
                      aria-label={streaming ? '停下' : '发送'}
                      onClick={streaming ? stopStreaming : submitDraft}
                    >
                      {streaming
                        ? <StopIcon size={28} />
                        : <TaijiIcon size={28} className="agh-send__taiji" />}
                    </button>
                  </div>
                  {!isComposePrep && (
                    <p className="agh-composer-note">按 Enter 发送 · Shift + Enter 换行</p>
                  )}
                </>
              )}

            </div>
          )}
        </>
      )}

      {visionPurpose && (
        <VisionComposeSheet
          purpose={visionPurpose}
          onClose={() => setVisionPurpose(null)}
          onComplete={completeVision}
        />
      )}

      {openChart && (
        <ChartSheet chart={openChart} onClose={() => setOpenChart(null)} />
      )}

      <JadeModal modal={dailyGuaModal} className="agh-daily-gua-dialog" plain>
        <DailyGuaReveal
          active={dailyGuaModal.isOpen}
          autoReveal={dailyGuaAutoReveal}
          onAskMaster={askDailyGuaMaster}
          onWait={dailyGuaModal.close}
          onRevealed={onDailyGuaRevealed}
        />
      </JadeModal>
    </main>
  )
}
