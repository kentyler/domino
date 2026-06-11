# domino

A two-seat board for thinking. White and Black, side by side, append-only. You compose a move into the active seat (with LLM help), commit it, then turn the board and answer from the other side.

The point: externalize a dialectic you would otherwise hold in your own head. Instead of generating a thought and silently policing it with a counter-thought, commit the thought as White, turn the board, and answer it as Black. The interface holds the tension so you don't have to.

## Run

```
node server.js
```

Open http://localhost:3000. On first run, enter your Anthropic API key in the setup dialog. The key is saved to `config.json` (server-side only, never sent to the browser).

Requires Node 18+. Zero npm dependencies.

## Redistribute

Ship the folder **without** `config.json`. Each recipient's first run prompts for their own API key.

## Per-seat prompts

Edit `config.json` to give each seat a substantive stance:

```json
{
  "seats": {
    "white": { "systemPrompt": "You argue that X..." },
    "black": { "systemPrompt": "You argue that Y..." }
  }
}
```

Set `systemPrompt` to `null` for the structural default (partisan opposition without a specific position).

A `model` field per seat is a clean future extension — the single-seat-per-call structure already supports it.

## Known limitation

This form does **not** solve the model's tendency to smooth toward agreement. With one model behind both seats, the opposition is partly performed. It is built to change the *human's* experience — moving you from sole internal monitor to seated player — and that benefit is largely independent of the model's smoothing.

Genuine, non-performed opposition would require partisan seat constitutions plus, ideally, a **physically different model per seat** (different weights, not just different temperature). The per-seat config and the single-seat-per-call architecture leave clean seams for that upgrade.
