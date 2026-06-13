"""Copy rs chess logo.png into client assets, stripping editor checkerboard to alpha."""
from __future__ import annotations

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "rs chess logo.png"
OUT = ROOT / "client" / "assets" / "title" / "logo.png"


def is_checkerboard_bg(r: int, g: int, b: int) -> bool:
    spread = max(r, g, b) - min(r, g, b)
    bright = min(r, g, b)
    # Photoshop/GIMP transparency grid: flat neutral grays ~240–255
    return spread <= 10 and bright >= 232


def main() -> None:
    if not SRC.exists():
        raise SystemExit(f"Missing source logo: {SRC}")
    img = Image.open(SRC).convert("RGBA")
    px = img.load()
    w, h = img.size
    cleared = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if is_checkerboard_bg(r, g, b):
                px[x, y] = (r, g, b, 0)
                cleared += 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT, "PNG")
    print(f"Wrote {OUT} ({w}x{h} RGBA), cleared {cleared} checkerboard pixels")


if __name__ == "__main__":
    main()
