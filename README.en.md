# Quadrant

[中文](./README.md)

Sort your tasks into four Eisenhower quadrants — Important & Urgent, Important, Not Urgent, Not Important, Urgent, Not Important, Not Urgent — so you always know what to do first. A dialog asks which quadrant a new task belongs to after you add it; you can also write a quadrant tag while adding in NextTodo, or change it later in the task's details or ⋯ menu.

## How to use

1. **Open the Quadrant page**: NextTodo → Plugins → Quadrant. Use ＋ in a quadrant to add a task there, long-press and drag a task to move it, and tap the circle to complete it. Filter by folder at the top; the switch turns the native signals (a quadrant badge after the title and marks on the next 7 days of the calendar) on or off.
2. **Pick a quadrant in the dialog after adding**: After you create a task on “Up next” or a folder page, or a task arrives from an AI/agent, another device, or a shared member, a four-quadrant dialog pops up — tap one to file it at once, or tap “Leave unsorted” and choose later in the task's details or ⋯ menu. Tasks with a quadrant tag, tasks added with ＋ in the Quadrant page, and tasks already asked about won't prompt again.
3. **Write a quadrant tag while adding in NextTodo**: Write a quadrant tag in NextTodo's quick add bar, in the tag field of the new-task page, or in a task's tags. The background assigns the quadrant and removes the marker tag — no need to tap even once:
   - `#Q1` Important & Urgent, `#Q2` Important, Not Urgent, `#Q3` Not Important, Urgent, `#Q4` Not Important, Not Urgent
   - `#象限1`–`#象限4` (or `#quadrant1`–`#quadrant4`) and full quadrant names such as `#重要不紧急` also work
   - Example: type `写周报 #Q2` in quick add; the task appears with the tag, the marker tag is removed, and the task stays in Q2.
4. **Tap to pick after creating**: Open a task and tap one of the four options in the “Quadrant” panel on its detail page, or choose “Quadrant…” from the task's ⋯ menu and tap a quadrant in the dialog. The current quadrant is highlighted and ticked.
5. **How quadrants are decided**: A task that was never sorted is marked “Unsorted” and no longer goes to Q4 by default. Unsorted tasks show an “Unsorted” badge after the title, sort after Q4 under “By quadrant”, and sit in their own row at the top of the Quadrant page — drag one into a quadrant or pick one in its details to file it. On upgrading to 1.7.0, tasks the old version treated as Q4 are recorded as Q4 once. Quadrants live in the plugin's own data; titles are never changed and your own tags are never deleted — only quadrant marker tags (`#Q1`–`#Q4`, etc.) are removed after use.

## Permissions

- **read**: Reads tasks, folders, sharing and calendar marks to draw the board, count tasks and notice newly created tasks.
- **write**: Writes quadrant badges after titles, marks the next 7 days on the calendar, removes the `#Q1`–`#Q4` marker tags it consumed, and creates a task when you tap ＋ in the Quadrant page.

No network access, no data collection.

## FAQ

**Why didn't a dialog pop up after I added a task?**
The dialog is triggered by a quiet watcher panel on “Up next” and folder pages, so either stay on one of those pages, or come back to the main window after adding from the quick-add mini window (it catches up on “Up next”). Tasks added with ＋ in the Quadrant page, tasks with a quadrant tag, and tasks already asked about don't prompt. To turn it off, go to Settings → Plugins → Quadrant → Shown in and hide “At the top of Up next” and “At the top of folder pages”.

**I wrote `#Q1` but the task didn't move.**
Make sure the Quadrant plugin is enabled and NextTodo is running (the plugin background works only while the app is open and unlocked). The detail panel, menu and Quadrant page also read marker tags when opened; sync catches up shortly. Tasks in read-only shared folders can't be modified, so the plugin neither removes their tags nor assigns them there; pick a quadrant in the detail panel on a device with edit access.

**Are my own “重要” or “紧急” tags deleted?**
No. Since 1.1.0 the plugin neither edits nor deletes your tags; legacy “重要 / 紧急” tags are only read once during the first migration as a hint. Only explicit marker tags — `#Q1`–`#Q4`, `#象限1`–`#象限4`, `#quadrant1`–`#quadrant4` and full quadrant names — are removed after use.

**Why does it sometimes say writes are too frequent?**
NextTodo limits a plugin to 60 writes per minute. The plugin batches writes, keeps headroom and backs off automatically; if you drag a lot of tasks past the limit, it finishes within about a minute and the status bar shows how many are left.

**It says some items are pending or badges look stale.**
Tap the status bar or reopen the Quadrant page to reconcile immediately; coming back to the foreground or reconnecting also retries. The background reconciles once a minute as a fallback.

**Where is the data stored?**
Quadrants are stored in the plugin's own storage (`qd.state`, local and synced with your account), never inside task text; `qd.prompted` remembers which tasks were already asked about so the dialog won't nag. Uninstalling the plugin does not delete your tasks.