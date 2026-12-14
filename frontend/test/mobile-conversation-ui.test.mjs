// 移动会话的静态护栏：问卦组件一旦重新堆成单列、锁回大高度，
// 或输入字号/缩放能力回退，320px 手机上会立刻重新变成“一张卡占一屏”。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const source = (path) => root(`src/${path}`)

const index = root('index.html')
const home = [
  'stage/scenes/AgentHome.jsx',
  'stage/scenes/home/AskPanel.jsx',
  'stage/scenes/home/BirthDatePicker.jsx',
  'stage/scenes/home/Message.jsx',
].map(source).join('\n')
const homeCss = source('stage/scenes/agent-home.css')
const widgetCss = source('stage/components/chat-widgets.css')
const productCss = source('product/product.css')
const themeCss = source('theme.css')

test('移动端允许系统缩放，所有可编辑控件守住 16px', () => {
  assert.doesNotMatch(index, /maximum-scale|user-scalable\s*=\s*no/)
  assert.match(themeCss, /text-size-adjust:\s*100%/)
  assert.match(themeCss, /input:not\(\[type='checkbox'\]\)[\s\S]*?font-size:\s*16px/)
})

test('挂起问询收起不可用 composer，并把组件铺满消息宽度', () => {
  assert.match(home, /const showComposerDock =[^\n]+!pendingAsk/)
  assert.match(home, /agh-root--pending-ask/)
  assert.match(home, /agh-message--assistant agh-message--rich/)
  assert.match(homeCss, /\.agh-message--rich > \.agh-message__content[\s\S]*?grid-template-columns:\s*34px minmax\(0, 1fr\)/)
  assert.match(homeCss, /\.agh-root--pending-ask \.agh-thread[\s\S]*?padding-bottom:/)
})

test('生辰在手机使用原生日期控件，不再锁定 548px 空白', () => {
  assert.match(home, /className="agh-birth-date__native"[\s\S]*?type="date"/)
  assert.match(homeCss, /\.agh-birth-date__native[\s\S]*?display:\s*grid/)
  assert.doesNotMatch(homeCss, /min-height:\s*548px/)
  assert.match(home, /persist_profile:\s*persistBirthProfile/)
  assert.match(home, /persistBirthProfile \? '保存生辰並排盤' : '確認並排盤'/)
  assert.match(home, /訪客資料只用於本次排盤/)
  assert.match(home, /你已關閉生辰自動保存；本次資料只用於排盤/)
})

test('摇铜钱和自动仪式保留 44px 操作，同时采用紧凑移动布局', () => {
  assert.match(widgetCss, /\.aghw__cta,[\s\S]*?min-height:\s*44px/)
  assert.match(widgetCss, /grid-template-columns:\s*minmax\(0, 1fr\) 104px/)
  assert.match(widgetCss, /\.aghw-coin img[\s\S]*?width:\s*42px/)
  const ritualRules = [...homeCss.matchAll(/\.agh-auto-ritual\s*\{([\s\S]*?)\}/g)].map((match) => match[1])
  assert.ok(ritualRules.some((rule) => /min-height:\s*156px/.test(rule)))
  assert.doesNotMatch(homeCss, /min-height:\s*330px/)
})

test('完整盘面真正分页，次级长内容默认折叠', () => {
  assert.match(productCss, /\.xj-vg-track\s*\{[\s\S]*?display:\s*flex/)
  assert.match(productCss, /\.xj-vg-page\s*\{[\s\S]*?flex:\s*0 0 100%/)
  assert.match(productCss, /\.xj-vg-pager button[\s\S]*?min-height:\s*44px/)
  assert.doesNotMatch(home, /open=\{index === 0\}/)
})
