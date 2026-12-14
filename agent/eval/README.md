# 评测金标集（评测先行门禁）

对应 S6 调研计划的"三套金标集评测先行"。**门未绿不写下游生产代码。**

| 金标集 | 目标 | 现状 |
|---|---|---|
| **① 排盘正确率** | 确定性引擎（六爻/梅花/黄历/八字/紫微）排盘与经典/已验证数据 0 误差 | ✅ 可自动判分（`run.mjs`），随引擎扩展 |
| ② 解读质量 | LLM 解读的准确/得体/不越界 | ✅ 已建：`cd backend && uv run python eval/run_reading.py`（人设另有 `run_persona.py`） |
| ③ 检索准确 | 文言 RAG 召回/精排命中率 | ✅ 已建：`cd backend && uv run python eval/run_retrieval.py` |

②③ 打的是 `XJ_EVAL_*` 指定的任一 OpenAI 兼容端点（评测刻意独立于运行时配置：
运行时挂了评测还得能说话，所以这两个脚本一次库都不查）；判定本身是确定性的
（查表/正则/结构比对，不用模型判模型）。连同视觉与人设，五套金标的全表见
[`../../backend/eval/README.md`](../../backend/eval/README.md)。

## ① 排盘正确率

```bash
node agent/eval/run.mjs        # 跨引擎门禁，退出码非0=回归（供 CI）
cd agent && bun run test:engine     # 更细的单测（含全 64 卦回归）
```

- 用例在 `golden-cases.json`：`{id, engine, in, expect}`，`expect` 只列关键字段。
- **新增用例**：手工核对一个经典/已知答案的排盘，追加一条即可。锚点优先取经典（观梅占、卜筮正宗算例）与已独立校验的 `data/*.json`。
- 两层：`run.mjs` 是跨引擎门禁摘要；`test/*.test.mjs` 是逐项细测（如全 64 卦装卦对 `liuyao.json` 0 误差）。
