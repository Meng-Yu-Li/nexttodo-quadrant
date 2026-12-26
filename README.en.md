# Quadrant

[中文](./README.md)

Sort your tasks into four Eisenhower quadrants — Important & Urgent, Important, Not Urgent, Not Important, Urgent, Not Important, Not Urgent — so you always know what to do first. A dialog asks which quadrant a new task belongs to after you add it; you can also change it later in the task's details or ⋯ menu.

## How to use

1. **Open the Quadrant page**: NextTodo → Plugins → Quadrant. Use ＋ in a quadrant to add a task there, long-press and drag a task to move it, and tap the circle to complete it. Filter by folder at the top; the switch turns the native signals (a quadrant badge after the title and marks on the next 7 days of the calendar) on or off.
2. **Pick a quadrant in the dialog after adding**: After you create a task on “Up next” or a folder page, or a task arrives from an AI/agent, another device, or a shared member, a four-quadrant dialog pops up — tap one to file it at once, or tap “Leave unsorted” and choose later in the task's details or ⋯ menu. When many tasks arrive at once, tap “Skip” (left of “Leave unsorted”): every unsorted task created before that moment won't prompt and stays unsorted (new tasks afterwards prompt as usual). Deleted, completed or dropped tasks never pop up a chooser. Tasks added with ＋ in the Quadrant page and tasks already asked about won't prompt again.
3. **Tap to pick after creating**: Open a task and tap one of the four options in the “Quadrant” panel on its detail page, or choose “Quadrant…” from the task's ⋯ menu and tap a quadrant in the dialog. The current quadrant is highlighted and ticked.
4. **How quadrants are decided**: A task that was never sorted is marked “Unsorted” and does not go to Q4 by default. Unsorted tasks show an “Unsorted” badge after the title, sort after Q4 under “By quadrant”, and sit in their own row at the top of the Quadrant page — drag one into a quadrant or pick one in its details to file it. Quadrants live in the plugin's own data; titles are never changed and tags on tasks are never edited or removed.
5. **Let an AI file tasks for you**: Once NextTodo's MCP / CLI / agent skill is set up, an AI sees two actions from this plugin: `list` shows the current quadrants and unsorted tasks, and `assign` files a task into a quadrant (`q1`–`q4`, or `none` to clear it back to unsorted). For example, tell your AI “file 写周报 under Q2”. Actions run on a device with NextTodo open, the plugin enabled and unlocked, connected to the server (or local mode).

## Settings

Open Settings → Plugins → Quadrant to rename the four groups in Chinese and English. Names only change the displayed text; q1–q4 assignments, colours and sorting stay the same. Clearing a field restores its default name.

## Permissions

- **read**: Reads tasks, folders, sharing and calendar marks to draw the board, count tasks and notice newly created tasks.
- **write**: Writes quadrant badges after titles, marks the next 7 days on the calendar, and creates a task when you tap ＋ in the Quadrant page.

No network access, no data collection.

## FAQ

**Why didn't a dialog pop up after I added a task?**
The dialog is triggered by a quiet watcher panel on “Up next” and folder pages, so either stay on one of those pages, or come back to the main window after adding from the quick-add mini window (it catches up on “Up next”). Tasks added with ＋ in the Quadrant page and tasks already asked about don't prompt. To turn it off, go to Settings → Plugins → Quadrant → Shown in and hide “At the top of Up next” and “At the top of folder pages”.

**Will the plugin touch the tags on my tasks?**
No. The plugin never reads, edits or deletes tags on a task, and never guesses quadrants from tags; `#Q1`, `#重要不紧急`, “重要” and “紧急” are just ordinary tags. A quadrant is set only when you (or an AI you ask via `assign`) choose one explicitly; anything else stays “Unsorted”.

**Why does it sometimes say writes are too frequent?**
NextTodo limits a plugin to 60 writes per minute. The plugin batches writes, keeps headroom and backs off automatically; if you drag a lot of tasks past the limit, it finishes within about a minute and the status bar shows how many are left.

**It says some items are pending or badges look stale.**
Tap the status bar or reopen the Quadrant page to reconcile immediately; coming back to the foreground or reconnecting also retries. The background reconciles once a minute as a fallback.

**An AI couldn't file a task?**
Actions run on a device with NextTodo open, the plugin enabled and unlocked, waiting up to 30 seconds; with no such device the AI is told to ask you to open NextTodo first. Tasks in read-only shared folders, and tasks already done or dropped, can't be changed; if a task isn't found, check its `task_id`.

**Where is the data stored?**
Quadrants are stored in the plugin's own storage (`qd.state`, local and synced with your account), never inside task text; `qd.prompted` remembers which tasks were already asked about so the dialog won't nag. Uninstalling the plugin does not delete your tasks.