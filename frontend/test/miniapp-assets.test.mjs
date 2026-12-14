import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assetUrl, installAssetResolver, rewriteHostProps } from '../src/miniapp/assets.js'

// 假 SDK：missing.webp 读失败，其余返回几个字节
const sdk = {
  assets: {
    async readBytes(path) {
      if (path === 'stage/missing.webp') throw new Error('ASSET_NOT_FOUND')
      return new Uint8Array([1, 2, 3])
    },
  },
}

const failed = await installAssetResolver(sdk, ['stage/hall/bg.webp', 'stage/a b.webp', 'coins/yang.png', 'stage/missing.webp'])
const BLOB = /^blob:/

test('读失败的图会报出来，其余都有 Blob URL', () => {
  assert.deepEqual(failed, ['stage/missing.webp'])
  assert.match(assetUrl('/stage/hall/bg.webp'), BLOB)
  assert.match(assetUrl('/stage/hall/bg.webp?v=2#x'), BLOB)
  assert.match(assetUrl('/stage/a%20b.webp'), BLOB)
})

test('不是包内文件的地址原样放过', () => {
  for (const value of ['/stage/unknown.webp', '//cdn.example.com/stage/hall/bg.webp', 'https://x.test/a.png', 'data:image/png;base64,AA', '']) {
    assert.equal(assetUrl(value), value)
  }
})

test('读失败的包内图换成坏图（仍是 blob:，组件的 onError 照常触发）', () => {
  const url = assetUrl('/stage/missing.webp')
  assert.match(url, BLOB)
  assert.notEqual(url, assetUrl('/stage/hall/bg.webp'))
})

test('img 的 src / srcSet 换成 Blob URL，其余 props 原样保留', () => {
  const onError = () => {}
  const props = { src: '/stage/hall/bg.webp', alt: '殿', onError, children: undefined }
  const next = rewriteHostProps('img', props)
  assert.notEqual(next, props)
  assert.match(next.src, BLOB)
  assert.equal(next.alt, '殿')
  assert.equal(next.onError, onError)
  assert.equal(props.src, '/stage/hall/bg.webp', '不改调用方的对象')

  const set = rewriteHostProps('source', { srcSet: '/coins/yang.png 1x, /stage/unknown.webp 2x' })
  const [first, second] = set.srcSet.split(', ')
  assert.match(first, /^blob:\S+ 1x$/)
  assert.equal(second, '/stage/unknown.webp 2x')
})

test('SVG <image> 的 href / xlinkHref 也换；<a href> 不动', () => {
  assert.match(rewriteHostProps('image', { href: '/coins/yang.png' }).href, BLOB)
  assert.match(rewriteHostProps('image', { xlinkHref: '/coins/yang.png' }).xlinkHref, BLOB)
  const link = { href: '/coins/yang.png' }
  assert.equal(rewriteHostProps('a', link), link)
})

test('行内样式里任意属性的 url() 都换，包括 CSS 变量与多重背景', () => {
  const style = {
    backgroundImage: "url('/stage/hall/bg.webp'), url(/stage/unknown.webp)",
    '--scene': 'url("/coins/yang.png") center / cover',
    color: 'red',
    opacity: 0.5,
  }
  const next = rewriteHostProps('div', { style })
  assert.match(next.style.backgroundImage, /^url\("blob:[^"]+"\), url\(\/stage\/unknown\.webp\)$/)
  assert.match(next.style['--scene'], /^url\("blob:[^"]+"\) center \/ cover$/)
  assert.equal(next.style.color, 'red')
  assert.equal(next.style.opacity, 0.5)
  assert.equal(style.backgroundImage.startsWith("url('/stage"), true, '不改调用方的样式对象')
})

test('没有要换的就返回同一个对象', () => {
  const plain = { className: 'x', style: { color: 'red' } }
  assert.equal(rewriteHostProps('div', plain), plain)
  const outside = { src: 'https://x.test/a.png' }
  assert.equal(rewriteHostProps('img', outside), outside)
  assert.equal(rewriteHostProps('img', null), null)
})
