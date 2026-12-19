# ariadne-thread

UI a grafo che traccia un processo multi-step (ricerca → … → deploy, o debugging):
nodi con stato, rami, posizione corrente, contesto su hover/click.

- Visione e requisiti: `docs/vision.md`. Piano di M3: `docs/implementazione.md`. Specifica:
  `docs/ux/allineamento/specifica.md` (brief R1–R26 in `brief.md`).
- Destinato alla community: codice, README e docs pubblici vanno in inglese quando si
  passa all'implementazione; le note di lavoro in `docs/` possono restare in italiano.

## Il filo (dogfooding, R24)

`ariadne` = `node bin/ariadne.mjs`. Dove sei, da dove vieni e cosa viene dopo stanno in `.ariadne/`, non in
STATE.md o LOG.md scritti a mano: `handoff` qui non serve. All'avvio arriva da sola la scheda di stato;
a ogni prompt il riassunto, solo se è cambiato. Non frenare il lavoro per il grafo: traccia quello che fai già.

Solo tool MCP del plugin (`where`, `plan`, `start`, `done`, `add`, `change`, `correct`, `answer`, `show`,
`check`): una riga in chat per modifica. Mai `ariadne` in Bash per ciò che fa un tool (un hook lo nega);
CLI solo per ciò che non ha tool (`init`, `migrate`, `doctor`, `recover`, `sync`, `open`, `--after` di una
deduzione). Tool assenti → dillo e chiedi `/reload-plugins`. Keeper rimosso: nessun hook registra al posto tuo.

- **Riprendere dopo `/clear`:** leggi la scheda; per il resto cerca in `.ariadne/STATE.md` (una riga
  per nodo, generata), poi `show` con `why` solo sui nodi che servono.
- **Commit:** ogni messaggio porta `Thread: <id>` del nodo su cui lavori; l'ultimo di un passo
  `Thread: <id> done: <esito in una riga>`. Un hook registra la prova e passa al passo successivo.
- **Piano approvato:** `plan` con `under`, `steps` (`title` di poche parole, oltre 80 caratteri rifiutato;
  spiegazione in `what`) e `approved` = `chat <data>: <cosa hai approvato>`.
- **Fuori piano** (deviazione, cosa temporanea, rinvio): `add` `detour` con `start` (rientra da solo dove
  eri; chiudila con `done`), `change` `defer`/`replace`/`pause` (un passo avviato troppo presto torna da
  fare). Entrano subito; la persona le conferma quando vuole.
- **Ragionamento da investigatore** (quando la persona lo chiede): una `list` per l'indagine, un
  `point` per indizio, una deduzione `ariadne add point … --after <indizi> --why "…"` (il tool non ha
  `after`); un'ipotesi smentita → `change` `replace` con l'indizio che la smentisce. `show` con `why` ricostruisce la catena.
- Le correzioni della persona («sposta X sotto Y», «annulla», «approvo tutto») →
  `correct` con `move`, `undo`, `confirm` (`all`). Mai modificare `.ariadne/` a mano.

## Documentazione sempre aggiornata

- Modifica al comportamento (comando, opzione, hook, viewer, file in `.ariadne/`) → nello stesso commit aggiorna
  ciò che la descrive: `README.md`, `docs/guide.md`, `docs/architecture.md`, commenti del codice toccato.
- Prima del commit: `rg` del nome vecchio (comando, opzione, file) in README e `docs/` → zero risultati superati.
- Commenti: dicono cosa fa il codice e perché; niente id di passi, requisiti (`R14`), date della chat né
  rimandi a documenti di lavoro in italiano: la provenienza sta nel filo e nei commit.
- Documenti pubblici in inglese, rivisti con `clear-reasoning` quando cambia una sezione intera.

## Note operative

- Verifica: `node --test src/*.test.mjs bin/*.test.mjs hooks/*.test.mjs scripts/ariadne/*.test.mjs viewer/*.test.mjs eval/*.test.mjs mcp/*.test.mjs` · `node bin/ariadne.mjs validate` ·
  `scripts/plugin-test.sh` (plugin: validazione e test della mod sui soli file tracciati).
- **Rilascio:** su `main` solo con `scripts/release.sh <x.y.z>`, mai merge a mano. Codice del plugin su `main` senza
  versione nuova non arriva a nessuna installazione. Lo bloccano l'hook `pre-push` (`git config core.hooksPath
  .githooks`, una volta per clone) e la CI (`scripts/ariadne/release-check.mjs`).
- `docs/process-trace.md` è congelato; i nodi storici puntano alle sue sezioni e ai commit di allora.
- Prototipi da far provare: pulsanti con nomi e una riga di guida; aprirli con `open`, non con
  `human-review`. UI del grafo nel terminale bocciata. Viewer: `ariadne view`, porta 8790
  (8765 occupata), dopo modifiche Cmd+Shift+R.
- Screenshot: `uv run --with playwright`, `executable_path` sul Chromium in
  `~/Library/Caches/ms-playwright/chromium_headless_shell-1243/`.
- Spike della mod fuori dal repo: archiviato in `~/.claude/dev-mods-archive/ariadne-spike/` (il plugin vivo è la radice del repo: `.claude-plugin/`, `hooks/`, `types/`, `tests/`)
  (`claude plugin test`); API delle mod in early access, verifiche aperte in `m2.7`.
- Push solo su richiesta; PR nessuna per scelta dell'utente.
