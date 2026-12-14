// node:crypto 的子集。randomInt 是起卦与求签的熵源，必须走 CSPRNG（红线①），
// 所以这里用 crypto.getRandomValues + 拒绝采样，不用 Math.random。
export function randomInt(min, max) {
  if (max === undefined) { max = min; min = 0 }
  const range = max - min
  if (!Number.isInteger(range) || range <= 0) throw new RangeError('randomInt: invalid range')
  const limit = Math.floor(0x100000000 / range) * range
  const buf = new Uint32Array(1)
  do { globalThis.crypto.getRandomValues(buf) } while (buf[0] >= limit)
  return min + (buf[0] % range)
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length')
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}

export const randomUUID = () => globalThis.crypto.randomUUID()
export default { randomInt, timingSafeEqual, randomUUID }
