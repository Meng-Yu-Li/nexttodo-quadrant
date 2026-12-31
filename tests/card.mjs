// 用构建后的后台入口和内存中的宿主接口测试，不访问用户账号。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const dist = (file) => readFileSync(new URL("../dist/plugin/" + file, import.meta.url), "utf8");
const manifest = JSON.parse(dist("plugin.json"));
assert.equal(manifest.api, "1.7", "卡片只要求 1.7，旧宿主可以没有 archived_at");
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
assert.equal(pkg.devDependencies["@nexttodo/plugin"], "1.8.0");
assert.equal(manifest.version, pkg.version);
assert.ok(dist("index.html").includes("QUADRANT v" + manifest.version));
assert.equal(manifest.cards.css, "cards.css");
assert.ok(Buffer.byteLength(dist(manifest.cards.css)) <= 8192);
const script = file => dist(file).match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const code = script(manifest.background);

const events = {}, actions = {}, tasks = [], state = {}, applied = [], shares = [];
const config = { sync: false, widgetEnabled: true, names: { q1: { zh: "马上处理" } } };
function add(title, quadrant, date, status = "ready") {
  const number = tasks.length + 1;
  const id = String(number);
  tasks.push({ title, number, id, status, updated_at: 1798000000000, due: date && { date } });
  if (quadrant) state[id] = quadrant;
}
add("整理资料", "q1");
add("准备评审", "q1", "2026-12-30");
add("提交设计稿", "q1", "2026-12-29");
add("确认交付时间", "q1", "2026-12-30");
add("预约体检", "q2", null, "paused");
add("回复邮件", "q3", null, "waiting");
add("已完成", "q4", null, "done");
add("已放弃", "q4", null, "dropped");
add("阅读 <笔记> & 整理书架");

const flush = () => new Promise(resolve => setImmediate(resolve));
let tick, card, reads = 0, writes = 0, failCard = false, failMarks = false;
// 模拟 Android 已保存卡片，绘制却被系统中断。重复提交相同的 HTML 不会生成新图。
let displayed, interruptDraw = false;
const badges = {}, marks = {};
const nt = {
  context: { language: "zh", place: "background" },
  on: (event, listener) => events[event] = listener,
  actions: { handle: (id, listener) => actions[id] = listener },
  data: async () => {
    reads++;
    return structuredClone({ tasks, shares, user: { id: "me" } });
  },
  apply: async ([op]) => {
    assert.equal(op.op, "task.update");
    assert.equal(op.done, true);
    assert.match(op.today, /^\d{4}-\d\d-\d\d$/);
    applied.push(op.id);
    const task = tasks.find(t => t.id === op.id);
    if (task.due?.repeat) {
      assert.deepEqual(structuredClone(op.occurrence), { due: task.due.date, completions: 0 });
      task.completions = { count: 1, last: op.today };
    } else {
      assert.ok(!Object.hasOwn(op, "occurrence"), "普通事项不能向宿主提交 occurrence: undefined");
      task.status = "done";
    }
  },
  storage: {
    get: async key => structuredClone(key === "qd.config" ? config : state),
    set: async (key, next) => {
      assert.equal(key, "qd.state");
      for (const id of Object.keys(state)) delete state[id];
      Object.assign(state, next);
    },
  },
  badges: {
    list: async () => Object.entries(badges).map(([task, badge]) => ({ task, badge })),
    set: async batch => Object.assign(badges, batch),
  },
  marks: {
    list: async () => {
      if (failMarks) throw { code: "unsupported" };
      return Object.entries(marks).map(([day, mark]) => ({ day, mark }));
    },
    set: async batch => Object.assign(marks, batch),
  },
  cards: {
    list: async () => card ? [{ name: "quadrant", card }] : [],
    set: async (name, value) => {
      assert.equal(name, "quadrant");
      if (failCard) throw new Error("simulated card error");
      await flush(); // 事件必须等到异步写入完成
      if (!interruptDraw && value.html !== card?.html) displayed = value.html;
      assert.equal(typeof value.html, "string", "每次写卡都必须携带完整 HTML");
      card = value;
      writes++;
    },
  },
};

const backgroundListeners = {};
const dom = { hidden: false, addEventListener: (event, cb) => backgroundListeners[event] = cb };
const warnings = [];
const android = { userAgent: "Mozilla/5.0 (Linux; Android 15; wv)" };
vm.runInNewContext(code, {
  nt, window: dom, document: dom, navigator: android, console: { warn: (...args) => warnings.push(args) },
  setInterval(cb, ms) { assert.equal(ms, 60_000); tick = cb; },
  setTimeout(cb, ms) {
    assert.notEqual(ms, 5_000, "普通同步不应定时补写相同卡片");
    return setImmediate(cb);
  },
  clearTimeout: clearImmediate,
});
async function settle() {
  for (let n = 0; n < 4; n++) await flush();
}
function openPage(navigator, overrides = {}, hostOverrides = {}) {
  const listeners = {};
  const page = {
    hidden: false, documentElement: { classList: { remove() {} } },
    addEventListener: (event, cb) => listeners[event] = cb,
    querySelector: selector => selector === "#app" ? page : null,
    querySelectorAll: () => [], setTimeout: setImmediate, clearTimeout: clearImmediate,
    ...overrides,
  };
  page.body = page;
  vm.runInNewContext(script(manifest.pages[0].file), {
    nt: {
      ...nt, context: { ...nt.context, place: "page" },
      on: (event, cb) => listeners[event] = cb,
      ...hostOverrides,
    },
    navigator, document: page, window: page, console,
    getComputedStyle: () => ({ fontFamily: '"Chosen 0", "Chosen 1", sans-serif' }),
    setInterval: page.setInterval ?? (() => {}), setTimeout: setImmediate, clearTimeout: clearImmediate,
  });
  return { page, listeners };
}
const refresh = () => events["card.action"]({ card: "quadrant", action: "refresh" });
await refresh(); // 冷启动时，事件和首次对账并发
assert.equal(writes, 1);
assert.equal(card.title, "四象限");
assert.equal(card.value, "6 项");
assert.equal((card.html.match(/class="pill"/g) || []).length, 4);
assert.match(card.html, /data-action="refresh"/);
assert.match(card.html, /马上处理.*提交设计稿.*准备评审.*确认交付时间.*回复邮件.*暂无事项/s);
assert.match(card.html, /阅读 &lt;笔记&gt; &amp; 整理书架/);
assert.doesNotMatch(card.html, /整理资料|已完成|已放弃|预约体检|data-action="done:6:/);
assert.match(card.text, /待归类 \(1\).*马上处理 \(4\).*不重要不紧急 \(0\)/s);
assert.deepEqual(badges, {});
assert.deepEqual(marks, {});
tick();
await settle();
assert.equal(writes, 1);

tasks[2].status = "done";
await events["card.action"]({ card: "other", action: "refresh" });
await events["card.action"]({ card: "quadrant", action: "unknown" });
assert.equal(writes, 1);
await refresh();
assert.equal(writes, 2);
assert.doesNotMatch(card.html, /提交设计稿/);
assert.match(card.html, /整理资料/);
tasks[0].title = "修订方案";
await events["card.refresh"]();
assert.match(card.html, /修订方案/);
assert.doesNotMatch(card.html, /qd-redraw-/, "内容变化直接写入最新 HTML");
tasks[0].title = "归档方案";
events["task.updated"]();
await settle();
assert.match(card.html, /归档方案/);
const afterEdit = writes;
await events.changed({ tasks: ["1"] });
await events["task.updated"]();
assert.equal(writes, afterEdit, "同一编辑的多条通知不能重复写卡");

// 模拟绘图中断。这里只能验证重新提交了卡片，真机桌面是否换图需另测。
interruptDraw = true;
tasks[1].status = "done";
const beforeExit = reads;
const writesAtExit = writes;
events["task.completed"](tasks[1]);
assert.equal(reads, beforeExit + 1, "Android 收到变更立即读取");
dom.hidden = true;
backgroundListeners.visibilitychange();
await settle();
assert.equal(reads, beforeExit + 1, "退到桌面无需再读同一份事项");
assert.equal(writes, writesAtExit + 1, "一次变更只交付一次卡片");
assert.doesNotMatch(card.html, /准备评审/);
assert.match(displayed, /准备评审/);
interruptDraw = false;
dom.hidden = false;
backgroundListeners.visibilitychange();
const latest = card;
const { page, listeners } = openPage(android);
await settle();
assert.equal(writes, writesAtExit + 1, "恢复前台和打开页面不额外写卡");
await Promise.all([refresh(), refresh()]);
assert.equal(writes, writesAtExit + 2, "并发手动刷新只需一张新图");
assert.match(card.html, /qd-redraw-\d+/);
assert.equal(displayed, card.html);
assert.doesNotMatch(displayed, /准备评审/);
assert.equal(card.text, latest.text);
assert.notEqual(card.html, latest.html);
const afterOpen = writes;
listeners.data();
tick();
openPage({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
await settle();
assert.equal(writes, afterOpen, "普通对账、桌面页面和自身 data 事件不得回写重绘标记");

page.hidden = true;
listeners.visibilitychange();
await settle();
assert.equal(writes, afterOpen);
page.hidden = false;
listeners.visibilitychange();
await settle();
assert.equal(writes, afterOpen);
const beforeTap = card.html;
await refresh();
assert.notEqual(card.html, beforeTap);
const beforeHostRefresh = card.html;
await events["card.refresh"]();
assert.equal(card.html, beforeHostRefresh, "没有变化时无需为宿主跨日事件重写卡片");
tick();
await settle();
assert.equal(writes, afterOpen + 1);

// 一次写入失败不应丢掉待补画请求。再次对账成功后仍要恢复正常去重。
failCard = true;
await assert.rejects(refresh(), /simulated card error/);
failCard = false;
tick();
await settle();
assert.equal(writes, afterOpen + 2);
tick();
await settle();
assert.equal(writes, afterOpen + 2);

tasks[1].status = "ready";
await actions.assign({ task_id: "9", quadrant: "q4" });
assert.match(card.text, /待归类 \(0\).*不重要不紧急 \(1\)/s);

config.widgetTitles = false;
events.changed({ tasks: [] });
await settle();
await refresh();
assert.doesNotMatch(JSON.stringify(card), /归档方案|阅读|整理书架|回复邮件|预约体检/);
assert.match(card.text, /马上处理 \(3\)/);
assert.doesNotMatch(card.html, /data-action="done:/);
const tap = action => events["card.action"]({ card: "quadrant", action });
await tap("done:1");
assert.deepEqual(applied, []);
config.widgetTitles = true;
nt.context.language = "en";
events.context();
await settle();
assert.equal(card.title, "Quadrant");
assert.equal(card.value, "5 tasks");
assert.match(card.html, /Unsorted.*Refresh.*Q1 · Now.*归档方案/s);

// 某一种展示接口不可用时，其他展示仍能更新。
failCard = true;
config.sync = true;
nt.context.language = "zh";
const now = new Date();
const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(v => String(v).padStart(2, "0")).join("-");
tasks[0].due = { date: today };
tick();
await settle();
assert.equal(badges["1"].text, "马上处理");
assert.equal(marks[today].text, "必办");
assert.equal(warnings.length, 1);

// assign none（清回待归类）：qd.state 删 key，星标与日历标记随对账撤销；重复清回是 no-op。
const noneResult = await actions.assign({ task_id: "1", quadrant: "none" });
assert.equal(noneResult.changed, true);
assert.equal(noneResult.quadrant, null);
assert.equal("1" in state, false);
// 象限色标被中性的「待归类」标替换（不是清空标题标），日历标记则随撤。
assert.equal(badges["1"]?.text, "待归类");
assert.equal(badges["1"]?.color, "neutral");
assert.equal(marks[today], null, "清回后日历标记应被对账清除");
const noneAgain = await actions.assign({ task_id: "1", quadrant: "none" });
assert.equal(noneAgain.changed, false);
assert.equal("1" in state, false);

// 清回与换格共用校验：已完成/已放弃的事项不能改。
await assert.rejects(actions.assign({ task_id: "7", quadrant: "none" }), /完成|放弃/);
await assert.rejects(actions.assign({ task_id: "8", quadrant: "none" }), /完成|放弃/);

failCard = false;
failMarks = true;
tick();
await settle();
assert.equal(card.title, "四象限");
assert.match(card.html, /马上处理/);

tasks.length = 0;
for (const id of Object.keys(state)) delete state[id];
await refresh();
assert.equal((card.text.match(/\(0\)/g) || []).length, 5);
failMarks = false;
config.sync = false;
add('确认 "交付" & <资料>', "q1");
add("只读事项", "q2");
tasks[1].folder_id = "shared";
shares.push({ folder_id: "shared", viewers: ["me"] });
// 只读共享文件夹里的事项不能清回（与换格、详情/菜单/弹窗拦截一致）。
await assert.rejects(actions.assign({ task_id: "2", quadrant: "none" }), /只读/);
add("每天阅读", "q3", today);
tasks[2].due.repeat = { every: 1 };
add("收件箱");
await refresh();
assert.match(card.html, /aria-label="完成 确认 &quot;交付&quot; &amp; &lt;资料&gt;"/);
assert.doesNotMatch(card.html, /data-action="done:2:/);
const actionFor = (html, id) => html.match(new RegExp('data-action="(done:' + id + ':[^"]+)"'))[1];
const first = actionFor(card.html, 1);
const unsorted = actionFor(card.html, 4);
await tap("done:1"); // 旧版按钮未附加分组和版本信息，不可直接完成。
await tap("done:2");
await tap("done:missing");
await events["card.action"]({ card: "other", action: "done:1" });
assert.deepEqual(applied, []);
const beforeCompletion = reads;
await Promise.all([tap(first), tap(first)]);
assert.equal(reads, beforeCompletion + 2, "校验预览和完成后回读各一次，标记复用回读结果");
assert.deepEqual(applied, ["1"]);
assert.doesNotMatch(card.html, /交付/);
assert.match(card.text, /马上处理 \(0\)/);
await tap(first);
await tap(unsorted);
assert.match(card.text, /待归类 \(0\)/);
const repeat = card.html.match(/data-action="(done:3:[^"]+)"/)[1];
await tap(repeat);
await tap(repeat);
assert.deepEqual(applied, ["1", "4", "3"]);
assert.ok(!card.html.includes(repeat));
assert.match(card.html, /每天阅读/);
tasks.length = 0;
for (const id of Object.keys(state)) delete state[id];
for (const q of ["q1", "q2", "q3", "q4", null]) {
  if (q) config.names[q] = { zh: "&".repeat(30) };
  for (let i = 0; i < 5; i++) {
    add("&".repeat(94) + "🚀<span data-action='bad'>".repeat(80), q);
    const task = tasks.at(-1);
    const id = "019501fb-8aba-7000-8000-" + task.id.padStart(12, "0");
    delete state[task.id];
    task.id = id;
    if (q) state[id] = q;
    task.due = { date: today, repeat: { every: 1 } };
    task.completions = { count: 123456789 };
  }
}
await refresh();
await refresh(); // 最长标题加上重绘标记仍需满足体积限制
assert.ok(Buffer.byteLength(card.html) <= 16384);
assert.ok(card.text.length <= 200);
assert.equal(card.text.split("\n").length, 5);
assert.ok(card.html.isWellFormed() && card.text.isWellFormed());
assert.equal((card.html.match(/data-action=/g) || []).length, 14);
console.log("PASS packaged widget, direct completion, read-only tasks, repeated taps, recurring tasks, Android redraw, quick exit, refresh retry, deduplication, ordering, counts, privacy, languages, sync, limits");

// 文件夹按层级生效。模拟旧图传来的动作，既不能按位置找另一条，也不能跨版本或权限执行。
{
  const handlers = {}, changes = [], deliveries = [];
  const cfg = { widgetEnabled: true, sync: false };
  const assignments = { a: "q1", b: "q1", c: "q2", d: "q3", e: "q4" };
  const folders = [
    { id: "project" }, { id: "child", parent_id: "project" },
    { id: "private", plugin: { access: "hidden", plugins: "write" } },
    { id: "view", plugin: { access: "view" } }, { id: "report", parent_id: "view" },
    { id: "calendar", plugin: { access: "edit", show: ["calendar"] } },
  ];
  const data = {
    user: { id: "me" }, folders, shares: [],
    tasks: ["child", null, "private", "report", "calendar", null].map((folder_id, i) => ({
      id: "abcdef"[i], number: i + 1, status: i === 5 ? "waiting" : "ready", updated_at: 1, folder_id,
      title: ["项目任务", "根目录任务", "插件内部", "只读报告", "仅日历", "前置未完成"][i],
    })),
  };
  let saved, holdMarker, holdWrite;
  const host = {
    context: { language: "zh" }, actions: { handle() {} },
    on: (name, cb) => handlers[name] = cb,
    storage: { get: async key => structuredClone(key === "qd.config" ? cfg : assignments) },
    data: async () => structuredClone(data),
    cards: {
      list: async () => saved ? [{ name: "quadrant", card: saved }] : [],
      set: async (_, value) => {
        if (holdWrite) await holdWrite.promise;
        deliveries.push(value);
        saved = value;
      },
    },
    apply: async ([op]) => {
      changes.push(op.id);
      data.tasks.find(task => task.id === op.id).status = "done";
    },
    badges: { list: async () => { if (holdMarker) await holdMarker.promise; return []; } },
    marks: { list: async () => [] },
  };
  const view = { addEventListener() {} };
  vm.runInNewContext(code, {
    nt: host, navigator: { userAgent: "Windows" }, window: view, document: view,
    setInterval() {}, setTimeout, clearTimeout, console,
  });
  const click = action => handlers["card.action"]({ card: "quadrant", action });
  const update = () => handlers["card.refresh"]();
  await settle();
  await click("refresh");
  assert.equal(deliveries.length, 1, "电脑刷新不应改写相同卡片");
  assert.equal(saved.value, "4 项");
  assert.doesNotMatch(JSON.stringify(saved), /插件内部|仅日历|done:[cdef]:/);
  assert.match(saved.html, /等待 · 前置未完成.*只读报告/s);
  const old = actionFor(saved.html, "a");
  const second = actionFor(saved.html, "b");
  folders[0].archived_at = 123;
  await click(old);
  assert.doesNotMatch(JSON.stringify(saved), /项目任务/);
  assert.equal(saved.value, "3 项");
  await click(second); // b 已补位，不能沿用之前的行。
  folders[1].archived_at = 234;
  delete folders[0].archived_at;
  await update();
  assert.equal(saved.value, "3 项");
  delete folders[1].archived_at;
  await update();
  assert.equal(saved.value, "4 项");
  assert.ok(saved.html.includes(old));
  data.shares = [{ folder_id: "project", viewers: ["me"] }];
  await click(old);
  assert.doesNotMatch(saved.html, /done:a:/);
  data.shares = [];
  assignments.a = "q4";
  await click(old);
  const moved = actionFor(saved.html, "a");
  assert.notEqual(moved, old);
  data.tasks[0].updated_at++;
  data.tasks[0].title = "新的项目任务";
  await click(moved);
  const renamed = actionFor(saved.html, "a");
  data.tasks[0].status = "paused";
  await click(renamed);
  assert.doesNotMatch(JSON.stringify(saved), /项目任务/);
  data.tasks[0].status = "ready";
  cfg.widgetComplete = false;
  await click(renamed);
  assert.match(saved.html, /新的项目任务/);
  assert.doesNotMatch(saved.html, /data-action="done:/);
  assert.match(saved.html, /data-action="refresh"/);
  cfg.widgetComplete = true;
  cfg.widgetTitles = false;
  await click(renamed);
  assert.doesNotMatch(JSON.stringify(saved), /项目任务|根目录任务|只读报告|前置未完成|done:/);
  assert.deepEqual(changes, []);
  cfg.widgetTitles = true;
  await update();
  holdMarker = Promise.withResolvers();
  holdWrite = Promise.withResolvers();
  let acknowledged = false;
  const response = click(actionFor(saved.html, "a")).then(() => { acknowledged = true; });
  await settle();
  assert.deepEqual(changes, ["a"]);
  assert.equal(acknowledged, false, "写卡尚未返回，不应提前回执");
  holdWrite.resolve();
  await settle();
  assert.equal(acknowledged, true, "卡片已交付，回执不应等待慢速标记接口");
  holdMarker.resolve();
  await response;
  assert.equal(saved.value, "3 项");
  assert.doesNotMatch(saved.html, /新的项目任务/);
}
console.log("PASS archive and restore, hidden and view folders, old targets, preview-only mode, write acknowledgement");

// 编辑期间的 data 只更新内存，不得重建输入节点、反向写卡或重复轮询。
{
  const draft = openPage({ userAgent: "Windows" }, {
    setInterval() { assert.fail("看板不应轮询归类"); },
  });
  await settle();
  draft.listeners.click({ target: { closest: selector => selector === "[data-add]" ? { dataset: { add: "q3" } } : null } });
  assert.match(draft.page.innerHTML, /id="add-input"/);
  draft.page.activeElement = { id: "add-input" };
  draft.page.innerHTML = "editing";
  const count = writes;
  const originalTitle = tasks[0].title;
  tasks[0].title = "收到其他界面的编辑";
  draft.listeners.data();
  await settle();
  assert.equal(draft.page.innerHTML, "editing");
  assert.equal(writes, count);
  draft.page.activeElement = null;
  draft.listeners.data();
  await settle();
  assert.match(draft.page.innerHTML, /收到其他界面的编辑/);
  assert.equal(writes, count, "仅 data 事件不得写卡");
  tasks[0].title = originalTitle;
}

// 看板使用系统字体，不引用宿主异步字体，也不调用 document.fonts；首屏直接有文字、不随后换字形。
{
  const noFonts = {
    get size() { assert.fail("页面不应检查 document.fonts"); },
    check() { assert.fail("页面不应检查宿主字体"); },
    load() { assert.fail("页面不应加载宿主字体"); },
  };
  const ready = openPage(android, { fonts: noFonts });
  await settle();
  assert.ok(ready.listeners.data, "照常读完事项并订阅变更");
  assert.match(ready.page.innerHTML, /q-name/);
  assert.match(ready.page.innerHTML, /task-title/);
  const pageHtml = dist(manifest.pages[0].file);
  assert.doesNotMatch(pageHtml, /var\(--nt-font[),]/, "页面不应引用宿主字体变量");
  assert.match(pageHtml, /font-family:\s*system-ui/, "页面使用系统字体栈");
  const panelHtml = dist("detail.html");
  assert.doesNotMatch(panelHtml, /var\(--nt-font[),]/, "面板不应引用宿主字体变量");
}
console.log("PASS board uses system fonts without host font loading");
// 连续读取时，先发后到的旧响应必须丢弃，不能把后到的较新数据盖回去。
const slowRead = Promise.withResolvers();
let readCount = 0;
const race = openPage(android, {}, {
  data: () => {
    readCount++;
    // 启动时同步对账与看板各读一次，都给初始事项；之后的两次刷新第一次故意慢、第二次立即返回。
    if (readCount <= 2) return Promise.resolve({ tasks: [{ id: "1", number: 1, title: "初始事项", status: "ready" }] });
    if (readCount === 3) return slowRead.promise;
    return Promise.resolve({ tasks: [{ id: "1", number: 1, title: "较新事项", status: "ready" }] });
  },
});
await settle();
assert.match(race.page.innerHTML, /初始事项/);
race.listeners.data();
await flush();
await flush();
assert.equal(readCount, 3, "第一次刷新停在慢响应上");
race.listeners.data();
await flush();
await flush();
await settle();
assert.equal(readCount, 4);
assert.match(race.page.innerHTML, /较新事项/);
slowRead.resolve({ tasks: [{ id: "1", number: 1, title: "过期旧事项", status: "ready" }] });
await settle();
assert.match(race.page.innerHTML, /较新事项/);
assert.doesNotMatch(race.page.innerHTML, /过期旧事项/);
console.log("PASS stale board read responses are ignored");

// 独立实例在同一分钟内做 47 次写卡。第 48 次星标写入尚未返回时，卡片必须等下一窗口。
{
  let now = Date.now();
  class WindowDate extends Date {
    static now() { return now; }
  }
  const local = {}, timers = new Map(), history = [];
  let saved, check, sync = false, badge;
  const hold = Promise.withResolvers();
  const host = {
    ...nt,
    on: (event, cb) => local[event] = cb,
    actions: { handle() {} },
    data: async () => ({ tasks: [{ id: "1", number: 1, title: "额度", status: "ready" }] }),
    storage: { get: async key => key === "qd.config" ? { sync, widgetEnabled: true } : {} },
    cards: {
      list: async () => saved ? [{ name: "quadrant", card: saved }] : [],
      set: async (_, value) => {
        assert.ok(value.html?.includes("额度"));
        history.push("card");
        saved = value;
      },
    },
    badges: {
      list: async () => badge ? [{ task: "1", badge }] : [],
      set: async batch => {
        history.push("badge");
        await hold.promise;
        badge = batch["1"];
      },
    },
    marks: { list: async () => [] },
  };
  const view = { hidden: false, addEventListener() {} };
  vm.runInNewContext(code, {
    nt: host, window: view, document: view, navigator: android, Date: WindowDate,
    setInterval(cb, ms) { assert.equal(ms, 60_000); check = cb; },
    setTimeout(cb, ms) { timers.set(cb, ms); return cb; },
    clearTimeout(cb) { timers.delete(cb); },
  });
  await settle();
  assert.deepEqual(history, ["card"]);
  const manual = () => local["card.action"]({ card: "quadrant", action: "refresh" });
  for (let i = 0; i < 46; i++) await manual();
  assert.equal(history.length, 47);
  assert.equal(timers.size, 0);
  sync = true;
  check();
  await settle();
  const lastCard = saved;
  assert.equal(history[47], "badge");
  await assert.rejects(manual(), /write budget/);
  hold.resolve();
  await settle();
  assert.equal(history.length, 48);
  assert.equal(saved, lastCard);
  now += 5_000;
  check(); // 正常对账重试手动刷新，仍在额度窗口内则安排退避。
  await settle();
  assert.deepEqual([...timers.values()], [55_300]);
  assert.equal(history.length, 48);
  const [retry] = timers.keys();
  timers.delete(retry);
  now += 55_300;
  retry();
  await settle();
  assert.notEqual(saved.html, lastCard.html);
  assert.equal(history.length, 49);
  for (let i = 0; i < 3; i++) {
    now += 60_000;
    check();
    await settle();
  }
  assert.equal(history.length, 49, "恢复后空闲三个周期不再写卡");
  assert.equal(timers.size, 0);
}
console.log("PASS draft focus, read-only data events, 48-write rolling window, concurrent writes, retry and idle");

// 升级时保留原来的偏好和归类，只撤下本插件的四象限卡片。
{
  const local = {}, handlers = {}, timers = new Map(), writes = [], applied = [];
  const cfg = { sync: true, widgetTitles: true, names: { q3: { zh: "优先回复" } } };
  const assignments = { "7": "q3" };
  const original = structuredClone({ cfg, assignments });
  const task = { id: "7", number: 7, title: "原事项", status: "ready", due: { date: today } };
  const old = { title: "四象限", text: "原事项", html: '<span data-action="done:7"></span>' };
  const saved = new Map([["quadrant", old], ["other", { title: "其他", text: "保留" }]]);
  let check, badge, mark, holdList, failRemoval = true;
  const calls = [];
  const host = {
    ...nt,
    on: (event, cb) => local[event] = cb,
    actions: { handle: (name, cb) => handlers[name] = cb },
    data: async () => structuredClone({ tasks: [task] }),
    apply: async ops => applied.push(...ops),
    storage: {
      get: async key => structuredClone(key === "qd.config" ? cfg : assignments),
      set: async (key, value) => writes.push([key, value]),
    },
    badges: {
      list: async () => badge ? [{ task: task.id, badge }] : [],
      set: async batch => { badge = batch[task.id]; },
    },
    marks: {
      list: async () => mark ? [{ day: today, mark }] : [],
      set: async batch => { mark = batch[today]; },
    },
    cards: {
      list: async () => {
        const result = Array.from(saved, ([name, card]) => ({ name, card }));
        if (holdList) await holdList.promise;
        return result;
      },
      set: async (name, value) => {
        assert.equal(name, "quadrant");
        if (failRemoval && value === null) throw new Error("offline");
        calls.push(value);
        if (value === null) saved.delete(name);
        else saved.set(name, value);
      },
    },
  };
  const view = { hidden: false, addEventListener() {} };
  const errors = [];
  vm.runInNewContext(code, {
    nt: host, window: view, document: view, navigator: android, console: { warn: (...args) => errors.push(args) },
    setInterval(cb, ms) { assert.equal(ms, 60_000); check = cb; },
    setTimeout(cb, ms) { timers.set(cb, ms); return cb; },
    clearTimeout(cb) { timers.delete(cb); },
  });
  const tap = action => local["card.action"]({ card: "quadrant", action });
  await settle();
  assert.equal(errors.length, 1);
  assert.equal(saved.get("quadrant"), old);
  assert.equal(badge.text, "优先回复");
  assert.equal(mark.text, "应急");
  assert.equal((await handlers.list({})).counts.q3, 1);
  await tap("done:7"); // 旧图指向真实且仍可完成的事项，撤下失败也必须拦截
  await tap("refresh");
  await local["card.refresh"]();
  assert.deepEqual(applied, []);
  assert.equal(timers.size, 0);
  failRemoval = false;
  check();
  await settle();
  assert.deepEqual([...saved.keys()], ["other"]);
  assert.deepEqual(calls, [null]);
  task.title = "刚刚改名";
  await local["task.updated"]();
  await local.changed({ tasks: ["7"] });
  await tap("done:7");
  await local["card.refresh"]();
  check();
  await settle();
  assert.deepEqual(calls, [null]);
  assert.equal(timers.size, 0);
  assert.deepEqual({ cfg, assignments }, original);
  assert.deepEqual(writes, []);

  cfg.widgetEnabled = true;
  await local["task.updated"]();
  assert.match(saved.get("quadrant").html, /刚刚改名/);
  assert.equal(timers.size, 0);
  holdList = Promise.withResolvers();
  const pending = tap("refresh");
  await settle();
  cfg.widgetEnabled = false;
  holdList.resolve();
  await pending;
  await tap("done:7");
  await local["card.refresh"]();
  check();
  await settle();
  assert.deepEqual(applied, []);
  assert.deepEqual([...saved.keys()], ["other"]);
  assert.equal(calls.length, 3, "排队的刷新不得在关闭后重新发布");
  assert.equal(calls[2], null);
  assert.equal(timers.size, 0);
  assert.deepEqual(writes, []);
}
console.log("PASS widget disabled on upgrade, removal retry, stale actions, live markers, re-enable with fresh data, pending refresh");

// 同一套打包页面验证全已归格、筛选后待归类为空、关闭清回和空看板。
{
  const items = [{ id: "1", title: "会议", number: 1, status: "ready", folder_id: "demo" }];
  const folders = [{ id: "demo", name: "演示" }];
  const render = async (tasks, showClearEntry = true) => {
    const filter = { value: "demo", addEventListener(_, fn) { this.change = fn; } };
    const { page } = openPage(android, {
      querySelector(selector) {
        if (selector === "#app") return this;
        return selector === "#folder-filter" ? filter : null;
      },
    }, {
      data: async () => ({ tasks, folders }),
      storage: { get: async key => key === "qd.config" ? { showClearEntry, sync: false } : { "1": "q1" } },
      cards: { list: async () => [] },
    });
    await settle();
    return { page, filter };
  };
  const sorted = await render(items);
  assert.match(sorted.page.innerHTML, /class="triage[ "]/, "全部归格后仍可拖回待归类");
  assert.match(sorted.page.innerHTML, /松开即可清回待归类/);
  assert.doesNotMatch(sorted.page.innerHTML, /data-toggle-triage/, "空列表不提供无效的折叠按钮");
  const mixed = await render([...items, { id: "2", title: "未归档事项", number: 2, status: "ready" }]);
  assert.match(mixed.page.innerHTML, /data-toggle-triage/);
  mixed.filter.change();
  assert.match(mixed.page.innerHTML, /松开即可清回待归类/);
  assert.doesNotMatch(mixed.page.innerHTML, /未归档事项|data-toggle-triage/);
  assert.doesNotMatch((await render(items, false)).page.innerHTML, /class="triage[ "]/);
  assert.doesNotMatch((await render([])).page.innerHTML, /class="triage[ "]/);
}
console.log("PASS empty Unsorted drop target, folder filter, disabled clearing and empty board");

// 读取配置失败时，监听面板打开的选格框仍须能显示四格。
{
  const task = { id: "demo", title: "会议", status: "ready" };
  const app = { addEventListener() {} };
  vm.runInNewContext(script(manifest.dialogs[0].file), {
    document: { documentElement: {}, querySelector: () => app },
    nt: {
      context: { language: "zh", args: { task: task.id } },
      on() {},
      data: async () => ({ tasks: [task] }),
      storage: { get: async key => {
        if (key === "qd.config") throw new Error("config unavailable");
        return {};
      } },
    },
  });
  await settle();
  assert.equal((app.innerHTML.match(/data-q="q[1-4]"/g) ?? []).length, 4);
  assert.match(app.innerHTML, /暂不归类/);
}
console.log("PASS picker remains available when config cannot be read");
