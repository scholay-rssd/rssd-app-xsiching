import test from 'node:test'
import assert from 'node:assert/strict'

import { createSubscription, introText, periodText, PLANS_PATH, TRANSACTION_PATH } from '../src/app/subscription.js'

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const MONTH = { id: 'app.member.month', name: '包月', price: '¥18.00', period: { unit: 'month', count: 1 } }
const YEAR = { id: 'app.member.year', name: '包年', price: '¥168.00', period: { unit: 'year', count: 1 }, intro: { price: '¥0.00', free: true, unit: 'week', count: 1 } }
const OFFER = { apple: { productIds: [YEAR.id, MONTH.id], appAccountToken: '6f1c2a34-0000-4000-8000-000000000001' } }

function setup({ plans = json(OFFER), transaction = () => json({ account: { membership: { plan: 'member' } } }), signedIn = true, store = {} } = {}) {
  const calls = []
  const client = {
    getState: () => ({ signedIn }),
    me: async () => { calls.push({ path: 'me' }) },
    authFetch: async (path, init = {}) => {
      calls.push({ path, body: init.body ? JSON.parse(init.body) : null })
      if (path === PLANS_PATH) return typeof plans === 'function' ? plans() : plans.clone()
      if (path === TRANSACTION_PATH) return transaction(JSON.parse(init.body))
      return assert.fail(path)
    },
  }
  const asked = []
  const shop = {
    products: async ({ ids }) => { asked.push(['products', ids]); return { products: [YEAR, MONTH, { id: 'someone.else' }] } },
    purchase: async (input) => { asked.push(['purchase', input]); return { status: 'purchased', transaction: 'jws-new', productId: input.id } },
    entitlements: async () => ({ transactions: [{ transaction: 'jws-held', productId: MONTH.id }] }),
    restore: async () => ({ transactions: [{ transaction: 'jws-restored', productId: YEAR.id }] }),
    manage: async () => {},
    ...store,
  }
  return { subscription: createSubscription({ store: shop, client }), calls, asked }
}

test('价格旁边的话：周期和首期优惠', () => {
  assert.equal(periodText(MONTH.period), '每月')
  assert.equal(periodText(YEAR.period), '每年')
  assert.equal(periodText({ unit: 'month', count: 3 }), '每 3 个月')
  assert.equal(introText(YEAR.intro), '前 1 周免费')
  assert.equal(introText({ price: '¥6.00', free: false, unit: 'month', count: 1 }), '前 1 个月 ¥6.00')
  assert.equal(introText(null), '')
})

test('本站说卖，才向 App Store 取商品；只留本站列出的，短的周期在前', async () => {
  const { subscription, asked } = setup()
  const state = await subscription.load()
  assert.equal(state.status, 'ready')
  assert.deepEqual(state.products.map((item) => item.id), [MONTH.id, YEAR.id])
  assert.deepEqual(asked[0], ['products', [YEAR.id, MONTH.id]])
})

test('本站没有这条路由、没列商品，或 App Store 取不到：就是不卖，不向商店发起任何购买', async () => {
  for (const plans of [new Response('Not Found', { status: 404 }), json({ purchase: true, plans: [] }), json({ apple: { productIds: [] } })]) {
    const { subscription, asked } = setup({ plans })
    assert.equal((await subscription.load()).status, 'off')
    assert.equal(asked.length, 0)
    await assert.rejects(subscription.buy(MONTH.id), { code: 'membership_unavailable' })
  }
  const empty = setup({ store: { products: async () => ({ products: [] }) } })
  assert.equal((await empty.subscription.load()).status, 'off')
})

test('订阅：带上本站给账号的标识，买成后把交易原文交给本站，再问一次账号', async () => {
  const { subscription, calls, asked } = setup()
  await subscription.load()
  assert.equal(await subscription.buy(YEAR.id), 'purchased')
  assert.deepEqual(asked.at(-1), ['purchase', { id: YEAR.id, appAccountToken: OFFER.apple.appAccountToken }])
  assert.deepEqual(calls.slice(-2), [{ path: TRANSACTION_PATH, body: { transaction: 'jws-new' } }, { path: 'me' }])
})

test('取消和等待批准不交任何东西；不是本站列出的商品不买；没登录不买', async () => {
  for (const status of ['cancelled', 'pending']) {
    const { subscription, calls } = setup({ store: { purchase: async () => ({ status }) } })
    await subscription.load()
    assert.equal(await subscription.buy(MONTH.id), status)
    assert.equal(calls.some((call) => call.path === TRANSACTION_PATH), false)
  }
  const other = setup()
  await other.subscription.load()
  await assert.rejects(other.subscription.buy('someone.else'), { code: 'membership_unavailable' })
  await assert.rejects(setup({ signedIn: false }).subscription.buy(MONTH.id), { code: 'account_sign_in_required' })
})

test('钱付了而本站没记上：说清楚，之后同步时再交一次', async () => {
  let refuse = true
  const { subscription, calls } = setup({ transaction: () => (refuse ? json({ error: { code: 'service_unavailable', message: 'x' } }, 503) : json({})) })
  await subscription.load()
  await assert.rejects(subscription.buy(MONTH.id), { code: 'membership_not_recorded' })
  refuse = false
  assert.equal(await subscription.sync(), 1)
  assert.deepEqual(calls.filter((call) => call.path === TRANSACTION_PATH).at(-1).body, { transaction: 'jws-held' })
})

test('同步：没登录、本站不卖时什么都不做；恢复购买把找回的订阅交给本站', async () => {
  const out = setup({ signedIn: false })
  assert.equal(await out.subscription.sync(), 0)
  assert.equal(out.calls.length, 0)
  const off = setup({ plans: json({}) })
  assert.equal(await off.subscription.sync(), 0)

  const { subscription, calls } = setup()
  await subscription.load()
  assert.equal(await subscription.restore(), 1)
  assert.deepEqual(calls.filter((call) => call.path === TRANSACTION_PATH).at(-1).body, { transaction: 'jws-restored' })
  const none = setup({ store: { restore: async () => ({ transactions: [] }) } })
  await none.subscription.load()
  assert.equal(await none.subscription.restore(), 0)
})
