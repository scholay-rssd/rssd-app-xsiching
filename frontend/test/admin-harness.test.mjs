import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMockDatabase } from '../src/dev/mockFixtures.js'
import { createMockRuntime, dispatchMockRequest } from '../src/dev/mockApi.js'

const source = readFileSync(
  new URL('../src/product/pages/admin/AdminHarness.jsx', import.meta.url),
  'utf8',
)
const overviewSource = readFileSync(
  new URL('../src/product/pages/admin/AdminOverview.jsx', import.meta.url),
  'utf8',
)

test('后台只剩三格可填：API Host、模型名、密钥', () => {
  assert.match(source, /OpenAI-compatible Chat Completions/)

  // 三格都在，且都是可编辑的 input（模型名不再 readOnly）。
  for (const field of ['base_url', 'model', 'api_key']) {
    assert.ok(source.includes(`set('${field}')`), `配置页缺少可编辑字段：${field}`)
  }
  assert.doesNotMatch(source, /readOnly/, '模型名现在可填，不该再有只读输入框')

  // 收敛掉的九项：既不能有输入框，也不能出现在提交的 patch 里。
  for (const retired of [
    'max_input_tokens',
    'max_completion_tokens',
    'enable_thinking',
    'thinking_budget',
    'cache_mode',
    'parallel_tool_calls',
    'tool_stream',
    'vision_max_pixels',
    'vision_high_resolution',
  ]) {
    assert.ok(!source.includes(`set('${retired}')`), `${retired} 不该还是输入框`)
    assert.ok(!source.includes(`check('${retired}')`), `${retired} 不该还是开关`)
  }

  // 它们只能以只读形式出现：读 cfg.runtime，不进表单。
  assert.match(source, /当前运行策略（只读）/)
  assert.match(source, /cfg\?\.runtime/)
  assert.match(source, /这些参数由系统统一管理。如需调整，请联系开发人员。/)

  assert.doesNotMatch(source, /vision_(?:api_key|base_url|model)/)
  assert.doesNotMatch(source, /Anthropic/)
})

test('模型名可填，就必须能试连——否则「保存成功、首轮才炸」', async () => {
  // 这一页从前写着「填错的表现是上游 404，会原样显示在这里」，而后台根本没有
  // 展示上游错误的入口：保存链路一环都不碰千问。第一个发现填错的人会是缘主。
  assert.match(source, /上游试连/)
  assert.match(source, /runProbe/)
  assert.match(source, /api\.probeHarness/)
  // 保存成功后自动探一次，不指望管理员记得点。
  assert.match(source, /await load\(\)\s*\n\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*runProbe\(\)/)
  // 那句空头承诺必须已经改掉。
  assert.doesNotMatch(source, /会原样显示在这里/)

  const runtime = createMockRuntime('admin')
  const probed = await (await dispatchMockRequest(runtime, '/api/admin/harness/probe', {
    method: 'POST',
  })).json()
  assert.equal(probed.ok, true)
  assert.equal(probed.model, 'qwen3.7-flash')
})

test('后台配置页明确处理旧连接迁移与单独停用', () => {
  assert.match(source, /migration_required/)
  assert.match(source, /patch = \{ active: !!form\.active \}/)
  assert.match(source, /旧模型连接需要人工迁移/)
  assert.match(source, /不会把旧密钥自动发给千问/)
  assert.match(source, /Agent 运行时暂未同步/)
})

test('后台不会把仅已配置的千问连接误报为正在应答或已验证', () => {
  assert.doesNotMatch(source, /道长 Agent 正在应答/)
  assert.match(source, /已配置并下发，尚未验证上游 \/ 运行时同步状态/)
  // 保存后会自动试连，所以「上游可用性尚未验证」这句已经不成立了，不许再出现。
  assert.doesNotMatch(source, /千问上游可用性尚未验证/)
  assert.match(source, /正在向千问试连，结果见下方/)

  // 新总览把“当前健康”和“配置完成度”分开呈现，状态由 dashboard 契约驱动，
  // 不再用固定文案把“已配置”写成“已经验证”。
  assert.match(overviewSource, /HealthRow label="Agent 服务"/)
  assert.match(overviewSource, /services\.agent\?\.ready/)
  assert.doesNotMatch(overviewSource, /正在应答|已经验证|已验证上游/)
})

test('运营总览只保留一套 Agent 与模型配置，不再伪装成独立视觉模型', () => {
  assert.match(overviewSource, /ConfigRow label="Agent 与模型"/)
  assert.match(overviewSource, /agentConfig\.model/)
  assert.doesNotMatch(overviewSource, /视觉识图模型/)
  assert.doesNotMatch(overviewSource, /visionConfig|vision_model/)
})

test('Dev Mock 与后端收敛后的配置结构一致', () => {
  const harness = createMockDatabase('admin').adminConfigs.harness

  assert.equal(harness.model, 'qwen3.7-flash')
  assert.equal(harness.provider, 'aliyun-qwen')
  assert.equal(harness.protocol, 'openai-chat-completions')
  assert.equal(harness.schema_version, 3)
  assert.equal(harness.multimodal, true)

  // 厂商硬规格：输出上限是官方的 131,072，不再是那个砍半的 65,536。
  assert.equal(harness.context_window, 1000000)
  assert.equal(harness.max_provider_input, 991808)
  assert.equal(harness.max_provider_thinking_input, 983616)
  assert.equal(harness.max_provider_output, 131072)

  // Agent 写死的运行策略：软窗恒等式必须成立。
  assert.equal(harness.runtime.context_window, 200000)
  assert.equal(harness.runtime.max_output_tokens, 32768)
  assert.equal(harness.runtime.input_budget_tokens, 167232)
  assert.equal(
    harness.runtime.input_budget_tokens + harness.runtime.max_output_tokens,
    harness.runtime.context_window,
  )
  assert.equal(harness.runtime.thinking_enabled, true)
  assert.equal(harness.runtime.thinking_budget_tokens, 1024)

  // 退休的九项一个都不该出现在顶层配置里。
  for (const retired of [
    'max_input_tokens', 'max_completion_tokens', 'enable_thinking', 'thinking_budget',
    'cache_mode', 'parallel_tool_calls', 'tool_stream',
    'vision_max_pixels', 'vision_high_resolution',
  ]) {
    assert.equal(retired in harness, false, `${retired} 应当已从配置面退休`)
  }
  assert.equal('vision_api_key_set' in harness, false)
  assert.equal('vision_base_url' in harness, false)
  assert.equal('vision_model' in harness, false)
})

test('Dev Mock 收下模型名，丢掉已退休的运行参数', async () => {
  const runtime = createMockRuntime('admin')
  await dispatchMockRequest(runtime, '/api/admin/harness', {
    method: 'PUT',
    body: {
      model: 'qwen3.7-plus',
      max_input_tokens: 65536,
      cache_mode: 'implicit',
      parallel_tool_calls: false,
      vision_max_pixels: 4194304,
      vision_api_key: 'legacy-plaintext-secret',
    },
  })

  const harness = await (await dispatchMockRequest(runtime, '/api/admin/harness')).json()
  // 模型名是后台三格之一，填什么就是什么。
  assert.equal(harness.model, 'qwen3.7-plus')
  // 已退休的运行参数被静静丢掉，不落进配置，也不改 runtime 那份只读常量。
  assert.equal('max_input_tokens' in harness, false)
  assert.equal('cache_mode' in harness, false)
  assert.equal('vision_max_pixels' in harness, false)
  assert.equal('vision_api_key' in harness, false)
  assert.equal(harness.runtime.parallel_tool_calls, true)
  assert.equal(harness.runtime.vision_max_pixels, 2621440)
})
