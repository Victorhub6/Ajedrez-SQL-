const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Chess } = require('chess.js');
const { parseSQL, TYPE_TO_SPANISH } = require('./sqlParser');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const rooms = new Map();

function normalizeRoomId(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
}

function getOrCreateRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      game: new Chess(),
      players: { w: null, b: null },
      history: [],
    });
  }
  return rooms.get(roomId);
}

function getGameStatus(game) {
  if (game.isCheckmate()) {
    return `Jaque mate. Ganan ${game.turn() === 'w' ? 'negras' : 'blancas'}.`;
  }
  if (game.isDraw()) return 'Tablas.';
  if (game.isCheck()) {
    return `¡Jaque al rey de ${game.turn() === 'w' ? 'blancas' : 'negras'}!`;
  }
  return `Turno de ${game.turn() === 'w' ? 'blancas' : 'negras'}`;
}

function getRoomState(room) {
  return {
    board: room.game.board(),
    turn: room.game.turn(),
    status: getGameStatus(room.game),
    gameOver: room.game.isGameOver(),
    players: { w: Boolean(room.players.w), b: Boolean(room.players.b) },
    history: room.history.slice(-25),
    historyCount: room.history.length,
  };
}

function boardToRows(game) {
  const rows = [];
  for (const rank of game.board()) {
    for (const cell of rank) {
      if (cell) {
        rows.push({
          posicion: cell.square,
          tipo: TYPE_TO_SPANISH[cell.type],
          tipoCode: cell.type,
          color: cell.color === 'w' ? 'blancas' : 'negras',
          colorCode: cell.color,
        });
      }
    }
  }
  return rows;
}

function getRole(room, playerId) {
  if (room.players.w === playerId) return 'w';
  if (room.players.b === playerId) return 'b';
  return 'spectator';
}

app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  res.redirect(`/sala/${code}`);
});

app.get('/sala/:roomId', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

io.on('connection', (socket) => {
  socket.on('join_room', ({ roomId, playerId }) => {
    const cleanRoom = normalizeRoomId(roomId);
    if (!cleanRoom || !playerId) return;

    const room = getOrCreateRoom(cleanRoom);
    socket.join(cleanRoom);

    let role = getRole(room, playerId);
    if (role === 'spectator') {
      if (!room.players.w) {
        room.players.w = playerId;
        role = 'w';
      } else if (!room.players.b) {
        room.players.b = playerId;
        role = 'b';
      }
    }

    socket.emit('assigned_role', { role, roomId: cleanRoom });
    io.to(cleanRoom).emit('room_state', getRoomState(room));
  });

  socket.on('execute_sql', ({ roomId, playerId, query }) => {
    const cleanRoom = normalizeRoomId(roomId);
    const room = rooms.get(cleanRoom);
    if (!room) return;

    const parsed = parseSQL(query);
    if (parsed.error) {
      socket.emit('sql_feedback', { ok: false, message: parsed.error, query });
      return;
    }

    if (parsed.action === 'SELECT') {
      const { filters, columns } = parsed;
      const rows = boardToRows(room.game)
        .filter((r) => (!filters.posicion || r.posicion === filters.posicion))
        .filter((r) => (!filters.tipo || r.tipoCode === filters.tipo))
        .filter((r) => (!filters.color || r.colorCode === filters.color))
        .map((r) => {
          const out = {};
          for (const col of columns) out[col] = r[col];
          return out;
        });

      socket.emit('sql_table', { columns, rows, query });
      return;
    }

    const role = getRole(room, playerId);
    if (role === 'spectator') {
      socket.emit('sql_feedback', {
        ok: false,
        message: 'ERROR 403: Estás en modo espectador (solo lectura / SELECT).',
        query,
      });
      return;
    }

    if (room.game.turn() !== role) {
      socket.emit('sql_feedback', {
        ok: false,
        message: `ERROR 409: No es tu turno. Juegan ${room.game.turn() === 'w' ? 'blancas' : 'negras'}.`,
        query,
      });
      return;
    }

    const piece = room.game.get(parsed.from);
    if (!piece) {
      socket.emit('sql_feedback', {
        ok: false,
        message: `ERROR 404: No hay ninguna pieza en '${parsed.from}'.`,
        query,
      });
      return;
    }
    if (piece.color !== role || (parsed.expectedColor && piece.color !== parsed.expectedColor)) {
      socket.emit('sql_feedback', {
        ok: false,
        message: `ERROR 403: La pieza en '${parsed.from}' no te pertenece.`,
        query,
      });
      return;
    }
    if (parsed.expectedType && piece.type !== parsed.expectedType) {
      socket.emit('sql_feedback', {
        ok: false,
        message: `ERROR 409: En '${parsed.from}' hay un '${TYPE_TO_SPANISH[piece.type]}', no un '${TYPE_TO_SPANISH[parsed.expectedType]}'.`,
        query,
      });
      return;
    }

    let move = null;
    try {
      move = room.game.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion });
    } catch {
      move = null;
    }

    if (!move) {
      socket.emit('sql_feedback', {
        ok: false,
        message: `ROLLBACK: Movimiento ilegal (${parsed.from} → ${parsed.to}).`,
        query,
      });
      return;
    }

    room.history.push({
      color: role === 'w' ? 'Blancas' : 'Negras',
      sql: query.trim(),
      san: move.san,
    });

    io.to(cleanRoom).emit('room_state', getRoomState(room));
    socket.emit('sql_feedback', {
      ok: true,
      message: `COMMIT OK (1 row affected): ${move.san}`,
      query,
    });
  });

  socket.on('reset_game', ({ roomId, playerId }) => {
    const cleanRoom = normalizeRoomId(roomId);
    const room = rooms.get(cleanRoom);
    if (!room) return;
    if (getRole(room, playerId) === 'spectator') return;

    room.game.reset();
    room.history = [];
    io.to(cleanRoom).emit('room_state', getRoomState(room));
  });
});

server.listen(PORT, () => {
  console.log(`Ajedrez SQL escuchando en http://localhost:${PORT}`);
});
