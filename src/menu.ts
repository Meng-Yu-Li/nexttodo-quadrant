import "./panel.css";
import { listHtml } from "./picker";
import {
  normalizeConfig,
  normalizeState,
  quadrantOf,
  type Lang,
  type QuadState,
  type QuadrantId,
  type QuadrantNameMap,
} from "./model";
import { STORE_CONFIG, STORE_STATE, syncAfterChange, writeQuadrant } from "./sync";
import { QuadrantCommandError, prepareClearToUnsorted, quadrantCommandText } from "./quadrant-command";

const app = document.querySelector<HTMLElement>("#app")!;
const taskId = nt.context.task ? String(nt.context.task) : "";
let lang: Lang = nt.context.language === "en" ? "en" : "zh";
let state: QuadState = {};
let names: QuadrantNameMap = normalizeConfig(null).names;
let showClearEntry = true;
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
    const [data, raw, cfg] = await Promise.all([nt.data(), nt.storage.get(STORE_STATE), nt.storage.get(STORE_CONFIG)]);
    const config = normalizeConfig(cfg);
    state = normalizeState(raw);
    names = config.names;
    showClearEntry = config.showClearEntry;
    const task = (data.tasks ?? []).find((item) => String(item.id) === taskId);
    hasTask = Boolean(task);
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
  const clearRow =
    current && showClearEntry
      ? `<button class="qrow qclear-row" type="button" data-clear="1">
           <span class="qdot" aria-hidden="true"></span>
           <span class="qtext">
             <span class="qname">${esc(t("清回待归类", "Clear to unsorted"))}</span>
             <span class="qhint">${esc(t("移除象限，事项留在待归类", "Remove its quadrant; it stays Unsorted"))}</span>
           </span>
         </button>`
      : "";
  app.innerHTML = `<div class="menu">${listHtml(current, lang, names)}${clearRow}</div>`;
}

async function choose(quadrant: QuadrantId) {
  if (busy || !taskId) return;
  busy = true;
  try {
    const was = quadrantOf(state, taskId);
    if (was !== quadrant) {
      await writeQuadrant(taskId, quadrant);
      state = { ...state, [taskId]: quadrant };
      await syncAfterChange();
    }
    const name = names[quadrant][lang];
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

async function clearToUnsorted() {
  if (busy || !taskId) return;
  if (!quadrantOf(state, taskId)) return;
  busy = true;
  try {
    await prepareClearToUnsorted(taskId);
    const next = { ...state };
    delete next[taskId];
    state = next;
    // 与 agent 的 none、拖拽清回走同一对账路径：星标、日历标记随撤。
    await syncAfterChange();
    await toast(t("已清回待归类", "Moved back to Unsorted"));
    await nt.ui.close({ cleared: true });
  } catch (err) {
    const message =
      err instanceof QuadrantCommandError
        ? quadrantCommandText(err.code, lang, taskId)
        : err instanceof Error
          ? err.message
          : String(err);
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
  if (target.closest("[data-clear]")) {
    void clearToUnsorted();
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
