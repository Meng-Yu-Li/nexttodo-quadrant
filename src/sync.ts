import type { Badge, Mark, PluginOp } from "@nexttodo/plugin";
import { buildCard, CARD_NAME, cardPreview, cardUpdate } from "./card";
import {
  addDays,
  analyze,
  isQuadrantId,
  normalizeConfig,
  normalizeState,
  todayStr,
  withQuadrant,
  withoutQuadrant,
  type QuadrantId,
} from "./model";

/* ───────────────────────── 存储键与常量 ───────────────────────── */

export const STORE_CONFIG = "qd.config";
export const STORE_STATE = "qd.state";
/** 已经弹过选格框的事项（避免重复打扰）。 */
export const STORE_PROMPTED = "qd.prompted";
/** 点「跳过」的时刻：在这之前创建、仍待归类的事项不再弹选格框。 */
export const STORE_SKIP = "qd.skip";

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
let pendingWrites = 0;

function pruneWrites(now: number) {
  while (writeTimes.length && now - writeTimes[0]! >= WRITE_WINDOW_MS) writeTimes.shift();
}

/** 包一层：记录本实例实际发生过的写入，用来在撞到宿主硬上限前先自己缓一缓。 */
export async function trackedWrite<T>(run: () => Promise<T>): Promise<T> {
  // 卡片、星标和日历可并行提交。调用宿主前就占用名额，失败时释放。
  pendingWrites++;
  try {
    const out = await run();
    const now = Date.now();
    writeTimes.push(now);
    pruneWrites(now);
    return out;
  } finally {
    pendingWrites--;
  }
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
  if (writeTimes.length + pendingWrites < SOFT_WRITE_LIMIT) return;
  const oldest = writeTimes[0] ?? now;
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

function chunks<T>(entries: [string, T][], size: number): [string, T][][] {
  const out: [string, T][][] = [];
  for (let i = 0; i < entries.length; i += size) out.push(entries.slice(i, i + size));
  return out;
}

/* ───────────────────────── 与 NextTodo 实际状态对账 ───────────────────────── */

interface Snapshot {
  desiredBadges: Record<string, Badge>;
  desiredMarks: Record<string, Mark>;
  actualBadges: { task: string; badge: Badge }[];
  actualMarks: { day: string; mark: Mark }[];
  knownTaskIds: Set<string>;
  syncOn: boolean;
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

export async function readConfig() {
  return normalizeConfig(await nt.storage.get(STORE_CONFIG));
}

async function readBoard() {
  const [data, rawState, config] = await Promise.all([
    nt.data(),
    nt.storage.get(STORE_STATE),
    readConfig(),
  ]);
  const language = lang();
  const analysis = analyze(data, language, normalizeState(rawState), todayStr(), config.names);
  return { data, config, language, analysis };
}

type Board = Awaited<ReturnType<typeof readBoard>>;

// 手机临时启动后台时，启动对账和 card.action 可能重叠。按请求顺序读卡、比较、写卡。
let cardQueue = Promise.resolve();
// 手动刷新排队期间若已成功交付过同一内容，就不再多写一次。
let publications = 0;
let retryRedraw = false;

function publishCard(source: Promise<Board>, redrawAt?: number): Promise<void> {
  // 后一份数据读取失败时，也要等前一次写入结束再放行队列。
  const next = Promise.allSettled([cardQueue, source]).then(async ([, result]) => {
    const saved = (await nt.cards.list()).find((entry) => entry.name === CARD_NAME)?.card;
    // 等待队列或读取卡片时，另一页面可能已关闭小组件。写入前按最新开关决定。
    const config = await readConfig();
    if (!config.widgetEnabled) {
      retryRedraw = false;
      if (saved) {
        ensureBudget();
        await trackedWrite(() => nt.cards.set(CARD_NAME, null));
      }
      return;
    }
    if (result.status === "rejected") throw result.reason;
    if (!result.value.config.widgetEnabled) return;
    const { data, language, analysis } = result.value;
    const redraw = retryRedraw || redrawAt === publications;
    const card = cardUpdate(buildCard(data, analysis.active, config, language), redraw, saved);
    if (!card) return;
    ensureBudget();
    await trackedWrite(() => nt.cards.set(CARD_NAME, card));
    publications++;
    retryRedraw = false;
  });
  cardQueue = next.catch(() => { /* 单次失败不阻断下次刷新 */ });
  return next;
}

/** 宿主等待这次刷新完成，无需等星标、日历对账。 */
export async function refreshCard(manual = false): Promise<void> {
  const redrawAt = manual && /Android/i.test(navigator.userAgent) ? publications : undefined;
  if (!(await readConfig()).widgetEnabled) return;
  try {
    await publishCard(readBoard(), redrawAt);
  } catch (err) {
    // 失败后在下次对账重试，不依赖手机临时后台里的定时器。
    if (redrawAt === publications) retryRedraw = true;
    throw err;
  }
}

/** 旧图上的动作也必须匹配最新的可操作预览和偏好。 */
export async function completeFromCard(action: string): Promise<void> {
  const { data, analysis, config } = await readBoard();
  if (!config.widgetEnabled) return;
  const task = cardPreview(data, analysis.active, config).completions.get(action);
  if (!task) return refreshCard();
  const latest = await readConfig();
  if (!latest.widgetEnabled || !latest.widgetTitles || !latest.widgetComplete) return;
  const occurrence = task.due?.repeat
    ? { due: task.due.date, completions: task.completions?.count ?? 0 }
    : undefined;
  await trackedApply([{
    op: "task.update", id: task.id, done: true, done_at: Date.now(), today: todayStr(),
    ...(occurrence ? { occurrence } : {}),
  }]);
  // 回读下一期和补位事项，等卡片写完就给宿主回执。标记同步复用这次读取，慢请求不阻塞按钮。
  const next = readBoard();
  await publishCard(next);
  void requestSync(await next);
}

async function readSnapshot({ data, config, analysis }: Board): Promise<Snapshot> {
  const [actualBadges, actualMarks] = await Promise.all([nt.badges.list(), listAllMarks(analysis.today)]);
  return {
    desiredBadges: config.sync ? analysis.badges : {},
    desiredMarks: config.sync ? analysis.marks : {},
    actualBadges: actualBadges.map((item) => ({ task: String(item.task), badge: item.badge })),
    actualMarks: actualMarks.map((item) => ({ day: item.day, mark: item.mark })),
    knownTaskIds: new Set((data.tasks ?? []).map((task) => String(task.id))),
    syncOn: config.sync,
  };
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

async function reconcileSignals(): Promise<{ badges: number; marks: number }> {
  // 同一份数据生成卡片和标记。两者独立运行，某一项暂不可用时另一项仍能更新。
  const board = readBoard();
  const [markers, card] = await Promise.allSettled([board.then(syncMarkers), publishCard(board)]);
  if (markers.status === "rejected") throw markers.reason;
  if (card.status === "rejected") {
    // 写入预算与宿主限流共用原有退避机制。单独的卡片错误留给下一次后台对账重试。
    if (card.reason instanceof BudgetError || card.reason?.code === "too_fast") throw card.reason;
    console.warn("Quadrant widget update failed", card.reason);
  }
  return markers.value;
}

async function syncMarkers(board: Board) {
  const snap = await readSnapshot(board);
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
    const snap = await readSnapshot(await readBoard());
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

function startRun(published?: Board): Promise<void> {
  running = true;
  runPromise = (async () => {
    emit({ phase: "syncing", retryAt: null, reason: null });
    try {
      while (dirty && Date.now() >= retryAt) {
        dirty = false;
        try {
          if (beforeSyncHook) await beforeSyncHook();
          const out = published ? await syncMarkers(published) : await reconcileSignals();
          published = undefined;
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
export function requestSync(published?: Board): Promise<void> {
  dirty = true;
  if (running) return runPromise ?? Promise.resolve();
  if (Date.now() < retryAt) {
    void refreshPendingStatus();
    return Promise.resolve();
  }
  return startRun(published);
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

/** 后台每分钟对账一次，回前台或重新联网时立即检查。 */
export function startBackgroundSync(): () => void {
  const timer = setInterval(() => void requestSync(), 60_000);
  const onVisibilityChange = () => {
    // 事项刚改完就返回桌面时，赶在手机冻结 WebView 前处理剩下的防抖任务。
    const debounced = debounceTimer !== undefined;
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    debounceTimer = undefined;
    if (document.hidden && !debounced) return;
    void requestSync();
  };
  const onOnline = () => {
    void requestSync();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("online", onOnline);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("online", onOnline);
    stopTimers();
  };
}

/* ───────────────────────── 给页面、详情面板和 agent 共用 ───────────────────────── */

/** 写象限的目标：q1–q4 归格；"none"/null/undefined 清回待归类（删掉 qd.state 里的 key）。 */
export type QuadrantTarget = QuadrantId | "none" | null | undefined;

/** 读最新的 qd.state、改一个事项的象限并存回；返回是否真的变了。 */
export async function writeQuadrant(taskId: string, quadrant: QuadrantTarget): Promise<boolean> {
  const raw = await nt.storage.get(STORE_STATE);
  const state = normalizeState(raw);
  if (quadrant === "none" || quadrant == null) {
    if (!(taskId in state)) return false;
    ensureBudget();
    await trackedStorageSet(STORE_STATE, withoutQuadrant(state, taskId));
    return true;
  }
  if (!isQuadrantId(quadrant)) throw new Error(`invalid quadrant: ${String(quadrant)}`);
  if (state[taskId] === quadrant) return false;
  ensureBudget();
  await trackedStorageSet(STORE_STATE, withQuadrant(state, taskId, quadrant));
  return true;
}
