import { requestSync, requestSyncSoon, startBackgroundSync } from "./sync";

/* 后台入口：NextTodo 开着、没锁定时常驻运行，不显示界面。
 * 页面不打开时，别处新建/修改/同步来的事项也由这里对账补写星标、日历标记；
 * 还负责认出在本体标的 #Q1–#Q4 象限标签。
 * 注意：官方接口里后台收不到 data 事件，但能收到 changed、context、task.* 与生命周期事件。 */

const stop = startBackgroundSync(60_000);

let changedTimer: ReturnType<typeof setTimeout> | undefined;
function soon() {
  if (changedTimer !== undefined) clearTimeout(changedTimer);
  changedTimer = setTimeout(() => {
    changedTimer = undefined;
    void requestSync();
  }, 400);
}

nt.on("changed", soon);
// 本机界面刚添加/改了事项（比如快速添加里写了 #Q1）时马上对账，不用等服务端回音。
nt.on("task.created", soon);
nt.on("task.updated", soon);
nt.on("task.deleted", soon);

nt.on("context", () => {
  requestSyncSoon(200);
});

void requestSync();

window.addEventListener("pagehide", () => {
  if (changedTimer !== undefined) clearTimeout(changedTimer);
  stop();
});
