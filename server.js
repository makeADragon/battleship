'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomInt, randomUUID } = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const BOARD_SIZE = 10;
const MAX_BODY_SIZE = 64 * 1024;
const PUBLIC_DIR = path.join(__dirname, 'public');

const FLEET = Object.freeze([
  Object.freeze({ name: 'carrier', label: '항공모함', size: 5 }),
  Object.freeze({ name: 'battleship', label: '전함', size: 4 }),
  Object.freeze({ name: 'cruiser', label: '순양함', size: 3 }),
  Object.freeze({ name: 'submarine', label: '잠수함', size: 3 }),
  Object.freeze({ name: 'destroyer', label: '구축함', size: 2 }),
]);
const FLEET_BY_NAME = new Map(FLEET.map((ship) => [ship.name, ship]));
const games = new Map();

function coordinateKey(row, col) {
  return `${row},${col}`;
}

function coordinateFromKey(value) {
  const [row, col] = value.split(',').map(Number);
  return { row, col };
}

function isCoordinate(row, col) {
  return Number.isInteger(row)
    && Number.isInteger(col)
    && row >= 0
    && row < BOARD_SIZE
    && col >= 0
    && col < BOARD_SIZE;
}

function makeShip(definition, cells) {
  return {
    name: definition.name,
    label: definition.label,
    size: definition.size,
    cells,
    hits: new Set(),
  };
}

function createRandomFleet() {
  const occupied = new Set();
  const ships = [];

  for (const definition of FLEET) {
    let placed = false;

    for (let attempt = 0; attempt < 2_000 && !placed; attempt += 1) {
      const horizontal = randomInt(0, 2) === 0;
      const maxRow = horizontal ? BOARD_SIZE - 1 : BOARD_SIZE - definition.size;
      const maxCol = horizontal ? BOARD_SIZE - definition.size : BOARD_SIZE - 1;
      const row = randomInt(0, maxRow + 1);
      const col = randomInt(0, maxCol + 1);
      const cells = Array.from({ length: definition.size }, (_, index) => ({
        row: row + (horizontal ? 0 : index),
        col: col + (horizontal ? index : 0),
      }));

      if (cells.some((cell) => occupied.has(coordinateKey(cell.row, cell.col)))) {
        continue;
      }

      cells.forEach((cell) => occupied.add(coordinateKey(cell.row, cell.col)));
      ships.push(makeShip(definition, cells));
      placed = true;
    }

    if (!placed) {
      throw new Error('컴퓨터 함대를 배치하지 못했습니다.');
    }
  }

  return ships;
}

function createGame() {
  const game = {
    id: randomUUID(),
    phase: 'placement',
    turn: 'player',
    playerShips: null,
    computerShips: createRandomFleet(),
    playerShots: new Map(),
    computerShots: new Map(),
    computerAI: {
      targetGroups: new Map(),
    },
    winner: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  games.set(game.id, game);
  return game;
}

function getGame(gameId) {
  const game = games.get(gameId);
  if (!game) {
    throw httpError(404, '게임을 찾을 수 없습니다.');
  }
  return game;
}

function normalizePlayerFleet(payload) {
  if (!payload || !Array.isArray(payload.ships) || payload.ships.length !== FLEET.length) {
    throw httpError(400, '함대 정보가 올바르지 않습니다.');
  }

  const submittedNames = new Set();
  const occupied = new Set();
  const ships = [];

  for (const submittedShip of payload.ships) {
    if (!submittedShip || typeof submittedShip.name !== 'string') {
      throw httpError(400, '함선 이름이 올바르지 않습니다.');
    }

    const definition = FLEET_BY_NAME.get(submittedShip.name);
    if (!definition || submittedNames.has(submittedShip.name)) {
      throw httpError(400, '함대에 중복되거나 알 수 없는 함선이 있습니다.');
    }
    submittedNames.add(submittedShip.name);

    if (!Array.isArray(submittedShip.cells) || submittedShip.cells.length !== definition.size) {
      throw httpError(400, `${definition.label}의 크기가 올바르지 않습니다.`);
    }

    const cells = submittedShip.cells.map((cell) => {
      if (!cell || !isCoordinate(cell.row, cell.col)) {
        throw httpError(400, '함선 좌표가 보드 밖에 있습니다.');
      }
      return { row: cell.row, col: cell.col };
    });
    const keys = cells.map((cell) => coordinateKey(cell.row, cell.col));
    if (new Set(keys).size !== keys.length) {
      throw httpError(400, '한 함선 안에 같은 칸이 있습니다.');
    }

    const sameRow = cells.every((cell) => cell.row === cells[0].row);
    const sameColumn = cells.every((cell) => cell.col === cells[0].col);
    if (!sameRow && !sameColumn) {
      throw httpError(400, `${definition.label}은(는) 가로 또는 세로로 놓아야 합니다.`);
    }

    const axisValues = cells.map((cell) => (sameRow ? cell.col : cell.row)).sort((a, b) => a - b);
    if (axisValues[axisValues.length - 1] - axisValues[0] + 1 !== definition.size) {
      throw httpError(400, `${definition.label}의 칸이 이어져 있지 않습니다.`);
    }

    for (const key of keys) {
      if (occupied.has(key)) {
        throw httpError(400, '함선끼리 겹칠 수 없습니다.');
      }
      occupied.add(key);
    }

    ships.push(makeShip(definition, cells));
  }

  if (submittedNames.size !== FLEET.length) {
    throw httpError(400, '모든 함선을 배치해야 합니다.');
  }

  return ships;
}

function findShipAt(ships, row, col) {
  return ships.find((ship) => ship.cells.some((cell) => cell.row === row && cell.col === col));
}

function shipsAreSunk(ships) {
  return ships.every((ship) => ship.hits.size === ship.size);
}

function remainingCells(ships) {
  return ships.reduce((total, ship) => total + ship.size - ship.hits.size, 0);
}

function publicShot(shot) {
  const result = {
    row: shot.row,
    col: shot.col,
    result: shot.result,
    sunk: shot.sunk,
  };
  if (shot.sunk) {
    result.shipLabel = shot.shipLabel;
    result.shipCells = shot.shipCells;
  }
  return result;
}

function publicShip(ship) {
  return {
    name: ship.name,
    label: ship.label,
    size: ship.size,
    cells: ship.cells,
    hits: Array.from(ship.hits, coordinateFromKey),
  };
}

function serializeGame(game) {
  const playerShips = game.playerShips || [];
  return {
    gameId: game.id,
    phase: game.phase,
    turn: game.phase === 'battle' ? game.turn : null,
    winner: game.winner,
    fleet: FLEET,
    player: {
      ships: playerShips.map(publicShip),
      incomingShots: Array.from(game.computerShots.values(), publicShot),
      remainingCells: playerShips.length ? remainingCells(playerShips) : null,
      shipsRemaining: playerShips.filter((ship) => ship.hits.size < ship.size).length,
    },
    enemy: {
      shots: Array.from(game.playerShots.values(), publicShot),
      remainingCells: game.phase === 'placement' ? null : remainingCells(game.computerShips),
      shipsRemaining: game.phase === 'placement'
        ? FLEET.length
        : game.computerShips.filter((ship) => ship.hits.size < ship.size).length,
    },
  };
}

function chooseRandomUnshot(shots) {
  const available = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (!shots.has(coordinateKey(row, col))) {
        available.push({ row, col });
      }
    }
  }

  if (!available.length) {
    throw httpError(409, '더 공격할 수 있는 칸이 없습니다.');
  }
  return available[randomInt(0, available.length)];
}

function targetCandidates(hitCells) {
  if (!hitCells.length) return [];

  const sameRow = hitCells.every((cell) => cell.row === hitCells[0].row);
  const sameColumn = hitCells.every((cell) => cell.col === hitCells[0].col);
  if (hitCells.length > 1 && (sameRow || sameColumn)) {
    if (sameRow) {
      const row = hitCells[0].row;
      const columns = hitCells.map((cell) => cell.col);
      const minColumn = Math.min(...columns);
      const maxColumn = Math.max(...columns);
      return Array.from({ length: maxColumn - minColumn + 3 }, (_, index) => ({
        row,
        col: minColumn + index - 1,
      }));
    }

    const column = hitCells[0].col;
    const rows = hitCells.map((cell) => cell.row);
    const minRow = Math.min(...rows);
    const maxRow = Math.max(...rows);
    return Array.from({ length: maxRow - minRow + 3 }, (_, index) => ({
      row: minRow + index - 1,
      col: column,
    }));
  }

  const { row, col } = hitCells[hitCells.length - 1];
  return [
    { row: row - 1, col },
    { row: row + 1, col },
    { row, col: col - 1 },
    { row, col: col + 1 },
  ];
}

function chooseComputerTarget(game) {
  const targetOptions = [];
  const groups = Array.from(game.computerAI.targetGroups.values())
    .sort((first, second) => second.size - first.size);

  for (const group of groups) {
    const hitCells = Array.from(group, coordinateFromKey);
    for (const candidate of targetCandidates(hitCells)) {
      if (!isCoordinate(candidate.row, candidate.col)) continue;
      if (game.computerShots.has(coordinateKey(candidate.row, candidate.col))) continue;
      targetOptions.push(candidate);
    }
  }

  return targetOptions[0] || chooseRandomUnshot(game.computerShots);
}

function updateComputerTargeting(game, shot) {
  if (shot.result !== 'hit') return;

  const key = coordinateKey(shot.row, shot.col);
  if (shot.sunk) {
    game.computerAI.targetGroups.delete(shot.shipName);
    return;
  }

  if (!game.computerAI.targetGroups.has(shot.shipName)) {
    game.computerAI.targetGroups.set(shot.shipName, new Set());
  }
  game.computerAI.targetGroups.get(shot.shipName).add(key);
}

function attack(ships, shots, row, col) {
  const key = coordinateKey(row, col);
  if (shots.has(key)) {
    throw httpError(409, '이미 공격한 칸입니다.');
  }

  const ship = findShipAt(ships, row, col);
  const shot = {
    row,
    col,
    result: ship ? 'hit' : 'miss',
    sunk: false,
    shipName: ship ? ship.name : null,
    shipLabel: null,
  };

  if (ship) {
    ship.hits.add(key);
    shot.sunk = ship.hits.size === ship.size;
    if (shot.sunk) {
      shot.shipLabel = ship.label;
      shot.shipCells = ship.cells;
    }
  }

  shots.set(key, shot);
  return shot;
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    let settled = false;

    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      if (settled) return;
      body += chunk;
      if (Buffer.byteLength(body, 'utf8') > MAX_BODY_SIZE) {
        settled = true;
        reject(httpError(413, '요청 본문이 너무 큽니다.'));
        request.resume();
      }
    });
    request.on('end', () => {
      if (settled) return;
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(httpError(400, 'JSON 요청을 읽을 수 없습니다.'));
      }
    });
    request.on('error', (error) => {
      if (!settled) reject(error);
    });
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function contentType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
  }[extension] || 'application/octet-stream';
}

function serveStatic(request, response, pathname) {
  const requestedPath = pathname === '/' ? '/index.html' : pathname;
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(requestedPath);
  } catch {
    sendJson(response, 400, { error: '잘못된 경로입니다.' });
    return;
  }

  const filePath = path.resolve(PUBLIC_DIR, `.${decodedPath}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    sendJson(response, 403, { error: '접근할 수 없는 경로입니다.' });
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      sendJson(response, 404, { error: '페이지를 찾을 수 없습니다.' });
      return;
    }

    response.writeHead(200, {
      'Content-Type': contentType(filePath),
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(response);
  });
}

async function handleApi(request, response, url) {
  if (request.method === 'GET' && url.pathname === '/api/health') {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/games') {
    const game = createGame();
    sendJson(response, 201, serializeGame(game));
    return;
  }

  const gameMatch = url.pathname.match(/^\/api\/games\/([^/]+)(?:\/(start|attack))?$/);
  if (!gameMatch) {
    throw httpError(404, 'API 경로를 찾을 수 없습니다.');
  }

  const game = getGame(gameMatch[1]);
  const action = gameMatch[2];

  if (request.method === 'GET' && !action) {
    sendJson(response, 200, serializeGame(game));
    return;
  }

  if (request.method !== 'POST' || !action) {
    throw httpError(405, '지원하지 않는 요청입니다.');
  }

  const payload = await readJson(request);

  if (action === 'start') {
    if (game.phase !== 'placement') {
      throw httpError(409, '이미 시작된 게임입니다.');
    }
    game.playerShips = normalizePlayerFleet(payload);
    game.phase = 'battle';
    game.updatedAt = Date.now();
    sendJson(response, 200, { state: serializeGame(game) });
    return;
  }

  if (game.phase !== 'battle') {
    throw httpError(409, game.winner ? '이미 끝난 게임입니다.' : '먼저 함대를 배치하세요.');
  }
  if (game.turn !== 'player') {
    throw httpError(409, '컴퓨터의 차례가 아직 끝나지 않았습니다.');
  }
  if (!isCoordinate(payload.row, payload.col)) {
    throw httpError(400, '공격 좌표가 올바르지 않습니다.');
  }

  const playerAttack = attack(game.computerShips, game.playerShots, payload.row, payload.col);
  const computerAttacks = [];

  if (shipsAreSunk(game.computerShips)) {
    game.winner = 'player';
    game.phase = 'finished';
    game.turn = null;
  } else if (playerAttack.result === 'hit') {
    // A hit keeps the turn with the player.
    game.turn = 'player';
  } else {
    game.turn = 'computer';

    // The computer keeps firing after a hit and gives the turn back on a miss.
    while (game.phase === 'battle') {
      const computerTarget = chooseComputerTarget(game);
      const computerAttack = attack(
        game.playerShips,
        game.computerShots,
        computerTarget.row,
        computerTarget.col,
      );
      computerAttacks.push(computerAttack);
      updateComputerTargeting(game, computerAttack);

      if (shipsAreSunk(game.playerShips)) {
        game.winner = 'computer';
        game.phase = 'finished';
        game.turn = null;
        break;
      }

      if (computerAttack.result === 'miss') {
        game.turn = 'player';
        break;
      }
    }
  }

  game.updatedAt = Date.now();
  sendJson(response, 200, {
    state: serializeGame(game),
    events: {
      playerAttacks: [publicShot(playerAttack)],
      computerAttacks: computerAttacks.map(publicShot),
    },
  });
}

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    await handleApi(request, response, url);
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw httpError(405, '지원하지 않는 요청입니다.');
  }
  serveStatic(request, response, url.pathname);
}

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    const statusCode = error.statusCode || 500;
    if (!response.headersSent) {
      sendJson(response, statusCode, {
        error: statusCode === 500 ? '서버에서 오류가 발생했습니다.' : error.message,
      });
    } else {
      response.end();
    }
    if (statusCode === 500) {
      console.error(error);
    }
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Battleship server listening on http://localhost:${PORT}`);
  });
}

module.exports = { server, createRandomFleet, normalizePlayerFleet };
