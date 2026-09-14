'use strict';

const ROW_LABELS = 'ABCDEFGHIJ'.split('');

const app = {
  game: null,
  selectedShip: 'carrier',
  orientation: 'horizontal',
  placements: new Map(),
  hoverCell: null,
  attackLocked: false,
  displayedIncomingShots: 0,
  displayedPlayerShots: 0,
  toastTimer: null,
};

const elements = {};

document.addEventListener('DOMContentLoaded', () => {
  elements.connectionStatus = document.querySelector('#connectionStatus');
  elements.setupView = document.querySelector('#setupView');
  elements.battleView = document.querySelector('#battleView');
  elements.resultView = document.querySelector('#resultView');
  elements.fleetList = document.querySelector('#fleetList');
  elements.placementBoard = document.querySelector('#placementBoard');
  elements.playerBoard = document.querySelector('#playerBoard');
  elements.enemyBoard = document.querySelector('#enemyBoard');
  elements.completeButton = document.querySelector('#completeButton');
  elements.rotateButton = document.querySelector('#rotateButton');
  elements.orientationLabel = document.querySelector('#orientationLabel');
  elements.randomizeButton = document.querySelector('#randomizeButton');
  elements.clearButton = document.querySelector('#clearButton');
  elements.placementCount = document.querySelector('#placementCount');
  elements.placementProgress = document.querySelector('#placementProgress');
  elements.playerShipsRemaining = document.querySelector('#playerShipsRemaining');
  elements.enemyShipsRemaining = document.querySelector('#enemyShipsRemaining');
  elements.resultMark = document.querySelector('#resultMark');
  elements.resultTitle = document.querySelector('#resultTitle');
  elements.resultDescription = document.querySelector('#resultDescription');
  elements.newGameButton = document.querySelector('#newGameButton');
  elements.toast = document.querySelector('#toast');

  bindEvents();
  initializeGame();
});

function bindEvents() {
  elements.placementBoard.addEventListener('click', (event) => {
    const cell = event.target.closest('.cell');
    if (!cell) return;
    placeSelectedShip(Number(cell.dataset.row), Number(cell.dataset.col));
  });
  elements.placementBoard.addEventListener('mouseover', (event) => {
    const cell = event.target.closest('.cell');
    if (!cell) return;
    app.hoverCell = { row: Number(cell.dataset.row), col: Number(cell.dataset.col) };
    updatePlacementPreview();
  });
  elements.placementBoard.addEventListener('mouseleave', () => {
    app.hoverCell = null;
    updatePlacementPreview();
  });
  elements.fleetList.addEventListener('click', (event) => {
    const option = event.target.closest('[data-ship]');
    if (option) selectShip(option.dataset.ship);
  });
  elements.rotateButton.addEventListener('click', toggleOrientation);
  elements.randomizeButton.addEventListener('click', randomizeFleet);
  elements.clearButton.addEventListener('click', clearPlacements);
  elements.completeButton.addEventListener('click', completePlacement);
  elements.enemyBoard.addEventListener('click', (event) => {
    const cell = event.target.closest('.cell');
    if (!cell || app.attackLocked || app.game?.phase !== 'battle' || app.game.turn !== 'player') return;
    attack(Number(cell.dataset.row), Number(cell.dataset.col));
  });
  elements.newGameButton.addEventListener('click', initializeGame);
  document.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() === 'r' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const activeTag = document.activeElement?.tagName;
      if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') toggleOrientation();
    }
  });
}

async function initializeGame() {
  app.attackLocked = false;
  app.placements = new Map();
  app.selectedShip = 'carrier';
  app.orientation = 'horizontal';
  app.hoverCell = null;
  app.displayedIncomingShots = 0;
  app.displayedPlayerShots = 0;
  setConnectionState('SERVER CONNECTING');
  setView('placement');
  try {
    const response = await fetch('/api/games', { method: 'POST' });
    const game = await readResponse(response);
    app.game = game;
    setConnectionState('SERVER ONLINE');
    renderFleetList();
    renderPlacementBoard();
    updatePlacementStatus();
  } catch (error) {
    setConnectionState('SERVER OFFLINE');
    showToast(error.message || '서버 연결에 실패했습니다.');
  }
}

async function readResponse(response) {
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    throw new Error('서버 응답을 해석할 수 없습니다.');
  }
  if (!response.ok) throw new Error(payload.error || '요청 처리에 실패했습니다.');
  return payload;
}

function setConnectionState(label) {
  elements.connectionStatus.textContent = label;
}

function setView(phase) {
  const isBattle = phase === 'battle' || phase === 'finished';
  elements.setupView.classList.toggle('is-hidden', isBattle);
  elements.battleView.classList.toggle('is-hidden', !isBattle);
  elements.resultView.classList.toggle('is-hidden', phase !== 'finished');
  document.body.classList.toggle('modal-open', phase === 'finished');
}

function renderFleetList() {
  if (!app.game) return;
  elements.fleetList.innerHTML = app.game.fleet.map((ship) => {
    const placed = app.placements.has(ship.name);
    const selected = app.selectedShip === ship.name;
    const blocks = Array.from({ length: ship.size }, () => '<i></i>').join('');
    return `<button class="ship-option${selected ? ' is-selected' : ''}${placed ? ' is-placed' : ''}" data-ship="${ship.name}" type="button" aria-pressed="${selected}">
      <span class="ship-silhouette">${blocks}</span>
      <span class="ship-info"><strong>${ship.label}</strong><small>${ship.size} CELLS</small></span>
      <span class="ship-status">${placed ? 'READY' : 'PLACE'}</span>
    </button>`;
  }).join('');
}

function renderPlacementBoard() {
  if (!app.game) return;
  buildBoard(elements.placementBoard, (row, col) => {
    const classes = [];
    const occupied = getPlacementAt(row, col);
    if (occupied) classes.push('ship-cell');

    const preview = getPreview(app.selectedShip, app.hoverCell);
    if (preview.cells.some((cell) => cell.row === row && cell.col === col)) {
      classes.push(preview.valid ? 'preview-cell' : 'invalid-cell');
    }
    return classes;
  });
}

function updatePlacementPreview() {
  if (!app.game) return;
  const preview = getPreview(app.selectedShip, app.hoverCell);
  const previewKeys = new Set(preview.cells.map((cell) => coordinateKey(cell.row, cell.col)));

  elements.placementBoard.querySelectorAll('.cell').forEach((cell) => {
    const key = coordinateKey(Number(cell.dataset.row), Number(cell.dataset.col));
    const isPreview = previewKeys.has(key);
    cell.classList.toggle('preview-cell', isPreview && preview.valid);
    cell.classList.toggle('invalid-cell', isPreview && !preview.valid);
  });
}

function renderBattleBoards() {
  if (!app.game || !app.game.player.ships.length) return;
  const visibleIncomingShots = app.game.player.incomingShots.slice(0, app.displayedIncomingShots);
  const visiblePlayerShots = app.game.enemy.shots.slice(0, app.displayedPlayerShots);
  const playerHitMap = shotsToMap(visibleIncomingShots);
  const enemyShotMap = shotsToMap(visiblePlayerShots);
  const playerCells = new Map();
  app.game.player.ships.forEach((ship) => {
    const vertical = ship.cells.length > 1 && ship.cells.every((cell) => cell.col === ship.cells[0].col);
    ship.cells.forEach((cell) => playerCells.set(coordinateKey(cell.row, cell.col), { vertical }));
  });

  buildBoard(elements.playerBoard, (row, col) => {
    const key = coordinateKey(row, col);
    const classes = [];
    const playerCell = playerCells.get(key);
    if (playerCell) classes.push('ship-cell', playerCell.vertical ? 'ship-vertical' : 'ship-horizontal');
    const shot = playerHitMap.get(key);
    if (shot) classes.push(shot.result === 'hit' ? 'hit-cell' : 'miss-cell');
    return classes;
  });
  renderShipArtifacts(elements.playerBoard, app.game.player.ships, playerHitMap);
  buildBoard(elements.enemyBoard, (row, col) => {
    const shot = enemyShotMap.get(coordinateKey(row, col));
    if (!shot) return [];
    return [shot.result === 'hit' ? 'hit-cell' : 'miss-cell'];
  }, true);
  renderShipArtifacts(elements.enemyBoard, getSunkEnemyShips(visiblePlayerShots));

  const visiblePlayerShipsRemaining = app.game.player.ships.filter((ship) => {
    const visibleHits = ship.cells.filter((cell) => playerHitMap.get(coordinateKey(cell.row, cell.col))?.result === 'hit').length;
    return visibleHits < ship.size;
  }).length;
  elements.playerShipsRemaining.textContent = String(visiblePlayerShipsRemaining);
  elements.enemyShipsRemaining.textContent = String(app.game.enemy.shipsRemaining);
}

function renderShipArtifacts(container, ships, shotMap = new Map()) {
  for (const ship of ships) {
    if (!ship.cells?.length) continue;
    const rows = ship.cells.map((cell) => cell.row);
    const columns = ship.cells.map((cell) => cell.col);
    const minRow = Math.min(...rows);
    const maxRow = Math.max(...rows);
    const minColumn = Math.min(...columns);
    const maxColumn = Math.max(...columns);
    const vertical = minColumn === maxColumn;
    const firstCell = container.querySelector(`.cell[data-row="${minRow}"][data-col="${minColumn}"]`);
    const lastCell = container.querySelector(`.cell[data-row="${maxRow}"][data-col="${maxColumn}"]`);
    if (!firstCell || !lastCell) continue;
    const destroyed = ship.destroyed || ship.cells.every((cell) => shotMap.get(coordinateKey(cell.row, cell.col))?.result === 'hit');
    const artifact = document.createElement('span');
    artifact.className = `ship-artifact ${vertical ? 'is-vertical' : 'is-horizontal'}${destroyed ? ' is-destroyed' : ''}`;
    artifact.style.left = `${firstCell.offsetLeft}px`;
    artifact.style.top = `${firstCell.offsetTop}px`;
    artifact.style.width = `${lastCell.offsetLeft + lastCell.offsetWidth - firstCell.offsetLeft}px`;
    artifact.style.height = `${lastCell.offsetTop + lastCell.offsetHeight - firstCell.offsetTop}px`;
    artifact.setAttribute('aria-hidden', 'true');
    artifact.innerHTML = '<span class="ship-body"></span><span class="ship-smoke"><i></i><i></i><i></i></span>';
    container.append(artifact);
  }
}

function getSunkEnemyShips(shots) {
  const knownShips = new Map();
  for (const shot of shots) {
    if (!Array.isArray(shot.shipCells)) continue;
    const cellsKey = shot.shipCells
      .map((cell) => coordinateKey(cell.row, cell.col))
      .sort()
      .join('|');
    if (!knownShips.has(cellsKey)) {
      knownShips.set(cellsKey, { cells: shot.shipCells, destroyed: true });
    }
  }
  return Array.from(knownShips.values());
}

function buildBoard(container, getClasses, enemy = false) {
  container.innerHTML = '';
  const corner = document.createElement('span');
  corner.className = 'axis-label';
  corner.setAttribute('aria-hidden', 'true');
  container.append(corner);

  for (let col = 0; col < 10; col += 1) {
    const label = document.createElement('span');
    label.className = 'axis-label';
    label.textContent = String(col + 1).padStart(2, '0');
    label.setAttribute('aria-hidden', 'true');
    container.append(label);
  }

  for (let row = 0; row < 10; row += 1) {
    const label = document.createElement('span');
    label.className = 'axis-label';
    label.textContent = ROW_LABELS[row];
    label.setAttribute('aria-hidden', 'true');
    container.append(label);

    for (let col = 0; col < 10; col += 1) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = ['cell', ...getClasses(row, col)].join(' ');
      cell.dataset.row = String(row);
      cell.dataset.col = String(col);
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', `${ROW_LABELS[row]}-${String(col + 1).padStart(2, '0')}${enemy ? ' 공격' : ''}`);
      container.append(cell);
    }
  }
}

function selectShip(name) {
  if (!app.game?.fleet.some((ship) => ship.name === name)) return;
  app.selectedShip = name;
  renderFleetList();
  renderPlacementBoard();
}

function toggleOrientation() {
  if (!app.game || !elements.setupView || elements.setupView.classList.contains('is-hidden')) return;
  app.orientation = app.orientation === 'horizontal' ? 'vertical' : 'horizontal';
  elements.orientationLabel.textContent = app.orientation === 'horizontal' ? '가로' : '세로';
  renderPlacementBoard();
}

function getPreview(shipName, origin) {
  const ship = app.game?.fleet.find((item) => item.name === shipName);
  if (!ship || !origin) return { cells: [], valid: false };
  const cells = Array.from({ length: ship.size }, (_, index) => ({
    row: origin.row + (app.orientation === 'vertical' ? index : 0),
    col: origin.col + (app.orientation === 'horizontal' ? index : 0),
  }));
  const valid = cells.every((cell) => isInBoard(cell.row, cell.col))
    && cells.every((cell) => !getPlacementAt(cell.row, cell.col, shipName));
  return { cells, valid };
}

function placeSelectedShip(row, col) {
  if (!app.game) return;
  const preview = getPreview(app.selectedShip, { row, col });
  if (!preview.valid) {
    showToast('함선이 보드 밖으로 나가거나 다른 함선과 겹칩니다.');
    return;
  }
  app.placements.set(app.selectedShip, { name: app.selectedShip, cells: preview.cells });
  const next = app.game.fleet.find((ship) => !app.placements.has(ship.name));
  if (next) app.selectedShip = next.name;
  renderFleetList();
  renderPlacementBoard();
  updatePlacementStatus();
}

function getPlacementAt(row, col, ignoredShip = null) {
  for (const [name, placement] of app.placements) {
    if (name === ignoredShip) continue;
    if (placement.cells.some((cell) => cell.row === row && cell.col === col)) return placement;
  }
  return null;
}

function updatePlacementStatus() {
  const count = app.placements.size;
  elements.placementCount.textContent = `${count} / ${app.game?.fleet.length || 5} READY`;
  elements.placementProgress.style.width = `${(count / (app.game?.fleet.length || 5)) * 100}%`;
  elements.completeButton.disabled = count !== (app.game?.fleet.length || 5);
}

function randomizeFleet() {
  if (!app.game) return;
  app.hoverCell = null;
  const placements = new Map();
  const occupied = new Set();
  for (const ship of app.game.fleet) {
    let placed = false;
    for (let attempt = 0; attempt < 1000 && !placed; attempt += 1) {
      const horizontal = Math.random() < 0.5;
      const row = Math.floor(Math.random() * (horizontal ? 10 : 11 - ship.size));
      const col = Math.floor(Math.random() * (horizontal ? 11 - ship.size : 10));
      const cells = Array.from({ length: ship.size }, (_, index) => ({
        row: row + (horizontal ? 0 : index),
        col: col + (horizontal ? index : 0),
      }));
      const keys = cells.map((cell) => coordinateKey(cell.row, cell.col));
      if (keys.some((key) => occupied.has(key))) continue;
      keys.forEach((key) => occupied.add(key));
      placements.set(ship.name, { name: ship.name, cells });
      placed = true;
    }
  }
  if (placements.size !== app.game.fleet.length) {
    showToast('자동 배치에 실패했습니다. 다시 시도하세요.');
    return;
  }
  app.placements = placements;
  app.selectedShip = app.game.fleet[0].name;
  renderFleetList();
  renderPlacementBoard();
  updatePlacementStatus();
}

function clearPlacements() {
  app.placements = new Map();
  app.selectedShip = app.game?.fleet[0]?.name || 'carrier';
  app.hoverCell = null;
  renderFleetList();
  renderPlacementBoard();
  updatePlacementStatus();
}

async function completePlacement() {
  if (!app.game || app.placements.size !== app.game.fleet.length) return;
  elements.completeButton.disabled = true;
  try {
    const response = await fetch(`/api/games/${app.game.gameId}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ships: Array.from(app.placements.values()) }),
    });
    const payload = await readResponse(response);
    app.game = payload.state;
    setView('battle');
    renderBattleBoards();
  } catch (error) {
    elements.completeButton.disabled = false;
    showToast(error.message || '배치를 전송하지 못했습니다.');
  }
}

async function attack(row, col) {
  if (!app.game || app.game.phase !== 'battle' || app.game.turn !== 'player' || app.attackLocked) return;
  if (shotsToMap(app.game.enemy.shots).has(coordinateKey(row, col))) {
    showToast('이미 공격한 좌표입니다.');
    return;
  }
  app.attackLocked = true;
  renderBattleBoards();
  try {
    const response = await fetch(`/api/games/${app.game.gameId}/attack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ row, col }),
    });
    const payload = await readResponse(response);
    app.game = payload.state;
    const computerAttacks = payload.events.computerAttacks || [];
    const previousIncomingShots = app.game.player.incomingShots.length - computerAttacks.length;
    const previousPlayerShots = app.game.enemy.shots.length - payload.events.playerAttacks.length;
    app.displayedIncomingShots = Math.max(0, previousIncomingShots);
    app.displayedPlayerShots = Math.max(0, previousPlayerShots);
    renderBattleBoards();
    await playOutgoingImpact(payload.events.playerAttacks[0]);
    app.displayedPlayerShots = app.game.enemy.shots.length;
    renderBattleBoards();
    await animateComputerAttacks(computerAttacks, previousIncomingShots);
    app.displayedIncomingShots = app.game.player.incomingShots.length;
    renderBattleBoards();
    if (app.game.phase === 'finished') showResult();
  } catch (error) {
    showToast(error.message || '공격을 처리하지 못했습니다.');
  } finally {
    app.attackLocked = false;
    renderBattleBoards();
  }
}

async function animateComputerAttacks(attacks, previousIncomingShots) {
  for (const [index, shot] of attacks.entries()) {
    await playImpact(shot);
    app.displayedIncomingShots = previousIncomingShots + index + 1;
    renderBattleBoards();
    await wait(180);
  }
}

function playImpact(shot) {
  const cell = elements.playerBoard.querySelector(`[data-row="${shot.row}"][data-col="${shot.col}"]`);
  if (!cell) return wait(820);

  const burst = document.createElement('span');
  burst.className = 'impact-burst';
  burst.setAttribute('aria-hidden', 'true');
  burst.innerHTML = '<i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>';
  cell.classList.add('incoming-attack-cell', shot.result === 'hit' ? 'incoming-hit' : 'incoming-miss');
  cell.append(burst);

  return wait(820).then(() => {
    cell.classList.remove('incoming-attack-cell', 'incoming-hit', 'incoming-miss');
    burst.remove();
  });
}

function playOutgoingImpact(shot) {
  if (!shot) return Promise.resolve();
  const cell = elements.enemyBoard.querySelector(`[data-row="${shot.row}"][data-col="${shot.col}"]`);
  if (!cell) return wait(700);

  const burst = document.createElement('span');
  burst.className = 'impact-burst';
  burst.setAttribute('aria-hidden', 'true');
  burst.innerHTML = '<i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>';
  cell.classList.add('outgoing-attack-cell', shot.result === 'hit' ? 'outgoing-hit' : 'outgoing-miss');
  cell.append(burst);

  return wait(700).then(() => {
    cell.classList.remove('outgoing-attack-cell', 'outgoing-hit', 'outgoing-miss');
    burst.remove();
  });
}

function wait(duration) {
  return new Promise((resolve) => setTimeout(resolve, duration));
}

function showResult() {
  const playerWon = app.game.winner === 'player';
  elements.resultMark.textContent = playerWon ? '◎' : '×';
  elements.resultMark.style.borderColor = playerWon ? 'var(--cyan)' : 'var(--coral)';
  elements.resultMark.style.color = playerWon ? 'var(--cyan)' : 'var(--coral)';
  elements.resultTitle.textContent = playerWon ? '해역을 지켜냈습니다' : '함대가 침몰했습니다';
  elements.resultDescription.textContent = playerWon
    ? '적 함대의 모든 기물을 침몰시켰습니다. 완벽한 작전입니다.'
    : '컴퓨터가 당신의 모든 함선을 찾아냈습니다. 다음 작전에서 다시 도전하세요.';
  setView('finished');
  elements.newGameButton.focus();
}

function shotsToMap(shots = []) {
  return new Map(shots.map((shot) => [coordinateKey(shot.row, shot.col), shot]));
}

function coordinateKey(row, col) {
  return `${row},${col}`;
}

function isInBoard(row, col) {
  return row >= 0 && row < 10 && col >= 0 && col < 10;
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('is-visible');
  clearTimeout(app.toastTimer);
  app.toastTimer = setTimeout(() => elements.toast.classList.remove('is-visible'), 2800);
}
