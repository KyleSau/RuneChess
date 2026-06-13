/** Port of Game.runFlames / updateFlames / drawFlames (317 title screen). */
export function createFlameRenderer(canvas, bgImage, side = 'right') {
  const ctx = canvas.getContext('2d');
  const w = 128;
  const simH = 256;
  const displayH = 265;
  const size = w * simH;
  const buf2 = new Int32Array(size);
  const buf3 = new Int32Array(size);
  const lineOffset = new Int32Array(simH);
  const grad0 = new Int32Array(256);
  const grad1 = new Int32Array(256);
  const grad2 = new Int32Array(256);
  const grad = new Int32Array(256);
  const buf0 = new Int32Array(size);
  const buf1 = new Int32Array(size);

  for (let i = 0; i < 64; i++) grad0[i] = i * 0x40000;
  for (let i = 0; i < 64; i++) grad0[i + 64] = 0xff0000 + 0x400 * i;
  for (let i = 0; i < 64; i++) grad0[i + 128] = 0xffff00 + 4 * i;
  for (let i = 0; i < 64; i++) grad0[i + 192] = 0xffffff;

  for (let i = 0; i < 64; i++) grad1[i] = i * 1024;
  for (let i = 0; i < 64; i++) grad1[i + 64] = 65280 + 4 * i;
  for (let i = 0; i < 64; i++) grad1[i + 128] = 65535 + 0x40000 * i;
  for (let i = 0; i < 64; i++) grad1[i + 192] = 0xffffff;

  for (let i = 0; i < 64; i++) grad2[i] = i * 4;
  for (let i = 0; i < 64; i++) grad2[i + 64] = 255 + 0x40000 * i;
  for (let i = 0; i < 64; i++) grad2[i + 128] = 0xff00ff + 1024 * i;
  for (let i = 0; i < 64; i++) grad2[i + 192] = 0xffffff;

  let flameCycle = 0;
  let loopCycle = 0;
  let cycle0 = 0;
  let gradCycle0 = 0;
  let gradCycle1 = 0;
  const isLeft = side === 'left';

  updateFlameBuffer();
  for (let x = 10; x < 117; x++) buf3[x + ((simH - 2) << 7)] = 255;

  function mix(a, b, t) {
    return ((a & 0xff00ff) * t + (b & 0xff00ff) * (256 - t) & 0xff00ff00)
      + ((a & 0xff00) * t + (b & 0xff00) * (256 - t) & 0xff0000) >> 8;
  }

  function updateFlameBuffer() {
    buf0.fill(0);
    for (let l = 0; l < 5000; l++) {
      buf0[(Math.random() * 128 * 256) | 0] = (Math.random() * 256) | 0;
    }
    let src = buf0;
    let dst = buf1;
    for (let i = 0; i < 20; i++) {
      for (let y = 1; y < 255; y++) {
        for (let x = 1; x < 127; x++) {
          const pos = x + (y << 7);
          dst[pos] = (src[pos - 1] + src[pos + 1] + src[pos - 128] + src[pos + 128]) >> 2;
        }
      }
      const tmp = src;
      src = dst;
      dst = tmp;
    }
    if (src !== buf0) buf0.set(src);
  }

  function updateFlames() {
    for (let x = 10; x < 117; x++) {
      if ((Math.random() * 100) < 50) buf3[x + ((simH - 2) << 7)] = 255;
    }
    for (let i = 0; i < 100; i++) {
      const x = ((Math.random() * 124) | 0) + 2;
      const y = ((Math.random() * 128) | 0) + 128;
      buf3[x + (y << 7)] = 192;
    }
    for (let y = 1; y < simH - 1; y++) {
      for (let x = 1; x < 127; x++) {
        const p = x + (y << 7);
        buf2[p] = (buf3[p - 1] + buf3[p + 1] + buf3[p - 128] + buf3[p + 128]) >> 2;
      }
    }
    cycle0 += 128;
    if (cycle0 > buf0.length) {
      cycle0 -= buf0.length;
      updateFlameBuffer();
    }
    for (let y = 1; y < simH - 1; y++) {
      for (let x = 1; x < 127; x++) {
        const p = x + (y << 7);
        let v = buf2[p + 128] - ((buf0[(p + cycle0) & (buf0.length - 1)] / 5) | 0);
        buf3[p] = v < 0 ? 0 : v;
      }
    }
    for (let y = 0; y < simH - 1; y++) lineOffset[y] = lineOffset[y + 1];
    lineOffset[simH - 1] = (Math.sin(loopCycle / 14) * 16 + Math.sin(loopCycle / 15) * 14 + Math.sin(loopCycle / 16) * 12) | 0;

    if (gradCycle0 > 0) gradCycle0 -= 4;
    if (gradCycle1 > 0) gradCycle1 -= 4;
    if (!gradCycle0 && !gradCycle1 && (Math.random() * 2000 | 0) === 0) {
      if (Math.random() < 0.5) gradCycle0 = 1024; else gradCycle1 = 1024;
    }
  }

  function drawFlames() {
    if (gradCycle0 > 0) {
      for (let i = 0; i < 256; i++) {
        if (gradCycle0 > 768) grad[i] = mix(grad0[i], grad1[i], 1024 - gradCycle0);
        else if (gradCycle0 > 256) grad[i] = grad1[i];
        else grad[i] = mix(grad1[i], grad0[i], 256 - gradCycle0);
      }
    } else if (gradCycle1 > 0) {
      for (let i = 0; i < 256; i++) {
        if (gradCycle1 > 768) grad[i] = mix(grad0[i], grad2[i], 1024 - gradCycle1);
        else if (gradCycle1 > 256) grad[i] = grad2[i];
        else grad[i] = mix(grad2[i], grad0[i], 256 - gradCycle1);
      }
    } else {
      grad.set(grad0);
    }

    ctx.clearRect(0, 0, w, displayH);
    if (bgImage) ctx.drawImage(bgImage, 0, 0, w, displayH);
    else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, displayH); }

    let img;
    try {
      img = ctx.getImageData(0, 0, w, displayH);
    } catch (e) {
      console.error('title flames: getImageData failed', e);
      return;
    }
    const px = img.data;
    let src = 0;

    if (isLeft) {
      let dst = 1152 * 4;
      for (let y = 1; y < simH - 1; y++) {
        const off = (lineOffset[y] * (simH - y) / simH) | 0;
        let step = 22 + off;
        if (step < 0) step = 0;
        src += step;
        for (let x = step; x < 128; x++) {
          const v = buf3[src++];
          if (v) {
            const c = grad[v];
            const a = v;
            const ia = 256 - a;
            const bi = dst;
            px[bi] = (((c >> 16) & 0xff) * a + px[bi] * ia) >> 8;
            px[bi + 1] = (((c >> 8) & 0xff) * a + px[bi + 1] * ia) >> 8;
            px[bi + 2] = ((c & 0xff) * a + px[bi + 2] * ia) >> 8;
          }
          dst += 4;
        }
        dst += step * 4;
      }
    } else {
      let dst = 1176 * 4;
      for (let y = 1; y < simH - 1; y++) {
        const off = (lineOffset[y] * (simH - y) / simH) | 0;
        const step = 103 - off;
        dst += off * 4;
        for (let i = 0; i < step; i++) {
          const v = buf3[src++];
          if (v) {
            const c = grad[v];
            const a = v;
            const ia = 256 - a;
            const bi = dst;
            px[bi] = (((c >> 16) & 0xff) * a + px[bi] * ia) >> 8;
            px[bi + 1] = (((c >> 8) & 0xff) * a + px[bi + 1] * ia) >> 8;
            px[bi + 2] = ((c & 0xff) * a + px[bi + 2] * ia) >> 8;
          }
          dst += 4;
        }
        src += 128 - step;
        dst += (128 - step - off) * 4;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  let timer = 0;
  let loopTimer = 0;

  return {
    start() {
      if (timer) return;
      loopTimer = Date.now();
      timer = setInterval(() => {
        flameCycle++;
        const now = Date.now();
        if (now - loopTimer >= 50) {
          loopCycle++;
          loopTimer = now;
        }
        updateFlames();
        drawFlames();
      }, 20);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = 0;
    },
  };
}
