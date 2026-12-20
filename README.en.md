# Quadrant

> The plugin's home page is the matrix itself: four blocks filling the screen, tasks sitting right in them, drag with a long press to move one; quadrants live in the plugin, and nothing is written to your tasks' `重要 / 紧急` tags. A NextTodo plugin · v1.3.0

A small, standard four-quadrant plugin: no network calls, no extra permissions, and no second copy of your to-dos. Tasks stay in NextTodo; the plugin only remembers which block each one sits in, and whether to write quadrants back as badges and calendar marks.

## Highlights

- **Four blocks, one screen**: opening it gives a 2 × 2 board, each block a card with a colour dot, its name, a count and a ＋; every list scrolls on its own, so a phone shows all four at once.
- **Long-press to drag**: hold a row for about 0.26 s to pick it up (a mouse drags straight away), a floating copy follows your finger, the target block lights up with the accent border, and letting go drops it there. Scrolling a list never turns into a drag.
- **＋ to add**: the ＋ in a block's header opens a field at the top of that block; press Enter and the task lands there. “Not Important, Not Urgent” (Q4, 不重要不紧急) is the default for newly added tasks.
- **Tap the circle to complete**: the circle at the start of a row calls `nt.apply([{ op: "task.update", … done: true }])`; the task then leaves the matrix.
- **Quadrants live in the plugin, not in tags**: since 1.1.0 a task's block is kept in the plugin's own data (`qd.state`, synced across your devices). Nothing writes NextTodo's own `重要 / 紧急` tags any more, so a task's details no longer grow two extra tag chips.
- **Read-only migration from older versions**: on first open after upgrading from 1.0.x, the plugin peeks at the old tags, moves the quadrants they imply into `qd.state`, and leaves positions as they were. **It never edits or deletes any tag on a task** — “重要 / 紧急” are very common and may be your own, or belong to someone else in a shared folder. Manage old tags yourself in NextTodo's tag settings; keeping or removing them doesn't change the matrix.
- **Quadrant badges**: each active task receives `重要且紧急 / 重要不紧急 / 不重要但紧急 / 不重要不紧急` — the exact same wording as the four block headings (`Q1 Now / Q2 Plan / Q3 Ask / Q4 Wait` in English), coloured `error / primary / warn / neutral`, with a `rank`, so task lists can sort and filter by quadrant.
- **Next seven days on the calendar**: tasks due from today through today + 6 put `必办 / 要事 / 应急 / 待办` (`Now / Plan / Ask / Wait`) on the calendar; a shared day takes the highest quadrant (Q1 > Q2 > Q3 > Q4) and overdue dates are skipped.
- **Incremental sync and clean-up**: config in `qd.config`, what was written as stable JSON in `qd.badges / qd.marks`, only changes are sent and removals go as `null`. The **Marks** switch at the top can be turned off at any time: it clears this plugin's badges and calendar marks, while **the quadrants themselves stay in the plugin** and come back when you turn it on again.
- **Folder filter and shared awareness**: a folder dropdown built from `folders` (root tasks show as “No folder / 未归档”); `shares` marks tasks in a shared folder (subfolders included) with **Shared / 共享**, and those dropdown options carry the same suffix.
- **Official components and theme**: built from `<nt-card>`, `<nt-select>`, `<nt-switch>`, `<nt-empty>` and `<nt-button>`; colours, radii and spacing all come from `--nt-*` theme variables, the page paints no background of its own, every control is at least 44px, and both light / dark and phone / desktop layouts work.
- **Quiet and offline**: requests only `read` + `write` (read tasks, folders and shares; modify tasks and folders — all tasks). No network calls, nothing collected or uploaded.

## Screenshots

| Phone · All folders | Phone · Filtered to Work | Desktop · Matrix overview |
| --- | --- | --- |
| `screenshots/phone-quadrant.png` | `screenshots/phone-folder.png` | `screenshots/desktop-quadrant.png` |

All three are real NextTodo screenshots (390×844 / 1280×860) with demo data: 8 tasks, two per quadrant, three of them in a “Work / 工作” folder.

## Install

1. Download `NextTodo-四象限插件-1.3.0.zip`.
2. In NextTodo open **Me → Plugins → Add plugin → Install from file** and pick the zip; the permission reads “Read and write · all tasks”.
3. Open **Quadrant** from the bottom bar (or the **Plugins** group in the sidebar on a computer).
4. **Marks** is on by default; turn it off if you don't want badges and calendar marks — quadrants are still remembered.

Upgrading from 1.0.x: install the new zip the same way and it updates in place; the first open reads the old `重要 / 紧急` tags once to restore quadrants, and the tags themselves are left untouched.

## How quadrants map

| Block | Meaning | Task badge | Calendar mark (when due within 7 days) |
| --- | --- | --- | --- |
| 重要且紧急 · Q1 Important & Urgent | Do now | `重要且紧急` (error) | `必办` (error) |
| 重要不紧急 · Q2 Important, Not Urgent | Schedule | `重要不紧急` (primary) | `要事` (primary) |
| 不重要但紧急 · Q3 Not Important, Urgent | Do quickly | `不重要但紧急` (warn) | `应急` (warn) |
| 不重要不紧急 · Q4 Not Important, Not Urgent | Later — where new tasks land | `不重要不紧急` (neutral) | `待办` (neutral) |

- Only active tasks count: `done` and `dropped` ones stay out of the matrix and get no badge or mark; `paused / waiting` still show, with a small Paused / Waiting label.
- Within a block, earlier due dates come first; tasks without a due date follow.
- Badge text is at most 8 characters at `place: "title"`; calendar marks are at most 4 characters and only cover `today … today + 6`.

## Where the data lives

| Key | Contents |
| --- | --- |
| `qd.state` | `{ taskId: "q1" \| "q2" \| "q3" \| "q4" }` — the only source of quadrants, synced with your account |
| `qd.config` | `{ sync: boolean }` — the Marks switch |
| `qd.badges` / `qd.marks` | what was last written, used for incremental diffs |

When a task is deleted, its entry in `qd.state` is dropped on the next read.

## Development

```bash
npm install
npm run build        # tsc && nexttodo-plugin build → dist/plugin.zip
npm run check -- --strict
```

Project layout:

- `src/model.ts` — quadrant state (default Q4, pruning deleted tasks), read-only old-tag migration, folder paths and inherited sharing, badge and calendar-mark computation (pure functions, easy to unit-test)
- `src/main.ts` — board rendering, long-press dragging, ＋ adding, completing, incremental badge / mark sync and clean-up, events and debounced reloads
- `src/style.css` — all styles (theme variables only; a 2 × 2 board filling the screen on phones, roomier on wide screens)
- `plugin.json` — manifest (`view` / `tool`, `read` + `write`, `badges.filter` and “By quadrant” sort, phone / computer, with `screenshots`)
- `index.html` / `icon.svg` / `screenshots/`
- `.github/workflows/release.yml` — tag a `v*` release to build and publish a GitHub Release

Tag the repository with the same version as `plugin.json`, e.g. `v1.3.0`.

## Privacy & notes

- Reading, computation and rendering all happen locally and offline; the plugin makes no network requests and collects or uploads nothing.
- Through official APIs the plugin changes only three things: (1) tasks you create with ＋; (2) the completion state you set with the circle; (3) its own quadrant badges and calendar marks. **It never edits or deletes tags on tasks** (old `重要 / 紧急` tags are only read once to migrate quadrants).
- Permissions: `read` (tasks and folders and shares) + `write` (modify tasks and folders, implies `read`), scoped to all tasks.

## License

MIT
