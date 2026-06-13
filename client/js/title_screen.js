import { createFlameRenderer } from './title_flames.js';

const BASE = () => window.ASSET_BASE || '';
const TITLE = () => `${BASE()}/assets/title`;
const W = 765;
const H = 503;

function loadImg(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load ' + url));
    img.src = url;
  });
}

function fitStage(stage) {
  const sx = Math.min(1, window.innerWidth / W);
  const sy = Math.min(1, window.innerHeight / H);
  const s = Math.min(sx, sy);
  stage.style.transform = `scale(${s})`;
}

export async function initTitleScreen(root) {
  const stage = root.querySelector('.title-stage');
  const b = BASE();

  const t = TITLE();
  const [bg, logo, flameL, flameR, titlebox, titlebutton, welcomeImg] = await Promise.all([
    loadImg(`${t}/bg.png`).catch(() => loadImg(`${b}/api/title/bg.png`).catch(() => null)),
    loadImg(`${t}/logo.png`),
    loadImg(`${t}/flame_bg_left.png`).catch(() => loadImg(`${b}/api/title/flame_bg_left.png`).catch(() => null)),
    loadImg(`${t}/flame_bg.png`).catch(() => loadImg(`${b}/api/title/flame_bg.png`).catch(() => null)),
    loadImg(`${t}/titlebox/0.png`).catch(() => loadImg(`${b}/api/title/titlebox/0.png`).catch(() => null)),
    loadImg(`${t}/titlebutton/0.png`).catch(() => loadImg(`${b}/api/title/titlebutton/0.png`).catch(() => null)),
    loadImg(`${t}/welcome.png`).catch(() =>
      loadImg(`${b}/api/font/b12_full.png?text=${encodeURIComponent('Welcome to RuneChess')}&rgb=ffff00`).catch(() => null)),
  ]);

  const bgEl = root.querySelector('#titleBg');
  if (bg && bgEl) {
    bgEl.src = bg.src;
    bgEl.width = W;
    bgEl.height = H;
  }

  const logoEl = root.querySelector('#titleLogo');
  if (logo && logoEl) {
    logoEl.src = logo.src;
  }

  const boxImg = root.querySelector('#titleboxImg');
  if (titlebox && boxImg) {
    boxImg.src = titlebox.src;
  }

  if (titlebutton) {
    for (const sel of ['#playBtnImg', '#soloBtnImg']) {
      const img = root.querySelector(sel);
      if (img) img.src = titlebutton.src;
    }
  }

  const welcomeEl = root.querySelector('#welcomeImg');
  if (welcomeImg && welcomeEl) {
    welcomeEl.src = welcomeImg.src;
    welcomeEl.style.display = 'block';
    root.querySelector('.title-welcome-fallback')?.remove();
  }

  const leftCanvas = root.querySelector('#titleFlamesLeft');
  const rightCanvas = root.querySelector('#titleFlamesRight');
  if (!flameL) console.warn('title: left flame mask missing');
  if (!flameR) console.warn('title: right flame mask missing');
  const flameLeft = leftCanvas ? createFlameRenderer(leftCanvas, flameL, 'left') : null;
  const flameRight = rightCanvas ? createFlameRenderer(rightCanvas, flameR, 'right') : null;
  flameLeft?.start();
  flameRight?.start();

  fitStage(stage);
  const onResize = () => fitStage(stage);
  window.addEventListener('resize', onResize);

  return () => {
    flameLeft?.stop();
    flameRight?.stop();
    window.removeEventListener('resize', onResize);
  };
}
