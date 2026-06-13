/**
 * Server-authoritative chess board renderer (no local rules).
 */
import * as THREE from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { OrbitControls } from '../vendor/addons/controls/OrbitControls.js';
import {
  CHESS_NPCS, CHESS_SPELLS, bishopSpell, captureStyle, pieceDamage, npcAnimUrl,
  loadChessPieceSpecs,
} from './chess_combat.js';
import { createHitsplatLayer } from './hitsplats.js';
import { applyRsMaterials, tuneClipInterp } from './rs_render.js';

const TILE = 128;
const LIGHT = '#f2f2f2';
const DARK = '#0a0a0a';
const PIECE_NAMES = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn' };

const START_SQUARES = [
  'a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1',
  'a2', 'b2', 'c2', 'd2', 'e2', 'f2', 'g2', 'h2',
  'a7', 'b7', 'c7', 'd7', 'e7', 'f7', 'g7', 'h7',
  'a8', 'b8', 'c8', 'd8', 'e8', 'f8', 'g8', 'h8',
];

const START_LAYOUT = {
  a1: ['w', 'R'], b1: ['w', 'N'], c1: ['w', 'B'], d1: ['w', 'Q'], e1: ['w', 'K'], f1: ['w', 'B'], g1: ['w', 'N'], h1: ['w', 'R'],
  a2: ['w', 'P'], b2: ['w', 'P'], c2: ['w', 'P'], d2: ['w', 'P'], e2: ['w', 'P'], f2: ['w', 'P'], g2: ['w', 'P'], h2: ['w', 'P'],
  a7: ['b', 'P'], b7: ['b', 'P'], c7: ['b', 'P'], d7: ['b', 'P'], e7: ['b', 'P'], f7: ['b', 'P'], g7: ['b', 'P'], h7: ['b', 'P'],
  a8: ['b', 'R'], b8: ['b', 'N'], c8: ['b', 'B'], d8: ['b', 'Q'], e8: ['b', 'K'], f8: ['b', 'B'], g8: ['b', 'N'], h8: ['b', 'R'],
};

function setEmissive(root, hex) {
  root?.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (m.emissive) m.emissive.setHex(hex);
    }
  });
}

function sqToFileRank(sq) {
  return { f: sq.charCodeAt(0) - 97, r: parseInt(sq[1], 10) - 1 };
}

function tileToScene(f, r) {
  return new THREE.Vector3((f - 3.5) * TILE, 0, (r - 3.5) * TILE);
}

function allChessModelJobs() {
  const jobs = [];
  for (const color of ['w', 'b']) {
    for (const type of Object.keys(CHESS_NPCS[color])) {
      const id = CHESS_NPCS[color][type];
      jobs.push({ id, type, color, url: npcAnimUrl(id, type, color) });
    }
  }
  return jobs;
}

function defaultPreviewEvents() {
  return START_SQUARES.map((sq) => {
    const [color, type] = START_LAYOUT[sq];
    return {
      kind: 'piece_spawn',
      square: sq,
      color,
      piece: type,
      npcId: CHESS_NPCS[color][type],
    };
  });
}

export function createBoardRenderer(canvas, { onBusy, onReady, onPieceError, onLoadProgress } = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0a0a);
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 8000);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.target.set(0, 40, 0);

  scene.add(new THREE.AmbientLight(0xffffff, 0.45));
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(400, 800, 300);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.35);
  fill.position.set(-300, 400, -200);
  scene.add(fill);

  const boardGroup = new THREE.Group();
  const tileMeshes = [];
  scene.add(boardGroup);

  for (let f = 0; f < 8; f++) {
    for (let r = 0; r < 8; r++) {
      const geo = new THREE.BoxGeometry(TILE * 0.98, 8, TILE * 0.98);
      const mat = new THREE.MeshLambertMaterial({ color: (f + r) % 2 === 0 ? LIGHT : DARK });
      const tile = new THREE.Mesh(geo, mat);
      const p = tileToScene(f, r);
      tile.position.set(p.x, -4, p.z);
      tile.userData.chessSq = String.fromCharCode(97 + f) + (r + 1);
      boardGroup.add(tile);
      tileMeshes.push(tile);
    }
  }

  camera.position.set(-400, 650, 900);
  controls.update();

  const overlayEl = document.getElementById('rsOverlay');
  const hits = createHitsplatLayer({ camera, canvas, overlayEl });

  const loader = new GLTFLoader();
  /** @type {Map<string, Promise<object>>} */
  const gltfCache = new Map();
  /** @type {Map<string, { gltf: object, scene: object }>} */
  const templates = new Map();
  const pieces = new Map();
  const mixers = [];
  const anims = [];
  let busy = false;
  let myColor = null;
  let turnColor = 'w';
  let soloMode = false;
  let selectedSq = null;
  let eventQueue = Promise.resolve();
  let previewSpawned = false;

  function setBusy(v) {
    busy = v;
    onBusy?.(v);
  }

  function pieceRotY(color) {
    return color === 'w' ? 0 : Math.PI;
  }

  function templateKey(color, type) {
    return `${color}:${type}`;
  }

  function loadGltf(url) {
    if (!gltfCache.has(url)) {
      gltfCache.set(url, new Promise((resolve, reject) => {
        loader.load(url, resolve, undefined, reject);
      }));
    }
    return gltfCache.get(url);
  }

  async function prefetchModels(onProgress) {
    await loadChessPieceSpecs();
    const jobs = allChessModelJobs();
    let done = 0;
    await Promise.all(jobs.map(async (job) => {
      try {
        const gltf = await loadGltf(job.url);
        applyRsMaterials(gltf.scene, { three: THREE, useLambert: true });
        const key = templateKey(job.color, job.type);
        if (!templates.has(key)) {
          templates.set(key, { gltf, scene: gltf.scene });
        }
      } catch (err) {
        console.warn('prefetch model failed', job.type, job.url, err);
        onPieceError?.(job.type, err);
      } finally {
        done++;
        onProgress?.(done, jobs.length);
      }
    }));
  }

  function setupMixer(gltf, entry) {
    entry.actions = {};
    if (!gltf.animations?.length) {
      entry.mixer = null;
      return;
    }
    entry.mixer = new THREE.AnimationMixer(entry.obj);
    mixers.push(entry.mixer);
    for (const clip of gltf.animations) {
      tuneClipInterp(clip, THREE);
      const action = entry.mixer.clipAction(clip);
      const loop = clip.name === 'idle';
      action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
      action.clampWhenFinished = !loop;
      entry.actions[clip.name] = action;
    }
    const idle = entry.actions.idle || entry.actions[Object.keys(entry.actions)[0]];
    if (idle) {
      idle.play();
      entry.current = idle;
    }
  }

  function playAnim(entry, name) {
    return new Promise(resolve => {
      const action = entry.actions?.[name];
      if (!action || !entry.mixer) { resolve(); return; }
      const done = (e) => {
        if (e.action !== action) return;
        entry.mixer.removeEventListener('finished', done);
        resolve();
      };
      if (!action.loop) entry.mixer.addEventListener('finished', done);
      if (entry.current && entry.current !== action) entry.current.fadeOut(0.12);
      action.reset().fadeIn(0.12).play();
      entry.current = action;
      if (action.loop) resolve();
    });
  }

  function placePieceObject(obj, sq, color) {
    const { f, r } = sqToFileRank(sq);
    obj.scale.setScalar(1);
    obj.position.copy(tileToScene(f, r));
    obj.rotation.y = pieceRotY(color);
    boardGroup.add(obj);
  }

  function spawnPieceSync(ev) {
    const sq = ev.square;
    const color = ev.color;
    const type = ev.piece;
    const existing = pieces.get(sq);
    if (existing) {
      boardGroup.remove(existing.obj);
      pieces.delete(sq);
    }
    const key = templateKey(color, type);
    const tpl = templates.get(key);
    if (!tpl) {
      console.warn('missing piece model', key, '- is serve_viewer running on :8848?');
      return null;
    }
    const obj = tpl.scene.clone(true);
    placePieceObject(obj, sq, color);
    const entry = { sq, color, type, obj, offBoard: false };
    setupMixer(tpl.gltf, entry);
    pieces.set(sq, entry);
    return entry;
  }

  async function spawnPiece(ev) {
    spawnPieceSync(ev);
  }

  async function setupBoard(events, onProgress) {
    clearBoard();
    setBusy(true);
    try {
      let done = 0;
      const total = events.length;
      for (const ev of events) {
        spawnPieceSync(ev);
        done++;
        onProgress?.(done, total);
      }
    } finally {
      setBusy(false);
    }
  }

  async function spawnPreview(onProgress) {
    if (previewSpawned && pieces.size > 0) return;
    await setupBoard(defaultPreviewEvents(), onProgress);
    previewSpawned = true;
  }

  function faceToward(obj, f, r) {
    const to = tileToScene(f, r);
    const dx = to.x - obj.position.x;
    const dz = to.z - obj.position.z;
    if (Math.abs(dx) + Math.abs(dz) > 0.5) {
      obj.rotation.y = Math.atan2(dx, dz);
    }
  }

  async function restoreIdle(entry) {
    const idle = entry.actions?.idle;
    if (!idle || !entry.mixer) return;
    if (entry.current && entry.current !== idle) entry.current.fadeOut(0.12);
    idle.reset().fadeIn(0.12).play();
    entry.current = idle;
  }

  function animateObj(obj, f, r, dur = 0.28) {
    return new Promise(resolve => {
      const to = tileToScene(f, r);
      anims.push({
        obj, from: obj.position.clone(), to, t: 0, dur,
        onDone: resolve,
      });
    });
  }

  async function walkToTile(entry, f, r, dur = 0.38) {
    const dest = tileToScene(f, r);
    const dx = dest.x - entry.obj.position.x;
    const dz = dest.z - entry.obj.position.z;
    if (Math.abs(dx) + Math.abs(dz) < 0.5) return;
    faceToward(entry.obj, f, r);
    const walk = entry.actions?.walk;
    if (walk) {
      walk.setLoop(THREE.LoopRepeat, Infinity);
      if (entry.current && entry.current !== walk) entry.current.fadeOut(0.08);
      walk.reset().fadeIn(0.08).play();
      entry.current = walk;
    }
    await animateObj(entry.obj, f, r, dur);
    if (walk) {
      walk.setLoop(THREE.LoopOnce, 1);
      walk.clampWhenFinished = true;
    }
    await restoreIdle(entry);
  }

  async function applyDamage(victim, dmg) {
    hits.spawnHit(victim.obj, dmg);
    await new Promise((resolve) => setTimeout(resolve, 350));
  }

  function attackClip(entry, style) {
    if (style === 'imp_melee' || entry.type === 'P') {
      if (entry.actions?.attack) return 'attack';
    }
    if (entry.actions?.attack_2h) return 'attack_2h';
    if (entry.actions?.attack) return 'attack';
    return 'idle';
  }

  async function teleportTo(entry, f, r) {
    await playAnim(entry, 'teleport_start');
    entry.obj.position.copy(tileToScene(f, r));
    await playAnim(entry, 'teleport_end');
    await restoreIdle(entry);
  }

  async function handleCapture(ev) {
    const attacker = pieces.get(ev.from);
    const victim = pieces.get(ev.to);
    if (!attacker || !victim) return;
    const { f: tf, r: tr } = sqToFileRank(ev.to);
    const dmg = ev.damage ?? pieceDamage(ev.captured || victim.type);
    const style = ev.style || captureStyle(attacker.type, attacker.color);
    setBusy(true);
    try {
      faceToward(attacker.obj, tf, tr);

      if (style === 'bishop_spell') {
        const spell = bishopSpell(attacker.color);
        await playAnim(attacker, spell.anim);
      } else if (style === 'queen_spell') {
        await playAnim(attacker, CHESS_SPELLS.fire_blast.anim);
      } else if (style === 'knight_teleport_melee' || style === 'rook_teleport_melee') {
        await playAnim(attacker, 'teleport_start');
        attacker.obj.position.copy(tileToScene(tf, tr));
        await playAnim(attacker, 'teleport_end');
        faceToward(attacker.obj, tf, tr);
        await playAnim(attacker, attackClip(attacker, style));
      } else {
        await playAnim(attacker, attackClip(attacker, style));
      }

      await applyDamage(victim, dmg);
      await playAnim(victim, 'death');
      await new Promise((resolve) => setTimeout(resolve, 200));
      boardGroup.remove(victim.obj);
      pieces.delete(ev.to);

      pieces.delete(ev.from);
      pieces.set(ev.to, attacker);
      attacker.sq = ev.to;

      if (style === 'bishop_spell' || style === 'queen_spell') {
        await teleportTo(attacker, tf, tr);
      } else if (style === 'knight_teleport_melee' || style === 'rook_teleport_melee') {
        await restoreIdle(attacker);
      } else if (ev.from !== ev.to) {
        await walkToTile(attacker, tf, tr);
      } else {
        await restoreIdle(attacker);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleMove(ev) {
    let entry = pieces.get(ev.from);
    if (!entry) {
      const atDest = pieces.get(ev.to);
      if (atDest?.sq === ev.to) {
        if (ev.turn) setTurn(ev.turn);
        return;
      }
      return;
    }
    if (ev.turn) setTurn(ev.turn);
    setBusy(true);
    try {
      const { f, r } = sqToFileRank(ev.to);
      pieces.delete(ev.from);
      pieces.set(ev.to, entry);
      entry.sq = ev.to;
      await walkToTile(entry, f, r);
      if (ev.promote) {
        boardGroup.remove(entry.obj);
        pieces.delete(ev.to);
        await spawnPiece({ square: ev.to, color: entry.color, piece: 'Q', npcId: CHESS_NPCS[entry.color].Q });
      }
      if (ev.castle === 'kingside' || ev.castle === 'queenside') {
        const rank = ev.from[1];
        const rf = ev.castle === 'kingside' ? 7 : 0;
        const rookSq = String.fromCharCode(97 + rf) + rank;
        const rookDest = String.fromCharCode(97 + (ev.castle === 'kingside' ? 5 : 3)) + rank;
        const rook = pieces.get(rookSq);
        if (rook) {
          pieces.delete(rookSq);
          pieces.set(rookDest, rook);
          rook.sq = rookDest;
          const rf2 = rookDest.charCodeAt(0) - 97;
          await walkToTile(rook, rf2, parseInt(rank, 10) - 1, 0.28);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  function enqueue(fn) {
    eventQueue = eventQueue.then(fn).catch(console.error);
    return eventQueue;
  }

  function onServerEvent(ev) {
    if (ev.kind === 'piece_spawn') {
      return enqueue(() => spawnPiece(ev));
    }
    if (ev.kind === 'capture') {
      return enqueue(() => handleCapture(ev));
    }
    if (ev.kind === 'move') {
      return enqueue(() => handleMove(ev));
    }
    return Promise.resolve();
  }

  function clearBoard() {
    for (const [, p] of pieces) {
      boardGroup.remove(p.obj);
      p.obj.traverse((o) => {
        if (o.geometry) o.geometry.dispose?.();
        if (o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => m.dispose?.());
        }
      });
    }
    pieces.clear();
    mixers.length = 0;
    anims.length = 0;
    selectedSq = null;
    eventQueue = Promise.resolve();
    previewSpawned = false;
    hits.clearHits();
    setBusy(false);
  }

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function tick(dt) {
    controls.update();
    for (let i = anims.length - 1; i >= 0; i--) {
      const a = anims[i];
      a.t += dt;
      const u = Math.min(1, a.t / a.dur);
      a.obj.position.lerpVectors(a.from, a.to, u);
      if (u >= 1) { a.onDone?.(); anims.splice(i, 1); }
    }
    for (const m of mixers) m.update(dt);
    hits.updateHits();
    renderer.render(scene, camera);
  }

  function pieceRoot(obj) {
    let n = obj;
    while (n) {
      for (const [sq, p] of pieces) {
        if (p.obj === n) return sq;
      }
      n = n.parent;
    }
    return null;
  }

  function sqFromPoint(x, z) {
    const f = Math.round(x / TILE + 3.5);
    const r = Math.round(z / TILE + 3.5);
    if (f < 0 || f > 7 || r < 0 || r > 7) return null;
    return String.fromCharCode(97 + f) + (r + 1);
  }

  function pickSquare(ndc) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    const roots = [];
    for (const [, p] of pieces) {
      if (!p.offBoard) roots.push(p.obj);
    }
    const pieceHits = ray.intersectObjects(roots, true);
    if (pieceHits.length) {
      const sq = pieceRoot(pieceHits[0].object);
      if (sq) return sq;
    }
    const tileHits = ray.intersectObjects(tileMeshes, false);
    if (tileHits.length) {
      return tileHits[0].object.userData.chessSq || sqFromPoint(tileHits[0].point.x, tileHits[0].point.z);
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    if (ray.ray.intersectPlane(plane, hit)) {
      return sqFromPoint(hit.x, hit.z);
    }
    return null;
  }

  function refreshSelection() {
    for (const [, p] of pieces) {
      setEmissive(p.obj, p.sq === selectedSq ? 0x443300 : 0x000000);
    }
  }

  function getPiece(sq) {
    const p = pieces.get(sq);
    return p ? { sq, color: p.color, type: p.type } : null;
  }

  function getPieceLabel(sq) {
    const p = pieces.get(sq);
    if (!p) return sq || '';
    const side = p.color === 'w' ? 'White' : 'Black';
    return `${side} ${PIECE_NAMES[p.type] || p.type}`;
  }

  function activeSide() {
    if (soloMode) return turnColor;
    if (!myColor || turnColor !== myColor) return null;
    return turnColor;
  }

  function trySelect(sq, sideOverride) {
    const p = pieces.get(sq);
    const side = sideOverride ?? activeSide();
    if (!p || !side || p.color !== side) return false;
    selectedSq = sq;
    refreshSelection();
    return true;
  }

  function selectSquare(sq, sideOverride) {
    if (!sq) {
      selectedSq = null;
      refreshSelection();
      return true;
    }
    return trySelect(sq, sideOverride);
  }

  function tryMove(to, sideOverride) {
    const side = sideOverride ?? activeSide();
    if (!selectedSq || busy || !side) return null;
    const moving = pieces.get(selectedSq);
    if (!moving || moving.color !== side) return null;
    const from = selectedSq;
    selectedSq = null;
    refreshSelection();
    return { from, to };
  }

  function setTurn(t) {
    if (t && t !== turnColor) {
      turnColor = t;
      selectedSq = null;
      refreshSelection();
      return;
    }
    if (t) turnColor = t;
  }

  resize();
  onReady?.();

  return {
    tick, resize, onServerEvent, clearBoard, prefetchModels, setupBoard, spawnPreview,
    setMyColor(c) { myColor = c || null; },
    setSoloMode(v) { soloMode = !!v; },
    setTurn,
    getActiveSide: () => activeSide(),
    canAct: () => activeSide() !== null,
    pickSquare,
    getPiece,
    getPieceLabel,
    getSelected: () => selectedSq,
    selectSquare,
    tryMove,
    isBusy: () => busy,
    pieceCount: () => pieces.size,
    waitForSetup: () => eventQueue,
    isMyTurn: () => activeSide() !== null,
  };
}
