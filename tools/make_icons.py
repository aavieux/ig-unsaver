"""Render IG Unsaver icons as PNGs with no dependencies (4x supersampled)."""
import struct, sys, zlib, os

C1 = (124, 58, 237)   # violet  #7c3aed
C2 = (224, 36, 94)    # pink    #e0245e
WHITE = (255, 255, 255)

# Shapes in unit coordinates (0..1)
RADIUS = 0.23
BOOKMARK = [(0.31, 0.20), (0.69, 0.20), (0.69, 0.82), (0.50, 0.65), (0.31, 0.82)]
BOOK_R = 0.05  # top-corner rounding of bookmark
MINUS = (0.39, 0.38, 0.61, 0.46)  # x0, y0, x1, y1


def in_rounded_rect(x, y, r):
    cx = min(max(x, r), 1 - r)
    cy = min(max(y, r), 1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def in_poly(x, y, pts):
    inside = False
    j = len(pts) - 1
    for i in range(len(pts)):
        xi, yi = pts[i]; xj, yj = pts[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def in_bookmark(x, y):
    if not in_poly(x, y, BOOKMARK):
        return False
    # round the two top corners
    x0, x1, y0 = 0.31, 0.69, 0.20
    for cx in (x0 + BOOK_R, x1 - BOOK_R):
        cy = y0 + BOOK_R
        if y < cy and abs(x - cx) > 0 and ((x < cx and cx == x0 + BOOK_R) or (x > cx and cx == x1 - BOOK_R)):
            if (x - cx) ** 2 + (y - cy) ** 2 > BOOK_R ** 2:
                return False
    return True


def pixel(x, y):
    """Return RGBA for a unit-space point."""
    if not in_rounded_rect(x, y, RADIUS):
        return (0, 0, 0, 0)
    t = (x + y) / 2
    bg = tuple(round(C1[k] + (C2[k] - C1[k]) * t) for k in range(3))
    mx0, my0, mx1, my1 = MINUS
    if in_bookmark(x, y) and not (mx0 <= x <= mx1 and my0 <= y <= my1):
        return WHITE + (255,)
    return bg + (255,)


def render(size, ss=4):
    rows = []
    n = ss * ss
    for py in range(size):
        row = bytearray([0])  # filter byte
        for px in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    r, g, b, a = pixel((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size)
                    acc[0] += r * a; acc[1] += g * a; acc[2] += b * a; acc[3] += a
            a = acc[3] / n
            if acc[3]:
                row += bytes([round(acc[0] / acc[3]), round(acc[1] / acc[3]), round(acc[2] / acc[3]), round(a)])
            else:
                row += bytes(4)
        rows.append(bytes(row))
    return png(size, size, b"".join(rows))


def png(w, h, raw):
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    for s in (16, 32, 48, 128):
        with open(os.path.join(out, f"icon{s}.png"), "wb") as f:
            f.write(render(s))
        print("wrote", s)
