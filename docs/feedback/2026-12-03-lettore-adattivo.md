# Feedback dal progetto lettore-adattivo (2026-12-03)

Commenti lasciati dall'utente nel visualizzatore sul grafo di `~/Sviluppo/Personal/lettore-adattivo`, con ariadne 0.5.1. Riguardano lo strumento, non il lettore. Raccolti qui per farne un piano unico, invece di correggerli uno alla volta.

Per ognuno: il testo dell'utente, il contesto preso dal grafo del lettore (`.ariadne/` di quel repo) e cosa ne segue per ariadne. Le note «cosa ne segue» sono una prima lettura, da verificare sul codice.

## 1. Stato delle milestone

### 1.1 Milestone con tutti i passi fatti, ma ancora «todo» (m4)

- **Commento**: «Questo è stato fatto o è ancora aperto?» e «il bug è stato non riconoscere correttamente che la milestone era effettivamente chiusa».
- **Contesto**: m4 «Rifiniture del lettore» è `todo`; i suoi cinque passi m4.1–m4.5 sono tutti `done`. Le milestone successive (m5, m6, m7, m8) sono andate avanti, quindi m4 sembra dimenticata.
- **Cosa ne segue**: la chiusura automatica del genitore (quella che il hook fa con «tutti i N sotto-passi fatti») qui non è scattata, forse perché m4 non era mai stata `active`. Da capire il caso, e almeno segnalarlo in `ariadne doctor` o nella scheda: «milestone con tutti i passi fatti ma non chiusa».

### 1.2 Milestone chiusa con punti ancora aperti (m5)

- **Commento**: «Capire come mai è stata chiusa la milestone anche con task aperti dentro, che sono stati correttamente segnalati ma mi ero dimenticato completamente. Va capito come bisogna gestire queste cose».
- **Contesto**: m5 «Passaggi tra brani adattivi» è `done`. Sotto ha tre `point` ancora `todo`, nati dalla review del branch: m5.3 «Deck che sfuma riusato da un nuovo passaggio», m5.4 «Conversione WAV dentro la coda delle azioni», m5.5 «Nomi delle sezioni letti a ogni /api/brani».
- **Cosa ne segue**: alla chiusura di una milestone, i figli aperti che non sono passi (punti, rischi) vanno trattati in modo esplicito. Opzioni: chiedere all'agente di spostarli (`defer`) o chiuderli con un esito; tenerli in vista nella scheda come «aperti in una milestone chiusa»; vietare la chiusura finché restano aperti.

### 1.3 Passo rimasto «active» dopo che il lavoro è passato altrove (m6.2)

- **Commento**: «Questo è ancora in corso?»
- **Contesto**: m6.2 «Piano dell'analisi e dell'editor» è `active` dal 2026-12-01. Il lavoro è diventato la milestone m8 «Analisi ritmica ed editor della scheda» (m8.1–m8.3 fatte), ma nessuno ha chiuso o sostituito m6.2.
- **Cosa ne segue**: manca un segnale per un passo `active` da molto tempo, mentre il thread lavora su un'altra milestone. Va valutato anche come dire «questo passo è proseguito come la milestone X» (`replace` verso una milestone?).

## 2. Deviazioni

### 2.1 Deviazioni non collegate al punto da cui sono partite (m6.4, m6.8)

- **Commenti**: su m6.4, «Da dove sono partite queste deviazioni? bisogna connetterle da che punto sono partite, altrimenti non riusciamo a collegarle all'origine. Va bene anche fare un macrotask che comprende più deviazioni». Su m6.8, «Questo era collegato a qualcosa? sembra sconnesso dal flow della milestone».
- **Contesto**: nei dati il legame c'è. `ariadne show m6.4` dice «Rientra in: m6.2»; `ariadne show m6.8` dice «Rientra in: m6.4», cioè è una deviazione dentro una deviazione. Nel visualizzatore il legame non si vede.
- **Cosa ne segue**: il visualizzatore deve disegnare l'origine di una deviazione (freccia o raggruppamento verso il passo da cui parte), anche a più livelli. L'utente accetta anche un nodo che raccoglie più deviazioni.

## 3. Commenti nel visualizzatore

### 3.1 Commento perso chiudendo il riquadro (m5.3)

- **Commento**: «stavo scrivendo un commento, poi ho chiuso sperando che rimanesse salvato ma è sparito». Non va inviato da solo, ma va salvato come bozza, con un elenco delle bozze da completare e inviare, anche tutte insieme.
- **Cosa ne segue**: bozze dei commenti salvate (anche solo nel browser), elenco delle bozze visibile, invio singolo o in blocco.

### 3.2 Invio con la tastiera (m5.3)

- **Commento**: «con ctrl invio o command invio deve inviare il commento».

### 3.3 Stato di consegna del commento (m5.3)

- **Commento**: segnare sul commento, come le spunte di WhatsApp, se è ancora da leggere per l'agente, se l'agente l'ha preso in carico e se è stato consegnato dove serve per essere corretto più avanti.
- **Cosa ne segue**: almeno tre stati visibili: inviato, letto dall'agente (`ariadne answer`), inoltrato (per esempio a questo repo, vedi §5).

### 3.4 Clic che prende il box sbagliato (m5)

- **Commento**: «Stavo cercando di cliccare la milestone, ma il box per il click mi prendeva il box del task che sta sotto, anche se cliccavo fuori dal suo box visivamente».
- **Cosa ne segue**: l'area di clic di un nodo esce dal suo disegno e copre quello sopra. Da controllare l'ordine e la dimensione delle aree di clic nel visualizzatore.

## 4. Risposte già date nel grafo del lettore

Il 2026-12-03 l'agente del lettore ha risposto con `ariadne answer` a m6.2, m6.4 e m6.8, spiegando lo stato di quei nodi. I commenti su m4, m5 e m5.3 restano aperti finché non si decide come inoltrarli (§5).

## 5. Richiesta: inoltrare i commenti ad ariadne

- **Richiesta dell'utente** (commento su m4 e chat del 2026-12-03): i commenti sullo strumento vanno mandati sempre nel repo di ariadne, con il loro contesto, per raccoglierli e risolverli poi con un piano unico.
- **Il punto delicato**: un commento nel visualizzatore può riguardare il progetto («questo è ancora in corso?») o lo strumento («il clic prende il box sbagliato»), e a volte entrambi (m4: lo stato del lettore e un bug di ariadne). Solo i commenti sullo strumento vanno inoltrati, e senza portare fuori dal progetto contenuti che non servono.
- **Da decidere**:
  1. chi classifica il commento (l'utente con una spunta «per ariadne», l'agente con conferma dell'utente, o entrambi);
  2. dove arriva (un file in `docs/feedback/` come questo, una issue, un altro formato);
  3. quanto contesto del progetto si porta con sé (nodo e stato sì; codice e dati del progetto no, salvo richiesta);
  4. come il commento originale mostra di essere stato inoltrato (§3.3).
