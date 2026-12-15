"""Simulated flipbooks: a small grid fluid solver (smoke, fire, explosions, dust, magic wisps) and a particle splash,
rendered straight into the engine encoding with two companion sheets.

Why not Blender's Mantaflow: the pip module `bpy` (5.2.3 and 4.5.4 tested) fails inside Mantaflow's own scripts
("'LevelsetGrid' object has no attribute 'setConst'"), so a smoke domain never bakes there. This module is the same
idea in numpy and scipy (already pipeline requirements): free, local, CPU only, the same output for the same seed.

The solver (per step, grid units, dt = 1):
  emit -> burn (fuel to heat, smoke and flame, with gas expansion) -> forces (buoyancy, vorticity confinement, curl
  noise) -> advect (semi-Lagrangian; MacCormack with clamping for smoke and fuel, which keeps the curls sharp) ->
  project (FFT pressure solve; a floor mirrors the grid so nothing passes through y = 0) -> dissipate.

The renderer looks along -z with an orthographic camera. Light comes from a key above, left and in front (the light
depth is marched slice by slice), plus sky light from above. Per output frame it writes:
  colour sheet  RGB = ramp value (smoke 0.05..0.30 by its light, fire 0.45..1.0 by its glow), A = coverage
  normal sheet  RGB = view-space normal * 0.5 + 0.5 (x right, y up, z to the camera), A = coverage
  motion sheet  RG = where each pixel moves by the next frame, in cell UV, 0.5 + d / (2 * MV_RANGE), B = 0, A = 255
  six-way pair  _6a RGB = light received from the right, top and front (the camera side), A = emission (fire glow)
                _6b RGB = light received from the left, bottom and back, A = coverage
The six-way pair (spec 92b) lights the smoke in the engine from any direction: each channel is the smoke's brightness
when one light shines along that axis, with self-shadowing and a little multiple scattering, so a light on the other
side of the puff shows through its thin edges and a light from below lights its belly.

The motion sheet lets the engine blend two frames along the motion instead of cross-fading them (smoke and sprite
layers, `motion`), so a 64-frame sheet plays smoothly at any speed. Covered pixels carry the density-weighted fluid
velocity; empty pixels take the vector of the nearest covered pixel, so shapes slide into empty space.

    python -m fxpipe sim3d --kind explosion --seed 1 --out sheet.png [--style realistic|toon] [--grid 96]
                           [--frames 64] [--cell 256] [--params params.json] [--preview strip.png]
writes sheet.png, sheet_n.png, sheet_mv.png, sheet_6a.png and sheet_6b.png (the companions at half the cell size).
Kinds with `loop` 1 (fire_loop, smoke_column, poison_gas, plasma) make a sheet whose last frame runs into its first:
the source keeps going, and the first quarter of the frames is cross-faded with the frames after the end.
"""
from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from typing import Any, Optional

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates
from scipy.ndimage import maximum_filter, minimum_filter
from scipy.ndimage import shift as nd_shift
from scipy.ndimage import zoom

from .common import Array, FxPipeError

#: Steps after which a phase of the advected detail coordinates restarts (spec 92b `detail`).
DETAIL_PERIOD = 24
#: Size of the periodic detail noise volume (cells); its features are about 1.5 grid cells.
DETAIL_N = 48
#: Noise cells per grid cell: detail features of about one to two grid cells.
DETAIL_SCALE = 1.6

#: Largest motion a motion sheet stores, in cell UV per frame (a pixel never moves more than this between frames).
MV_RANGE = 0.08
STYLES = ("realistic", "toon", "cel")
#: Tone steps of the cel style (spec 93b), full range so ramp_lo and ramp_hi pick the colours: shade, mid, core.
CEL_TONES = (0.36, 0.66, 0.95)


@dataclass(frozen=True)
class Param:
    lo: float
    hi: float
    what: str


#: Parameters of the look; defaults per kind in KINDS. Speeds are in grid cells per step.
PARAMS: dict[str, Param] = {
    "steps": Param(32, 400, "Simulation steps in total; the 64 frames are spread evenly over them."),
    "emit_steps": Param(1, 400, "How many steps the source keeps emitting (short = a burst, long = a stream)."),
    "radius": Param(0.02, 0.3, "Source radius as a share of the grid width."),
    "lumpy": Param(0.0, 0.8, "How uneven the source is (noise on its radius): uneven sources give uneven bodies."),
    "height": Param(0.0, 0.9, "Height of the source above the floor, as a share of the grid height."),
    "fuel": Param(0.0, 4.0, "Fuel in the source; 0 is smoke only (no fire)."),
    "smoke": Param(0.0, 4.0, "Smoke the source emits itself (besides the smoke the fire makes)."),
    "burn": Param(0.02, 0.9, "Share of the fuel that burns per step: high burns out in a flash, low burns long."),
    "expand": Param(0.0, 6.0, "Gas expansion of burning fuel: what makes an explosion punch outward."),
    "speed": Param(0.0, 6.0, "Outward speed of the source (cells per step)."),
    "up": Param(-2.0, 4.0, "Upward speed of the source."),
    "buoyancy": Param(-0.2, 0.4, "Lift of hot gas per step; negative sinks (heavy dust)."),
    "weight": Param(0.0, 0.2, "How much smoke sinks by its own density."),
    "vorticity": Param(0.0, 2.0, "Vorticity confinement: keeps and sharpens the small curls."),
    "turbulence": Param(0.0, 2.0, "Curl noise stirring the gas (wisps, lingering smoke)."),
    "cool": Param(0.0, 0.3, "How fast the heat dies per step (fire turns to smoke)."),
    "dissolve": Param(0.0, 0.2, "How fast smoke thins out per step."),
    "drag": Param(0.0, 0.3, "How fast the gas slows down per step."),
    "density": Param(0.5, 30.0, "How opaque the smoke is when rendered: low is see-through haze, high thick smoke."),
    "glow": Param(0.0, 4.0, "Brightness of the fire in the colour sheet."),
    "orbit": Param(0.0, 3.0, "Wisps: turns of the source around the centre over its emission (a spiral trail)."),
    "floor": Param(0.0, 1.0, "1 = a solid floor at the bottom of the grid (dust rolls along it)."),
    "start": Param(0.0, 0.5, "Share of the steps to skip before the first frame (leaves out an empty start)."),
    "soot": Param(0.0, 2.0, "Smoke made per unit of burnt fuel: low is a clean fire burst, high a sooty one."),
    "ring": Param(0.0, 0.4, "0 = a ball source; above 0 a ring source of this radius (share of the grid width) on the "
                  "floor, pushing outward (a ground dust ring)."),
    "pull": Param(0.0, 0.3, "Pull of the gas towards the centre: keeps a plasma ball or a swirl together."),
    "climb": Param(0.0, 1.0, "Wisps: how far the orbiting source climbs over its emission (share of the grid height)."),
    "arms": Param(1, 4, "Wisps: number of orbiting sources, evenly spaced around the circle."),
    "loop": Param(0, 1, "1 = a looping sheet: the source keeps going and the last frame runs into the first."),
    "detail": Param(0.0, 1.5, "Fine detail carried along with the flow (noise in advected coordinates): breaks soft "
                    "edges into wisps and flame tongues, more of it at a higher `upres`."),
}

#: Defaults every kind shares unless it sets its own (the parameters added in spec 92b keep the older kinds as they were).
COMMON: dict[str, float] = dict(soot=0.9, ring=0.0, pull=0.0, climb=0.55, arms=1, loop=0, detail=0.0)


@dataclass(frozen=True)
class SimKind:
    what: str
    tags: tuple[str, ...]
    anchor: str
    defaults: dict[str, float]
    value: str = "smoke"  # how the colour sheet maps light to ramp values: smoke, magic, plasma or water
    method: str = "gas"  # gas (grid solver), splash (a crown of particles) or spray (a burst of droplets)
    view: str = "side"  # side (the camera looks across the floor) or top (straight down: a flipbook for the ground)


KINDS: dict[str, SimKind] = {
    "fire_body": SimKind(
        "a fireball: a lumpy ball of fuel that ignites, rolls upward and cools into dark smoke",
        ("fire", "fireball", "smoke", "simulated"), "center",
        dict(steps=150, emit_steps=6, radius=0.11, lumpy=0.45, height=0.3, fuel=1.6, smoke=0.2, burn=0.12,
             expand=0.9, speed=0.8, up=0.6, buoyancy=0.05, weight=0.0, vorticity=0.9, turbulence=0.3, cool=0.04,
             dissolve=0.012, drag=0.02, density=9.0, glow=1.6, orbit=0.0, floor=0.0, start=0.0)),
    "explosion": SimKind(
        "an explosion: fuel that burns out in a flash, punches outward hard, then rolls up into a smoke cloud",
        ("explosion", "fire", "blast", "smoke", "simulated"), "center",
        dict(steps=160, emit_steps=3, radius=0.06, lumpy=0.6, height=0.36, fuel=2.0, smoke=0.4, burn=0.12,
             expand=2.0, speed=1.6, up=0.3, buoyancy=0.035, weight=0.0, vorticity=1.2, turbulence=0.25, cool=0.035,
             dissolve=0.01, drag=0.05, density=4.0, glow=1.1, orbit=0.0, floor=0.0, start=0.02)),
    "smoke_puff": SimKind(
        "a smoke puff: a short push of smoke that billows out, curls and thins away, no fire",
        ("smoke", "puff", "poof", "simulated"), "center",
        dict(steps=150, emit_steps=4, radius=0.1, lumpy=0.5, height=0.4, fuel=0.0, smoke=2.2, burn=0.2,
             expand=0.0, speed=1.6, up=0.4, buoyancy=0.012, weight=0.0, vorticity=1.0, turbulence=0.35, cool=0.05,
             dissolve=0.02, drag=0.06, density=7.0, glow=0.0, orbit=0.0, floor=0.0, start=0.0)),
    "dust": SimKind(
        "a dust cloud: a slam pushes dust out along the ground, it rolls, hangs low and settles",
        ("dust", "ground", "slam", "simulated"), "bottom",
        dict(steps=150, emit_steps=4, radius=0.12, lumpy=0.5, height=0.02, fuel=0.0, smoke=2.0, burn=0.2,
             expand=0.0, speed=2.4, up=0.8, buoyancy=0.0, weight=0.02, vorticity=1.0, turbulence=0.3, cool=0.05,
             dissolve=0.012, drag=0.05, density=7.0, glow=0.0, orbit=0.0, floor=1.0, start=0.0), method="gas"),
    "wisp": SimKind(
        "magic wisps: a thin glowing trail that spirals up, curls and fades",
        ("magic", "wisp", "trail", "swirl", "simulated"), "center",
        dict(steps=170, emit_steps=120, radius=0.035, lumpy=0.2, height=0.2, fuel=0.0, smoke=2.4, burn=0.2,
             expand=0.0, speed=0.3, up=1.1, buoyancy=0.0, weight=0.0, vorticity=1.4, turbulence=0.9, cool=0.05,
             dissolve=0.025, drag=0.03, density=6.0, glow=0.0, orbit=1.6, floor=0.0, start=0.05),
        value="magic"),
    "splash": SimKind(
        "a water splash: a crown of water thrown up and out from an impact, breaking into drops that fall back",
        ("water", "splash", "drops", "liquid", "simulated"), "bottom",
        dict(steps=72, emit_steps=6, radius=0.1, lumpy=0.4, height=0.02, fuel=0.0, smoke=1.0, burn=0.2,
             expand=0.0, speed=0.6, up=1.2, buoyancy=0.0, weight=0.0, vorticity=0.0, turbulence=0.3, cool=0.05,
             dissolve=0.0, drag=0.01, density=8.0, glow=0.0, orbit=0.0, floor=1.0, start=0.0),
        value="water", method="splash"),
    # --- the lit library set (spec 92b): six-way lit, looping where a loop is wanted
    "fire_burst": SimKind(
        "a fire burst: a ball of fuel that flashes outward and burns out fast, little smoke, a clean hot blast",
        ("fire", "burst", "blast", "simulated"), "center",
        dict(steps=120, emit_steps=4, radius=0.08, lumpy=0.7, height=0.32, fuel=2.0, smoke=0.0, burn=0.2,
             expand=1.5, speed=0.9, up=0.5, buoyancy=0.06, weight=0.0, vorticity=1.5, turbulence=0.5, cool=0.07,
             dissolve=0.035, drag=0.06, density=5.0, glow=1.2, orbit=0.0, floor=0.0, start=0.0, soot=0.3, detail=0.8)),
    "fire_loop": SimKind(
        "a fire that keeps burning: flames lick up from a bed of fuel on the floor and break into curls (loops)",
        ("fire", "flame", "loop", "burning", "simulated"), "bottom",
        dict(steps=150, emit_steps=150, radius=0.1, lumpy=0.8, height=0.0, fuel=0.7, smoke=0.0, burn=0.24,
             expand=0.6, speed=0.2, up=0.9, buoyancy=0.1, weight=0.0, vorticity=1.8, turbulence=1.0, cool=0.09,
             dissolve=0.06, drag=0.03, density=6.0, glow=1.1, orbit=0.0, floor=1.0, start=0.4, soot=0.3, loop=1,
             detail=0.8)),
    "smoke_column": SimKind(
        "a column of smoke: dark smoke rises steadily from the floor, widens and curls as it climbs (loops)",
        ("smoke", "column", "plume", "loop", "simulated"), "bottom",
        dict(steps=170, emit_steps=170, radius=0.09, lumpy=0.5, height=0.0, fuel=0.0, smoke=1.6, burn=0.2,
             expand=0.0, speed=0.2, up=0.8, buoyancy=0.05, weight=0.0, vorticity=1.2, turbulence=0.5, cool=0.012,
             dissolve=0.012, drag=0.03, density=6.0, glow=0.0, orbit=0.0, floor=1.0, start=0.45, loop=1, detail=0.7)),
    "dust_burst": SimKind(
        "a dust burst: a heavy impact throws a wall of dust up and out, it billows, hangs and settles",
        ("dust", "burst", "impact", "ground", "simulated"), "bottom",
        dict(steps=150, emit_steps=4, radius=0.1, lumpy=0.6, height=0.02, fuel=0.0, smoke=2.2, burn=0.2,
             expand=0.0, speed=2.0, up=1.6, buoyancy=0.0, weight=0.015, vorticity=1.2, turbulence=0.4, cool=0.05,
             dissolve=0.01, drag=0.05, density=8.0, glow=0.0, orbit=0.0, floor=1.0, start=0.0, detail=0.7)),
    "dust_ring": SimKind(
        "a ground dust ring seen from above: a shock pushes a ring of dust out along the floor, it frays and thins",
        ("dust", "ring", "ground", "shockwave", "simulated"), "center",
        dict(steps=120, emit_steps=4, radius=0.035, lumpy=0.6, height=0.0, fuel=0.0, smoke=2.0, burn=0.2,
             expand=0.0, speed=2.6, up=0.25, buoyancy=0.0, weight=0.03, vorticity=1.2, turbulence=0.5, cool=0.05,
             dissolve=0.018, drag=0.06, density=6.0, glow=0.0, orbit=0.0, floor=1.0, start=0.0, ring=0.06, detail=0.7),
        view="top"),
    "ichor_burst": SimKind(
        "a burst of blood or ichor: droplets and strings spray up and out from a hit, then fall",
        ("blood", "ichor", "spray", "droplets", "simulated"), "center",
        dict(steps=60, emit_steps=4, radius=0.05, lumpy=0.4, height=0.45, fuel=0.0, smoke=1.0, burn=0.2,
             expand=0.0, speed=1.5, up=0.9, buoyancy=0.0, weight=0.0, vorticity=0.0, turbulence=0.5, cool=0.05,
             dissolve=0.0, drag=0.02, density=9.0, glow=0.0, orbit=0.0, floor=0.0, start=0.0),
        value="water", method="spray"),
    "poison_gas": SimKind(
        "poison gas: heavy gas seeps from the floor, rolls along it in slow curls and lingers (loops)",
        ("poison", "gas", "toxic", "cloud", "loop", "simulated"), "bottom",
        dict(steps=170, emit_steps=170, radius=0.13, lumpy=0.6, height=0.0, fuel=0.0, smoke=0.9, burn=0.2,
             expand=0.0, speed=0.5, up=0.35, buoyancy=0.012, weight=0.004, vorticity=1.4, turbulence=0.8, cool=0.02,
             dissolve=0.02, drag=0.04, density=4.0, glow=0.0, orbit=0.0, floor=1.0, start=0.45, loop=1, detail=0.7)),
    "ice_mist": SimKind(
        "cold mist: a breath of freezing mist falls, hits the floor and spreads out low in thin curls",
        ("ice", "frost", "mist", "cold", "simulated"), "bottom",
        dict(steps=150, emit_steps=10, radius=0.1, lumpy=0.5, height=0.45, fuel=0.0, smoke=1.5, burn=0.2,
             expand=0.0, speed=0.9, up=-0.6, buoyancy=0.0, weight=0.05, vorticity=1.3, turbulence=0.6, cool=0.05,
             dissolve=0.02, drag=0.04, density=3.5, glow=0.0, orbit=0.0, floor=1.0, start=0.0, detail=0.7)),
    "plasma": SimKind(
        "a ball of lightning plasma: thin glowing filaments whirl inside a sphere, crackling and folding (loops)",
        ("lightning", "plasma", "energy", "ball", "loop", "simulated"), "center",
        dict(steps=150, emit_steps=150, radius=0.03, lumpy=0.3, height=0.2, fuel=0.0, smoke=1.0, burn=0.2,
             expand=0.0, speed=0.6, up=0.0, buoyancy=0.0, weight=0.0, vorticity=1.8, turbulence=1.4, cool=0.05,
             dissolve=0.15, drag=0.02, density=5.0, glow=0.0, orbit=6.0, floor=0.0, start=0.35, pull=0.12, climb=0.0,
             arms=3, loop=1, detail=0.6),
        value="plasma"),
    "magic_swirl": SimKind(
        "a magic swirl: two glowing trails spiral up around a centre and curl apart at the top",
        ("magic", "swirl", "spiral", "aura", "simulated"), "center",
        dict(steps=170, emit_steps=130, radius=0.03, lumpy=0.2, height=0.12, fuel=0.0, smoke=2.4, burn=0.2,
             expand=0.0, speed=0.35, up=1.0, buoyancy=0.0, weight=0.0, vorticity=1.4, turbulence=0.7, cool=0.05,
             dissolve=0.022, drag=0.03, density=6.0, glow=0.0, orbit=2.2, floor=0.0, start=0.05, pull=0.02, climb=0.7,
             arms=2, detail=0.6),
        value="magic"),
}


def describe() -> dict[str, Any]:
    return {
        "kinds": {k: {"what": v.what, "anchor": v.anchor, "tags": list(v.tags), "defaults": v.defaults}
                  for k, v in KINDS.items()},
        "styles": list(STYLES),
        "params": {k: {"min": p.lo, "max": p.hi, "what": p.what} for k, p in PARAMS.items()},
        "companions": {"_n": "normals (lit smoke)", "_mv": f"motion vectors, range {MV_RANGE} cell UV per frame",
                       "_6a": "six-way light: right, top, front; A = emission",
                       "_6b": "six-way light: left, bottom, back; A = coverage"},
    }


def resolve_params(kind: str, params: Optional[dict[str, Any]] = None) -> dict[str, float]:
    if kind not in KINDS:
        raise FxPipeError(f'unknown sim kind "{kind}" (use one of {", ".join(KINDS)})')
    out = dict(COMMON)
    out.update(KINDS[kind].defaults)
    for k, v in (params or {}).items():
        if k not in PARAMS:
            raise FxPipeError(f'unknown sim parameter "{k}" (see python -m fxpipe sim3d --describe)')
        p = PARAMS[k]
        try:
            fv = float(v)
        except (TypeError, ValueError) as e:
            raise FxPipeError(f'sim parameter "{k}" must be a number') from e
        if not (p.lo <= fv <= p.hi):
            raise FxPipeError(f'sim parameter "{k}" is {fv:g}, its range is {p.lo:g} to {p.hi:g}')
        out[k] = fv
    if out["emit_steps"] > out["steps"]:
        out["emit_steps"] = out["steps"]
    return out


# --- the grid solver --------------------------------------------------------------------------------------------------

class Grid:
    """Fields on an (nx, ny, nz) grid, y up. Velocity in cells per step."""

    def __init__(self, n: int, ny: int, floor: bool, rng: np.random.Generator) -> None:
        self.shape = (n, ny, n)
        self.floor = floor
        self.rng = rng
        f32 = np.float32
        self.u = np.zeros((3,) + self.shape, f32)
        self.d = np.zeros(self.shape, f32)  # smoke density
        self.fuel = np.zeros(self.shape, f32)
        self.T = np.zeros(self.shape, f32)  # heat
        self.flame = np.zeros(self.shape, f32)
        self.idx = np.indices(self.shape, dtype=f32)
        # sponge: fields fade near the walls, so nothing wraps around the periodic pressure solve
        edge = np.ones(self.shape, f32)
        m = max(3, n // 16)
        for ax, size in enumerate(self.shape):
            r = np.arange(size, dtype=f32)
            w = np.clip(np.minimum(r, size - 1 - r) / m, 0, 1)
            if ax == 1 and floor:
                w = np.clip((size - 1 - r) / m, 0, 1)
            sh = [1, 1, 1]
            sh[ax] = size
            edge *= w.reshape(sh) ** 0.5
        self.edge = edge
        shp = (self.shape[0], self.shape[1] * (2 if floor else 1), self.shape[2])
        k = [np.fft.fftfreq(s).astype(f32) * 2 * np.pi for s in shp[:2]] + [np.fft.rfftfreq(shp[2]).astype(f32) * 2 * np.pi]
        kx, ky, kz = np.meshgrid(*k, indexing="ij")
        k2 = kx * kx + ky * ky + kz * kz
        k2[0, 0, 0] = 1
        self.k = (kx, ky, kz)
        self.k2 = k2
        self.noise = self._curl_noise()
        self.tc: Optional[list[Array]] = None  # advected texture coordinates (two phases), with `detail`
        self.tc_w = 1.0  # weight of phase 0

    def start_detail(self) -> None:
        self.tc = [self.idx.copy(), self.idx.copy()]
        self.tc_age = [0, DETAIL_PERIOD // 2]

    def step_detail(self, u: Array) -> None:
        """Carry both phases along the flow; each one restarts every DETAIL_PERIOD steps, half a period apart, and the
        two are mixed so the restarting one has no weight at its restart (no pop, no smearing)."""
        assert self.tc is not None
        for i in range(2):
            self.tc[i] = np.stack([self.advect(self.tc[i][c], u) for c in range(3)])
            self.tc_age[i] += 1
            if self.tc_age[i] >= DETAIL_PERIOD:
                self.tc[i] = self.idx.copy()
                self.tc_age[i] = 0
        a = self.tc_age[0] / DETAIL_PERIOD
        self.tc_w = 1 - abs(2 * a - 1)

    def _curl_noise(self) -> Array:
        """A smooth divergence-free vector field (the curl of smoothed random potentials), unit RMS."""
        pot = np.stack([gaussian_filter(self.rng.standard_normal(self.shape).astype(np.float32), 4.0, mode="wrap")
                        for _ in range(3)])
        g = [np.gradient(p) for p in pot]
        c = np.stack([g[2][1] - g[1][2], g[0][2] - g[2][0], g[1][0] - g[0][1]])
        return c / (np.sqrt((c * c).mean()) + 1e-8)

    def advect(self, q: Array, u: Array, order: int = 1) -> Array:
        coords = self.idx - u
        return map_coordinates(q, coords, order=order, mode="nearest").astype(np.float32)

    def advect_mc(self, q: Array) -> Array:
        """MacCormack advection with clamping: second order where smooth, never new extremes."""
        fwd = self.advect(q, self.u)
        back = self.advect(fwd, -self.u)
        r = fwd + 0.5 * (q - back)
        lo = self.advect(minimum_filter(q, 2), self.u)
        hi = self.advect(maximum_filter(q, 2), self.u)
        return np.clip(r, lo, hi)

    def project(self, div_src: Optional[Array] = None) -> None:
        """Make the velocity divergence free (plus a wanted divergence: expanding gas). With a floor, the grid is
        mirrored at y = 0 (velocity y odd, the rest even), so the floor is a wall."""
        u = self.u
        src = div_src
        if self.floor:
            u = np.concatenate([u[:, :, ::-1], u], axis=2).copy()
            u[1, :, : self.shape[1]] *= -1
            if src is not None:
                src = np.concatenate([src[:, ::-1], src], axis=1)
        kx, ky, kz = self.k
        U = [np.fft.rfftn(u[i]) for i in range(3)]
        dv = (kx * U[0] + ky * U[1] + kz * U[2]) / self.k2
        if src is not None:
            # wanted divergence s: subtract its gradient potential's share (u = P(u) + grad(phi), lap(phi) = s)
            S = np.fft.rfftn(src)
            dv = dv + 1j * S / self.k2
        for i, kk in enumerate((kx, ky, kz)):
            U[i] = U[i] - kk * dv
        s = u.shape[1:]
        out = np.stack([np.fft.irfftn(U[i], s=s, axes=(0, 1, 2)).astype(np.float32) for i in range(3)])
        if self.floor:
            out = out[:, :, self.shape[1]:]
        self.u = out

    def vort_force(self, eps: float) -> Array:
        u = self.u
        gx, gy, gz = (np.gradient(u[i]) for i in range(3))
        w = np.stack([gz[1] - gy[2], gx[2] - gz[0], gy[0] - gx[1]])
        mag = np.sqrt((w * w).sum(0))
        n = np.stack(np.gradient(mag))
        n /= np.sqrt((n * n).sum(0)) + 1e-6
        return eps * np.cross(n, w, axisa=0, axisb=0, axisc=0).astype(np.float32)


def _source_mask(g: Grid, centre: tuple[float, float, float], radius: float, lumpy: float,
                 rng: np.random.Generator) -> tuple[Array, Array]:
    """A lumpy ball: (mask 0..1, unit outward direction)."""
    x, y, z = g.idx
    dx, dy, dz = x - centre[0], y - centre[1], z - centre[2]
    r = np.sqrt(dx * dx + dy * dy + dz * dz) + 1e-6
    noise = gaussian_filter(rng.standard_normal(g.shape).astype(np.float32), max(radius * 0.35, 1.0), mode="wrap")
    noise /= np.abs(noise).max() + 1e-6
    rr = radius * (1 + lumpy * noise)
    mask = np.clip((rr - r) / 1.5 + 0.5, 0, 1)
    return mask.astype(np.float32), np.stack([dx / r, dy / r, dz / r]).astype(np.float32)


def _ring_mask(g: Grid, centre: tuple[float, float, float], ring_r: float, radius: float, lumpy: float,
               rng: np.random.Generator) -> tuple[Array, Array]:
    """A lumpy ring (torus) lying on the floor: (mask 0..1, unit outward direction in the floor plane)."""
    x, y, z = g.idx
    dx, dy, dz = x - centre[0], y - centre[1], z - centre[2]
    rh = np.sqrt(dx * dx + dz * dz) + 1e-6
    tube = np.sqrt((rh - ring_r) ** 2 + dy * dy)
    noise = gaussian_filter(rng.standard_normal(g.shape).astype(np.float32), max(radius * 0.5, 1.0), mode="wrap")
    noise /= np.abs(noise).max() + 1e-6
    rr = radius * (1 + lumpy * noise)
    mask = np.clip((rr - tube) / 1.5 + 0.5, 0, 1)
    out = np.stack([dx / rh, np.zeros_like(dy), dz / rh])
    return mask.astype(np.float32), out.astype(np.float32)


def run_gas(kind: str, p: dict[str, float], seed: int, n: int, frames: int,
            on_frame: Any) -> None:
    rng = np.random.default_rng(seed)
    floor = p["floor"] > 0.5
    ny = int(round(n * 1.25))
    g = Grid(n, ny, floor, rng)
    steps = int(p["steps"])
    emit = int(p["emit_steps"])
    rad = p["radius"] * n
    cx, cz = (n - 1) / 2, (n - 1) / 2
    cy = p["height"] * ny + (rad * 0.6 if floor else 0)
    start = int(p["start"] * steps)
    picks = np.round(np.linspace(start, steps - 1, frames)).astype(int)
    pi = 0
    base_mask = None
    if p["detail"] > 0:
        g.start_detail()
    looped = p["loop"] > 0.5
    arms = max(1, int(round(p["arms"])))
    if p["pull"] > 0:
        centre_vec = np.stack([g.idx[0] - cx, g.idx[1] - (p["height"] * ny), g.idx[2] - cz]) / n
    for step in range(steps):
        if step < emit:
            if p["orbit"] > 0:
                mask = np.zeros(g.shape, np.float32)
                vel = np.zeros_like(g.u)
                for arm in range(arms):
                    a = 2 * math.pi * (p["orbit"] * step / max(emit, 1) + arm / arms)
                    rr = n * 0.16
                    c = (cx + rr * math.cos(a), cy + (ny * p["climb"]) * step / max(emit, 1), cz + rr * math.sin(a))
                    tang = np.array([-math.sin(a), 0.0, math.cos(a)], np.float32)
                    m1, out = _source_mask(g, c, rad, p["lumpy"], rng)
                    v1 = (tang * p["speed"] * 3)[:, None, None, None] + np.array([0, p["up"], 0], np.float32)[:, None, None, None]
                    v1 = v1 + out * p["speed"] * 0.3
                    vel = vel * (1 - m1) + v1 * m1
                    mask = np.maximum(mask, m1)
            elif p["ring"] > 0:
                if base_mask is None:
                    base_mask = _ring_mask(g, (cx, cy, cz), p["ring"] * n, rad, p["lumpy"], rng)
                mask, out = base_mask
                vel = out * p["speed"] + np.array([0, p["up"], 0], np.float32)[:, None, None, None]
            else:
                if base_mask is None or (looped and step % 5 == 0):
                    base_mask = _source_mask(g, (cx, cy, cz), rad, p["lumpy"], rng)
                mask, out = base_mask
                outv = out.copy()
                if floor:
                    outv[1] = np.abs(outv[1]) * 0.35
                vel = outv * p["speed"] + np.array([0, p["up"], 0], np.float32)[:, None, None, None]
            g.fuel = np.maximum(g.fuel, mask * p["fuel"])
            g.d = np.maximum(g.d, mask * p["smoke"])
            if p["fuel"] <= 0:
                g.T = np.maximum(g.T, mask * 0.3)
            if p["orbit"] > 0:
                g.u = g.u * (1 - mask) + vel
            else:
                g.u = g.u * (1 - mask) + vel * mask
        # burn
        div = None
        if p["fuel"] > 0:
            b = g.fuel * p["burn"]
            g.fuel -= b
            g.T += b * 1.0
            g.d += b * p["soot"]
            g.flame = g.flame * 0.6 + b * 2.0
            if p["expand"] > 0:
                div = gaussian_filter(b * p["expand"], 1.0)
        else:
            g.flame *= 0.0
        # forces
        f = np.zeros_like(g.u)
        f[1] += p["buoyancy"] * g.T - p["weight"] * g.d
        if p["vorticity"] > 0:
            f += g.vort_force(p["vorticity"] * 0.15)
        if p["turbulence"] > 0:
            ph = step * 0.7
            noise = np.roll(g.noise, int(ph) % n, axis=2)
            f += noise * (p["turbulence"] * 0.03) * np.clip(g.d * 2, 0, 1)
        if p["pull"] > 0:
            f -= centre_vec * (p["pull"] * 2.0)
        g.u += f
        sp = np.sqrt((g.u * g.u).sum(0))
        g.u *= np.minimum(1.0, 4.0 / (sp + 1e-6))
        # advect
        u_old = g.u
        g.u = np.stack([g.advect(u_old[i], u_old) for i in range(3)])
        g.d = g.advect_mc(g.d)
        if step % 4 == 0:
            g.d = gaussian_filter(g.d, 0.35)  # MacCormack plus confinement grows grid-size grain: take it out
        if p["fuel"] > 0:
            g.fuel = g.advect_mc(g.fuel)
            g.flame = g.advect(g.flame, u_old)
        g.T = g.advect(g.T, u_old)
        if g.tc is not None:
            g.step_detail(u_old)
        g.u *= (1 - p["drag"])
        g.u *= g.edge
        g.project(div)
        g.d *= (1 - p["dissolve"]) * g.edge
        g.T *= (1 - p["cool"])
        g.fuel *= g.edge
        while pi < len(picks) and picks[pi] == step:
            on_frame(pi, g)
            pi += 1


# --- the particle splash ---------------------------------------------------------------------------------------------

class SplashState:
    """Particles splatted onto a grid so the gas renderer can draw them as a liquid."""

    def __init__(self, shape: tuple[int, int, int]) -> None:
        self.shape = shape
        self.d = np.zeros(shape, np.float32)
        self.u = np.zeros((3,) + shape, np.float32)
        self.T = np.zeros(shape, np.float32)
        self.flame = np.zeros(shape, np.float32)


def run_splash(kind: str, p: dict[str, float], seed: int, n: int, frames: int, on_frame: Any) -> None:
    """A crown splash: particles leave a ring around the impact point with upward and outward speed, pulled together a
    little along the sheet (so it stays a sheet before it breaks into drops), fall under gravity and bounce off the
    floor with a loss. Each frame the particles are splatted (stretched along their velocity) into a density grid."""
    rng = np.random.default_rng(seed)
    ny = int(round(n * 1.25))
    shape = (n, ny, n)
    steps = int(p["steps"])
    emit = int(p["emit_steps"])
    per_step = 700
    total = per_step * emit
    cx, cz = (n - 1) / 2, (n - 1) / 2
    rad = p["radius"] * n
    ang = rng.uniform(0, 2 * np.pi, total)
    # fingers: the crown breaks into jets at a few angles
    jets = rng.uniform(0, 2 * np.pi, 9)
    near = np.min(np.abs(np.angle(np.exp(1j * (ang[:, None] - jets[None, :])))), axis=1)
    jet = np.exp(-(near / 0.18) ** 2)
    rr = rad * (1 + p["lumpy"] * 0.4 * rng.standard_normal(total))
    born = np.repeat(np.arange(emit), per_step)
    pos = np.stack([cx + rr * np.cos(ang), np.full(total, 0.5), cz + rr * np.sin(ang)], 1).astype(np.float32)
    up = p["up"] * (0.55 + 0.45 * rng.random(total) + 0.6 * jet) * (1 - 0.5 * born / max(emit, 1))
    out = p["speed"] * (0.6 + 0.5 * rng.random(total)) * (1 + 0.3 * jet)
    vel = np.stack([np.cos(ang) * out, up, np.sin(ang) * out], 1).astype(np.float32)
    vel += rng.standard_normal((total, 3)).astype(np.float32) * 0.08 * p["turbulence"]
    # the rebound jet: a column that shoots up from the centre after the crown
    nj = per_step * 3
    jb = np.full(nj, emit + 4)
    jr = rad * 0.18 * np.sqrt(rng.random(nj))
    ja = rng.uniform(0, 2 * np.pi, nj)
    jpos = np.stack([cx + jr * np.cos(ja), np.full(nj, 0.5), cz + jr * np.sin(ja)], 1).astype(np.float32)
    jvel = np.stack([np.cos(ja) * 0.05, p["up"] * (1.0 + 0.6 * rng.random(nj)), np.sin(ja) * 0.05], 1).astype(np.float32)
    pos = np.concatenate([pos, jpos])
    vel = np.concatenate([vel, jvel])
    born = np.concatenate([born, jb])
    total += nj
    size = (0.9 + 0.8 * rng.random(total)).astype(np.float32)
    gravity = 0.045
    st = SplashState(shape)
    picks = np.round(np.linspace(int(p["start"] * steps), steps - 1, frames)).astype(int)
    pi = 0
    dead = np.zeros(total, bool)
    # the camera looks down on the splash a little (tilt), so the crown reads as a ring, not a wall
    tilt = math.radians(22)
    ct, stt = math.cos(tilt), math.sin(tilt)
    centre = np.array([cx, 0.0, cz], np.float32)
    for step in range(steps):
        alive = (born <= step) & ~dead
        v = vel[alive]
        v[:, 1] -= gravity
        v *= (1 - p["drag"])
        pos[alive] += v
        vel[alive] = v
        # drops that fall back into the water are gone
        dead |= alive & (pos[:, 1] < 0.0) & (vel[:, 1] < 0)
        alive &= ~dead
        while pi < len(picks) and picks[pi] == step:
            q = pos[alive] - centre
            vv = vel[alive]
            rq = np.stack([q[:, 0], q[:, 1] * ct + q[:, 2] * stt, -q[:, 1] * stt + q[:, 2] * ct], 1)
            rv = np.stack([vv[:, 0], vv[:, 1] * ct + vv[:, 2] * stt, -vv[:, 1] * stt + vv[:, 2] * ct], 1)
            rq += np.array([cx, n * 0.3, cz], np.float32)
            _splat(st, rq, rv, size[alive], age=(step - born[alive]).astype(np.float32))
            on_frame(pi, st)
            pi += 1


def run_spray(kind: str, p: dict[str, float], seed: int, n: int, frames: int, on_frame: Any) -> None:
    """A burst of droplets from a hit in the air: most fly up and out in a cone around the hit's normal (towards the
    camera's side and up), big drops trailing strings of small ones; all fall under gravity and stretch along their
    speed. Each frame the particles are splatted into a density grid like the splash."""
    rng = np.random.default_rng(seed)
    ny = int(round(n * 1.25))
    shape = (n, ny, n)
    steps = int(p["steps"])
    emit = int(p["emit_steps"])
    per_step = 900
    total = per_step * emit
    centre = np.array([(n - 1) / 2, p["height"] * ny, (n - 1) / 2], np.float32)
    rad = p["radius"] * n
    # directions: a wide cone around up-and-sideways, a few fast jets
    d = rng.standard_normal((total, 3)).astype(np.float32)
    d[:, 1] = np.abs(d[:, 1]) * 1.2 + 0.3
    d /= np.linalg.norm(d, axis=1, keepdims=True) + 1e-6
    jets = rng.standard_normal((7, 3)).astype(np.float32)
    jets[:, 1] = np.abs(jets[:, 1]) + 0.4
    jets /= np.linalg.norm(jets, axis=1, keepdims=True)
    near = np.max(d @ jets.T, axis=1)
    jet = np.clip((near - 0.85) / 0.15, 0, 1)
    speed = p["speed"] * (0.35 + 0.65 * rng.random(total) ** 0.7) * (1 + 0.8 * jet)
    vel = d * speed[:, None] + np.array([0, p["up"], 0], np.float32) * rng.random((total, 1)).astype(np.float32)
    pos = centre + d * rad * rng.random((total, 1)).astype(np.float32)
    born = np.repeat(np.arange(emit), per_step)
    size = np.where(rng.random(total) < 0.15, 1.6, 0.7 + 0.4 * rng.random(total)).astype(np.float32)
    gravity = 0.05
    st = SplashState(shape)
    picks = np.round(np.linspace(int(p["start"] * steps), steps - 1, frames)).astype(int)
    pi = 0
    for step in range(steps):
        alive = born <= step
        v = vel[alive]
        v[:, 1] -= gravity
        v *= (1 - p["drag"])
        v += rng.standard_normal(v.shape).astype(np.float32) * 0.01 * p["turbulence"]
        pos[alive] += v
        vel[alive] = v
        while pi < len(picks) and picks[pi] == step:
            keep = alive & (pos[:, 1] > 0)
            _splat(st, pos[keep], vel[keep] * 1.4, size[keep], age=(step - born[keep]).astype(np.float32))
            on_frame(pi, st)
            pi += 1


def _splat(st: SplashState, pos: Array, vel: Array, size: Array, age: Array) -> None:
    """Stretched splats: each particle adds itself and two points back along its velocity (a streak)."""
    st.d[:] = 0
    st.u[:] = 0
    w_all = np.zeros(st.shape, np.float32)
    pts, vs, ws = [], [], []
    for s in (0.0, 0.5, 1.0):
        pts.append(pos - vel * s)
        vs.append(vel)
        ws.append(size * (1 - 0.25 * s))
    P = np.concatenate(pts)
    V = np.concatenate(vs)
    W = np.concatenate(ws)
    ijk = np.round(P).astype(int)
    ok = ((ijk >= 0) & (ijk < np.array(st.shape))).all(1)
    ijk, V, W = ijk[ok], V[ok], W[ok]
    flat = np.ravel_multi_index(ijk.T, st.shape)
    np.add.at(st.d.reshape(-1), flat, W)
    for i in range(3):
        np.add.at(st.u[i].reshape(-1), flat, W * V[:, i])
    np.add.at(w_all.reshape(-1), flat, W)
    st.d[:] = gaussian_filter(st.d, 0.9)
    for i in range(3):
        st.u[i] = gaussian_filter(st.u[i], 0.9) / (gaussian_filter(w_all, 0.9) + 1e-4)


# --- the renderer ----------------------------------------------------------------------------------------------------

#: Key light direction (towards the light): up, to the left and towards the camera.
LIGHT = np.array([-0.45, 0.8, 0.4], np.float32)
LIGHT /= np.linalg.norm(LIGHT)


@dataclass
class Shot:
    """One rendered frame at grid resolution (image rows top = high y)."""
    alpha: Array
    shade: Array  # lit radiance per coverage, 0..1
    fire: Array  # flame glow 0..
    normal: Array  # (h, w, 3) view space
    motion: Array  # (h, w, 2) cells per step, x right, y up
    six: Optional[Array] = None  # (h, w, 6) light per coverage from +x, +y, +z (front), -x, -y, -z (back)

    def mix(self, o: "Shot", t: float) -> "Shot":
        """Cross-fade towards another shot (loops): the light terms are mixed weighted by coverage."""
        a = self.alpha * (1 - t) + o.alpha * t
        wa, wb = self.alpha * (1 - t), o.alpha * t
        den = np.maximum(wa + wb, 1e-5)

        def lit(x: Array, y: Array) -> Array:
            if x.ndim == 3:
                return (x * wa[..., None] + y * wb[..., None]) / den[..., None]
            return (x * wa + y * wb) / den
        six = lit(self.six, o.six) if self.six is not None and o.six is not None else None
        return Shot(alpha=a, shade=lit(self.shade, o.shade), fire=self.fire * (1 - t) + o.fire * t,
                    normal=self.normal * (1 - t) + o.normal * t, motion=self.motion * (1 - t) + o.motion * t, six=six)


def _light_depth(sig: Array) -> Array:
    """Optical depth towards the key light, marched slice by slice from the top (light mostly from above)."""
    nx, ny, nz = sig.shape
    sx, sz = -LIGHT[0] / LIGHT[1], -LIGHT[2] / LIGHT[1]
    od = np.zeros_like(sig)
    acc = np.zeros((nx, nz), np.float32)
    step = 1.0 / LIGHT[1]
    for y in range(ny - 1, -1, -1):
        od[:, y] = acc
        acc = nd_shift(acc, (sx, sz), order=1, mode="constant") + sig[:, y] * step
    return od


class _TopView:
    """A state seen from above: the axes turned so the renderer's camera (looking along -z) looks down -y."""

    def __init__(self, s: Any) -> None:
        t = lambda a: np.ascontiguousarray(np.transpose(a, (0, 2, 1)))
        self.d = t(s.d)
        self.T = t(s.T)
        self.flame = t(s.flame)
        self.u = np.stack([t(s.u[0]), t(s.u[2]), t(s.u[1])])
        self.tc = None if getattr(s, "tc", None) is None else [np.stack([t(c[0]), t(c[2]), t(c[1])]) for c in s.tc]
        self.tc_w = getattr(s, "tc_w", 1.0)


def _six_way(sig: Array, w: Array, alpha: Array) -> Array:
    """Light per coverage along the six axes, in camera order (z index 0 nearest). Each term: the light that reaches a
    voxel straight along one axis (self-shadowing, plus a softer second term for multiple scattering), seen through the
    smoke in front of it. Returns (nx, ny, 6): +x, +y, +z (front), -x, -y, -z (back)."""
    out = []
    norm = np.maximum(alpha, 1e-4)
    for axis, sign in ((0, 1), (1, 1), (2, -1), (0, -1), (1, -1), (2, 1)):
        # sign 1: the light comes from the high end of the axis (z: index 0 is the near side, the front)
        s = np.flip(sig, axis) if sign > 0 else sig
        od = np.cumsum(s, axis=axis) - 0.5 * s
        if sign > 0:
            od = np.flip(od, axis)
        lt = 0.72 * np.exp(-od * 0.9) + 0.28 * np.exp(-od * 0.22)
        out.append((w * lt).sum(2) / norm)
    return np.stack(out, -1)


_DETAIL_NOISE: dict[int, Array] = {}


def _detail_noise() -> Array:
    """A periodic noise volume, zero mean, unit spread: two octaves of smoothed random values."""
    if DETAIL_N not in _DETAIL_NOISE:
        r = np.random.default_rng(12345)
        v = sum(gaussian_filter(r.standard_normal((DETAIL_N,) * 3).astype(np.float32), s, mode="wrap") * a
                for s, a in ((1.4, 1.0), (0.8, 0.5)))
        _DETAIL_NOISE[DETAIL_N] = (v - v.mean()) / (v.std() + 1e-8)
    return _DETAIL_NOISE[DETAIL_N]


def _up(a: Array, up: int) -> Array:
    return a if up == 1 else zoom(a, up, order=1).astype(np.float32)


def render(state: Any, p: dict[str, float], kind: SimKind, steps_per_frame: float, up: int = 1) -> Shot:
    if kind.view == "top":
        state = _TopView(state)
    d = np.maximum(state.d, 0)
    water = kind.value == "water"

    def extinction(dd: Array) -> Array:
        if water:
            # a liquid: a soft surface, not a haze
            return np.clip((dd - 0.25) * 2.0, 0, None) * p["density"] * 0.25
        return dd * p["density"] * 0.12
    sig = extinction(d)
    # what glows: the flame front plus hot gas (heat above a threshold), so fire fades through the cooling smoke
    flame = np.maximum(state.flame, 0) * 0.5 + np.maximum(state.T - 0.12, 0) * 1.6 if p["fuel"] > 0 else np.zeros_like(d)
    # camera looks along -z: index z = nz - 1 is nearest. transmittance in front of each voxel:
    sigz = sig[:, :, ::-1]
    cum = np.cumsum(sigz, axis=2)
    tv = np.exp(-(cum - sigz))  # exclusive
    absorb = 1 - np.exp(-sigz)
    w = tv * absorb
    alpha = 1 - np.exp(-cum[:, :, -1])
    # normals: density gradient, weighted where the camera sees the gas
    gd = np.gradient(gaussian_filter(d, 1.2))
    nrm = []
    for i in range(3):
        nrm.append((w * (-gd[i][:, :, ::-1])).sum(2))
    nx_, ny_, nz_ = nrm
    n = np.stack([nx_, ny_, nz_ + 0.15 * alpha * (np.abs(nx_) + np.abs(ny_) + 1e-3).mean()], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-8
    u = state.u
    ws = w.sum(2) + 1e-6
    mx = (w * u[0][:, :, ::-1]).sum(2) / ws * steps_per_frame * up
    my = (w * u[1][:, :, ::-1]).sum(2) / ws * steps_per_frame * up
    tc = getattr(state, "tc", None)
    if up > 1 or (tc is not None and p["detail"] > 0):
        # the picture itself at `up` times the grid, with the advected detail: the coarse pass above keeps the
        # normals and the motion (smooth fields), the fine pass below makes coverage, light and glow
        d = _up(d, up)
        flame = _up(flame, up)
        if tc is not None and p["detail"] > 0:
            nv = _detail_noise()
            k = DETAIL_SCALE  # noise cells per grid cell
            det = np.zeros(d.shape, np.float32)
            for ph, wt in ((0, state.tc_w), (1, 1 - state.tc_w)):
                if wt <= 1e-3:
                    continue
                c = np.stack([_up(tc[ph][i], up) * k for i in range(3)])
                det += wt * map_coordinates(nv, c, order=1, mode="grid-wrap").astype(np.float32)
            mod = np.clip(1 + p["detail"] * 0.55 * det, 0, None)
            d = d * mod
            flame = flame * mod
        sig = extinction(d)
        sigz = sig[:, :, ::-1]
        cum = np.cumsum(sigz, axis=2)
        tv = np.exp(-(cum - sigz))
        w = tv * (1 - np.exp(-sigz))
        alpha = 1 - np.exp(-cum[:, :, -1])
    od = _light_depth(sig)[:, :, ::-1]
    up_od = np.cumsum(sig[:, ::-1], axis=1)[:, ::-1][:, :, ::-1]
    key = np.exp(-od * 0.9)
    sky = np.exp(-up_od * 0.35)
    lit = 0.78 * key + 0.22 * sky
    if water:
        lit = 0.55 * key + 0.45 * sky
    rad = (w * lit).sum(2)
    shade = rad / np.maximum(alpha, 1e-4)
    fz = flame[:, :, ::-1]
    fire = (tv * fz).sum(2) * p["glow"] * 0.6

    # (x, y) arrays -> images (rows top = high y)
    def img(a: Array) -> Array:
        return np.ascontiguousarray(np.swapaxes(a, 0, 1)[::-1])

    def img_up(a: Array) -> Array:
        return img(a) if up == 1 else zoom(img(a), up, order=1).astype(np.float32)
    nimg = np.stack([img_up(n[..., 0]), img_up(n[..., 1]), img_up(n[..., 2])], -1)
    six = _six_way(sigz, w, alpha)
    six_img = np.stack([img(np.clip(six[..., i], 0, 1.5)) for i in range(6)], -1)
    return Shot(alpha=img(alpha), shade=img(np.clip(shade, 0, 1.5)), fire=img(fire), normal=nimg,
                motion=np.stack([img_up(mx), img_up(my)], -1), six=six_img)


# --- frames to sheets ------------------------------------------------------------------------------------------------

def _value(kind: SimKind, s: Shot, style: str) -> tuple[Array, Array]:
    """Colour sheet value and alpha (both 0..1) from one shot."""
    a = np.clip(s.alpha, 0, 1)
    sh = np.clip(s.shade, 0, 1.2) / 1.2
    if kind.value == "plasma":
        # filaments: bright where thin strands overlap, a hot white core
        v = 0.45 + 0.55 * np.clip(a * 1.8, 0, 1) ** 0.7
        fire_w = np.zeros_like(a)
    elif kind.value == "magic":
        # wisps glow: thin parts dimmer, dense cores bright
        v = 0.35 + 0.45 * sh + 0.2 * np.clip(a * 1.5, 0, 1)
        fire_w = np.zeros_like(a)
    elif kind.value == "water":
        spec = np.clip((s.normal[..., 1] * 0.6 - s.normal[..., 0] * 0.4 + s.normal[..., 2] * 0.3), 0, 1) ** 6
        rim = np.clip(1 - s.normal[..., 2], 0, 1) ** 2
        v = 0.38 + 0.25 * sh + 0.25 * rim + 0.5 * spec
        fire_w = np.zeros_like(a)
    else:
        v = 0.05 + 0.25 * sh
        f = np.clip(s.fire, 0, None)
        fire_w = np.clip(f * 1.6, 0, 1) ** 0.8
        # hot core white, edges orange: the glow sets the ramp position, lit by the smoke's own shading a little
        vf = 0.45 + 0.55 * np.clip(f * 0.45, 0, 1) ** 0.85 * (0.85 + 0.15 * sh)
        v = v * (1 - fire_w) + vf * fire_w
        a = np.maximum(a, np.clip(f * 2.0, 0, 1))
    if style == "toon":
        soft_a = gaussian_filter(a, 1.5)
        a = np.clip((soft_a - 0.28) / 0.06, 0, 1)
        if kind.value == "smoke":
            sm_bands = np.array([0.07, 0.15, 0.25])
            fi_bands = np.array([0.55, 0.78, 0.97])
            sv = sm_bands[np.clip((sh * 3).astype(int), 0, 2)]
            fv = fi_bands[np.clip((np.clip(s.fire, 0, 1) ** 0.6 * 3).astype(int), 0, 2)]
            v = np.where(fire_w > 0.45, fv, sv)
        else:
            q = np.clip(((v - 0.3) / 0.7 * 3).astype(int), 0, 2)
            v = np.array([0.42, 0.66, 0.92])[q]
    if style == "cel":
        return _cel(kind, s, v, a, fire_w)
    return np.clip(v, 0, 1).astype(np.float32), np.clip(a, 0, 1).astype(np.float32)


def _cel(kind: SimKind, s: Shot, v: Array, a: Array, fire_w: Array) -> tuple[Array, Array]:
    """The cel style (spec 93b): a hard silhouette with a short alpha ramp just inside it (so the engine's toon cut can
    draw a dark outline there: sprite `toon` and `outline`), and the value in three flat tone steps (CEL_TONES) instead
    of smooth light. Fire steps by its heat (a white core inside hot tongues inside the element colour), everything else
    by its light; specks smaller than a few pixels are dropped, so the shape reads as clean painted tongues and lobes."""
    from scipy.ndimage import label

    px = a.shape[0] / 256.0  # pixels of this picture per pixel of a 256 cell
    soft = gaussian_filter(a, 1.2 * px)
    mask = soft > 0.3
    lab, n = label(mask)
    if n > 1:
        sizes = np.bincount(lab.ravel())
        keep = sizes >= (14 * px) ** 2
        keep[0] = False
        mask = keep[lab]
    inside = distance_transform_edt(mask)
    alpha = np.clip(inside / max(5.0 * px, 1.0), 0, 1)
    lo, mid, hi = CEL_TONES
    if kind.value == "smoke" and float(fire_w.max()) > 0.05:
        heat = gaussian_filter(np.clip(s.fire, 0, None), 1.0 * px)
        h = np.clip(heat * 0.45, 0, 1) ** 0.85
        hot = h[fire_w > 0.3]
        # the core is the hottest fifth at most and the tongues the next two fifths: never a white blob, and as the
        # fire cools the core goes first, then the tongues
        t_hi = max(0.4, float(np.percentile(hot, 78))) if hot.size else 0.4
        t_mid = max(0.15, float(np.percentile(hot, 38))) if hot.size else 0.15
        tone = np.where(h > t_hi, hi, np.where(h > t_mid, mid, lo))
        # where there is no flame at all the body is smoke: the shade step, darker still where the light does not reach
        sm = np.clip(s.shade, 0, 1.2) / 1.2
        smoke_tone = np.where(sm > 0.45, lo, lo * 0.55)
        tone = np.where(gaussian_filter(fire_w, 1.0 * px) > 0.3, tone, smoke_tone)
    else:
        vv = gaussian_filter(v, 1.0 * px)
        span = max(float(np.percentile(vv[mask], 97)) - float(np.percentile(vv[mask], 5)), 1e-3) if mask.any() else 1.0
        base = float(np.percentile(vv[mask], 5)) if mask.any() else 0.0
        q = np.clip((vv - base) / span, 0, 1)
        tone = np.where(q > 0.72, hi, np.where(q > 0.36, mid, lo))
    return tone.astype(np.float32), alpha.astype(np.float32)


@dataclass
class SimResult:
    sheet: Image.Image
    normals: Image.Image
    motion: Image.Image
    info: dict[str, Any] = field(default_factory=dict)
    six_a: Optional[Image.Image] = None
    six_b: Optional[Image.Image] = None


def _crop_box(alphas: list[Array], anchor: str, pad: float = 0.06) -> tuple[int, int, int]:
    """A square box (x0, y0, size) holding every frame's coverage."""
    union = np.max(np.stack(alphas), 0)
    ys, xs = np.nonzero(union > 0.02)
    h, w = union.shape
    if len(xs) == 0:
        raise FxPipeError("the simulation left nothing to see (try more smoke or fuel)")
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    size = int(math.ceil(max(x1 - x0, y1 - y0) * (1 + 2 * pad)))
    cx = (x0 + x1) / 2
    bx = int(round(cx - size / 2))
    if anchor == "bottom":
        by = y1 + int(pad * size * 0.3) - size
    else:
        by = int(round((y0 + y1) / 2 - size / 2))
    return bx, by, size


def _cut(a: Array, bx: int, by: int, size: int, fill: float = 0.0) -> Array:
    h, w = a.shape[:2]
    out = np.full((size, size) + a.shape[2:], fill, np.float32)
    sx0, sy0 = max(bx, 0), max(by, 0)
    sx1, sy1 = min(bx + size, w), min(by + size, h)
    out[sy0 - by: sy1 - by, sx0 - bx: sx1 - bx] = a[sy0:sy1, sx0:sx1]
    return out


def _resize(a: Array, cell: int) -> Array:
    if a.ndim == 2:
        return np.asarray(Image.fromarray(a.astype(np.float32), "F").resize((cell, cell), Image.BICUBIC), np.float32)
    return np.stack([_resize(a[..., i], cell) for i in range(a.shape[2])], -1)


def _fill_motion(mv: Array, alpha: Array) -> Array:
    """Empty pixels take the vector of the nearest covered pixel (shapes slide into empty space)."""
    covered = alpha > 0.03
    if not covered.any():
        return np.zeros_like(mv)
    _, (iy, ix) = distance_transform_edt(~covered, return_indices=True)
    return mv[iy, ix]


def simulate(kind: str, seed: int = 1, style: str = "realistic", grid: int = 96, frames: int = 64, cell: int = 256,
             params: Optional[dict[str, Any]] = None, cols: int = 8, upres: int = 1) -> SimResult:
    """One simulation, one style. simulate_styles() renders several styles from the same run. `upres` 2 renders the
    picture at twice the grid (with `detail`, the advected noise fills in the finer structure)."""
    return simulate_styles(kind, seed, (style,), grid, frames, cell, params, cols, upres)[style]


def simulate_styles(kind: str, seed: int = 1, styles: tuple[str, ...] = STYLES, grid: int = 96, frames: int = 64,
                    cell: int = 256, params: Optional[dict[str, Any]] = None, cols: int = 8,
                    upres: int = 1) -> dict[str, SimResult]:
    for style in styles:
        if style not in STYLES:
            raise FxPipeError(f'unknown style "{style}" (use one of {", ".join(STYLES)})')
    if not (32 <= grid <= 192):
        raise FxPipeError("grid must be 32 to 192 cells")
    if upres not in (1, 2, 3):
        raise FxPipeError("upres must be 1, 2 or 3")
    if frames < 2 or frames > cols * cols:
        raise FxPipeError(f"frames must be 2 to {cols * cols}")
    k = KINDS.get(kind)
    p = resolve_params(kind, params)
    t0 = time.time()
    shots: list[Shot] = []
    looped = p["loop"] > 0.5
    extra = frames // 4 if looped else 0
    spf = max(1.0, (p["steps"] * (1 - p["start"])) / max(frames + extra - 1, 1))

    def keep(i: int, state: Any) -> None:
        shots.append(render(state, p, k, spf, upres))
    run = {"splash": run_splash, "spray": run_spray}.get(k.method, run_gas)
    run(kind, p, seed, grid, frames + extra, keep)
    if looped:
        # frame i < extra fades from the frame after the end (frames + i) into its own: the end runs into the start
        shots = [shots[frames + i].mix(shots[i], i / extra) if i < extra else shots[i] for i in range(frames)]
    sim_s = time.time() - t0
    # one crop for every style (the realistic coverage is the widest), so styles line up frame by frame
    bx, by, size = _crop_box([_value(k, s, "realistic")[1] for s in shots], k.anchor)
    return {style: _pack(k, kind, seed, style, shots, (bx, by, size), p, grid, frames, cell, cols, sim_s)
            for style in styles}


#: fire glow of the six-way sheet: [the least fire value that counts as fully hot, the curve's exponent]
FIRE_GLOW = (0.5, 1.4)


def _pack(k: SimKind, kind: str, seed: int, style: str, shots: list[Shot], box: tuple[int, int, int],
          p: dict[str, float], grid: int, frames: int, cell: int, cols: int, sim_s: float) -> SimResult:
    t0 = time.time()
    bx, by, size = box
    half = cell // 2
    sheet = np.zeros((cols * cell, cols * cell, 4), np.float32)
    nsheet = np.zeros((cols * half, cols * half, 4), np.float32)
    msheet = np.zeros((cols * half, cols * half, 4), np.float32)
    sixa = np.zeros((cols * half, cols * half, 4), np.float32)
    sixb = np.zeros((cols * half, cols * half, 4), np.float32)
    mv_max = 0.0
    for i, s in enumerate(shots):
        r, c = divmod(i, cols)
        # crop and scale the shot first, then map it to values: toon edges are cut at the sheet's resolution
        # the cel style cuts its tone steps and silhouette at twice the cell and averages down: clean, smooth edges
        ss = 2 if style == "cel" else 1
        big = Shot(alpha=np.clip(_resize(_cut(s.alpha, bx, by, size), cell * ss), 0, 1),
                   shade=_resize(_cut(s.shade, bx, by, size), cell * ss),
                   fire=_resize(_cut(s.fire, bx, by, size), cell * ss),
                   normal=_resize(_cut(s.normal, bx, by, size), cell * ss), motion=s.motion)
        vv, aa = _value(k, big, style)
        if ss > 1:
            pa = aa.reshape(cell, ss, cell, ss).mean((1, 3))
            vv = (vv * aa).reshape(cell, ss, cell, ss).sum((1, 3)) / np.maximum((aa).reshape(cell, ss, cell, ss).sum((1, 3)), 1e-6)
            vv = np.where(pa > 1e-4, vv, 0.0).astype(np.float32)
            # nothing reaches the cell's border: the last 6 % fade out, so the mip levels of one frame stay free of its
            # neighbours (a toon cut would draw their faint bleed as a box round the sprite)
            ed = np.minimum(np.arange(cell), np.arange(cell)[::-1]).astype(np.float32)
            aa = (pa * np.clip(np.minimum(ed[:, None], ed[None, :]) / (0.06 * cell), 0, 1)).astype(np.float32)
            big = Shot(alpha=_resize(big.alpha, cell), shade=_resize(big.shade, cell), fire=_resize(big.fire, cell),
                       normal=_resize(big.normal, cell), motion=s.motion)
        a = _resize(aa, half)
        sheet[r * cell:(r + 1) * cell, c * cell:(c + 1) * cell] = np.dstack([vv, vv, vv, aa])
        nn = _resize(_cut(s.normal, bx, by, size, 0.0), half)
        nn[..., 2] += 1e-3
        nn /= np.linalg.norm(nn, axis=-1, keepdims=True) + 1e-8
        ah = np.clip(a, 0, 1)
        nn = nn * ah[..., None] + np.array([0, 0, 1.0], np.float32) * (1 - ah[..., None])
        nn /= np.linalg.norm(nn, axis=-1, keepdims=True) + 1e-8
        nsheet[r * half:(r + 1) * half, c * half:(c + 1) * half] = np.dstack([nn * 0.5 + 0.5, ah])
        # motion: grid cells per frame -> cell UV per frame (image v points down)
        mv = _cut(s.motion, bx, by, size) / size
        mv[..., 1] *= -1
        mv = _fill_motion(_resize(mv, half), ah)
        mv_max = max(mv_max, float(np.percentile(np.abs(mv), 99.5)))
        enc = np.clip(0.5 + mv / (2 * MV_RANGE), 0, 1)
        msheet[r * half:(r + 1) * half, c * half:(c + 1) * half] = np.dstack([enc, np.zeros((half, half)), np.ones((half, half))])
        if s.six is not None:
            six = _resize(_cut(s.six, bx, by, size), half)
            # light terms: 1.0 = fully lit; stored so a fully lit thin edge reads 0.8 (room for the scattering term)
            six = np.clip(six / 1.25, 0, 1) ** (1 / 1.6)
            emit = _resize(_emission(k, big), half)
            sl = (slice(r * half, (r + 1) * half), slice(c * half, (c + 1) * half))
            sixa[sl] = np.dstack([six[..., 0], six[..., 1], six[..., 2], emit])
            sixb[sl] = np.dstack([six[..., 3], six[..., 4], six[..., 5], ah])
    if k.value not in ("plasma", "magic", "water"):
        # fire glow over the whole sheet, so it does not flicker from frame to frame: the hottest 0.5 % is 1, and the
        # curve keeps most of a flame's body well below its core (the engine colours it from the palette by this)
        em = sixa[..., 3]
        hot = em[em > 1e-3]
        ref = max(float(np.percentile(hot, 99.5)) if hot.size else 0.0, FIRE_GLOW[0])
        sixa[..., 3] = np.clip(em / ref, 0, 1) ** FIRE_GLOW[1]
    to8 = lambda x: Image.fromarray(np.round(np.clip(x, 0, 1) * 255).astype(np.uint8), "RGBA")
    info = {"kind": kind, "seed": seed, "style": style, "grid": [cols, cols], "frames": frames, "cell": cell,
            "anchor": k.anchor, "params": {kk: p[kk] for kk in sorted(p)}, "sim_grid": grid,
            "motion_range": MV_RANGE, "motion_p995": round(mv_max, 4), "loop": bool(p["loop"] > 0.5),
            "upres": int(round(shots[0].alpha.shape[1] / max(grid, 1))) if shots else 1,
            "view": k.view,
            "seconds": round(sim_s + time.time() - t0, 1)}
    return SimResult(sheet=to8(sheet), normals=to8(nsheet), motion=to8(msheet), info=info, six_a=to8(sixa),
                     six_b=to8(sixb))


def _emission(k: SimKind, s: Shot) -> Array:
    """How much a pixel glows by itself (the six-way sheet's A): fire for gas kinds, the glow of magic and plasma."""
    if k.value == "plasma":
        # the filaments glow, not the haze around them: coverage above its local mean, plus a little of the body
        a = np.clip(s.alpha, 0, 1)
        ridge = np.clip((a - gaussian_filter(a, max(a.shape[0] / 64, 1.0))) * 5.0, 0, 1)
        return np.clip(ridge + 0.25 * a, 0, 1)
    if k.value == "magic":
        return np.clip(s.alpha, 0, 1) ** 1.6  # the dense middle glows, the wisps much less
    if k.value == "water":
        return np.zeros_like(s.alpha)
    return np.clip(s.fire, 0, None)  # raw: _pack scales it over the whole sheet (FIRE_GLOW)
