# 术数数据资产 · 总索引

> 本目录是「资料登记 → 口径锁定 → 程序生成 → 锚点校验」工作流的**结构化数据产物**，已由 `agent/`（原 `engines/`）确定性引擎和管理后台读取。
> 密集数据表坚持程序生成和锚点断言；断言证明实现自洽，来源能否承担裁决则由 `sources.json` 与 `../16-来源、版本与口径治理.md` 管理。
> 卦/爻二进制全项目锁定同一约定：**下→上 / 阳=1 / 下卦(内卦)在前**，与 `app/src/lib/divination.js` 的 `TRIGRAMS` 及仓库根 `64-hexagrams.json` 完全对齐。
>
> ⚠️ `sourceIds`、`disputed`、`alt`、`note` 与精度警告均是数据契约的一部分，接入时不得丢弃。

---

## 一、数据文件清单

| 文件 | 内容 | 条目数 | 生成脚本 | 主要出处 | 锚点校验 |
|------|------|--------|----------|----------|----------|
| `bagua.json` | 八卦全属性（二进制/五行/先后天数/方位/家庭/断象/断色） | 8 卦 | `generators/build-foundation.mjs` | 《说卦传》· 梅花易数 · `divination.js` | ✅ 二进制对齐 `divination.js` |
| `wuxing.json` | 五行生克矩阵 + 旺相休囚死季节表 | 5 行 · 5×5 矩阵 | `generators/build-foundation.mjs` | `02-五行.md` · `99-数据校验报告.md` | ✅ 生克矩阵 · 季节表 |
| `ganzhi.json` | 天干地支 · 六十甲子 · 纳音 · 藏干 · 合冲刑害 | 干10/支12/甲子60/纳音30 | `generators/build-foundation.mjs` | 《渊海子平》·《三命通会》· `divination.js` | ✅ 纳音/甲子/藏干/三合/六合/五合 |
| `bazi-rules.json` | 八字四柱**规则表**（十神/藏干/长生/五虎五鼠遁/神煞/大运）**不含历法引擎** | 六十甲子60 + 多规则表 | `generators/build-bazi.mjs` | 《渊海子平》《三命通会》《子平真诠》《穷通宝鉴》 | ✅ 40+ 锚点（遁月/遁时/十神/长生/神煞全 assert） |
| `ziwei.json` | 紫微斗数安星数据全集（五行局/命身宫/紫微安星/十四主星/辅煞禄马/四化） | 主星14 · 四化10干 · 辅煞15 | `generators/build-ziwei.mjs` | 《紫微斗数全书》· iztro 开源库 · `14-紫微斗数.md` | ✅ 命宫12×12 · 紫微150格 · 四化40项全 assert |
| `liuyao.json` | 六爻纳甲装卦全表（京房八宫：卦宫/世应/纳甲/六亲/六神/旬空） | 64 卦 · 旬空6旬 | `generators/build-liuyao.mjs` | 京房《京氏易传》·《卜筮正宗》 | ✅ 八纯卦纳甲/八宫世应/六亲/六神/旬空全 assert |
| `hexagrams-full.json` | 周易六十四卦全集（卦爻辞+彖象+错综互/世应/五行等结构字段） | 64 卦 · 384 爻 · 2 用 · 64 彖 · 64 大象 | `generators/build-hexagrams-full.mjs` | 底本 `64-hexagrams.json` + hanzhaodeng 古籍 + ctext.org 仲裁 | ✅ 爻辞逐条 · 序卦 · 错综互 · 384 爻九六自校 |
| `sources.json` | 来源注册表、覆盖矩阵与原始资产哈希 | 17 个来源 · 7 个领域 | 手工策展 + 自动校验 | 官方标准/历书、明确版本扫描本、转录与交叉实现分级 | ✅ 唯一 ID · 必填书目 · HTTPS · 引用闭包 · SHA-256 |

**校验总状态**：密集表（十神/纳甲/纳音/紫微安星/四化）均由程序生成并跑锚点；来源注册表会校验数据集引用和本地原始文本哈希。紫微、黄历及其他术数仍有底本缺口，不宣称“全部权威完成”（见 `sources.json.coverage`）。

### 辅助目录

- `_raw/` — 生成用的公版古籍原始 JSON（周易/易传/iching/彖传象传/序卦），共 6 个源文件，勿直接接入 App。
- `generators/` — 5 个 Node ESM 生成脚本（`.mjs`），运行后重建规则 JSON；远程文本 URL 已固定到提交 SHA。

---

## 二、各 JSON 顶层 Schema 摘要

> 每个规则文件均含 `_meta`（name/source/sourceIds/generatedBy/anchorsPassed/notes），import 时先读 `_meta.sourceIds` 与 `_meta.notes` 了解依据、口径和分歧。

### `sources.json`
```
_meta             来源等级、治理文档、复核日期
sources[]         { id,title,kind,tier,publisher,edition,url,retrievedAt,
                    license,usage,status,supports,limitations,artifacts? }
coverage[]        { domain,status,sourceIds,gap }
rejectedSourceClasses[]  不得作为可执行规则唯一依据的来源类别
```

### `bagua.json`
```
_meta          元信息
bagua[8]       { name, symbol, binary(3位), wuxing, xiantianNum(先天/伏羲序),
                 houtianNum(后天/洛书数), houtianFang(文王方位), nature(天象),
                 family(家庭), body(人身), animal, character(卦德), color, colorNote }
```

### `wuxing.json`
```
order[5]        木火土金水（相生序）
relationLegend  { 比和|我生|生我|我克|克我 → 释义 }
relationMatrix  matrix[a][b] = a 相对 b 的关系（如 木→火=我生）
seasonState     { 木:冬旺… } 旺相休囚死季节映射
wuxing[5]       { name, direction, season, color, sheng(我生), shengMe(生我), ke(我克), keMe(克我) }
```

### `ganzhi.json`
```
tiangan[10]    { id, name, wuxing, yinyang, direction, wuhe{with,hua,note}, chong }
dizhi[12]      { id, name, wuxing, yinyang, yinyangNote, shengxiao, month, hour{branch,startHour,endHour,label},
                 direction, canggan[{gan,role(本气/中气/余气),wuxing,weight}], liuhe, sanhe, sanhui,
                 liuchong, liuhai, xing[{type,group,self}], po }
jiazi[60]      { id, ganzhi, gan, zhi, nayin, nayinWuxing }
nayin30[30]    { index, name, wuxing, aliases?[] }   name 是索引键（紫微五行局等按它查），异名走 aliases
sanhe[4] / sanhui[4] / liuhe[6] / po[6]   三合/三会/六合/六破 分组表
```
> 口径：地支阴阳默认锁**纪序阴阳**（子阳/巳阴）；藏干权重 60/30/10 为估值；午未合化默认火（`disputed`）。

### `bazi-rules.json`（**规则表，不含历法层**）
```
_meta.conventions   ganOrder/zhiOrder/十神取地支本气口径/长生阳顺阴逆/换日默认
_meta.excludes      明示排除的「精确历法层」三项（节气/真太阳时/连续纪日）
constants           { diZhi, tianGan, wuXingSheng, wuXingKe, zhiYinYangDispute }
shiShen             { matrix[干][干]→十神, zhiByBenQi[干][支]→十神(本气口径), zhiFull, _rules }
cangGan.byZhi       地支藏干表（_disputes 标注力量占比/司令分野分歧）
changSheng.byGan    十二长生：{ gan, wuxing, yinYang, order, stageToZhi, zhiToStage }；_stages 12阶
wuhuDun.byYearGan   五虎遁（年干→正月干支）；_formula 给算法
wushuDun.byDayGan   五鼠遁（日干→子时干支）；_formula 给算法
shenSha             { luShen(禄神), yangRen(羊刃), tianYiGuiRen(天乙), kongWang(空亡),
                     taoHua(桃花), yiMa(驿马), huaGai(华盖), wenChang(文昌) } 各含 _desc + 查法表
liuShiJiaZi[60]     { index, ganIdx, zhiIdx, gan, zhi, ganzhi }
daYun               大运/流年/小运**排法规则**（方向/起运/步进公式），blockedBy 标注依赖历法层
```

### `ziwei.json`
```
_meta.encoding      分支基准 子=0…亥=11；hourIndex=生时序-1；紫微算法内部寅基准已转回通用基准
wuxingJu            { list, juTable(2水…6火), juMeta(含 ziweiCycle/decadalStartAge), byGanzhi }
mingGong            { rule(命宫/身宫公式), monthPalaceByMonth, soulByMonthHour(命宫12×12), bodyByMonthHour(身宫) }
ziweiPos            { algorithm, juOrder, byJuDay(5局×30日→紫微落宫, 150格) }
majorStars          { encoding, ziweiSeries[6](紫微系), tianfuSeries[8](天府系),
                     tianfuFromZiwei, byZiweiBranch } 每星含 offset/system/wuxing/dou/qihua/gist
assistStars         15 星（禄存/擎羊/陀罗/天马/天魁/天钺/左辅/右弼/文昌/文曲/火星/铃星/地空/地劫…）
                     每星 { basis, rule, table(+disputed/note 于火铃) }
sihua               { byStem[10]{stem,禄,权,科,忌}, meaning(四化释义), defaultSchool }
```
> 口径：庚干四化、壬干化科、火/铃安法带 `disputed+alt+note`；默认对齐 iztro 通行版。

### `liuyao.json`
```
hexagrams[64]  { id, name, binary, symbol, palace(卦宫), palaceTrigram, palaceIndex,
                 palaceElement(宫五行), palaceType(本宫/一世…归魂), palaceSeq,
                 worldLine(世), responseLine(应), lowerTrigram, upperTrigram,
                 lines[6]{ position, name, gan, zhi, ganzhi, element(爻五行),
                           relative(六亲), isWorld, isResponse } }
palaces[8]     { index, palace, trigram, element }
sixShen        { note, startRule(日干→起神), byDayGan[干]→[六神×6] }  六神起法
xunKong        { note, perXun[6]{xunHead,kong[2]}, byGanzhi }  旬空表
naJiaReference { note, trigrams }  八卦纳甲基准
```
> 六亲以「宫五行为我」对各爻地支五行取生克；世应依《卜筮正宗》八宫规律。可用 `id`+`binary` 双键与 `hexagrams-full.json` 合并。

### `hexagrams-full.json`
```
_meta.counts / corrections / crossCheckVariants   （校勘元信息，见 §四）
hexagrams[64]  { id, name, symbol, composition{upper,lower}, binary, originalText(卦辞),
                 meaning, yaoci[6]{pos,name,text}, yong(用九/用六，仅乾坤),
                 tuan(彖辞), daxiang(大象辞),
                 guagong{palace,palaceName,rank}, shiYao(世), yingYao(应), wuxing,
                 cuo(错卦id), zong(综卦id), hu(互卦id), xugua(序卦序号) }
```
> 结构字段 guagong/shiYao/yingYao/wuxing/cuo/zong/hu/xugua 全部程序生成；384 爻九六与 binary 逐位自校通过。

---

## 三、当前接入与发布边界

### 这些表在运行时住在哪

**只住一个地方：数据库的 `kb_assets` 表。** 两个镜像都不带本目录的文件。

| 读者 | 读哪一份 | 怎么拿到的 |
|------|----------|-----------|
| 后端（后台浏览 `/admin/kb`、图鉴统计） | `kb_assets` 表 | 请求里本来就连着库，直接查（生产 Postgres 实测：取整份 145KB 的 liuyao.json 0.897ms，探一次 checksum 0.164ms） |
| 术数引擎（agent 的排盘与断法） | 同一张表 | agent 开机向 backend 拉一次（`GET /api/internal/kb-assets`）水合进进程内缓存，**然后才** import 引擎；之后引擎照旧同步读缓存 |

agent 仍然不直连 Postgres（compose 里 backend 依赖 agent，反向阻塞会成环），
所以走 backend 中转；顺序不能反——引擎在模块顶层就把表绑死了，
先 import 再水合会排出「卦名按新表、卦象按旧表」的盘（`new Map(...)` 那类派生快照是复制，事后救不回来）。

**没有文件兜底，拉不到就 fail-closed**：agent 不装载业务面、`/api/*` 持续 503 并接着重试；
后端读不到则抛 `AssetUnavailable`。理由是术数表用错一版**不会报错**——盘照排、每张都错、界面一切正常。
宁可明着停，也不要一个安静地算错的系统。

### 本目录的 `*.json` 是什么

是**作者源**：人要读要改的是它（照典籍逐条校准，`_meta` 里记着底本与口径）。
它不进任何镜像，运行期谁也读不到。库里的初值来自它生成的预置 SQL。

### 改了本目录的文件之后

```
backend/.venv/bin/python tools/data/build_kb_assets_seed.py
```

生成器会在 `backend/sql/once/` 下**新开一个序号**的 seed 文件（绝不改已有的那个——
once/ 里的脚本一旦在某个库上跑过就记进了 `sql_applied`，内容再变会让重放器拒绝启动）。
新文件用 UPSERT（`WHERE checksum IS DISTINCT FROM`），所以老库里那 16 行会被更新，
且只有真变了的行才写。把 JSON 和生成的 SQL **一起提交**，发版即生效，不需要谁去后台按什么按钮。

内容没变时生成器不产文件，可以放心重跑。
`backend/tests/test_kb_assets.py::test_the_seed_matches_the_authoring_source_byte_for_byte`
守着「改了 JSON 忘了重跑生成器」这件事。

### 接入原则

1. 引擎只读取数据，不依赖 React；前端通过 API 消费排盘结果。
2. `_raw/` 与 `generators/` 只用于可信重建，不进入运行时接口。
3. 所有新引擎共用 `下→上 / 阳=1 / 下卦在前` 的卦编码并跑 64 卦覆盖测试。
4. 引擎结果必须带 `engineVersion`；下一步补齐 `sourceIds`、`conventionId`、`precision` 与 `warnings`。

### 历法实现状态

> `agent/src/solar.mjs`、`lunar.mjs`、`bazi.mjs` 已提供实验性节气、农历和四柱计算，但尚未完成国标要求对应的官方历书全量回归。详细精度审计见 `../05-历法与时间基准.md`。

| 数据文件 | 能否即刻用 | 排盘阻塞项（须先建 `calendar/`） |
|----------|-----------|----------------------------------|
| `bagua` `wuxing` `ganzhi` `hexagrams-full` `liuyao` | ✅ 已接入或可静态读取 | 六爻若使用月建旺衰，仍需精确交节 |
| `bazi-rules.json` | ⚠️ 已由八字引擎读取 | 四柱可算，但节气临界、真太阳时与换日口径须返回警告；大运起运尚待精确交节验证 |
| `ziwei.json` | ⚠️ 已由紫微引擎读取 | 农历算法待官方金标全量回归；真太阳时已按 05 篇 §4.1 定口径（与八字同轴，缺经度按 120°E），闰月安命仍为未配置口径 |
| 黄历建除 | ⚠️ 部分可用 | 月建已按实际交节算（交节当日整日归新月，见 05 篇 §三）；综合宜忌仍未锁单一通书底本 |

**结论**：当前是“功能已实现、权威验证未闭环”，不能再写成“尚无历法层”，也不能反向宣称“已达到国标精度”。

---

## 四、校验状态与残留存疑 / 流派分歧汇总

> 详见 `../99-数据校验报告.md`。以下为落地时**必须显式选定单一底本并写进配置**的分歧点（否则同一输入得不同结果）。

### 已修正错误（不影响本目录数据——数据已按修正口径生成）
校验共修正 9 处文档错误（既济/未济编码标反、地支半合写反、庚干四化口诀反、二十八宿漏「牛」等）。本目录 JSON 均在修正后生成，锚点复核通过。

### 保留标注的流派分歧（数据带 `disputed`/`alt`/`note` 字段）

| 涉及文件 | 分歧点 | 默认口径 |
|----------|--------|----------|
| `ganzhi` `bazi-rules` | 地支阴阳：纪序 vs 藏干本气（子午巳亥相反） | 计算锁纪序阴阳；取十神用藏干本气口径 |
| `ganzhi` `bazi-rules` | 巳/未藏干中气余气次序 | 以《渊海子平》藏干歌为底本 |
| `ganzhi` | 午未合化神（火 / 土） | 默认火，`disputed` 可切 |
| `bazi-rules` | 藏干力量占比（60/30/10 vs 司令日数） | 60/30/10 估值，标 `disputed` |
| `bazi-rules` | 月令司令分野 siLing（尤巳/申/亥） | 采《三命通会·论支元藏遁》一系，`disputed` |
| `bazi-rules` | 天乙贵人版本 · 阴干羊刃取否 | 天乙采「甲戊庚牛羊」版；阴干羊刃未入默认 |
| `bazi-rules` | 子时换日 23:00 vs 00:00、早/晚子时 | 可配置，默认 00:00 换日、23:00 起子时 |
| `ziwei` | **庚干四化科忌**（天同科/太阴忌 vs 太阴科/天同忌，紫微最大分歧） | 锁全书/iztro 通行版（庚→天同科/太阴忌），`alt` 保留 |
| `ziwei` | 壬干化科（左辅 vs 天府）· 火/铃星安法（南派/中州/钦天） | 默认通行版，`disputed`，落地与选定引擎逐点校验 |
| `liuyao` | 卦身（月卦身/世身）· 螣蛇五行（土 vs 火）· 反吟伏吟层级 | 卦身设可选层，默认不参与自动断语 |
| `hexagrams-full` | 主文本源 8 处爻辞/2 处大象/2 处彖辞笔误 | 已按 ctext.org 通行本**就地修订**（见 `_meta.corrections`） |
| `hexagrams-full` | 6 处简体源异文（异体字/断句） | 取已核校主源，`crossCheckVariants.alt` 留 open-iching 读法 |

### 工程性铁律（最关键）
1. 精确历法是全平台前置阻塞项（见 §三）。
2. 卦二进制编码全项目锁一套：`下→上 / 阳=1 / 下卦在前`，过统一工具 + 64 卦覆盖单测。
3. 精确数据表「程序生成 + 逐条核对 + 单测」，严禁手抄——本目录已遵此原则。

---

*本索引为快照，随 `generators/` 重建与 `../99-数据校验报告.md` 更新同步。*
