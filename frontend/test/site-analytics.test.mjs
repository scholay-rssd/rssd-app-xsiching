import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Node 直接引入 JSON 要带类型声明，这里读文件再把配置传进去
const site = JSON.parse(readFileSync(new URL('../src/site/site.json', import.meta.url), 'utf8'))
const source = readFileSync(new URL('../src/site/analytics.js', import.meta.url), 'utf8')
const { analyticsTargets, installSiteAnalytics } = await import(
  'data:text/javascript,' + encodeURIComponent(source.replace("import site from './site.json'", 'const site = null'))
)

function fakeWindow(origin) {
  const scripts = []
  const win = {
    location: { origin, hostname: new URL(origin).hostname },
    document: { createElement: () => ({}), head: { appendChild: (node) => scripts.push(node.src) } },
    setTimeout: (run) => run(),
  }
  return { win, scripts }
}

test('统计目的地齐全且格式正确', () => {
  assert.deepEqual(analyticsTargets(site), {
    origin: 'https://xsiching.com',
    clarityProjectId: site.analytics.clarityProjectId,
    googleMeasurementId: site.analytics.googleMeasurementId,
  })
  assert.equal(analyticsTargets({ origin: 'https://xsiching.com', analytics: { clarityProjectId: 'x', googleMeasurementId: 'UA-1' } }), null)
  assert.equal(analyticsTargets({ origin: 'http://xsiching.com', analytics: site.analytics }), null)
})

test('正式域名上加载 GA 和 Clarity，各一次', () => {
  const { win, scripts } = fakeWindow('https://xsiching.com')
  assert.equal(installSiteAnalytics(win, site), true)
  assert.deepEqual(scripts, [
    'https://www.googletagmanager.com/gtag/js?id=' + site.analytics.googleMeasurementId,
    'https://www.clarity.ms/tag/' + site.analytics.clarityProjectId,
  ])
  assert.equal(win.dataLayer.length, 2)
  assert.equal(win.dataLayer[1][0], 'config')
  assert.equal(win.dataLayer[1][1], site.analytics.googleMeasurementId)
  assert.deepEqual([...win.clarity.q[0]], ['set', 'site', 'xsiching.com'])
  assert.equal(installSiteAnalytics(win, site), false)
  assert.equal(scripts.length, 2)
})

test('本机和别的域名上不加载', () => {
  for (const origin of ['http://localhost:5185', 'https://preview.example.com']) {
    const { win, scripts } = fakeWindow(origin)
    assert.equal(installSiteAnalytics(win, site), false)
    assert.equal(scripts.length, 0)
    assert.equal(win.gtag, undefined)
  }
})

test('入口页给 Clarity 标了遮住正文', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.match(html, /<div id="root" data-clarity-mask="true"><\/div>/)
})
