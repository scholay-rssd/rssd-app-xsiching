#!/usr/bin/env node
// 万象图鉴 · 科普数据资产生成器（node 零依赖，可重跑幂等）。
// 读 docs/knowledge-base/data/* → 产出 frontend/src/local/codex-data.json（11 册）。
// 本仓库没有后端数据库：网站版、手机 APP 和微应用的图鉴就读这一份随包的文件
//（frontend/src/local/localApi.js 的 /api/codex/<册>）。原项目里它产出的是 codex_entries 表的种子 SQL，
// 各册的生成逻辑与那边相同。
// 用法：node tools/data/build-codex-data.mjs        重新生成
//       node tools/data/build-codex-data.mjs --check 只检查文件是否与生成结果一致
// 条目契约：{"entries":[{"key","title","summary","body","source"}]}
// key 口径对齐 backend/app/cultivation.py 的 DexEntry：
//   bagua=卦名 · ganzhi=干支名 · wuxing=行名 · ziwei=星名 · jianchu=神名 · jieqi=节气名
//   faqi=FAQI_OF_SYSTEM 的 slug；qianwen/shensha 不在 DEX_TOTALS，键名由本资产定义：
//   qianwen=qian-<签号> · shensha=神煞名。
// 文案对用户说话（93-大师人设卡嗓音）；文言引文附白话；不杜撰出处。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../..')
const DATA = join(ROOT, 'docs/knowledge-base/data')
const load = (f) => JSON.parse(readFileSync(join(DATA, f), 'utf8'))

// 品牌名的唯一事实源。改名只改仓库根 brand.json，重跑本脚本即可。
// 图鉴是 C 端内容、著作态为繁体，故取 nameTraditional；缺省则回落 name。
const _brand = JSON.parse(readFileSync(join(ROOT, 'brand.json'), 'utf8'))
// 本仓库只出 APP / 网站版，品牌取 brand.json 的 app 段（犀术国学），缺省回落到顶层。
const BRAND = _brand.app?.nameTraditional || _brand.app?.name || _brand.nameTraditional || _brand.name

// 简→繁：知识库数据与本文件的文案都是简体，而站点内容的著作态是繁体
// （简体由前端 hanzi.js 在运行时转出）。此前这一步是手工做的、没进仓库，
// 于是产物与生成器长期对不上——跑一次就会把 200 条文案静默翻成简体。
// 词条优先于单字：签/历/复/获/发/干/荫 这类一简对多繁的字单字表里不收，只认词条，
// 避免「乾卦」被改成「干卦」。
//
// ⚠️ **没收录的简体字是原样放行的，不报错**（上一版注释在这里写的是「直接报错」，
// 与实现不符，已改正）。原样放行是刻意的：繁简同形的字占多数（上、船、造、地、口…），
// 逐个声明既啰嗦又没有收益。代价是**真·漏译不会自己冒出来**——建除宜忌改从
// huangli.json 取之后就漏过「上梁/坏垣/竖柱」三个词，是人工比对才发现的。
//
// 加了新文案之后请这样自查（OpenCC 不是本仓库依赖，故不进构建流程）：
//   uv run --no-project --with opencc-python-reimplemented python -c "
//     import json,opencc; cc=opencc.OpenCC('s2t')
//     d=json.load(open('frontend/public/codex-data/jianchu.json'))
//     ...把产物与 cc.convert(源文) 逐条对读..."
// 注意 OpenCC 也不是终审：扫舍→掃舍、纳采→納采 这类「简体字本身就是正确繁体」的情况，
// 盲信任何自动表都会改错，最终仍要人看一眼。
const S2T = JSON.parse(readFileSync(join(__dirname, 's2t-codex.json'), 'utf8'))
const S2T_PHRASES = Object.keys(S2T.phrase) // 已按长度降序，最长匹配优先
const AMBIGUOUS = new Set(S2T.ambiguous || [])
const ambiguousHits = new Map() // 未被词条覆盖的歧义字用法，收集后统一提示

function toTraditional(text, where) {
  let out = ''
  outer: for (let i = 0; i < text.length; i++) {
    // BRAND 取自 brand.json 的 nameTraditional，已是繁体，原样放行
    if (text.startsWith(BRAND, i)) { out += BRAND; i += BRAND.length - 1; continue }
    for (const ph of S2T_PHRASES) {
      if (ph.length > 1 && text.startsWith(ph, i)) { out += S2T.phrase[ph]; i += ph.length - 1; continue outer }
    }
    const c = text[i]
    if (S2T.char[c]) { out += S2T.char[c]; continue }
    // 歧义字没被词条命中：按语料里的多数写法放行（多数派若是「不变」就原样输出），
    // 但记下来统一提示——新写的文案若用的是少数派义项，得自己去 phrase 里补一条。
    if (AMBIGUOUS.has(c)) {
      const k = `${c}  ${text.slice(Math.max(0, i - 6), i + 7)}`
      if (!ambiguousHits.has(k)) ambiguousHits.set(k, where)
    }
    out += c
  }
  return out
}

// ---------- 一、八卦（8）：bagua.json ----------
const BAGUA_TALK = {
  乾: { sum: '三画全阳，象天——刚健向前、自强不息的那股劲。', chr: '刚健不息，主动、主父、主首领之象' },
  兑: { sum: '泽上有口，象喜悦——会说话、能交流，八卦里的开心果。', chr: '喜悦言说，主口舌、交流与欢愉' },
  离: { sum: '外阳内阴，象火——光明附丽，主文明与眼目。', chr: '附丽光明，主文明、目见与显达' },
  震: { sum: '一阳动于下，象雷——万物被春雷唤醒的那一下。', chr: '奋动而起，主声威、启动与长子之象' },
  巽: { sum: '一阴伏于下，象风——无孔不入、随物赋形的柔劲。', chr: '柔而能入，主风行、传布与进退' },
  坎: { sum: '一阳陷于二阴，象水——遇险不惧、流而不盈的心志。', chr: '险陷重重，主水流、耳听与心志之坚' },
  艮: { sum: '一阳止于上，象山——懂得停下来，稳如磐石。', chr: '知止而稳，主山止、手持与守成之德' },
  坤: { sum: '三画全阴，象地——厚德载物，包容万物的母性。', chr: '柔顺承载，主大地、包容与母养之德' },
}
function buildBagua() {
  const src = load('bagua.json').bagua
  return src.map((t) => {
    const talk = BAGUA_TALK[t.name]
    return {
      key: t.name,
      title: `${t.name} ${t.symbol} · ${t.nature}`,
      summary: talk.sum,
      body:
        `卦形${t.symbol}（画序自下而上）。五行属${t.wuxing}，先天数${t.xiantianNum}，后天居${t.houtianFang}。` +
        `取象：于自然为${t.nature}，于人为${t.family}，于身为${t.body}，于物为${t.animal}，断色取${t.color}。` +
        `其性曰「${t.character}」——${talk.chr}。`,
      source: '《说卦传》取象；断色取《梅花易数》（data/bagua.json）',
    }
  })
}

// ---------- 二、六十甲子（60）：ganzhi.json + bazi-rules.json 旬空 ----------
function buildGanzhi() {
  const gz = load('ganzhi.json')
  const ganMap = new Map(gz.tiangan.map((g) => [g.name, g]))
  const zhiMap = new Map(gz.dizhi.map((z) => [z.name, z]))
  const xun = load('bazi-rules.json').shenSha.kongWang.byXun
  const xunOf = new Map()
  for (const x of xun) for (const m of x.members) xunOf.set(m, x)
  return gz.jiazi.map((j) => {
    const g = ganMap.get(j.gan)
    const z = zhiMap.get(j.zhi)
    const x = xunOf.get(j.ganzhi)
    const cang = z.canggan.map((c) => c.gan).join('、')
    const fang = g.direction === '中' ? '居中央' : `位${g.direction}方`
    return {
      key: j.ganzhi,
      title: `${j.ganzhi} · ${j.nayin}`,
      summary: `六十甲子第${j.id}位：${j.gan}${g.wuxing}配${j.zhi}${z.wuxing}，生肖${z.shengxiao}，纳音${j.nayin}。`,
      body:
        `天干${j.gan}，${g.yinyang}${g.wuxing}，${fang}；地支${j.zhi}属${z.wuxing}，生肖${z.shengxiao}，内藏${cang}。` +
        `二者相配，纳音唤作「${j.nayin}」，五行归${j.nayinWuxing}。本柱在${x.xun}，旬空${x.kongWang.join('、')}。` +
        `纳音者，古人以声律配五行——批命取象时常用它。`,
      source: '《三命通会》纳音、《渊海子平》藏干（data/ganzhi.json）',
    }
  })
}

// ---------- 三、五行（5）：wuxing.json ----------
const WUXING_TALK = {
  木: { ti: '曲直', quote: '木曰曲直', plain: '能屈能伸、向上生长', sum: '生发条达之气——像春天草木，一心向上长。' },
  火: { ti: '炎上', quote: '火曰炎上', plain: '温热升腾、光明向上', sum: '炎热向上之气——像盛夏骄阳，明亮而热烈。' },
  土: { ti: '稼穑', quote: '土爰稼穑', plain: '播种收获、承载化育', sum: '承载化育之气——像大地稼穑，种下什么长什么。' },
  金: { ti: '从革', quote: '金曰从革', plain: '可熔可铸、主收敛裁断', sum: '收敛变革之气——像秋天肃杀，删繁就简。' },
  水: { ti: '润下', quote: '水曰润下', plain: '滋润万物、往低处流', sum: '滋润下行之气——像冬藏之水，柔而无所不至。' },
}
function buildWuxing() {
  const src = load('wuxing.json').wuxing
  return src.map((w) => {
    const t = WUXING_TALK[w.name]
    return {
      key: w.name,
      title: `${w.name} · ${t.ti}`,
      summary: t.sum,
      body:
        `《洪范》曰「${t.quote}」——${t.plain}。方位在${w.direction}，于时为${w.season}，其色${w.color}。` +
        `相生：${w.name}生${w.sheng}，${w.shengMe}生${w.name}；相克：${w.name}克${w.ke}，${w.keMe}克${w.name}。` +
        `${w.season}季当令为旺，非其时则休囚——看一行强弱，先看它逢的季节。`,
      source: '《尚书·洪范》五行之性；生克与旺衰见 data/wuxing.json',
    }
  })
}

// ---------- 四、紫微星曜（22 = 十四主星 + 四辅四煞）：ziwei.json ----------
const ZIWEI_MAJOR_TALK = {
  紫微: { ti: '帝座', sum: '众星之主，主尊贵与领导——气场全开，也容易自视甚高。', body: '北斗主星，诸星依它定位，故称帝座。入命者自带威仪，善统御全局；但孤高自负，得左辅右弼相佐方成大局。' },
  天机: { ti: '智星', sum: '主智慧机变——脑子转得快，想得多也容易多虑。', body: '主智慧谋略，心思细密、反应敏捷，宜谋划参赞之职；想得过多则劳神，宜学一门安身之技。' },
  太阳: { ti: '贵星', sum: '主博爱与名声——像太阳一样照人，白天生人尤旺。', body: '主光明博爱与名声，于六亲为父为夫。日生人得其旺，施而不求回报；落陷则辛劳多于收获。' },
  武曲: { ti: '财星', sum: '主财与行动力——刚毅果决，做事不拖泥带水。', body: '主财富与决断，行动力强、务实肯干，利财经武职；刚硬过头则显孤克，宜刚柔相济。' },
  天同: { ti: '福星', sum: '主福气与安逸——性子温和，懂得享受生活。', body: '主福泽安乐，性情温和、与世无争，晚年尤见其福；惰于进取是小病，得煞星激发反能成事。' },
  廉贞: { ti: '囚星', sum: '主品秩与才艺——亦正亦邪，纪律与浪漫并存。', body: '次桃花，既主品秩纪律又主才艺情感，性格多面；吉则显贵有为，凶则易涉是非，宜守规矩。' },
  天府: { ti: '库星', sum: '天上的财库——稳重保守，善守成、能包容。', body: '天上财库，厚重保守，善理财守成、处变不惊；进取心稍弱，宜与开创之星配合互补。' },
  太阴: { ti: '富星', sum: '主富与柔美——与田宅、母亲、妻子的缘分深。', body: '于六亲为母为妻，主田宅积蓄。夜生人得其旺，性情柔美细腻；落陷则于母妻缘分较浅。' },
  贪狼: { ti: '桃花星', sum: '主欲望与才艺——人缘桃花两旺，多才多艺。', body: '主欲望与才艺，交际长袖善舞，兼修玄学艺文；欲念既是动力也是考验，善用则成。' },
  巨门: { ti: '暗星', sum: '主口舌与研究——话锋犀利，善深究也易生是非。', body: '暗曜，主口舌是非，亦主深究隐微。口才与研究力俱佳，宜以口为业；出言宜留三分。' },
  天相: { ti: '印星', sum: '主辅佐与公正——像宰相的印信，衣食无忧。', body: '如宰相之印，公正协调、乐于辅佐，主衣食丰足；逢善则善、逢恶则恶，最看同宫之星。' },
  天梁: { ti: '荫星', sum: '主荫庇与原则——老成持重，是命里的贵人星。', body: '荫寿之星，主庇荫化解。有原则、老成持重，逢凶常有贵人接应；喜照拂他人，稍带孤性。' },
  七杀: { ti: '将星', sum: '主开创与权威——像冲锋的大将，一生多变动。', body: '主肃杀开创，性烈胆大、遇变不惧，宜开疆拓土之业；一生起伏较大，成败都来得快。' },
  破军: { ti: '耗星', sum: '主先破后立——变革路上的先锋。', body: '主破耗与开创，敢打破旧局面；破中有耗，宜谋定后动，得禄相配方能破而有成。' },
}
const ZIWEI_ASSIST_TALK = {
  左辅: { kind: '辅星', sum: '贵人助力之星——与右弼成对，主有人扶一把。', body: '主平辈贵人与助力，做事总有人搭手；与右弼夹辅主星（尤其紫微）最见其力。' },
  右弼: { kind: '辅星', sum: '与左辅成对的贵人星——主暗中有人帮衬。', body: '主暗中相助与好人缘，遇事常有转圜余地；与左辅同会，辅力倍增。' },
  文昌: { kind: '辅星', sum: '文墨科甲之星——读书考试、文书往来，都看它。', body: '主科甲文墨，聪明好学、气质清雅，利考试文书与功名。' },
  文曲: { kind: '辅星', sum: '口才才艺之星——与文昌一对，主能说会道。', body: '主口才辩才与才艺，与文昌一明一暗，同主聪慧风雅。' },
  擎羊: { kind: '煞星', sum: '刚烈之煞——一股敢冲敢抢的劲，用对了是锐气。', body: '主刚烈冲劲，敢拼敢抢；用得好是开路的锐气，用不好则伤人伤己，宜磨性子。' },
  陀罗: { kind: '煞星', sum: '纠缠之煞——事多拖延反复，却也磨出韧性。', body: '主拖延纠缠，事情多有反复；换个角度看亦主韧性，慢工可出细活。' },
  火星: { kind: '煞星', sum: '急火之煞——脾气急、动作快，逢贪狼反主横发。', body: '主急躁爆发，脾气来得快去得快；与贪狼同宫成「火贪」之格，反主奋起横发。' },
  铃星: { kind: '煞星', sum: '暗火之煞——闷声蓄力，沉住气反而能成事。', body: '主阴燃隐忍，性沉而韧；与贪狼同宫成「铃贪」之格，亦主蓄力而发。' },
}
function buildZiwei() {
  const z = load('ziwei.json')
  const majors = [...z.majorStars.ziweiSeries, ...z.majorStars.tianfuSeries]
  const out = majors.map((s) => {
    const t = ZIWEI_MAJOR_TALK[s.name]
    return {
      key: s.name,
      title: `${s.name} · ${t.ti}`,
      summary: t.sum,
      body: `十四主星之一，五行属${s.wuxing}，${s.dou}星系，化气为「${s.qihua}」。${t.body}`,
      source: '《紫微斗数全书》安星诀（data/ziwei.json）',
    }
  })
  for (const [name, t] of Object.entries(ZIWEI_ASSIST_TALK)) {
    const s = z.assistStars[name]
    out.push({
      key: name,
      title: `${name} · ${t.kind}`,
      summary: t.sum,
      body: `${t.kind === '辅星' ? '辅曜' : '煞曜'}。${t.body}安星以${s.basis}——${s.rule}。`,
      source: '《紫微斗数全书》安星诀（data/ziwei.json）',
    })
  }
  return out
}

// ---------- 五、建除十二神（12）：通书口径（与 agent/src/huangli.mjs YIJI 同表） ----------
// 只留展示文案（图鉴卡的一句话导语）。luck/yi/ji **一律从 huangli.json 取**，
// 见 buildJianchu()——从前这里存着完整的一份，与引擎、数据文件合计三份，已实测漂移。
const JIANCHU = [
  { key: '建', sum: '万物始生之日，气象一新，利于开头起步。' },
  { key: '除', sum: '除旧布新之日，扫去晦气，宜清理了结。' },
  { key: '满', sum: '丰盈圆满之日，满则易溢——喜事可行，大事慎动。' },
  { key: '平', sum: '平顺持中之日，诸事平平，宜修整安顿。' },
  { key: '定', sum: '安定成形之日，宜定盟约、定名分。' },
  { key: '执', sum: '固执把持之日，宜收拢抓紧，不宜远动。' },
  { key: '破', sum: '冲破克伐之日，诸吉皆避，唯宜拆旧除病。' },
  { key: '危', sum: '危而须慎之日，登高涉险莫逞强。' },
  { key: '成', sum: '万事有成之日，十二神里最利成事的时候。' },
  { key: '收', sum: '收敛纳藏之日，宜收账进货，不宜放出。' },
  { key: '开', sum: '开通顺遂之日，宜开市开工，百事可启。' },
  { key: '闭', sum: '闭塞收藏之日，宜封仓筑堤，不宜开张远行。' },
]
function buildJianchu() {
  // **luck / yi / ji 一律取 huangli.json，不用上面那份字面量。**
  //
  // 上面 JIANCHU 里保留的只有 sum（图鉴卡的一句话导语，是展示文案，数据文件里没有）。
  // 从前三处各存一份完整的宜忌：引擎、huangli.json、这里。实测已经漂了——
  // 引擎与本文件相同，但两者都比 huangli.json 少若干条，且「开」日多出一个别处没有的
  // 「开光」。图鉴上印的宜忌与缘主在黄历页看到的因此对不上。
  //
  // 现在引擎也改成以 huangli.json 为准（见 agent/src/huangli.mjs 的 yijiOf），
  // 这里跟上，三处才真的是同一份。
  const stars = Object.fromEntries(
    (load('huangli.json').jianchu?.stars || []).map((s) => [s.name, s]),
  )
  const missing = JIANCHU.filter((j) => !stars[j.key]).map((j) => j.key)
  if (missing.length) {
    throw new Error(
      `huangli.json 的 jianchu.stars 缺这几个建除星：${missing.join('、')}。` +
      '图鉴的宜忌以它为准，缺了就不能拿本文件里的旧字面量顶上——那正是三处漂移的来源。',
    )
  }
  return JIANCHU.map((j) => {
    const s = stars[j.key]
    return {
      key: j.key,
      title: `${j.key}日 · ${s.luck}`,
      summary: j.sum,
      body:
        `建除十二神随日轮值：日支与月建相同之日为「建」，此后一日一神、周而复始。` +
        `${j.key}日主${s.luck}。宜：${s.yi.join('、')}；忌：${s.ji.join('、')}。` +
        `宜忌为通书口径，作择日参考，非定论。`,
      source: '《协纪辨方书》系通书口径（事实源：docs/knowledge-base/data/huangli.json）',
    }
  })
}

// ---------- 六、二十四节气（24）：知识库 05 篇黄经/节中气口径 ----------
// [名, 黄经°, 节|中气, 公历近似月, 日, 换月支(仅节), 物候一句]
const JIEQI = [
  ['小寒', 285, '节', 1, 5, '丑', '一年中最冷的日子登场，数九寒天正当时。'],
  ['大寒', 300, '中气', 1, 20, null, '寒极而春近，冬天最后一个节气。'],
  ['立春', 315, '节', 2, 4, '寅', '四时之始，东风解冻，春天从这里算起。'],
  ['雨水', 330, '中气', 2, 19, null, '冰雪消融，雨水渐多，草木开始冒芽。'],
  ['惊蛰', 345, '节', 3, 6, '卯', '春雷乍动，惊醒蛰伏一冬的虫儿。'],
  ['春分', 0, '中气', 3, 21, null, '昼夜平分，春色也正中分。'],
  ['清明', 15, '节', 4, 5, '辰', '天清景明，踏青与祭扫两相宜。'],
  ['谷雨', 30, '中气', 4, 20, null, '雨生百谷，春播的最后一个窗口。'],
  ['立夏', 45, '节', 5, 6, '巳', '夏天开始，万物进入疯长的季节。'],
  ['小满', 60, '中气', 5, 21, null, '麦粒渐满未全满——将满未满，最有盼头。'],
  ['芒种', 75, '节', 6, 6, '午', '有芒之谷可种，夏收夏种两头忙。'],
  ['夏至', 90, '中气', 6, 21, null, '白昼最长的一天，阳极而一阴生。'],
  ['小暑', 105, '节', 7, 7, '未', '热气渐盛，还不到最热。'],
  ['大暑', 120, '中气', 7, 23, null, '一年中最热的时节，湿热交蒸。'],
  ['立秋', 135, '节', 8, 8, '申', '秋天开始，暑热未退而凉意暗生。'],
  ['处暑', 150, '中气', 8, 23, null, '暑气至此而止，天渐凉爽。'],
  ['白露', 165, '节', 9, 8, '酉', '昼夜温差拉大，清晨草上见白露。'],
  ['秋分', 180, '中气', 9, 23, null, '昼夜再度平分，此后夜渐长。'],
  ['寒露', 195, '节', 10, 8, '戌', '露气转寒，深秋的凉意上来了。'],
  ['霜降', 210, '中气', 10, 23, null, '初霜降下，秋天最后一个节气。'],
  ['立冬', 225, '节', 11, 7, '亥', '冬天开始，万物收藏。'],
  ['小雪', 240, '中气', 11, 22, null, '天气转寒，初雪将至。'],
  ['大雪', 255, '节', 12, 7, '子', '天愈寒雪愈盛，仲冬时节到了。'],
  ['冬至', 270, '中气', 12, 22, null, '白昼最短，阴极而一阳生，古人视为大节。'],
]
function buildJieqi() {
  return JIEQI.map(([name, deg, kind, m, d, zhi, talk]) => {
    const shu =
      kind === '节'
        ? `历法上属十二「节」：八字月柱自此换入${zhi}月。`
        : name === '冬至'
          ? `历法上属十二「中气」：冬至所在的农历月定为十一月，是历算的锚点；置闰也以中气有无为准。`
          : `历法上属十二「中气」：农历置闰以历月是否含中气为准。`
    return {
      key: name,
      title: `${name} · ${kind}`,
      summary: talk,
      body: `太阳行至黄经${deg}°为${name}，公历约${m}月${d}日前后交节。${talk}${shu}`,
      source: '知识库 05-历法与时间基准.md（黄经与节/中气口径）',
    }
  })
}

// ---------- 七、法器阁（13）：十三术仪式法器，slug 对齐 FAQI_OF_SYSTEM ----------
const FAQI = [
  { key: 'tongqian', name: '铜钱', shu: '六爻', sum: '三枚铜钱掷六次，一副六爻卦就起好了。', body: `金钱卦以三枚铜钱代蓍草：一掷得一爻，六掷成卦，字背之数定阴阳老少。自纳甲法流传以来，此法因简便而最为通行。在${BRAND}起一次六爻卦，此器即点亮。` },
  { key: 'suanchou', name: '算筹', shu: '梅花易数', sum: '以数起卦的算筹——万物皆可入卦。', body: '梅花易数不拘蓍钱，见数起卦：年月日时、字数声音皆可成卦。算筹是古人计数推演之器，正合「万物皆数」的梅花心法。行一次梅花易数，此器即点亮。' },
  { key: 'mingshu', name: '命书', shu: '八字', sum: '生辰化作四柱八字，写在命书上慢慢参详。', body: '命书载人生辰四柱——年月日时各一柱干支，合为八字。子平之学据此论五行旺衰、十神格局。排一次八字，此器即点亮。' },
  { key: 'xingpan', name: '星盘', shu: '紫微斗数', sum: '十二宫布满星曜，一张星盘看尽命宫百态。', body: '紫微斗数依生辰安十四主星于十二宫，谓之星盘。宫宫有主题，星星有性情，命身二宫尤为紧要。排一次紫微盘，此器即点亮。' },
  { key: 'tongshu', name: '通书', shu: '黄历', sum: '老黄历——今日宜忌、建除吉凶，翻开便知。', body: '通书即民间老黄历，载建除十二神与每日宜忌。旧时人家婚丧嫁娶、动土出行，都先翻通书择个日子。看一次黄历，此器即点亮。' },
  { key: 'chaizibi', name: '拆字笔', shu: '测字', sum: '一字入手，拆开来便是一卦。', body: '测字以字形拆解见机：添笔减画、离合部首，皆可成断。一支拆字笔，写的是你心头那个字。测一次字，此器即点亮。' },
  { key: 'mingtie', name: '名帖', shu: '姓名学', sum: '名字的笔画五行，都写在这张名帖上。', body: '名帖载姓名笔画与三才五格之数。姓名学以笔画数理配五行，参详名字与人的呼应。参详一次姓名，此器即点亮。' },
  { key: 'luopan', name: '罗盘', shu: '风水', sum: '堪舆家的指南针——层层刻度，一盘定方位。', body: '罗盘以磁针定向，盘面层层刻着八卦、干支与二十四山。风水家凭它审山向、定宅卦。参详一次风水，此器即点亮。' },
  { key: 'qiantong', name: '签筒', shu: '求签', sum: '摇一摇签筒，抽一支签，讨个心安。', body: `签筒盛签支，摇而抽之，以签诗提点心事。${BRAND}签谱为平台原创，服务端随机透明抽取，不联生辰。求一次签，此器即点亮。` },
  { key: 'dunjiapan', name: '遁甲盘', shu: '奇门遁甲', sum: '天地人三盘旋转，奇门遁甲的式盘。', body: '奇门遁甲布三奇六仪于九宫，天、地、人盘层层旋转，谓之式盘。古称帝王之学，多用于择时定向。起一次奇门局，此器即点亮。' },
  { key: 'shipan', name: '六壬式盘', shu: '大六壬', sum: '天盘地盘一转，十二神将各归其位。', body: '大六壬以天地二盘起课：天盘随时旋转，配十二神将定四课三传。与奇门、太乙并称三式。起一次六壬课，此器即点亮。' },
  { key: 'tongjing', name: '铜镜', shu: '相术', sum: '对镜观容——相由心生，镜里见气色。', body: `相术观面部三停五官、气色神态，铜镜正是自照之器。${BRAND}相面为趣味参详，观其大略，不作断命。参详一次面相，此器即点亮。` },
  { key: 'taiyichou', name: '太乙筹', shu: '太乙神数', sum: '三式之一的太乙神数，以筹推演大势。', body: '太乙神数以太乙行九宫推算时运，古人多用以占岁运大势，与奇门、六壬并称三式。太乙筹即推演所用的算筹。起一次太乙局，此器即点亮。' },
]
function buildFaqi() {
  return FAQI.map((f) => ({
    key: f.key,
    title: `${f.name} · ${f.shu}之器`,
    summary: f.sum,
    body: f.body,
    source: `${BRAND}法器谱（平台整理）`,
  }))
}

// ---------- 八、千问签文（按签库）：qiufu-qian.json ----------
const CN_NUM = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
function cnNum(n) {
  if (n < 10) return CN_NUM[n]
  if (n === 10) return '十'
  if (n < 20) return `十${CN_NUM[n % 10]}`
  return `${CN_NUM[Math.floor(n / 10)]}十${n % 10 ? CN_NUM[n % 10] : ''}`
}
function buildQianwen() {
  const table = load('qiufu-qian.json')
  return table.map((q) => ({
    key: `qian-${q.num}`,
    title: `第${cnNum(q.num)}签 · ${q.level}`,
    summary: q.plain,
    body: `签诗：「${q.poem.join('，')}。」\n白话：${q.plain}\n提点：${q.scene}`,
    source: `${BRAND}原创签谱（随机抽取，不联生辰）`,
  }))
}

// ---------- 九、神煞（按规则表）：bazi-rules.json shenSha ----------
const SHENSHA = [
  { key: '天乙贵人', ti: '吉神之首', sum: '吉神之首——命里带它，关键时刻总有人拉一把。', body: '众吉神之首，主逢凶化吉、遇难呈祥，一生易得贵人提携。查法以日干见地支：甲戊庚见丑未，乙己见子申，丙丁见亥酉，壬癸见卯巳，辛见午寅（各派小异，此取常用一版）。' },
  { key: '桃花', ti: '咸池', sum: '人缘与魅力之星——异性缘、艺术缘都从这里看。', body: '又名咸池，主人缘、魅力与情缘，艺文之才亦看它。查法以年支或日支所属三合局：申子辰见酉，寅午戌见卯，巳酉丑见午，亥卯未见子。' },
  { key: '驿马', ti: '迁动', sum: '走动之星——搬家、出差、远行，都应在它身上。', body: '主走动迁移，出行、调动、奔波之象，动中求财者喜见。查法以三合局：申子辰见寅，寅午戌见申，巳酉丑见亥，亥卯未见巳。' },
  { key: '华盖', ti: '孤高', sum: '孤高之星——才华与孤独常常一起来。', body: '主孤高与才艺，亲近玄学艺文，性喜独处。查法取三合局墓库之支：申子辰见辰，寅午戌见戌，巳酉丑见丑，亥卯未见未。' },
  { key: '羊刃', ti: '刃星', sum: '刚烈之刃——冲劲十足，用好是锐气，用偏是锋伤。', body: '主刚烈极端之气，是把双刃剑：旺时敢作敢当，过则易伤人伤己。仅五阳干有刃：甲见卯，丙戊见午，庚见酉，壬见子（阴干有无，各派存议）。' },
  { key: '禄神', ti: '食禄', sum: '食禄之星——命里带禄，衣食自有着落。', body: '日干临官得禄之位，主食禄俸给、衣食有靠。查法：甲见寅，乙见卯，丙戊见巳，丁己见午，庚见申，辛见酉，壬见亥，癸见子。' },
  { key: '文昌', ti: '文墨', sum: '文墨之星——读书人最盼它照命。', body: '主聪明文墨，利读书考试、文书功名。查法以日干见地支：甲见巳，乙见午，丙戊见申，丁己见酉，庚见亥，辛见子，壬见寅，癸见卯。' },
  { key: '空亡', ti: '旬空', sum: '旬空之位——落了空亡，事情常有名无实。', body: '又称旬空：每旬十日，天干十而地支十二，轮不到的两支即为空亡。所值之支力量虚化，吉凶皆打折扣；逢冲逢合，反可填实。查法按日柱所在旬定，每旬空两支。' },
]
function buildShensha() {
  return SHENSHA.map((s) => ({
    key: s.key,
    title: `${s.key} · ${s.ti}`,
    summary: s.sum,
    body: s.body,
    source: '《渊海子平》《三命通会》神煞（data/bazi-rules.json）',
  }))
}

// ---------- 校验 + 落盘 ----------
const EXPECT = { gua: 64, junzi: 64, bagua: 8, ganzhi: 60, wuxing: 5, ziwei: 22, jianchu: 12, jieqi: 24, faqi: 13, shensha: 8 }
const FAQI_SLUGS = new Set(['tongqian', 'suanchou', 'mingshu', 'xingpan', 'tongshu', 'chaizibi', 'mingtie', 'luopan', 'qiantong', 'dunjiapan', 'shipan', 'tongjing', 'taiyichou'])

function check(codex, entries) {
  const n = EXPECT[codex]
  if (n != null && entries.length !== n) throw new Error(`${codex}: 条目数 ${entries.length} ≠ 预期 ${n}`)
  if (!entries.length) throw new Error(`${codex}: 空册`)
  const keys = new Set()
  for (const e of entries) {
    for (const f of ['key', 'title', 'summary', 'body', 'source']) {
      if (typeof e[f] !== 'string' || !e[f].trim()) throw new Error(`${codex}/${e.key}: 字段 ${f} 缺失或为空`)
    }
    if (keys.has(e.key)) throw new Error(`${codex}: key 重复 ${e.key}`)
    keys.add(e.key)
    if (e.body.length > 300) throw new Error(`${codex}/${e.key}: body ${e.body.length} 字超 300`)
  }
  if (codex === 'gua') {
    // 卦录是唯一一册正文之外还带结构化经文的：爻辞按爻分条、彖传独立成段、
    // 错综互三卦要能点开。这里逐条数，是因为上游 hexagrams-full.json 换个字段名
    // 就会让它们静静变成 undefined——正文照样生成，卦录页却空了半边。
    let yao = 0
    for (const e of entries) {
      const d = e.data || {}
      if (!Array.isArray(d.yaoci) || d.yaoci.length !== 6) {
        throw new Error(`gua/${e.key}: 爻辞应为六条，实为 ${d.yaoci?.length ?? '缺'}`)
      }
      for (const y of d.yaoci) {
        if (!String(y.text || '').trim()) throw new Error(`gua/${e.key}: ${y.name || '某爻'} 爻辞为空`)
      }
      yao += d.yaoci.length
      if (!String(d.tuan || '').trim()) throw new Error(`gua/${e.key}: 缺彖传`)
      for (const k of ['cuo', 'zong', 'hu']) {
        if (!d[k]?.name) throw new Error(`gua/${e.key}: 缺${k}卦`)
      }
    }
    if (yao !== 384) throw new Error(`gua: 爻辞合计 ${yao} 条 ≠ 384`)
    // 用九/用六是乾坤独有，多出来或少一个都说明源数据串了。
    const yong = entries.filter((e) => e.data?.yong).map((e) => e.key).sort()
    if (yong.join(',') !== '乾,坤') throw new Error(`gua: 用九/用六应只在乾坤，实为 ${yong.join(',') || '无'}`)
  }
  if (codex === 'faqi') {
    for (const k of keys) if (!FAQI_SLUGS.has(k)) throw new Error(`faqi: 非法 slug ${k}`)
  }
  if (codex === 'jieqi') {
    const names = new Set(JIEQI.map((t) => t[0]))
    if (names.size !== 24) throw new Error('jieqi: 节气名重复')
  }
}


// ---------- 十、六十四卦录 · 甲套「自然之象」与乙套「君子箴言」 ----------
// 这两册从前是 frontend/public/ 下两个**手工维护、没有生成器**的 JSON
// （gua-codex.json / junzi-codex.json），而它们的每一个字段都能从
// hexagrams-full.json 推出来——等于把权威数据抄了一份放在没人对账的地方。
//
// 抄出来的错已经真的发生了：泰卦与姤卦的大象辞主语是「后」（君主），
// 手工那份写成了「後」（之后）。这是典型的一简对多繁，连 OpenCC 的字表也会转错，
// 所以下面用 phrase 词条钉死（见 s2t-codex.json 的 后以财成 / 后以施命）。
//
// 现在两册都由本文件从底本生成，并落进 codex-data/ 与其余九册同构：
// 顶层 {entries:[{key,title,summary,body,source,img,data}]}。
// data 里放的是卦录 UI 要的结构化字段（象、上下卦、五行、宫位…），
// 前五个字段则让它们与其余九册一样能被后端播种、被道长检索。
const HEX = () => load('hexagrams-full.json').hexagrams

/** 大象辞「天行健；君子以自強不息。」→ 象=天行健，主语=君子，行动=自強不息。 */
function splitDaxiang(daxiang) {
  const text = String(daxiang || '')
  const [imagery = '', tail = ''] = text.split('；')
  const m = /^(.{1,3}?)以(.+?)。?$/.exec(tail)
  return { imagery: imagery.trim(), subj: m ? m[1] : '', action: m ? m[2] : '' }
}

const pad2 = (n) => String(n).padStart(2, '0')

// 错/综/互三卦在源数据里是 id，落到卦录要能点开，故在这里换成 {id,name} —
// 前端不该自己再存一份 id→名字的表。序卦号(xugua)恒等于 id，不是关系，不收。
function buildGua() {
  const nameById = new Map(HEX().map((h) => [h.id, h.name]))
  // key 与 name 是同一个字，分两份存是因为它们的归宿不同：key 落进 KEEP 保持简体，
  // 与 entry_key 对得上（卦录靠它跳转）；name 会被转成繁体，是显示用的那一份。
  // 只留 name 的话，「离」变「離」，前端拿它查 entry_key='离' 永远查不到。
  const rel = (id) => (nameById.has(id) ? { id, key: nameById.get(id), name: nameById.get(id) } : null)
  return HEX().map((h) => {
    const { imagery } = splitDaxiang(h.daxiang)
    const g = h.guagong || {}
    return {
      key: h.name,
      title: `${h.name} ${h.symbol} · ${imagery}`,
      summary: h.meaning,
      // 彖传进正文，是为了让道长按「彖曰」的措辞也能检索到这一卦；
      // 三百八十四条爻辞走 data.yaoci（按爻分条，正文塞不下也不该塞）。
      body:
        `卦辞：${h.originalText}` +
        `大象：${h.daxiang}` +
        `彖：${h.tuan}` +
        `上${h.composition.upper}下${h.composition.lower}，五行属${h.wuxing}，居${g.palaceName}${g.rank}。`,
      source: '《周易》卦爻辞与《彖传》《大象传》（data/hexagrams-full.json）',
      img: `/dao-flat/gua/gua-${pad2(h.id)}.webp`,
      data: {
        id: h.id, symbol: h.symbol, guaci: h.originalText, daxiang: h.daxiang,
        imagery, upper: h.composition.upper, lower: h.composition.lower,
        wuxing: h.wuxing, palace: g.palace, palaceName: g.palaceName, rank: g.rank,
        tuan: h.tuan,
        yaoci: h.yaoci.map((y) => ({ pos: y.pos, name: y.name, text: y.text })),
        yong: h.yong ? { name: h.yong.name, text: h.yong.text } : null,
        cuo: rel(h.cuo), zong: rel(h.zong), hu: rel(h.hu),
      },
    }
  })
}

function buildJunzi() {
  return HEX().map((h) => {
    const { subj, action } = splitDaxiang(h.daxiang)
    return {
      key: h.name,
      title: `${h.name} · ${action}`,
      // 主语不都是「君子」：六十四卦里先王 7、后 2、上 1、大人 1，其余才是君子。
      // 手工那份把「后」一律写成君子/後，这里照底本出。
      summary: `${subj}以${action}`,
      body: `${h.name}卦大象：${h.daxiang}取其「${subj}以${action}」一句，是这一卦落到人身上的做法。`,
      source: '《周易·大象传》（data/hexagrams-full.json）',
      img: `/dao-flat/junzi/junzi-${pad2(h.id)}.webp`,
      data: { id: h.id, subj, action },
    }
  })
}


// ---------- 产出：随包的图鉴数据 ----------
const OUT = join(ROOT, 'frontend/src/local/codex-data.json')

function main() {
  const converted = {}
  const books = {
    bagua: buildBagua(),
    ganzhi: buildGanzhi(),
    wuxing: buildWuxing(),
    ziwei: buildZiwei(),
    jianchu: buildJianchu(),
    jieqi: buildJieqi(),
    faqi: buildFaqi(),
    qianwen: buildQianwen(),
    shensha: buildShensha(),
    gua: buildGua(),
    junzi: buildJunzi(),
  }
  for (const [codex, entries] of Object.entries(books)) {
    check(codex, entries)
    // key 是与引擎输出对匹的标识符，必须保持简体；其余展示字段转繁。
    // key 与 img 保持原样：前者是与引擎输出对匹的标识符，后者是文件路径。
    // data 是嵌套对象，必须**递归**转——不递归的话卦录里的卦辞、大象辞、
    // 上下卦、宫位全是简体，而同一张卡上的 title/summary 是繁体，一眼就穿帮。
    // data.palace 例外：它是索引键（按宫分组用），与 key 同一性质。
    // subj 也不转：大象辞的主语只有君子/先王/后/上/大人五种，**五个在繁体里写法完全相同**，
    // 而单字「后」会被 char 表按多数义项（之后）转成「後」——正是手工那份犯过的错。
    const KEEP = new Set(['key', 'img', 'palace', 'subj'])
    const convertDeep = (value, where) => {
      if (typeof value === 'string') return toTraditional(value, where)
      if (Array.isArray(value)) return value.map((x, i) => convertDeep(x, `${where}[${i}]`))
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(
          ([k, v]) => [k, KEEP.has(k) ? v : convertDeep(v, `${where}.${k}`)],
        ))
      }
      return value
    }
    const traditional = entries.map((e) => Object.fromEntries(
      Object.entries(e).map(([k, v]) => [k, KEEP.has(k) ? v : convertDeep(v, `${codex}.${e.key}.${k}`)]),
    ))
    converted[codex] = traditional
    console.log(`${codex}  ${entries.length} 条`)
  }
  const body = JSON.stringify(converted) + '\n'
  const total = Object.values(books).reduce((sum, entries) => sum + entries.length, 0)
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (process.argv.includes('--check')) {
    if (current !== body) {
      console.error('\nfrontend/src/local/codex-data.json 与生成结果不一致：重跑 node tools/data/build-codex-data.mjs')
      process.exit(1)
    }
    console.log(`\n共 ${total} 条，文件与生成结果一致。`)
    return
  }
  if (current === body) console.log(`\n共 ${total} 条，内容没有变化。`)
  else {
    writeFileSync(OUT, body, 'utf8')
    console.log(`\n共 ${total} 条 → frontend/src/local/codex-data.json`)
  }
  if (ambiguousHits.size) {
    console.log(`\n提示：${ambiguousHits.size} 处一简对多繁的字按多数写法放行，若义项不对请在 tools/data/s2t-codex.json 的 phrase 补词条：`)
    for (const [k, where] of ambiguousHits) console.log(`  ${k}   (${where})`)
  }
}

main()
