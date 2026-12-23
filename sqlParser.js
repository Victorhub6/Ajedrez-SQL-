const PIECE_MAP = {
  peon: 'p', peones: 'p',
  torre: 'r', torres: 'r',
  caballo: 'n', caballos: 'n',
  alfil: 'b', alfiles: 'b',
  reina: 'q', dama: 'q', reinas: 'q', damas: 'q',
  rey: 'k', reyes: 'k',
};

const TYPE_TO_SPANISH = {
  p: 'peon', r: 'torre', n: 'caballo', b: 'alfil', q: 'reina', k: 'rey',
};

const COLOR_MAP = {
  blancas: 'w', blanca: 'w', blanco: 'w', w: 'w',
  negras: 'b', negra: 'b', negro: 'b', b: 'b',
};

function normalize(str) {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function parseWhere(whereStr) {
  const filters = {};
  const parts = whereStr.split(/\s+AND\s+/i);

  for (const part of parts) {
    const m = part.trim().match(/^(\w+)\s*=\s*'?([a-z0-9]+)'?$/i);
    if (!m) return { error: `ERROR 400: Condición WHERE no válida -> "${part.trim()}"` };

    const key = m[1].toLowerCase();
    const val = m[2].toLowerCase();

    if (key === 'posicion') {
      if (!/^[a-h][1-8]$/.test(val)) {
        return { error: `ERROR 400: Casilla inválida "${val}". Usa de a1 a h8.` };
      }
      filters.posicion = val;
    } else if (key === 'color') {
      if (!COLOR_MAP[val]) {
        return { error: `ERROR 400: Color inválido "${val}". Usa 'blancas' o 'negras'.` };
      }
      filters.color = COLOR_MAP[val];
    } else if (key === 'tipo') {
      if (!PIECE_MAP[val]) {
        return { error: `ERROR 400: Tipo de pieza desconocido "${val}".` };
      }
      filters.tipo = PIECE_MAP[val];
    } else {
      return { error: `ERROR 400: Columna desconocida "${key}". Usa posicion, tipo o color.` };
    }
  }
  return { filters };
}

function parseSQL(rawInput) {
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    return { error: 'ERROR 400: Consulta vacía.' };
  }

  const noSemi = rawInput.trim().replace(/;\s*$/, '');
  if (noSemi.includes(';')) {
    return { error: 'ERROR 403: No se permiten consultas encadenadas con ";". Buen intento.' };
  }

  const clean = normalize(noSemi).replace(/\s+/g, ' ').trim();

  if (/^delete\b/.test(clean)) {
    return { error: 'PERMISSION DENIED: No puedes borrar piezas con DELETE. Captúralas con UPDATE.' };
  }
  if (/\b(drop|truncate|alter|insert|create|grant|revoke|attach|pragma)\b/.test(clean)) {
    return { error: 'PERMISSION DENIED: El árbitro te observa. Esa sentencia está prohibida.' };
  }

  const selectMatch = clean.match(/^select\s+(.+?)\s+from\s+([a-z]+)(?:\s+where\s+(.+))?$/);
  if (selectMatch) {
    const table = selectMatch[2];
    if (table !== 'piezas' && !PIECE_MAP[table]) {
      return { error: `ERROR 404: La tabla "${table}" no existe. Usa piezas, peon, torre, caballo, alfil, reina o rey.` };
    }

    const allowedCols = ['posicion', 'tipo', 'color'];
    const rawCols = selectMatch[1].trim();
    let columns = allowedCols;
    if (rawCols !== '*') {
      columns = rawCols.split(',').map((c) => c.trim());
      for (const col of columns) {
        if (!allowedCols.includes(col)) {
          return { error: `ERROR 400: Columna inválida "${col}". Usa *, posicion, tipo o color.` };
        }
      }
    }

    let filters = {};
    if (selectMatch[3]) {
      const parsed = parseWhere(selectMatch[3]);
      if (parsed.error) return parsed;
      filters = parsed.filters;
    }

    if (table !== 'piezas') {
      if (filters.tipo && filters.tipo !== PIECE_MAP[table]) {
        return { error: `ERROR 409: Conflicto entre la tabla "${table}" y WHERE tipo = ...` };
      }
      filters.tipo = PIECE_MAP[table];
    }

    return { action: 'SELECT', columns, filters };
  }

  const updateMatch = clean.match(
    /^update\s+([a-z]+)\s+set\s+posicion\s*=\s*'?([a-h][1-8])'?(?:\s*,\s*promocion\s*=\s*'?([a-z]+)'?)?\s+where\s+(.+)$/
  );
  if (updateMatch) {
    const table = updateMatch[1];
    if (table !== 'piezas' && !PIECE_MAP[table]) {
      return { error: `ERROR 404: La tabla "${table}" no existe.` };
    }
    if (table !== 'piezas') {
      return { error: "ERROR 400: UPDATE solo se permite sobre la tabla 'piezas'." };
    }

    const to = updateMatch[2];
    let promotion = 'q';
    if (updateMatch[3]) {
      const p = PIECE_MAP[updateMatch[3]];
      if (!p || !['q', 'r', 'b', 'n'].includes(p)) {
        return { error: `ERROR 400: Promoción inválida "${updateMatch[3]}".` };
      }
      promotion = p;
    }

    const parsed = parseWhere(updateMatch[4]);
    if (parsed.error) return parsed;
    const { filters } = parsed;

    if (!filters.posicion) {
      return { error: "ERROR 400: Falta la casilla de origen en WHERE (ej: WHERE posicion = 'e2')." };
    }

    return {
      action: 'UPDATE',
      from: filters.posicion,
      to,
      expectedType: filters.tipo || null,
      expectedColor: filters.color || null,
      promotion,
    };
  }

  return {
    error: "ERROR 400: Sintaxis no reconocida. Ej: UPDATE piezas SET posicion = 'e4' WHERE posicion = 'e2'",
  };
}

module.exports = { parseSQL, TYPE_TO_SPANISH };
