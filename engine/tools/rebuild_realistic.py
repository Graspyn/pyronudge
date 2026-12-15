"""Rebuilds the 24 realistic exemplars on the semi-real look of spec 92b (a dark isometric action RPG: dense, gritty,
lit), starting from their versions before the package (git revision BASE) so it can run again and give the same files.

What it does to every exemplar:
- smoke and dust flipbooks become the six-way lit library set (`lib_lit_*`, smoke layers with `six_way`), lit by the
  key light and the effect's lights; fire sheets glow from the sheet (`sheet_glow`);
- ground marks become lit decals (molten cracks, burns, frost and poison pools) that cool and erode;
- 3D debris becomes lit chunks (rock, ice, bone, metal) that kick up dust where they land (events);
then each exemplar gets its own additions (EXTRA), tuned on the high isometric camera first and the side view second.

    python3 engine/tools/rebuild_realistic.py [names]    # writes effects/exemplars/realistic/*.fx.json and the
                                                         # cards' layer budget and semi-real paragraphs
"""
from __future__ import annotations

import copy
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIR = ROOT / "effects" / "exemplars" / "realistic"
BASE = "49078c2"

#: old simulated sheets -> the lit set, and whether the sheet burns (sheet_glow)
SHEETS = {
    "lib_sim_fire_body": ("lib_lit_fire_burst", True),
    "lib_sim_explosion": ("lib_lit_explosion", True),
    "lib_sim_smoke_puff": ("lib_lit_smoke_puff", False),
    "lib_sim_dust": ("lib_lit_dust_burst", False),
    "lib_sim_wisp": ("lib_lit_magic_swirl", False),
}
#: debris chunk kind and heat by palette
CHUNK = {"fire": ("rock", 2.5), "gold": ("rock", 1.2), "frost": ("ice", 0.0), "shadow": ("bone", 0.0),
         "toxic": ("rock", 0.0), "lightning": ("rock", 0.8), "arcane": ("rock", 0.0), "team_blue": ("metal", 0.0),
         "holy": ("rock", 0.0), "nature": ("rock", 0.0), "blood": ("bone", 0.0)}


def load_base(name: str) -> dict:
    txt = subprocess.run(["git", "-C", str(ROOT), "show", f"{BASE}:effects/exemplars/realistic/{name}.fx.json"],
                         check=True, capture_output=True, text=True).stdout
    return json.loads(txt)


#: lit sheets that stand on the floor (library anchor bottom): their cards stay upright, the base on the point
UPRIGHT = {"lib_lit_fire_loop", "lib_lit_smoke_column", "lib_lit_dust_burst", "lib_lit_poison_gas", "lib_lit_ice_mist"}


def lit_smoke(texture: str, **kw) -> dict:
    """A six-way lit smoke layer with the package's defaults."""
    l = {"type": "smoke", "texture": texture, "motion": 1, "six_way": 1, "depth_fade": 0.5}
    if texture in UPRIGHT:
        l["upright"] = True
    if kw.get("loop_cycles", 0) > 0:  # a loop plays its frames at about the sheet's own rate: no motion blending needed
        l["motion"] = 0
    l.update(kw)
    return l


def convert(g: dict) -> dict:
    """The rules every exemplar goes through."""
    pal = g["palette"]
    out = []
    for l in g["layers"]:
        l = copy.deepcopy(l)
        t = l["type"]
        if t == "smoke" and l.get("texture") in SHEETS:
            tex, burns = SHEETS[l["texture"]]
            l["texture"] = tex
            l.pop("normal_map", None)
            l["motion"] = 1
            l["six_way"] = 1
            if tex in UPRIGHT:
                l["upright"] = True
            if burns:
                l.update(sheet_glow=1.4, glow_hi=0.92)
                l.pop("additive", None)
        elif t == "sprite" and (l.get("textures") or [""])[0] in SHEETS and l.get("mode", 0) == 0:
            tex, burns = SHEETS[l["textures"][0]]
            l = sprite_to_smoke(l, tex, burns)
        elif t == "sprite" and (l.get("textures") or [""])[0] == "lib_fb_dust_ring_soft":
            l["textures"] = ["lib_lit_dust_ring"]
            l["motion"] = 1
            l["fb_rate"] = 0
        elif t == "ground_mark":
            mark = l.get("mark", "scorch")
            tex = l.get("texture", "")
            if mark == "crack" or tex == "lib_pt_crater_crack":
                l = to_decal(l, "molten")
            elif tex == "lib_pt_frost_patch" or pal == "frost":
                l = to_decal(l, "frost_pool")
            elif mark == "scorch" and pal == "toxic":
                l = to_decal(l, "poison_pool")
            elif mark == "scorch":
                l = to_decal(l, "burn")
        elif t == "debris":
            kind, heat = CHUNK.get(pal, ("rock", 0.0))
            l["chunk"] = kind
            if heat > 0:
                l["heat"] = heat
                l["heat_time"] = 1.0
            l["size"] = round(max(float(l.get("size", 0.14)) * 1.6, 0.16), 3)
            l.setdefault("id", "chunks")
        out.append(l)
    g["layers"] = out
    return g


def sprite_to_smoke(s: dict, tex: str, burns: bool) -> dict:
    """A sprite playing a simulated sheet -> a lit smoke layer with the same place, count, size and life."""
    n = int(s.get("count", 1))
    l = {"type": "smoke", "texture": tex, "count": n, "emit": "ring" if s.get("on_ring") else "point",
         "offset": s.get("offset", [0, 0, 0]), "radius": max(float(s.get("spread", 0.05)), 0.05),
         "speed_min": 0.0, "speed_max": 0.3, "outward": float(s.get("outward", 0.0)), "drag": 2.0,
         "rise": float(s.get("rise", 0.0)), "puff_life": float(s.get("life", 1.0)), "life_jitter": 0.2,
         "size_from": float(s.get("size_from", 1.0)), "size_to": float(s.get("size_to", 1.0)),
         "size_jitter": float(s.get("size_jitter", 0.2)), "fade_in": float(s.get("fade_in", 0.05)),
         "fade_out": float(s.get("fade_out", 0.4)), "color_at": 0.1, "smoke_sat": 0.3, "motion": 1, "six_way": 1,
         "emit_time": float(s.get("delay_jitter", 0.0)), "start": s.get("start", 0.0),
         "life": float(s.get("life", 1.0)) + float(s.get("delay_jitter", 0.0)), "opacity": s.get("opacity", 1.0)}
    if tex in UPRIGHT:
        l["upright"] = True
    if burns:
        l.update(sheet_glow=1.4, glow_hi=0.92)
    for k in ("anchor", "anchor_follow", "anchor_orient", "start_at", "intensity"):
        if k in s:
            l[k] = s[k]
    return l


def to_decal(l: dict, mark: str) -> dict:
    keep = {k: l[k] for k in ("offset", "size", "grow", "fade_in", "fade_out", "life", "start", "anchor",
                               "anchor_follow", "start_at", "cool_time", "cool_drop", "glow", "glow_end", "spin")
            if k in l}
    d = {"type": "ground_mark", "mark": mark}
    d.update(keep)
    d.pop("glow", None)  # the lit kinds' own glow
    d["erode"] = 0.45
    return d


# --- per exemplar -------------------------------------------------------------------------------------------------

def dust_on_landing(src: str = "chunks", n: int = 5, size: float = 0.7) -> dict:
    """A small lit dust puff where each chunk lands (an event of the debris layer)."""
    return lit_smoke("lib_lit_dust_burst", spawn_from=src, spawn_on="hit", spawn_max=n, count=1, emit="point",
                     offset=[0, 0.02, 0], radius=0.02, speed_min=0, speed_max=0.1, rise=0.05, puff_life=1.0,
                     size_from=size * 0.5, size_to=size, color_at=0.12, smoke_sat=0.2, opacity=0.8, life=1.0)


def key(**kw) -> dict:
    l = {"type": "light", "offset": [0, 1.2, 0], "energy": 3.0, "light_range": 5.0, "color_at": 0.8, "pop": 0.02,
         "hold": 0.05, "decay": 0.5, "life": 0.8}
    l.update(kw)
    return l


def impact_dust(anchor: str = "target:ground", start_at: str = "contact", count: int = 5, size: float = 2.2,
                opacity: float = 0.85) -> dict:
    return lit_smoke("lib_lit_dust_burst", count=count, emit="ring", offset=[0, 0.0, 0], radius=0.45, outward=1.6,
                     speed_min=0.2, speed_max=0.6, spread=40, drag=2.2, rise=0.1, puff_life=1.6, life_jitter=0.25,
                     size_from=size * 0.45, size_to=size, color_at=0.1, smoke_sat=0.25, opacity=opacity,
                     anchor=anchor, start_at=start_at, life=1.7)


def fire_burst(anchor: str, start_at: str, size: float = 2.4, count: int = 4, glow: float = 1.5, y: float = 0.5,
               life: float = 1.6) -> dict:
    return lit_smoke("lib_lit_fire_burst", count=count, emit="point", offset=[0, y, 0], radius=0.25, speed_min=0.3,
                     speed_max=1.2, spread=70, drag=2.5, rise=0.35, puff_life=life, life_jitter=0.2,
                     size_from=size * 0.5, size_to=size, grow=2.5, color_at=0.06, smoke_sat=0.25, sheet_glow=glow,
                     glow_lo=0.45, glow_hi=0.92, anchor=anchor, start_at=start_at, life=life + 0.1)


def hot_streaks(anchor: str, start_at: str, count: int = 260, speed: tuple = (4, 11), y: float = 0.4,
                spread: float = 75, life: float = 0.9, size: float = 0.014) -> dict:
    """Sparks with motion blur that bounce on the floor."""
    return {"type": "spark_field", "count": count, "offset": [0, y, 0], "direction": [0, 1, 0], "spread": spread,
            "speed_min": speed[0], "speed_max": speed[1], "gravity": 9.8, "drag": 1.0, "size": size, "stretch": 7,
            "stretch_speed": 10, "heat_from": 1, "heat_to": 0.5, "bounce": 0.35, "life": life, "anchor": anchor,
            "start_at": start_at}


EXTRA: dict[str, list[dict]] = {}


def extra(name: str, *layers: dict) -> None:
    EXTRA[name] = list(layers)


extra("area_fire",
      lit_smoke("lib_lit_fire_loop", count=4, emit="ring", offset=[0, 0, 0], radius=1.2, speed_min=0, speed_max=0,
                rise=0, puff_life=1.9, size_from=1.3, size_to=1.6, spin=0, fade_in=0.15, fade_out=0.35, color_at=0.06,
                sheet_glow=1.5, glow_hi=0.92, loop_cycles=1.2, anchor="target:ground", start=0.55, life=2.0),
      lit_smoke("lib_lit_smoke_column", count=1, emit="point", offset=[0, 0.4, 0], radius=0.6, speed_min=0,
                speed_max=0, rise=0.4, puff_life=1.6, size_from=2.2, size_to=3.4, spin=0.1, fade_in=0.3,
                fade_out=0.5, color_at=0.05, smoke_sat=0.15, loop_cycles=1, opacity=0.7, anchor="target:ground",
                start=0.9, life=1.65),
      {"type": "debris", "id": "chunks", "chunk": "rock", "heat": 3, "heat_time": 1.2, "count": 12, "origin": [0, 0.2, 0],
       "speed_min": 3, "speed_max": 6.5, "cone_deg": 50, "gravity": 14, "bounce": 0.3, "size": 0.2, "size_jitter": 0.4,
       "tumble": 9, "color_at": 0.1, "life": 1.9, "anchor": "target:ground", "start": 0.5},
      dust_on_landing(n=5, size=0.8))
extra("area_ice",
      lit_smoke("lib_lit_ice_mist", count=7, emit="ring", offset=[0, 0.2, 0], radius=0.6, outward=2.0, speed_min=0.1,
                speed_max=0.4, drag=1.5, rise=0.0, puff_life=1.8, size_from=1.2, size_to=2.8, color_at=0.22,
                smoke_sat=0.3, opacity=0.5, six_gain=0.8, anchor="target:ground", start=0.5, life=1.9),
      {"type": "debris", "id": "chunks", "chunk": "ice", "count": 14, "origin": [0, 0.3, 0], "speed_min": 3,
       "speed_max": 6.5, "cone_deg": 55, "gravity": 14, "bounce": 0.25, "size": 0.26, "size_jitter": 0.4,
       "tumble": 8, "color_at": 0.75, "life": 1.8, "anchor": "target:ground", "start": 0.5},
      dust_on_landing(n=4, size=0.6))
extra("heavy_slam",  # the wide dust burst is the converted one, made bigger (special): one draw less
      fire_burst("target:ground", "contact", size=1.6, count=2, glow=1.1, y=0.25, life=0.8),
      dust_on_landing(n=3, size=0.8))
extra("landing",
      {"type": "debris", "id": "chunks2", "chunk": "rock", "count": 12, "origin": [0, 0.15, 0], "speed_min": 2.5,
       "speed_max": 5.5, "cone_deg": 60, "gravity": 14, "bounce": 0.3, "size": 0.18, "size_jitter": 0.45, "tumble": 9,
       "color_at": 0.12, "life": 1.5, "anchor": "target:ground", "start_at": "contact"},
      dust_on_landing("chunks2", n=5, size=0.6),
      hot_streaks("target:ground", "contact", count=160, speed=(3, 8), y=0.15, life=0.7))
extra("light_hit",
      impact_dust(count=3, size=1.4, opacity=0.6),
      hot_streaks("target:chest", "contact", count=180, speed=(4, 10), y=0.0, life=0.6, size=0.012))
extra("dash",
      impact_dust(anchor="ground", start_at="contact", count=4, size=1.6, opacity=0.7))
extra("projectile",  # the fire burst and the burn mark are the converted ones, made bigger (special)
      {"type": "debris", "id": "chunks", "chunk": "rock", "heat": 2.5, "heat_time": 0.9, "count": 10,
       "origin": [0, 0.3, 0], "speed_min": 2.5, "speed_max": 6, "cone_deg": 60, "gravity": 14, "bounce": 0.3,
       "size": 0.16, "size_jitter": 0.4, "tumble": 10, "color_at": 0.1, "life": 1.4, "anchor": "target:ground",
       "start_at": "contact"},
      dust_on_landing(n=3, size=0.7),
      key(anchor="target:chest", start_at="contact", offset=[0, 0.3, 0.4], energy=5, light_range=6, decay=0.6,
          life=1.0))
extra("charge_release",
      lit_smoke("lib_lit_plasma", motion=0, count=2, emit="point", offset=[0, 0.0, 0], radius=0.05, speed_min=0, speed_max=0,
                rise=0, puff_life=1.2, size_from=0.9, size_to=1.3, spin=0.6, fade_in=0.2, fade_out=0.25,
                color_at=0.6, sheet_glow=2.4, glow_lo=0.55, glow_hi=1.0, loop_cycles=2.5, six_way=0.5,
                anchor="hand_r", anchor_follow="continuous", start=0.0, life=1.0),
      impact_dust(count=3, size=1.6, opacity=0.6))
extra("lightning_strike",
      lit_smoke("lib_lit_plasma", motion=0, count=1, emit="point", offset=[0, 0.5, 0], radius=0.1, speed_min=0, speed_max=0,
                rise=0.2, puff_life=0.7, size_from=1.8, size_to=2.4, spin=0.8, fade_in=0.05, fade_out=0.5,
                color_at=0.6, sheet_glow=3.0, glow_lo=0.55, glow_hi=1.0, loop_cycles=1.5, six_way=0.4,
                anchor="target:ground", start=0.5, life=0.8),
      impact_dust(start_at="", count=3, size=2.0, opacity=0.6) | {"start": 0.5})
extra("poison_cloud",
      lit_smoke("lib_lit_poison_gas", count=4, emit="ring", offset=[0, 0, 0], radius=1.1, speed_min=0,
                speed_max=0.15, outward=0.4, drag=1.2, rise=0.0, puff_life=1.9, size_from=1.6, size_to=2.6,
                spin=0.15, fade_in=0.3, fade_out=0.45, color_at=0.45, smoke_sat=0.7, loop_cycles=1.3, opacity=0.85,
                anchor="target:ground", start=0.85, life=1.95),
      {"type": "ground_mark", "mark": "poison_pool", "size": 3.0, "grow": 0.5, "life": 1.9, "erode": 0.45,
       "anchor": "target:ground", "start": 0.85})
extra("death_dissolve",
      lit_smoke("lib_lit_ichor_burst", count=2, emit="point", offset=[0, 1.0, 0], radius=0.1, speed_min=0,
                speed_max=0.2, rise=0, puff_life=0.8, size_from=1.2, size_to=1.8, spin=0.2, color_at=0.35,
                smoke_sat=0.8, six_way=0.6, anchor="target:chest", start=0.3, life=0.9),
      {"type": "ground_mark", "mark": "blood_pool", "size": 1.8, "grow": 0.3, "life": 1.8, "erode": 0.4,
       "anchor": "target:ground", "start": 0.45})
extra("debuff",
      lit_smoke("lib_lit_magic_swirl", count=2, emit="point", offset=[0, 0.1, 0], radius=0.1, speed_min=0,
                speed_max=0, rise=0.2, puff_life=1.3, size_from=1.8, size_to=2.4, spin=0.5, color_at=0.55,
                sheet_glow=1.6, glow_lo=0.5, glow_hi=0.9, six_way=0.6, anchor="target:ground", start=0.55, life=1.4))
extra("heal_aura",
      lit_smoke("lib_lit_magic_swirl", count=2, emit="point", offset=[0, 0.0, 0], radius=0.1, speed_min=0,
                speed_max=0, rise=0.3, puff_life=1.3, size_from=2.0, size_to=2.6, spin=0.4, color_at=0.6,
                sheet_glow=1.4, glow_lo=0.55, glow_hi=0.95, six_way=0.6, opacity=0.8, anchor="ground", start=0.05,
                life=1.4))
extra("summon",
      lit_smoke("lib_lit_smoke_puff", count=6, emit="ring", offset=[0, 0.1, 0], radius=0.8, outward=1.4,
                speed_min=0.1, speed_max=0.4, drag=2, rise=0.2, puff_life=1.3, size_from=1.0, size_to=2.2,
                color_at=0.15, smoke_sat=0.3, opacity=0.8, start=0.95, life=1.4))
extra("portal",
      lit_smoke("lib_lit_magic_swirl", count=2, emit="point", offset=[0, 0.3, 0], radius=0.1, speed_min=0,
                speed_max=0, rise=0.1, puff_life=1.6, size_from=2.2, size_to=2.8, spin=0.9, color_at=0.55,
                sheet_glow=1.6, glow_lo=0.5, glow_hi=0.95, six_way=0.6, start=0.4, life=1.7))
extra("shield_block",
      {"type": "debris", "id": "chunks", "chunk": "metal", "count": 8, "origin": [0, 1.0, 0], "speed_min": 2,
       "speed_max": 4.5, "cone_deg": 70, "gravity": 12, "bounce": 0.3, "size": 0.14, "size_jitter": 0.4, "tumble": 12,
       "color_at": 0.6, "life": 1.1, "anchor": "target:chest", "start_at": "contact"})
extra("buff",
      lit_smoke("lib_lit_fire_loop", count=4, emit="ring", offset=[0, 0, 0], radius=0.55, speed_min=0, speed_max=0,
                rise=0.2, puff_life=1.4, size_from=1.0, size_to=1.3, spin=0, fade_in=0.15, fade_out=0.4,
                color_at=0.06, sheet_glow=1.5, glow_hi=0.92, loop_cycles=1.2, opacity=0.9, anchor="ground", start=0.35, life=1.45))
extra("weapon_enchant",
      lit_smoke("lib_lit_fire_loop", count=10, emit="point", offset=[0, 0, 0], radius=0.05, emit_time=0.4,
                speed_min=0.1, speed_max=0.3, rise=0.6, puff_life=0.45, size_from=0.45, size_to=0.25, spin=0.5,
                color_at=0.06, sheet_glow=1.5, glow_hi=0.92, loop_cycles=1, anchor="weapon_tip", anchor_follow="continuous",
                start=0.1, life=0.9))
extra("pickup")
extra("beam",
      impact_dust(count=3, size=1.6, opacity=0.6))
extra("spin_strike",
      impact_dust(count=3, size=2.4, opacity=0.6),
      lit_smoke("lib_lit_plasma", motion=0, count=1, emit="point", offset=[0, 0.9, 0], radius=0.1, speed_min=0, speed_max=0,
                rise=0.1, puff_life=0.6, size_from=1.6, size_to=2.4, spin=0.8, fade_in=0.04, fade_out=0.5,
                color_at=0.6, sheet_glow=2.6, glow_lo=0.55, glow_hi=1.0, loop_cycles=1.5, six_way=0.4,
                anchor="target:ground", start_at="contact", life=0.7))
extra("campfire")
extra("torch")
extra("waterfall_mist",
      lit_smoke("lib_lit_ice_mist", count=5, emit="point", offset=[0, 0.1, 0.3], radius=0.6, emit_time=1.2,
                speed_min=0.2, speed_max=0.5, drag=1.2, rise=0.05, puff_life=1.6, size_from=1.2, size_to=2.6,
                color_at=0.3, smoke_sat=0.3, opacity=0.55, start=0, life=2.4))


def place_loop(g: dict, tex: str, **kw) -> None:
    """Campfire and torch: their many small fire puffs become a few looping lit fire flipbooks."""
    for i, l in enumerate(g["layers"]):
        if l["type"] == "smoke" and l.get("texture") == "lib_lit_fire_burst":
            g["layers"][i] = lit_smoke(tex, **kw)
            return


def special(name: str, g: dict) -> None:
    if name == "campfire":
        place_loop(g, "lib_lit_fire_loop", count=4, emit="point", offset=[0, 0.1, 0], radius=0.12, emit_time=1.2,
                   speed_min=0, speed_max=0, rise=0, puff_life=1.6, size_from=2.1, size_to=2.2, spin=0,
                   fade_in=0.25, fade_out=0.3, color_at=0.06, sheet_glow=1.5, glow_hi=0.92, loop_cycles=1.3, start=0, life=2.4)
    elif name == "torch":
        place_loop(g, "lib_lit_fire_loop", count=4, emit="point", offset=[0, 1.55, 0], radius=0.03, emit_time=1.2,
                   speed_min=0, speed_max=0, rise=0, puff_life=1.6, size_from=0.95, size_to=1.0, spin=0,
                   fade_in=0.25, fade_out=0.3, color_at=0.06, sheet_glow=1.5, glow_hi=0.92, loop_cycles=1.3, start=0, life=2.4)
    # perf budgets (docs/perf-budgets.md): every layer and every spawned copy is a draw, so the converted layers take
    # the look of the additions that would have doubled them, and big cards stay a little smaller
    for l in g["layers"]:
        tex = l.get("texture")
        if name == "heavy_slam" and tex == "lib_lit_dust_burst":
            l.update(count=7, size_to=2.6, opacity=0.85, puff_life=1.5, life=1.56)
        elif name == "projectile" and tex == "lib_lit_fire_burst":
            l.update(size_to=2.4, puff_life=1.2, life=1.26, sheet_glow=1.7)
        elif name == "projectile" and l.get("mark") == "burn":
            l.update(size=2.2, cool_time=1.0)
        elif name == "area_fire" and tex == "lib_lit_smoke_puff":
            l.update(count=2, size_from=2.4, size_to=3.6)
        elif name == "area_fire" and tex == "lib_lit_fire_burst":
            l.update(count=4, size_to=2.3, puff_life=0.95, life=1.0)
        elif name == "area_fire" and tex == "lib_lit_explosion":
            l.update(size_to=3.4)
    if name == "weapon_enchant":  # the lit smoke reads brighter than the old one: it must be gone before the end
        for l in g["layers"]:
            if l["type"] == "smoke" and l.get("texture") == "lib_lit_smoke_puff":
                l["puff_life"], l["life"], l["fade_out"] = 0.6, 0.62, 0.5
    for l in g["layers"]:
        if l["type"] == "smoke" and l.get("texture") == "lib_lit_smoke_puff" and name in ("campfire", "torch"):
            l["texture"] = "lib_lit_smoke_column"
            l["loop_cycles"] = 1
            l["upright"] = True
            l["count"] = 4
            big = name == "campfire"
            l["offset"] = [0, 1.3 if big else 2.2, 0]
            l["size_from"], l["size_to"] = (2.0, 2.8) if big else (1.2, 1.8)
            l["opacity"] = 0.65


def build(name: str) -> dict:
    g = convert(load_base("realistic__" + name))
    special(name, g)
    g["layers"] = g["layers"] + EXTRA.get(name, [])
    return g


# --- cards --------------------------------------------------------------------------------------------------------

#: one sentence per exemplar on what the package added (the rest of the card's paragraph is written from the graph)
NOTES = {
    "area_fire": "A ring of looping lit flames that stays after the burst, a lit smoke column rising out of it "
                 "and hot rock chunks thrown out that cool from orange to stone and puff dust where they land.",
    "area_ice": "Ice chunks shatter out and puff frost where they land; a lit mist rolls outward low over the floor, "
                "taken from the middle of the frost ramp so it stays grey-blue instead of white.",
    "beam": "A soft lit dust ring where the beam hits.",
    "buff": "A ring of small looping lit flames at the feet while the buff charges.",
    "campfire": "The many small fire puffs became four looping lit fire flipbooks that stand on the logs, and the "
                "smoke is the looping lit smoke column.",
    "charge_release": "A looping plasma flipbook crackles in the hand while it charges, and lit dust where it lands.",
    "dash": "Lit dust kicked up from the ground where the dash leaves.",
    "death_dissolve": "A burst of dark ichor at the chest and a glossy blood pool spreading under the body.",
    "debuff": "A slow lit magic swirl rising round the target.",
    "heal_aura": "A lit magic swirl rising round the performer's feet.",
    "heavy_slam": "A wide lit dust burst at contact, a short glow of fire in the crater and dust where the chunks land.",
    "landing": "A second ring of rock chunks with dust where they land, and hot streaks that bounce on the floor.",
    "light_hit": "A small lit dust puff and a spray of hot streaks off the chest.",
    "lightning_strike": "A plasma flipbook at the point of the strike over the burn mark with glowing embers, and lit dust.",
    "pickup": "Only the shared rules: lit sheets, lit decals and chunks.",
    "poison_cloud": "Looping lit poison gas on a ring, over a glowing poison pool that bubbles and is eaten away at "
                    "the end.",
    "portal": "A lit magic swirl turning in the portal.",
    "projectile": "A glowing fire burst at the hit, a burn mark, hot rock chunks with dust on landing and a key light "
                  "that lights the smoke from the hit.",
    "shield_block": "Metal shards (thin bent plates) knocked off the shield at contact.",
    "spin_strike": "Lit dust round the target and a plasma flash where the blade connects.",
    "summon": "A ring of lit smoke puffs rolling out as the summon arrives.",
    "torch": "The fire puffs became four looping lit fire flipbooks standing on the torch head, and the smoke is the "
             "looping lit smoke column.",
    "waterfall_mist": "Lit mist from the foot of the fall, from the middle of the ramp so it stays soft.",
    "weapon_enchant": "Small looping lit flames following the weapon's tip.",
}
#: cards whose own words described what the package replaced
WHY = {
    "campfire": ("simulated flames", "looping lit flames"),
    "torch": ("simulated fire puffs", "looping lit flames"),
}
PARTICLES = ("spark_field", "embers")


def _textures(x, out: set) -> set:
    if isinstance(x, dict):
        for v in x.values():
            _textures(v, out)
    elif isinstance(x, list):
        for v in x:
            _textures(v, out)
    elif isinstance(x, str) and x.startswith("lib_"):
        out.add(x)
    return out


def budget(g: dict) -> str:
    counts: dict[str, int] = {}
    for l in g["layers"]:
        counts[l["type"]] = counts.get(l["type"], 0) + 1
    order = sorted(counts.items(), key=lambda kv: (-kv[1], list(counts).index(kv[0])))
    gpu = sum(int(l.get("count", 0)) for l in g["layers"] if l["type"] in PARTICLES)
    return (f"**Layer budget.** {len(g['layers'])} layers: " + ", ".join(f"{n} {t}" for t, n in order)
            + f". {gpu:,} GPU particles. Library textures: " + ", ".join(sorted(_textures(g["layers"], set()))) + ".")


def look(name: str, g: dict) -> str:
    L = g["layers"]
    six = sorted({l["texture"] for l in L if l["type"] == "smoke" and l.get("six_way")})
    marks = sorted({l["mark"] for l in L if l["type"] == "ground_mark" and l.get("mark") in
                    ("molten", "burn", "frost_pool", "poison_pool", "blood_pool")})
    chunks = sorted({l["chunk"] for l in L if l["type"] == "debris" and l.get("chunk", "none") != "none"})
    landing = any(l.get("spawn_on") == "hit" for l in L)
    parts = []
    if six:
        parts.append("smoke, dust and fire play the lit simulated set (" + ", ".join(f"`{t}`" for t in six)
                     + ") with motion-vector blending, lit from six directions by the key light and the effect's "
                     "lights, fire glowing from the sheet")
    if marks:
        parts.append("the ground marks are lit decals (" + ", ".join(m.replace("_", " ") for m in marks)
                     + ") that take the lights, cool and are eaten away at the end")
    if chunks:
        parts.append("the debris is faceted lit " + " and ".join(chunks) + " chunks"
                     + (" with dust where they land" if landing else ""))
    head = ("On the high isometric camera first: " + "; ".join(parts) + ". ") if parts else ""
    return "**Semi-real look.** " + head + NOTES.get(name, "")


def card(name: str, g: dict) -> None:
    path = DIR / f"realistic__{name}.md"
    paras = path.read_text().rstrip("\n").split("\n\n")
    paras = [p for p in paras if not p.startswith("**Simulated flipbooks") and not p.startswith("**Semi-real look.**")]
    out = []
    for p in paras:
        if p.startswith("**Layer budget.**"):
            p = budget(g)
        if name in WHY:
            p = p.replace(*WHY[name])
        out.append(p)
        if p.startswith("**Why it works.**"):
            out.append(look(name, g))
    path.write_text("\n\n".join(out) + "\n")


def main(argv: list[str]) -> int:
    names = sorted(p.name[len("realistic__"):-len(".fx.json")] for p in DIR.glob("realistic__*.fx.json"))
    only = set(argv) if argv else None
    for n in names:
        if only and n not in only:
            continue
        g = build(n)
        (DIR / f"realistic__{n}.fx.json").write_text(json.dumps(g, indent=2) + "\n")
        card(n, g)
        print(n, len(g["layers"]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
