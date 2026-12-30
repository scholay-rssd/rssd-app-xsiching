// 手机应用的登录：把 client.js 接到真实的环境上（本站地址、系统浏览器、钥匙串）。
//
// 只有手机应用的构建会引入这个文件（见 local/boot.jsx）。
import { Capacitor } from '@capacitor/core'
import { useSyncExternalStore } from 'react'
import site from '../site/site.json'
import { createAppClient } from './client.js'

// 在 Center 的「站点服务」页给本站登记的客户端：标识和回跳地址要和那里一字不差
export const CLIENT_ID = 'xsiching-app'
const NATIVE_REDIRECT = 'xsiching://sign-in'
// 开发时用 VITE_APP_SITE_ORIGIN 指向 rssd 的本地假服务；正式的包不设它，用本站的地址
export const SITE_ORIGIN = String(import.meta.env.VITE_APP_SITE_ORIGIN || site.origin).replace(/\/+$/, '')

const native = Capacitor.isNativePlatform()
// 在电脑的浏览器里调试时没有自己的协议可跳，回跳到本机地址（Center 允许登记 127.0.0.1 和 localhost）
const redirectUri = native ? NATIVE_REDIRECT : `${window.location.origin}/sign-in`

// 令牌放系统钥匙串；浏览器里调试时放 localStorage
// 插件对象不能直接当作 Promise 的结果交出去：Capacitor 的插件是个代理，任何属性都当成原生方法，
// await 它时引擎会去取 .then，得到一句「then() is not implemented」。所以包在一个普通对象里。
const keychain = () => import('@aparajita/capacitor-secure-storage').then((module) => ({ storage: module.SecureStorage }))
const store = native
  ? {
      get: async (name) => (await keychain()).storage.getItem(name),
      set: async (name, value) => { await (await keychain()).storage.setItem(name, value) },
      remove: async (name) => { await (await keychain()).storage.removeItem(name) },
    }
  : {
      get: async (name) => localStorage.getItem(name),
      set: async (name, value) => { localStorage.setItem(name, value) },
      remove: async (name) => { localStorage.removeItem(name) },
    }

async function open(url) {
  if (!native) {
    window.location.assign(url)
    return
  }
  const { Browser } = await import('@capacitor/browser')
  await Browser.open({ url })
}

let baseFetch = (...args) => globalThis.fetch(...args)

export const appClient = createAppClient({
  origin: SITE_ORIGIN,
  clientId: CLIENT_ID,
  redirectUri,
  // 本地模式会接管 window.fetch，这里要用接管之前的那一个（见 useNativeFetch）
  fetch: (...args) => baseFetch(...args),
  store,
  open,
  deviceName: native ? Capacitor.getPlatform() : undefined,
})

/** local/localApi.js 接管 window.fetch 之后，把原来的那个交过来。 */
export function useNativeFetch(fetchImpl) {
  baseFetch = fetchImpl
}

// 登录回跳的结果：成功没有话要说，失败留一句给设置面板显示
let lastError = ''
export const takeSignInError = () => {
  const message = lastError
  lastError = ''
  return message
}

async function finish(url) {
  try {
    if (await appClient.complete(url)) window.dispatchEvent(new CustomEvent('xj:app-sign-in'))
  } catch (error) {
    lastError = error?.message || '登录没有完成，请再试一次'
    window.dispatchEvent(new CustomEvent('xj:app-sign-in'))
  }
}

/** 启动时调一次：读出本机的登录，并接住登录页的回跳。 */
export async function startAppSession() {
  await appClient.load()
  if (native) {
    const { App } = await import('@capacitor/app')
    App.addListener('appUrlOpen', async ({ url }) => {
      if (!url?.startsWith(NATIVE_REDIRECT)) return
      import('@capacitor/browser').then(({ Browser }) => Browser.close()).catch(() => {})
      await finish(url)
    })
    return
  }
  if (window.location.pathname === '/sign-in') {
    const url = window.location.href
    window.history.replaceState(null, '', '/')
    await finish(url)
  }
}

export function useAppAccount() {
  return useSyncExternalStore(appClient.subscribe, appClient.getState)
}
