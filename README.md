<p><img src="assets/logo-wordmark.svg" alt="ariadne" width="260"></p>

Ariadne's thread for long work with Claude Code. As you research, design, build and debug, a graph
of the steps grows in your project, and every session starts knowing where you are, where you came
from and what comes next — even after `/clear`.

- **A state card** when a session starts, and a short summary on each prompt when it changed.
- **A band above the prompt:** the current step, what waits for your confirmation, the last outcome.
- **A viewer in the browser:** the whole graph, a timeline and a list, with why each step exists.
- **No extra work:** Claude records steps as it goes; a commit that names its step in a `Thread:` line is the proof of that step.

## Install

You need [Claude Code](https://code.claude.com) and [Node.js](https://nodejs.org) 20 or later.
At the Claude Code prompt:

```
/plugin install ariadne --marketplace DanieleAngioni97/ariadne-thread
```

Answer `y` to add the marketplace, pick a scope, then, in each project you want to follow:

```
/ariadne:init
```

That's all. The plugin stays silent in projects without `/ariadne:init`.

**Updates.** Auto-update is off for a marketplace you add yourself. Turn it on once, in `/plugin` →
*Marketplaces* → `ariadne-thread` → *Enable auto-update*, or in `~/.claude/settings.json`:

```json
"extraKnownMarketplaces": {
  "ariadne-thread": {
    "source": { "source": "github", "repo": "DanieleAngioni97/ariadne-thread" },
    "autoUpdate": true
  }
}
```

If you set `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` (or `DISABLE_AUTOUPDATER`), it turns plugin
updates off too; add `"FORCE_AUTOUPDATE_PLUGINS": "1"` to the same `env` block to keep them. When a newer
version waits in the marketplace than the one running, the card at the start of a session says so.
`/ariadne:init` does not write these settings: whether a project's collaborators update is their choice.

**The band** above the prompt runs on Claude Code's hooks modules, still in early access and off by
default. To turn them on, add this to `~/.claude/settings.json` and restart Claude Code:

```json
"env": { "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1" }
```

Without it, the state card, the summaries, the commit hook and the viewer work all the same;
`/ariadne:init` reminds you when the flag is missing.

## Try it in two minutes

1. In a project, run `/ariadne:init` and ask Claude for a plan: "plan how to add X, in three steps".
2. Say "ok, go with that plan": Claude records the steps and starts the first one.
3. Let it work and commit: each commit with a `Thread:` line is the proof of a step, and the thread
   moves on by itself.
4. Say "open the graph": the viewer opens in a window of its own, with every project you follow.
5. Run `/clear`: the next session starts from the state card, knowing where you were.

## What you can say

Work as usual and talk in plain words; Claude runs the commands.

| You say | Claude runs |
| --- | --- |
| "ok, go with that plan" | `ariadne plan <parent> "<step>"… --what "<detail>"… --ref "chat <date>: …"` |
| "fix CI first" | `ariadne add detour "…" --start` (it returns where you were) |
| "I'll decide where to host it later" | `ariadne add decision "Where to host?" --what "…"` (shown in the card until you answer) |
| "careful, the keys expire" | `ariadne add risk "Keys expire" --what "…" --under <step>` |
| "not that one yet, it comes later" | `ariadne pause <id>` |
| "move X under Y", "undo", "approve all" | `ariadne move X Y`, `ariadne undo`, `ariadne confirm --all` |
| "open the graph" | `ariadne open` |
| "why are we doing this?" | `ariadne why <id>` |
| "move my STATE.md and LOG.md into the thread" | `ariadne migrate`, then `ariadne migrate --apply` |
| "the graph is full of repeated nodes" | `ariadne dedupe`, then `ariadne dedupe --apply` (or `--apply 1,3` for some groups) |
| "can I /clear now?" | `ariadne check --clear` |

Everything lives in `.ariadne/` in your project: commit it with your code.

The agent records on the thread what you decide and what it does, as it happens, through the plugin's
MCP tools: one short line in the chat per change, never a diff. The commits it makes are recorded by a hook.

## Does it work?

We tested whether an agent resuming work with ariadne does as well as with handwritten handoff
notes. Each of 12 synthetic projects existed in two identical copies, one with notes, one with ariadne.
Claude Sonnet answered six questions about each project and was then told "resume the work"; every
project ran twice per copy.

- **Answers:** not worse than with notes, the hypothesis fixed in advance: 98.6% against 96.5% of
  144 answers correct.
- **Resuming:** the first edit landed in the open step in 24 runs out of 24 with ariadne, 14 with notes
  (20 with a looser criterion decided afterwards). This was observed, not a pre-registered test.
- **Cost:** about the same; the 5% saving is not significant.

Limits: synthetic projects, one model, and the test was built by the author. Method, pre-registration
and full results are in [`docs/valutazione/`](docs/valutazione/) (in Italian).

## Learn more

- [User guide](docs/guide.md): concepts, every command, the viewer, hooks, branches, migration and export.
- [Architecture](docs/architecture.md): the files, the modules and how a change flows through them.
- [Evaluation](docs/valutazione/) (in Italian): the method and full results of the test above.

## Status

Early. The band uses Claude Code's hooks modules, still in early access (see [Install](#install) to turn them on).

## Language

ariadne speaks English or Italian, from your system's locale (and your browser's, for the viewer);
anything else falls back to English. To pin a language for a project, put `{ "lang": "en" }` or
`{ "lang": "it" }` in `.ariadne/config.json`.

## Develop

```sh
git clone https://github.com/DanieleAngioni97/ariadne-thread && cd ariadne-thread
node --test src/*.test.mjs bin/*.test.mjs hooks/*.test.mjs scripts/ariadne/*.test.mjs viewer/*.test.mjs eval/*.test.mjs mcp/*.test.mjs   # CLI, hooks, viewer, MCP tools
scripts/plugin-test.sh   # plugin validation and band tests
```

To run your working copy as the plugin, add the folder as a marketplace (`/plugin marketplace add ./`)
and install `ariadne` from it: the plugin is then read from the folder, and `/reload-plugins` picks
up your edits.

## License

[MIT](LICENSE)
