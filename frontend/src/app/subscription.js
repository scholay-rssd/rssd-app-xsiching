// 手机应用里的会员订阅（App Store 的自动续期订阅）。
//
// 分工：App Store 管钱和订阅的续期；本站（RSSD Center）管谁是会员。每笔交易苹果都给一段签过名的原文（JWS），
// 应用原样交给本站，由服务端验证后把会员记到账号上。应用自己不判断谁是会员，只看本站说的 account.membership。
//
// 本站这一头还没有做。Center 的约定里为它留了位置（rssd-center 的 rssd/SITE-SERVICES.md，
// 「Apple subscriptions」一节），路由和字段都还是占位。下面这几处是照那一节先写的，定稿后要对一遍：
//
//   GET  /api/account/membership/plans              应答里的 apple：{ productIds, appAccountToken }
//                                                   没有这一项，或 productIds 为空 = 本站不卖，应用就不显示订阅
//   POST /api/account/membership/apple/transaction  { transaction }，应答里带着记好会员的 account
//
// 所以在 Center 做好并打开之前，装了这一版的应用不会出现任何购买入口。
//
// 这个文件不碰 Capacitor：商店（原生插件）和带令牌的请求都由调用方给，见 session.js。

export const PLANS_PATH = '/api/account/membership/plans'
export const TRANSACTION_PATH = '/api/account/membership/apple/transaction'

const UNIT_ORDER = { day: 0, week: 1, month: 2, year: 3 }
const UNIT_TEXT = { day: '天', week: '周', month: '个月', year: '年' }

/** 「每月」「每 3 个月」「每年」。 */
export function periodText(period) {
  if (!period || !UNIT_TEXT[period.unit]) return ''
  if (period.count === 1) return period.unit === 'month' ? '每月' : `每${UNIT_TEXT[period.unit]}`
  return `每 ${period.count} ${UNIT_TEXT[period.unit]}`
}

/** 首期优惠的一句话；没有就是空串。 */
export function introText(intro) {
  if (!intro || !UNIT_TEXT[intro.unit]) return ''
  const length = `${intro.count} ${UNIT_TEXT[intro.unit]}`
  return intro.free ? `前 ${length}免费` : `前 ${length} ${intro.price}`
}

const fail = (code, message) => Object.assign(new Error(message), { code })

/**
 * store：原生插件，{ products({ids}), purchase({id, appAccountToken}), entitlements(), restore(), manage() }。
 * client：app/client.js 的登录客户端。
 */
export function createSubscription({ store, client }) {
  // status: idle 还没问过 / loading / ready 有东西可卖 / off 本站不卖，或这台设备上买不了
  let state = { status: 'idle', products: [] }
  let offer = null // { productIds, appAccountToken }
  let loading = null
  const listeners = new Set()
  const set = (next) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  async function ask(path, init) {
    let response
    try {
      response = await client.authFetch(path, init)
    } catch {
      throw fail('account_network', '网络不通，请稍后再试')
    }
    if (!response.ok) {
      let data = null
      try { data = await response.json() } catch { /* 站点还没有这条路由时不是 JSON */ }
      throw fail(
        typeof data?.error?.code === 'string' ? data.error.code : 'membership_unavailable',
        typeof data?.error?.message === 'string' ? data.error.message : '暂时无法完成，请稍后再试',
      )
    }
    return response.json().catch(() => ({}))
  }

  /** 问本站卖不卖，卖就向 App Store 取商品的名字和价格。登录之后才问。 */
  function load() {
    loading ||= (async () => {
      set({ status: 'loading' })
      try {
        const plans = await ask(PLANS_PATH)
        const ids = Array.isArray(plans?.apple?.productIds) ? plans.apple.productIds.filter((id) => typeof id === 'string') : []
        if (!ids.length) throw fail('membership_unavailable', '本站暂未开放订阅')
        offer = { productIds: ids, appAccountToken: typeof plans.apple.appAccountToken === 'string' ? plans.apple.appAccountToken : null }
        const { products } = await store.products({ ids })
        const known = (Array.isArray(products) ? products : []).filter((item) => ids.includes(item?.id))
        if (!known.length) throw fail('membership_unavailable', '商品暂时取不到')
        known.sort((a, b) => (UNIT_ORDER[a.period?.unit] ?? 9) - (UNIT_ORDER[b.period?.unit] ?? 9))
        set({ status: 'ready', products: known })
      } catch {
        // 卖不了不是出错：界面上就是没有订阅这一栏
        offer = null
        set({ status: 'off', products: [] })
      }
      return state
    })().finally(() => { loading = null })
    return loading
  }

  /** 把一笔交易交给本站。成功后账号上的会员就是新的。 */
  async function submit(transaction) {
    await ask(TRANSACTION_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transaction }),
    })
    await client.me().catch(() => {})
  }

  /** 把这台设备上现有的订阅都交一遍。返回交上去几笔；一笔都没交成而且有失败的，抛出那个失败。 */
  async function submitAll(transactions) {
    let done = 0
    let failure = null
    for (const item of Array.isArray(transactions) ? transactions : []) {
      if (typeof item?.transaction !== 'string') continue
      try {
        await submit(item.transaction)
        done += 1
      } catch (error) {
        failure = error
      }
    }
    if (!done && failure) throw failure
    return done
  }

  /**
   * 订阅一个商品。返回 purchased / pending（等家长批准之类）/ cancelled。
   * 钱付了而本站没记上时抛 membership_not_recorded：订阅还在，之后同步或点「恢复购买」会再交。
   */
  async function buy(id) {
    if (!client.getState().signedIn) throw fail('account_sign_in_required', '请先登录')
    if (state.status !== 'ready' || !offer?.productIds.includes(id)) throw fail('membership_unavailable', '暂时不能订阅')
    let result
    try {
      result = await store.purchase({ id, ...(offer.appAccountToken ? { appAccountToken: offer.appAccountToken } : {}) })
    } catch (error) {
      throw fail('store_purchase_failed', error?.message || '购买没有完成')
    }
    if (result?.status !== 'purchased') return result?.status === 'pending' ? 'pending' : 'cancelled'
    try {
      await submit(result.transaction)
    } catch {
      throw fail('membership_not_recorded', '已经付款，但会员还没有记到账号上。稍后会自动再试，也可以点「恢复购买」。')
    }
    return 'purchased'
  }

  /** 启动时、收到续订时调：把现有的订阅交给本站。没登录、本站不卖时什么都不做。不抛错。 */
  async function sync() {
    if (!client.getState().signedIn) return 0
    if (state.status === 'idle') await load()
    if (state.status !== 'ready') return 0
    try {
      const { transactions } = await store.entitlements()
      return await submitAll(transactions)
    } catch {
      return 0
    }
  }

  /** 恢复购买：让系统和 App Store 对一遍，再把订阅交给本站。返回找回几笔。 */
  async function restore() {
    if (!client.getState().signedIn) throw fail('account_sign_in_required', '请先登录')
    let found
    try {
      found = await store.restore()
    } catch (error) {
      throw fail('store_restore_failed', error?.message || '没有恢复成功，请稍后再试')
    }
    return submitAll(found?.transactions)
  }

  return {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    load,
    buy,
    sync,
    restore,
    manage: () => store.manage(),
    /** 退出登录后：下一个账号要重新问（账号标识是各人的）。 */
    reset: () => { offer = null; set({ status: 'idle', products: [] }) },
  }
}
