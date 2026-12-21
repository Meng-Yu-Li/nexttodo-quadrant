# Quadrant

> The plugin's home page is the matrix itself: four blocks filling the screen, tasks sitting right in them, drag with a long press to move one; quadrants live in the plugin, and nothing is written to your tasks' `重要 / 紧急` tags. A NextTodo plugin · v1.4.0

A small, standard four-quadrant plugin: no network calls, no extra permissions, and no second copy of your to-dos. Tasks stay in NextTodo; the plugin only remembers which block each one sits in, and whether to write quadrants back as badges and calendar marks.

## Highlights

- **Four blocks, one screen**: opening it gives a 2 × 2 board, each block a card with a colour dot, its name, a count and a ＋; every list scrolls on its own, so a phone shows all four at once.
- **Long-press to drag**: hold a row for about 0.26 s to pick it up (a mouse drags straight away), a floating copy follows your finger, the target block lights up with the accent border, and letting go drops it there. Scrolling a list never turns into a drag.
- **＋ to add**: the ＋ in a block's header opens a field at the top of that block; press Enter and the task lands there. “Not Important, Not Urgent” (Q4, 不重要不紧急) is the default for newly added tasks — the default needs no extra quadrant record, saving one write.
- **Tap the circle to complete**: the circle at the start of a row calls `nt.apply([{ op: "task.update", … done: true }])`; the task then leaves the matrix.
- **Quadrants live in the plugin, not in tags**: since 1.1.0 a task's block is kept in the plugin's own data (`qd.state`, synced across your devices). Nothing writes NextTodo's own `重要 / 紧急` tags any more, so a task's details no longer grow two extra tag chips.
- **Read-only migration from older versions**: on first open after upgrading from 1.0.x, the plugin peeks at the old tags, moves the quadrants they imply into `qd.state`, and leaves positions as they were. **It never edits or deletes any tag on a task** — “重要 / 紧急” are very common and may be your own, or belong to someone else in a shared folder. Manage old tags yourself in NextTodo's tag settings; keeping or removing them doesn't change the matrix.
- **Quadrant badges**: each active task receives `重要且紧急 / 重要不紧急 / 不重要但紧急 / 不重要不紧急` — the exact same wording as the four block headings (`Q1 Now / Q2 Plan / Q3 Ask / Q4 Wait` in English), coloured `error / primary / warn / neutral`, with a `rank`, so task lists can sort and filter by quadrant.
- **Next seven days on the calendar**: tasks due from today through today + 6 put `必办 / 要事 / 应急 / 待办` (`Now / Plan / Ask / Wait`) on the calendar; a shared day takes the highest quadrant (Q1 > Q2 > Q3 > Q4) and overdue dates are skipped.
- **Background sync without keeping the page open**: v1.4.0 adds a background entry (`background`) that runs whenever NextTodo is open and unlocked. Tasks created, edited or completed in the root list, a folder or any other page — or changes synced from another device — get their quadrant badges filled in automatically without switching back to the board. It also reconciles when the app returns to the foreground, when the network comes back, when the local date changes, and on a 60-second fallback tick. On phones the OS may pause it while NextTodo is in the background; returning to the foreground catches up.
- **Reconciles against real state, not a local snapshot**: every sync reads `nt.badges.list()` and `nt.marks.list()` (calendar marks are read across roughly ten years around today to find leftovers outside the rolling window) and diffs them against the target computed from tasks + `qd.state` + the switch: missing ones are added, wrong ones updated, extras cleared with `null`. If one batch succeeds and the next fails, the retry simply skips what is already correct. A task whose badge and mark are already identical costs zero writes.
- **Rate-limit aware with automatic retries**: NextTodo caps each plugin at 60 writes per minute (`too_fast`). The plugin counts task creation and quadrant saves in the same local budget, keeps a soft cap of 48 writes/minute to leave headroom for the host, and batches badge / mark writes (up to 1,000 entries per call). On `too_fast` or an exhausted local budget nothing is dropped: the first retry waits about 61–65 s (with jitter); repeated throttling backs off 2 min, 4 min, up to 5 min; temporary / network errors back off from 5 s up to 1 min; `forbidden / invalid / unsupported` are not retried forever and the reason is shown. Bursts of triggers are coalesced (300–500 ms debounce), and requests inside one instance go through a single-flight queue so they never overwrite each other.
- **Truthful sync status**: “task created” and “badge synced” are separate states. The footer shows `已同步 N 个事项星标 · M 天日历标记`; under throttling or pending work it shows `已同步 x/y 个事项星标 · 还有 n 项待同步（写入频率受限），稍后自动重试`; permission problems show `同步失败：…`; with Marks off it shows `标记同步已关闭，象限仍记在插件里`. The synced count comes from the actual reconciliation, not the target list length. If a task is created but its quadrant or badge could not be stored yet, the plugin says it will catch up later and never reports the creation as failed (which could make you type it twice).
- **A rejected creation keeps your input**: if `nt.apply` itself is refused (for example right at the rate limit), the input text stays with a reason; a task that was not created is never recorded in a quadrant.
- **Marks switch**: the **Marks** switch at the top can be turned off at any time. Off means the target set is empty, cleared through the same scheduler, so an older in-flight sync cannot write badges back after you turn it off; **the quadrants themselves stay in the plugin** and come back when you turn it on again.
- **Folder filter and shared awareness**: a folder dropdown built from `folders` (root tasks show as “No folder / 未归档”); `shares` marks tasks in a shared folder (subfolders included) with **Shared / 共享**, and those dropdown options carry the same suffix. When clearing stale badges, only tasks visible in `nt.data()` are cleared while sync is on (turning sync off clears all of this plugin's badges), so hidden or restricted tasks that cannot be read right now are not wiped by mistake.
- **Official components and theme**: built from `<nt-card>`, `<nt-select>`, `<nt-switch>`, `<nt-empty>` and `<nt-button>`; colours, radii and spacing all come from `--nt-*` theme variables, the page paints no background of its own, every control is at least 44px, and both light / dark and phone / desktop layouts work.
- **Quiet and offline**: requests only `read` + `write` (read tasks, folders and shares; modify tasks and folders — all tasks). No network calls, nothing collected or uploaded; the background entry likewise only reads, diffs and writes locally.

## Screenshots

| Phone · All folders | Phone · Filtered to Work | Desktop · Matrix overview |
| --- | --- | --- |
| `screenshots/phone-quadrant.png` | `screenshots/phone-folder.png` | `screenshots/desktop-quadrant.png` |

All three are real NextTodo screenshots (390×844 / 1280×860) with demo data: 8 tasks, two per quadrant, three of them in a “Work / 工作” folder; the footer reads `QUADRANT v1.4.0`.

## Install

1. Download `NextTodo-四象限插件-1.4.0.zip`.
2. In NextTodo open **Me → Plugins → Add plugin → Install from file** and pick the zip; the permission reads “Read and write · all tasks”.
3. The confirmation lists the **Quadrant** page and **“Run in the background (new)”** — the background sync entry added in v1.4.0. On phones the app pauses it when moved to the background and resumes when you come back.
4. Open **Quadrant** from the bottom bar (or the **Plugins** group in the sidebar on a computer).
5. **Marks** is on by default; turn it off if you don't want badges and calendar marks — quadrants are still remembered.

Upgrading from 1.1.2: install the new zip the same way (Update from file or Install from file); the dialog notes the new “run in the background” capability. Existing `qd.state` quadrant records are preserved — nothing needs to be dragged again. The old `qd.badges / qd.marks` snapshot keys are no longer read or written (harmless if left behind). Upgrading from 1.0.x still reads old `重要 / 紧急` tags once, read-only, to restore quadrants.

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
| `qd.state` | `{ taskId: "q1" \| "q2" \| "q3" \| "q4" }` — the only source of quadrants, synced with your account; default-Q4 tasks may omit an entry |
| `qd.config` | `{ sync: boolean }` — the Marks switch |
| NextTodo badges / calendar marks | Maintained through `nt.badges.set` / `nt.marks.set`; sync reads the real values with `nt.badges.list()` / `nt.marks.list()` and diffs, so no `qd.badges / qd.marks` local snapshots are kept any more |

When a task is deleted, its entry in `qd.state` is dropped on the next read; leftover badges of deleted or completed tasks are cleared by reconciliation.

## Development

```bash
npm install
npm run build        # tsc && nexttodo-plugin build → dist/plugin.zip
npm run check -- --strict
```

Project layout:

- `src/model.ts` — quadrant state (default Q4, pruning deleted tasks), read-only old-tag migration, folder paths and inherited sharing, badge and calendar-mark computation (pure functions, easy to unit-test)
- `src/main.ts` — board rendering, long-press dragging, ＋ adding, completing, Marks switch, truthful sync status; creation and save failures handled separately, a reconciliation requested after actions
- `src/sync.ts` — shared sync core: reading real state and diffing, 1,000-entry batches, 48 writes/minute local budget, single-flight queue and debounce, `too_fast` and temporary-error backoff, no infinite retry on permission errors, real counts and pending count
- `src/background.ts` — background entry: listens to `changed` (400 ms debounce) and `context`, reconciles on boot, on a 60-second fallback tick, on returning to the foreground and when the network comes back
- `background.html` — background page shell (inlined into the package by the build; shows no UI)
- `src/style.css` — all styles (theme variables only; a 2 × 2 board filling the screen on phones, roomier on wide screens)
- `plugin.json` — manifest (`version` 1.4.0, `background: "background.html"`, `view` / `tool`, `read` + `write`, `badges.filter` and “By quadrant” sort, phone / computer, with `screenshots`)
- `index.html` / `icon.svg` / `screenshots/`
- `.github/workflows/release.yml` — tag a `v*` release to build and publish a GitHub Release

Tag the repository with the same version as `plugin.json`, e.g. `v1.4.0`.

## Privacy & notes

- Reading, computation and rendering all happen locally and offline; the plugin makes no network requests and collects or uploads nothing. The background entry likewise only reconciles and writes on this device.
- Through official APIs the plugin changes only three things: (1) tasks you create with ＋; (2) the completion state you set with the circle; (3) its own quadrant badges and calendar marks. **It never edits or deletes tags on tasks** (old `重要 / 紧急` tags are only read once to migrate quadrants).
- Permissions: `read` (tasks and folders and shares) + `write` (modify tasks and folders, implies `read`), scoped to all tasks.

## Changelog

### v1.4.0

**More reliable badge sync**

- New background entry: create or edit a task in the root list or another page after leaving Quadrant, and its badge is filled in automatically.
- Sync now diffs against NextTodo's real badges / calendar marks, retries on failure and can repair itself; local snapshots and target fingerprints are gone.
- Writes count against a local budget and are batched up to 1,000 entries, making the 60-writes/minute host limit far less likely to bite; if it does, backoff fills in automatically.
- Task creation and badge sync are shown as separate states; the footer reports real synced counts, pending count and reason.
- New default-Q4 tasks no longer write `qd.state`; a failed quadrant save is remembered and retried, and never reported as a failed creation.
- Calendar marks are reconciled across a historical range so leftovers from earlier days are cleaned up.

### v1.1.2

- Removed the legacy-tag banner and the bulk delete-old-tags action; only the one-time read-only migration remains.
- Unified badge names to `重要且紧急 / 重要不紧急 / 不重要但紧急 / 不重要不紧急`.

### v1.1.0

- Quadrants moved into the plugin's own `qd.state`; stopped writing NextTodo's own tags; added drag-and-drop between blocks.

## License

MIT