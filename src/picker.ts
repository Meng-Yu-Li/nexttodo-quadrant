import { QUADRANTS, type Lang, type QuadrantId, type QuadrantNameMap, DEFAULT_QUADRANT_NAMES } from "./model";

const esc = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

function nameOf(id: QuadrantId, lang: Lang, names: QuadrantNameMap = DEFAULT_QUADRANT_NAMES): { name: string; hint: string } {
  const meta = QUADRANTS.find((item) => item.id === id)!;
  return {
    name: names[id][lang],
    hint: lang === "zh" ? meta.zhHint : meta.enHint,
  };
}

export function currentLabel(current: QuadrantId | null, lang: Lang, names: QuadrantNameMap = DEFAULT_QUADRANT_NAMES): string {
  if (!current) return lang === "zh" ? "当前：待归类" : "Now: Unsorted";
  const { name } = nameOf(current, lang, names);
  return lang === "zh" ? `当前：${name}` : `Now: ${name}`;
}

/** 详情面板里的 2 × 2 选项。 */
export function gridHtml(current: QuadrantId | null, lang: Lang, names: QuadrantNameMap = DEFAULT_QUADRANT_NAMES): string {
  const items = QUADRANTS.map((meta) => {
    const { name, hint } = nameOf(meta.id, lang, names);
    const on = meta.id === current;
    return `<button class="qopt${on ? " on" : ""}" type="button" data-q="${meta.id}" aria-pressed="${on}">
      <span class="qdot" aria-hidden="true"></span>
      <span class="qtext"><span class="qname">${esc(name)}</span><span class="qhint">${esc(hint)}</span></span>
    </button>`;
  }).join("");
  return `<div class="qgrid">${items}</div>`;
}

/** 事项菜单对话框里的四行选项。 */
export function listHtml(current: QuadrantId | null, lang: Lang, names: QuadrantNameMap = DEFAULT_QUADRANT_NAMES): string {
  const items = QUADRANTS.map((meta) => {
    const { name, hint } = nameOf(meta.id, lang, names);
    const on = meta.id === current;
    return `<button class="qrow${on ? " on" : ""}" type="button" data-q="${meta.id}" aria-pressed="${on}">
      <span class="qdot" aria-hidden="true"></span>
      <span class="qtext"><span class="qname">${esc(name)}</span><span class="qhint">${esc(hint)}</span></span>
      ${on ? `<span class="qcheck" aria-hidden="true">✓</span>` : ""}
    </button>`;
  }).join("");
  return `<div class="qlist-menu">${items}</div>`;
}
