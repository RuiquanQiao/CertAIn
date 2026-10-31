"""Rebuild CertAIn's Windows icon from two drawings.

`npx tauri icon design/logo/certain-app-icon.svg` makes every icon from ONE source, so the .ico's
16–48 px frames are the big drawing shrunk down, and its thin edges smear at taskbar size. This
script replaces src-tauri/icons/icon.ico (and 32x32.png) so that:

    16, 24, 32, 48 px  <- certain-app-icon-small.svg  (16-unit grid, thicker edges)
    64, 256 px         <- certain-app-icon.svg         (the master)

Run it AFTER `npx tauri icon`, from the repo root:

    $env:TEMP="$PWD\\.cache\\tmp"; $env:TMP=$env:TEMP   # keep temp files inside the project
    python design/logo/build_icons.py

Rendering uses the logo-design skill's render_png.py (headless Chrome here). The .ico is written
by hand with PNG-compressed frames (Vista+ format), standard library only.
"""
import os
import struct
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LOGO = os.path.join(ROOT, "design", "logo")
ICONS = os.path.join(ROOT, "src-tauri", "icons")
RENDER = os.path.join(ROOT, ".claude", "skills", "logo-design", "scripts", "render_png.py")
TMP = os.path.join(ROOT, ".cache", "icon-frames")

FRAMES = [
    (16, "certain-app-icon-small.svg"),
    (24, "certain-app-icon-small.svg"),
    (32, "certain-app-icon-small.svg"),
    (48, "certain-app-icon-small.svg"),
    (64, "certain-app-icon.svg"),
    (256, "certain-app-icon.svg"),
]


def render(svg: str, size: int, out: str) -> None:
    subprocess.run(
        [sys.executable, RENDER, os.path.join(LOGO, svg), "-o", out, "--size", str(size)],
        check=True,
    )


def write_ico(pngs: list[tuple[int, bytes]], out: str) -> None:
    header = struct.pack("<HHH", 0, 1, len(pngs))
    offset = 6 + 16 * len(pngs)
    entries, blobs = b"", b""
    for size, data in pngs:
        wh = 0 if size >= 256 else size  # 0 means 256 in the ICO directory
        entries += struct.pack("<BBBBHHII", wh, wh, 0, 0, 1, 32, len(data), offset)
        blobs += data
        offset += len(data)
    with open(out, "wb") as fh:
        fh.write(header + entries + blobs)


def main() -> None:
    os.makedirs(TMP, exist_ok=True)
    frames = []
    for size, svg in FRAMES:
        png = os.path.join(TMP, f"{size}.png")
        render(svg, size, png)
        with open(png, "rb") as fh:
            frames.append((size, fh.read()))
    write_ico(frames, os.path.join(ICONS, "icon.ico"))
    render("certain-app-icon-small.svg", 32, os.path.join(ICONS, "32x32.png"))
    print("wrote src-tauri/icons/icon.ico (" + ", ".join(f"{s}px" for s, _ in FRAMES) + ") and 32x32.png")


if __name__ == "__main__":
    main()
