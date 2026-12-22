import type { Badge, Data, Mark, PluginOp } from "@nexttodo/plugin";
import {
  addDays,
  analyze,
  backfillQ4,
  migrateState,
  normalizeState,
  taskMarkerHit,
  taskWritable,
  todayStr,
  withQuadrant,
  type DataTask,
  type QuadState,
} from "./model";

type DataTaskLike = DataTask;

/* ───────────────────────── 存储键与常量 ───────────────────────── */

export const STORE_CONFIG = "qd.config";
export const STORE_STATE = "qd.state";
/** 一次性迁移的标记：旧版把没记录的事项当作 Q4，升级时回填一次，之后不再默认。 */
export const STORE_META = "qd.meta";
/** 已经弹过选格框的事项（避免重复打扰）。 */
export const STORE_PROMPTED = "qd.prompted";

/** NextTodo 每个插件每分钟硬上限 60 次写入；插件自己留出余量给新建/保存象限等动作。 */
const SOFT_WRITE_LIMIT = 48;
const WRITE_WINDOW_MS = 60_000;
const MAX_BATCH = 1_000;

export type SyncPhase = "idle" | "syncing" | "synced" | "pending" | "error";
export type SyncReason =
  | "rate_limit"
  | "budget"
  | "temporary"
  | "forbidden"
  | "invalid"
  | "unsupported"
  | "failed";

export interface SyncStatus {
  phase: SyncPhase;
  /** 已确认写进 NextTodo 的事项星标数。 */
  badges: number;
  /** 已确认写进日历的标记天数。 */
  marks: number;
  /** 期望与实际之间还差多少项（缺的 + 多余的）。 */
  pending: number;
  retryAt: number | null;
  reason: SyncReason | null;
  updatedAt: number;
}

/* ───────────────────────── 写入预算（本实例） ───────────────────────── */

const writeTimes: number[] = [];

function pruneWrites(now: number) {
  while (writeTimes.length && now - writeTimes[0]! >= WRITE_WINDOW_MS) writeTimes.shift();
}

/** 包一层：记录本实例实际发生过的写入，用来在撞到宿主硬上限前先自己缓一缓。 */
export async function trackedWrite<T>(run: () => Promise<T>): Promise<T> {
  const out = await run();
  const now = Date.now();
  writeTimes.push(now);
  pruneWrites(now);
  return out;
}

export function trackedApply(ops: PluginOp[]) {
  return trackedWrite(() => nt.apply(ops));
}

export function trackedStorageSet(key: string, value: Parameters<typeof nt.storage.set>[1]) {
  return trackedWrite(() => nt.storage.set(key, value));
}

class BudgetError extends Error {
  constructor(readonly waitMs: number) {
    super("write budget");
  }
}

function ensureBudget() {
  const now = Date.now();
  pruneWrites(now);
  if (writeTimes.length < SOFT_WRITE_LIMIT) return;
  const oldest = writeTimes[0]!;
  throw new BudgetError(Math.max(1_000, oldest + WRITE_WINDOW_MS - now + 300));
}

class SyncFailure extends Error {
  constructor(
    readonly reason: SyncReason,
    readonly retry: boolean,
    message: string,
    readonly waitMs: number | null = null,
  ) {
    super(message);
  }
}

function lang(): "zh" | "en" {
  return nt.context.language === "en" ? "en" : "zh";
}

function syncEnabled(raw: unknown): boolean {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const sync = (raw as { sync?: unknown }).sync;
    if (typeof sync === "boolean") return sync;
  }
  return true;
}

function chunks<T>(entries: [string, T][], size: number): [string, T][][] {
  const out: [string, T][][] = [];
  for (let i = 0; i < entries.length; i += size) out.push(entries.slice(i, i + size));
  return out;
}

/* ───────────────────────── 与 NextTodo 实际状态对账 ───────────────────────── */

interface RawData {
  data: Data;
  state: QuadState;
  syncOn: boolean;
  actualBadges: { task: string; badge: Badge }[];
  actualMarks: { day: string; mark: Mark }[];
  today: string;
}

interface Snapshot {
  desiredBadges: Record<string, Badge>;
  desiredMarks: Record<string, Mark>;
  actualBadges: { task: string; badge: Badge }[];
  actualMarks: { day: string; mark: Mark }[];
  knownTaskIds: Set<string>;
  syncOn: boolean;
  today: string;
}

async function listAllMarks(today: string) {
  // 插件只会写 today..today+6，但旧窗口、跨天后遗留的日期可能落在附近；读整个十年范围只为找自己的残留标记（读不占写入额度）。
  const from = addDays(today, -3_650);
  const to = addDays(today, 3_650);
  return nt.marks.list(from, to);
}

function sameBadge(actual: Badge, desired: Badge): boolean {
  return (
    actual.text === desired.text &&
    actual.color === desired.color &&
    (actual.place ?? undefined) === (desired.place ?? undefined) &&
    (actual.rank ?? undefined) === (desired.rank ?? undefined)
  );
}

function sameMark(actual: Mark, desired: Mark): boolean {
  return actual.text === desired.text && actual.color === desired.color;
}

async function readRaw(): Promise<RawData> {
  const today = todayStr();
  const [data, rawState, rawConfig, actualBadges, actualMarks] = await Promise.all([
    nt.data(),
    nt.storage.get(STORE_STATE),
    nt.storage.get(STORE_CONFIG),
    nt.badges.list(),
    listAllMarks(today),
  ]);
  return {
    data,
    state: normalizeState(rawState),
    syncOn: syncEnabled(rawConfig),
    actualBadges: actualBadges.map((item) => ({ task: String(item.task), badge: item.badge })),
    actualMarks: actualMarks.map((item) => ({ day: item.day, mark: item.mark })),
    today,
  };
}

function buildSnapshot(raw: RawData, state: QuadState): Snapshot {
  const analysis = analyze(raw.data, lang(), state, raw.today);
  return {
    desiredBadges: raw.syncOn ? analysis.badges : {},
    desiredMarks: raw.syncOn ? analysis.marks : {},
    actualBadges: raw.actualBadges,
    actualMarks: raw.actualMarks,
    knownTaskIds: new Set((raw.data.tasks ?? []).map((task) => String(task.id))),
    syncOn: raw.syncOn,
    today: raw.today,
  };
}

async function readSnapshot(): Promise<Snapshot> {
  const raw = await readRaw();
  return buildSnapshot(raw, raw.state);
}

function badgeDiff(snap: Snapshot): Record<string, Badge | null> {
  const ops: Record<string, Badge | null> = {};
  const actual = new Map(snap.actualBadges.map((item) => [item.task, item.badge]));
  for (const [id, badge] of Object.entries(snap.desiredBadges)) {
    const have = actual.get(id);
    if (!have || !sameBadge(have, badge)) ops[id] = badge;
  }
  for (const item of snap.actualBadges) {
    if (item.task in snap.desiredBadges) continue;
    // 关掉同步时全清；开着时只清读得到的事项，读不到（隐藏/受限）的事项不擅自动。
    if (!snap.syncOn || snap.knownTaskIds.has(item.task)) ops[item.task] = null;
  }
  return ops;
}

function markDiff(snap: Snapshot): Record<string, Mark | null> {
  const ops: Record<string, Mark | null> = {};
  const actual = new Map(snap.actualMarks.map((item) => [item.day, item.mark]));
  for (const [day, mark] of Object.entries(snap.desiredMarks)) {
    const have = actual.get(day);
    if (!have || !sameMark(have, mark)) ops[day] = mark;
  }
  for (const item of snap.actualMarks) {
    if (!(item.day in snap.desiredMarks)) ops[item.day] = null;
  }
  return ops;
}

function measure(snap: Snapshot) {
  const badgeOps = badgeDiff(snap);
  const markOps = markDiff(snap);
  let badges = 0;
  for (const id of Object.keys(snap.desiredBadges)) if (!(id in badgeOps)) badges++;
  let marks = 0;
  for (const day of Object.keys(snap.desiredMarks)) if (!(day in markOps)) marks++;
  return {
    badges,
    marks,
    pending: Object.keys(badgeOps).length + Object.keys(markOps).length,
  };
}

/* ───────────────────────── 本体里写的象限标签 ───────────────────────── */

interface Consumed {
  state: QuadState;
  changed: boolean;
  removals: PluginOp[];
}

/** 认出用户在本体标的 #Q1–#Q4 等指令标签：只在本地还没有明确格子记录时才用它归格；
 *  已经手动选过格子的事项，以本地记录为准，遗留的旧象限标签只清理、不再把格子改回去。 */
function consumeMarkers(data: Data, state: QuadState): Consumed {
  let next = state;
  let changed = false;
  const removals: PluginOp[] = [];
  for (const task of data.tasks ?? []) {
    if (task.status === "done" || task.status === "dropped") continue;
    const hit = taskMarkerHit(task);
    if (!hit) continue;
    // 只看不改的共享文件夹里改不了事项，指令标签留着，也不在本地偷偷归格。
    if (!taskWritable(data, task)) continue;
    if (!(hit.taskId in next)) {
      next = withQuadrant(next, hit.taskId, hit.quadrant);
      changed = true;
    }
    removals.push({ op: "task.update", id: hit.taskId, untag: hit.tags } as PluginOp);
  }
  return { state: next, changed, removals };
}

/** 给前台页面用：读出指令标签带来的归格结果与要取下的标签（不直接写库）。 */
export function consumeMarkersForeground(data: Data, state: QuadState): Consumed {
  return consumeMarkers(data, state);
}

/** 一个事项上残留的指令标签；没有就返回 null。 */
export function markerCleanupOp(task: DataTaskLike): PluginOp | null {
  const hit = taskMarkerHit(task);
  if (!hit) return null;
  return { op: "task.update", id: hit.taskId, untag: hit.tags } as PluginOp;
}

function backfilled(raw: unknown): boolean {
  return Boolean(raw && typeof raw === "object" && !Array.isArray(raw) && (raw as { backfill?: unknown }).backfill === true);
}

/** 升级到 1.7.0 时跑一次：把旧版眼里默认是 Q4 的活跃事项回填成明确的 Q4。
 *  之后新建的事项不再有默认格子，从「待归类」开始，由弹窗或用户自己选。 */
export async function ensureBackfilled(): Promise<void> {
  if (backfilled(await nt.storage.get(STORE_META))) return;
  const [data, raw] = await Promise.all([nt.data(), nt.storage.get(STORE_STATE)]);
  // 全新安装（还没有 qd.state）时先按旧版「重要 / 紧急」标签只读迁移一次，再回填其余为 Q4。
  const state = raw === undefined ? migrateState(data.tasks ?? []) : normalizeState(raw);
  const filled = backfillQ4(state, data.tasks ?? []);
  ensureBudget();
  if (filled !== state) await trackedStorageSet(STORE_STATE, filled);
  await trackedStorageSet(STORE_META, { backfill: true });
}

async function reconcileSignals(): Promise<{ badges: number; marks: number }> {
  await ensureBackfilled().catch(() => {
    /* 迁移失败不挡对账，下次再来 */
  });
  const raw = await readRaw();
  let state = raw.state;
  const consumed = consumeMarkers(raw.data, state);
  if (consumed.changed) {
    state = consumed.state;
    ensureBudget();
    await trackedStorageSet(STORE_STATE, state);
  }
  if (consumed.removals.length) {
    ensureBudget();
    await trackedApply(consumed.removals);
  }

  const snap = buildSnapshot(raw, state);
  const badgeOps = badgeDiff(snap);
  const markOps = markDiff(snap);

  for (const part of chunks(Object.entries(badgeOps), MAX_BATCH)) {
    ensureBudget();
    await trackedWrite(() => nt.badges.set(Object.fromEntries(part)));
  }
  for (const part of chunks(Object.entries(markOps), MAX_BATCH)) {
    ensureBudget();
    await trackedWrite(() => nt.marks.set(Object.fromEntries(part)));
  }
  return { badges: Object.keys(snap.desiredBadges).length, marks: Object.keys(snap.desiredMarks).length };
}

/* ───────────────────────── 调度：单飞、防抖、退避 ───────────────────────── */

let status: SyncStatus = {
  phase: "idle",
  badges: 0,
  marks: 0,
  pending: 0,
  retryAt: null,
  reason: null,
  updatedAt: Date.now(),
};
const listeners = new Set<(value: SyncStatus) => void>();

function emit(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch, updatedAt: Date.now() };
  for (const listener of listeners) {
    try {
      listener(status);
    } catch {
      /* listener errors must not break sync */
    }
  }
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function onSyncStatus(listener: (value: SyncStatus) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let beforeSyncHook: (() => Promise<void>) | null = null;

/** 每次对账之前先跑（页面用它把还没存好的 qd.state / qd.config 落盘，保证先存象限再写星标）。 */
export function setBeforeSyncHook(hook: (() => Promise<void>) | null) {
  beforeSyncHook = hook;
}

let running = false;
let runPromise: Promise<void> | null = null;
let dirty = false;
let retryAt = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;

function classify(err: unknown, attempt: number): { reason: SyncReason; retry: boolean; delay: number; message: string } {
  if (err instanceof BudgetError) {
    return { reason: "budget", retry: true, delay: err.waitMs, message: err.message };
  }
  if (err instanceof SyncFailure) {
    return { reason: err.reason, retry: err.retry, delay: err.waitMs ?? 5_000, message: err.message };
  }
  const code =
    err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code ?? "") : "";
  const message = err instanceof Error ? err.message : String(err);
  const jitter = Math.floor(Math.random() * 4_000);
  if (code === "too_fast") {
    // 首次等约 61–65 秒让宿主 60 秒窗口滑过去；连续限流再把间隔拉长，最长 5 分钟。
    const base = attempt === 0 ? 61_000 : Math.min(300_000, 120_000 * 2 ** Math.min(4, attempt - 1));
    return { reason: "rate_limit", retry: true, delay: base + jitter, message };
  }
  if (code === "forbidden") return { reason: "forbidden", retry: false, delay: 0, message };
  if (code === "invalid") return { reason: "invalid", retry: false, delay: 0, message };
  if (code === "unsupported") return { reason: "unsupported", retry: false, delay: 0, message };
  const delay = Math.min(60_000, 5_000 * 2 ** Math.min(4, attempt));
  return { reason: code === "failed" ? "temporary" : "failed", retry: true, delay, message };
}

function scheduleRetry(delay: number) {
  const target = Date.now() + Math.max(100, delay);
  retryAt = target;
  if (retryTimer !== undefined) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    if (dirty) void requestSync();
  }, Math.max(100, delay));
}

async function refreshMeasured() {
  try {
    const snap = await readSnapshot();
    return measure(snap);
  } catch {
    return null;
  }
}

let measuring = false;

/** 退避等待期间有新动作时，把“已同步 x/y、还差 n 项”刷新成当前真实值（只读，不占写入额度）。 */
async function refreshPendingStatus() {
  if (measuring || status.phase !== "pending") return;
  measuring = true;
  try {
    const measured = await refreshMeasured();
    if (measured && status.phase === "pending") {
      emit({ badges: measured.badges, marks: measured.marks, pending: measured.pending });
    }
  } finally {
    measuring = false;
  }
}

function startRun(): Promise<void> {
  running = true;
  runPromise = (async () => {
    emit({ phase: "syncing", retryAt: null, reason: null });
    try {
      while (dirty && Date.now() >= retryAt) {
        dirty = false;
        try {
          if (beforeSyncHook) await beforeSyncHook();
          const out = await reconcileSignals();
          failures = 0;
          retryAt = 0;
          emit({ phase: "synced", badges: out.badges, marks: out.marks, pending: 0, retryAt: null, reason: null });
        } catch (err) {
          const info = classify(err, failures);
          failures++;
          const measured = await refreshMeasured();
          if (info.retry) {
            dirty = true;
            scheduleRetry(info.delay);
            emit({
              phase: "pending",
              ...(measured ?? {}),
              retryAt,
              reason: info.reason,
            });
          } else {
            dirty = false;
            retryAt = 0;
            emit({
              phase: "error",
              ...(measured ?? {}),
              retryAt: null,
              reason: info.reason,
            });
          }
          break;
        }
      }
    } finally {
      running = false;
      runPromise = null;
    }
  })();
  return runPromise;
}

/** 立刻请求一次对账；若正在退避或正在跑，会先记下“还要再同步”并很快返回，由队列/定时器接手。 */
export function requestSync(): Promise<void> {
  dirty = true;
  if (running) return runPromise ?? Promise.resolve();
  if (Date.now() < retryAt) {
    void refreshPendingStatus();
    return Promise.resolve();
  }
  return startRun();
}

/** 合并短时间内的多次触发（数据事件、changed 事件）。 */
export function requestSyncSoon(delay = 350) {
  if (debounceTimer !== undefined) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = undefined;
    void requestSync();
  }, delay);
}

export function stopTimers() {
  if (debounceTimer !== undefined) clearTimeout(debounceTimer);
  if (retryTimer !== undefined) clearTimeout(retryTimer);
  debounceTimer = undefined;
  retryTimer = undefined;
}

/** 后台常驻：启动时、回前台、联网、日期变化以及低频兜底（默认每 60 秒）都对一次账。 */
export function startBackgroundSync(intervalMs = 60_000): () => void {
  let lastDay = todayStr();
  const tick = () => {
    const day = todayStr();
    if (day !== lastDay) lastDay = day;
    void requestSync();
  };
  const timer = setInterval(tick, intervalMs);
  const onVisible = () => {
    if (document.hidden) return;
    lastDay = todayStr();
    void requestSync();
  };
  const onOnline = () => {
    lastDay = todayStr();
    void requestSync();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onOnline);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", onOnline);
    stopTimers();
  };
}

/* ───────────────────────── 给页面、详情面板和 agent 共用 ───────────────────────── */

/** 读最新的 qd.state、改一个事项的象限并存回；返回是否真的变了。 */
export async function writeQuadrant(taskId: string, quadrant: QuadrantIdLike): Promise<boolean> {
  const raw = await nt.storage.get(STORE_STATE);
  const state = normalizeState(raw);
  if (state[taskId] === quadrant) return false;
  ensureBudget();
  await trackedStorageSet(STORE_STATE, withQuadrant(state, taskId, quadrant));
  return true;
}

/** 选格：先存插件自己的格子，再把这个事项上残留的指令标签一并取下，避免旧象限标签留在本体里。 */
export async function assignQuadrant(task: DataTask, quadrant: QuadrantIdLike, data: Data): Promise<boolean> {
  const changed = await writeQuadrant(String(task.id), quadrant);
  if (taskWritable(data, task)) {
    const op = markerCleanupOp(task);
    if (op) {
      ensureBudget();
      await trackedApply([op]);
    }
  }
  return changed;
}

type QuadrantIdLike = "q1" | "q2" | "q3" | "q4";
