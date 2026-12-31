// 纯函数与新建弹窗守卫的单元测试：
// 1) qd.config 三个新开关的默认值/显式覆盖；2) withoutQuadrant 删 key 语义；
// 3) watch 的永久跳过、一次性跳过、配置缺失与读取失败。
// 不访问用户账号；watch 用构建后的 watch.html 在 vm 里跑。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");

// model.ts 只有 type-only import，擦除类型后可直接作为 ESM data URL 导入。
const modelSource = read("src/model.ts");
const transpiled = ts.transpileModule(modelSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const model = await import(
  "data:text/javascript;base64," + Buffer.from(transpiled, "utf8").toString("base64")
);
const { normalizeConfig, withoutQuadrant, dragCommitAction, quadrantChangeError } = model;

// ---------- 配置默认值 ----------

const defaults = normalizeConfig(undefined);
assert.equal(defaults.defaultSkip, false, "defaultSkip 默认关闭（保持老用户行为）");
assert.equal(defaults.showClearEntry, true, "showClearEntry 默认显示清回入口");
assert.equal(defaults.triageCollapsed, true, "待归类默认折叠");

const oldConfig = normalizeConfig({
  sync: true,
  widgetEnabled: true,
  widgetTitles: false,
});
assert.equal(oldConfig.defaultSkip, false);
assert.equal(oldConfig.showClearEntry, true);
assert.equal(oldConfig.triageCollapsed, true);
assert.equal(oldConfig.sync, true);
assert.equal(oldConfig.widgetTitles, false);

const explicit = normalizeConfig({
  defaultSkip: true,
  showClearEntry: false,
  triageCollapsed: false,
});
assert.equal(explicit.defaultSkip, true);
assert.equal(explicit.showClearEntry, false);
assert.equal(explicit.triageCollapsed, false);

// 非布尔脏数据不应该意外开启/关闭：defaultSkip 只认真正的 true；
// 两个“默认开”的开关只认真正的 false。
const dirty = normalizeConfig({ defaultSkip: "yes", showClearEntry: 0, triageCollapsed: 1 });
assert.equal(dirty.defaultSkip, false);
assert.equal(dirty.showClearEntry, true);
assert.equal(dirty.triageCollapsed, true);

// ---------- withoutQuadrant ----------

const state = { "1": "q1", "2": "q2" };
const cleared = withoutQuadrant(state, "1");
assert.deepEqual(cleared, { "2": "q2" });
assert.equal("1" in cleared, false);
assert.notEqual(cleared, state, "命中 key 时必须返回新对象，不能原地改");
assert.deepEqual(state, { "1": "q1", "2": "q2" }, "原对象不被修改");

const missing = withoutQuadrant(state, "99");
assert.equal(missing, state, "key 不存在时原样返回同一引用（幂等 no-op）");

// ---------- watch 永久跳过守卫 ----------

const watchHtml = read("dist/plugin/watch.html");
const watchCode = watchHtml.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function runWatch({ config, taskId, taskCreatedAt = Math.floor(Date.now() / 1000), failReads = [], duplicate = false, skipAt }) {
  const store = new Map();
  if (config !== undefined) store.set("qd.config", config);
  if (skipAt) store.set("qd.skip", skipAt);
  let configReads = 0;
  const tasks = [{ id: taskId, title: "新事项", status: "ready", created_at: taskCreatedAt }];
  let dialogCalls = 0;
  let promptedWrites = 0;
  const listeners = {};
  const nt = {
    context: { language: "zh", place: "next" },
    on: (event, cb) => { listeners[event] = cb; },
    data: async () => ({ tasks }),
    storage: {
      get: async (key) => {
        if (key === "qd.config" && failReads.includes(++configReads)) throw new Error("config unavailable");
        return structuredClone(store.get(key));
      },
      set: async (key, value) => {
        if (key === "qd.prompted") promptedWrites++;
        store.set(key, structuredClone(value));
      },
    },
    ui: {
      dialog: async () => { dialogCalls++; return null; },
      toast: async () => {},
    },
  };
  const document = {
    documentElement: { style: {} },
    body: { style: {} },
  };
  vm.runInNewContext(watchCode, {
    nt,
    document,
    window: { setTimeout: setImmediate, clearTimeout: clearImmediate },
    console,
    Date,
    Promise,
    structuredClone,
  });
  listeners["task.created"](tasks[0]);
  if (duplicate) listeners.changed({ tasks: [taskId], by: "user" });
  await flush(); // 让 consider 的定时器和队列里的 Promise 跑完
  return { dialogCalls, promptedWrites, store };
}

const skipped = await runWatch({ config: { defaultSkip: true }, taskId: "skip-1" });
assert.equal(skipped.dialogCalls, 0, "开启永久跳过后不得弹选格框");
assert.equal(skipped.promptedWrites, 0, "永久跳过不应写 qd.prompted 去重记录");
assert.equal(skipped.store.has("qd.state"), false, "事项仍留在待归类（没有写象限 key）");

const asked = await runWatch({ config: { defaultSkip: false }, taskId: "ask-1" });
assert.equal(asked.dialogCalls, 1, "未开启时新建事项照常弹窗");
assert.equal(asked.promptedWrites, 1, "弹窗前只写一次 qd.prompted");

const configMissing = await runWatch({ config: undefined, taskId: "ask-2" });
assert.equal(configMissing.dialogCalls, 1, "尚未保存配置时照常询问");
assert.equal(configMissing.promptedWrites, 1, "缺少配置属正常初始状态，仍记入已询问");

for (const failReads of [[1, 2], [1], [2]]) {
  const failed = await runWatch({ taskId: "offline", failReads });
  assert.equal(failed.dialogCalls, 1, "配置读取异常时仍要询问");
  assert.equal(failed.promptedWrites, 0, "配置读取异常时不能写 qd.prompted");
}
const repeated = await runWatch({ taskId: "duplicate", failReads: [1, 2, 3, 4], duplicate: true });
assert.equal(repeated.dialogCalls, 1, "配置异常时同一事项的本机和同步通知只问一次");
assert.equal(repeated.promptedWrites, 0);
const skippedOnce = await runWatch({ taskId: "skip-once", skipAt: Date.now(), failReads: [1, 2] });
assert.equal(skippedOnce.dialogCalls, 0, "配置异常不能绕过一次性跳过");
assert.equal(skippedOnce.promptedWrites, 0);

// ---------- 拖拽投放决策（拖到待归类清回） ----------

assert.equal(dragCommitAction("q1", "none", true), "clear");
assert.equal(dragCommitAction("q4", "none", true), "clear");
assert.equal(dragCommitAction("none", "none", true), "noop", "从待归类拖到待归类不动作");
assert.equal(dragCommitAction("q1", "q2", true), "move");
assert.equal(dragCommitAction("q2", "q2", true), "noop");
assert.equal(dragCommitAction("q1", null, true), "noop");
assert.equal(dragCommitAction("none", "q3", true), "move", "待归类拖到象限是归格");

// 开关关闭时：待归类不接受投放，q1–q4 互拖不受影响。
assert.equal(dragCommitAction("q1", "none", false), "denied");
assert.equal(dragCommitAction("q2", "q3", false), "move");
assert.equal(dragCommitAction("none", "none", false), "noop");

// ---------- 改象限（含清回）的统一校验 ----------

const writableData = { tasks: [], folders: [], shares: [], user: { id: "me" } };
assert.equal(quadrantChangeError(writableData, undefined), "task-not-found");
assert.equal(
  quadrantChangeError(writableData, { id: "1", status: "done", folder_id: null }),
  "task-done-or-dropped",
);
assert.equal(
  quadrantChangeError(writableData, { id: "1", status: "dropped", folder_id: null }),
  "task-done-or-dropped",
);
assert.equal(
  quadrantChangeError(writableData, { id: "1", status: "ready", folder_id: null }),
  null,
);
const sharedData = {
  tasks: [],
  folders: [{ id: "shared", parent_id: null }],
  shares: [{ folder_id: "shared", viewers: ["me"] }],
  user: { id: "me" },
};
assert.equal(
  quadrantChangeError(sharedData, { id: "2", status: "ready", folder_id: "shared" }),
  "task-readonly",
);

console.log("unit tests passed: config defaults, withoutQuadrant, watch defaultSkip guard, drag commit, change validation");
