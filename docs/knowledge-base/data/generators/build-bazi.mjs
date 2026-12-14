// build-bazi.mjs — 程序生成「八字四柱规则表（不含历法引擎）」
// 运行：node build-bazi.mjs  → 产出 ../bazi-rules.json
// 无第三方依赖（Node ESM）。所有可推导表一律程序生成 + 锚点 assert。
//
// 编码/口径约定（与 99-数据校验报告默认口径一致）：
//  - 天干序 0..9 = 甲乙丙丁戊己庚辛壬癸
//  - 地支序 0..11 = 子丑寅卯辰巳午未申酉戌亥
//  - 十神：地支取「本气藏干」的天干阴阳来定十神（藏干本气口径），
//    此口径可自动消解「地支纪序阴阳 vs 藏干本气阴阳」的子午巳亥分歧。
//  - 十二长生：阳干顺行、阴干逆行（锁《子平真诠》逆行说 = 99 默认）。
//  - 本表不含二十四节气交节时刻 / 真太阳时 / 连续干支纪日（精确历法层，二期实现）。

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '..', 'bazi-rules.json');

const SCRIPT = 'build-bazi.mjs';

// ───────────────────────────── 基础常量 ─────────────────────────────
const GAN = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];

// 天干五行/阴阳
const GAN_WUXING = ['木', '木', '火', '火', '土', '土', '金', '金', '水', '水'];
const GAN_YINYANG = ['阳', '阴', '阳', '阴', '阳', '阴', '阳', '阴', '阳', '阴'];

// 地支五行 + 生肖 + 时辰
const ZHI_WUXING = ['水', '土', '木', '木', '土', '火', '火', '土', '金', '金', '土', '水'];
const ZHI_YINYANG_XU = ['阳', '阴', '阳', '阴', '阳', '阴', '阳', '阴', '阳', '阴', '阳', '阴']; // 纪序阴阳
const ZHI_SHENGXIAO = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];
const ZHI_HOUR = ['23:00–01:00', '01:00–03:00', '03:00–05:00', '05:00–07:00', '07:00–09:00',
  '09:00–11:00', '11:00–13:00', '13:00–15:00', '15:00–17:00', '17:00–19:00', '19:00–21:00', '21:00–23:00'];

// 五行生克
const SHENG = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' }; // A生B
const KE = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' };     // A克B

// ───────────────────────────── 六十甲子 ─────────────────────────────
// 程序生成 60 组：干 = n%10，支 = n%12
const LIUSHI_JIAZI = Array.from({ length: 60 }, (_, n) => ({
  index: n + 1,           // 1..60
  ganIdx: n % 10,
  zhiIdx: n % 12,
  gan: GAN[n % 10],
  zhi: ZHI[n % 12],
  ganzhi: GAN[n % 10] + ZHI[n % 12],
}));

// ─────────────────────── 十神：核心生成逻辑 ───────────────────────
// 输入两个天干序号(日主 d，被比对 x) → 十神
function shiShenOf(dIdx, xIdx) {
  const dW = GAN_WUXING[dIdx], xW = GAN_WUXING[xIdx];
  const same = GAN_YINYANG[dIdx] === GAN_YINYANG[xIdx];
  let rel;
  if (dW === xW) rel = '同';          // 比和
  else if (SHENG[dW] === xW) rel = '我生'; // 食伤
  else if (KE[dW] === xW) rel = '我克';    // 财
  else if (KE[xW] === dW) rel = '克我';    // 官杀
  else rel = '生我';                       // 印
  switch (rel) {
    case '同': return same ? '比肩' : '劫财';
    case '我生': return same ? '食神' : '伤官';
    case '我克': return same ? '偏财' : '正财';
    case '克我': return same ? '七杀' : '正官';
    case '生我': return same ? '偏印' : '正印';
  }
}

// 10×10 十神矩阵（日主 × 他干）
const shiShenMatrix = {};
for (let d = 0; d < 10; d++) {
  const row = {};
  for (let x = 0; x < 10; x++) row[GAN[x]] = shiShenOf(d, x);
  shiShenMatrix[GAN[d]] = row;
}

// ─────────────────────── 地支藏干（本/中/余）───────────────────────
// 《渊海子平》系通行标准；力量占比 60/30/10、70/30 为估值口径（disputed）
// role: 本气/中气/余气；gan 索引用于取十神
const CANGGAN_RAW = {
  子: [['癸', 100, '本气']],
  丑: [['己', 60, '本气'], ['辛', 30, '中气'], ['癸', 10, '余气']],
  寅: [['甲', 60, '本气'], ['丙', 30, '中气'], ['戊', 10, '余气']],
  卯: [['乙', 100, '本气']],
  辰: [['戊', 60, '本气'], ['乙', 30, '中气'], ['癸', 10, '余气']],
  巳: [['丙', 60, '本气'], ['戊', 30, '中气'], ['庚', 10, '余气']],
  午: [['丁', 70, '本气'], ['己', 30, '中气']],
  未: [['己', 60, '本气'], ['丁', 30, '中气'], ['乙', 10, '余气']],
  申: [['庚', 60, '本气'], ['壬', 30, '中气'], ['戊', 10, '余气']],
  酉: [['辛', 100, '本气']],
  戌: [['戊', 60, '本气'], ['辛', 30, '中气'], ['丁', 10, '余气']],
  亥: [['壬', 70, '本气'], ['甲', 30, '中气']],
};

// 月令人元司令分野（按用事日序：余气→中气→本气），《三命通会·论支元藏遁》一系。
// 多版本并存（尤 巳/申/亥 出入较大），故整表 disputed=true。天数合计约 30。
const SILING_RAW = {
  子: [['壬', 10], ['癸', 20]],
  丑: [['癸', 9], ['辛', 3], ['己', 18]],
  寅: [['戊', 7], ['丙', 7], ['甲', 16]],
  卯: [['甲', 10], ['乙', 20]],
  辰: [['乙', 9], ['癸', 3], ['戊', 18]],
  巳: [['戊', 5], ['庚', 9], ['丙', 16]],
  午: [['丙', 10], ['己', 9], ['丁', 11]],
  未: [['丁', 9], ['乙', 3], ['己', 18]],
  申: [['戊', 7], ['壬', 7], ['庚', 16]],
  酉: [['庚', 10], ['辛', 20]],
  戌: [['辛', 9], ['丁', 3], ['戊', 18]],
  亥: [['戊', 7], ['甲', 5], ['壬', 18]],
};

const cangGan = {};
for (const z of ZHI) {
  const stems = CANGGAN_RAW[z].map(([g, w, role]) => ({
    gan: g,
    wuxing: GAN_WUXING[GAN.indexOf(g)],
    yinYang: GAN_YINYANG[GAN.indexOf(g)],
    role,
    weightPct: w, // 力量占比（估值，disputed）
  }));
  const siLing = SILING_RAW[z].map(([g, days]) => ({ gan: g, days }));
  const entry = {
    zhi: z,
    zhiIdx: ZHI.indexOf(z),
    benQi: stems[0].gan,               // 本气（决定该支主十神）
    stems,                              // 本/中/余 + 占比
    siLing,                            // 月令司令分野（用事日数）
  };
  // 巳/申/亥 藏干次序与司令均有流派分歧，显式标注
  if (z === '巳') {
    entry.disputed = true;
    entry.note = '巳藏干次序 丙戊庚（《渊海子平》默认）；另有 丙庚戊 一说。';
    entry.alt = { stemsOrder: ['丙', '庚', '戊'] };
  }
  cangGan[z] = entry;
}

// 地支「本气取十神」映射：日主 × 地支 → 十神（用本气藏干天干）
const zhiBenQiShiShen = {};
for (const d of GAN) {
  const row = {};
  for (const z of ZHI) {
    const bq = cangGan[z].benQi;
    row[z] = shiShenMatrix[d][bq];
  }
  zhiBenQiShiShen[d] = row;
}

// 地支「全藏干取十神」（本/中/余各标一十神），供精细排盘
const zhiFullShiShen = {};
for (const d of GAN) {
  const row = {};
  for (const z of ZHI) {
    row[z] = cangGan[z].stems.map((s) => ({ gan: s.gan, role: s.role, shiShen: shiShenMatrix[d][s.gan] }));
  }
  zhiFullShiShen[d] = row;
}

// ─────────────────────── 五虎遁月（年干→正月起）───────────────────────
// 正月建寅：正月干序 = (年干序*2 + 2) % 10；月支自寅(2)顺行，月干顺延
const MONTH_LABEL = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
const MONTH_JIE = ['立春', '惊蛰', '清明', '立夏', '芒种', '小暑', '立秋', '白露', '寒露', '立冬', '大雪', '小寒'];
const wuhuDun = {};
for (let y = 0; y < 10; y++) {
  const firstGan = (y * 2 + 2) % 10;
  const months = [];
  for (let m = 0; m < 12; m++) {
    const ganIdx = (firstGan + m) % 10;
    const zhiIdx = (2 + m) % 12; // 寅=2 起
    months.push({
      monthIndex: m + 1,
      label: MONTH_LABEL[m],
      jie: MONTH_JIE[m],   // 换月之「节」
      zhi: ZHI[zhiIdx],
      gan: GAN[ganIdx],
      ganzhi: GAN[ganIdx] + ZHI[zhiIdx],
    });
  }
  wuhuDun[GAN[y]] = months;
}

// ─────────────────────── 五鼠遁时（日干→子时起）───────────────────────
// 子时干序 = (日干序*2) % 10；时支自子(0)顺行，时干顺延
const wushuDun = {};
for (let d = 0; d < 10; d++) {
  const firstGan = (d * 2) % 10;
  const hours = [];
  for (let h = 0; h < 12; h++) {
    const ganIdx = (firstGan + h) % 10;
    const zhiIdx = h; // 子=0 起
    hours.push({
      hourIndex: h + 1,
      zhi: ZHI[zhiIdx],
      clock: ZHI_HOUR[zhiIdx],
      gan: GAN[ganIdx],
      ganzhi: GAN[ganIdx] + ZHI[zhiIdx],
    });
  }
  wushuDun[GAN[d]] = hours;
}

// ─────────────────────── 十二长生（阳顺阴逆）───────────────────────
const CHANGSHENG_STAGES = ['长生', '沐浴', '冠带', '临官', '帝旺', '衰', '病', '死', '墓', '绝', '胎', '养'];
// 各天干「长生」所在地支序（火土同宫：戊寄丙、己寄丁）
const CHANGSHENG_START = {
  甲: 11, // 亥
  丙: 2,  // 寅
  戊: 2,  // 寅（火土同宫，寄丙）
  庚: 5,  // 巳
  壬: 8,  // 申
  乙: 6,  // 午
  丁: 9,  // 酉
  己: 9,  // 酉（火土同宫，寄丁）
  辛: 0,  // 子
  癸: 3,  // 卯
};
const changSheng = {};
for (const g of GAN) {
  const gi = GAN.indexOf(g);
  const yang = GAN_YINYANG[gi] === '阳';
  const start = CHANGSHENG_START[g];
  const dir = yang ? 1 : -1; // 阳干顺行、阴干逆行
  const table = {};
  const byZhi = {};
  for (let s = 0; s < 12; s++) {
    const zi = ((start + dir * s) % 12 + 12) % 12;
    table[CHANGSHENG_STAGES[s]] = ZHI[zi];
    byZhi[ZHI[zi]] = CHANGSHENG_STAGES[s];
  }
  changSheng[g] = {
    gan: g,
    wuxing: GAN_WUXING[gi],
    yinYang: GAN_YINYANG[gi],
    order: yang ? '顺行' : '逆行',
    stageToZhi: table,   // 长生→地支
    zhiToStage: byZhi,   // 地支→阶段
  };
}

// ─────────────────────── 神煞查法表 ───────────────────────
// 天乙贵人（以日干/年干查支）——《三命通会》「甲戊庚牛羊…六辛逢马虎」
const tianYi = {
  甲: ['丑', '未'], 戊: ['丑', '未'], 庚: ['丑', '未'],
  乙: ['子', '申'], 己: ['子', '申'],
  丙: ['亥', '酉'], 丁: ['亥', '酉'],
  壬: ['卯', '巳'], 癸: ['卯', '巳'],
  辛: ['午', '寅'],
};
// 桃花/驿马/华盖：按三合局，key 用「年支或日支」所属三合
const SANHE = { // 三合局 → 成员
  申子辰: ['申', '子', '辰'],
  寅午戌: ['寅', '午', '戌'],
  巳酉丑: ['巳', '酉', '丑'],
  亥卯未: ['亥', '卯', '未'],
};
const TAOHUA = { 申子辰: '酉', 寅午戌: '卯', 巳酉丑: '午', 亥卯未: '子' };
const YIMA = { 申子辰: '寅', 寅午戌: '申', 巳酉丑: '亥', 亥卯未: '巳' };
const HUAGAI = { 申子辰: '辰', 寅午戌: '戌', 巳酉丑: '丑', 亥卯未: '未' };
// 展开为 地支→神煞支
const zhiToSanhe = {};
for (const [k, arr] of Object.entries(SANHE)) for (const z of arr) zhiToSanhe[z] = k;
const taoHua = {}, yiMa = {}, huaGai = {};
for (const z of ZHI) {
  taoHua[z] = TAOHUA[zhiToSanhe[z]];
  yiMa[z] = YIMA[zhiToSanhe[z]];
  huaGai[z] = HUAGAI[zhiToSanhe[z]];
}
// 羊刃（阳刃）：以日干查（阳干为主）
const yangRen = { 甲: '卯', 丙: '午', 戊: '午', 庚: '酉', 壬: '子' };
// 禄神：日干临官之位
const luShen = { 甲: '寅', 乙: '卯', 丙: '巳', 戊: '巳', 丁: '午', 己: '午', 庚: '申', 辛: '酉', 壬: '亥', 癸: '子' };
// 文昌
const wenChang = { 甲: '巳', 乙: '午', 丙: '申', 戊: '申', 丁: '酉', 己: '酉', 庚: '亥', 辛: '子', 壬: '寅', 癸: '卯' };
// 空亡（旬空）：按日柱所在旬，程序生成 6 旬 + 60 甲子映射
const xunKongList = []; // 每旬
for (let i = 0; i < 6; i++) {
  const head = LIUSHI_JIAZI[i * 10]; // 甲子/甲戌/甲申/甲午/甲辰/甲寅
  const kongA = (head.zhiIdx + 10) % 12;
  const kongB = (head.zhiIdx + 11) % 12;
  xunKongList.push({
    xun: head.ganzhi + '旬',
    headGanzhi: head.ganzhi,
    kongWang: [ZHI[kongA], ZHI[kongB]],
    members: LIUSHI_JIAZI.slice(i * 10, i * 10 + 10).map((c) => c.ganzhi),
  });
}
const xunKongByGanzhi = {};
for (const x of xunKongList) for (const gz of x.members) xunKongByGanzhi[gz] = x.kongWang;

// ─────────────────────── 大运规则（描述 + 参数）───────────────────────
const daYun = {
  description: '大运由月柱干支起排，每 10 年一步。方向由「年干阴阳 × 性别」决定；起运岁数由「出生到交节天数 ÷ 3」折算。',
  direction: {
    rule: '阳年男、阴年女 → 顺排（月柱干支往后顺数六十甲子）；阴年男、阳年女 → 逆排（往前逆数）。',
    yangNianGanNames: ['甲', '丙', '戊', '庚', '壬'],
    yinNianGanNames: ['乙', '丁', '己', '辛', '癸'],
    table: {
      阳年男: '顺', 阴年女: '顺',
      阴年男: '逆', 阳年女: '逆',
    },
    note: '「阳年/阴年」看年干阴阳。',
  },
  startAge: {
    rule: '顺排者数到出生后「下一个节」的交节时刻；逆排者数到出生前「上一个节」的交节时刻，相隔天数 ÷ 3 = 起运虚岁。',
    conversion: { daysPerYear: 3, oneDay: '4 个月', oneShichen_2h: '10 天' },
    note: '余数进位/舍入各家略异；须精确到交节分钟——属精确历法层（二期）。',
  },
  steps: {
    rule: '自月柱干支按方向在六十甲子上逐位取，得每步大运干支（首步为月柱的下一位/上一位）。',
    exampleParam: 'stepGanzhiIdx = (monthPillarIdx ± stepNo) mod 60',
  },
  liuNian: { rule: '每公历年（立春换）取干支叠加断当年吉凶（太岁）。' },
  xiaoYun: { rule: '起运前逐年小运，从时柱干支起，阳男阴女顺排、阴男阳女逆排，一年一位；现代实务常略。' },
  blockedBy: ['二十四节气交节时刻', '真太阳时'],
};

// ───────────────────────────── 组装 JSON ─────────────────────────────
const data = {
  _meta: {
    name: '八字四柱规则表（不含历法引擎）',
    version: '1.0.0',
    generatedBy: SCRIPT,
    generatedAt: new Date().toISOString().slice(0, 10),
    source: [
      '《渊海子平》(宋·徐大升)',
      '《三命通会》(明·万民英)',
      '《子平真诠》(清·沈孝瞻)',
      '《穷通宝鉴》',
      '本仓库 docs/knowledge-base/13-八字四柱.md',
      '本仓库 docs/knowledge-base/99-数据校验报告.md（默认口径）',
    ],
    sourceIds: ['SCAN-SANMING-1578', 'TEXT-YUANHAI-CTP'],
    conventions: {
      ganOrder: GAN,
      zhiOrder: ZHI,
      shiShenZhiRule: '地支取「本气藏干」天干阴阳定十神（藏干本气口径，消解子午巳亥阴阳分歧）',
      changShengRule: '阳干顺行、阴干逆行（锁《子平真诠》逆行说）',
      dayBoundaryDefault: '00:00 换日、23:00 起子时（可配置）',
    },
    excludes: {
      note: '本规则表不内嵌以下历法计算；当前实验性实现位于 agent/src，精度与验证边界见 05-历法与时间基准.md：',
      items: [
        '二十四节气交节时刻（决定年/月柱边界）',
        '真太阳时（经度校正 + 均时差，影响时柱/命宫）',
        '连续干支纪日（日柱锚点，须多源万年历交叉校准防 ±1 日）',
      ],
    },
    anchorsPassed: [], // 运行时回填
    notes: [
      '十神矩阵、五虎遁、五鼠遁、六十甲子、十二长生、空亡均程序生成并 assert，未手抄。',
      '藏干力量占比(60/30/10, 70/30) 为估值口径，disputed；精细旺衰须另锁量化方案。',
      '月令司令分野(siLing) 多版本并存（尤 巳/申/亥），标 disputed；采《三命通会·论支元藏遁》一系。',
      '天乙贵人采「甲戊庚牛羊…六辛逢马虎」版；另有「庚辛逢虎马」版(庚→寅午、辛→丑/…)，落地须锁单一底本。',
      '羊刃仅列五阳干；阴干羊刃(乙辰/丁己未/辛戌/癸丑)有无及取位各派争议，未入默认。',
      '地支纪序阴阳(zhiYinYangByOrder)与藏干本气阴阳在子午巳亥四支结论相反；取十神用本气口径。',
    ],
  },

  constants: {
    tianGan: GAN.map((g, i) => ({ idx: i, gan: g, wuxing: GAN_WUXING[i], yinYang: GAN_YINYANG[i] })),
    diZhi: ZHI.map((z, i) => ({
      idx: i, zhi: z, wuxing: ZHI_WUXING[i], yinYangByOrder: ZHI_YINYANG_XU[i],
      yinYangByBenQi: GAN_YINYANG[GAN.indexOf(CANGGAN_RAW[z][0][0])],
      shengXiao: ZHI_SHENGXIAO[i], hour: ZHI_HOUR[i],
    })),
    wuXingSheng: SHENG,
    wuXingKe: KE,
    zhiYinYangDispute: {
      disputed: true,
      note: '地支阴阳两套：纪序阴阳(子阳午阳巳阴亥阴) vs 藏干本气阴阳(子阴午阴巳阳亥阳)。计算锁纪序，取十神用本气。',
      byOrder: Object.fromEntries(ZHI.map((z, i) => [z, ZHI_YINYANG_XU[i]])),
      byBenQi: Object.fromEntries(ZHI.map((z) => [z, GAN_YINYANG[GAN.indexOf(CANGGAN_RAW[z][0][0])]])),
    },
  },

  liuShiJiaZi: LIUSHI_JIAZI,

  wuhuDun: {
    _desc: '五虎遁月：年干 → 正月(寅)起何干支，及全年 12 月干支。月支恒定(寅起顺行)，仅月干随年干变。',
    _formula: '正月干序 = (年干序*2 + 2) mod 10；月支自寅(2)顺行、月干顺延。',
    byYearGan: wuhuDun,
  },

  wushuDun: {
    _desc: '五鼠遁时：日干 → 子时起何干支，及全日 12 时辰干支。时支恒定(子起顺行)，仅时干随日干变。',
    _formula: '子时干序 = (日干序*2) mod 10；时支自子(0)顺行、时干顺延。',
    byDayGan: wushuDun,
  },

  cangGan: {
    _desc: '十二地支藏干（本气/中气/余气 + 力量占比估值）与月令司令分野(用事日数)。',
    _disputes: '力量占比 disputed；siLing 整表 disputed(多版本)。',
    byZhi: cangGan,
  },

  shiShen: {
    _desc: '十神矩阵。matrix[日主][他干] → 十神；zhiByBenQi[日主][地支] → 十神(本气口径)；zhiFull 为全藏干十神。',
    _rules: {
      relations: {
        同类: { 同性: '比肩', 异性: '劫财' },
        我生: { 同性: '食神', 异性: '伤官' },
        我克: { 同性: '偏财', 异性: '正财' },
        克我: { 同性: '七杀', 异性: '正官' },
        生我: { 同性: '偏印', 异性: '正印' },
      },
    },
    matrix: shiShenMatrix,
    zhiByBenQi: zhiBenQiShiShen,
    zhiFull: zhiFullShiShen,
  },

  changSheng: {
    _desc: '十二长生表。stageToZhi[干][阶段]→地支；zhiToStage[干][地支]→阶段。阳干顺行、阴干逆行(火土同宫)。',
    _stages: CHANGSHENG_STAGES,
    _dispute: { disputed: true, note: '阴干长生「阳生阴死(逆行)」vs「同生同死」有争议；此表锁逆行说(《子平真诠》)。' },
    byGan: changSheng,
  },

  daYun,

  shenSha: {
    _desc: '常用神煞查法。多以日干或年支/日支查其余支。',
    tianYiGuiRen: {
      _desc: '天乙贵人：以日干(或年干)查地支。',
      _dispute: { disputed: true, note: '采「甲戊庚牛羊…六辛逢马虎」版；另版「庚辛逢虎马」使庚→寅午。落地须锁单一底本。' },
      byGan: tianYi,
      alt: { note: '另一常见版：庚→寅午、辛→午寅（或牛羊分配不同）。' },
    },
    taoHua: { _desc: '桃花(咸池)：以年支或日支所属三合局查。', bySanHe: TAOHUA, byZhi: taoHua },
    yiMa: { _desc: '驿马：以年支或日支所属三合局查。', bySanHe: YIMA, byZhi: yiMa },
    huaGai: { _desc: '华盖：以年支或日支所属三合局(墓库)查。', bySanHe: HUAGAI, byZhi: huaGai },
    yangRen: {
      _desc: '羊刃(阳刃)：以日干查(仅五阳干)。',
      _dispute: { disputed: true, note: '阴干羊刃(乙→辰、丁己→未、辛→戌、癸→丑)有无及取位各派争议，未入默认。' },
      byGan: yangRen,
    },
    luShen: { _desc: '禄神：日干临官之位。', byGan: luShen },
    wenChang: { _desc: '文昌：以日干(或年干)查地支。', byGan: wenChang },
    kongWang: {
      _desc: '空亡(旬空)：按日柱所在「旬」定，每旬空两支。',
      _formula: '旬首支序 x → 空亡 = [(x+10)%12, (x+11)%12]。',
      byXun: xunKongList,
      byGanzhi: xunKongByGanzhi,
    },
  },
};

// ───────────────────────────── 锚点 assert ─────────────────────────────
const anchorsPassed = [];
function anchor(name, cond) {
  assert.ok(cond, `锚点失败: ${name}`);
  anchorsPassed.push(name);
}

// 五虎遁
anchor('五虎遁·甲年正月=丙寅', wuhuDun['甲'][0].ganzhi === '丙寅');
anchor('五虎遁·己年正月=丙寅', wuhuDun['己'][0].ganzhi === '丙寅');
anchor('五虎遁·乙年正月=戊寅', wuhuDun['乙'][0].ganzhi === '戊寅');
anchor('五虎遁·庚年正月=戊寅', wuhuDun['庚'][0].ganzhi === '戊寅');
anchor('五虎遁·丙年正月=庚寅', wuhuDun['丙'][0].ganzhi === '庚寅');
anchor('五虎遁·辛年正月=庚寅', wuhuDun['辛'][0].ganzhi === '庚寅');
anchor('五虎遁·丁年正月=壬寅', wuhuDun['丁'][0].ganzhi === '壬寅');
anchor('五虎遁·壬年正月=壬寅', wuhuDun['壬'][0].ganzhi === '壬寅');
anchor('五虎遁·戊年正月=甲寅', wuhuDun['戊'][0].ganzhi === '甲寅');
anchor('五虎遁·癸年正月=甲寅', wuhuDun['癸'][0].ganzhi === '甲寅');

// 五鼠遁
anchor('五鼠遁·甲日子时=甲子', wushuDun['甲'][0].ganzhi === '甲子');
anchor('五鼠遁·己日子时=甲子', wushuDun['己'][0].ganzhi === '甲子');
anchor('五鼠遁·乙日子时=丙子', wushuDun['乙'][0].ganzhi === '丙子');
anchor('五鼠遁·庚日子时=丙子', wushuDun['庚'][0].ganzhi === '丙子');
anchor('五鼠遁·丙日子时=戊子', wushuDun['丙'][0].ganzhi === '戊子');
anchor('五鼠遁·辛日子时=戊子', wushuDun['辛'][0].ganzhi === '戊子');
anchor('五鼠遁·丁日子时=庚子', wushuDun['丁'][0].ganzhi === '庚子');
anchor('五鼠遁·壬日子时=庚子', wushuDun['壬'][0].ganzhi === '庚子');
anchor('五鼠遁·戊日子时=壬子', wushuDun['戊'][0].ganzhi === '壬子');
anchor('五鼠遁·癸日子时=壬子', wushuDun['癸'][0].ganzhi === '壬子');

// 十神（日主甲）
const jiaExpect = { 甲: '比肩', 乙: '劫财', 丙: '食神', 丁: '伤官', 戊: '偏财', 己: '正财', 庚: '七杀', 辛: '正官', 壬: '偏印', 癸: '正印' };
for (const [x, ss] of Object.entries(jiaExpect)) {
  anchor(`十神·甲见${x}=${ss}`, shiShenMatrix['甲'][x] === ss);
}
// 交叉验证：甲见酉(本气辛)=正官（doc §5.3）
anchor('十神·甲见酉(本气)=正官', zhiBenQiShiShen['甲']['酉'] === '正官');

// 十二长生：甲长生在亥、临官在寅、帝旺在卯；乙长生在午(逆行)
anchor('长生·甲长生=亥', changSheng['甲'].stageToZhi['长生'] === '亥');
anchor('长生·甲临官=寅', changSheng['甲'].stageToZhi['临官'] === '寅');
anchor('长生·甲帝旺=卯', changSheng['甲'].stageToZhi['帝旺'] === '卯');
anchor('长生·乙长生=午(逆行)', changSheng['乙'].stageToZhi['长生'] === '午' && changSheng['乙'].order === '逆行');

// 神煞：禄神甲=寅、羊刃甲=卯、天乙甲=丑未、空亡甲子旬=戌亥
anchor('神煞·禄神甲=寅', luShen['甲'] === '寅');
anchor('神煞·羊刃甲=卯', yangRen['甲'] === '卯');
anchor('神煞·天乙甲=丑未', tianYi['甲'].join('') === '丑未');
anchor('神煞·甲子旬空=戌亥', xunKongByGanzhi['甲子'].join('') === '戌亥');
anchor('神煞·桃花申子辰=酉', taoHua['子'] === '酉');
anchor('神煞·驿马寅午戌=申', yiMa['午'] === '申');

// 六十甲子完整性
anchor('六十甲子·60组', LIUSHI_JIAZI.length === 60 && LIUSHI_JIAZI[0].ganzhi === '甲子' && LIUSHI_JIAZI[59].ganzhi === '癸亥');

data._meta.anchorsPassed = anchorsPassed;

// ───────────────────────────── 写出 ─────────────────────────────
writeFileSync(OUT, JSON.stringify(data, null, 2), 'utf8');
console.log(`✅ 全部 ${anchorsPassed.length} 个锚点通过`);
for (const a of anchorsPassed) console.log('   ✓ ' + a);
console.log(`\n已写出：${OUT}`);
