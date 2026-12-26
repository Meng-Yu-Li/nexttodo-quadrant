/* 给 AI / agent 经 MCP、命令行或工具接口调用的动作（plugin.json 的 agent.actions）：
 * - list：看当前四格与待归类里有哪些事项（只读，changes: false）；
 * - assign：把事项放进某一格，或设成 none 清回「待归类」。
 * 改动走与界面一致的路：写 qd.state，再等一次对账把星标与日历标记写完，
 * 都在返回结果之前做完（宿主把动作期间的改动算在这次运行里，之后做的不算）。 */
import type { Json } from "@nexttodo/plugin";
import {
  analyze,
  namesFromConfig,
  isQuadrantId,
  itemsByQuadrant,
  normalizeState,
  quadrantOf,
  taskWritable,
  todayStr,
  unsortedItems,
  type DataTask,
  type Lang,
  type QuadrantId,
  type QuadState,
  type TaskInfo,
  type QuadrantNameMap,
} from "./model";
import {
  STORE_STATE,
  getSyncStatus,
  syncAfterChange,
  trackedStorageSet,
  writeQuadrant,
} from "./sync";

type Args = { [key: string]: Json };

const lang = (): Lang => (nt.context.language === "en" ? "en" : "zh");
const t = (zhText: string, enText: string) => (lang() === "zh" ? zhText : enText);

const GROUP_KEYS = ["q1", "q2", "q3", "q4", "unsorted"] as const;
type GroupKey = (typeof GROUP_KEYS)[number];

/** 每格最多列这么多条，再多只给数量（结果 JSON 最多 100 KB）。 */
const LIST_CAP = 60;

function groupLabels(names: QuadrantNameMap): Record<GroupKey, string> {
  const language = lang();
  return {
    q1: names.q1[language],
    q2: names.q2[language],
    q3: names.q3[language],
    q4: names.q4[language],
    unsorted: language === "zh" ? "待归类" : "Unsorted",
  };
}

function packItem(item: TaskInfo): Json {
  return {
    id: String(item.task.id),
    title: item.task.title,
    due: item.dueDate,
    overdue: item.overdue,
    folder: item.folderName || (lang() === "zh" ? "未归档" : "No folder"),
    status: item.task.status,
  };
}

async function handleList(args: Args): Promise<Json> {
  const only = typeof args.quadrant === "string" ? args.quadrant : "";
  if (only && !(GROUP_KEYS as readonly string[]).includes(only)) {
    throw new Error(t(`没有叫「${only}」的格；可用 q1–q4 或 unsorted。`, `No group “${only}”; use q1–q4 or unsorted.`));
  }
  const [data, raw, cfg] = await Promise.all([nt.data(), nt.storage.get(STORE_STATE), nt.storage.get("qd.config")]);
  const state = normalizeState(raw);
  const names = namesFromConfig(cfg);
  const analysis = analyze(data, lang(), state, todayStr());

  const groups: Record<GroupKey, TaskInfo[]> = {
    q1: itemsByQuadrant(analysis.active, "q1"),
    q2: itemsByQuadrant(analysis.active, "q2"),
    q3: itemsByQuadrant(analysis.active, "q3"),
    q4: itemsByQuadrant(analysis.active, "q4"),
    unsorted: unsortedItems(analysis.active),
  };

  const counts: Record<string, number> = {};
  const quadrants: Record<string, Json[]> = {};
  const truncated: Record<string, number> = {};
  for (const key of GROUP_KEYS) {
    if (only && key !== only) continue;
    const items = groups[key];
    counts[key] = items.length;
    quadrants[key] = items.slice(0, LIST_CAP).map(packItem) as Json[];
    if (items.length > LIST_CAP) truncated[key] = items.length;
  }

  return {
    today: analysis.today,
    labels: groupLabels(names) as unknown as Json,
    counts: counts as unknown as Json,
    quadrants: quadrants as unknown as Json,
    ...(Object.keys(truncated).length ? { truncated: truncated as unknown as Json } : {}),
    hint: t(
      "用 assign 把事项放进某一格（q1–q4）或清回待归类（none）。",
      "Use assign to put a task in a quadrant (q1–q4) or clear it back to unsorted (none).",
    ),
  };
}

function withoutQuadrant(state: QuadState, taskId: string): QuadState {
  if (!(taskId in state)) return state;
  const next: QuadState = { ...state };
  delete next[taskId];
  return next;
}

async function handleAssign(args: Args): Promise<Json> {
  const taskId = typeof args.task_id === "string" ? args.task_id.trim() : typeof args.task_id === "number" ? String(args.task_id) : "";
  if (!taskId) throw new Error(t("缺少 task_id。", "task_id is required."));
  const rawQuadrant = typeof args.quadrant === "string" ? args.quadrant.trim().toLowerCase() : "";
  if (rawQuadrant !== "none" && !isQuadrantId(rawQuadrant)) {
    throw new Error(t("quadrant 只能是 q1、q2、q3、q4 或 none。", "quadrant must be q1, q2, q3, q4 or none."));
  }
  const target: QuadrantId | null = rawQuadrant === "none" ? null : rawQuadrant;

  const [data, rawState, rawConfig] = await Promise.all([nt.data(), nt.storage.get(STORE_STATE), nt.storage.get("qd.config")]);
  const state = normalizeState(rawState);
  const task: DataTask | undefined = (data.tasks ?? []).find((item) => String(item.id) === taskId);
  if (!task) {
    throw new Error(t(`找不到事项 ${taskId}，可能已被删除。`, `Task ${taskId} was not found; it may have been deleted.`));
  }
  if (task.status === "done" || task.status === "dropped") {
    throw new Error(t("这个事项已经完成或已放弃，不能再改象限。", "This task is done or dropped; its quadrant can't be changed."));
  }
  if (!taskWritable(data, task)) {
    throw new Error(t("这个事项在只读共享的文件夹里，改不了。", "This task is in a read-only shared folder and can't be changed."));
  }

  const before = quadrantOf(state, taskId);
  if (target === null) {
    const next = withoutQuadrant(state, taskId);
    if (next !== state) await trackedStorageSet(STORE_STATE, next);
  } else {
    await writeQuadrant(taskId, target);
  }

  // 等一次对账：小标签与未来 7 天的日历标记要在返回前写完。
  try {
    await syncAfterChange();
  } catch {
    /* 对账自己会退避重试；象限已经存好了 */
  }
  const synced = getSyncStatus().phase === "synced";

  const changed = before !== target;
  const names = namesFromConfig(rawConfig);
  const label = target ? groupLabels(names)[target] : groupLabels(names).unsorted;
  return {
    ok: true,
    task: { id: taskId, title: task.title },
    previous: before,
    quadrant: target,
    label,
    changed,
    synced,
    ...(synced
      ? {}
      : {
          note: t(
            "象限已存好；小标签和日历标记会稍后自动补写。",
            "The quadrant is saved; badges and calendar marks will catch up shortly.",
          ),
        }),
  };
}

export function setupActions(): void {
  nt.actions.handle("list", (args) => handleList(args));
  nt.actions.handle("assign", (args) => handleAssign(args));
}