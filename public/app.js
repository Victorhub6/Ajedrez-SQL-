const GLYPHS = {
  k: '♚\uFE0E', q: '♛\uFE0E', r: '♜\uFE0E', b: '♝\uFE0E', n: '♞\uFE0E', p: '♟\uFE0E',
};

const rawRoom = window.location.pathname.split('/sala/')[1]?.split('/')[0] || 'DEMO1';
const roomId = rawRoom.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20) || 'DEMO1';

let playerId = localStorage.getItem('sqlchess_pid');
if (!playerId) {
  playerId = (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now());
  localStorage.setItem('sqlchess_pid', playerId);
}

let myRole = 'spectator';
let seenMoves = 0;
const socket = io();

const roomInfo = document.getElementById('room-info');
const statusBar = document.getElementById('status-bar');
const boardEl = document.getElementById('board');
const outputEl = document.getElementById('output');
const formEl = document.getElementById('sql-form');
const inputEl = document.getElementById('sql-input');

function appendLine(text, cls) {
  const div = document.createElement('div');
  div.className = cls;
  div.textContent = text;
  outputEl.appendChild(div);
  outputEl.scrollTop = outputEl.scrollHeight;
}

function renderBoard(board) {
  boardEl.innerHTML = '';
  const files = 'abcdefgh';

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const rowIdx = myRole === 'b' ? 7 - r : r;
      const colIdx = myRole === 'b' ? 7 - c : c;
      const cell = board[rowIdx][colIdx];

      const sq = document.createElement('div');
      sq.className = `square ${(rowIdx + colIdx) % 2 === 0 ? 'light' : 'dark'}`;

      if (cell) {
        const piece = document.createElement('span');
        piece.className = `piece-${cell.color}`;
        piece.textContent = GLYPHS[cell.type];
        sq.appendChild(piece);
      }

      const coord = document.createElement('span');
      coord.className = 'coord';
      coord.textContent = `${files[colIdx]}${8 - rowIdx}`;
      sq.appendChild(coord);

      boardEl.appendChild(sq);
    }
  }
}

socket.emit('join_room', { roomId, playerId });

socket.on('assigned_role', ({ role }) => {
  myRole = role;
  const label = role === 'w' ? 'Blancas' : role === 'b' ? 'Negras' : 'Espectador (solo SELECT)';
  roomInfo.textContent = `Sala ${roomId} · Rol: ${label}`;
});

socket.on('room_state', (state) => {
  statusBar.textContent = `${state.status} · (B: ${state.players.w ? '✓' : '…'} | N: ${state.players.b ? '✓' : '…'})`;
  renderBoard(state.board);

  if (state.historyCount === 0) {
    if (seenMoves > 0) appendLine('Partida reiniciada.', 'log-ok');
    seenMoves = 0;
    return;
  }

  if (state.historyCount > seenMoves) {
    const missing = state.historyCount - seenMoves;
    const toShow = state.history.slice(Math.max(0, state.history.length - missing));
    toShow.forEach((m) => {
      appendLine(`[${m.color}] ${m.sql}  →  ${m.san}`, 'log-move');
    });
    seenMoves = state.historyCount;
  }
});

socket.on('sql_feedback', ({ ok, message }) => {
  appendLine(message, ok ? 'log-ok' : 'log-err');
});

socket.on('sql_table', ({ columns, rows, query }) => {
  appendLine(`> ${query} (${rows.length} filas)`, 'log-ok');
  const table = document.createElement('table');
  const thead = document.createElement('tr');
  columns.forEach((col) => {
    const th = document.createElement('th');
    th.textContent = col;
    thead.appendChild(th);
  });
  table.appendChild(thead);

  rows.forEach((row) => {
    const tr = document.createElement('tr');
    columns.forEach((col) => {
      const td = document.createElement('td');
      td.textContent = row[col];
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });
  outputEl.appendChild(table);
  outputEl.scrollTop = outputEl.scrollHeight;
});

formEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const query = inputEl.value.trim();
  if (!query) return;
  socket.emit('execute_sql', { roomId, playerId, query });
  inputEl.value = '';
});

document.getElementById('copy-link').addEventListener('click', () => {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(window.location.href)
      .then(() => appendLine('Enlace de sala copiado.', 'log-ok'))
      .catch(() => appendLine(`Copia manualmente: ${window.location.href}`, 'log-err'));
  } else {
    appendLine(`Copia manualmente: ${window.location.href}`, 'log-err');
  }
});

document.getElementById('reset-btn').addEventListener('click', () => {
  socket.emit('reset_game', { roomId, playerId });
});
