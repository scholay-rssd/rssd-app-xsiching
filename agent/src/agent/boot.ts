// 道长智能体 —— 进程入口。
//
// 这一个进程同时是两样东西，而它们的关系是有意的：
//
//   **智能体**（src/agent/）—— 与模型对话的那一层。中性 block/event IR 的 turn loop，
//     通过 OpenAI-compatible adapter 连接 Qwen、**无子进程**、按轮无状态。
//
//   **术数引擎**（src/*.mjs）—— 13 术的确定性排盘与断法。它是智能体**手上的工具**，
//     不是它的替代：起卦熵源、纳甲装卦、用神旺衰、大运大限全在这里算，禁 LLM 硬算。
//
// 合成一个进程：两边都是 JS，Bun 直接跑 .mjs，工具调引擎不必再绕一趟网络。
// HTTP 引擎面只为受信内部的确定性日历/兼容能力保留；随机起卦端点不对外暴露，
// 对话排盘一律由 Agent Tool 在进程内直调。
//
// 端口只有一个，ENGINE_URL 与 EXECUTOR_URL 指向同一处。

// http.ts 与 engine.ts 仍然动态 import —— 但理由已经不是从前那个了，见 loadHandlers()。
import { insecureInternalDevAllowed, tokenConfigured } from "./auth.ts";
import { log } from "./obs/log.ts";
import { getActive, hydrateFromBackend } from "./config/providerStore.ts";
import { initEnginesFromBackend, hydratedCount } from "../data.mjs";

const PORT = Number(process.env.PORT || 8710);

type Handler = (req: Request) => Promise<Response> | Response;
let handleAgentHTTP: Handler | null = null;
let handleEngineHTTP: Handler | null = null;

/**
 * 装载两个业务面。
 *
 * **顺序仍然承重，但违反它的后果变了：从「静默出错」变成「当场抛」。**
 *
 * 19 个排盘引擎在模块顶层就把表绑死，这些语句在 import 那一刻就跑完。从前顺序反了
 * 会产出**半新半旧**的引擎：活引用还能靠 mergeInPlace 就地改写救回来，但
 * `new Map(...)` / `Object.fromEntries(...)` 那些**派生快照**是复制，救不回来——
 * meihua 的 hexIndex 存的是 `{name,id}` 新对象，改源数据它纹丝不动。
 * 于是本卦名按新表、卦象按旧表，同一张盘内部打架，且两边都不报错。
 *
 * `derived()` 消掉的正是这一类：懒建 + 按 epoch 失效，二次水合后快照会重建
 * （回归见 test/hydrate.test.mjs）。**但它推迟的只是索引构建，不是资产加载。**
 * 11 处引擎仍在模块顶层直接 `loadAsset`（liuyao.mjs:11、meihua.mjs:7、ziwei.mjs:9,10 …），
 * 所以在生产语义下（不设 TRIGRAMS_DATA_DIR）先 import 引擎会**当场抛**
 * 「术数事实源尚未从库水合」——fail-loud，不是静默错盘。
 *
 * **所以别把 loadHandlers() 挪到 init 之前。** 那不是「多重建一次索引」，
 * 而是动态 import 直接 reject（在 `void hydrateAndLoad()` 里还是未捕获的），
 * 两个 handler 永远为 null → 永久 503。那恰好是本文件下面拼命防的那个死锁：
 * compose 里 backend 的 depends_on 等着 agent，agent 永远不就绪。
 *
 * 保持「先 init、再装载」还有第二个理由，而且是产品口径：拉不到事实源时业务面
 * 根本不该装载——宁可 /api/* 明说 503「尚未就绪」，也不要一个安静地算错的系统。
 */
async function loadHandlers() {
  const [http, engine] = await Promise.all([
    import("./server/http.ts"),
    import("./server/engine.ts"),
  ]);
  handleAgentHTTP = http.handleAgentHTTP;
  handleEngineHTTP = engine.handleEngineHTTP;
}

// 先校验内部令牌再绑端口，避免错配进程在 exit 前出现短暂的无鉴权窗口。
if (!tokenConfigured() && !insecureInternalDevAllowed()) {
  log.error("FATAL: 未配 EXECUTOR_AUTH_TOKEN；如仅本机开发，需显式设 ALLOW_INSECURE_INTERNAL_DEV=1。");
  process.exit(1);
}

const server = Bun.serve({
  port: PORT,
  idleTimeout: 255, // 秒（Bun 上限）；断语流式可能跑很久
  async fetch(req) {
    const path = new URL(req.url).pathname;
    try {
      // /health 由本文件直接答，不经业务面：docker healthcheck 等的就是它，
      // 而 compose 里 backend 又 depends_on agent healthy——把它压在「引擎装载完」
      // 后面，就成了 agent 等 backend、backend 等 agent 的死锁。
      if (path === "/health" && !handleAgentHTTP) {
        return Response.json({ ok: true, service: "8tri-agent", ready: false });
      }
      // 智能体在 /api/* 与 /health；其余是受鉴权的内部确定性引擎兼容面。
      const fn = path.startsWith("/api/") || path === "/health"
        ? handleAgentHTTP
        : handleEngineHTTP;
      if (!fn) {
        // 宁可明说「还没就绪」，也不要拿一份来路不明的表排出一张盘来。
        return Response.json({ error: "not_ready", message: "术数事实源尚未就绪" },
                             { status: 503, headers: { "retry-after": "2" } });
      }
      return await fn(req);
    } catch (e) {
      log.error("unhandled http error", { path, err: String((e as Error)?.message ?? e) });
      return new Response(JSON.stringify({ error: "internal", message: "internal error" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    }
  },
});

// 口径包清单：启动时点名报一次。
//
// **这是「先发 agent 镜像」那条上线纪律的自检。** 口径包同时进两个镜像
// （backend 自己读一份，agent 靠 Dockerfile 的 COPY backend/skills → skills-root/guides），
// 而 agent 那份供技能菜单与 Skill 工具。两个镜像不同步时的表现是静默的：
// 菜单里少几门术、Skill 返回「没有找到」，而道长只会绕开那几门，谁也不报错。
//
// 所以发完先看这一行：`docker logs <agent> | grep skills_inventory`，
// 对不上 backend/skills 的目录数就是镜像旧了，别等缘主问起才发现。
const skillsDir = process.env.XJ_SKILLS_DIR || "/app/skills-root";
try {
  const { readdirSync } = await import("node:fs");
  const packs = readdirSync(`${skillsDir}/guides`, { withFileTypes: true })
    .filter((e) => e.isDirectory()).map((e) => e.name).sort();
  if (packs.length === 0) {
    log.error("skills_inventory 为空 —— 道长将没有技能菜单，也读不到任何断法口径", { dir: skillsDir });
  } else {
    log.info("skills_inventory", { dir: skillsDir, count: packs.length, packs: packs.join(",") });
  }
} catch (e) {
  // 目录整个不在 = 镜像没把口径包 COPY 进来。这不该让进程起不来（引擎那一面
  // 还能用），但必须是 error 级：它意味着这个镜像里的道长不会选术。
  log.error("skills_inventory 读不到目录 —— 镜像多半没带口径包", {
    dir: skillsDir, err: String(e),
  });
}

log.info("道长智能体已启动", {
  port: server.port,
  auth: tokenConfigured() ? "bearer" : "open(explicit-dev)",
  surfaces: ["agent(/api/*)", "authenticated-engine-compat"],
});

// 模型连接：开机向 backend 拉一次（唯一真源是库里 settings 的 harness 那一行）。
//
// **不 await**：拉取要连 backend，而 compose 里 backend 的 depends_on 正等着
// agent healthy——在这里同步等就是两边互相等，谁也起不来。
// 拉不到也不是错：backend 起来时会主动推一次，那条路照旧。
// 术数事实源在库里的 kb_assets；initEngines() 是引擎的显式初始化入口。
//
// 冷启动时头几次注定拉不到：compose 里 backend 的 depends_on 等 agent healthy，
// agent 必然先起来。所以这里一直重试，直到拿到为止。
//
// **拉不到就不装载业务面**，没有兜底可退——镜像里一个 JSON 都不带了。
// 这是刻意的：术数表用错一版是静默的，盘照排、每张都错、界面一切正常。
// 宁可 /api/* 明说 503「尚未就绪」，也不要一个安静地算错的系统。
//
// 为什么不 process.exit(1)：/health 得继续答。compose 里 backend 的 depends_on
// 等的就是它，进程一死一起，backend 也永远起不来——那是把「backend 没起来」
// 变成「两边互相等着谁也起不来」。留着进程 + 后台接着重试，backend 一好就自愈。
const KB_PULL_INTERVAL_MS = 5_000;
const KB_PULL_WARN_AFTER = 12;  // 约 1 分钟还没拿到，就该有人来看一眼了

async function hydrateAndLoad(): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    const n = await initEnginesFromBackend().catch(() => 0);
    if (n > 0) {
      log.info("术数事实源已从库水合", { count: n, attempt });
      // 数据定下来了，装载业务面。**顺序不再是为了躲静默 bug**（派生快照已改走
      // data.mjs 的 derived()，见 loadHandlers 的说明），而是 fail-closed：
      // 拉不到就不装载，宁可 503 也不拿来路不明的表排盘。
      await loadHandlers();
      log.info("业务面已装载", { kbHydrated: hydratedCount() });
      return;
    }
    if (attempt === KB_PULL_WARN_AFTER) {
      log.error("术数事实源一直拉不到，业务面不装载，/api/* 将持续 503", {
        attempts: attempt,
        hint: "查 BACKEND_INTERNAL_URL / EXECUTOR_AUTH_TOKEN 与 backend 是否起得来",
      });
    }
    await Bun.sleep(KB_PULL_INTERVAL_MS);
  }
}

// 不 await：/health 要立刻能答（docker healthcheck 与 backend 的 depends_on 都等它）。
// 业务面在水合成功后由这个循环自己装上。
void hydrateAndLoad();

void hydrateFromBackend()
  .then((ok) => {
    if (ok) {
      log.info("provider_config 已从 backend 拉取", { active: getActive()?.name ?? null });
    } else {
      log.info("provider_config 未拉到，等 backend 启动时推送（这不是错误）");
    }
  })
  .catch((e) => log.warn("provider_config 拉取异常，等 backend 推送", { err: String(e) }));
