/**
 * Chess piece NPC overrides — maps w/b + piece type to custom GLB specs.
 * Data lives in /data/chess_pieces.json (built from rs_viewer override exports).
 */

/** @type {{ w: Record<string, object>, b: Record<string, object> } | null} */
let _specs = null;

export const CHESS_OVERRIDE_PIECES = {
  w: ['K', 'Q', 'R', 'B', 'P'],
  b: ['K', 'Q', 'R', 'B', 'N', 'P'],
};

export function recolorsFromSpec(spec) {
  const map = new Map();
  for (const p of spec.recolors || []) {
    if (p.src != null && p.dst != null) map.set(p.src, p.dst);
  }
  for (const part of spec.modelParts || []) {
    for (const slot of part.slots || []) {
      if (slot.src != null && slot.dst != null) map.set(slot.src, slot.dst);
    }
  }
  return [...map.entries()].map(([src, dst]) => ({ src, dst }));
}

export function customNpcGlbUrl(spec, animsQuery) {
  const base = window.ASSET_BASE || '';
  const params = [`base=${spec.base}`];
  if (spec.models?.length) params.push(`models=${spec.models.join(',')}`);
  const pairs = recolorsFromSpec(spec);
  if (pairs.length) {
    params.push(`recolor=${pairs.map(p => `${p.src}:${p.dst}`).join(',')}`);
  }
  if (animsQuery) params.push(`anims=${encodeURIComponent(animsQuery)}`);
  params.push(`t=${Date.now()}`);
  return `${base}/api/npc-custom.glb?${params.join('&')}`;
}

export async function loadChessPieceSpecs() {
  if (_specs) return _specs;
  const base = window.ASSET_BASE || '';
  const r = await fetch(`${base}/data/chess_pieces.json`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`chess_pieces.json: HTTP ${r.status}`);
  _specs = await r.json();
  return _specs;
}

export function chessPieceSpec(color, type) {
  return _specs?.[color]?.[type] ?? null;
}
