/**
 * Shared RuneScape → three.js material setup (317 face priority + model layers).
 * Used by rs_viewer.html and RuneChess board.js — keep copies in sync.
 */

/** Matches mesh_assembly.MODEL_LAYER_STRIDE — stacked component model draw order. */
export const MODEL_LAYER_STRIDE = 12;

const OPAQUE_RENDER_BASE = 0;
const TRANSPARENT_RENDER_BASE = 2000;

export function rsModelLayer(priority) {
  return Math.floor(priority / MODEL_LAYER_STRIDE);
}

export function rsFacePriority(priority) {
  return priority % MODEL_LAYER_STRIDE;
}

/** Effective sort key for draw order (layer-major, then face priority). */
export function rsRenderOrder(priority, transparent) {
  const key = rsModelLayer(priority) * MODEL_LAYER_STRIDE + rsFacePriority(priority);
  return transparent ? TRANSPARENT_RENDER_BASE + key : OPAQUE_RENDER_BASE + key;
}

export function geometryHasVertexAlpha(geometry) {
  const col = geometry?.attributes?.color;
  if (!col || col.itemSize < 4) return false;
  const arr = col.array;
  for (let i = 3; i < arr.length; i += col.itemSize) {
    if (arr[i] < 0.98) return true;
  }
  return false;
}

export function rsMaterialFlags(name, geometry) {
  const pMatch = /_p(\d+)/.exec(name || '');
  const aMatch = /_a(\d+)/.exec(name || '');
  const priority = pMatch ? parseInt(pMatch[1], 10) : 0;
  const transparent = aMatch !== null || geometryHasVertexAlpha(geometry);
  return { priority, transparent };
}

export function enableMorphMaterials(mesh) {
  const hasMorph = mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0;
  if (!hasMorph) return;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) {
    if (!m) continue;
    m.morphTargets = true;
    m.needsUpdate = true;
  }
}

function applyRsMaterialFlags(m, { priority, transparent }, THREE) {
  m.depthTest = true;
  if (transparent) {
    m.transparent = true;
    m.depthWrite = false;
    m.side = THREE.DoubleSide;
    m.polygonOffset = false;
  } else {
    m.transparent = false;
    m.depthWrite = true;
    m.side = THREE.FrontSide;
    const facePri = rsFacePriority(priority);
    if (facePri > 0 || rsModelLayer(priority) > 0) {
      m.polygonOffset = true;
      m.polygonOffsetFactor = -1;
      m.polygonOffsetUnits = -(priority * 0.1);
    } else {
      m.polygonOffset = false;
    }
  }
  m.needsUpdate = true;
  return rsRenderOrder(priority, transparent);
}

/**
 * Apply RS draw-order material flags to a loaded GLB root.
 * Opaque primitives write depth; transparent overlays sort after all opaque
 * meshes via renderOrder (layer, then face priority).
 */
export function applyRsMaterials(obj, {
  wireframe = false,
  smoothShading = true,
  three,
  useLambert = false,
} = {}) {
  const THREE = three;
  if (!THREE) throw new Error('applyRsMaterials requires { three: THREE }');

  obj.traverse((o) => {
    if (!o.isMesh) return;
    enableMorphMaterials(o);
    let mats = Array.isArray(o.material) ? o.material.slice() : [o.material];
    let changed = false;
    const morph = !!(o.morphTargetInfluences && o.morphTargetInfluences.length);

    let renderOrder = 0;
    for (let i = 0; i < mats.length; i++) {
      let m = mats[i];
      const flags = rsMaterialFlags(m.name, o.geometry);

      if (flags.transparent && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) {
        m = new THREE.MeshBasicMaterial({
          map: m.map,
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          depthTest: true,
          side: THREE.DoubleSide,
          wireframe,
          morphTargets: morph,
        });
        mats[i] = m;
        changed = true;
      } else if (
        useLambert
        && !flags.transparent
        && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)
      ) {
        m = new THREE.MeshLambertMaterial({
          map: m.map,
          vertexColors: true,
          flatShading: !smoothShading,
          morphTargets: morph,
        });
        mats[i] = m;
        changed = true;
      } else {
        m.wireframe = wireframe;
        m.flatShading = !smoothShading;
        m.vertexColors = true;
      }
      renderOrder = Math.max(renderOrder, applyRsMaterialFlags(m, flags, THREE));
    }
    o.renderOrder = renderOrder;

    if (changed) o.material = Array.isArray(o.material) ? mats : mats[0];
  });
}

/** @deprecated Use applyRsMaterials — kept for rs_viewer call sites. */
export function applyWire(obj, options) {
  return applyRsMaterials(obj, options);
}

// Smooth interpolation between RS keyframes, but NEVER on scale tracks: cubic
// smoothing overshoots and momentarily balloons body parts. Scale stays linear,
// and quaternion stays on the default slerp (three.js ignores smooth there).
export function tuneClipInterp(clip, three) {
  const THREE = three;
  if (!THREE) throw new Error('tuneClipInterp requires { three: THREE }');
  for (const track of clip.tracks) {
    if (track.name.endsWith('.scale') || track.name.endsWith('.quaternion')) continue;
    track.setInterpolation(THREE.InterpolateSmooth);
  }
}
