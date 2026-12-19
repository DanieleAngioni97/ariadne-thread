# ariadne user guide

Everything ariadne does, in one place. To install it and try it in two minutes, start from the
[README](../README.md); for how the parts fit together, see [architecture.md](architecture.md).

You rarely type these commands yourself: Claude runs them as it works, guided by the plugin's skill, and
you talk to it in plain words. They are listed here so you know what happens and can run any of them by
hand: `ariadne <command>` in Claude's Bash, or `node <plugin>/bin/ariadne.mjs <command>` in a terminal.

## Concepts

**Nodes.** The thread is a graph of nodes, one JSON line each in `.ariadne/graph.jsonl`.

| Kind | What it is |
|---|---|
| milestone | A goal, holding the steps that reach it |
| step | A unit of work; it may hold sub-steps |
| detour | Unplanned work done now; when it closes, the thread returns where it was |
| decision | A choice only you can make; the work that waits for it stays blocked until you answer |
| risk | A warning on a step: what may go wrong and what to do |
| list, point | An investigation: the question, its clues and the deductions drawn from them |

**Status.** `todo`, `active` (being worked on), `waiting` (held by someone or something else), `done`,
`deferred` (moved to a later milestone) and `replaced` (superseded by another node). Nothing is ever
deleted: a deferred or replaced node points to what took its place.

**Proof.** A node closes with evidence: a commit, a file (with an optional `#section`), or a chat message
(`chat <date>: …`) when the result lives nowhere else.

**The current node.** Where the work is now: always an open step, or none. Each Claude Code session keeps
its own, so two sessions on the same project do not pull the thread back and forth. When a node closes, the
thread moves to the next step of the same level. When a whole milestone closes, there is no current node
until you start one: the card says what closed and gives the command for the next ready step, because
which milestone comes next is your choice.

**Your confirmation.** Structural changes the agent makes on its own (a new milestone, a detour, a
deferral, a replaced step) enter marked *to confirm*. So does anything the agent was not sure of: an
operation with `"doubt": "<why>"` leaves its node to confirm, with the reason in `uncertain`, listed in the
card under *To confirm*. You approve or reject them in the viewer or in chat; the agent never confirms for
you. Confirming settles the doubt.

## What you see

- **The state card**, when a session starts, after `/clear` and after compaction: where you are, what is
  left of the open step, what comes next, detours waiting to return, open decisions and risks, the open
  work of the milestone (done steps by id only) and the other open milestones. *To sort out* lists what
  the thread holds open by mistake: a step started and left while the work went elsewhere, and anything
  still open inside a milestone that closed. History, such as replaced
  or deferred steps, stays in `.ariadne/STATE.md`. If another
  session that is still open holds the position, a line of its own says so, with the command to take your own.
- **The summary**, on each prompt, only when it changed since the last one. What you did by hand since your
  last message (confirm, reject, move, undo, from the band or the viewer) comes on a line of its own, so the
  agent never goes on with a plan you changed.
- **The band** above the prompt (needs Claude Code's hooks modules, see the README): the current step,
  what waits for your confirmation, the last outcome, and buttons such as *Open the graph*.
- **The end-of-turn check**: when a turn leaves something out of the thread (an approval in chat, a file
  written outside the project, a commit without `Thread:`), Claude is told once and records it.

## Commands

### Set up and look

| Command | Does |
|---|---|
| `init` | Makes the current folder an ariadne project (`.ariadne/`) and registers it for the shared viewer |
| `card`, `summary` | Print the state card or the summary (the hooks run them with `--hook`) |
| `band` | Prints the rows of the band as JSON (the band runs it) |
| `show <id>` | One node in full: what, why, status, proofs, comments |
| `why <id>` | How the node came about: the chain of nodes and decisions before it |
| `log [n]` | The last `n` events of the diary (`.ariadne/log.jsonl`) |
| `validate [file]` | Checks the graph's rules and that file proofs point to existing files |
| `projects` | The projects registered on this machine; those whose folder is gone are marked |
| `leave` | Marks this session as ended, so its project is no longer live (the SessionEnd hook runs it) |
| `view [--port n]` | Serves this project's viewer |
| `view --all [--port n]` | Serves every registered project, on port 8790 by default |
| `open [id] [--port n] [--browser]` | Opens the viewer, on node `id` when given (see [The viewer](#the-viewer)) |

### Plan and progress

| Command | Does |
|---|---|
| `plan <parent> "<step>"… --what "<detail>"… --ref "<approval>"` | Adds the steps of an approved plan under `parent`, in order; each `--what` goes to the step in the same position. Titles: a few words, at most 80 characters |
| `start <id>` | Makes `id` the current node |
| `pause <id>` | A step started too early goes back to todo |
| `wait <id> "<on what>"` | The step waits on someone or something; the thread moves on, `start` takes it back |
| `close <id> "<outcome>" --commit sha \| --file path \| --message text` | Closes a node with its proof; the thread moves to the next step of the same level, and to none when the milestone is finished. A step whose sub-steps are all done closes with the last of them; answered decisions and past risks alone never close it |
| `fill <id> [--what …] [--why …] [--detail …] [--title …] [--commit …] [--file …] [--message …]` | Completes a node, or adds a proof or a direction to it. It does not move the thread: on an open step outside the milestone you are in, it warns and gives the `start` command |
| `add <kind> "<title>" --what "…" [--under id] [--after a,b] [--why …] [--detail …] [--reentry id] [--id x] [--start \| --done]` | Adds one node, under where you are (or the active milestone) when `--under` is missing. A node like one still open of the same kind (same title, case and punctuation aside) updates that one instead. An id you choose may hold letters, digits, `_`, `.` and `-`, and starts with a letter, digit or `_` |

**Commits move the thread.** End a commit message with `Thread: <id>` to add the commit as proof of the
node, or `Thread: <id> done: <outcome>` to close it as well; the next step then starts. A commit on a step
that is not current makes it current first. After every Bash call a hook runs `sync`, which reads the new
commits. Recording the proof changes `.ariadne/`, so save it at once in a commit of its own
(`chore(ariadne): …`); a commit that touches only `.ariadne/` is not a proof.

### Off plan

| Command | Does |
|---|---|
| `add detour "<title>" --what "…" --start` | Unplanned work now; when it closes the thread returns to where you were, without starting a step that was not started yet |
| `defer <id> <milestone>` | Moves a step to a later milestone; the old node points to its continuation |
| `replace <id> <successor>` | A step that turned out wrong gives way to another node |

### Decisions, risks and investigations

| Command | Does |
|---|---|
| `add decision "<question>" --what "<options>" --under <id>` | A choice only you can make; put it in the `after` of the work that waits for it. It closes with your answer: `close <id> "<choice>" --message "chat <date>: …"` |
| `add risk "<risk>" --what "<what happens, what to do>" --under <step>` | A warning on a step; close it with what happened |
| `add list "<question>"` · `add point "<clue>" --under <list>` · `add point "<conclusion>" --under <list> --after <clues> --why "…"` | An investigation: clues, then deductions; `why <deduction>` rebuilds the chain |

A standing rule ("never run X", "tests: …") is neither a decision nor a risk: it belongs in CLAUDE.md
or `docs/`.

### Your corrections and comments

| Command | Does |
|---|---|
| `move <id> <parent> [--after a,b]` | "Move X under Y"; `--after ""` drops the order it had, even under the same parent |
| `undo` | Undoes your last correction, if nothing changed the node since |
| `confirm <id>` · `confirm --all` | Approves what the agent did on its own |
| `reject <id> [successor]` | Rejects it; the node stays on record, outside the plan |
| `comment <id> "<text>"` | Your question or request on a node; the card and the summary show it until it is answered |
| `answer <id> "<text>"` | The agent's reply to your comment, after it acted on it |

`move`, `undo`, `confirm`, `reject` and `comment` are always recorded as yours; any other command takes
`--by user` when it comes from you.

### Branches and history

`graph.jsonl`, `log.jsonl` and `thread.json` are committed with the code and merge by union, so a
checkout, a merge or a pull never loses a node: after one, `sync` joins what both sides knew and asks to
commit `.ariadne/`. A checkout does not rewind the thread. The branches and worktrees of one repository share a live copy of the thread
in `.git/ariadne/`; a project copied into a folder of another repository has none, so it never writes over
that repository's thread.

| Command | Does |
|---|---|
| `sync` | Reads new commits and joins the thread across checkouts and merges (the hooks run it) |
| `sync --here` | After a history rewrite that cleaned `.ariadne/`, or a graph rebuilt on purpose, makes this copy the thread |
| `sync --take` | Takes back what the live copy holds even when it is far more than this copy (more than 20 nodes and more than this copy has): `sync` holds such a copy back and asks you to choose |
| `recover <branch or commit>…` | Joins the thread as committed there into this copy: what an old rewind lost comes back |
| `relink <old path> <new>` | A file moved: every proof that pointed to it follows |
| `unlink <path>` | A file or folder gone for good: the proofs that pointed to it are dropped, and the diary says so |
| `check --clear` | Before `/clear`: what is not committed, what lives only in the chat, what lives outside the repo, and a position on a closed node or away from the last work recorded |

### Moving in and out

| Command | Does |
|---|---|
| `migrate [--as n=decision\|risk\|pointer\|drop,…]` | Previews how a hand-written STATE.md and LOG.md become nodes; writes nothing. `--as` fixes the guessed kind of item `n` |
| `migrate --apply [--as …]` | Applies it: new nodes enter to confirm, the old files move to `.ariadne/archive/` |
| `migrate --undo` | Goes back to before the migration |
| `dedupe` | Proposes, numbered, the groups of nodes of one kind whose titles read the same (case, accents, punctuation and spacing aside): the survivor (the one furthest along, then the oldest) and the nodes it replaces; milestones too. Also counts the top-level nodes with no milestone, suggesting one when the log says exactly one was open when they were added. Writes nothing |
| `dedupe --apply [1,3,…]` | Replaces the duplicates by their survivor, as yours, and moves their children under it: all groups, or only the numbered ones. All or nothing; no node is deleted |
| `export` | Writes STATE.md and LOG.md from the thread once, to hand over or to leave ariadne |
| `export --always` · `export --off` | Keeps them in step with every change, for teammates who don't use ariadne, or stops |
| `doctor` | Lists hooks, skills, rules and notes that still read or write STATE.md or LOG.md, with what to change; it edits nothing |

Never over a hand-written file: `export` refuses to overwrite a STATE.md it did not generate.

## The viewer

`ariadne open` registers the project and opens it on the shared viewer at `http://127.0.0.1:8790/`,
starting the server when it is down. With Chrome, Chromium or Edge installed it opens as a window of its
own, without tabs; `--browser` uses the default browser instead. It falls back to the project's own viewer
for a temporary folder, with `--port`, or when another server holds port 8790.

- **The index** (`/`) has one card per registered project: its milestone and current step, how many
  nodes wait for your confirmation, the last change. A click opens the project at `/p/<id>/`.
- **Tabs** above the bar, on the shared viewer: one per project you work on, to switch with a click. A
  project has a tab while a Claude Code session is open in it (the dot), or once you opened it here (it
  stays, in this browser, until you close it with its x); the number is what waits for your confirmation,
  and *+* goes to the index. Drag a tab out of the bar to open its project in a window of its own,
  without tabs.
- **The project's name** is always in the bar, next to the logo, and first in the tab's title. On the
  shared viewer it is a menu to switch project or go back to the index.
- **Views:** Graph, Timeline (the diary by day), List (every node by kind) and *To confirm*, where you
  approve or reject what the agent did on its own, one by one or all at once.
- **Levels:** *Milestones*, *Where I am* (the containers of the current node, open) and *Everything*.
- **Hidden steps.** A level shows a few steps at a time around where you are; the others collapse into
  markers such as *4 hidden above*, and *show* opens the level in full. A hidden step linked to a shown one
  beyond its neighbour stays in view, small, so every arrow starts at the step it really comes from.
- **Arrows:** solid for a written `after`, dotted for the plan's order when none is written, red for the
  thread that led to the current node, dashed for detours.
  A detour also has a dotted amber arrow from the step it left from (its *Returns to*), at every level of
  nesting; when that step is inside a closed container, the arrow starts at the container.
- **The panel** of a node: what, why, status, proofs (files open in your editor), history, links, and a
  box for your comments.
- **Drafts:** what you type in the comment box is kept in this browser, per project and node, until you
  send it: close the panel, change view or reload and it is still there. *Drafts (n)* appears next to
  *To confirm* while any wait; each draft opens its node, and has *Send*, or *Send all* sends them in graph
  order. A draft the server refuses stays, with the reason.
  In the comment box, Cmd+Enter (macOS) or Ctrl+Enter sends; Enter alone starts a new line.
- **Clicks:** a step answers only inside its drawn box, and an open container only on its heading: the arrows,
  their anchors and the body of a container let the click through, and a drag there moves the view.
- **Keys:** arrows move between steps, Enter opens or closes a container, `/` searches, Esc closes the panel.
- **Settings** (the gear): theme, language and the level the page opens at.
- **Address:** `?view=graph|timeline|list`, `?level=milestones|path|all`, `?select=<id>`, `?lang=en|it`, `?detached` (no tabs).

The page reads `.ariadne/` every few seconds, so it follows the work as it happens. It loads React and
ELK from a CDN: it needs the network. The servers listen on 127.0.0.1 only, and your acts from the page
need a token the server put in it.

## The MCP tools

The plugin starts an MCP server, so the agent records without `ariadne` commands in the chat: each call
shows as one line, such as `ariadne - done (MCP)`, and answers with one sentence, such as
`closed m1.1 Write code: Code written.; started m1.2 Test code`.

| Tool | What it records |
|---|---|
| `where` | Nothing: it lists the position and every open node, so the agent updates instead of duplicating |
| `plan` | A plan you approved, with your words as proof |
| `start` | A step it starts |
| `done` | A step, decision or detour closed, with its outcome and the file or your words as proof |
| `add` | A step, decision, risk, detour, list, point or milestone the plan does not have yet |
| `change` | A pause, a wait, a deferral, a replacement, a direction you gave, a file attached |
| `correct` | Your own corrections (move, undo, confirm, reject), recorded as yours |
| `answer` | Its answer to your open comments on a node |
| `show` | Nothing: it shows a node in full, or with `why` the chain that led to it |
| `check` | Nothing: before `/clear` it lists what the thread would lose |

## The hooks

The plugin declares six hooks. They do nothing in a folder without `.ariadne/`, nor inside a subagent (the hook input carries `agent_id`) or in a session whose folder is under `.claude/worktrees/`: only the orchestrating session keeps the thread.

| When | Runs | You get |
|---|---|---|
| Session start, `/clear`, compaction | `sync`, `card --hook` | The state card, with a line when a newer ariadne waits in the marketplace; the project is registered |
| Each prompt | `sync`, `summary --hook` | The summary, when it changed; the session counts as open |
| Before each Bash call | `hooks/guard.mjs` | An `ariadne` command that an MCP tool does (plan, start, close, add, fill, show, why, check --clear…) is refused with the tool to use; `init`, `migrate`, `open`, `recover`, `sync`, a deduction's `--after`, tests and git pass |
| After each Bash call | `sync --hook` | Commits with `Thread:` recorded in every repository the command worked in (its folder, `cd`, `git -C`); a reminder to save `.ariadne/` |
| End of turn | `check --hook` | What the turn left out of the thread, handed back to the session once |
| Session end | `leave --hook` | The project is no longer live through this session |

They never block Claude Code but for that refusal: on any failure they stay quiet and exit cleanly. That holds after an update too: a session keeps the hooks it started with, and a command or option the new version lacks exits cleanly when called with `--hook`.

## Files and settings

| Where | What |
|---|---|
| `.ariadne/graph.jsonl`, `log.jsonl`, `thread.json` | The thread: commit them with your code |
| `.ariadne/STATE.md` | One line per node, generated for search; out of git |
| `.ariadne/sessions.json`, `local.json` | Each session's current node, this machine's viewer port; out of git |
| `.ariadne/config.json` | `{ "lang": "en" }` or `"it"` pins the language for the project |
| `~/.ariadne/projects.json` | The projects registered on this machine and their open Claude Code sessions (`ARIADNE_HOME` moves it) |

Languages: English and Italian, from `.ariadne/config.json`, else your system's locale (the browser's for
the viewer), else English. Write titles and outcomes in the language your project uses for its notes.

A file proof under your home folder is saved as `~/…`, so the graph does not carry your user name; the
other folder names still show, so check them before you publish a repository.
