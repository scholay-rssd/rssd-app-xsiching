// 首屏的护栏：道长 Agent 一旦被静态引回启动包，首次打开又要多等几百 KB 才有画面；
// 静态首屏与 React 用的留白函数、入场动画对不上，接手时就会跳一下。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { settleHeroRise } from '../src/stage/lib/heroRise.js'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('Agent 与口径包只经 agentLoader 动态取，不进启动包', () => {
  const files = readdirSync(new URL('../src/local/', import.meta.url)).filter((name) => /\.jsx?$/.test(name))
  for (const name of files) {
    if (name === 'agentRuntime.js') continue
    assert.doesNotMatch(source(`local/${name}`), /^(?:import|export)\b[^\n]*(?:agentRuntime|shims\/vfs)\.js'/m, name)
  }
  assert.match(source('local/agentLoader.js'), /import\('\.\/agentRuntime\.js'\)/)
  // 看图的模块也属于 Agent，要晚于它的浏览器垫片求值
  assert.match(source('local/localVision.js'), /await initLocalAgent\(\)\s+return import\('[^']+observe\.ts'\)/)
})

test('完整盘面点开才取；没有旧对话时直接画首页', () => {
  const home = source('stage/scenes/AgentHome.jsx')
  assert.doesNotMatch(home, /^import[^\n]*ChartSheet/m)
  assert.match(home, /useState\(\(\) => Boolean\(resumeConvId\(\)\)\)/)
})

// 立绘溢出的高度随留白收敛：rise = 40 + 留白 / 4
function layout() {
  const box = { rise: 12, writes: 0 }
  const hero = {
    getBoundingClientRect: () => ({ top: 200 + box.rise }),
    style: { getPropertyValue: () => (box.writes ? `${box.rise}px` : ''), setProperty(name, value) { assert.equal(name, '--agh-hero-rise'); box.rise = parseFloat(value); box.writes += 1 } },
  }
  const portrait = { getBoundingClientRect: () => ({ top: 200 + box.rise - (40 + box.rise / 4) }) }
  return { box, hero, portrait }
}

test('立绘留白一次量到稳定，再量不再改', () => {
  const { box, hero, portrait } = layout()
  settleHeroRise(hero, portrait)
  const settled = box.rise
  assert.ok(Math.abs(settled - 10 - (40 + settled / 4)) <= 2)
  settleHeroRise(hero, portrait)
  assert.equal(box.rise, settled)
})

test('留白函数写进入口页后仍能独立运行', () => {
  const { box, hero, portrait } = layout()
  new Function(`return ${settleHeroRise}`)()(hero, portrait)
  assert.ok(box.writes > 0)
})

test('React 接手静态首屏时不重播入场动画', () => {
  assert.match(source('stage/scenes/agent-home.css'), /html\[data-shell\] #root > :not\(\[data-shell-root\]\) \.agh-home-hero__line > span \{\s*opacity: 1;\s*animation: none;/)
})

test('直接打开黄历时，引擎与入口脚本一起取', () => {
  const config = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8')
  assert.match(config, /collect\(chunkOf\('\/src\/local\/agentRuntime\.js'\)\.fileName, true\)/)
  assert.match(config, /almanac[^\n]*location\.pathname/)
})
