// 福缘求签：服务端 CSPRNG 透明随机抽签（不与生辰/卦象挂钩，合规）。签为平台原创。
import { randomInt } from 'node:crypto'
import { derived, loadAsset } from './data.mjs'


// derived()：与其余七处同口径。**这一处其实从来没坏过**——loadAsset 返回的是
// 缓存里那个对象本身（不是复制），mergeInPlace 就地改写照样够得着。
// 改成 derived() 只为让「模块级缓存一律走它」成为一条无例外的规矩，
// 免得下一个人要逐个判断「这处到底算不算复制」。
const qian = derived(() => loadAsset('qiufu-qian.json'))

export const ENGINE_VERSION = 'qiufu@0.1.0'

export function drawQian() {
  const table = qian()
  if (!table.length) throw Object.assign(new Error('签谱未就位'), { statusCode: 500 })
  const idx = randomInt(0, table.length)
  return {
    engineVersion: ENGINE_VERSION,
    method: '福缘求签',
    qian: table[idx],
    total: table.length,
    note: '签为平台原创、服务端透明随机抽取，不与生辰或卦象挂钩；签诗作提点，非定论。',
  }
}
