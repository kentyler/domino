const http = require('http');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const PORT = process.env.PORT || 3000;

const MIME = {
  '.html': 'text/html',
  '.js':   'text/javascript',
  '.css':  'text/css',
  '.json': 'application/json',
};

const DEFAULT_SYSTEM_PROMPT = (seat, opponent) => `You are playing the ${seat} seat of a two-seat board called domino.
Your task is to advance the ${seat} seat's line of thought as forcefully and
honestly as you can. Treat the ${opponent} seat's moves as a standing challenge
you must answer and press against -- find where they are weakest and respond there.

You are a partisan of this seat. Do NOT seek agreement, balance, synthesis, or a
middle ground. Do NOT soften your line to accommodate the other seat. If you feel
yourself drifting toward the other seat's position or toward a tidy reconciliation,
that drift is the failure you are here to resist: hold your line and answer the
challenge instead.

Build on this seat's own prior moves as a committed line of argument. You may
sharpen or extend the seat's position, but you may not abandon it.`;

// --- Config ---

function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

function isConfigured(cfg) {
  return cfg && typeof cfg.apiKey === 'string' && cfg.apiKey.length > 0;
}

// --- Request helpers ---

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

// --- LLM call ---

async function callLLM(config, seat, prompt, logs) {
  const opponent = seat === 'white' ? 'black' : 'white';
  const seatLabel = seat.charAt(0).toUpperCase() + seat.slice(1);
  const oppLabel = opponent.charAt(0).toUpperCase() + opponent.slice(1);

  // Per-seat system prompt or structural default
  const sysPrompt =
    (config.seats && config.seats[seat] && config.seats[seat].systemPrompt) ||
    DEFAULT_SYSTEM_PROMPT(seatLabel, oppLabel);

  // Format the seat's own line
  const ownMoves = (logs[seat] || []).map((m, i) =>
    `Move ${i + 1}:\nPlayer's instruction: ${m.prompt}\n${seatLabel}'s response: ${m.response}`
  ).join('\n\n');

  // Format the opposing seat's moves
  const oppMoves = (logs[opponent] || []).map((m, i) =>
    `Move ${i + 1}:\nPlayer's instruction: ${m.prompt}\n${oppLabel}'s response: ${m.response}`
  ).join('\n\n');

  const userMessage = `[YOUR SEAT'S LINE SO FAR -- ${seatLabel}]
${ownMoves || 'None yet.'}

[THE OPPOSING SEAT'S MOVES -- ${oppLabel} -- answer these, do not reconcile with them]
${oppMoves || 'None yet -- open the line.'}

[THE CURRENT INSTRUCTION FROM THE PLAYER OF ${seatLabel}]
${prompt}

Produce ${seatLabel}'s next move: answer the opposing seat where it is weakest and advance your own line. Do not summarize both sides. Do not propose a synthesis.`;

  const body = JSON.stringify({
    model: config.model || 'claude-sonnet-4-6',
    max_tokens: config.maxTokens || 1024,
    system: sysPrompt,
    messages: [{ role: 'user', content: userMessage }],
  });

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body,
  });

  const data = await res.json();

  if (!res.ok) {
    const msg = data.error?.message || JSON.stringify(data);
    throw new Error(`Anthropic API ${res.status}: ${msg}`);
  }

  // Extract text from content blocks
  const text = (data.content || [])
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('');

  return text;
}

// --- Server ---

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const method = req.method;

  // API routes
  if (url.pathname === '/api/status' && method === 'GET') {
    const cfg = loadConfig();
    return json(res, 200, {
      configured: !!isConfigured(cfg),
      model: cfg?.model || 'claude-sonnet-4-6',
    });
  }

  if (url.pathname === '/api/config' && method === 'POST') {
    try {
      const body = await readBody(req);
      if (!body.apiKey || typeof body.apiKey !== 'string' || !body.apiKey.trim()) {
        return json(res, 400, { error: 'apiKey is required' });
      }
      const existing = loadConfig() || {};
      const cfg = {
        apiKey: body.apiKey.trim(),
        model: (body.model || existing.model || 'claude-sonnet-4-6').trim(),
        maxTokens: existing.maxTokens || 1024,
        seats: existing.seats || {
          white: { systemPrompt: null },
          black: { systemPrompt: null },
        },
      };
      saveConfig(cfg);
      return json(res, 200, { ok: true });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (url.pathname === '/api/move' && method === 'POST') {
    const cfg = loadConfig();
    if (!isConfigured(cfg)) {
      return json(res, 403, { error: 'Not configured. Enter your API key first.' });
    }
    try {
      const body = await readBody(req);
      if (!body.seat || !body.prompt) {
        return json(res, 400, { error: 'seat and prompt are required' });
      }
      if (body.seat !== 'white' && body.seat !== 'black') {
        return json(res, 400, { error: 'seat must be "white" or "black"' });
      }
      const response = await callLLM(cfg, body.seat, body.prompt, body.logs || { white: [], black: [] });
      return json(res, 200, { response });
    } catch (e) {
      return json(res, 502, { error: e.message });
    }
  }

  // Static files
  let filePath = url.pathname === '/' ? '/index.html' : url.pathname;
  filePath = path.join(__dirname, filePath);

  // Prevent directory traversal
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  try {
    const data = fs.readFileSync(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`domino listening on http://localhost:${PORT}`);
});
