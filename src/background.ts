import { setupActions } from "./actions";
import { CARD_NAME } from "./card";
import { completeFromCard, refreshCard, requestSync, requestSyncSoon, startBackgroundSync, syncAfterChange } from "./sync";

/* 后台入口：NextTodo 开着、没锁定时常驻运行，不显示界面。
 * 页面不打开时，别处新建/修改/同步来的事项也由这里对账补写星标、日历标记；
 * 还负责处理 agent 调用的 list / assign 动作。
 * 注意：官方接口里后台收不到 data 事件，但能收到 changed、context、task.* 与生命周期事件。 */

setupActions();

// 1.7 手机后台可能只为这次事件启动。返回完整 Promise，宿主等待卡片写完再重绘。
const completing = new Map<string, Promise<void>>();
nt.on("card.action", ({ card, action }) => {
  if (card !== CARD_NAME) return;
  if (action === "refresh") return refreshCard();
  if (!action.startsWith("done:")) return;
  const pending = completing.get(action);
  if (pending) return pending;
  const result = completeFromCard(action).finally(() => completing.delete(action));
  completing.set(action, result);
  return result;
});
nt.on("card.refresh", () => refreshCard());

const stop = startBackgroundSync();

function soon() {
  if (/Android/i.test(navigator.userAgent)) return syncAfterChange();
  // 退到桌面后计时器可能被暂停，收到的变更直接交给单飞队列。
  if (document.hidden) return requestSync();
  requestSyncSoon(400);
}

nt.on("changed", soon);
// 本机界面刚添加/改了事项时马上对账，不用等服务端回音。
nt.on("task.created", soon);
nt.on("task.completed", soon);
nt.on("task.updated", soon);
nt.on("task.deleted", soon);

nt.on("context", () => {
  requestSyncSoon(200);
});

void requestSync();

window.addEventListener("pagehide", stop);
