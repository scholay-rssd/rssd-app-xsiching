// 术数引擎的 HTTP 面。
//
// 处理器全部来自 ../*.mjs（确定性排盘与断法，禁 LLM 硬算）。这一层只做路由与错误包装，
// 与智能体那套路由（server/http.ts）共用同一个进程、同一个端口——
// HTTP 兼容面仅供带 bearer 的内部确定性调用。随机能力只允许 Agent Tool 通过
// executeEngine() 在进程内调用，避免出现可绕开 Agent 的重摇入口。
//
// 红线仍在处理器里，不在这一层：
//   /liuyao/cast   服务端 CSPRNG 起卦（熵源在此，防「挑卦」）
//   /liuyao/build  纯装卦（由已落库的 lines 重放）——引擎保持纯函数、可水平扩展

import { castChart, castLines, buildChart } from '../../liuyao.mjs'
import { castByTime, castByNumbers } from '../../meihua.mjs'
import { computeCezi } from '../../cezi.mjs'
import { huangliDay } from '../../huangli.mjs'
import { huangliMonth } from '../../wannianli.mjs'
import { computeBazi } from '../../bazi.mjs'
import { birthConvert } from '../../birth-convert.mjs'
import { computeDayun, liunian } from '../../bazi-dayun.mjs'
import { analyzeBazi } from '../../bazi-duanfa.mjs'
import { analyzeZiwei } from '../../ziwei-duanfa.mjs'
import { analyze as liuyaoAnalyze } from '../../liuyao-duanfa.mjs'
import { computeDaxian } from '../../ziwei-daxian.mjs'
import { computeZiwei } from '../../ziwei.mjs'
import { computeXingming } from '../../xingming.mjs'
import { computeFengshui } from '../../fengshui.mjs'
import { drawQian } from '../../qiufu.mjs'
import { computeQimen } from '../../qimen.mjs'
import { castLiuRen } from '../../daliuren.mjs'
import { authOK } from '../auth.ts'

const toDate = (s: unknown) => (s ? new Date(s as string) : new Date())

/** 输入不合法 → 400，让调用方知道该改什么；内部错才 500，那是我们的锅。 */
class BadRequest extends Error {
  statusCode = 400
}
const badReq = (msg: string) => new BadRequest(msg)

const requireBirthHour = (b: any, method: string) => {
  if (!Number.isInteger(b?.hour) || b.hour < 0 || b.hour > 23) {
    throw badReq(`invalid_input: ${method}排盘需要明确的 0..23 出生时辰；未知时辰不得默认成午时`)
  }
  return b.hour
}

const ROUTES: Record<string, (b: any) => unknown> = {
  'GET /health': () => ({ ok: true, service: '8tri-agent', engines: ['liuyao', 'meihua', 'huangli', 'bazi', 'ziwei'] }),

  // 六爻：服务端起卦（熵源在此）
  'POST /liuyao/cast': (b) => castChart({ question: b.question || null, date: toDate(b.date), dayGanzhi: b.dayGanzhi }),
  // 六爻问卜仪式：一次生成并返回可冻结的六爻与对应盘面，后续只逐爻揭示。
  'POST /liuyao/prepare': (b) => {
    const lines = castLines()
    return {
      lines,
      chart: buildChart(lines, { question: b.question || null, date: toDate(b.date), dayGanzhi: b.dayGanzhi }),
    }
  },
  // 六爻：纯装卦（从已定 lines 重放，供后端持久化后调用）
  // 断法层：装卦只给「盘上有什么」，这里给「盘该怎么断」——
  // 用神/元忌神/旺衰/月破/进退/应期。全是规则，写成代码就永远正确。
  'POST /liuyao/analyze': (b) => {
    const chart = b.chart || buildChart(b.lines, { dayGanzhi: b.dayGanzhi, date: toDate(b.date) })
    // 月建以**盘上的**为准：它是起卦日期算出来的，不该问模型要。
    // 调用方传的只作回退（回放没带月建的旧盘时用）。
    const monthZhi = chart?.month?.zhi || b.monthZhi || null
    return { chart, duanfa: liuyaoAnalyze(chart, {
      question: b.question || '', yongshen: b.yongshen || null, monthZhi,
    }) }
  },
  'POST /liuyao/build': (b) => {
    if (!Array.isArray(b.lines)) throw badReq('lines 必填（长度6，初→上）')
    return buildChart(b.lines, { question: b.question || null, date: b.date ? toDate(b.date) : undefined, year: b.year, month: b.month, day: b.day, dayGanzhi: b.dayGanzhi })
  },

  // 梅花
  'POST /meihua/time': (b) => castByTime({ yearZhi: b.yearZhi, month: b.month, day: b.day, hourZhi: b.hourZhi }),
  'POST /meihua/numbers': (b) => castByNumbers(b.a, b.b),

  // 黄历
  // detail 默认**开**：单日黄历本来就该是丰满的那一版（干支三柱、生肖纳音、农历、
  // 节气交节时刻、节日、值神、二十八宿、彭祖百忌、冲煞）。
  // 月视图那三十次调用不走这条路由（wannianli 直接 import huangliDay，不传 detail）。
  'POST /huangli/day': (b) => {
    const hasSelector = b.date || b.year || b.month || b.day || b.dayGanzhi
    return huangliDay({
      // 完全空参才是「今日」；残缺的年月日仍交给引擎明确报错，不能悄悄换成今天。
      date: b.date ? toDate(b.date) : (!hasSelector ? new Date() : undefined),
      year: b.year, month: b.month, day: b.day,
      dayGanzhi: b.dayGanzhi, monthZhi: b.monthZhi, detail: b.detail !== false,
    })
  },
  // 万年历：整月日历格（农历/节气/节日一并给全，前端铺格不再逐日请求）
  'POST /huangli/month': (b) => huangliMonth({ year: b.year, month: b.month }),

  // 八字四柱（论命）
  'POST /ziwei/daxian': (b) => {
    requireBirthHour(b, '紫微')
    // b 原样透传：时基与八字同一条（一律真太阳时，缺经度按 120°E），见 computeZiwei。
    // KB 05 要求「产品必须把这一差异显示出来」——盘上的 trueSolar 字段就是那个显示位。
    const chart = computeZiwei(b)
    // 断法层随盘合成（庙旺落陷 + 三方四正）：解读时模型照盘说，不再凭记忆现推。
    // 亮度表只收 KB 已锚定的格子，缺格如实标 kb-gap——绝不编造。
    return {
      ...chart,
      // 性别原样传下去，**不填默认值**：缺性别时大限顺逆无从判定，
      // 引擎会返回 unavailable 而不是按男算。默认按男 = 女命整条时间轴反向。
      daxian: computeDaxian(chart, { gender: b.gender }),
      duanfa: analyzeZiwei(chart),
    }
  },
  'POST /bazi/dayun': (b) => {
    requireBirthHour(b, '八字')
    const bazi = computeBazi(b)
    // 断法层随盘合成（得令/得地/得势 → 强弱倾向 + 扶抑用神候选，临界带标 disputed）：
    // 「身强身弱」从前全靠模型现推，同一张八字两次问可能得出相反结论——这正是治它的。
    return {
      ...bazi,
      // 同上：不替缘主假设性别（见 computeDayun 里的 unavailable 分支）
      dayun: computeDayun({ ...b, gender: b.gender,
        yearGan: bazi.pillars[0].gan, monthGanzhi: bazi.pillars[1].ganzhi }),
      duanfa: analyzeBazi(bazi),
    }
  },
  'POST /liunian': (b) => ({ years: liunian(b.from, b.to) }),
  'POST /bazi/analyze': (b) => {
    if (!b.chart?.pillars) throw badReq('八字断法需已冻结的 chart')
    return { duanfa: analyzeBazi(b.chart) }
  },
  'POST /ziwei/analyze': (b) => {
    if (!b.chart) throw badReq('紫微断法需已冻结的 chart')
    return { duanfa: analyzeZiwei(b.chart) }
  },
  'POST /bazi': (b) => {
    if (!b.year || !b.month || !b.day) throw badReq('八字需 year/month/day')
    requireBirthHour(b, '八字')
    return computeBazi({ year: b.year, month: b.month, day: b.day, hour: b.hour, minute: b.minute, longitude: b.longitude, lateZiNextDay: b.lateZiNextDay })
  },
  // 生辰换算预览：公历 → 农历文案 + 四柱（公共日用，不算大运）
  'POST /calendar/birth': (b) => {
    if (!b.year || !b.month || !b.day) throw badReq('生辰换算需 year/month/day')
    return birthConvert({
      year: b.year, month: b.month, day: b.day,
      hour: b.hour, minute: b.minute, longitude: b.longitude,
    })
  },

  // 紫微斗数（论命·十二宫命盘）
  'POST /ziwei': (b) => {
    if (!b.year || !b.month || !b.day) throw badReq('紫微需 year/month/day')
    requireBirthHour(b, '紫微')
    // minute/longitude 从前在这条路由上被丢掉：7:20 当 7:00 排、报了出生地也当没报，
    // 于是同一份生辰走 /ziwei 与走 /ziwei/daxian 能排出两张盘。
    return computeZiwei({
      year: b.year, month: b.month, day: b.day,
      hour: b.hour, minute: b.minute, longitude: b.longitude, lateZiNextDay: b.lateZiNextDay,
    })
  },

  // 测字：熵源是缘主自己写的那个字（不由服务端掷），拆法由模型给，
  // 这里只把笔画折成卦——且笔画查不到就不折（见 cezi.mjs 开头）。
  'POST /cezi': (b) => {
    if (!b.char) throw badReq('测字需 char')
    return computeCezi({ char: b.char, upper: b.upper, lower: b.lower, note: b.note })
  },

  // 姓名五格三才（传统说法）
  'POST /xingming': (b) => {
    if (!b.surname || !b.given) throw badReq('姓名需 surname/given')
    return computeXingming({ surname: b.surname, given: b.given, gender: b.gender })
  },

  // 八宅风水（游年八星方位）
  'POST /fengshui': (b) => {
    if (!b.year) throw badReq('风水需 year')
    // 月日可选：给了就按立春定命年，没给则在盘上标出未调整（见 fengshui.mjs 的 resolveMingYear）
    return computeFengshui({ year: b.year, month: b.month, day: b.day, gender: b.gender, facing: b.facing })
  },

  // 福缘求签（透明随机）
  'POST /qiufu': () => drawQian(),

  // 时家奇门遁甲（转盘法真起局）
  'POST /qimen': (b) => {
    if (!b.year || !b.month || !b.day) throw badReq('奇门需 year/month/day')
    return computeQimen({ y: b.year, m: b.month, d: b.day, hour24: b.hour ?? 0, minute: b.minute ?? 0, dayChangeRule: b.dayChangeRule })
  },

  // 大六壬（月将加时真起课）
  'POST /liuren': (b) => {
    if (!b.year && !b.dayGanzhi) throw badReq('六壬需 year/month/day 或 dayGanzhi')
    return castLiuRen({ y: b.year, m: b.month, d: b.day, hour24: b.hour, dayGanzhi: b.dayGanzhi, hourZhi: b.hourZhi, yueJiang: b.yueJiang })
  },
}

/**
 * Execute one deterministic engine capability in-process.
 *
 * The Agent tool runtime and the HTTP compatibility surface deliberately share
 * this single dispatcher.  Divination orchestration therefore lives with the
 * Agent tools; FastAPI no longer needs a second system-name switch or a cast
 * whitelist merely to reach the same JavaScript functions.
 */
export async function executeEngine(path: string, body: Record<string, unknown> = {}): Promise<unknown> {
  const fn = ROUTES[`POST ${path}`];
  if (!fn) throw badReq(`unknown engine capability: ${path}`);
  return await fn(body);
}


export async function handleEngineHTTP(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (!authOK(req)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }
  // These capabilities consume entropy. They remain available to the in-process Agent
  // dispatcher, but never through HTTP—even to authenticated backend compatibility calls.
  if (["/liuyao/cast", "/liuyao/prepare", "/qiufu"].includes(url.pathname)) {
    return new Response(JSON.stringify({ error: "agent_tool_only" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }
  const key = `${req.method} ${url.pathname}`;
  const fn = ROUTES[key];
  if (!fn) {
    return new Response(JSON.stringify({ error: "not_found", path: url.pathname }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }
  let body: any = {};
  if (req.method === "POST") {
    body = await req.json().catch(() => ({}));
  }
  try {
    const data = req.method === "POST"
      ? await executeEngine(url.pathname, body ?? {})
      : await fn(body ?? {});
    return new Response(JSON.stringify(data), {
      headers: { "content-type": "application/json" },
    });
  } catch (e) {
    // 输入不合法（缺字段、越界）与内部错分开：前者 400 让调用方能改，后者 500 才是我们的锅
    const msg = String((e as Error)?.message ?? e);
    // 用异常类型判，不用正则猜文案——文案一改，正则就悄悄失效了
    const bad = e instanceof BadRequest || (e as { statusCode?: number })?.statusCode === 400;
    return new Response(JSON.stringify({ error: bad ? "bad_request" : "engine_error", message: msg }), {
      status: bad ? 400 : 500,
      headers: { "content-type": "application/json" },
    });
  }
}
