"""AI flipbooks: a generated picture becomes an engine flipbook sheet (port of the lab's ai_flipbook.py).

The sheet is 8 x 8 cells of 256 px (RGB = ramp value, A = alpha), the same format as the Blender flipbook sheets. Two
ways to get the moving picture:
  sheet    an image model draws the whole animation as a grid of frames in one picture. The grid is found, sliced, empty
           cells are dropped, the motion is kept centred, all frames are cropped with one square, and the 64 cells are
           filled with optical-flow in-betweens so a 12-20 frame drawing plays smoothly. A drifting ending is replaced
           with a code-made fade.
  animate  one painted still is animated in code: grow, turbulent warp, rise, dissolve from thin parts inwards and
           cool from hot to smoke values. Always stable and centred.

No generation happens here: the picture comes in as a file (the app generates it). Use a result in an effect like any
flipbook: a Sprite layer with textures [name], grid (8, 8), frames 64.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, Optional

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, center_of_mass, gaussian_filter, label, map_coordinates

from .common import Array, FxPipeError, parse_grid, sm

try:
    import cv2
except ImportError:  # in-betweens fall back to cross-fades
    cv2 = None

Encode = Literal["fire", "smoke", "glow"]
Mode = Literal["sheet", "animate"]


@dataclass(frozen=True)
class Anim:
    """animate mode: start scale, growth ease, warp amount, rise, erosion range, cooling, spin."""

    s0: float
    grow: float
    warp: float
    rise: float
    erode: tuple[float, float]
    cool: float
    spin: float


@dataclass(frozen=True)
class FlipKind:
    enc: Encode
    anim: Anim


#: Value encoding and animate preset per kind. The prompt texts per kind are in prompts.json.
KINDS: dict[str, FlipKind] = {
    "burst": FlipKind("fire", Anim(0.25, 3.0, 0.05, 0.06, (0.15, 1.05), 0.85, 0.0)),
    "puff": FlipKind("smoke", Anim(0.35, 2.5, 0.04, 0.08, (0.1, 1.05), 0.0, 0.0)),
    "flame": FlipKind("fire", Anim(0.6, 4.0, 0.08, 0.12, (0.0, 1.0), 0.4, 0.0)),
    "magic": FlipKind("glow", Anim(0.2, 4.0, 0.03, 0.0, (0.1, 1.0), 0.0, 0.25)),
    "splash": FlipKind("glow", Anim(0.3, 3.0, 0.03, 0.0, (0.1, 1.05), 0.0, 0.0)),
}


@dataclass
class FlipbookOptions:
    kind: str = "burst"
    mode: Mode = "sheet"
    #: force the grid of the input picture, COLSxROWS ("" = detect)
    grid: str = ""
    encode: str = ""
    seed: int = 1
    frames: int = 64
    cell: int = 256
    #: margin around the union crop
    fit: float = 0.12
    #: 0..1: pull each frame's centre to the sequence centre
    stabilize: float = 0.8
    #: sheet: keep this share of upward drift when stabilizing
    keep_rise: float = 0.5
    inbetween: Literal["flow", "blend", "hold"] = "flow"
    #: >1 spends more cells on the start (the snap)
    warp: float = 1.0
    #: use only the first N drawn frames (then the code-made ending)
    keep_frames: int = 0
    #: auto: replace a drifting AI ending with a code-made fade
    tail: Literal["auto", "keep", "force"] = "auto"
    #: posterize values into N toon bands per range (0 = off)
    bands: int = 0


@dataclass
class FlipbookResult:
    sheet: Image.Image
    #: the cells as (value, alpha) float arrays, for previews
    cells: list[Array]
    meta: dict[str, Any] = field(default_factory=dict)


class _Run:
    """One conversion: the options plus the picture's measured black and white levels."""

    def __init__(self, raw: Image.Image, o: FlipbookOptions) -> None:
        if o.kind not in KINDS:
            raise FxPipeError(f'unknown flipbook kind "{o.kind}" (use one of {", ".join(sorted(KINDS))})')
        if o.mode not in ("sheet", "animate"):
            raise FxPipeError('mode must be "sheet" or "animate"')
        if o.encode and o.encode not in ("fire", "smoke", "glow"):
            raise FxPipeError('encode must be fire, smoke or glow')
        if not (2 <= o.frames <= 256):
            raise FxPipeError("frames must be between 2 and 256")
        self.o = o
        self.K = KINDS[o.kind]
        self.enc: str = o.encode or self.K.enc
        self.meta: dict[str, Any] = dict(kind=o.kind, mode=o.mode, encode=self.enc, seed=o.seed)
        rgb = np.asarray(raw.convert("RGB"), np.float32) / 255
        self.lum_full = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        lf = self.lum_full
        border = np.concatenate([lf[:6].ravel(), lf[-6:].ravel(), lf[:, :6].ravel(), lf[:, -6:].ravel()])
        self.BL = float(np.median(border))
        self.HI = float(np.quantile(lf, 0.999))

    # ------------------------------------------------------------ encoding (luminance on black -> value + alpha)
    def norm(self, lum: Array) -> Array:
        return np.clip((lum - self.BL - 0.02) / max(self.HI - self.BL - 0.02, 1e-3), 0, 1)

    def encode(self, n: Array) -> tuple[Array, Array]:
        """n = normalized luminance 0..1 -> (value, alpha) in ramp positions."""
        if self.enc == "smoke":
            al = sm(0.04, 0.16, n)
            v = 0.05 + 0.28 * sm(0.05, 0.95, n)
        elif self.enc == "glow":
            al = sm(0.05, 0.35, n)
            v = 0.42 + 0.58 * sm(0.1, 1.0, n)
        else:  # fire: dark greys = smoke shades, light greys = deep colour .. white
            al = sm(0.04, 0.16, n)
            v = np.where(n < 0.5, 0.05 + 0.28 * sm(0.04, 0.5, n), 0.42 + 0.58 * sm(0.5, 0.97, n))
        b = self.o.bands
        if b:
            lo = v < 0.38
            v = np.where(lo, 0.05 + np.round((v - 0.05) / 0.28 * b) / b * 0.28,
                         0.42 + np.round((v - 0.42) / 0.58 * b) / b * 0.58)
        return v.astype(np.float32), al.astype(np.float32)

    # ------------------------------------------------------------ frames from a drawn grid
    def blob_grid(self, n: Array) -> tuple[Optional[list[float]], Optional[list[float]]]:
        """Frame centres from the drawn content: blobs -> cluster their x and y centres into columns and rows. Handles
        uneven spacing (models rarely keep exact cells)."""
        H, W = n.shape
        m = binary_dilation(n > 0.12, iterations=max(2, W // 120))
        if m.mean() > 0.6:
            return None, None
        lab, k = label(m)
        if k < 2:
            return None, None
        idx = np.arange(1, k + 1)
        area = np.bincount(lab.ravel(), minlength=k + 1)[1:]
        cm = np.array(center_of_mass(n * m, lab, idx))
        big = area > area.max() * 0.03
        cm, area = cm[big], area[big]

        def clus(v: Array, size: int) -> list[float]:
            v = np.sort(v)
            groups = [[v[0]]]
            for x in v[1:]:
                (groups[-1].append(x) if x - groups[-1][-1] < size * 0.07 else groups.append([x]))
            return [float(np.mean(g)) for g in groups]

        cx, cy = clus(cm[:, 1], W), clus(cm[:, 0], H)
        if len(cx) * len(cy) < 4 or len(cx) > 10 or len(cy) > 10:
            return None, None
        sx = np.diff(cx).min() if len(cx) > 1 else W
        sy = np.diff(cy).min() if len(cy) > 1 else H
        hit = sum(1 for x in cx for y in cy if (np.hypot((cm[:, 1] - x) / sx, (cm[:, 0] - y) / sy) < 0.3).any())
        if hit < 0.75 * len(cx) * len(cy):  # stray blobs, not a grid
            return None, None
        per_col = [int((np.abs(cm[:, 1] - x) < 0.3 * sx).sum()) for x in cx]
        per_row = [int((np.abs(cm[:, 0] - y) < 0.3 * sy).sum()) for y in cy]
        if min(per_col) < 0.6 * len(cy) or min(per_row) < 0.6 * len(cx):  # a column or row made of strays
            return None, None
        return cx, cy

    @staticmethod
    def detect_grid(n: Array) -> tuple[int, int, bool]:
        """The finest COLS and ROWS whose cell borders carry (almost) no content."""
        H, W = n.shape
        m = gaussian_filter((n > 0.12).astype(np.float32), 1.5) > 0.05

        def best(axis: int, size: int) -> tuple[int, bool]:
            prof = m.mean(axis=axis)
            good = []
            for c in range(2, 11):
                cuts = [int(round(size * k / c)) for k in range(1, c)]
                band = max(2, size // 200)
                s = np.mean([prof[max(0, x - band):x + band + 1].mean() for x in cuts])
                good.append((c, s))
            ok = [c for c, s in good if s < 0.02]
            return (max(ok), True) if ok else (min(good, key=lambda t: t[1])[0], False)

        (c, okc), (r, okr) = best(0, W), best(1, H)
        return c, r, okc and okr

    def drop_lines(self, n: Array) -> Array:
        """Removes thin straight grid lines the model drew anyway (a full-length faint line in a column or row)."""
        hit = 0
        for ax in (0, 1):
            on = (n > 0.04).mean(axis=ax)  # per column (ax 0) / per row (ax 1)
            side = np.maximum(np.roll(on, 6), np.roll(on, -6))
            lines = np.nonzero((on > 0.55) & (on - side > 0.3))[0]
            for i in lines:
                sl = (slice(None), slice(max(0, i - 2), i + 3)) if ax == 0 else (slice(max(0, i - 2), i + 3), slice(None))
                n[sl] = np.where(n[sl] < 0.45, 0, n[sl])
                hit += 1
        if hit:
            self.meta["grid_lines_removed"] = hit
        return n

    def cells_from_lines(self, n: Array, ax: int) -> list[float]:
        """Cell centres along one axis (0: columns, 1: rows) from grid lines the model drew: the lines' spacing repeated
        over the picture, keeping the cells that have content. Empty when there are no evenly spaced lines. The lines are
        looked for in the picture before drop_lines (they are often fainter than its threshold)."""
        size = n.shape[1 - ax]
        on = (self.norm(self.lum_full) > 0.015).mean(axis=ax)
        side = np.maximum(np.roll(on, 6), np.roll(on, -6))
        found = [int(i) for i in np.nonzero((on > 0.55) & (on - side > 0.3))[0]]
        merged: list[int] = []
        for p in found:  # a line a few pixels wide is one line
            if merged and p - merged[-1] <= 3:
                continue
            merged.append(p)
        if len(merged) < 2:
            return []
        diffs = np.diff(merged)
        d = float(diffs.min())
        if d < 0.06 * size or any(abs(x / d - round(x / d)) > 0.04 for x in diffs):
            return []
        d = float(np.mean([x / round(x / d) for x in diffs]))
        k0 = -int(np.floor(merged[0] / d))
        prof = (n > 0.05).mean(axis=ax)  # faint smoke frames at the end count as content
        cells = []
        k = k0
        while merged[0] + k * d < size:
            lo, hi = merged[0] + k * d, merged[0] + (k + 1) * d
            if lo >= -0.02 * size and hi <= 1.02 * size and prof[max(0, int(lo)):min(size, int(hi))].sum() > 0.002 * d:
                cells.append(float(lo + d / 2))
            k += 1
        return cells

    def frames_from_sheet(self) -> list[Array]:
        o = self.o
        n = self.drop_lines(self.norm(self.lum_full))
        if (n > 0.12).mean() > 0.45:  # the model painted grey panels behind the frames: treat the panel grey as black
            hist, edges = np.histogram(n[(n > 0.05) & (n < 0.7)], 64)
            pl = float(edges[hist.argmax()] + (edges[1] - edges[0]) / 2)
            n = np.clip((n - pl - 0.04) / max(1 - pl - 0.04, 1e-3), 0, 1)
            self.meta["panel_level"] = round(pl, 3)
        H, W = n.shape
        if o.grid:
            cols, rows = parse_grid(o.grid)
            cx_ = [W * (c + 0.5) / cols for c in range(cols)]
            cy_ = [H * (r + 0.5) / rows for r in range(rows)]
            how = "forced"
        else:
            cols, rows, clean = self.detect_grid(n)
            cx_ = [W * (c + 0.5) / cols for c in range(cols)]
            cy_ = [H * (r + 0.5) / rows for r in range(rows)]
            how = "gutters"
            bx, by = self.blob_grid(n)  # uneven spacing / undercounted gutters: frames found from the drawn blobs
            if bx is not None and by is not None and (not clean or len(bx) * len(by) > cols * rows):
                cx_, cy_, how = bx, by, "blobs"
            # the grid lines the model drew (often a framed box with an empty margin around it) tell the cells
            lx, ly = self.cells_from_lines(n, 0), self.cells_from_lines(n, 1)
            if lx and ly and len(lx) * len(ly) >= 4 and len(lx) * len(ly) > len(cx_) * len(cy_):
                cx_, cy_, how = lx, ly, "lines"
        cols, rows = len(cx_), len(cy_)
        self.meta["grid_found"] = f"{cols}x{rows} ({how})"
        sx_ = np.diff(cx_).min() if cols > 1 else W
        sy_ = np.diff(cy_).min() if rows > 1 else H
        half = int(min(sx_, sy_) / 2 * 0.97)
        pad_n = np.pad(n, half + 2)
        out = []
        for r in range(rows):
            for c in range(cols):
                y, x = int(cy_[r]) + half + 2, int(cx_[c]) + half + 2
                cell = pad_n[y - half:y + half, x - half:x + half].copy()
                ring = np.concatenate([cell[:4].ravel(), cell[-4:].ravel(), cell[:, :4].ravel(), cell[:, -4:].ravel()])
                lb = float(np.median(ring))
                if lb > 0.08 and ring.std() < 0.06:  # a panel behind the cell: measure black against it
                    cell = np.clip((cell - lb - 0.03) / max(1 - lb - 0.03, 1e-3), 0, 1)
                    self.meta["panel_bg"] = round(lb, 3)
                out.append(cell)
        side = min(f.shape[0] for f in out), min(f.shape[1] for f in out)
        out = [f[:side[0], :side[1]] for f in out]
        vals = []
        for f in out:
            v, al = self.encode(f)
            vals.append(np.dstack([v, al]))
        # drop empty frames (keep order)
        mass = np.array([fr[..., 1].sum() for fr in vals])
        if mass.max() <= 0:
            raise FxPipeError("the picture is empty: no frames on the black background")
        keep = mass > mass.max() * 0.004
        vals = [fr for fr, k in zip(vals, keep) if k]
        self.meta["frames_drawn"] = int(keep.sum())
        return self.cut_tail(vals)

    def cut_tail(self, vals: list[Array]) -> list[Array]:
        """Image models keep the start of an animation but often lose the end (smoke wanders off, turns into streaks).
        Keep drawn frames while they stay near the sequence centre and keep enough mass; replace the rest with a
        code-made ending from the last good frame (cool down, rise, dissolve), so the sheet always ends cleanly."""
        o = self.o
        if o.tail == "keep":
            return vals
        h, w = vals[0].shape[:2]
        mass = np.array([f[..., 1].sum() for f in vals])
        pk = int(mass.argmax())
        cs = np.array([center_of_mass(f[..., 1]) if f[..., 1].sum() > 0 else (h / 2, w / 2) for f in vals])
        ref = cs[: pk + 1].mean(0)
        last = len(vals) - 1
        if o.keep_frames:
            last = min(last, o.keep_frames - 1)
        for i in range(pk + 1, last + 1):
            off = np.hypot(*(cs[i] - ref)) / w
            if off > 0.12 or mass[i] < mass[pk] * 0.22:
                last = i - 1
                break
        self.meta["frames_kept"] = last + 1
        if last == len(vals) - 1 and o.tail != "force" and not o.keep_frames:
            return vals
        base_f = vals[last]
        rng = np.random.default_rng(o.seed)
        dis = gaussian_filter(rng.standard_normal((h, w)).astype(np.float32), w / 40)
        dis = (dis - dis.min()) / (np.ptp(dis) + 1e-6)
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        end = []
        T = max(4, int(round((last + 1) * 0.5)))
        for k in range(1, T + 1):
            t = k / T
            dy = -0.06 * h * t * (1 if self.enc != "glow" else 0)
            g = 1 + 0.08 * t
            cy, cx = h / 2, w / 2
            sy = cy + (yy - cy) / g - dy
            sx = cx + (xx - cx) / g
            v = map_coordinates(base_f[..., 0], [sy, sx], order=1)
            al = map_coordinates(base_f[..., 1], [sy, sx], order=1)
            if self.enc == "fire":
                kc = sm(0.0, 0.7, t)
                v = v * (1 - kc) + (0.05 + 0.26 * np.clip(v, 0, 1)) * kc
            thr = 0.15 + 0.95 * t ** 1.1
            al = al * sm(thr, thr + 0.12, np.clip(0.5 * al + 0.6 * dis, 0, 1.2))
            end.append(np.dstack([v, al]).astype(np.float32))
        self.meta["frames_coded_end"] = T
        return vals[: last + 1] + end

    # ------------------------------------------------------------ frames from one still
    def frames_from_still(self) -> list[Array]:
        """Animates one painted still in code: grow, warp, rise, dissolve, cool."""
        n = self.norm(self.lum_full)
        ys, xs = np.nonzero(n > 0.1)
        if not len(ys):
            raise FxPipeError("the picture is empty: nothing to animate on the black background")
        cy, cx = (ys.min() + ys.max()) / 2, (xs.min() + xs.max()) / 2
        half = max(ys.max() - ys.min(), xs.max() - xs.min()) / 2 * 1.15
        S = 512
        yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
        u = (xx / S - 0.5) * 2
        v_ = (yy / S - 0.5) * 2  # -1..1 in the output frame
        P = self.K.anim
        rng = np.random.default_rng(self.o.seed)
        nz = [gaussian_filter(rng.standard_normal((S, S)).astype(np.float32), s) for s in (18, 7)]
        nz = [z / (z.std() + 1e-6) for z in nz]
        dis = gaussian_filter(rng.standard_normal((S, S)).astype(np.float32), 10)
        dis = (dis - dis.min()) / (np.ptp(dis) + 1e-6)
        out = []
        T = 24
        for i in range(T):
            t = i / (T - 1)
            s = P.s0 + (1 - P.s0) * (1 - (1 - min(1, t * 1.6)) ** P.grow)  # fast ease-out growth
            s *= 1 + 0.12 * t
            amp = P.warp * (0.3 + t)
            sh = int(40 * t)
            du = amp * np.roll(nz[0], -sh, 0) + 0.5 * amp * np.roll(nz[1], -2 * sh, 0)
            dv = amp * np.roll(nz[0].T, -sh, 0) + 0.5 * amp * np.roll(nz[1].T, -2 * sh, 0)
            ang = P.spin * t * np.pi
            uu = (u + du) / s
            vv = (v_ + dv + P.rise * t * 2) / s
            ru = uu * np.cos(ang) - vv * np.sin(ang)
            rv = uu * np.sin(ang) + vv * np.cos(ang)
            src = map_coordinates(n, [cy + rv * half, cx + ru * half], order=1, mode="constant", cval=0)
            val, al = self.encode(src)
            e0, e1 = P.erode
            thr = e0 + (e1 - e0) * max(0.0, (t - 0.3) / 0.7) ** 1.3
            al = al * sm(thr, thr + 0.12, np.clip(0.55 * al + 0.6 * dis * (0.6 + 0.4 * src), 0, 1.2))
            if P.cool > 0:  # hot -> smoke values over time
                k = P.cool * sm(0.15, 0.85, t)
                smoke = 0.05 + 0.28 * sm(0.0, 1.0, (val - 0.05) / 0.95)
                val = val * (1 - k) + smoke * k
            out.append(np.dstack([val.astype(np.float32), al.astype(np.float32)]))
        self.meta["frames_drawn"] = T
        return out

    # ------------------------------------------------------------ stabilize, one square crop, in-betweens, sheet
    def run(self) -> FlipbookResult:
        o = self.o
        fr = self.frames_from_sheet() if o.mode == "sheet" else self.frames_from_still()
        if len(fr) < 2:
            raise FxPipeError("found fewer than 2 frames: check the picture or give the grid (for example 4x4)")
        h, w = fr[0].shape[:2]
        cents = np.array([center_of_mass(f[..., 1]) if f[..., 1].sum() > 0 else (h / 2, w / 2) for f in fr])
        wts = np.array([f[..., 1].sum() for f in fr])
        nref = max(2, len(fr) // 3)
        ref = np.average(cents[:nref], 0, wts[:nref])
        if o.mode == "sheet" and o.stabilize > 0:
            sh = []
            for i, f in enumerate(fr):
                dy, dx = (ref - cents[i]) * o.stabilize
                if dy > 0:  # content above the reference = rising: keep part of it
                    dy *= 1 - o.keep_rise
                sh.append((dy, dx))
                yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
                fr[i] = np.dstack([map_coordinates(f[..., c], [yy - dy, xx - dx], order=1, mode="constant") for c in range(2)])
            self.meta["max_shift_px"] = float(np.abs(np.array(sh)).max())
        cov = np.max([gaussian_filter(f[..., 1], 2) for f in fr], 0)
        ys, xs = np.nonzero(cov > 0.1)
        if not len(ys):
            raise FxPipeError("the frames are empty after keying the background")
        side = int(max(np.ptp(ys), np.ptp(xs)) * (1 + 2 * o.fit)) + 2
        cy, cx = (ys.min() + ys.max()) / 2, (xs.min() + xs.max()) / 2
        C = o.cell
        gy, gx = np.mgrid[0:C, 0:C].astype(np.float32)
        sy = cy - side / 2 + (gy + 0.5) * side / C
        sx = cx - side / 2 + (gx + 0.5) * side / C
        crop = [
            np.dstack([
                map_coordinates(gaussian_filter(f[..., c], max(0.0, side / C / 2 - 0.5)), [sy, sx], order=1, mode="constant")
                for c in range(2)
            ])
            for f in fr
        ]
        cells = _inbetween(crop, o.frames, o.warp, o.inbetween, C)
        # the last cell fades out completely so a one-shot sprite never pops off
        cells[-1][..., 1] *= 0.0
        for k in range(1, 4):
            cells[-1 - k][..., 1] *= k / 4
        N = o.frames
        G = int(np.ceil(np.sqrt(N)))
        sheet = np.zeros((G * C, G * C, 4), np.float32)
        for i, c in enumerate(cells):
            r, q = divmod(i, G)
            sheet[r * C:(r + 1) * C, q * C:(q + 1) * C, 0:3] = c[..., 0:1]
            sheet[r * C:(r + 1) * C, q * C:(q + 1) * C, 3] = c[..., 1]
        img = Image.fromarray((np.clip(sheet, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
        self.meta.update(cells=N, grid=[G, G], cell_px=C)
        if cv2 is None and o.inbetween == "flow":
            self.meta["inbetween"] = "blend (opencv missing)"
        return FlipbookResult(img, cells, self.meta)


def _premul(f: Array) -> Array:
    return np.dstack([f[..., 0] * f[..., 1], f[..., 1]])


def _unpremul(p: Array) -> Array:
    al = np.clip(p[..., 1], 0, 1)
    return np.dstack([np.where(al > 1e-3, p[..., 0] / np.maximum(al, 1e-3), 0), al])


def _flow(A: Array, B: Array) -> Any:
    ga = (np.clip(A[..., 1] * (0.5 + A[..., 0] * 0.5), 0, 1) * 255).astype(np.uint8)
    gb = (np.clip(B[..., 1] * (0.5 + B[..., 0] * 0.5), 0, 1) * 255).astype(np.uint8)
    return cv2.calcOpticalFlowFarneback(ga, gb, None, 0.5, 4, 21, 5, 7, 1.5, 0)


def _warp(img: Array, fl: Any, k: float, C: int) -> Array:
    yy, xx = np.mgrid[0:C, 0:C].astype(np.float32)
    mx = (xx - k * fl[..., 0]).astype(np.float32)
    my = (yy - k * fl[..., 1]).astype(np.float32)
    return np.dstack([
        cv2.remap(np.ascontiguousarray(img[..., c]), mx, my, cv2.INTER_LINEAR, borderValue=0) for c in range(img.shape[2])
    ])


def _inbetween(crop: list[Array], N: int, warp: float, how: str, C: int) -> list[Array]:
    """Fills N cells from the drawn frames: optical-flow in-betweens (backward-warp sampling), cross-fades or holds."""
    m = len(crop)
    P_ = [_premul(f) for f in crop]
    flows: dict[int, tuple[Any, Any]] = {}
    cells = []
    for i in range(N):
        x = (i / (N - 1)) ** warp * (m - 1)
        j = min(int(x), m - 2)
        f = x - j
        if how == "hold" or f < 1e-3:
            p = P_[j] if f < 0.5 else P_[j + 1]
        elif how == "flow" and cv2 is not None:
            if j not in flows:
                flows[j] = (_flow(crop[j], crop[j + 1]), _flow(crop[j + 1], crop[j]))
            fab, fba = flows[j]
            p = (1 - f) * _warp(P_[j], fba, f, C) + f * _warp(P_[j + 1], fab, 1 - f, C)
        else:
            p = (1 - f) * P_[j] + f * P_[j + 1]
        cells.append(_unpremul(p))
    return cells


def make_flipbook(raw: Image.Image, opts: Optional[FlipbookOptions] = None) -> FlipbookResult:
    """A picture (a drawn grid of frames, or one still) -> an 8 x 8 flipbook sheet."""
    return _Run(raw, opts or FlipbookOptions()).run()
