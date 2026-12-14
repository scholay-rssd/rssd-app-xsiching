import test from 'node:test'
import assert from 'node:assert/strict'

import { assetUrl, rewriteHostProps } from '../src/site/assets.js'

const BASE = '/apps/divination/'

test('应用自己的文件补上前缀，别的地址不动', () => {
  assert.equal(assetUrl('/stage/motifs/jade.webp', BASE), '/apps/divination/stage/motifs/jade.webp')
  assert.equal(assetUrl('/dao-flat/ritual-desk.webp', BASE), '/apps/divination/dao-flat/ritual-desk.webp')
  assert.equal(assetUrl('/stage/daozhang/emotion-calm.webp?v=1', BASE), '/apps/divination/stage/daozhang/emotion-calm.webp?v=1')
  for (const other of ['/archive/', '/api/ai/chat', '/article-media/a.webp', '//cdn.example/x.png', 'https://example.com/a.png', 'blob:abc', 'data:image/png;base64,AA', '/stagecoach/x.png']) {
    assert.equal(assetUrl(other, BASE), other)
  }
})

test('前缀是 / 时原样返回同一个对象', () => {
  const props = { src: '/stage/a.webp', style: { backgroundImage: "url('/stage/b.webp')" } }
  assert.equal(rewriteHostProps('img', props, '/'), props)
  assert.equal(assetUrl('/stage/a.webp', '/'), '/stage/a.webp')
})

test('图片、行内样式和 CSS 变量里的地址都补上前缀', () => {
  const img = rewriteHostProps('img', { src: '/coins/front-2.webp', srcSet: '/stage/a.webp 1x, /stage/b.webp 2x', alt: '' }, BASE)
  assert.equal(img.src, '/apps/divination/coins/front-2.webp')
  assert.equal(img.srcSet, '/apps/divination/stage/a.webp 1x, /apps/divination/stage/b.webp 2x')
  const div = rewriteHostProps('div', {
    style: {
      '--agh-card-cover': "url('/stage/motifs/home-cards/x.webp')",
      background: "linear-gradient(#000, #111), url('/stage/motifs/jade.webp') center / cover no-repeat, url(\"https://example.com/a.png\")",
      color: 'red',
    },
  }, BASE)
  assert.equal(div.style['--agh-card-cover'], "url('/apps/divination/stage/motifs/home-cards/x.webp')")
  assert.match(div.style.background, /url\('\/apps\/divination\/stage\/motifs\/jade\.webp'\)/)
  assert.match(div.style.background, /url\("https:\/\/example\.com\/a\.png"\)/)
  assert.equal(div.style.color, 'red')
})

test('没有要改的 props 不新建对象；链接的 href 不动', () => {
  const plain = { className: 'x', style: { color: 'red' } }
  assert.equal(rewriteHostProps('div', plain, BASE), plain)
  const link = { href: '/stage/a.webp' }
  assert.equal(rewriteHostProps('a', link, BASE), link)
  const local = { src: 'blob:abc' }
  assert.equal(rewriteHostProps('img', local, BASE), local)
})
