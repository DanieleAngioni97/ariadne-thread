# Architecture

ariadne keeps the thread of a project: a graph of milestones, steps, detours, decisions and risks, with
the current position and the proof of what was done. Claude Code writes it through a CLI while it works;
you read it in a browser viewer and at the start of every session. No model runs inside ariadne: every
summary, check and view is computed from files.

```
 Claude Code session                         you
   │ hooks: SessionStart, UserPromptSubmit,     │ viewer (browser): confirm, reject, comment
   │        PostToolUse(Bash), Stop, SessionEnd │
   │ commits with "Thread: <id>"                │
   ▼                                            ▼
 bin/ariadne.mjs (CLI) ──── typed operations ──► src/apply.mjs ──► .ariadne/  (graph, log, thread)
   │                                                                   │
   ├─ card, summary, band ◄──────────── pure queries (src/) ◄─────────┤
   └─ view / open ──► src/serve.mjs ──► viewer/ (page, model) ◄───────┘
```

## The data: `.ariadne/`

| File | What it holds | In git |
|---|---|---|
| `graph.jsonl` | One JSON node per line: id, kind, title, status, parent, `after`, what, proof, review | yes |
| `log.jsonl` | One line per operation, in time order: the history behind the timeline and `why` | yes |
| `thread.json` | Project, current node, profile (how many steps a level shows) | yes |
| `STATE.md` | One line per node, generated for `Read` and `grep` | no |
| `sessions.json` | The current node of each Claude Code session | no |
| `local.json` | The port of this project's own viewer, when the one derived from its path was taken | no |
| `config.json` | Optional settings, such as the viewer's language | yes |

`graph.jsonl`, `log.jsonl` and `thread.json` merge by union (`.ariadne/.gitattributes`); `src/reconcile.mjs`
then folds the doubled lines into one, so a checkout or a merge never loses a node.

## Writing: one way in

Every change is a typed operation (`add`, `plan`, `start`, `close`, `defer`, `replace`, `move`, `confirm`,
`comment`…) applied by `src/apply.mjs`: all or nothing, validated by `src/validate.mjs` before it is
written. Untouched lines stay byte for byte and new nodes go at the end, so diffs stay small. Nothing edits
`.ariadne/` by hand.

Operations come from three places:

- **The CLI**, called by the agent as it works (`ariadne plan`, `ariadne close`…) or by you.
- **Commits**: a `Thread: <id>` line adds the commit as proof, `Thread: <id> done: <result>` closes the
  step (`src/trailers.mjs`). The PostToolUse hook runs `ariadne sync` after every Bash call.
- **The viewer**: confirm, reject and comment go through `POST act`, which runs the CLI as you.

## Reading: computed views

Every reader starts from the same position: `position()` in `src/graph.mjs` turns the current node of the
session (or of `thread.json`) into an open step, or into none when that node is closed. A milestone counts
as closed when its steps are, whatever status it stores, since no one closes a milestone by hand. The card,
the summary, the band, `check --clear` and the viewer then say what closed and which step comes next,
instead of showing a finished milestone as the place where the work is.

All pure, from the graph and git:

| Module | Output |
|---|---|
| `src/card.mjs` | The state card at session start, and `STATE.md` |
| `src/summary.mjs` | The short summary injected on each prompt, only when it changed |
| `src/band.mjs` | The rows of the band above the prompt, drawn by `hooks/register.tsx` |
| `src/check.mjs` | At the end of a turn, what the thread does not know yet (files, commits, decisions in chat) |
| `src/facts.mjs` | The raw facts of the turns the keeper has not read: prompts, what was said and done, the repositories touched |
| `src/keep.mjs` | When the keeper runs, how `claude -p` is called, how its reply is read |
| `src/version.mjs` | Whether a newer ariadne waits in the marketplace clone than the one running |
| `src/keeper.mjs` | The keeper's rules (the body of `agents/keeper.md`), the operations it may reply with, the check that drops a malformed one |
| `src/inspect.mjs` | `ariadne show` and `ariadne why` |
| `src/export.mjs` | STATE.md and LOG.md in the hand-written format, for people without ariadne |
| `src/graph.mjs` | Queries the others share: containers, dependencies, next step |

## The viewer

`viewer/` is a static page (React and ELK from a CDN, no build) served by `src/serve.mjs` on 127.0.0.1.
It reads `.ariadne/` every few seconds; `viewer/model.js` decides which nodes and edges show, with a window
of steps per level and markers for the hidden ones.

- **One project**: `ariadne view` serves the project in the current folder on its own port.
- **Every project**: `ariadne view --all` serves the index on port 8790 and each project under `/p/<id>/`.
  Projects are registered in `~/.ariadne/projects.json` by `init` and at every session start
  (`src/projects.mjs`). Each entry also holds the open Claude Code sessions, refreshed on every prompt and
  dropped at SessionEnd or after 8 hours of silence: a project with one is *live*.
- **Tabs** (`viewer/tabs.js`): on the shared viewer, the live projects and those opened by hand, kept in
  the browser's `localStorage`.
- **`ariadne open`** opens the project on the shared server, starting it when it is down, in an app window
  when Chrome, Chromium or Edge is installed.
- **Acts** (`POST act`) need the token the server puts in the page it served and a local host name, so a
  page from another site cannot act on a project.

## The hooks

Declared in `hooks/hooks.json`, they only speak in a folder where `ariadne init` ran:

| Hook | Runs | Effect |
|---|---|---|
| SessionStart | `sync`, `card --hook` | The state card; the project is registered |
| UserPromptSubmit | `sync`, `summary --hook` | The summary, when it changed |
| PostToolUse (Bash) | `sync --hook` | Commits with `Thread:` move the thread of every repository the command worked in |
| Stop | `check --hook`, `keep --hook` | The keeper records the turn in the background; with the keeper off, the check hands back what the turn left out |
| SessionEnd | `leave --hook`, `keep --hook --flush` | The session no longer makes its project live; the keeper records what is left |

## Design rules

- **Pure core**: most modules in `src/` take text and return data; the CLI reads and writes the files.
- **No model inside**: summaries and checks are computed, so they cost no tokens and never drift.
- **The person decides**: structural changes by the agent wait for your confirmation (`review`), and the
  agent never confirms for you.
