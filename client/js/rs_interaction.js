/**
 * 317-style top-left hover text and right-click "Choose Option" menu.
 */

const menuEl = () => document.getElementById('rsMenu');
const hoverEl = () => document.getElementById('rsHover');

export function openMenu(x, y, options) {
  const menu = menuEl();
  if (!menu) return;
  menu.replaceChildren();
  const hdr = document.createElement('div');
  hdr.className = 'hdr';
  hdr.textContent = 'Choose Option';
  menu.appendChild(hdr);
  for (const opt of options) {
    const row = document.createElement('div');
    row.className = 'opt';
    row.innerHTML = opt.label;
    row.addEventListener('click', (ev) => {
      closeMenu();
      opt.act?.(ev);
    });
    menu.appendChild(row);
  }
  menu.style.display = 'block';
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = Math.min(x, window.innerWidth - w - 2) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - h - 2) + 'px';
}

export function closeMenu() {
  const menu = menuEl();
  if (menu) menu.style.display = 'none';
}

export function setHover(html) {
  const el = hoverEl();
  if (!el) return;
  if (!html) {
    el.style.display = 'none';
    return;
  }
  el.innerHTML = html;
  el.style.display = 'block';
}

export function bindRsInteraction(canvas, {
  canInteract,
  canHover,
  myColor,
  pickAt,
  getPiece,
  getLabel,
  getSelected,
  selectSquare,
  tryMoveTo,
  onExamine,
}) {
  let downPos = null;

  function ndcFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((e.clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  function updateHover(e) {
    if (!canHover() || menuEl()?.style.display === 'block') {
      setHover(null);
      return;
    }
    const sq = pickAt(ndcFromEvent(e));
    if (!sq) {
      setHover(null);
      return;
    }
    const piece = getPiece(sq);
    const selected = getSelected();

    if (piece && selected && sq !== selected) {
      const sel = getPiece(selected);
      if (sel && piece.color !== sel.color) {
        setHover(`<span style="color:#fff">Attack</span> <span style="color:#ff0">${getLabel(sq)}</span>`);
        return;
      }
    }
    if (piece) {
      setHover(`<span style="color:#fff">Examine</span> <span style="color:#ff0">${getLabel(sq)}</span>`);
      return;
    }
    if (selected) {
      setHover(`<span style="color:#fff">Move</span> <span style="color:#ff0">${sq}</span>`);
      return;
    }
    setHover('<span style="color:#fff">Walk here</span>');
  }

  function handlePrimaryClick(sq) {
    if (!canInteract() || !sq) return;
    const piece = getPiece(sq);
    const selected = getSelected();

    if (!selected) {
      if (piece && selectSquare(sq)) return;
      return;
    }
    if (sq === selected) {
      selectSquare(null);
      return;
    }
    if (piece && piece.color === getPiece(selected)?.color) {
      selectSquare(sq);
      return;
    }
    tryMoveTo(sq);
  }

  canvas.addEventListener('contextmenu', (e) => {
    if (!canInteract()) return;
    e.preventDefault();
    const sq = pickAt(ndcFromEvent(e));
    const piece = sq ? getPiece(sq) : null;
    const selected = getSelected();
    const opts = [];

    if (piece) {
      const label = getLabel(sq);
      if (!selected && piece.color === myColor()) {
        opts.push({
          label: `Select <span style="color:#ff0">${label}</span>`,
          act: () => selectSquare(sq),
        });
      }
      if (selected && piece.color !== getPiece(selected)?.color) {
        opts.push({
          label: `Attack <span style="color:#ff0">${label}</span>`,
          act: () => tryMoveTo(sq),
        });
      }
      opts.push({
        label: `Examine <span style="color:#ff0">${label}</span>`,
        act: () => onExamine?.(sq, label),
      });
    } else if (selected && sq) {
      opts.push({
        label: `Move <span style="color:#ff0">${sq}</span>`,
        act: () => tryMoveTo(sq),
      });
    } else if (sq) {
      opts.push({
        label: 'Walk here',
        act: () => {},
      });
    }
    opts.push({ label: 'Cancel', act: () => {} });
    openMenu(e.clientX, e.clientY, opts);
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0) downPos = { x: e.clientX, y: e.clientY };
  });

  canvas.addEventListener('pointerup', (e) => {
    if (e.button !== 0 || !downPos) { downPos = null; return; }
    const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
    downPos = null;
    if (moved > 5) return;
    handlePrimaryClick(pickAt(ndcFromEvent(e)));
  });

  canvas.addEventListener('pointermove', updateHover);
  canvas.addEventListener('pointerleave', () => setHover(null));

  window.addEventListener('pointerdown', (e) => {
    if (menuEl()?.style.display === 'block' && !menuEl().contains(e.target)) closeMenu();
  });
  window.addEventListener('pointermove', (e) => {
    if (menuEl()?.style.display !== 'block') return;
    const r = menuEl().getBoundingClientRect();
    const m = 10;
    if (e.clientX < r.left - m || e.clientX > r.right + m ||
        e.clientY < r.top - m || e.clientY > r.bottom + m) {
      closeMenu();
    }
  });
}
