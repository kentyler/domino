# domino -- Build Brief

## 0. How to use this document

This is an implementation brief, not a finished codebase. Build the project at:

```
%USERPROFILE%\Desktop\domino
```

Create that folder if it does not exist and put everything there. Read **Section 2 (Design rationale)** and **Section 3 (Anti-features)** before writing any code. They are not flavor text -- they define what the application is *for*, and several "obvious improvements" would silently destroy its purpose. When in doubt, prefer the literal design over a more convenient one.

---

## 1. What domino is

A two-seat board for thinking. There are two seats, **White** and **Black**. The screen shows two append-only logs side by side: White's moves on one side, Black's on the other. A move is a prompt/response pair. The human occupies one seat at a time, composes a move (with LLM help) into the active seat's log, then explicitly **turns the board** to switch seats and answer from the other side.

The point is to externalize a dialectic the human would otherwise hold in their own head. Instead of generating a thought and silently policing it with a counter-thought (expensive, ego-defended, fatiguing), the human commits the thought as White, turns the board, and answers it as Black. The interface holds the tension so the human doesn't have to.

(The name fits: two halves to each tile, played in a line, each new tile having to match the open end -- voice answering counter-voice, append-only.)

---

## 2. Design rationale -- read before coding

These are the reasons behind the rules in Section 3. Internalize them so you don't optimize them away.

1. **The human must stay a player, not become a reader.** The entire benefit is that the human *makes the moves and turns the board themselves*. If the application plays both seats automatically and hands the human a finished back-and-forth to read, the human relaxes into passive spectating. That is the failure mode, not the feature. Every move and every turn is initiated by an explicit human action.

2. **The model answers; it does not reconcile.** When generating a move for the active seat, the model reads the *other* seat's log as a standing opposition it must respond to and push against -- not as material to blend into a balanced synthesis. Language models are trained toward the agreeable middle; left to themselves they will smooth the two seats into agreement. We cannot fully fix that with one model (that needs partisan personas and, ideally, different model weights per seat -- see Section 8, future work), but we can refuse to *help* it smooth: never ask one generation to hold both sides at once, and constitute each seat as a partisan.

3. **Append-only is inviolable.** A committed move cannot be edited or deleted. This is what makes the prior move a fact the next seat has to answer rather than something the human can quietly revise into agreement. Without this, the board-turn is theater.

4. **The turn is a discrete, deliberate act.** Switching seats is a button the human presses, with a visible state change. It should feel like physically rotating a board -- a small ceremony, not an incidental UI transition.

5. **Multiple consecutive moves from the same seat are allowed.** Strict alternation is not enforced. The human may play several moves from one seat before turning. This is a deliberate design choice left open for experimentation -- the human decides the rhythm.

---

## 3. Anti-features -- do NOT build these

- **No "synthesize," "merge," "summarize both sides," or "resolve" button.** Reaching a tidy synthesis is the human's job to earn through play, if at all -- not a feature. Offering it is the reconciliation tropism wearing a UI.
- **No auto-play.** Do not generate the opposing seat's response automatically when the board turns. The human must initiate each move.
- **No editing or deleting committed moves.** Past log entries are immutable. A "clear board / new game" action that wipes *everything* and starts fresh is fine; editing individual past moves is not.
- **No single generation that writes both seats.** Each LLM call produces a move for exactly one seat.
- **No hidden "helpfulness" in the seat prompts.** Do not add instructions that make a seat "balanced," "fair to the other view," or "open-minded." The seats are partisans by design.

---

## 4. Stack and redistribution

**Stack: zero-dependency Node.js** (Node 18+, which has global `fetch` and a built-in `http` server). Rationale:

- Claude Code already requires Node, so the runtime is present on this machine.
- Zero npm dependencies means redistribution is "copy the folder, run `node server.js`" with no `npm install` and no `node_modules` to ship.
- The API key stays **server-side** (read from `config.json`), never exposed in client JavaScript.

The key requirement: **the LLM API key must not be hardcoded.** It is captured from the user via a first-run dialog and written to `config.json`. When redistributing, ship *without* `config.json` (or with a keyless `config.example.json`); each recipient's first run prompts them for their own key. A **Settings** button in the UI allows reopening the config dialog at any time to fix or change the key.

---

## 5. File structure

```
domino/
  server.js          # zero-dep Node http server: static files + 3 API endpoints
  index.html         # the board UI (two panes, turn control, setup dialog)
  app.js             # client logic: state, append-only logs, turn, calls to /api/move
  styles.css         # see Section 9 for aesthetic intent
  config.json        # created at first run; gitignored; holds key + model + seats
  config.example.json# shipped template, no key
  INSTRUCTIONS.md    # this file
  README.md          # run + redistribute instructions
  .gitignore         # must include config.json
```

---

## 6. Behavioral spec

### State model (client)
- `logs`: `{ white: Move[], black: Move[] }` where `Move = { prompt: string, response: string, ts: number }`.
- `activeSeat`: `"white" | "black"`.
- Committed moves are never mutated. Appends only.
- **State persists in `localStorage`** under the key `domino_state`. Refreshing the page restores the active seat and all move logs. "New game" clears both the in-memory state and `localStorage`.

### The loop
1. Human is in the active seat. They type an intent/prompt for this seat and click **Play move** (or press Enter).
2. Client POSTs to `/api/move` with `{ seat, prompt, logs }`.
3. Server constructs a partisan, opposition-answering request (Section 7) and calls the LLM.
4. Response is returned and **immediately committed** -- appended to the active log, immutably. There is no separate review/commit step; "Play move" generates and commits in one action.
5. Human clicks **Turn the board** -- `activeSeat` flips; visible state change; the now-active seat's composer becomes available.
6. Repeat. The other seat's last committed move is the open end the new move must answer.

### Visual indicators of active seat
The UI provides multiple redundant signals for whose move it is:
- **Active pane header** gets a colored top-border (gold for White, slate for Black) and bolder text; the inactive pane is dimmed.
- **Composer border** tints to match the active seat's color.
- **Header badge** shows "White" or "Black" with matching background.
- **Turn label** next to the Turn button reads "White's move" or "Black's move".

### Layout
The page is a fixed `100vh` flexbox column: header, board (flex-grows, scrolls internally), composer (pinned at bottom). The composer is always visible regardless of log length. Each pane's log scrolls independently.

---

## 7. The LLM request -- the heart of it

Each call generates a move for **one** seat. Use the Anthropic Messages API (`POST https://api.anthropic.com/v1/messages`, headers `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json`). Model comes from config.

**System prompt (per seat, structural partisan default).** Parameterize `SEAT` and `OPPONENT`:

```
You are playing the {SEAT} seat of a two-seat board called domino.
Your task is to advance the {SEAT} seat's line of thought as forcefully and
honestly as you can. Treat the {OPPONENT} seat's moves as a standing challenge
you must answer and press against -- find where they are weakest and respond there.

You are a partisan of this seat. Do NOT seek agreement, balance, synthesis, or a
middle ground. Do NOT soften your line to accommodate the other seat. If you feel
yourself drifting toward the other seat's position or toward a tidy reconciliation,
that drift is the failure you are here to resist: hold your line and answer the
challenge instead.

Build on this seat's own prior moves as a committed line of argument. You may
sharpen or extend the seat's position, but you may not abandon it.
```

The owner can override these per-seat prompts in `config.json` under `seats.white.systemPrompt` / `seats.black.systemPrompt` to give each seat a substantive stance; the structural default above is the fallback when `systemPrompt` is `null`.

**Messages.** A single `user` message with labeled sections, plus the system prompt:

```
[YOUR SEAT'S LINE SO FAR -- {SEAT}]
{the active seat's committed moves, prompt+response, in order; or "None yet."}

[THE OPPOSING SEAT'S MOVES -- {OPPONENT} -- answer these, do not reconcile with them]
{the other seat's committed moves, in order; or "None yet -- open the line."}

[THE CURRENT INSTRUCTION FROM THE PLAYER OF {SEAT}]
{the human's prompt for this move}

Produce {SEAT}'s next move: answer the opposing seat where it is weakest and
advance your own line. Do not summarize both sides. Do not propose a synthesis.
```

Keep `max_tokens` configurable (default 1024). Return only the model's text to the client.

---

## 8. Config and first-run dialog

`config.json` shape:

```json
{
  "apiKey": "",
  "model": "claude-sonnet-4-6",
  "maxTokens": 1024,
  "seats": {
    "white": { "systemPrompt": null },
    "black": { "systemPrompt": null }
  }
}
```

(`systemPrompt: null` uses the structural default from Section 7.)

**First-run flow:**
- On startup, server checks for `config.json` with a non-empty `apiKey`.
- If missing/empty, the served page shows a **setup dialog** (modal over the board): a field for the API key, an optional model field, a Save button.
- Save POSTs to `/api/config`; the server writes `config.json` and reloads it into memory. The dialog closes and the board becomes usable.
- The key is never sent back to the client after being saved. `/api/move` reads the key server-side.
- A **Settings** button in the composer bar reopens the setup dialog at any time, allowing the user to change the API key or model without editing files.

Endpoints:
- `GET /` and static assets.
- `POST /api/config` -- `{ apiKey, model? }` -- writes config.json, returns `{ ok: true }`.
- `GET /api/status` -- `{ configured: boolean, model: string }` (no key) so the client knows whether to show the dialog.
- `POST /api/move` -- `{ seat, prompt, logs }` -- returns `{ response: string }` or an error.

---

## 9. Aesthetic intent

Direction: quiet, paper-and-ink, game-board calm -- not a chat app, not a dashboard. Two panes that read as the two halves of a board. The active seat is clearly lit (with a colored top-border on its header); the inactive seat is dimmed and not editable. The **Turn the board** action should have a deliberate, slightly ceremonial transition (a fade), because the turn is the core gesture. Committed moves look settled and final. Avoid anything that visually invites merging the two columns.

---

## 10. Export

The board provides two export formats, available via buttons in the composer bar:

- **Export .md** -- Chronological interleave of all moves across both seats. Each move is a headed section (`## White -- Move 1`, `## Black -- Move 2`, etc.) with the human's prompt in italics and the model's response as body text. Filename: `domino-YYYY-MM-DD.md`.
- **Export .json** -- Structured data containing both a chronological `moves` array (each entry with `seat`, `prompt`, `response`, `ts`) and the per-seat `logs` object. Filename: `domino-YYYY-MM-DD.json`.

Both formats are client-side downloads (Blob + object URL). No server endpoint needed.

---

## 11. Acceptance criteria

Functional:
- [ ] Fresh clone with no `config.json` shows the setup dialog; entering a key makes the board work; restarting reads the saved key without re-prompting.
- [ ] Settings button reopens the config dialog to allow fixing or changing the API key.
- [ ] A move generates only for the active seat; the inactive seat cannot be composed into.
- [ ] "Play move" generates and commits in one step (no separate review/commit).
- [ ] Committed moves cannot be edited or deleted.
- [ ] "Turn the board" flips the active seat with a visible state change; the human must press it.
- [ ] Multiple consecutive moves from the same seat are allowed (alternation is not enforced).
- [ ] Refreshing the page restores the game state (logs + active seat) from localStorage.
- [ ] "New game" clears localStorage and resets to empty White-active state.
- [ ] The API key never appears in any client-side response or page source.
- [ ] Removing `config.json` and restarting cleanly returns to first-run state (redistribution check).
- [ ] The composer is always visible at the bottom of the viewport; logs scroll internally.
- [ ] Active seat is indicated by: pane header color/weight, composer border tint, header badge, and "X's move" label next to the Turn button.
- [ ] Export .md produces a chronological markdown file and triggers a download.
- [ ] Export .json produces a structured JSON file and triggers a download.

Design-fidelity (equally important):
- [ ] There is no synthesize/merge/resolve feature anywhere.
- [ ] The opposing seat's moves are never auto-generated; the human initiates every move.
- [ ] The seat system prompts contain no "be balanced / be fair / be open-minded" language.
- [ ] A single LLM call never writes for both seats.

---

## 12. Known limitation to record in the README

This simple form does **not** solve the model's tendency to smooth toward agreement; with one model behind both seats, the opposition is partly performed. It is built to change the *human's* experience of the work -- moving them from sole internal monitor to seated player -- and that benefit is largely independent of the model's smoothing. Genuine, non-performed opposition would require partisan seat constitutions plus, ideally, a **physically different model per seat** (different weights, not just different temperature). Leave clean seams for that: the per-seat config and the single-seat-per-call structure already allow a future `model` field per seat. Note this explicitly in the README so the limitation is honest and the upgrade path is visible.
