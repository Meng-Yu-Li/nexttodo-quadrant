import "./panel.css";
import type { Data } from "@nexttodo/plugin";
import { listHtml } from "./picker";
import {
  QUADRANT_BY_ID,
  normalizeState,
  quadrantOf,
  taskMarkerHit,
  taskWritable,
  type DataTask,
  type Lang,
  type QuadState,
  type QuadrantId,
} from "./model";
import {
  STORE_STATE,
  assignQuadrant,
  markerCleanupOp,
  requestSync,
  trackedApply,
  trackedStorageSet,
} from "./sync";

const app = document.querySelector<HTMLElement>("#app")!;
const taskId = nt.context.task ? String(nt.context.task) : "";
let lang: Lang = nt.context.language === "en" ? "en" : "zh";
let state: QuadState = {};
let currentData: Data | null = null;
let currentTask: DataTask | null = null;
let hasTask = false;
let busy = false;
let loadError: string | null = null;

const t = (zhText: string, enText: string) => (lang === "zh" ? zhText : enText);
const esc = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

async function toast(message: string) {
  try {
    await nt.ui.toast(message);
  } catch {
    /* toast is optional */
  }
}

async function load() {
  if (!taskId) {
    hasTask = false;
    render();
    return;
  }
  try {
    const [data, raw] = await Promise.all([nt.data(), nt.storage.get(STORE_STATE)]);
    currentData = data;
    state = normalizeState(raw);
    const task = (data.tasks ?? []).find((item) => String(item.id) === taskId);
    currentTask = task ?? null;
    hasTask = Boolean(task);
    if (task && taskWritable(data, task)) {
      if (!(taskId in state)) {
        const hit = taskMarkerHit(task);
        if (hit) {
          state = { ...state, [taskId]: hit.quadrant };
          try {
            await trackedStorageSet(STORE_STATE, state);
          } catch {
            /* 先按本地显示，对账再补 */
          }
        }
      }
      const op = markerCleanupOp(task);
      if (op) {
        try {
          await trackedApply([op]);
        } catch {
          /* 留给后台重试 */
        }
      }
    }
    loadError = null;
    render();
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
    render();
  }
}

function closeButton(): string {
  return `<div class="panel-empty"><nt-button id="close">${esc(t("关闭", "Close"))}</nt-button></div>`;
}

function render() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  if (loadError) {
    app.innerHTML = `<div class="menu"><div class="panel-empty">${esc(loadError)}${closeButton()}</div></div>`;
    return;
  }
  if (!hasTask) {
    app.innerHTML = `<div class="menu"><div class="panel-empty">${esc(t("找不到这个事项，可能已被删除。", "This task can’t be found; it may have been deleted."))}${closeButton()}</div></div>`;
    return;
  }
  const current = quadrantOf(state, taskId);
  app.innerHTML = `<div class="menu">${listHtml(current, lang)}</div>`;
}

async function choose(quadrant: QuadrantId) {
  if (busy || !taskId) return;
  busy = true;
  try {
    const was = quadrantOf(state, taskId);
    if (was !== quadrant && currentTask && currentData) {
      await assignQuadrant(currentTask, quadrant, currentData);
      state = { ...state, [taskId]: quadrant };
      await requestSync();
    }
    const meta = QUADRANT_BY_ID[quadrant];
    const name = lang === "zh" ? meta.zh : meta.en;
    await toast(lang === "zh" ? `已移到「${name}」` : `Moved to “${name}”`);
    await nt.ui.close({ quadrant });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await toast(
      message === "write budget"
        ? t("写入太频繁，请稍后再试", "Too many writes; try again in a moment")
        : message,
    );
  } finally {
    busy = false;
  }
}

app.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("#close")) {
    void nt.ui.close();
    return;
  }
  const button = target.closest<HTMLElement>("[data-q]");
  const quadrant = button?.dataset.q;
  if (quadrant === "q1" || quadrant === "q2" || quadrant === "q3" || quadrant === "q4") {
    void choose(quadrant);
  }
});

nt.on("context", () => {
  const nextLang: Lang = nt.context.language === "en" ? "en" : "zh";
  if (nextLang !== lang) {
    lang = nextLang;
    render();
  }
});

void load();
