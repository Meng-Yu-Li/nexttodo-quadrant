import type { Badge, Data, Mark } from "@nexttodo/plugin";

export type BadgeColor = "primary" | "error" | "warn" | "neutral";

export type Lang = "zh" | "en";
export type QuadrantId = "q1" | "q2" | "q3" | "q4";
/** 事项在哪一格：存在插件自己的数据里，跟着账号同步，不碰 NextTodo 的标签。 */
export type QuadState = Record<string, QuadrantId>;
export type DataTask = Data["tasks"][number];
export type DataFolder = Data["folders"][number];
export type DataShare = Data["shares"][number];

export const ALL_FILTER = "all";
export const ROOT_FILTER = "__root__";

/** 待归类：还没选过格子的事项。不再默认算作第四格；排序时排在四格之后。 */
export const UNSORTED_RANK = 5;
export const UNSORTED_BADGE: Record<Lang, string> = { zh: "待归类", en: "Unsorted" };
export const UNSORTED_MARK: Record<Lang, string> = { zh: "待归类", en: "Unsorted" };

export interface QuadrantNames {
  zh: string;
  en: string;
}

export type QuadrantNameMap = Record<QuadrantId, QuadrantNames>;

export interface QuadConfig {
  sync: boolean;
  widgetEnabled: boolean;
  widgetTitles: boolean;
  widgetComplete: boolean;
  /** 永久默认不弹新建选格框：开启后新事项先留「待归类」，用户仍可手动归类。 */
  defaultSkip: boolean;
  /** 在详情面板、⋮ 菜单、选格弹窗里显示「清回待归类」入口。 */
  showClearEntry: boolean;
  /** 待归类区是否折叠；用户手动展开/收起后写入同一字段，重进保持。首启默认折叠。 */
  triageCollapsed: boolean;
  names: QuadrantNameMap;
}

export interface QuadrantMeta {
  id: QuadrantId;
  zh: string;
  en: string;
  zhShort: string;
  enShort: string;
  zhHint: string;
  enHint: string;
  zhBadge: string;
  enBadge: string;
  zhMark: string;
  enMark: string;
  /** 卡片标题：最多 20 个字符，英文用“Q1 · Now”这种短的写法。 */
  enTitle: string;
  color: BadgeColor;
  rank: number;
}

export const QUADRANTS: QuadrantMeta[] = [
  {
    id: "q1",
    zh: "重要且紧急",
    en: "Important & Urgent",
    zhShort: "重要且紧急",
    enShort: "Now",
    zhHint: "马上做",
    enHint: "Do now",
    zhBadge: "重要且紧急",
    enBadge: "Q1 Now",
    zhMark: "必办",
    enMark: "Now",
    enTitle: "Q1 · Now",
    color: "error",
    rank: 1,
  },
  {
    id: "q2",
    zh: "重要不紧急",
    en: "Important, Not Urgent",
    zhShort: "重要不紧急",
    enShort: "Plan",
    zhHint: "安排做",
    enHint: "Schedule",
    zhBadge: "重要不紧急",
    enBadge: "Q2 Plan",
    zhMark: "要事",
    enMark: "Plan",
    enTitle: "Q2 · Plan",
    color: "primary",
    rank: 2,
  },
  {
    id: "q3",
    zh: "不重要但紧急",
    en: "Not Important, Urgent",
    zhShort: "不重要但紧急",
    enShort: "Ask",
    zhHint: "速战速决",
    enHint: "Quickly",
    zhBadge: "不重要但紧急",
    enBadge: "Q3 Ask",
    zhMark: "应急",
    enMark: "Ask",
    enTitle: "Q3 · Ask",
    color: "warn",
    rank: 3,
  },
  {
    id: "q4",
    zh: "不重要不紧急",
    en: "Not Important, Not Urgent",
    zhShort: "不重要不紧急",
    enShort: "Later",
    zhHint: "稍后再做",
    enHint: "Later",
    zhBadge: "不重要不紧急",
    enBadge: "Q4 Wait",
    zhMark: "待办",
    enMark: "Wait",
    enTitle: "Q4 · Later",
    color: "neutral",
    rank: 4,
  },
];

export const QUADRANT_BY_ID: Record<QuadrantId, QuadrantMeta> = {
  q1: QUADRANTS[0]!,
  q2: QUADRANTS[1]!,
  q3: QUADRANTS[2]!,
  q4: QUADRANTS[3]!,
};

export const QUADRANT_IDS: QuadrantId[] = ["q1", "q2", "q3", "q4"];

export const DEFAULT_QUADRANT_NAMES: QuadrantNameMap = {
  q1: { zh: QUADRANT_BY_ID.q1.zh, en: QUADRANT_BY_ID.q1.en },
  q2: { zh: QUADRANT_BY_ID.q2.zh, en: QUADRANT_BY_ID.q2.en },
  q3: { zh: QUADRANT_BY_ID.q3.zh, en: QUADRANT_BY_ID.q3.en },
  q4: { zh: QUADRANT_BY_ID.q4.zh, en: QUADRANT_BY_ID.q4.en },
};

export function normalizeNames(raw: unknown): QuadrantNameMap {
  const out: QuadrantNameMap = {
    q1: { ...DEFAULT_QUADRANT_NAMES.q1 },
    q2: { ...DEFAULT_QUADRANT_NAMES.q2 },
    q3: { ...DEFAULT_QUADRANT_NAMES.q3 },
    q4: { ...DEFAULT_QUADRANT_NAMES.q4 },
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const source = raw as Record<string, unknown>;
  for (const id of QUADRANT_IDS) {
    const value = source[id];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    for (const lang of ["zh", "en"] as const) {
      if (typeof item[lang] !== "string") continue;
      const name = item[lang].trim().slice(0, 30);
      if (name) out[id][lang] = name;
    }
  }
  return out;
}

export function namesFromConfig(raw: unknown): QuadrantNameMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return normalizeNames(null);
  return normalizeNames((raw as Record<string, unknown>).names);
}

export function normalizeConfig(raw: unknown): QuadConfig {
  const cfg = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    sync: cfg.sync !== false,
    // 老版本只有标题偏好，不能把它当成启用小组件的授权。
    widgetEnabled: cfg.widgetEnabled === true,
    widgetTitles: cfg.widgetTitles !== false,
    // 已启用的旧卡片保留直接勾选。隐藏标题或停用时只保留偏好。
    widgetComplete: cfg.widgetComplete === undefined || cfg.widgetComplete === true,
    // 老用户升级后仍保持“新建询问”的既有行为，只有显式开启才永久跳过。
    defaultSkip: cfg.defaultSkip === true,
    // 清回待归类入口默认显示；只有用户显式关闭才隐藏。
    showClearEntry: cfg.showClearEntry !== false,
    // 待归类区首启默认折叠；用户手动展开/收起后会把显式值写回来。
    triageCollapsed: cfg.triageCollapsed !== false,
    names: normalizeNames(cfg.names),
  };
}

export interface TaskInfo {
  task: DataTask;
  /** 还没归格（新加的事项默认待归类）时为 null。 */
  quadrant: QuadrantId | null;
  dueDate: string | null;
  dueText: string;
  overdue: boolean;
  folderId: string | null;
  folderName: string;
  shared: boolean;
  paused: boolean;
  waiting: boolean;
}

export interface FolderOption {
  id: string;
  label: string;
  shared: boolean;
}

export interface Analysis {
  today: string;
  active: TaskInfo[];
  folderOptions: FolderOption[];
  badges: Record<string, Badge>;
  marks: Record<string, Mark>;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function todayStr(now = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function addDays(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function isQuadrantId(value: unknown): value is QuadrantId {
  return value === "q1" || value === "q2" || value === "q3" || value === "q4";
}

/** 存下来的东西可能旧、可能被改坏，只认四格里的值。 */
export function normalizeState(raw: unknown): QuadState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: QuadState = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof id === "string" && id && isQuadrantId(value)) out[id] = value;
  }
  return out;
}

export function quadrantOf(state: QuadState, taskId: string): QuadrantId | null {
  return state[taskId] ?? null;
}

export function withQuadrant(state: QuadState, taskId: string, quadrant: QuadrantId): QuadState {
  return { ...state, [taskId]: quadrant };
}

/** 清回待归类：象限记录直接删掉（待归类 = qd.state 里没有这个 key）。本来就没有时原样返回。 */
export function withoutQuadrant(state: QuadState, taskId: string): QuadState {
  if (!(taskId in state)) return state;
  const next: QuadState = { ...state };
  delete next[taskId];
  return next;
}

/** 事项删了，它在插件里的记录也跟着走，免得越积越多。 */
export function pruneState(state: QuadState, tasks: DataTask[]): QuadState {
  const alive = new Set(tasks.map((task) => String(task.id)));
  const out: QuadState = {};
  let changed = false;
  for (const [id, quadrant] of Object.entries(state)) {
    if (alive.has(id)) out[id] = quadrant;
    else changed = true;
  }
  return changed ? out : state;
}

function folderMap(folders: DataFolder[]): Map<string, DataFolder> {
  return new Map(folders.map((folder) => [String(folder.id), folder]));
}

function folderPath(byId: Map<string, DataFolder>, id: string | null): string {
  if (!id) return "";
  const names: string[] = [];
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const folder = byId.get(cur);
    if (!folder) break;
    names.unshift(folder.name);
    cur = folder.parent_id ? String(folder.parent_id) : null;
  }
  return names.join(" / ");
}

export function sharedRootIds(shares: DataShare[]): Set<string> {
  const ids = new Set<string>();
  for (const share of shares) {
    const members = share.members ?? [];
    const viewers = share.viewers ?? [];
    if (members.length || viewers.length) ids.add(String(share.folder_id));
  }
  return ids;
}

function isSharedFolder(byId: Map<string, DataFolder>, roots: Set<string>, id: string | null): boolean {
  if (!id || roots.size === 0) return false;
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur && !seen.has(cur)) {
    if (roots.has(cur)) return true;
    seen.add(cur);
    const folder = byId.get(cur);
    if (!folder) break;
    cur = folder.parent_id ? String(folder.parent_id) : null;
  }
  return false;
}

/** 这个事项当前用户能不能改：在看得到的共享文件夹里，只读成员（viewers）的事项不能改。 */
export function taskWritable(data: Data, task: DataTask): boolean {
  const folderId = task.folder_id ? String(task.folder_id) : null;
  if (!folderId) return true;
  const userId = data.user?.id;
  if (!userId) return true;
  const byId = folderMap(data.folders ?? []);
  const shares = new Map((data.shares ?? []).map((share) => [String(share.folder_id), share]));
  const seen = new Set<string>();
  let cur: string | null = folderId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const share = shares.get(cur);
    if (share) return !(share.viewers ?? []).includes(userId);
    const folder = byId.get(cur);
    cur = folder?.parent_id ? String(folder.parent_id) : null;
  }
  return true;
}

/** 改象限（含清回待归类）前的统一业务校验；返回错误码，null 表示可以改。 */
export type QuadrantChangeErrorCode = "task-not-found" | "task-done-or-dropped" | "task-readonly";

export function quadrantChangeError(data: Data, task: DataTask | undefined): QuadrantChangeErrorCode | null {
  if (!task) return "task-not-found";
  if (task.status === "done" || task.status === "dropped") return "task-done-or-dropped";
  if (!taskWritable(data, task)) return "task-readonly";
  return null;
}

/** 拖拽投放目标：q1–q4 或 "none"（待归类）。 */
export type DragDropTarget = QuadrantId | "none" | null;

/** 拖拽松手时的提交决策（纯函数，便于单测）。 */
export type DragCommitAction = "move" | "clear" | "noop" | "denied";

export function dragCommitAction(
  from: QuadrantId | "none",
  target: DragDropTarget,
  clearEntryEnabled: boolean,
): DragCommitAction {
  if (!target) return "noop";
  if (target === "none") {
    // 本来就在待归类：无论开关如何都是 no-op。
    if (from === "none") return "noop";
    // 清回入口关闭时，待归类不接受从四格拖入的投放（与按钮显隐口径一致）。
    if (!clearEntryEnabled) return "denied";
    return "clear";
  }
  return from === target ? "noop" : "move";
}

export function buildBadges(active: TaskInfo[], lang: Lang, names = DEFAULT_QUADRANT_NAMES): Record<string, Badge> {
  const badges: Record<string, Badge> = {};
  for (const item of active) {
    if (!item.quadrant) {
      badges[String(item.task.id)] = {
        text: UNSORTED_BADGE[lang],
        color: "neutral",
        rank: UNSORTED_RANK,
        place: "title",
      };
      continue;
    }
    const meta = QUADRANT_BY_ID[item.quadrant];
    const name = names[item.quadrant][lang];
    const defaultBadge = lang === "zh" ? meta.zhBadge : meta.enBadge;
    badges[String(item.task.id)] = {
      // 宿主小标签最多 8 个字；默认英文仍使用短名，改名后按 Unicode 码点截取。
      text: name === meta[lang] ? defaultBadge : Array.from(name).slice(0, 8).join("").trimEnd(),
      color: meta.color,
      rank: meta.rank,
      place: "title",
    };
  }
  return badges;
}

export function buildMarks(active: TaskInfo[], today: string, lang: Lang): Record<string, Mark> {
  const end = addDays(today, 6);
  const best = new Map<string, QuadrantId>();
  for (const item of active) {
    if (!item.quadrant) continue;
    if (!item.dueDate) continue;
    if (item.dueDate < today || item.dueDate > end) continue;
    const current = best.get(item.dueDate);
    if (!current || QUADRANT_BY_ID[item.quadrant].rank < QUADRANT_BY_ID[current].rank) {
      best.set(item.dueDate, item.quadrant);
    }
  }
  const marks: Record<string, Mark> = {};
  for (const [day, quadrant] of best) {
    const meta = QUADRANT_BY_ID[quadrant];
    marks[day] = {
      // Calendar marks have a 4-character limit; keep the compact native label.
      text: lang === "zh" ? meta.zhMark : meta.enMark,
      color: meta.color,
    };
  }
  return marks;
}

export function analyze(data: Data, lang: Lang, state: QuadState, today = todayStr(), names = DEFAULT_QUADRANT_NAMES): Analysis {
  // 同一快照下的几千条事项共用文件夹索引，避免逐条重建整棵树。
  const folders = folderMap(data.folders ?? []);
  const sharedRoots = sharedRootIds(data.shares ?? []);
  const active: TaskInfo[] = [];

  for (const task of data.tasks ?? []) {
    if (task.status === "done" || task.status === "dropped") continue;
    const id = String(task.id);
    const dueDate = task.due?.date ?? null;
    const folderId = task.folder_id ? String(task.folder_id) : null;
    active.push({
      task,
      quadrant: quadrantOf(state, id),
      dueDate,
      dueText: "",
      overdue: Boolean(dueDate && dueDate < today),
      folderId,
      folderName: folderPath(folders, folderId),
      shared: isSharedFolder(folders, sharedRoots, folderId),
      paused: task.status === "paused",
      waiting: task.status === "waiting",
    });
  }

  active.sort((a, b) => {
    const byDue = (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31");
    if (byDue !== 0) return byDue;
    return a.task.number - b.task.number;
  });

  const folderOptions: FolderOption[] = [];
  const seenFolders = new Set<string>();
  let hasRoot = false;
  for (const item of active) {
    if (!item.folderId) {
      hasRoot = true;
      continue;
    }
    if (seenFolders.has(item.folderId)) continue;
    seenFolders.add(item.folderId);
    folderOptions.push({
      id: item.folderId,
      label: item.folderName,
      shared: item.shared,
    });
  }
  folderOptions.sort((a, b) => a.label.localeCompare(b.label, lang === "zh" ? "zh-CN" : "en"));
  if (hasRoot) folderOptions.push({ id: ROOT_FILTER, label: "", shared: false });

  return {
    today,
    active,
    folderOptions,
    badges: buildBadges(active, lang, names),
    marks: buildMarks(active, today, lang),
  };
}

export function filterItems(items: TaskInfo[], folderFilter: string): TaskInfo[] {
  if (folderFilter === ALL_FILTER) return items;
  if (folderFilter === ROOT_FILTER) return items.filter((item) => item.folderId === null);
  return items.filter((item) => item.folderId === folderFilter);
}

export function itemsByQuadrant(items: TaskInfo[], quadrant: QuadrantId): TaskInfo[] {
  return items.filter((item) => item.quadrant === quadrant);
}

/** 还没归格的事项。 */
export function unsortedItems(items: TaskInfo[]): TaskInfo[] {
  return items.filter((item) => !item.quadrant);
}
