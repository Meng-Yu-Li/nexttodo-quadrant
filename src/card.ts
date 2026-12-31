import type { Card, Data } from "@nexttodo/plugin";
import { QUADRANTS, UNSORTED_BADGE, taskWritable, type DataTask, type Lang, type QuadConfig, type TaskInfo } from "./model";

export const CARD_NAME = "quadrant";
const BOARD_START = '<div class="board';
const REDRAW = /^<div class="board qd-redraw-(\d+)\b/;

/** 不切开代理对。按 UTF-16 长度保守限制，兼顾读屏文本和 HTML 的大小上限。 */
function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

type Group = TaskInfo["quadrant"];
type Access = "hidden" | "view" | "edit";
type Preview = { count: number; rows: { task: DataTask; action?: string }[] };

// 归档只记在归档的那一级。隐藏的插件文件夹即使开放给其他插件，也不应出现在桌面。
function folderAccess(data: Data) {
  const folders = new Map((data.folders ?? []).map(f => [f.id, f]));
  const known = new Map<string, Access>();
  return (id: string | null) => {
    if (!id) return "edit";
    const cached = known.get(id);
    if (cached) return cached;
    let access: Access = "edit";
    const seen = new Set<string>();
    let folder = folders.get(id);
    while (folder && !seen.has(folder.id)) {
      seen.add(folder.id);
      const plugin = folder.plugin;
      if (folder.archived_at != null || plugin?.access === "hidden" || (plugin?.show && !plugin.show.includes("tree"))) {
        access = "hidden";
        break;
      }
      if (plugin?.access === "view") access = "view";
      folder = folder.parent_id ? folders.get(folder.parent_id) : undefined;
    }
    known.set(id, access);
    return access;
  };
}

/** 绘制和点击共用同一份预览规则。处理点击时无需再生成整段 HTML。 */
export function cardPreview(data: Data, active: TaskInfo[], config: QuadConfig) {
  const groups = new Map<Group, Preview>();
  const completions = new Map<string, DataTask>();
  const accessFor = folderAccess(data);
  let total = 0;
  for (const { task, quadrant, folderId } of active) {
    if (task.status === "paused" || task.paused) continue;
    const access = accessFor(folderId);
    if (access === "hidden") continue;
    total++;
    let group = groups.get(quadrant);
    if (!group) {
      group = { count: 0, rows: [] };
      groups.set(quadrant, group);
    }
    group.count++;
    const slot = group.rows.length;
    if (!config.widgetTitles || slot >= (quadrant ? 3 : 1)) continue;
    let action: string | undefined;
    if (config.widgetComplete && task.status === "ready" && access === "edit" && taskWritable(data, task)) {
      // 换格、排序变化、修改或重复事项进入下一期时，旧按钮失效。绝不按行号查找事项。
      const occurrence = task.due?.repeat ? `:${task.due.date}:${task.completions?.count ?? 0}` : "";
      action = `done:${task.id}${occurrence}:${quadrant ?? "u"}:${slot}:${task.updated_at ?? 0}`;
      completions.set(action, task);
    }
    group.rows.push({ task, action });
  }
  return { groups, completions, total };
}

export function buildCard(data: Data, active: TaskInfo[], config: QuadConfig, lang: Lang): Card {
  const { groups, total } = cardPreview(data, active, config);
  const zh = lang === "zh";
  const empty = zh ? "暂无事项" : "No tasks";
  const refresh = zh ? "刷新" : "Refresh";
  const summaries: string[] = [];
  function group(label: string, id: Group) {
    const { count, rows: preview } = groups.get(id) ?? { count: 0, rows: [] };
    // 给五组都留出数量和第一条标题的位置，含换行共不超过 200 字。
    const summary = clip(label, 12) + " (" + count + ")";
    const titles = preview.map(({ task }) => {
      const title = task.title.replace(/\s+/g, " ").trim();
      return task.status === "waiting" ? (zh ? "等待 · " : "Waiting · ") + title : title;
    });
    summaries.push(titles.length ? summary + " " + clip(titles[0]!, 38 - summary.length) : summary);
    const rows = preview.map(({ action }, i) => {
      const title = titles[i]!;
      let button = "";
      if (action) {
        const label = (zh ? "完成 " : "Complete ") + clip(title, 24);
        button = `<span class="done" data-action="${escapeText(action).replaceAll('"', "&quot;")}" aria-label="${escapeText(label).replaceAll('"', "&quot;")}"></span>`;
      }
      return `<div class="task">${button}<span class="title">${escapeText(clip(title, 96))}</span></div>`;
    }).join("");
    return { count, rows: rows || (config.widgetTitles ? `<div class="empty">${empty}</div>` : "") };
  }

  const inbox = UNSORTED_BADGE[lang];
  const pending = group(inbox, null);
  const cells = QUADRANTS.map((meta) => {
    const name = config.names[meta.id][lang];
    const label = !zh && name === meta.en ? meta.enTitle : name;
    const { count, rows } = group(label, meta.id);
    return `<div class="cell ${meta.id}">
      <div class="cap"><b class="pill"><span class="full">${escapeText(label)}</span><span class="short">${meta.id.toUpperCase()}</span></b><b class="count">${count}</b></div>
      ${rows}
    </div>`;
  }).join("");
  const html = `${BOARD_START}${config.widgetTitles ? "" : " counts"}">
    <div class="inbox">
      <b>${inbox}</b><b class="count">${pending.count}</b>${pending.rows}
      <span class="refresh" data-action="refresh" aria-label="${refresh}">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10a8 8 0 1 0-1.5 7M20 4v6h-6"/></svg>
        <span>${refresh}</span>
      </span>
    </div>
    <div class="grid">${cells}</div>
  </div>`;
  const value = zh ? `${total} 项` : `${total} ${total === 1 ? "task" : "tasks"}`;
  return { title: zh ? "四象限" : "Quadrant", value: clip(value, 12), text: summaries.join("\n"), html };
}

// 卡片随账号同步。只有 Android 用户主动点刷新且内容没变时才更换图片缓存键。
export function cardUpdate(card: Card, redraw: boolean, saved: Card | undefined): Card | undefined {
  if (!saved || saved.title !== card.title || saved.text !== card.text || saved.value !== card.value
    || saved.html?.replace(REDRAW, BOARD_START) !== card.html || saved.progress != null) return card;
  if (!redraw) return;
  const revision = Number(saved.html?.match(REDRAW)?.[1] ?? 0) + 1;
  return { ...card, html: card.html?.replace(BOARD_START, `${BOARD_START} qd-redraw-${revision}`) };
}
