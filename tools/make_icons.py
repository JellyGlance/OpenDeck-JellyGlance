"""Regenerates the plugin icons (dark tile with a glowing purple-to-cyan eye)."""
import math
import os
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "dev.nerdytech.jellyglance.sdPlugin", "icons")
P = (143, 123, 255)
C = (60, 194, 238)


def gradient(S):
    row = Image.new("RGBA", (S, 1))
    px = row.load()
    for x in range(S):
        t = x / (S - 1)
        px[x, 0] = (int(P[0] + (C[0] - P[0]) * t), int(P[1] + (C[1] - P[1]) * t), int(P[2] + (C[2] - P[2]) * t), 255)
    return row.resize((S, S))


def eye_mask(S, width):
    m = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(m)
    cx, cy, hw, k = S / 2, S / 2, S * 0.40, 0.62
    top = [(cx + x * hw, cy - k * hw * 0.62 * (1 - x * x)) for x in [i / 50 * 2 - 1 for i in range(51)]]
    bot = [(cx + x * hw, cy + k * hw * 0.62 * (1 - x * x)) for x in [i / 50 * 2 - 1 for i in range(51)]]
    w = max(2, int(S * width))
    d.line(top, fill=255, width=w, joint="curve")
    d.line(bot, fill=255, width=w, joint="curve")
    for tx in (cx - hw, cx + hw):
        d.ellipse([tx - w / 2, cy - w / 2, tx + w / 2, cy + w / 2], fill=255)
    r = int(S * 0.13)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    return m


def tile(size, width, glow=True, bg=True, flat=None):
    S = size * 4
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    if bg:
        col = Image.new("RGBA", (1, S))
        cp = col.load()
        for y in range(S):
            t = y / (S - 1)
            cp[0, y] = (int(44 - 26 * t), int(46 - 27 * t), int(62 - 36 * t), 255)
        grad = col.resize((S, S))
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=255)
        img.paste(grad, (0, 0), mask)
    m = eye_mask(S, width)
    fill = Image.new("RGBA", (S, S), flat + (255,)) if flat else gradient(S)
    if glow:
        halo = m.filter(ImageFilter.GaussianBlur(S * 0.03)).point(lambda v: int(v * 0.85))
        img = Image.alpha_composite(img, Image.composite(fill, Image.new("RGBA", (S, S), (0, 0, 0, 0)), halo))
    img = Image.alpha_composite(img, Image.composite(fill, Image.new("RGBA", (S, S), (0, 0, 0, 0)), m))
    return img.resize((size, size), Image.LANCZOS)


def save(name, size, **kw):
    tile(size, **kw).save(os.path.join(OUT, name + ".png"))
    tile(size * 2, **kw).save(os.path.join(OUT, name + "@2x.png"))


# ---- JellyGlance logo icons (assets/jellyglance-icon.svg) ----
import subprocess, io
SVG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "jellyglance-icon.svg")


def logo(px):
    png = subprocess.run(["rsvg-convert", "-w", str(px), "-h", str(px), SVG], check=True, capture_output=True).stdout
    return Image.open(io.BytesIO(png)).convert("RGBA")


def logo_tile(size, bg=True):
    S = size * 4
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    if bg:
        col = Image.new("RGBA", (1, S))
        cp = col.load()
        for y in range(S):
            t = y / (S - 1)
            cp[0, y] = (int(44 - 26 * t), int(46 - 27 * t), int(62 - 36 * t), 255)
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=255)
        img.paste(col.resize((S, S)), (0, 0), mask)
    L = int(S * 0.74)
    lg = logo(L)
    img.alpha_composite(lg, ((S - L) // 2, (S - L) // 2))
    return img.resize((size, size), Image.LANCZOS)


def white_tile(size):
    S = size * 4
    L = int(S * 0.9)
    a = logo(L).split()[3]
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    img.paste(Image.new("RGBA", (L, L), (255, 255, 255, 255)), ((S - L) // 2, (S - L) // 2), a)
    return img.resize((size, size), Image.LANCZOS)


def out(name, size, fn, **kw):
    fn(size, **kw).save(os.path.join(OUT, name + ".png"))
    fn(size * 2, **kw).save(os.path.join(OUT, name + "@2x.png"))


out("plugin", 256, logo_tile)
out("key", 72, logo_tile)
out("category", 28, white_tile)
out("action", 20, white_tile)
