import type { Badge, Data, Mark, Task } from "@nexttodo/plugin";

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

/** 升级到 1.7.0 时的一次性迁移：旧版把没记录的活跃事项当作 Q4，这里把它们明确记成 Q4，
 *  保持升级前看到的归属；之后新建的事项才从「待归类」开始。 */
export function backfillQ4(state: QuadState, tasks: DataTask[]): QuadState {
  let out = state;
  for (const task of tasks) {
    if (task.status === "done" || task.status === "dropped") continue;
    const id = String(task.id);
    if (id in out) continue;
    if (out === state) out = { ...state };
    out[id] = "q4";
  }
  return out;
}

function folderMap(folders: DataFolder[]): Map<string, DataFolder> {
  return new Map(folders.map((folder) => [String(folder.id), folder]));
}

export function folderPath(folders: DataFolder[], id: string | null): string {
  if (!id) return "";
  const byId = folderMap(folders);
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

function isSharedFolder(folders: DataFolder[], roots: Set<string>, id: string | null): boolean {
  if (!id || roots.size === 0) return false;
  const byId = folderMap(folders);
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

/* ───────────────── 在本体添加/编辑事项时写的象限标签 ─────────────────
 * 在 NextTodo 快速添加栏、新建事项页或详情标签里写 #Q1–#Q4（或 #象限1–#象限4、
 * 或完整的象限名），后台认出后把事项放进那一格，再把用作指令的标签取下来。
 * 只认这一组明确的指令词；旧版的「重要」「紧急」不在其中，永远不会被当成指令删除。 */

const MARKER_TAGS: Record<string, QuadrantId> = {
  q1: "q1",
  quadrant1: "q1",
  象限1: "q1",
  四象限1: "q1",
  重要且紧急: "q1",
  重要紧急: "q1",
  紧急且重要: "q1",
  q2: "q2",
  quadrant2: "q2",
  象限2: "q2",
  四象限2: "q2",
  重要不紧急: "q2",
  重要但不紧急: "q2",
  q3: "q3",
  quadrant3: "q3",
  象限3: "q3",
  四象限3: "q3",
  不重要但紧急: "q3",
  不重要紧急: "q3",
  紧急不重要: "q3",
  紧急但不重要: "q3",
  q4: "q4",
  quadrant4: "q4",
  象限4: "q4",
  四象限4: "q4",
  不重要不紧急: "q4",
  不重要且不紧急: "q4",
};

export function markerTagQuadrant(tag: string): QuadrantId | null {
  const key = tag.trim().replace(/^#+/, "").toLowerCase();
  return key ? (MARKER_TAGS[key] ?? null) : null;
}

/** 不区分大小写、中英文别名，把参数里的象限写法认成 q1–q4；不是象限时返回 null。 */
export function parseQuadrant(value: unknown): QuadrantId | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().toLowerCase();
  if (isQuadrantId(raw)) return raw;
  const fromTag = markerTagQuadrant(raw);
  if (fromTag) return fromTag;
  if (raw === "1" || raw === "重要紧急") return "q1";
  if (raw === "2") return "q2";
  if (raw === "3") return "q3";
  if (raw === "4") return "q4";
  return null;
}

export interface MarkerHit {
  taskId: string;
  quadrant: QuadrantId;
  /** 事项上用作指令的标签原样，用于从事项上取下。 */
  tags: string[];
}

/** 一个事项上带的象限指令标签；带了好几个时取优先级最高的那一格。 */
export function taskMarkerHit(task: DataTask): MarkerHit | null {
  const tags = task.tags ?? [];
  let quadrant: QuadrantId | null = null;
  const matched: string[] = [];
  for (const tag of tags) {
    const q = markerTagQuadrant(tag);
    if (!q) continue;
    matched.push(tag);
    if (!quadrant || QUADRANT_BY_ID[q].rank < QUADRANT_BY_ID[quadrant].rank) quadrant = q;
  }
  if (!quadrant) return null;
  return { taskId: String(task.id), quadrant, tags: matched };
}

export function buildBadges(active: TaskInfo[], lang: Lang): Record<string, Badge> {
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
    badges[String(item.task.id)] = {
      text: lang === "zh" ? meta.zhBadge : meta.enBadge,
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
      text: lang === "zh" ? meta.zhMark : meta.enMark,
      color: meta.color,
    };
  }
  return marks;
}

export function analyze(data: Data, lang: Lang, state: QuadState, today = todayStr()): Analysis {
  const folders = data.folders ?? [];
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
    badges: buildBadges(active, lang),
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

/* ───────────────── 旧版（1.0.x）留下的「重要」「紧急」标签 ─────────────────
 * 1.0.x 把象限写成 NextTodo 的标签；1.1.0 起象限只存在插件里。
 * 这里只做只读迁移：第一次打开时认出旧标签、把能还原的象限搬进插件自己的数据。
 * 插件绝不修改或删除事项上的任何标签（「重要」「紧急」太常见，可能是用户自己加的）。
 */

const LEGACY_IMPORTANT = new Set(["重要", "important"]);
const LEGACY_URGENT = new Set(["紧急", "urgent"]);

function isLegacyImportant(tag: string): boolean {
  return LEGACY_IMPORTANT.has(tag.trim().toLowerCase());
}

function isLegacyUrgent(tag: string): boolean {
  return LEGACY_URGENT.has(tag.trim().toLowerCase());
}

/** 旧标签能还原的象限，迁进插件自己的数据，用户不用重新拖一遍。只读，不改标签。 */
export function quadrantFromTags(task: Task): QuadrantId | null {
  const tags = task.tags ?? [];
  const important = tags.some(isLegacyImportant);
  const urgent = tags.some(isLegacyUrgent);
  if (!important && !urgent) return null;
  if (important && urgent) return "q1";
  if (important) return "q2";
  return "q3";
}

export function migrateState(tasks: DataTask[]): QuadState {
  const state: QuadState = {};
  for (const task of tasks) {
    const quadrant = quadrantFromTags(task);
    if (quadrant) state[String(task.id)] = quadrant;
  }
  return state;
}
