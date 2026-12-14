import { useEffect, useState } from 'react'
import { api, requestJson } from '../../../core/api.js'

// 后台能填的就三格：API Host、模型名、密钥（外加一个紧急停用开关）。
//
// 从前这里还有十个输入框：最大输入、最大输出、思考开关、思考预算、缓存模式、
// 并行工具、工具流式、视觉像素、高分辨率。它们要求管理员知道「思考与正文共用
// 同一个完成窗」「显式缓存边界是消息级」这类只有读过实现才知道的事，
// 而配错的表现全是静默的——道长少想两步、长会话提前截断，界面上一切正常。
//
// 它们现在按千问官方文档定死在 agent/src/agent/config/qwenPolicy.ts，
// 本页只把生效值**只读**地列出来，让人看得见，改不动。
const DEFAULTS = {
  base_url: '',
  model: 'qwen3.7-flash',
  api_key: '',
  active: true,
}

// 密钥状态口径：库里有密钥但当前取不出，绝不能显示成「未设置」——
// 那会让管理员顺手重填一次，把还能救回的那把顶掉。
const keyStatus = (set, masked, broken) => {
  if (broken) return '已存在，但当前取不出'
  return set ? masked : '未设置'
}

const saveError = (error, migrationRequired) => {
  const detail = error?.data?.detail
  const message = (typeof detail === 'string' && detail)
    || detail?.message || detail?.reason || error?.message || '保存未成功，请稍后重试。'
  if (error?.status !== 409 || migrationRequired) return String(message)
  return `${message}（在本页要覆盖，请勾选替换确认后再保存。）`
}

const formatNumber = (value) => Number(value || 0).toLocaleString('zh-CN')

export default function AdminHarness() {
  const [cfg, setCfg] = useState(null)
  const [form, setForm] = useState(DEFAULTS)
  const [replaceKey, setReplaceKey] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [probe, setProbe] = useState(null)
  const [probing, setProbing] = useState(false)

  const load = () => api.getHarness().then((config) => {
    setCfg(config)
    setForm({
      ...DEFAULTS,
      base_url: config.migration_required ? '' : (config.base_url || ''),
      model: config.model || DEFAULTS.model,
      api_key: '',
      active: config.active !== false,
    })
    setReplaceKey(false)
    setProbe(null)
  }).catch((error) => setErr(error.message))

  useEffect(() => { load() }, [])

  const refreshStatus = () => api.getHarness().then(setCfg).catch(() => {})

  const runProbe = async () => {
    setProbing(true)
    try {
      setProbe(await api.probeHarness())
    } catch (error) {
      setProbe({ ok: false, error: 'probe_failed', message: error.message || '探测未完成。' })
    } finally {
      setProbing(false)
    }
  }
  const broken = !!cfg?.api_key_broken
  const locked = broken && !replaceKey
  const runtime = cfg?.runtime || {}

  const save = async (event) => {
    event.preventDefault()
    setBusy(true); setMsg(''); setErr('')
    try {
      const migrating = !!cfg?.migration_required
      const hasNewKey = !!form.api_key.trim()
      let patch

      // 不确定归属的旧密钥绝不自动带到千问。迁移未填写新连接时，本页只允许
      // 保存紧急停用开关；连接三项要等 API Host + 新 Key 一起确认后再落库。
      if (migrating && !hasNewKey) {
        if (!!form.active === (cfg?.active !== false)) {
          throw new Error('旧连接不能自动迁移。请填写新的业务空间 API Host 与千问 API Key；或先关闭上方开关，仅保存停用状态。')
        }
        patch = { active: !!form.active }
      } else {
        patch = {
          base_url: form.base_url.trim(),
          model: form.model.trim(),
          active: !!form.active,
        }
        if (hasNewKey && !locked) patch.api_key = form.api_key.trim()
      }

      const overwrite = broken && !!patch.api_key
      const saved = overwrite
        ? await requestJson('/api/admin/harness?force=true', { method: 'PUT', body: patch })
        : await api.setHarness(patch)
      await load()
      // 保存成功不等于连得上。模型名成为可填项之后，「保存成功、首轮才炸」
      // 是个真实窗口——把那次发现提前到按下保存的人手上，而不是留给缘主。
      runProbe()
      // 「上游可用性尚未验证」这句从前是实话，现在不是了——保存完就会自动试连，
      // 结果显示在下方「上游试连」里。留着旧文案等于让页面自己跟自己打架。
      setMsg(saved?.runtime_synced === false
        ? '配置已安全保存，但 Agent 运行时暂未同步；后台会自动重试，请稍后查看运行状态。'
        : overwrite
          ? '新密钥与连接已保存，库里原来那把已被替换；正在向千问试连，结果见下方。'
          : '连接已保存并已同步到 Agent；正在向千问试连，结果见下方。')
    } catch (error) {
      setErr(saveError(error, cfg?.migration_required))
      if (error?.status === 409) await refreshStatus()
    } finally {
      setBusy(false)
    }
  }

  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value })
  const check = (key) => (event) => setForm({ ...form, [key]: event.target.checked })
  const migrationNeedsKey = !!cfg?.migration_required && !form.api_key.trim()

  return (
    <div className="xj-admin-page">
      <div className="xj-admin-title-row">
        <div>
          <div className="serif xj-admin-title">道长 Agent 配置</div>
          <p className="xj-muted">
            全站统一走千问的 OpenAI-compatible Chat Completions 接口。
            对话、工具调用、卦盘解读和图片观察共用同一连接，不再维护独立视觉模型。
            起卦与排盘仍由确定性引擎完成，模型只负责观察、调工具与解读。
          </p>
        </div>
      </div>

      <div className="xj-admin-cols">
        <form className="xj-card xj-form" onSubmit={save}>
          <label className="xj-check">
            <input type="checkbox" checked={!!form.active} onChange={check('active')} />
            让道长 Agent 接管对话（关闭即紧急下线，连接和密钥仍保留）
          </label>

          <div className="xj-section-title">千问连接</div>
          <div className="xj-muted">
            只需填写服务地址、模型名和密钥。其余运行参数由系统统一管理，可在右侧查看。
          </div>

          <label className="xj-label">
            业务空间 API Host <span className="xj-muted">（OpenAI-compatible，必须使用 HTTPS）</span>
          </label>
          <input
            className="xj-input"
            type="url"
            placeholder="https://{workspace-id}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1"
            value={form.base_url}
            onChange={set('base_url')}
          />

          <label className="xj-label">
            模型名 <span className="xj-muted">（小写字母、数字与 . _ -）</span>
          </label>
          <input
            className="xj-input"
            type="text"
            autoComplete="off"
            placeholder="qwen3.7-flash"
            value={form.model}
            onChange={set('model')}
          />
          <div className="xj-muted">
            该模型需同时支持对话、工具调用和图像理解，请选择原生多模态且支持工具调用的型号。
            保存时会自动向千问打一次最小请求验证；填错型号的上游报错（含 request_id）
            会显示在下方「上游试连」里。
            当前运行参数按 <code>qwen3.7-flash</code> 这一档的规格设置；更换为上下文窗口更小的模型前，请先确认参数兼容。
          </div>

          <label className="xj-label">千问 API Key {cfg?.api_key_broken
            ? <span className="xj-status-warn">（库里有一把，当前取不出）</span>
            : cfg?.api_key_set && <span className="xj-muted">（已设置，留空则不改）</span>}</label>
          {locked
            ? <div className="xj-muted">暂不开放填写。先恢复加密环境变量；确实要换新密钥，请勾选下方替换确认。</div>
            : <input
                className="xj-input"
                type="password"
                autoComplete="new-password"
                value={form.api_key}
                onChange={set('api_key')}
                placeholder={cfg?.api_key_set ? cfg.api_key_masked : 'sk-...'}
              />}

          {broken && (
            <label className="xj-check xj-check-danger">
              <input type="checkbox" checked={replaceKey} onChange={(event) => setReplaceKey(event.target.checked)} />
              我确认原密钥不再需要，允许用上面新填的千问密钥永久替换
            </label>
          )}

          <hr className="xj-divider" />
          <div className="xj-section-title">上游试连</div>
          <div className="xj-muted">
            使用当前已保存的配置发送一次最小测试请求，确认服务地址、模型与密钥可用。
          </div>
          <div className="xj-kb-actions">
            <button type="button" className="xj-btn xj-btn-ghost" disabled={probing} onClick={runProbe}>
              {probing ? '试连中…' : '试连一次'}
            </button>
            {probe && (probe.ok
              ? <span className="xj-ok-msg">千问已应答，这套连接可用。</span>
              : <span className="xj-err">
                  上游未通{probe.model ? `（模型 ${probe.model}）` : ''}：
                  {probe.message || probe.error || '未知错误'}
                </span>)}
          </div>

          {msg && <div className="xj-ok-msg">{msg}</div>}
          {err && <div className="xj-err">{err}</div>}
          <button className="xj-btn" disabled={busy || (broken && !!form.api_key && !replaceKey)}>
            {busy
              ? '保存中…'
              : migrationNeedsKey
                ? '保存停用状态 / 等待迁移信息'
                : broken && form.api_key && replaceKey
                  ? '替换密钥并保存'
                  : '保存连接'}
          </button>
        </form>

        <aside className="xj-admin-col-side">
          {cfg?.migration_required && (
            <section className="xj-admin-callout">
              <div>
                <b>旧模型连接需要人工迁移</b>
                <span>现有连接无法确认属于阿里云，系统不会把旧密钥自动发给千问。</span>
                <span>请重新填写业务空间 API Host 与千问 API Key；迁移完成前只能单独保存“停用”开关。</span>
              </div>
            </section>
          )}

          {cfg && <div className="xj-muted xj-llm-status">
            运行：{cfg.migration_required
              ? <span className="xj-status-warn">等待迁移，Agent 不会调用旧连接</span>
              : !cfg.enabled
                ? <span className="xj-status-warn">连接信息不完整，道长暂时开不了口</span>
                : cfg.active
                  ? <b>已配置并下发，尚未验证上游 / 运行时同步状态</b>
                  : <span className="xj-status-warn">连接已配好，但已暂停</span>}
            {' '}· 模型 {cfg.model || '（未填）'} · 密钥{' '}
            <span className={cfg.api_key_broken ? 'xj-status-warn' : undefined}>
              {keyStatus(cfg.api_key_set, cfg.api_key_masked, cfg.api_key_broken)}
            </span>
          </div>}

          {cfg && (
            <section className="xj-card">
              <div className="xj-section-title">当前运行策略（只读）</div>
              <div className="xj-muted">
                这些参数由系统统一管理。如需调整，请联系开发人员。
              </div>
              <dl className="xj-kv">
                <dt>上下文软窗</dt>
                <dd>{formatNumber(runtime.context_window)} tokens
                  <span className="xj-muted">（厂商硬窗 {formatNumber(cfg.context_window)}，刻意收紧）</span>
                </dd>
                <dt>输入软预算</dt>
                <dd>{formatNumber(runtime.input_budget_tokens)} tokens
                  <span className="xj-muted">（超出即主动裁剪 / 摘要）</span>
                </dd>
                <dt>单轮输出上限</dt>
                <dd>{formatNumber(runtime.max_output_tokens)} tokens
                  <span className="xj-muted">（厂商上限 {formatNumber(cfg.max_provider_output)}）</span>
                </dd>
                <dt>思考</dt>
                <dd>{runtime.thinking_enabled
                  ? `开，最小预算 ${formatNumber(runtime.thinking_budget_tokens)} tokens`
                  : '关'}</dd>
                <dt>上下文缓存</dt>
                <dd>{runtime.explicit_cache ? '显式（稳定前缀主动标记）' : '仅隐式'}</dd>
                <dt>并行工具</dt>
                <dd>{runtime.parallel_tool_calls ? '开' : '关'}
                  {' · '}工具参数流式 {runtime.tool_stream ? '开' : '关'}</dd>
                <dt>视觉</dt>
                <dd>{runtime.vision_high_resolution
                  ? '高分辨率模式'
                  : `单图最多 ${formatNumber(runtime.vision_max_pixels)} 像素`}</dd>
              </dl>
            </section>
          )}

          {cfg && <div className="xj-muted xj-llm-status">
            协议：OpenAI Chat Completions · 单模型多模态：{cfg.multimodal === false ? '否' : '是'}
          </div>}

          {cfg && (
            <div className="xj-muted xj-llm-status">
              已备断语口径：{cfg.skills?.length ? cfg.skills.join('、') : '（暂无，将退回通用人设）'}
            </div>
          )}

          {broken && (
            <section className="xj-admin-callout">
              <div>
                <b>密钥还在库里，只是这台服务现在取不出来</b>
                <span>
                  服务启动时拿到的 <code>PROFILE_ENCRYPTION_KEY</code> 与保存密钥时的不一致。
                  恢复原值并重启服务后，密钥会自动恢复可用。
                </span>
                <span>只有确认原密钥不再需要时，才勾选替换确认；覆盖后无法找回旧密钥。</span>
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
