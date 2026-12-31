# Quadrant

[中文](./README.md)

Sort your tasks into four Eisenhower quadrants — Important & Urgent, Important, Not Urgent, Not Important, Urgent, Not Important, Not Urgent — so you always know what to do first. A dialog asks which quadrant a new task belongs to after you add it; you can also change it later in the task's details or ⋯ menu.

## How to use

1. **Open the Quadrant page**: NextTodo → Plugins → Quadrant. Use ＋ in a quadrant to add a task there, long-press and drag a task to move it (or drop it on the Unsorted area at the top to clear its quadrant; when Unsorted is collapsed, hovering its header for about half a second expands it automatically, and the area highlights with a release-to-clear hint), and tap the circle to complete it. Filter by folder at the top; the switch turns the native signals (a quadrant badge after the title and marks on the next 7 days of the calendar) on or off.
2. **Pick a quadrant in the dialog after adding**: After you create a task on “Up next” or a folder page, or a task arrives from an AI/agent, another device, or a shared member, a four-quadrant dialog pops up — tap one to file it at once, or tap “Leave unsorted” and choose later in the task's details or ⋯ menu. When many tasks arrive at once, tap “Skip” (left of “Leave unsorted”): every unsorted task created before that moment won't prompt and stays unsorted (new tasks afterwards prompt as usual). Deleted, completed or dropped tasks never pop up a chooser. Tasks added with ＋ in the Quadrant page and tasks already asked about won't prompt again. If you never want the prompt, turn on “Skip the quadrant prompt for new tasks” in Settings: new tasks then stay Unsorted and can still be filed manually from details or the ⋯ menu; turn the switch off to ask again. The one-time “Skip” behavior is unchanged.
3. **Tap to pick after creating**: Open a task and tap one of the four options in the “Quadrant” panel on its detail page, or choose “Quadrant…” from the task's ⋯ menu and tap a quadrant in the dialog. The current quadrant is highlighted and ticked. To move a task back to Unsorted, tap “Clear to unsorted” at the bottom of the details panel, the ⋮ menu or the picker dialog; the entry can be hidden in Settings.
4. **How quadrants are decided**: A task that was never sorted is marked “Unsorted” and does not go to Q4 by default. Unsorted tasks show an “Unsorted” badge after the title, sort after Q4 under “By quadrant”, and sit in their own row at the top of the Quadrant page — drag one into a quadrant or pick one in its details to file it. The Unsorted section starts collapsed on first open; expanding or collapsing it manually is remembered on the next visit, and “Collapse the Unsorted list by default” can be turned off in Settings. Quadrants live in the plugin's own data; titles are never changed and tags on tasks are never edited or removed.
5. **Let an AI file tasks for you**: Once NextTodo's MCP / CLI / agent skill is set up, an AI sees two actions from this plugin: `list` shows the current quadrants and unsorted tasks, and `assign` files a task into a quadrant (`q1`–`q4`, or `none` to clear it back to unsorted). For example, tell your AI “file 写周报 under Q2”. Actions run on a device with NextTodo open, the plugin enabled and unlocked, connected to the server (or local mode).

6. **Add an optional widget**. Go to Plugins → Quadrant → Settings, turn on “Enable home screen widget” and save. On your phone, add NextTodo’s “Plugin cards” widget and choose Quadrant. On a computer, choose “Plugin cards” in the desktop widget or menu bar panel.

The widget counts unsorted tasks and tasks in each quadrant. It skips completed, dropped and paused tasks, archived folders and their descendants, and plugin folders hidden from the folder tree. Eligible tasks return to their original quadrants when restored. The widget previews one unsorted task and up to three per quadrant, ordered by due date and then task number. Smaller widgets show fewer rows and narrow ones use Q1–Q4. The board’s folder filter and Marks switch do not affect the widget.

On Android and computers, tap a circle to complete a ready task you can edit. For repeating tasks this completes only the current occurrence. Open the board to review waiting tasks. Tap Refresh to reload tasks, or tap a title or empty space to open Quadrant. On HarmonyOS, tapping the card opens the plugin.

**Some Xiaomi launchers may show an older image with newer tap targets.** If the widget looks out of date, check and complete tasks on the board and turn off “Complete tasks directly from the widget”.

## Settings

Open Settings → Plugins → Quadrant to rename the four groups in Chinese and English. Names only change the displayed text; q1–q4 assignments, colours and sorting stay the same. Clearing a field restores its default name.

“Enable home screen widget” is off by default, including when upgrading from a version without this switch. Turning it off and saving removes the Quadrant card across your account, stops refreshes and disables completion from old cards. Your launcher may briefly show the previous image or a message that the card is unavailable. The board, assignments, badges and calendar marks keep working. Enabling the widget again builds a fresh card from your current tasks.

Quadrant remembers your “Show task titles in the widget” preference, which defaults to on. When the widget is enabled, cards sync across your account. Task titles can appear on your home screen and in other plugins that can read cards. Turn off titles and save to include only group names and counts in the updated card.

“Complete tasks directly from the widget” defaults to on. It requires the widget and task titles to be enabled. Turn it off and save to keep previews and Refresh, hide the circles and ignore completion requests from older cards. Hiding titles preserves this preference.

**New tasks & Unsorted**

When all visible tasks have a quadrant and clearing is enabled, the “Unsorted (0)” row stays at the top. Drop a task there to clear its quadrant. The list keeps your previous expand or collapse preference.

- “Skip the quadrant prompt for new tasks” is off by default. When on and saved, new tasks do not open the quadrant dialog and stay Unsorted; file them later from details or the ⋮ menu. Turn it off to restore the prompt after each new task. The one-time “Skip” (which only affects tasks created before the moment you tapped it) still works.
- “Show ‘Clear to unsorted’ entry” is on by default. When on, the details panel, ⋮ menu and picker dialog each offer a “Clear to unsorted” button, and a task can also be dragged onto the Unsorted area at the top to clear it (hover the collapsed header for about half a second to expand it). Clearing removes the task's quadrant record and updates its badge and calendar marks. When off, the buttons and drag-and-drop target are hidden and Unsorted does not accept drops; tasks can only be moved between quadrants.
- “Collapse the Unsorted list by default” is on by default. The Unsorted section starts collapsed on first open; your manual expand/collapse choice is remembered. Turn the switch off to start expanded; manual changes are still remembered.


## Permissions

- **read**: Reads tasks, folders, sharing and calendar marks to draw the board, count tasks and notice newly created tasks.
- **write** publishes the widget card, writes task badges and calendar marks for the next 7 days, creates a task when you tap ＋ on the Quadrant page, and completes tasks you check off on the board or widget.

No network access, no data collection.

## FAQ

**Why didn't a dialog pop up after I added a task?**
The dialog is triggered by a quiet watcher panel on “Up next” and folder pages, so either stay on one of those pages, or come back to the main window after adding from the quick-add mini window (it catches up on “Up next”). Tasks added with ＋ in the Quadrant page and tasks already asked about don't prompt. To turn it off, go to Settings → Plugins → Quadrant → Shown in and hide “At the top of Up next” and “At the top of folder pages”.

**Will the plugin touch the tags on my tasks?**
No. The plugin never reads, edits or deletes tags on a task, and never guesses quadrants from tags; `#Q1`, `#重要不紧急`, “重要” and “紧急” are just ordinary tags. A quadrant is set only when you (or an AI you ask via `assign`) choose one explicitly; anything else stays “Unsorted”.

**Why does it sometimes say writes are too frequent?**
NextTodo limits a plugin to 60 writes per minute. The plugin batches writes, keeps headroom and backs off automatically; if you drag a lot of tasks past the limit, it finishes within about a minute and the status bar shows how many are left.

**It says some items are pending or badges look stale.**
Reopen the Quadrant page to request a check. Returning to the foreground or reconnecting also triggers a retry. The background checks once a minute while running. The system may delay checks when it suspends the plugin.

**An AI couldn't file a task?**
Actions run on a device with NextTodo open, the plugin enabled and unlocked, waiting up to 30 seconds; with no such device the AI is told to ask you to open NextTodo first. Tasks in read-only shared folders, and tasks already done or dropped, can't be changed; if a task isn't found, check its `task_id`.

**Where is the data stored?**
Quadrants are stored in the plugin's own storage (`qd.state`, local and synced with your account), never inside task text; `qd.prompted` remembers which tasks were already asked about so the dialog won't nag. Uninstalling the plugin does not delete your tasks.
