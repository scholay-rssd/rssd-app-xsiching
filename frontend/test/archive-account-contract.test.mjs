import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

const archive = source('stage/scenes/Archive.jsx')
const vault = source('stage/components/ArchiveVault.jsx')
const noteGraph = source('stage/components/NoteGraphPanel.jsx')

// 案卷阁这一屏由三个文件拼出来：Archive.jsx（取数、身份、路由）+ ArchiveVault.jsx
// （记忆/关系/生辰三册的列表与编辑）+ NoteGraphPanel.jsx（图谱与节点详情）。
//
// 这些断言要守的从来不是「某段代码住在哪个文件」，而是「这一屏对缘主做了什么保证」。
// 从前它们全都钉在 Archive.jsx 上，于是把册子拆进 ArchiveVault 的那次重构一到，
// 五条测试同时红——而保证本身一条都没变。所以改成整屏一起找。
const surface = `${archive}\n${vault}\n${noteGraph}`

test('档案身份只认服务端 Auth，不再保留本地 mock 手机身份', () => {
  assert.equal(
    existsSync(new URL('../src/stage/lib/archiveIdentity.js', import.meta.url)),
    false,
  )
  assert.equal(
    existsSync(new URL('../src/stage/components/ArchivePhoneBind.jsx', import.meta.url)),
    false,
  )
  for (const forbidden of [
    'DEMO_OTP',
    'mockSendOtp',
    'mockVerifyOtp',
    'phoneIdentity',
    'user?.display_name',
  ]) {
    assert.equal(archive.includes(forbidden), false, `档案页不应再包含 ${forbidden}`)
  }
  assert.match(archive, /const signedIn = authReady && Boolean\(user\) && !isGuest/)
  assert.match(archive, /user\.phone_masked[\s\S]*user\.nickname[\s\S]*publicEmail/)
  assert.match(archive, /openAuth\(\{ returnTo: '\/dossier' \}\)/)
})

test('身份变化会清空旧档案并以服务端 user id 重新加载', () => {
  assert.match(archive, /const ownerKey = authReady && user\?\.id/)
  assert.match(archive, /useLayoutEffect\(\(\) => \{[\s\S]*?ownerKeyRef\.current = ownerKey/)
  assert.match(archive, /ownerKeyRef\.current = ownerKey/)
  assert.match(archive, /setOpened\(null\)/)
  assert.match(archive, /setCompanion\(emptyCompanion\(\)\)/)
  assert.match(archive, /loadList\(ownerKey\)/)
  assert.match(archive, /loadCompanion\(ownerKey\)/)
  assert.match(archive, /ownerKeyRef\.current !== expectedOwner/)
  assert.ok(
    archive.indexOf('setCompanion(emptyCompanion())') < archive.indexOf('if (!ownerKey) return undefined'),
    '身份短暂为空时也必须先清掉上一个账号的档案',
  )
})

test('档案写操作绑定发起时的服务端身份，切换账号后不会继续串行请求', () => {
  assert.match(archive, /const expectedOwner = ownerKeyRef\.current/)
  assert.match(
    archive,
    /const ownedReq = async \(\.\.\.args\) => \{[\s\S]*?assertSameOwner\(\)[\s\S]*?await req\(\.\.\.args\)[\s\S]*?assertSameOwner\(\)/,
  )
  assert.match(archive, /await action\(ownedReq, expectedOwner\)/)
  assert.match(archive, /await refreshMemory\(expectedOwner\)/)
  assert.match(archive, /await refreshGraph\(expectedOwner\)/)
})

test('档案图谱显式读取 pending，旧 memory graph 不再发送无效参数', () => {
  assert.match(noteGraph, /\/api\/me\/graph\?include_pending=true/)
  assert.doesNotMatch(archive, /\/api\/me\/memory\/graph\?include_pending=true/)
  assert.match(noteGraph, /node\.data\?\.note_id === noteId/)
})

test('用户手写事实由公开用户端点直接确认，不伪造 Agent 控制字段', () => {
  // 守的是**事实写入的载荷**：缘主亲手填的只该有分类/正文/轻重/关联谁，
  // status、confirmed、authority、source_type 这些是后端按「谁写的」自己定的，
  // 前端替它填等于伪造来源。
  //
  // 从前这里是对整个文件 doesNotMatch(/confirmed: true/)，扫得太宽——
  // PUT /api/me/memory/summary 的请求体里 confirmed 是后端 schema 明码标价的字段
  // （backend/app/routers/me.py:410），写它是对的，却会被这条断言误伤。
  for (const marker of ["'/api/me/memory/facts'", '`/api/me/memory/facts/${']) {
    let at = surface.indexOf(marker)
    while (at !== -1) {
      const payload = surface.slice(at, at + 320)
      for (const forged of ['confirmed:', 'status:', 'authority:', 'source_type:']) {
        assert.equal(
          payload.includes(forged), false,
          `事实写入载荷不该带 ${forged}——那是后端按来源自己定的`,
        )
      }
      at = surface.indexOf(marker, at + 1)
    }
  }
  assert.doesNotMatch(surface, /加入待确认/)
  // 分类输入用同一份 datalist：选项表在 Archive，输入框搬进了 ArchiveVault
  assert.match(archive, /<datalist id="st-arc-fact-categories">/)
  assert.match(vault, /list="st-arc-fact-categories"/)
  // 「这条是 Agent 整理的、你还没确认」——事实的 auto 态现在由图谱节点数据带出来
  assert.match(noteGraph, /fact_status === 'auto'/)
  assert.match(noteGraph, /在對話中說過的話整理/)
})

test('自动人物关系保留来源状态，用户修改后才提升为已确认', () => {
  assert.match(vault, /relationship\.status === 'auto'/)
  assert.match(vault, /根據對話自動關聯/)
  assert.match(surface, /status: 'active'/)
})

test('自动生辰档在档案页标明来源', () => {
  assert.match(vault, /profile\.source_type === 'agent'/)
  assert.match(vault, /由對話保存/)
})

// 案卷阁**不做**记忆总开关，也不做「清空长期记忆」入口——这是定下来的产品口径，
// 不是欠的账：记忆是这个产品的底座，登录的缘主本来就该有。
//
// 后端与它对齐，不必再补 UI：memory_enabled(app/memory/policy.py) 对会员默认返回
// True，只有显式 revoked_at 才关，而现在没有任何一条路会写那个字段。
// 两个端点（PUT /memory/consent、DELETE /memory/all）保留着，将来真要做再接。
