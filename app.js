// domino — client logic

const STORAGE_KEY = 'domino_state';

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      return {
        activeSeat: saved.activeSeat || 'white',
        logs: saved.logs || { white: [], black: [] },
        generating: false,
      };
    }
  } catch {}
  return { activeSeat: 'white', logs: { white: [], black: [] }, generating: false };
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    activeSeat: state.activeSeat,
    logs: state.logs,
  }));
}

const state = loadState();

// --- DOM refs ---
const $ = (sel) => document.querySelector(sel);
const board        = $('#board');
const whitePane    = $('#white-pane');
const blackPane    = $('#black-pane');
const whiteLog     = $('#white-log');
const blackLog     = $('#black-log');
const composer     = $('#composer');
const promptInput  = $('#prompt-input');
const playBtn      = $('#play-btn');
const turnBtn      = $('#turn-btn');
const turnLabel    = $('#turn-label');
const clearBtn     = $('#clear-btn');
const settingsBtn  = $('#settings-btn');
const seatLabel    = $('#seat-label');
const moveCount    = $('#move-count');
const setupDialog  = $('#setup-dialog');
const setupForm    = $('#setup-form');
const apiKeyInput  = $('#api-key-input');
const modelInput   = $('#model-input');
const setupError   = $('#setup-error');
const setupBtn     = $('#setup-btn');

// --- Rendering ---

function renderLogs() {
  whiteLog.innerHTML = '';
  blackLog.innerHTML = '';

  for (const seat of ['white', 'black']) {
    const container = seat === 'white' ? whiteLog : blackLog;
    state.logs[seat].forEach((move, i) => {
      const el = document.createElement('div');
      el.className = 'move committed';
      el.innerHTML = `
        <div class="move-number">${i + 1}</div>
        <div class="move-prompt">${esc(move.prompt)}</div>
        <div class="move-response">${esc(move.response)}</div>
      `;
      container.appendChild(el);
    });
  }

  // Auto-scroll both logs to bottom
  whiteLog.scrollTop = whiteLog.scrollHeight;
  blackLog.scrollTop = blackLog.scrollHeight;
}

function renderSeatState() {
  const active = state.activeSeat;
  const inactive = active === 'white' ? 'black' : 'white';

  board.setAttribute('data-active', active);
  whitePane.classList.toggle('active', active === 'white');
  whitePane.classList.toggle('inactive', active !== 'white');
  blackPane.classList.toggle('active', active === 'black');
  blackPane.classList.toggle('inactive', active !== 'black');

  const activeName = active.charAt(0).toUpperCase() + active.slice(1);
  seatLabel.textContent = activeName;
  seatLabel.className = `seat-indicator ${active}`;
  turnLabel.textContent = `${activeName}'s move`;

  const totalMoves = state.logs.white.length + state.logs.black.length;
  moveCount.textContent = totalMoves > 0 ? `${totalMoves} move${totalMoves !== 1 ? 's' : ''}` : '';

  turnBtn.disabled = state.generating;
}

function render() {
  renderLogs();
  renderSeatState();
}

function esc(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML.replace(/\n/g, '<br>');
}

// --- Actions ---

async function playMove() {
  const prompt = promptInput.value.trim();
  if (!prompt || state.generating) return;

  state.generating = true;
  playBtn.disabled = true;
  playBtn.textContent = 'Generating...';
  promptInput.disabled = true;
  turnBtn.disabled = true;

  try {
    const res = await fetch('/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seat: state.activeSeat,
        prompt,
        logs: state.logs,
      }),
    });

    const data = await res.json();

    if (!res.ok) {
      alert(data.error || 'Request failed');
      return;
    }

    state.logs[state.activeSeat].push({
      prompt,
      response: data.response,
      ts: Date.now(),
    });

    promptInput.value = '';
    saveState();
    render();
  } catch (e) {
    alert('Network error: ' + e.message);
  } finally {
    state.generating = false;
    playBtn.disabled = false;
    playBtn.textContent = 'Play move';
    promptInput.disabled = false;
    turnBtn.disabled = false;
  }
}

function turnBoard() {
  if (state.generating) return;

  // Animate the turn
  board.classList.add('turning');
  turnBtn.disabled = true;

  setTimeout(() => {
    state.activeSeat = state.activeSeat === 'white' ? 'black' : 'white';
    saveState();
    render();
    board.classList.remove('turning');
    promptInput.value = '';
    promptInput.focus();
  }, 600);
}

function clearBoard() {
  if (state.logs.white.length === 0 && state.logs.black.length === 0) return;
  if (!confirm('Clear the entire board and start a new game? This cannot be undone.')) return;

  state.logs = { white: [], black: [] };
  state.activeSeat = 'white';
  promptInput.value = '';
  saveState();
  render();
}

// --- Export ---

function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function interleave() {
  // Merge both logs into chronological order
  const all = [];
  for (const seat of ['white', 'black']) {
    state.logs[seat].forEach(m => all.push({ seat, ...m }));
  }
  all.sort((a, b) => a.ts - b.ts);
  return all;
}

function exportMarkdown() {
  const moves = interleave();
  if (moves.length === 0) return;

  const ts = new Date().toISOString().slice(0, 10);
  let md = `# domino -- ${ts}\n\n`;

  moves.forEach((m, i) => {
    const label = m.seat.charAt(0).toUpperCase() + m.seat.slice(1);
    md += `## ${label} -- Move ${i + 1}\n\n`;
    md += `*${m.prompt}*\n\n`;
    md += `${m.response}\n\n---\n\n`;
  });

  download(`domino-${ts}.md`, md.trimEnd() + '\n', 'text/markdown');
}

function exportJSON() {
  const moves = interleave();
  if (moves.length === 0) return;

  const ts = new Date().toISOString().slice(0, 10);
  const data = {
    exported: new Date().toISOString(),
    moves,
    logs: state.logs,
  };

  download(`domino-${ts}.json`, JSON.stringify(data, null, 2) + '\n', 'application/json');
}

// --- Setup dialog ---

async function checkStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    if (!data.configured) {
      setupDialog.classList.remove('hidden');
      if (data.model) modelInput.value = data.model;
    } else {
      setupDialog.classList.add('hidden');
      render();
      promptInput.focus();
    }
  } catch {
    setupDialog.classList.remove('hidden');
  }
}

async function submitSetup(e) {
  e.preventDefault();
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) return;

  setupBtn.disabled = true;
  setupBtn.textContent = 'Saving...';
  setupError.textContent = '';

  try {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey,
        model: modelInput.value.trim() || undefined,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      setupError.textContent = data.error || 'Failed to save';
      return;
    }

    setupDialog.classList.add('hidden');
    render();
    promptInput.focus();
  } catch (e) {
    setupError.textContent = 'Network error: ' + e.message;
  } finally {
    setupBtn.disabled = false;
    setupBtn.textContent = 'Save & Start';
  }
}

// --- Event binding ---

playBtn.addEventListener('click', playMove);
turnBtn.addEventListener('click', turnBoard);
$('#export-md-btn').addEventListener('click', exportMarkdown);
$('#export-json-btn').addEventListener('click', exportJSON);
clearBtn.addEventListener('click', clearBoard);
settingsBtn.addEventListener('click', () => {
  setupError.textContent = '';
  apiKeyInput.value = '';
  setupDialog.classList.remove('hidden');
  apiKeyInput.focus();
});
setupForm.addEventListener('submit', submitSetup);

promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    playMove();
  }
});

// --- Init ---
checkStatus();
