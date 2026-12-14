// 沙箱里的 localStorage / sessionStorage。
//
// 微应用 iframe 是不透明源：原生 localStorage、sessionStorage、IndexedDB 一碰就抛
// SecurityError。平台给的替代品是 sdk.localStorage——异步、按应用与正式/沙盒隔离、
// 背后是容器代管的 IndexedDB。而站内代码（案卷库、简繁开关、每日一卦、模型密钥…）
// 全是同步读写 localStorage 的。
//
// 做法：启动时把属于当前用户的那部分平台存储一次读进内存，装成一个同步的 Storage；
// 之后读走内存，写入先改内存、再排队异步落到平台（合并 300ms 内的连续写，页面转入
// 后台时立刻落盘）。sessionStorage 只活在本次运行里，纯内存即可。
//
// 平台存储按「浏览器 + 应用」隔离，**不按论坛账号**隔离（切换账号不会切换数据）。
// 所以键前面再加一层用户前缀：u<论坛用户 id>: 或 guest:，同一浏览器换号登录看不到
// 上一位的案卷。

const FLUSH_DELAY_MS = 300

/** 与 Web Storage 同形的内存实现。onChange(key, value|null) 在每次改动后调用。 */
export class MemoryStorage {
  #map = new Map()
  #onChange

  constructor(entries = [], onChange = null) {
    for (const [key, value] of entries) this.#map.set(String(key), String(value))
    this.#onChange = onChange
  }

  get length() {
    return this.#map.size
  }

  key(index) {
    const i = Number(index)
    if (!Number.isInteger(i) || i < 0 || i >= this.#map.size) return null
    return [...this.#map.keys()][i]
  }

  getItem(key) {
    const k = String(key)
    return this.#map.has(k) ? this.#map.get(k) : null
  }

  setItem(key, value) {
    const k = String(key)
    const v = String(value)
    if (this.#map.get(k) === v) return
    this.#map.set(k, v)
    this.#onChange?.(k, v)
  }

  removeItem(key) {
    const k = String(key)
    if (!this.#map.delete(k)) return
    this.#onChange?.(k, null)
  }

  clear() {
    const keys = [...this.#map.keys()]
    this.#map.clear()
    for (const k of keys) this.#onChange?.(k, null)
  }
}

function install(name, store) {
  Object.defineProperty(window, name, {
    configurable: true,
    enumerable: true,
    get: () => store,
  })
}

function nativeWorks(name) {
  try {
    const store = window[name]
    const probe = '__xj_probe__'
    store.setItem(probe, '1')
    store.removeItem(probe)
    return true
  } catch {
    return false
  }
}

/**
 * 同步兜底：原生存储在沙箱里不可用时，先装上空的内存存储，免得启动早期任何一次
 * 访问直接抛错。由 prelude.js 在所有业务模块求值之前调用。
 */
export function installFallbackStorages() {
  for (const name of ['localStorage', 'sessionStorage']) {
    if (!nativeWorks(name)) install(name, new MemoryStorage())
  }
}

export function userScope(user) {
  return user?.id != null ? `u${user.id}:` : 'guest:'
}

/**
 * 把平台存储里属于当前用户的条目读进内存，装成 window.localStorage，并接上异步落盘。
 * 没有 storage.read 权限就只用内存（本次运行内有效）。
 */
export async function installPlatformStorage(sdk, user) {
  const prefix = userScope(user)
  const canRead = sdk.permissions.has('storage.read')
  const canWrite = sdk.permissions.has('storage.write')

  let entries = []
  if (canRead) {
    try {
      const snapshot = await sdk.localStorage.exportData()
      entries = (snapshot?.entries || [])
        .filter(([key]) => typeof key === 'string' && key.startsWith(prefix))
        .map(([key, value]) => [key.slice(prefix.length), value])
    } catch (error) {
      console.warn('[miniapp] 读取本机存档失败，本次改用临时存储', error)
    }
  }

  const pending = new Map() // 去掉前缀的 key → 值或 null（删除）
  let timer = null
  let chain = Promise.resolve()
  let warned = false

  const flush = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!pending.size || !canWrite) {
      pending.clear()
      return chain
    }
    const batch = [...pending]
    pending.clear()
    chain = chain.then(async () => {
      for (const [key, value] of batch) {
        try {
          if (value === null) await sdk.localStorage.removeItem(prefix + key)
          else await sdk.localStorage.setItem(prefix + key, value)
        } catch (error) {
          if (!warned) {
            warned = true
            console.warn('[miniapp] 存档写入失败（之后的失败不再提示）', error)
          }
        }
      }
    })
    return chain
  }

  const store = new MemoryStorage(entries, (key, value) => {
    pending.set(key, value)
    if (!timer) timer = setTimeout(flush, FLUSH_DELAY_MS)
  })
  install('localStorage', store)
  // sessionStorage 本来就只活一次运行；原生可用就留着原生的
  if (!nativeWorks('sessionStorage')) install('sessionStorage', new MemoryStorage())

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
  window.addEventListener('pagehide', () => { flush() })
  return { flush }
}
