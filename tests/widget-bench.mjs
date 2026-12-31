// 构建后运行 node tests/widget-bench.mjs。可选参数为本地构建的 background.html 路径。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const folders = Array.from({ length: 600 }, (_, i) => ({
  id: "f" + i, parent_id: i >= 100 ? "f" + (i % 100) : null, name: "Folder " + i,
}));
const tasks = Array.from({ length: 4000 }, (_, i) => ({
  id: "t" + i, number: i, updated_at: 1798000000000, folder_id: "f" + (i % 600),
  status: "ready", title: "Task " + i,
}));
const state = Object.fromEntries(tasks.map(task => [task.id, "q" + (1 + task.number % 4)]));
const data = { folders, tasks, user: { id: "me" }, shares: [{ folder_id: "f3", members: ["alice"], viewers: [] }] };
const file = process.argv[2] ?? new URL("../dist/plugin/background.html", import.meta.url);
const code = readFileSync(file, "utf8").match(/<script type="module">([\s\S]*?)<\/script>/)[1];
let saved, refresh;
const nt = {
  context: { language: "en" },
  data: async () => data,
  storage: { get: async key => key === "qd.config" ? { widgetEnabled: true, sync: false } : state },
  on(event, listener) { if (event === "card.refresh") refresh = listener; },
  actions: { handle() {} },
  badges: { list: async () => [] },
  marks: { list: async () => [] },
  cards: {
    list: async () => saved ? [{ name: "quadrant", card: saved }] : [],
    set: async (_, card) => { saved = card; },
  },
};
const view = { addEventListener() {} };
vm.runInNewContext(code, {
  document: view, window: view, nt, navigator: { userAgent: "Android" },
  setInterval() {}, setTimeout() {}, clearTimeout() {}, console,
});
await new Promise(resolve => setImmediate(resolve));
await refresh(); // 预热，不计启动时间
const samples = [];
for (let i = 0; i < 7; i++) {
  const start = performance.now();
  await refresh();
  samples.push(Number((performance.now() - start).toFixed(2)));
  assert.equal(saved.text.match(/\(1000\)/g)?.length, 4);
}
console.log("card.refresh (mock host, ms)", samples.join(", "), "median", samples.sort((a, b) => a - b)[3]);
