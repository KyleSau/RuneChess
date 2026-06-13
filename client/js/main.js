import { createBoardRenderer } from './board.js';
import { initTitleScreen } from './title_screen.js';
import { bindRsInteraction } from './rs_interaction.js';

const WS_URL = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/ws';
window.ASSET_BASE = window.ASSET_BASE ?? '';

const loaderEl = document.getElementById('loader');
const loaderFill = document.getElementById('loaderFill');
const loaderStatus = document.getElementById('loaderStatus');
const titleEl = document.getElementById('titleScreen');
const titleStatus = document.getElementById('titleStatus');
const uiLine = document.getElementById('uiLine');
const canvas = document.getElementById('c');

let ws = null;
let board = null;
let username = '';
let role = '';
let myColor = '';
let turnColor = 'w';
let soloMode = false;
let searchingOpponent = false;
let gameStarting = false;
let stopTitle = null;
let helloResolve = null;
let bootPromise = null;
let renderStarted = false;
let loggedIn = false;
let sessionUser = '';

function setTitleControlsEnabled(enabled) {
  document.getElementById('playBtn').disabled = !enabled;
  document.getElementById('soloBtn').disabled = !enabled;
  const user = document.getElementById('username');
  if (user) user.disabled = !enabled;
}

function setProgress(pct, msg) {
  loaderFill.style.width = Math.min(100, pct) + '%';
  loaderStatus.textContent = msg;
}

function showLoader() {
  loaderEl.classList.remove('hidden');
  titleEl.classList.add('hidden');
}

function hideLoader() {
  loaderEl.classList.add('hidden');
}

function showTitle(show) {
  titleEl.classList.toggle('hidden', !show);
  document.body.classList.toggle('title-active', show);
}

function setTitleStatus(msg, isError = false) {
  titleStatus.textContent = msg;
  titleStatus.classList.toggle('error', isError);
}

function gameActiveSide() {
  if (soloMode) return turnColor;
  if (!myColor || turnColor !== myColor) return null;
  return turnColor;
}

function syncBoardFromGame() {
  if (!board) return;
  board.setMyColor(myColor);
  board.setSoloMode(soloMode);
  board.setTurn(turnColor);
}

function applyRoomState(msg) {
  if (msg.role) role = msg.role;
  if (msg.color) {
    myColor = msg.color;
  } else if (username && msg.players?.length) {
    const me = msg.players.find((p) => p.username === username);
    if (me?.color) myColor = me.color;
  }
  if (msg.turn) turnColor = msg.turn;
  if (Object.prototype.hasOwnProperty.call(msg, 'solo')) {
    soloMode = msg.solo === true;
  } else if (role === 'player' && (msg.players || []).length >= 2) {
    soloMode = false;
  }
  syncBoardFromGame();
}

function refreshUiLine(extra = '') {
  const turn = turnColor === 'w' ? 'White' : 'Black';
  let line;
  if (soloMode) {
    line = `Solo · ${turn} to move`;
  } else {
    line = `${role}${myColor ? ' (' + myColor + ')' : ''} · ${turn} to move`;
    if (role === 'player' && myColor && turnColor !== myColor) line += ' · wait';
  }
  if (extra) line += ' · ' + extra;
  uiLine.textContent = line;
}

function send(msg) {
  if (ws?.readyState !== WebSocket.OPEN) {
    throw new Error('Not connected to server');
  }
  ws.send(JSON.stringify(msg));
}

function resetSession() {
  helloResolve = null;
  loggedIn = false;
  sessionUser = '';
  gameStarting = false;
  searchingOpponent = false;
}

async function connect() {
  if (ws?.readyState === WebSocket.OPEN) return;
  if (ws) {
    ws.onclose = null;
    try { ws.close(); } catch (_) { /* ignore */ }
    ws = null;
  }
  setProgress(10, 'Connecting to server...');
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(WS_URL);
    ws = sock;
    sock.onopen = () => { setProgress(25, 'Connected'); resolve(); };
    sock.onerror = () => reject(new Error('WebSocket failed'));
    sock.onclose = () => {
      if (ws === sock) ws = null;
      resetSession();
      setTitleControlsEnabled(true);
      board?.clearBoard();
      setTitleStatus('Disconnected from server.', true);
      hideLoader();
      showTitle(true);
    };
    sock.onmessage = (e) => handleServer(JSON.parse(e.data));
  });
}

async function ensureWs() {
  if (ws?.readyState === WebSocket.OPEN) return;
  if (ws?.readyState === WebSocket.CONNECTING) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Connection timeout')), 10000);
      const done = (ok) => {
        clearTimeout(timer);
        ws?.removeEventListener('open', onOpen);
        ws?.removeEventListener('close', onClose);
        ws?.removeEventListener('error', onClose);
        if (ok) resolve();
        else reject(new Error('WebSocket failed'));
      };
      const onOpen = () => done(true);
      const onClose = () => done(false);
      ws.addEventListener('open', onOpen);
      ws.addEventListener('close', onClose);
      ws.addEventListener('error', onClose);
    });
    return;
  }
  await connect();
}

async function forceReconnect() {
  loggedIn = false;
  sessionUser = '';
  helloResolve = null;
  if (ws) {
    ws.onclose = null;
    try { ws.close(); } catch (_) { /* ignore */ }
    ws = null;
  }
  await connect();
}

async function sayHello(name, attempt = 0) {
  try {
    if (attempt > 0) {
      setTitleStatus('Reconnecting...', false);
      await forceReconnect();
    } else {
      await ensureWs();
    }
    if (loggedIn && sessionUser === name) return;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        helloResolve = null;
        reject(new Error('Login timeout'));
      }, 10000);
      helloResolve = () => {
        clearTimeout(timer);
        helloResolve = null;
        resolve();
      };
      try {
        send({ type: 'hello', username: name });
      } catch (e) {
        clearTimeout(timer);
        helloResolve = null;
        reject(e);
      }
    });
    loggedIn = true;
    sessionUser = name;
  } catch (e) {
    loggedIn = false;
    sessionUser = '';
    if (attempt < 2 && (e.message === 'Login timeout' || e.message === 'WebSocket failed' || e.message === 'Connection timeout' || e.message === 'Not connected to server')) {
      return sayHello(name, attempt + 1);
    }
    throw e;
  }
}

function modelProgress(done, total) {
  const pct = 35 + Math.floor((done / total) * 55);
  setProgress(pct, `Loading models - ${Math.floor((done / total) * 100)}%`);
}

function pieceEventsFromSetup(pieces) {
  return (pieces || []).map((p) => ({
    kind: 'piece_spawn',
    square: p.square,
    color: p.color,
    piece: p.piece,
    npcId: p.npcId,
  }));
}

async function applyBoardSetup(pieces, label = 'Placing pieces...') {
  showLoader();
  setProgress(70, label);
  try {
    const events = pieceEventsFromSetup(pieces);
    await board.setupBoard(events, modelProgress);
    if (board.pieceCount() === 0) {
      uiLine.textContent = 'Board loaded but models failed — start serve_viewer on :8848, then refresh.';
    }
    setProgress(100, 'Ready');
    await new Promise((r) => setTimeout(r, 50));
    hideLoader();
    showTitle(false);
    board?.resize();
  } catch (e) {
    hideLoader();
    showTitle(true);
    throw e;
  }
}

function handleServer(msg) {
  switch (msg.type) {
    case 'hello_ok':
      loggedIn = true;
      if (!gameStarting) setTitleStatus(msg.message || 'Logged in.');
      helloResolve?.();
      helloResolve = null;
      break;
    case 'room_state': {
      applyRoomState(msg);
      const players = (msg.players || []).map((p) => p.username);
      refreshUiLine();

      if (soloMode && role === 'player' && gameStarting) {
        showLoader();
        setProgress(65, 'Starting solo game...');
        setTitleStatus('Starting solo game...');
      } else if (soloMode && role === 'player') {
        setTitleStatus('Single player — you move both sides.');
      } else if (searchingOpponent && role === 'player' && players.length < 2) {
        showTitle(true);
        setTitleStatus('Searching for opponent...');
        refreshUiLine('searching');
      } else if (role === 'spectator') {
        setTitleStatus(`Spectating: ${players.join(' vs ') || '…'}`);
      } else if (players.length === 2) {
        setTitleStatus(`Playing as ${myColor === 'w' ? 'White' : 'Black'} vs ${players.find((n) => n !== username) || '?'}`);
      }
      break;
    }
    case 'queue_state':
      if (searchingOpponent) {
        showTitle(true);
        setTitleStatus('Searching for opponent...');
      }
      break;
    case 'match_found':
      searchingOpponent = false;
      showTitle(true);
      setTitleStatus(`Match found! vs ${msg.opponent || 'opponent'}`);
      showLoader();
      setProgress(50, 'Loading board...');
      break;
    case 'board_setup':
      searchingOpponent = false;
      gameStarting = false;
      showLoader();
      setProgress(70, 'Placing pieces...');
      setTitleStatus('Connecting to match...');
      ensureBoot().then(() => {
        syncBoardFromGame();
        return applyBoardSetup(msg.pieces, 'Placing pieces...');
      }).then(() => {
        syncBoardFromGame();
        refreshUiLine();
        setTitleControlsEnabled(true);
      }).catch((e) => {
        searchingOpponent = false;
        gameStarting = false;
        setTitleControlsEnabled(true);
        showTitle(true);
        hideLoader();
        setTitleStatus('Board setup failed: ' + e.message, true);
      });
      break;
    case 'game_event':
      if (msg.event?.turn) {
        turnColor = msg.event.turn;
        board?.setTurn(turnColor);
        refreshUiLine();
      }
      board?.onServerEvent(msg.event).then(() => syncBoardFromGame());
      break;
    case 'game_over':
      searchingOpponent = false;
      gameStarting = false;
      setTitleControlsEnabled(true);
      board?.clearBoard();
      hideLoader();
      showTitle(true);
      soloMode = false;
      if (msg.reason === 'disconnect') {
        const won = msg.winner && msg.winner === myColor;
        setTitleStatus(won ? 'Opponent disconnected. You win.' : 'Opponent disconnected.');
      } else if (msg.winner) {
        const won = msg.winner === myColor;
        setTitleStatus(won ? 'You win!' : 'You lose.');
      } else {
        setTitleStatus(`Game over: ${msg.reason || 'draw'}`);
      }
      break;
    case 'error':
      if (msg.message === 'not your turn' || msg.message === 'illegal move') {
        setTitleStatus(msg.message, true);
        break;
      }
      if (msg.message === 'send hello first') {
        resetSession();
      }
      searchingOpponent = false;
      gameStarting = false;
      setTitleControlsEnabled(true);
      setTitleStatus(msg.message, true);
      hideLoader();
      showTitle(true);
      break;
  }
}

function startRenderLoop() {
  if (renderStarted) return;
  renderStarted = true;
  let last = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    const dt = last ? (t - last) / 1000 : 0;
    last = t;
    board?.tick(dt);
  }
  requestAnimationFrame(frame);
  window.addEventListener('resize', () => board?.resize());
}

async function initBoard() {
  setProgress(30, 'Requesting models');
  board = createBoardRenderer(canvas, {
    onBusy(b) { canvas.style.pointerEvents = b ? 'none' : 'auto'; },
    onPieceError(sq, err) {
      console.error('piece load', sq, err);
    },
    onLoadProgress: modelProgress,
  });
  await board.prefetchModels(modelProgress);
  setProgress(100, 'Ready');
}

async function boot() {
  const quietBoot = titleEl && !titleEl.classList.contains('hidden');
  if (!quietBoot) showLoader();
  try {
    await initBoard();
    bindRsInteraction(canvas, {
      canHover: () => board && board.pieceCount() > 0 && titleEl.classList.contains('hidden'),
      canInteract: () => {
        if (role !== 'player' || !board || board.isBusy() || board.pieceCount() === 0) return false;
        return gameActiveSide() !== null;
      },
      myColor: () => gameActiveSide() ?? myColor,
      pickAt: (ndc) => board.pickSquare(ndc),
      getPiece: (sq) => board.getPiece(sq),
      getLabel: (sq) => board.getPieceLabel(sq),
      getSelected: () => board.getSelected(),
      selectSquare: (sq) => board.selectSquare(sq, gameActiveSide()),
      tryMoveTo: (sq) => {
        const move = board.tryMove(sq, gameActiveSide());
        if (move) send({ type: 'move', from: move.from, to: move.to, promote: 'q' });
      },
      onExamine: (sq, label) => {
        uiLine.textContent = `It's ${label} on ${sq}.`;
      },
    });
    startRenderLoop();
    if (!quietBoot) {
      hideLoader();
      showTitle(true);
    }
    document.getElementById('username')?.focus();
  } catch (e) {
    loaderStatus.textContent = 'Failed: ' + e.message;
    hideLoader();
    showTitle(true);
    setTitleStatus('Could not load: ' + e.message, true);
    throw e;
  }
}

function ensureBoot() {
  if (!bootPromise) {
    bootPromise = boot().catch((e) => {
      bootPromise = null;
      throw e;
    });
  }
  return bootPromise;
}

async function startGame(mode) {
  username = (document.getElementById('username').value || '').trim();
  if (!username) {
    setTitleStatus('Enter a username first.', true);
    document.getElementById('username').focus();
    return;
  }
  if (gameStarting || searchingOpponent) return;
  const btn = mode === 'solo' ? document.getElementById('soloBtn') : document.getElementById('playBtn');
  const other = mode === 'solo' ? document.getElementById('playBtn') : document.getElementById('soloBtn');
  setTitleControlsEnabled(false);
  searchingOpponent = mode === 'multi';
  gameStarting = true;
  setTitleStatus(mode === 'solo' ? 'Starting solo game...' : 'Searching for opponent...');
  if (mode === 'solo') {
    showLoader();
    setProgress(50, 'Starting solo game...');
  } else {
    showTitle(true);
  }
  try {
    setTitleStatus(mode === 'solo' ? 'Connecting...' : 'Connecting...');
    await sayHello(username);
    soloMode = mode === 'solo';
    board?.setSoloMode(soloMode);
    setTitleStatus(mode === 'solo' ? 'Starting solo game...' : 'Searching for opponent...');
    send({ type: 'play', mode: mode === 'solo' ? 'solo' : 'multi' });
    ensureBoot().then(() => syncBoardFromGame()).catch((e) => {
      console.warn('model prefetch', e);
    });
  } catch (e) {
    searchingOpponent = false;
    gameStarting = false;
    setTitleControlsEnabled(true);
    hideLoader();
    showTitle(true);
    setTitleStatus(e.message || 'Failed to join', true);
  }
}

document.getElementById('playBtn').addEventListener('click', () => startGame('multi'));
document.getElementById('soloBtn').addEventListener('click', () => startGame('solo'));

document.getElementById('username').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('soloBtn').click();
});

(async () => {
  showTitle(true);
  stopTitle = await initTitleScreen(titleEl).catch((e) => {
    setTitleStatus('Title art failed to load. ' + e.message, true);
    return null;
  });
  ensureBoot().catch(() => {});
})();
