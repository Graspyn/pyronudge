"""The rule scorer's bands (engine/tools/fx_score.py): coverage and tail limits follow the kind and the style pack, and
a full-screen impact frame does not count as the effect's coverage (spec 80a review)."""
from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("fx_score", ROOT / "engine/tools/fx_score.py")
fx_score = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fx_score)  # type: ignore[union-attr]


def test_catalogue_ticks_keep_their_bands() -> None:
    for arch in ("melee_hit", "heavy_slam", "aoe_blast", "shield_dome"):
        assert fx_score.bands_for([arch]) == fx_score.BANDS[arch]
    assert fx_score.bands_for(["hero_plague_cloud"]) == fx_score.BANDS["hero"]
    assert fx_score.bands_for(["something_new"]) == fx_score.BANDS["melee_hit"]


def test_hero_kinds_use_their_archetype_and_a_wider_limit() -> None:
    tick = fx_score.BANDS["aoe_blast"]
    hero = fx_score.bands_for(["area_ice", "stylized"], "stylized-mobile")
    assert hero["cov"][0] == tick["cov"][0] and hero["cov"][1] > tick["cov"][1]
    assert hero["cov"][1] >= 0.33  # a third of the frame at impact is in band
    assert hero["tail"][1] > tick["tail"][1]
    # the light hit was scored as a melee tick before; now it may fill a third of the frame
    assert fx_score.bands_for(["light_hit", "stylized"])["cov"][1] >= 0.33


def test_realistic_style_lingers_longer_than_stylized() -> None:
    sty = fx_score.bands_for(["heavy_slam"], "stylized-mobile")
    real = fx_score.bands_for(["heavy_slam"], "realistic")
    assert real["tail"][1] > sty["tail"][1]
    assert real["cov"][1] > sty["cov"][1]
    assert real["cov"][1] <= 0.75  # never a wall


def test_full_screen_impact_frames_are_left_out_of_the_peak() -> None:
    E = np.array([0.1, 0.2, 0.9, 0.95, 0.5, 0.45, 0.4, 0.3, 0.2])
    cov = np.array([0.02, 0.05, 1.0, 1.0, 0.3, 0.28, 0.25, 0.2, 0.1])  # frames 2 and 3: the ink frame
    top = fx_score.peak_frames(E, cov)
    assert 2 not in top and 3 not in top
    assert sorted(top.tolist()) == [4, 5, 6, 7]
    # an effect that is all flash still has peak frames
    assert len(fx_score.peak_frames(E, np.ones_like(E))) == 4
