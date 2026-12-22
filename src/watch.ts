/* 「接下来」/ 文件夹页顶部的隐形监听面板：自己不画东西（高度 0），
 * 只在新建事项后弹一个四格选择框，让用户马上把它归格。本机界面添加走 task.created；
 * AI/agent 或别的设备、共享成员带来的事项走 changed，这里一并接住。
 * 不弹的情况：事项已经有格子（本插件页面新建、标签指令认过、别处拖过）、
 * 写了 #Q1–#Q4 之类的指令标签（后台会认）、已经问过（qd.prompted 记着）。 */
import type { Changed } from "@nexttodo/plugin";
import type { DataTask } from "./model";
import { normalizeState, taskMarkerHit } from "./model";
import { STORE_PROMPTED, STORE_STATE } from "./sync";

document.documentElement.style.margin = "0";
document.body.style.cssText = "margin:0;height:0;padding:0;overflow:hidden;background:none";

type Prompted = { [taskId: string]: number };

function normalizePrompted(raw: unknown): Prompted {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Prompted = {};
  for (const [id, at] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof at === "number" && Number.isFinite(at)) out[id] = at;
  }
  return out;
}

const zh = () => nt.context.language !== "en";
const t = (zhText: string, enText: string) => (zh() ? zhText : enText);
const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

let queue: DataTask[] = [];
let busy = false;

async function markPrompted(id: string): Promise<void> {
  const prompted = normalizePrompted(await nt.storage.get(STORE_PROMPTED));
  prompted[id] = Date.now();
  await nt.storage.set(STORE_PROMPTED, prompted);
}

/** 删掉已经不在的事项，别让记录越攒越大。 */
async function prunePrompted(): Promise<void> {
  try {
    const [raw, data] = await Promise.all([nt.storage.get(STORE_PROMPTED), nt.data()]);
    const prompted = normalizePrompted(raw);
    const alive = new Set((data.tasks ?? []).map((task) => String(task.id)));
    const kept: Prompted = {};
    let changed = false;
    for (const [id, at] of Object.entries(prompted)) {
      if (alive.has(id)) kept[id] = at;
      else changed = true;
    }
    if (changed) await nt.storage.set(STORE_PROMPTED, kept);
  } catch {
    /* 清理失败不要紧 */
  }
}

function dialogTitle(task: DataTask): string {
  const title = task.title.replace(/\s+/g, " ").trim();
  const clipped = title.length > 30 ? `${title.slice(0, 29)}…` : title;
  return t(`把「${clipped}」放进哪一格？`, `Which quadrant for “${clipped}”?`);
}

async function askQuadrant(task: DataTask): Promise<void> {
  const id = String(task.id);
  try {
    await markPrompted(id);
  } catch {
    /* 记录写不进去也照样问，最多下次再问一次 */
  }
  try {
    await nt.ui.dialog("assign", {
      title: dialogTitle(task),
      args: { task: id, title: task.title },
    });
  } catch {
    /* 对话框不可用（老版本或不支持对话框的设备）：不打扰，用户还能在详情/菜单里选 */
  }
}

async function drain(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const task = queue.shift();
      if (task) await askQuadrant(task);
    }
  } finally {
    busy = false;
  }
}

async function consider(id: string, fallback?: DataTask): Promise<void> {
  if (!id) return;
  // 等半秒：本插件页面新建、或后台认指令标签，都可能在刚建好这瞬间写 qd.state，别抢在它前面弹框。
  await sleep(500);
  try {
    const [rawState, rawPrompted, data] = await Promise.all([
      nt.storage.get(STORE_STATE),
      nt.storage.get(STORE_PROMPTED),
      nt.data(),
    ]);
    const state = normalizeState(rawState);
    if (id in state) return; // 已经有格子
    const fresh = (data.tasks ?? []).find((item) => String(item.id) === id) ?? fallback;
    if (!fresh) return;
    if (fresh.status === "done" || fresh.status === "dropped") return;
    if (taskMarkerHit(fresh)) return; // 写了 #Q1–#Q4（或象限名），交给对账去归格
    if (id in normalizePrompted(rawPrompted)) return; // 已经问过
    queue.push(fresh);
    void drain();
  } catch {
    /* 读不到就先不问 */
  }
}

nt.on("task.created", (task) => {
  const fresh = task as unknown as DataTask;
  void consider(String(fresh.id), fresh);
});

// AI/agent、别的设备或共享成员带来的事项不发 task.created，走 changed；逐个判断是否需要弹窗。
nt.on("changed", (changed: Changed) => {
  for (const tid of changed.tasks) void consider(String(tid));
});

void prunePrompted();