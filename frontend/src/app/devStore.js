// 在电脑的浏览器里调试订阅页用的假商店：两个商品，点订阅立刻成功。只有开发服务器会带上它。
const PRODUCTS = [
  { id: 'dev.member.month', name: '会员（包月）', description: '', price: '¥18.00', period: { unit: 'month', count: 1 } },
  { id: 'dev.member.year', name: '会员（包年）', description: '', price: '¥168.00', period: { unit: 'year', count: 1 }, intro: { price: '¥0.00', free: true, unit: 'week', count: 1 } },
]
let held = []

export const devStore = {
  products: async ({ ids }) => ({ products: PRODUCTS.filter((item) => ids.includes(item.id)) }),
  purchase: async ({ id }) => {
    held = [{ transaction: `dev-transaction.${id}`, productId: id }]
    return { status: 'purchased', ...held[0] }
  },
  entitlements: async () => ({ transactions: held }),
  restore: async () => ({ transactions: held }),
  manage: async () => { window.alert('这里会打开系统的订阅管理页') },
}
