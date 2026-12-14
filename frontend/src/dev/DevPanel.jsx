import { useEffect, useState } from 'react'
import {
  DEV_RESPONSES,
  DEV_SCENARIOS,
  DEV_SHORTCUT,
  DEV_STREAMS,
  clearDevConversationPointer,
  clearDevRequestLog,
  isDevPanelShortcut,
  readDevConfig,
  readDevRequestLog,
  resetDevMockData,
  subscribeDevConfig,
  subscribeDevRequestLog,
  writeDevConfig,
} from './devStore.js'
import {
  clearDailyGuaPresented,
  clearDailyGuaSeen,
  hasPresentedDailyGua,
} from '../stage/lib/dailyGuaPrompt.js'
import './dev-panel.css'

const MAX_LATENCY = 2000

function clampLatency(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 0
  return Math.min(MAX_LATENCY, Math.max(0, Math.round(parsed)))
}

function requestTarget(entry) {
  const raw = entry.path || entry.url || entry.request || entry.endpoint || ''
  if (!raw) return '未知请求'
  try {
    const url = new URL(String(raw), window.location.origin)
    return `${url.pathname}${url.search}`
  } catch {
    return String(raw)
  }
}

function requestTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--:--:--'
  return date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function RequestLog({ entry }) {
  const method = String(entry.method || entry.type || 'GET').toUpperCase()
  const target = requestTarget(entry)
  const duration = entry.durationMs ?? entry.duration ?? entry.ms
  const failed = Boolean(entry.error) || entry.status === 'ERR' || Number(entry.status) >= 400
  const status = entry.status ?? (entry.error ? 'ERR' : 'MOCK')

  return (
    <li className={failed ? 'dev-panel__request is-error' : 'dev-panel__request'}>
      <div className="dev-panel__request-line">
        <b>{method}</b>
        <code title={target}>{target}</code>
        <span>{status}</span>
      </div>
      <small>
        {requestTime(entry.at)}
        {duration !== undefined && duration !== null ? ` · ${duration}ms` : ''}
      </small>
    </li>
  )
}

export default function DevPanel() {
  const [config, setConfig] = useState(readDevConfig)
  const [requests, setRequests] = useState(() => [...readDevRequestLog()])

  useEffect(() => subscribeDevConfig(setConfig), [])
  useEffect(() => subscribeDevRequestLog(() => {
    setRequests([...readDevRequestLog()])
  }), [])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (!isDevPanelShortcut(event)) return
      event.preventDefault()
      writeDevConfig({ visible: !readDevConfig().visible })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const update = (patch) => setConfig(writeDevConfig(patch))
  const toggleMock = (enabled) => {
    writeDevConfig({ enabled })
    window.location.reload()
  }
  const clearRequests = () => {
    clearDevRequestLog()
    setRequests([])
  }
  const resetData = () => {
    resetDevMockData(config.scenario)
    window.location.reload()
  }
  const replayDailyGuaFirstVisit = () => {
    clearDailyGuaPresented()
    clearDailyGuaSeen()
    clearDevConversationPointer()
    if (window.location.pathname !== '/') {
      window.location.assign('/')
      return
    }
    window.location.reload()
  }
  const selectScenario = (scenario) => {
    clearDevConversationPointer()
    // 切身份时直接丢掉该场景旧缓存，保证「丰富数据」真的是 fixtures，而不是上次清空后的空壳。
    resetDevMockData(scenario)
    update({ scenario })
    // Mock 运行时在首屏装载时绑死了某一场景的 DB；切身份必须整页重载才会换库、换用户。
    window.location.reload()
  }
  const dailyGuaPresented = hasPresentedDailyGua()

  // 隐藏时组件仍然挂载，才能继续接住快捷键把自己唤回来。
  if (!config.visible) return null

  if (!config.expanded) {
    return (
      <div className="dev-panel dev-panel--collapsed" data-hanzi-keep>
        <button
          type="button"
          className="dev-panel__launcher"
          aria-label="展开开发面板"
          aria-keyshortcuts="Meta+Shift+M Control+Shift+M"
          title={`开发面板 · ${DEV_SHORTCUT} 显示或隐藏`}
          onClick={() => update({ expanded: true })}
        >
          <span className={config.enabled ? 'dev-panel__live-dot is-on' : 'dev-panel__live-dot'} />
          <strong>DEV</strong>
          <small>MOCK</small>
        </button>
      </div>
    )
  }

  return (
    <aside
      id="dev-panel-content"
      className="dev-panel dev-panel--expanded"
      aria-label="开发与 Mock 面板"
      data-hanzi-keep
    >
      <header className="dev-panel__header">
        <div className="dev-panel__heading">
          <span className={config.enabled ? 'dev-panel__live-dot is-on' : 'dev-panel__live-dot'} />
          <div>
            <strong>DEV PANEL</strong>
            <small>{config.enabled ? '全量 Mock 运行中' : 'Mock 已旁路'}</small>
          </div>
        </div>
        <div className="dev-panel__header-actions">
          <button
            type="button"
            aria-label="收起开发面板"
            title="收起"
            onClick={() => update({ expanded: false })}
          >
            −
          </button>
          <button
            type="button"
            aria-label="隐藏开发面板"
            title={`${DEV_SHORTCUT} 重新显示`}
            onClick={() => update({ visible: false })}
          >
            ×
          </button>
        </div>
      </header>

      <div className="dev-panel__body">
        <section className="dev-panel__section" aria-labelledby="dev-mock-heading">
          <div className="dev-panel__section-head">
            <h2 id="dev-mock-heading">Mock 控制</h2>
            <label className="dev-panel__switch">
              <input
                type="checkbox"
                aria-label="启用全量 Mock"
                checked={Boolean(config.enabled)}
                onChange={(event) => toggleMock(event.target.checked)}
              />
              <span aria-hidden="true" />
              <b>{config.enabled ? '开启' : '关闭'}</b>
            </label>
          </div>

          <label className="dev-panel__field">
            <span>数据身份</span>
            <select
              value={config.scenario}
              onChange={(event) => selectScenario(event.target.value)}
            >
              {DEV_SCENARIOS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>

          <div className="dev-panel__field-grid">
            <label className="dev-panel__field">
              <span>接口响应</span>
              <select
                value={config.responseMode}
                onChange={(event) => update({ responseMode: event.target.value })}
              >
                {DEV_RESPONSES.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>

            <label className="dev-panel__field">
              <span>流式结果</span>
              <select
                value={config.streamMode}
                onChange={(event) => update({ streamMode: event.target.value })}
              >
                {DEV_STREAMS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="dev-panel__field dev-panel__latency">
            <span>
              模拟延迟
              <output>{clampLatency(config.latency)}ms</output>
            </span>
            <input
              type="range"
              min="0"
              max="2000"
              step="10"
              value={Math.min(2000, clampLatency(config.latency))}
              aria-label="模拟延迟（毫秒）"
              onChange={(event) => update({ latency: clampLatency(event.target.value) })}
            />
          </label>

          <div className="dev-panel__daily-gua">
            <div className="dev-panel__daily-gua-copy">
              <span>今日首次求卦</span>
              <b className={dailyGuaPresented ? 'is-done' : 'is-ready'}>
                {dailyGuaPresented ? '今日已提示' : '今日未提示'}
              </b>
            </div>
            <button
              type="button"
              className="dev-panel__daily-gua-action"
              title="清除本地已展示标记，回到欢迎页并刷新以重演弹窗"
              onClick={replayDailyGuaFirstVisit}
            >
              重演弹窗
            </button>
          </div>

          <p className="dev-panel__hint">开关会自动刷新；身份与存量数据切换后，点“刷新页面应用”完整载入。重演今日首次求卦会清对话指针并回到欢迎页。</p>
          <div className="dev-panel__data-actions">
            <button
              type="button"
              className="dev-panel__reload"
              onClick={() => window.location.reload()}
            >
              刷新页面应用
            </button>
            <button type="button" className="dev-panel__reset" onClick={resetData}>
              重置此场景
            </button>
          </div>
        </section>

        <section className="dev-panel__section dev-panel__logs" aria-labelledby="dev-log-heading">
          <div className="dev-panel__section-head">
            <h2 id="dev-log-heading">请求记录</h2>
            <div className="dev-panel__log-actions">
              <span>{requests.length}/40</span>
              <button type="button" onClick={clearRequests} disabled={!requests.length}>清空</button>
            </div>
          </div>
          {requests.length ? (
            <ol className="dev-panel__request-list">
              {requests.map((entry) => <RequestLog key={entry.id} entry={entry} />)}
            </ol>
          ) : (
            <p className="dev-panel__empty">尚无请求。操作页面后会在这里显示命中的 Mock。</p>
          )}
        </section>
      </div>

      <footer className="dev-panel__footer">
        <span>显示 / 隐藏</span>
        <kbd>{DEV_SHORTCUT}</kbd>
      </footer>
    </aside>
  )
}
