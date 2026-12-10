---
name: ariadne
description: Keep the ariadne thread of a project — the graph in .ariadne/ that says where the work is, where it came from and what comes next. Use in any project that has an .ariadne/ folder, or when a session starts with an ariadne state card, whenever you plan work the user approved, commit, start or finish a step, go off plan (a detour, a deferral, a replaced step), resume after /clear, or the user corrects the graph ("move X under Y", "undo", "approve all"). Also use when the user asks to set up ariadne in a project.
---

# Keeping the thread

The graph in `.ariadne/` is the project's memory across sessions: where you are, where you came from,
what comes next. A hook shows its state card when a session starts and a short summary on each prompt
when it changed. Your job is to record the work you already do, as you do it. Tracking must never slow
the work down: one call at the moment something happens, no more.

**Work with the thread only through the ariadne MCP tools** (`where`, `plan`, `start`, `done`, `add`,
`change`, `correct`, `answer`, `show`, `check`): each answers in one line the user can read at a glance.
Never run `ariadne` in Bash for what a tool does: its output fills the chat, and a hook refuses it. The
command stays for what has no tool (`init`, `migrate`, `doctor`, `recover`, `sync`, `open`, a deduction's
`--after`) and for the user in the terminal. If the tools are missing, say so and ask the user to run
`/reload-plugins`. Never edit `.ariadne/` by hand: a hand edit can break the graph silently.

Every `add` answers with the id it gave the new node: use that id, don't guess one.
Write titles, `what` and outcomes in the language the project sets for its docs or notes in CLAUDE.md
or AGENTS.md: the graph lives in git, and teammates read it like the rest of the repo. When the project
sets none, use the language the user speaks with you: the graph is theirs to read.
A title is a few words, like a box label; the explanation goes in `what`. Titles over 80 characters are refused.

## Set up

No `.ariadne/` folder yet and the user wants the thread: run `ariadne init`. The graph starts with the
first milestone (`add` with kind `milestone` and `start`) and its plan.

A hand-written STATE.md or LOG.md in the root (init says so) moves into the thread, or there are two
sources of truth. `ariadne migrate` prints the preview and writes nothing: read each numbered open
item and fix the guessed kind with `--as <n>=decision|risk|pointer|drop` (a standing rule is a
`pointer`, work already planned elsewhere is `drop`). Then `ariadne migrate --apply --as …`: every
new node enters to confirm, the files move into `.ariadne/archive/`. Tell the user what moved, that
they confirm it in the viewer, and that `ariadne migrate --undo` goes back. Move the pointers and
the other sections the preview lists into CLAUDE.md or `docs/`, then run `ariadne doctor`.

## Resume after /clear

Read the state card first, then `where` for every open node. For anything else, grep
`.ariadne/STATE.md` (one line per node, generated), then `show` with `why` only for the nodes you need.
Don't read the whole graph.

## While you work

Record only what the user decided, approved or asked for, and the work you start and finish. A question
you asked and the user has not answered yet is not a decision; a milestone is opened only when the user
asks for a new goal. Before adding a decision, a risk or a detour, call `where`: if it is already open,
update that one (`change` with `note`, or `done`) instead of adding it again.

The test of the thread: the user can `/clear` at any moment and the next session needs nothing from
you. Commits are recorded by a hook; what is decided in chat is recorded only if you do it, there and
then. When the user asks whether they can `/clear`, call `check`: it lists what is not
committed, what lives only in the chat and what lives outside the repo. At the end of a turn a hook may
hand you back what the thread missed (an approval, a file outside the project, a commit without
`Thread:`): record it, or say in one line why there is nothing to record.

- **A plan the user approved:** `plan` with `under`, the `steps` in order (a `title` and a `what` each)
  and `approved`, where the user agreed (`chat <date>: "<their words>"`). Without an approval, don't plan.
  Under the current step the plan becomes its sub-steps and its first step starts; when the user wants
  other work done first, plan and `start` that work, then plan the rest.
- **Commits:** every commit message carries `Thread: <id>` for the node you work on; the last commit of
  a step carries `Thread: <id> done: <outcome in one line>`. A hook records the commit as proof, closes
  the step and starts the next one. A commit on a step that is not the current one makes it current
  first: the thread goes where the work is, so name the step you really worked on. Put `Thread:` in the
  message's last paragraph, where git looks for trailers.
- **Branches:** the graph is versioned with each branch, but a checkout does not rewind it: after
  `checkout`, `switch`, `merge` or `pull` the hook joins in what the other branches and the merge's two
  sides knew (`.ariadne/.gitattributes` merges the files by union), then asks you to commit `.ariadne/`.
  An older copy comes back only when the user asks: `ariadne recover <branch or commit>`. After a history
  rewrite that cleaned `.ariadne/`, `ariadne sync --here` makes the clean copy the thread.
- **`.ariadne/` goes into git with the work.** Stage it with every commit. Recording the proof changes
  the graph after the commit, so the hook then asks you to save it: commit `.ariadne/` at once, on its
  own (`chore(ariadne): …` with the `Thread:` the hook names). That commit is no proof and asks nothing more.
- **Decided in chat, recorded at once,** in the same turn the user says it:
  - next steps the user agrees to: `plan`, even in the middle of a step. A step started too early goes
    back among the todo ones with `change` `pause`;
  - a step that waits on someone or something else (a team, an answer, a scheduled run): `change`
    `wait` with what it waits on; it stays open, is never the current step, and `start` takes it back;
  - a direction that shapes the work ("no names", "less technical", "fix X before Y"): `change` `note`
    on the step it shapes;
  - a result saved outside the repo, or not committed yet: `change` `file` as soon as the file exists.
- **Work with no commit** (research, a decision, a document): `done` with the `outcome` and the `file`
  where it lives; `said` only when it lives nowhere else.
- **Off plan,** recorded at once, the user confirms later:
  - something unplanned you must do now: `add` a `detour` with `start`; it closes like any step and
    the thread returns to where you were;
  - a step pushed to a later milestone: `change` `defer` to it; a step that turned out wrong: `change`
    `replace` with its successor.
- **Open questions and risks,** instead of an "open decisions" note:
  - a choice only the user can make: `add` a `decision` with the options in `what`. It is never
    started; it closes with the user's answer: `done` with `said`;
  - something that may go wrong while a step is open: `add` a `risk`; close it with what happened;
  - a standing rule or command ("never run X", "tests: …") is neither: it goes in CLAUDE.md or `docs/`.

## Investigator reasoning (when the user asks for it)

One `add` of kind `list` for the investigation, one `point` under it per clue, and a deduction
`ariadne add point "<conclusion>" --what "…" --under <list> --after <clue>,<clue> --why "…"`
(the tool has no `after`). A hypothesis the evidence disproves: `change` `replace` with the clue that
disproves it. `show` with `why` on the deduction rebuilds the chain.

## The user's corrections

"Move X under Y", "undo", "approve all", "no, not that" → `correct` with `move`, `undo`, `confirm`
(`all`) or `reject`. These are the user's own acts, recorded as theirs: never on your own initiative.

The user can also comment on a node from the viewer: the card and the prompt summary show "Comments
to read". Read the node and its diff, change what the comment asks or explain why not, then
`answer` with the `id` and `text`, what you did or why; the comment stays open until you answer.

## Look

`show` gives a node in full (with `why`, the chain that led to it). `ariadne open [id]` opens the graph
in the browser for the user; `ariadne` alone lists every command.
