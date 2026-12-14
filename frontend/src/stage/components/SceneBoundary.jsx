// 场景错误边界。
//
// 副场景是进去才拉的，网络抖一下、或者刚发了新版本旧文件已被清掉，都会拉不到。
// React 把这种失败一路抛到根上，整棵树被卸掉——整屏空白、顶栏也没了，
// 用户除了自己刷新没有第二条路。这里把失败接在场景这一层，顶栏照旧在位。
//
// 重试不能只是重渲染：lazy 实例会把失败结果记死在自己身上，再渲染只会原样抛出。
// 所以重试交给 onRetry（换一批新的 lazy 实例并重新去取），
// 等它真的取回来这里才放开场景——按下去有没有用，得让用户看见。
import { Component } from 'react'
import { reloadApp } from '../lib/embed.js'

// 推到这个次数还是坏的就换出路。另外「同一个错又抛一次」也直接换：
// 场景自己崩了的时候 onRetry 一定成功（东西早在手上），重渲染只会抛回同一个错，
// 「再推一次」就成了永远没用的循环，用户连刷新这条路都摸不到。
const MAX_RETRY = 2

// 只用来判断「是不是同一处又坏了同一下」
const markOf = (error) => `${error?.name ?? ''}|${error?.message ?? String(error)}`

// 东西没取回来，和门开了、里头的景没摆稳，是两回事，说给用户的话也该不一样。
const FETCH_HINTS = [
  'dynamically imported module',
  'Unable to preload',
  'module script',
  'MIME type',
  'Loading chunk',
  'Failed to fetch',
  'NetworkError',
]

function isFetchFail(error) {
  if (error?.name === 'ChunkLoadError') return true
  const msg = String(error?.message ?? error ?? '')
  return FETCH_HINTS.some((hint) => msg.includes(hint))
}

// 场景本体（JS）取不回来的那一次，浏览器会把结果记一整页：同一个地址不会再发第二次
// 请求，哪怕服务端已经好了也拿不到。所以这一类没有「再推一次」可言，直接给重新入殿，
// 省掉一次注定落空的点击。样式表不在此列——那一路换根新的就能救回来。
const MODULE_HINTS = [
  'dynamically imported module',
  'module script',
  'MIME type',
  'Loading chunk',
]

function isModuleFetchFail(error) {
  if (error?.name === 'ChunkLoadError') return true
  const msg = String(error?.message ?? error ?? '')
  if (msg.includes('Unable to preload CSS')) return false
  return MODULE_HINTS.some((hint) => msg.includes(hint))
}

const COPY = {
  fetch: {
    title: '頁面暫時打不開',
    text: '載入時出了點問題。你可以重試，或先前往其他頁面。',
  },
  fetchOut: {
    title: '頁面仍未載入',
    text: '重新載入頁面後通常可以恢復；你也可以先前往其他頁面。',
  },
  crash: {
    title: '頁面暫時無法顯示',
    text: '顯示時出了點問題。你可以重試，或先前往其他頁面。',
  },
  crashOut: {
    title: '頁面仍無法顯示',
    text: '重新載入頁面後通常可以恢復；你也可以先前往其他頁面。',
  },
}

// 错误被这一层接住之后，window 上的错误监听就再也看不到它，只剩一行 console：
// 以后凡是接在那儿的上报，场景崩溃会被静静吞掉。所以照原样再派一次同型号的信号。
// 只是派事件，不往上抛，树不会被卸掉。
function announce(error) {
  try {
    window.dispatchEvent(new ErrorEvent('error', {
      error,
      message: `[stage] 场景没能挂载: ${error?.message ?? error}`,
    }))
    window.dispatchEvent(new CustomEvent('stage:scene-error', { detail: { error } }))
    // 不少上报 SDK 只挂 unhandledrejection：场景是 import() 拉进来的，
    // 原本失败就走这一路，被接住之后那边会全盲，所以补派一次同型号的。
    if (typeof PromiseRejectionEvent === 'function') {
      window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.reject(error).catch(() => {}),
        reason: error,
        cancelable: true,
      }))
    }
  } catch {
    // 派不出去只是少一份记录，不能反过来影响这张卡
  }
}

export default class SceneBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { failed: false, retrying: false, exhausted: false, fetchFail: true }
    this.attempts = 0
    this.lastMark = null
  }

  static getDerivedStateFromError(error) {
    return { failed: true, fetchFail: isFetchFail(error) }
  }

  componentDidCatch(error) {
    // 用户只看上面那句人话，排查还是要看得见原始报错。
    console.error('[stage] 场景没能挂载', error)
    announce(error)
    const mark = markOf(error)
    const repeated = mark === this.lastMark
    this.lastMark = mark
    if (repeated || this.attempts >= MAX_RETRY || isModuleFetchFail(error)) {
      this.setState({ exhausted: true })
    }
  }

  componentDidUpdate(prevProps, prevState) {
    // 这一次真的救回来了（子树挂上了才走到这里）：次数重新算，
    // 免得同一次访问里的下一场意外一上来就没有「再推一次」可按。
    if (prevState.failed && !this.state.failed) {
      this.attempts = 0
      this.lastMark = null
    }
  }

  retry = () => {
    if (this.state.retrying) return
    this.attempts += 1
    this.setState({ retrying: true })
    Promise.resolve()
      .then(() => this.props.onRetry?.())
      .then(() => this.setState({ failed: false, retrying: false }))
      // 再取一次还是不行：多半这一页里这份东西已经要不回来了
      // （浏览器把失败记住了，同一页内不会再发请求），只剩重新进殿这条路。
      .catch(() => this.setState({ retrying: false, exhausted: true }))
  }

  render() {
    const { failed, retrying, exhausted, fetchFail } = this.state
    if (!failed) return this.props.children

    const kind = fetchFail
      ? (exhausted ? 'fetchOut' : 'fetch')
      : (exhausted ? 'crashOut' : 'crash')
    const { title, text } = COPY[kind]

    return (
      <div className="st-boundary" role="alert">
        <div className="st-boundary__card">
          <span className="st-boundary__seal" aria-hidden="true">闕</span>
          <strong className="st-boundary__title">{title}</strong>
          <p className="st-boundary__text">{text}</p>
          <button
            type="button"
            className="st-boundary__act"
            disabled={retrying}
            onClick={exhausted ? reloadApp : this.retry}
          >
            {retrying ? '正在重試…' : exhausted ? '重新載入頁面' : '重試'}
          </button>
        </div>
      </div>
    )
  }
}
