/**
 * RS317-style hit splats (material damage on captures).
 */
import * as THREE from '../vendor/three.module.js';

const SPLAT_MS = 1400;

export function createHitsplatLayer({ camera, canvas, overlayEl }) {
  const splats = [];
  const base = window.ASSET_BASE || '';
  const spriteUrl = (name, idx) => `${base}/api/sprite/${name}/${idx}.png`;

  function worldToScreen(x, y, z) {
    const v = new THREE.Vector3(x, y, z);
    v.project(camera);
    const rect = canvas.getBoundingClientRect();
    const visible = v.z >= -1 && v.z <= 1;
    return {
      visible,
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
    };
  }

  function spawnHit(obj, dmg) {
    if (!overlayEl || !obj) return;
    const box = new THREE.Box3().setFromObject(obj);
    const ground = obj.position.y;
    const midY = box.isEmpty() ? ground + 40 : ground + (box.max.y - ground) * 0.5;
    const el = document.createElement('div');
    el.className = 'hitsplat';
    el.style.backgroundImage = `url(${spriteUrl('hitmarks', dmg > 0 ? 1 : 0)})`;
    const num = document.createElement('img');
    num.className = 'hsnum';
    num.alt = '';
    num.src = `${base}/api/font/p11_full.png?text=${encodeURIComponent(String(dmg))}`;
    el.appendChild(num);
    overlayEl.appendChild(el);
    splats.push({ obj, midY, el, born: performance.now() });
  }

  function updateHits() {
    const now = performance.now();
    for (let i = splats.length - 1; i >= 0; i--) {
      const sp = splats[i];
      const age = now - sp.born;
      if (age > SPLAT_MS) {
        sp.el.remove();
        splats.splice(i, 1);
        continue;
      }
      const s = worldToScreen(sp.obj.position.x, sp.midY, sp.obj.position.z);
      sp.el.style.display = s.visible ? 'flex' : 'none';
      sp.el.style.left = `${s.x}px`;
      sp.el.style.top = `${s.y}px`;
    }
  }

  function clearHits() {
    for (const sp of splats) sp.el.remove();
    splats.length = 0;
  }

  return { spawnHit, updateHits, clearHits };
}
