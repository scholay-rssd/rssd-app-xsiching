// 微应用本地预览用的「假平台」。论坛没有给本地宿主，这里按 SDK 的类型定义
// （vendor/discourse-mini-app-sdk/index.d.ts）造一个够用的 globalThis.miniApp，
// 并尽量还原沙箱的限制，好在本机就看出打包后的 app.js 能不能活：
//
//   · 原生 localStorage / sessionStorage / indexedDB 一碰就抛 SecurityError（沙箱就是这样）；
//   · CSP 与真平台的运行页一致地只放行 blob: 图片、不放行字体 URL（见 index.html 的 meta）；
//     违规都记在 __miniappPreview.violations 里，应为空；
//   · 像真平台 SDK 那样把 setAttribute、appendChild 等 DOM 方法包一层再锁死，应用要是
//     还想改原型，这里就会和线上一样当场抛错；
//   · 沙箱没有 allow-modals：alert / confirm / prompt 不弹框（confirm 返回 false），记进
//     __miniappPreview.blocked；
//   · iframe 不许导航：history 的 pushState / replaceState / back / go、没被拦下的 <a href>
//     点击与表单提交、整页刷新，线上会被判「应用异常跳转」停掉应用。这里照样「停掉」——
//     盖一层红色横幅，记进 __miniappPreview.navigations；
//   · 包内文件放在 /dist-miniapp/unpacked/ 下，站内路径 /stage/…、/fonts/… 在这里都是 404——
//     页面上能看到图、字，说明走的是 sdk.assets，而不是偷偷按 URL 取的；
//   · sdk.http.stream('chat') 不连真服务器，按地址栏参数返回预设的响应。
//
// 地址栏参数：
//   ?user=guest            以访客身份打开（默认是已登录的「预览缘主」）
//   ?chat=ok               模型返回一句固定的话（默认）
//   ?chat=quota            转发接口答 429 ai_daily_limit（今天的次数用完，或本站不代付）
//   ?chat=auth             转发接口答 401 platform_auth_failed（论坛的授权没通过）
//   ?chat=nokey            转发接口答 403 ai_own_key_disabled（本站没开放自带密钥）
//   ?chat=badkey           转发接口答 401 ai_own_key_rejected（厂商拒绝了用户的密钥）
//
// 用法见 miniapp/README.md 的「本地预览」。
;(() => {
  const PKG = '/dist-miniapp/unpacked/'
  // 真平台的 SDK 走自己的通道、不经过 iframe 里的 window.fetch；应用启动后会改写
  // window.fetch（本地模式的 /api 应答），所以这里先留住原生的
  const nativeFetch = window.fetch.bind(window)
  const params = new URLSearchParams(location.search)
  const realLocal = window.localStorage
  const STORE_KEY = 'xj-miniapp-preview-store'

  const deny = (name) => () => {
    throw new DOMException(`${name} is not available in the mini-app sandbox`, 'SecurityError')
  }
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) {
    Object.defineProperty(window, name, { configurable: true, get: deny(name) })
  }

  // 真平台 SDK 的做法（linux.do 线上 sdk-*.js）：这些方法换成转调原生的包装，再设成
  // 不可写、不可重配。应用里 `Element.prototype.setAttribute = …` 会抛
  // 「Cannot assign to read only property」，和线上一模一样。
  const lock = (proto, names) => {
    for (const name of names) {
      const desc = proto && Object.getOwnPropertyDescriptor(proto, name)
      if (!desc || typeof desc.value !== 'function') continue
      const native = desc.value
      Object.defineProperty(proto, name, {
        value: function (...args) { return native.apply(this, args) },
        enumerable: desc.enumerable,
        writable: false,
        configurable: false,
      })
    }
  }
  lock(Node.prototype, ['appendChild', 'insertBefore', 'replaceChild'])
  lock(Element.prototype, [
    'setAttribute', 'setAttributeNS', 'setAttributeNode', 'setAttributeNodeNS',
    'append', 'prepend', 'replaceChildren', 'before', 'after', 'replaceWith',
    'insertAdjacentElement', 'insertAdjacentHTML', 'attachShadow',
  ])
  lock(Document.prototype, ['open', 'write', 'writeln', 'close'])

  // 平台存储：落在宿主页自己的 localStorage 里，刷新后还在，像真平台一样
  const store = new Map(JSON.parse(realLocal.getItem(STORE_KEY) || '[]'))
  const save = () => realLocal.setItem(STORE_KEY, JSON.stringify([...store]))

  const user = params.get('user') === 'guest'
    ? null
    : { id: 42, username: 'preview', name: '预览缘主', initials: 'P', trustLevel: 2, avatarUrl: '' }

  const granted = new Set(['user.read', 'storage.read', 'storage.write', 'network.request'])
  const delay = (ms) => new Promise((r) => setTimeout(r, ms))

  const encoder = new TextEncoder()
  const streamOf = (chunks, gap = 40) => new ReadableStream({
    async start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
        await delay(gap)
      }
      controller.close()
    },
  })
  const jsonError = (status, code, message) => ({
    status,
    headers: { 'content-type': 'application/json' },
    body: streamOf([JSON.stringify({ error: { code, message } })], 0),
  })

  function chatResponse(json) {
    const mode = params.get('chat') || 'ok'
    if (mode === 'quota') return jsonError(429, 'ai_daily_limit', '今天的次数已用完，请明天再来')
    if (mode === 'auth') return jsonError(401, 'platform_auth_failed', '授权校验没有通过，请刷新页面后再试')
    if (mode === 'nokey') return jsonError(403, 'ai_own_key_disabled', '本站未开放自带密钥')
    if (mode === 'badkey') return jsonError(401, 'ai_own_key_rejected', 'Incorrect API key')
    const text = '贫道在此。这是本地预览里假平台给的固定回复，不是真模型。'
    const delta = (d, finish = null) => `data: ${JSON.stringify({
      id: 'preview', object: 'chat.completion.chunk', model: json?.model || 'preview',
      choices: [{ index: 0, delta: d, finish_reason: finish }],
    })}\n\n`
    const pieces = [delta({ role: 'assistant', content: '' })]
    for (let i = 0; i < text.length; i += 6) pieces.push(delta({ content: text.slice(i, i + 6) }))
    pieces.push(delta({}, 'stop'))
    pieces.push(`data: ${JSON.stringify({ id: 'preview', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`)
    pieces.push('data: [DONE]\n\n')
    return { status: 200, headers: { 'content-type': 'text/event-stream' }, body: streamOf(pieces) }
  }

  const calls = []
  const violations = []
  document.addEventListener('securitypolicyviolation', (event) => {
    violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI })
  })
  const blocked = []
  const navigations = []
  window.__miniappPreview = { calls, store, violations, blocked, navigations }

  // ── 没有 allow-modals ──
  window.alert = (message) => { blocked.push({ kind: 'alert', message: String(message) }) }
  window.confirm = (message) => { blocked.push({ kind: 'confirm', message: String(message) }); return false }
  window.prompt = (message) => { blocked.push({ kind: 'prompt', message: String(message) }); return null }

  // ── iframe 不许导航 ──
  const NAV_KEY = 'xj-miniapp-preview-nav'
  const kill = (reason) => {
    navigations.push(reason)
    console.error('[preview] 应用异常跳转（线上会被停掉）：', reason)
    if (document.getElementById('xj-preview-killed')) return
    const banner = document.createElement('div')
    banner.id = 'xj-preview-killed'
    banner.textContent = `微应用加载失败：应用异常跳转，已停止运行（预览模拟）——${reason}`
    banner.style.cssText = 'position:fixed;inset:0 0 auto 0;z-index:2147483647;padding:14px 16px;'
      + 'background:#b3261e;color:#fff;font:600 14px/1.5 system-ui,sans-serif'
    document.body.append(banner)
  }
  for (const name of ['pushState', 'replaceState', 'back', 'forward', 'go']) {
    History.prototype[name] = function () { kill(`history.${name}()`) }
  }
  window.addEventListener('click', (event) => {
    const link = event.target instanceof Element && event.target.closest('a[href]')
    if (!link || event.defaultPrevented) return
    event.preventDefault()
    kill(`点了链接 ${link.getAttribute('href')}`)
  })
  window.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return
    event.preventDefault()
    kill('表单提交没有 preventDefault')
  })
  // location.reload / replace / assign 改不了（不可伪造），只能事后发现：离开前记一笔，刷新后再报
  window.addEventListener('pagehide', () => realLocal.setItem(NAV_KEY, String(Date.now())))
  window.addEventListener('DOMContentLoaded', () => {
    const at = Number(realLocal.getItem(NAV_KEY) || 0)
    realLocal.removeItem(NAV_KEY)
    // 预览页自己被手动刷新也会走到这里，所以只提示、不判死
    if (at && Date.now() - at < 3000) console.warn('[preview] 上一页是被刷新/跳转离开的；若不是你手动刷新，说明应用导航了 iframe')
  })

  globalThis.miniApp = {
    ready: delay(30),
    permissions: {
      list: () => [...granted],
      has: (p) => granted.has(p),
    },
    lifecycle: {
      ready: async () => {
        window.__miniappPreview.readyAt = performance.now()
        console.info('[preview host] lifecycle.ready()')
      },
    },
    user: { getCurrent: async () => user },
    localStorage: {
      exportData: async () => ({ format: 1, entries: [...store] }),
      getItem: async (k) => (store.has(k) ? store.get(k) : null),
      setItem: async (k, v) => { store.set(String(k), String(v)); save() },
      removeItem: async (k) => { store.delete(String(k)); save() },
      clear: async () => { store.clear(); save() },
    },
    assets: {
      async readBytes(path) {
        const res = await nativeFetch(PKG + path, { cache: 'no-store' })
        if (!res.ok) throw Object.assign(new Error(`asset not found: ${path}`), { code: 'NOT_FOUND' })
        return new Uint8Array(await res.arrayBuffer())
      },
      async readJson(path) {
        const res = await nativeFetch(PKG + path, { cache: 'no-store' })
        if (!res.ok) throw Object.assign(new Error(`asset not found: ${path}`), { code: 'NOT_FOUND' })
        return res.json()
      },
    },
    http: {
      async stream(endpoint, options = {}) {
        if (endpoint !== 'chat') throw Object.assign(new Error(`undeclared endpoint ${endpoint}`), { code: 'PERMISSION_DENIED' })
        // 只记形状，不记密钥本身
        const json = options.json || {}
        calls.push({
          endpoint,
          hasKey: typeof json.api_key === 'string' && json.api_key.length > 0,
          baseUrl: json.base_url || null,
          model: json.model,
          messages: json.messages?.length,
        })
        await delay(60)
        return chatResponse(json)
      },
    },
  }
})()
