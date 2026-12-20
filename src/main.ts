import "./style.css";
import type { Badge, Mark, PluginOp, TaskId } from "@nexttodo/plugin";
import {
  ALL_FILTER,
  DEFAULT_QUADRANT,
  QUADRANTS,
  QUADRANT_BY_ID,
  ROOT_FILTER,
  analyze,
  filterItems,
  hasLegacyTags,
  itemsByQuadrant,
  legacyTags,
  migrateState,
  normalizeState,
  pruneState,
  todayStr,
  withQuadrant,
  type Analysis,
  type DataTask,
  type Lang,
  type QuadrantId,
  type QuadrantMeta,
  type QuadState,
  type TaskInfo,
} from "./model";

const app = document.querySelector<HTMLElement>("#app")!;
const zh = () => lang === "zh";
const t = (zhText: string, enText: string) => (zh() ? zhText : enText);
const esc = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

let lang: Lang = nt.context.language === "en" ? "en" : "zh";
let analysis: Analysis | null = null;
/** 事项在哪一格：只在插件自己的数据里，不写 NextTodo 的标签。 */
let state: QuadState = {};
let stateReady = false;
let legacyAnswered = false;
let showLegacyNotice = false;
let folderFilter = ALL_FILTER;
let syncOn = true;
let booting = true;
let loadError: string | null = null;
let adding: QuadrantId | null = null;
let creating = false;
let busy = false;
let lastSyncHash = "";
let reloadTimer: number | undefined;
let actionStatus = "";
let lastActionAt = 0;

const STORE_CONFIG = "qd.config";
const STORE_STATE = "qd.state";
const STORE_BADGES = "qd.badges";
const STORE_MARKS = "qd.marks";
const STORE_LEGACY = "qd.legacy";

/* ───────────────────────── 读数据、算四象限 ───────────────────────── */

async function dueLabelFor(task: DataTask, dueDate: string | null): Promise<string> {
  if (!dueDate || !task.due) return "";
  try {
    return await nt.format.due(task.due, false);
  } catch {
    return dueDate;
  }
}

async function loadData(initial = false) {
  if (initial) {
    booting = true;
    loadError = null;
    render();
  }
  try {
    const next = await nt.data();
    const tasks = next.tasks ?? [];
    if (!stateReady) {
      // 第一次跑 1.1.0：把旧版写在标签里的象限搬进来，之后再不会碰标签。
      state = pruneState(migrateState(tasks), tasks);
      stateReady = true;
      await saveState();
    } else {
      const pruned = pruneState(state, tasks);
      if (pruned !== state) {
        state = pruned;
        await saveState();
      }
    }
    const base = analyze(next, lang, state);
    const dueTexts = await Promise.all(base.active.map((item) => dueLabelFor(item.task, item.dueDate)));
    const active = base.active.map((item, index) => ({ ...item, dueText: dueTexts[index] ?? "" }));
    analysis = { ...base, active };
    showLegacyNotice = !legacyAnswered && active.some((item) => hasLegacyTags(item.task));
    if (folderFilter !== ALL_FILTER && !analysis.folderOptions.some((option) => option.id === folderFilter)) {
      folderFilter = ALL_FILTER;
    }
    booting = false;
    loadError = null;
    render();
    void syncSignals();
  } catch (err) {
    booting = false;
    loadError = err instanceof Error ? err.message : String(err);
    render();
  }
}

/* ───────────────────────── 插件自己的两样数据 ───────────────────────── */

async function loadConfig() {
  try {
    const cfg = await nt.storage.get(STORE_CONFIG);
    if (cfg && typeof cfg === "object" && !Array.isArray(cfg) && typeof cfg.sync === "boolean") syncOn = cfg.sync;
  } catch {
    syncOn = true;
  }
  try {
    const legacy = await nt.storage.get(STORE_LEGACY);
    legacyAnswered = legacy === true;
  } catch {
    legacyAnswered = false;
  }
}

async function saveConfig() {
  try {
    await nt.storage.set(STORE_CONFIG, { sync: syncOn });
  } catch {
    /* storage is best-effort */
  }
}

async function loadState() {
  try {
    const raw = await nt.storage.get(STORE_STATE);
    if (raw === undefined) return;
    state = normalizeState(raw);
    stateReady = true;
  } catch {
    /* 读不到就当第一次，迁移时再建 */
  }
}

async function saveState() {
  try {
    await nt.storage.set(STORE_STATE, state);
  } catch (err) {
    console.warn("[Quadrant] state not saved:", err);
  }
}

/* ───────────────────────── 标记写回（照搬天机星盘的增量同步） ───────────────────────── */

function stableBadge(badge: Badge): Badge {
  const out: Badge = { text: badge.text, color: badge.color, rank: badge.rank };
  if (badge.place) out.place = badge.place;
  return out;
}

function stableMark(mark: Mark): Mark {
  return { text: mark.text, color: mark.color };
}

async function syncSignals(force = false): Promise<void> {
  if (!analysis || !syncOn) return;
  const badgeMap: Record<string, Badge> = {};
  for (const [id, badge] of Object.entries(analysis.badges)) badgeMap[id] = stableBadge(badge);
  const markMap: Record<string, Mark> = {};
  for (const [day, mark] of Object.entries(analysis.marks)) markMap[day] = stableMark(mark);
  const desiredHash = JSON.stringify({ badges: badgeMap, marks: markMap });
  if (!force && desiredHash === lastSyncHash) return;

  try {
    const rawPrevBadges = await nt.storage.get(STORE_BADGES);
    const rawPrevMarks = await nt.storage.get(STORE_MARKS);
    const prevBadges =
      rawPrevBadges && typeof rawPrevBadges === "object" && !Array.isArray(rawPrevBadges)
        ? (rawPrevBadges as Record<string, string>)
        : {};
    const prevMarks =
      rawPrevMarks && typeof rawPrevMarks === "object" && !Array.isArray(rawPrevMarks)
        ? (rawPrevMarks as Record<string, string>)
        : {};

    const badgeStore: Record<string, string> = {};
    for (const [id, badge] of Object.entries(badgeMap)) badgeStore[id] = JSON.stringify(badge);
    const markStore: Record<string, string> = {};
    for (const [day, mark] of Object.entries(markMap)) markStore[day] = JSON.stringify(mark);

    const badgeOps: Record<string, Badge | null> = {};
    for (const [id, badge] of Object.entries(badgeMap)) {
      if (prevBadges[id] !== badgeStore[id]) badgeOps[id] = badge;
    }
    for (const id of Object.keys(prevBadges)) {
      if (!(id in badgeMap)) badgeOps[id] = null;
    }
    const markOps: Record<string, Mark | null> = {};
    for (const [day, mark] of Object.entries(markMap)) {
      if (prevMarks[day] !== markStore[day]) markOps[day] = mark;
    }
    for (const day of Object.keys(prevMarks)) {
      if (!(day in markMap)) markOps[day] = null;
    }

    if (Object.keys(badgeOps).length) await nt.badges.set(badgeOps);
    if (Object.keys(markOps).length) await nt.marks.set(markOps);
    if (Object.keys(badgeOps).length) await nt.storage.set(STORE_BADGES, badgeStore);
    if (Object.keys(markOps).length) await nt.storage.set(STORE_MARKS, markStore);
    lastSyncHash = desiredHash;
  } catch (err) {
    console.warn("[Quadrant] sync skipped:", err);
  }
}

async function clearSignals(): Promise<void> {
  try {
    const rawBadges = await nt.storage.get(STORE_BADGES);
    const rawMarks = await nt.storage.get(STORE_MARKS);
    const prevBadges =
      rawBadges && typeof rawBadges === "object" && !Array.isArray(rawBadges)
        ? (rawBadges as Record<string, string>)
        : {};
    const prevMarks =
      rawMarks && typeof rawMarks === "object" && !Array.isArray(rawMarks)
        ? (rawMarks as Record<string, string>)
        : {};
    const badgeOps: Record<string, null> = {};
    for (const id of Object.keys(prevBadges)) badgeOps[id] = null;
    const markOps: Record<string, null> = {};
    for (const day of Object.keys(prevMarks)) markOps[day] = null;
    if (Object.keys(badgeOps).length) await nt.badges.set(badgeOps);
    if (Object.keys(markOps).length) await nt.marks.set(markOps);
    await nt.storage.set(STORE_BADGES, {});
    await nt.storage.set(STORE_MARKS, {});
    lastSyncHash = "";
  } catch (err) {
    console.warn("[Quadrant] clear skipped:", err);
  }
}

async function toggleSync(next: boolean) {
  syncOn = next;
  await saveConfig();
  if (syncOn) {
    lastSyncHash = "";
    await syncSignals(true);
    setActionStatus(t("标记同步已开启，象限星标已写回", "Marker sync on; quadrant badges written"), 2400);
  } else {
    await clearSignals();
    setActionStatus(
      t("标记同步已关闭，象限仍记在插件里", "Marker sync off; quadrants stay in the plugin"),
      3200,
    );
  }
  render();
  await toast(syncOn ? t("标记同步已开启", "Marker sync on") : t("标记同步已关闭，已清除标记", "Marker sync off — markers cleared"));
}

/* ───────────────────────── 状态文案 ───────────────────────── */

function statusText(): string {
  if (actionStatus) return actionStatus;
  if (!syncOn) return t("标记同步已关闭，象限只存在插件里", "Marker sync is off; quadrants stay in the plugin");
  if (!analysis) return "";
  const badgeCount = analysis.active.length;
  const markCount = Object.keys(analysis.marks).length;
  return t(
    `已写回 ${badgeCount} 个事项星标 · ${markCount} 天日历标记`,
    `${badgeCount} task badges · ${markCount} calendar marks written`,
  );
}

function setActionStatus(text: string, stickyMs = 3200) {
  actionStatus = text;
  const node = document.querySelector<HTMLElement>("#sync-status");
  if (node) node.textContent = text;
  const at = Date.now();
  lastActionAt = at;
  window.setTimeout(() => {
    if (lastActionAt === at) {
      actionStatus = "";
      const current = document.querySelector<HTMLElement>("#sync-status");
      if (current) current.textContent = statusText();
    }
  }, stickyMs);
}

async function toast(message: string) {
  try {
    await nt.ui.toast(message);
  } catch {
    /* toast is optional */
  }
}

/* ───────────────────────── 组装界面 ───────────────────────── */

function renderBar(): string {
  const options: string[] = [`<option value="${ALL_FILTER}">${esc(t("全部文件夹", "All folders"))}</option>`];
  if (analysis) {
    for (const option of analysis.folderOptions) {
      const label = option.id === ROOT_FILTER ? t("未归档", "No folder") : option.label || t("未归档", "No folder");
      const shared = option.shared ? ` · ${t("共享", "Shared")}` : "";
      options.push(`<option value="${esc(option.id)}">${esc(label + shared)}</option>`);
    }
  }
  return `<nt-card class="bar">
    <div class="bar-row">
      <nt-select id="folder-filter" value="${esc(folderFilter)}" aria-label="${esc(t("只看某个文件夹", "Only one folder"))}">${options.join("")}</nt-select>
      <span class="bar-label">${esc(t("标记", "Marks"))}</span>
      <nt-switch id="sync-toggle"${syncOn ? " checked" : ""} aria-label="${esc(t("标记同步", "Marker sync"))}"></nt-switch>
    </div>
    <span slot="note" class="bar-note" id="sync-status">${esc(statusText())}</span>
  </nt-card>`;
}

function renderLegacyNotice(): string {
  if (!showLegacyNotice) return "";
  return `<nt-card class="legacy">
    <div class="legacy-body">
      <span class="legacy-text">${esc(
        t(
          "旧版把象限写成了事项上的「重要」「紧急」标签，象限已经收进插件里了，要删掉这两个标签吗？",
          "Older versions wrote quadrants as “Important” / “Urgent” tags. They're in the plugin now — remove those tags?",
        ),
      )}</span>
      <div class="legacy-actions">
        <button class="legacy-btn" type="button" data-legacy="keep">${esc(t("留着", "Keep"))}</button>
        <button class="legacy-btn primary" type="button" data-legacy="clean">${esc(t("删掉标签", "Remove tags"))}</button>
      </div>
    </div>
  </nt-card>`;
}

function renderTask(item: TaskInfo): string {
  const task = item.task;
  const id = esc(task.id);
  const meta: string[] = [];
  if (item.dueText) meta.push(`<span class="meta-due${item.overdue ? " overdue" : ""}">${esc(item.dueText)}</span>`);
  else if (item.folderName) meta.push(`<span class="meta-folder">${esc(item.folderName)}</span>`);
  if (item.shared) meta.push(`<span class="meta-shared">${esc(t("共享", "Shared"))}</span>`);
  if (item.paused) meta.push(`<span class="meta-state">${esc(t("暂停", "Paused"))}</span>`);
  else if (item.waiting) meta.push(`<span class="meta-state">${esc(t("等待", "Waiting"))}</span>`);
  return `<div class="task" data-task-id="${id}" data-q="${item.quadrant}">
    <button class="task-check" type="button" data-done="${id}" aria-label="${esc(t("完成", "Complete"))}"><span class="task-check-box" aria-hidden="true"></span></button>
    <button class="task-main" type="button" data-open="${id}">
      <span class="task-title">${esc(task.title)}</span>
      ${meta.length ? `<span class="task-meta">${meta.join("")}</span>` : ""}
    </button>
  </div>`;
}

function renderAddRow(meta: QuadrantMeta): string {
  const name = zh() ? meta.zh : meta.en;
  return `<div class="add-row">
    <input class="add-input" id="add-input" type="text" enterkeyhint="done" autocomplete="off" placeholder="${esc(
      t(`新增到「${name}」，回车保存`, `Add to “${name}”, Enter to save`),
    )}" aria-label="${esc(t(`新增事项到${name}`, `Add a task to ${name}`))}" />
  </div>`;
}

function renderQuadrant(meta: QuadrantMeta, items: TaskInfo[]): string {
  const list = itemsByQuadrant(items, meta.id);
  const rows = list.map(renderTask).join("");
  const name = zh() ? meta.zh : meta.en;
  const hint = zh() ? meta.zhHint : meta.enHint;
  return `<section class="quad" data-q="${meta.id}">
    <nt-card>
      <div class="qc">
        <div class="q-cap">
          <span class="q-dot" aria-hidden="true"></span>
          <span class="q-name">${esc(name)}</span>
          <span class="q-count">${list.length}</span>
          <button class="q-add" type="button" data-add="${meta.id}" aria-label="${esc(
            t(`新增事项到${name}`, `Add a task to ${name}`),
          )}">＋</button>
        </div>
        ${adding === meta.id ? renderAddRow(meta) : ""}
        <div class="q-list">
          ${rows || `<div class="q-empty">${esc(list.length ? "" : hint)}</div>`}
        </div>
      </div>
    </nt-card>
  </section>`;
}

function render() {
  if (booting && !analysis) {
    app.innerHTML = `<div class="page"><div class="loading">${esc(t("加载中…", "Loading…"))}</div></div>`;
    return;
  }
  if (loadError) {
    app.innerHTML = `<div class="page">
      <nt-empty icon="list">${esc(t("读取事项失败", "Couldn't read tasks"))}<br>${esc(loadError)}</nt-empty>
      <div class="center"><nt-button id="retry">${esc(t("重新加载", "Reload"))}</nt-button></div>
    </div>`;
    return;
  }
  if (!analysis) return;

  const visible = filterItems(analysis.active, folderFilter);
  app.innerHTML = `<div class="page">
    ${renderBar()}
    ${renderLegacyNotice()}
    <div class="board">${QUADRANTS.map((meta) => renderQuadrant(meta, visible)).join("")}</div>
    <div class="foot"><span>${esc(
      t("长按事项拖到别的格子，也可以点 ＋ 新增", "Long-press a task to drag it, or tap ＋ to add"),
    )}</span><span class="mono">QUADRANT v1.2.0</span></div>
  </div>`;

  bindControls();
  if (adding) {
    const input = app.querySelector<HTMLInputElement>("#add-input");
    input?.focus();
    input?.setSelectionRange?.(input.value.length, input.value.length);
  }
}

function bindControls() {
  const folderSelect = app.querySelector<HTMLElement & { value?: string }>("#folder-filter");
  folderSelect?.addEventListener("change", () => {
    const value = folderSelect.value ?? folderSelect.getAttribute("value") ?? ALL_FILTER;
    folderFilter = value || ALL_FILTER;
    adding = null;
    render();
  });

  const syncSwitch = app.querySelector<HTMLElement & { checked?: boolean }>("#sync-toggle");
  syncSwitch?.addEventListener("change", () => {
    const next = typeof syncSwitch.checked === "boolean" ? syncSwitch.checked : syncSwitch.hasAttribute("checked");
    void toggleSync(next);
  });

  const input = app.querySelector<HTMLInputElement>("#add-input");
  input?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void createTask(adding ?? DEFAULT_QUADRANT, input.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      adding = null;
      render();
    }
  });
  input?.addEventListener("blur", () => {
    if (adding) {
      window.setTimeout(() => {
        if (adding && !creating) {
          adding = null;
          render();
        }
      }, 120);
    }
  });
}

/* ───────────────────────── 用户动作 ───────────────────────── */

async function createTask(quadrant: QuadrantId, rawTitle: string) {
  const title = rawTitle.trim();
  if (!title || creating) return;
  creating = true;
  const folderId = folderFilter !== ALL_FILTER && folderFilter !== ROOT_FILTER ? folderFilter : null;
  const id = nt.id();
  const op: PluginOp = { op: "task.create", id, title };
  if (folderId) op.folder_id = folderId;
  try {
    await nt.apply([op]);
    state = withQuadrant(state, id, quadrant);
    await saveState();
    adding = null;
    await loadData(false);
    const name = zh() ? QUADRANT_BY_ID[quadrant].zh : QUADRANT_BY_ID[quadrant].en;
    await toast(t(`已加到「${name}」`, `Added to “${name}”`));
  } catch (err) {
    await toast(err instanceof Error ? err.message : String(err));
    creating = false;
    return;
  }
  creating = false;
}

async function moveTask(taskId: string, quadrant: QuadrantId) {
  if (busy) return;
  busy = true;
  state = withQuadrant(state, taskId, quadrant);
  await saveState();
  const name = zh() ? QUADRANT_BY_ID[quadrant].zh : QUADRANT_BY_ID[quadrant].en;
  try {
    await loadData(false);
    setActionStatus(t(`已移到「${name}」`, `Moved to “${name}”`), 2600);
  } finally {
    busy = false;
  }
  await syncSignals(true);
  await toast(t(`已移到「${name}」`, `Moved to “${name}”`));
}

async function completeTask(taskId: string) {
  if (busy) return;
  busy = true;
  try {
    await nt.apply([
      { op: "task.update", id: taskId, done: true, done_at: Date.now(), today: todayStr() } as PluginOp,
    ]);
    await loadData(false);
    await toast(t("已完成", "Done"));
  } catch (err) {
    await toast(err instanceof Error ? err.message : String(err));
  } finally {
    busy = false;
  }
}

async function answerLegacy(clean: boolean) {
  if (clean && analysis) {
    const ops: PluginOp[] = [];
    for (const item of analysis.active) {
      const tags = legacyTags(item.task);
      if (tags.length) ops.push({ op: "task.update", id: String(item.task.id), untag: tags } as PluginOp);
    }
    if (ops.length) {
      try {
        await nt.apply(ops);
        await loadData(false);
        await toast(t(`已删掉 ${ops.length} 个事项上的旧标签`, `Removed old tags on ${ops.length} tasks`));
      } catch (err) {
        await toast(err instanceof Error ? err.message : String(err));
      }
    }
  }
  legacyAnswered = true;
  showLegacyNotice = false;
  try {
    await nt.storage.set(STORE_LEGACY, true);
  } catch {
    /* best-effort */
  }
  render();
}

/* ───────────────────────── 长按拖动 ───────────────────────── */

interface DragState {
  id: string;
  from: QuadrantId;
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  row: HTMLElement;
  timer: number | null;
  active: boolean;
  ghost: HTMLElement | null;
  grabX: number;
  grabY: number;
  target: QuadrantId | null;
}

let drag: DragState | null = null;
let suppressClick = false;

function quadRects(): { q: QuadrantId; rect: DOMRect }[] {
  const out: { q: QuadrantId; rect: DOMRect }[] = [];
  for (const el of app.querySelectorAll<HTMLElement>(".quad")) {
    const q = el.dataset.q as QuadrantId | undefined;
    if (!q) continue;
    out.push({ q, rect: el.getBoundingClientRect() });
  }
  return out;
}

function hitQuadrant(x: number, y: number): QuadrantId | null {
  for (const { q, rect } of quadRects()) {
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return q;
  }
  return null;
}

function markTarget(q: QuadrantId | null) {
  for (const el of app.querySelectorAll<HTMLElement>(".quad")) {
    el.classList.toggle("drop-target", Boolean(q) && el.dataset.q === q);
  }
}

function preventTouch(event: TouchEvent) {
  if (drag?.active && event.cancelable) event.preventDefault();
}

function startDrag() {
  if (!drag) return;
  const { row } = drag;
  const rect = row.getBoundingClientRect();
  const ghost = row.cloneNode(true) as HTMLElement;
  ghost.classList.add("drag-ghost");
  ghost.removeAttribute("data-task-id");
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  document.body.appendChild(ghost);
  drag.ghost = ghost;
  drag.grabX = drag.lastX - rect.left;
  drag.grabY = drag.lastY - rect.top;
  drag.active = true;
  row.classList.add("is-dragging");
  document.documentElement.classList.add("qd-dragging");
  document.addEventListener("touchmove", preventTouch, { passive: false });
  moveGhost();
}

function moveGhost() {
  if (!drag?.ghost) return;
  const x = drag.lastX - drag.grabX;
  const y = drag.lastY - drag.grabY;
  drag.ghost.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.02)`;
  const q = hitQuadrant(drag.lastX, drag.lastY);
  drag.target = q;
  markTarget(q);
}

function endDrag(commit: boolean) {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.timer !== null) window.clearTimeout(d.timer);
  document.removeEventListener("touchmove", preventTouch);
  document.documentElement.classList.remove("qd-dragging");
  markTarget(null);
  const ghost = d.ghost;
  d.row.classList.remove("is-dragging");
  if (ghost) {
    ghost.classList.add("drop-out");
    window.setTimeout(() => ghost.remove(), 180);
  }
  if (!d.active) return;
  suppressClick = true;
  window.setTimeout(() => {
    suppressClick = false;
  }, 400);
  if (commit && d.target && d.target !== d.from) void moveTask(d.id, d.target);
}

function bindDrag() {
  app.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (suppressClick) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-done]")) return;
    const row = target.closest<HTMLElement>(".task");
    if (!row?.dataset.taskId) return;
    const from = (row.dataset.q as QuadrantId | undefined) ?? DEFAULT_QUADRANT;
    drag = {
      id: row.dataset.taskId,
      from,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      row,
      timer: null,
      active: false,
      ghost: null,
      grabX: 0,
      grabY: 0,
      target: null,
    };
    if (event.pointerType === "mouse") return;
    drag.timer = window.setTimeout(() => {
      if (drag && !drag.active) startDrag();
    }, 260);
  });

  window.addEventListener(
    "pointermove",
    (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      if (!drag.active) {
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        const far = Math.hypot(dx, dy) > 9;
        if (!far) return;
        if (event.pointerType === "mouse") {
          startDrag();
        } else if (drag.timer !== null) {
          window.clearTimeout(drag.timer);
          drag.timer = null;
          drag = null; // 手指在滑列表，不算拖
        }
        return;
      }
      event.preventDefault();
      moveGhost();
    },
    { passive: false },
  );

  window.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag(true);
  });
  window.addEventListener("pointercancel", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag(false);
  });
}

function bindAppEvents() {
  app.addEventListener("click", (event) => {
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      return;
    }
    const target = event.target as HTMLElement;
    const addEl = target.closest<HTMLElement>("[data-add]");
    if (addEl?.dataset.add) {
      const q = addEl.dataset.add as QuadrantId;
      adding = adding === q ? null : q;
      render();
      return;
    }
    const doneEl = target.closest<HTMLElement>("[data-done]");
    if (doneEl?.dataset.done) {
      void completeTask(doneEl.dataset.done);
      return;
    }
    const legacyEl = target.closest<HTMLElement>("[data-legacy]");
    if (legacyEl?.dataset.legacy) {
      void answerLegacy(legacyEl.dataset.legacy === "clean");
      return;
    }
    const openEl = target.closest<HTMLElement>("[data-open]");
    if (openEl?.dataset.open) {
      void nt.ui.open(openEl.dataset.open as TaskId);
      return;
    }
    if (target.closest("#retry")) {
      void loadData(true);
    }
  });
}

/* ───────────────────────── 启动与事件 ───────────────────────── */

function scheduleReload() {
  if (reloadTimer !== undefined) window.clearTimeout(reloadTimer);
  reloadTimer = window.setTimeout(() => {
    reloadTimer = undefined;
    void loadData(false);
  }, 220);
}

async function updateContext() {
  const nextLang: Lang = nt.context.language === "en" ? "en" : "zh";
  if (nextLang === lang) return;
  lang = nextLang;
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  await loadData(false);
}

async function boot() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  bindAppEvents();
  bindDrag();
  render();
  await loadConfig();
  await loadState();
  await loadData(true);
  nt.on("data", scheduleReload);
  nt.on("context", () => {
    void updateContext();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) scheduleReload();
  });
}

void boot();
