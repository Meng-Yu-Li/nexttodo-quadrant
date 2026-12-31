/* 「接下来」/ 文件夹页顶部的隐形监听面板：自己不画东西（高度 0），
 * 只在新建事项后弹一个四格选择框，让用户马上把它归格。本机界面添加走 task.created；
 * AI/agent 或别的设备、共享成员带来的事项走 changed，这里一并接住。
 * 不弹的情况：事项已经有格子（本插件页面新建、别处拖过、AI 分过）、已经问过（qd.prompted 记着）。 */
import type { Changed } from "@nexttodo/plugin";
import type { DataTask } from "./model";
import { normalizeState } from "./model";
import { readConfig, STORE_PROMPTED, STORE_SKIP, STORE_STATE } from "./sync";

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

/** 待归类事项的「刚创建」时间：优先 created_at，缺失或不合理时退回 updated_at，统一成毫秒。 */
function createdAtMs(task: DataTask): number {
  const pick = (value: unknown): number => {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? n * 1000 : n; // 秒级时间戳补成毫秒
  };
  return pick(task.created_at) || pick(task.updated_at) || 0;
}

function skipAtMs(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
}

/** 未保存过设置时正常询问并记账。读取异常时只在当前面板去重。 */
async function promptMode(): Promise<"skip" | "ask" | "ask-locally"> {
  try {
    return (await readConfig()).defaultSkip ? "skip" : "ask";
  } catch {
    return "ask-locally";
  }
}

/** 点过「跳过」后，在点击时刻之前创建、仍待归类的事项都不再弹窗（全部按「暂不归类」）。 */
function inSkipWindow(task: DataTask, skipAt: number): boolean {
  if (!skipAt) return false;
  const at = createdAtMs(task);
  return at === 0 || at <= skipAt;
}

const zh = () => nt.context.language !== "en";
const t = (zhText: string, enText: string) => (zh() ? zhText : enText);
const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const queue: { task: DataTask; canRecord: boolean }[] = [];
const askedLocally = new Set<string>();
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

async function askQuadrant(task: DataTask, flash: string | null, canRecord: boolean): Promise<string | null> {
  const id = String(task.id);
  if (canRecord) {
    try {
      await markPrompted(id);
    } catch {
      askedLocally.add(id);
    }
  } else {
    askedLocally.add(id);
  }
  try {
    const result = await nt.ui.dialog("assign", {
      title: dialogTitle(task),
      args: { task: id, title: task.title, ...(flash ? { flash } : {}) },
    });
    // 对话框选完某格后带回「已放进…」的提示，交给下一个框显示。
    if (result && typeof result === "object" && !Array.isArray(result) && typeof (result as { message?: unknown }).message === "string") {
      return (result as { message: string }).message;
    }
    return null;
  } catch {
    /* 对话框不可用（老版本或不支持对话框的设备）：不打扰，用户还能在详情/菜单里选 */
    return null;
  }
}

async function drain(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    let flash: string | null = null;
    while (queue.length) {
      const entry = queue.shift();
      // 排队期间可能已经被分格、被问过，或用户点了「跳过」；问之前再确认一次。
      if (!entry || !(await stillNeedsAsking(entry.task))) continue;
      const mode = await promptMode();
      if (mode === "skip") continue;
      // 入队或出队时有一次读配置失败，本次都不写跨设备的已询问记录。
      flash = await askQuadrant(entry.task, flash, entry.canRecord && mode === "ask");
    }
    if (flash) {
      // 没有下一个框了，把最后一条提示用普通 toast 显示。
      try {
        await nt.ui.toast(flash);
      } catch {
        /* toast is optional */
      }
    }
  } finally {
    busy = false;
  }
}

async function stillNeedsAsking(task: DataTask): Promise<boolean> {
  if (askedLocally.has(String(task.id))) return false;
  try {
    const [rawState, rawPrompted, rawSkip, data] = await Promise.all([
      nt.storage.get(STORE_STATE),
      nt.storage.get(STORE_PROMPTED),
      nt.storage.get(STORE_SKIP),
      nt.data(),
    ]);
    const id = String(task.id);
    if (id in normalizeState(rawState)) return false; // 已经有格子
    if (id in normalizePrompted(rawPrompted)) return false; // 已经问过
    if (inSkipWindow(task, skipAtMs(rawSkip))) return false; // 被「跳过」覆盖
    // 排队期间事项可能已经被删除、已完成或已放弃：不再弹窗。
    const fresh = (data.tasks ?? []).find((item) => String(item.id) === id);
    if (!fresh || fresh.status === "done" || fresh.status === "dropped") return false;
    return true;
  } catch {
    return false;
  }
}

async function consider(id: string, fallback?: DataTask): Promise<void> {
  if (!id) return;
  // 等半秒：本插件页面新建或 AI 分格可能在刚建好这瞬间写 qd.state，别抢在它前面弹框。
  await sleep(500);
  try {
    const [rawState, rawPrompted, rawSkip, data] = await Promise.all([
      nt.storage.get(STORE_STATE),
      nt.storage.get(STORE_PROMPTED),
      nt.storage.get(STORE_SKIP),
      nt.data(),
    ]);
    const state = normalizeState(rawState);
    if (id in state) return; // 已经有格子
    const fresh = (data.tasks ?? []).find((item) => String(item.id) === id) ?? fallback;
    if (!fresh) return;
    if (fresh.status === "done" || fresh.status === "dropped") return;
    if (id in normalizePrompted(rawPrompted)) return; // 已经问过
    if (inSkipWindow(fresh, skipAtMs(rawSkip))) return;
    const mode = await promptMode();
    if (mode === "skip") return;
    queue.push({ task: fresh, canRecord: mode === "ask" });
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
