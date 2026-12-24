#!/usr/bin/env python3
"""
Authoritative 2-Floor CAD Geometry Extractor for Livne House 3D — v6 (Option 6, 22.12.2026).
Generates public/plans/v6-option6/house-plan.json locked dead-on to the exact same fixed
GovMap Gush 19959 / Helka 297 coordinate system as v4 & v5, updates public/plans/index.json,
and runs automated 2D CAD vector IoU & pier-overlap self-checks on BOTH Floor 1 and Floor 2.
"""

import json
import math
import os
import re
import zlib
from collections import defaultdict

PROJECT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d"
F1_PDF = "/Users/amirlivne/.gemini/antigravity/brain/1fdec7f4-8ece-4b8f-afa1-fcdef26692ec/.user_uploaded/media_1798031306525_760a053c.pdf"
F2_PDF = "/Users/amirlivne/.gemini/antigravity/brain/1fdec7f4-8ece-4b8f-afa1-fcdef26692ec/.user_uploaded/media_1798031306288_79e4b4dc.pdf"
SNAPSHOT_ID = "v6-option6"
SNAPSHOT_DIR = os.path.join(PROJECT_DIR, "public/plans", SNAPSHOT_ID)
OUT_JSON = os.path.join(SNAPSHOT_DIR, "house-plan.json")
INDEX_JSON = os.path.join(PROJECT_DIR, "public/plans/index.json")

# Exact 1:100 architectural scale matching v4, v5 & GovMap Helka 297
M_PER_PT = 2.54 / 72.0
PAGE_H_A4 = 595.32
F1_ORIGIN = (416.1708, 290.2393)
F2_ORIGIN = (416.1708, 290.1193)

# Identical worldBounds & pixel resolution as v4 & v5 (zero jump v4 <-> v5 <-> v6!)
MIN_X_M, MAX_X_M = -15.5, 23.5
MIN_Z_M, MAX_Z_M = -13.0, 13.0
WIDTH_M = MAX_X_M - MIN_X_M   # 39.0 m
HEIGHT_M = MAX_Z_M - MIN_Z_M  # 26.0 m
PX_PER_M = 80.0
PIXEL_W = int(round(WIDTH_M * PX_PER_M))   # 3120
PIXEL_H = int(round(HEIGHT_M * PX_PER_M))  # 2080

F1_ELEV = 0.0
F1_CEIL = 3.12
F2_ELEV = 3.50
F2_CEIL = 3.00


def h_wall(wid, wtype, x1, x2, z_min, z_max, openings=None, floor=1, baseY=None, height=None, **extra):
    assert x2 > x1 and z_max > z_min, f"Invalid h_wall {wid}: x=[{x1},{x2}] z=[{z_min},{z_max}]"
    if baseY is None:
        baseY = F1_ELEV if floor == 1 else F2_ELEV
    if height is None:
        height = F1_CEIL if floor == 1 else F2_CEIL
    zc = round((z_min + z_max) * 0.5, 4)
    thick = round(z_max - z_min, 4)
    ops = []
    for op in (openings or []):
        o_start = round(op["a"] - x1, 4)
        o_width = round(op["b"] - op["a"], 4)
        assert o_start >= -0.003 and o_start + o_width <= (x2 - x1) + 0.003, (
            f"Opening {op['id']} outside wall {wid}: [{op['a']}..{op['b']}] vs [{x1}..{x2}]"
        )
        ops.append({
            "id": op["id"],
            "kind": op["kind"],
            "offsetAlongWall": max(0.0, o_start),
            "width": o_width,
            "sillHeight": op["sillHeight"],
            "height": op["height"],
            "swing": op.get("swing", "none"),
        })
    rec = {
        "id": wid,
        "floor": floor,
        "type": wtype,
        "start": [round(x1, 4), zc],
        "end": [round(x2, 4), zc],
        "thickness": thick,
        "baseY": round(baseY, 4),
        "height": round(height, 4),
        "openings": ops,
    }
    rec.update(extra)
    return rec


def v_wall(wid, wtype, z1, z2, x_min, x_max, openings=None, floor=1, baseY=None, height=None, **extra):
    assert z2 > z1 and x_max > x_min, f"Invalid v_wall {wid}: z=[{z1},{z2}] x=[{x_min},{x_max}]"
    if baseY is None:
        baseY = F1_ELEV if floor == 1 else F2_ELEV
    if height is None:
        height = F1_CEIL if floor == 1 else F2_CEIL
    xc = round((x_min + x_max) * 0.5, 4)
    thick = round(x_max - x_min, 4)
    ops = []
    for op in (openings or []):
        o_start = round(op["a"] - z1, 4)
        o_width = round(op["b"] - op["a"], 4)
        assert o_start >= -0.003 and o_start + o_width <= (z2 - z1) + 0.003, (
            f"Opening {op['id']} outside wall {wid}: [{op['a']}..{op['b']}] vs [{z1}..{z2}]"
        )
        ops.append({
            "id": op["id"],
            "kind": op["kind"],
            "offsetAlongWall": max(0.0, o_start),
            "width": o_width,
            "sillHeight": op["sillHeight"],
            "height": op["height"],
            "swing": op.get("swing", "none"),
        })
    rec = {
        "id": wid,
        "floor": floor,
        "type": wtype,
        "start": [xc, round(z1, 4)],
        "end": [xc, round(z2, 4)],
        "thickness": thick,
        "baseY": round(baseY, 4),
        "height": round(height, 4),
        "openings": ops,
    }
    rec.update(extra)
    return rec


def sloped_parapet(wid, start, end, thickness, baseY, startHeight, endHeight, floor=1, **extra):
    rec = {
        "id": wid,
        "floor": floor,
        "type": "sloped_parapet",
        "start": [round(start[0], 4), round(start[1], 4)],
        "end": [round(end[0], 4), round(end[1], 4)],
        "thickness": round(thickness, 4),
        "baseY": round(baseY, 4),
        "startHeight": round(startHeight, 4),
        "endHeight": round(endHeight, 4),
        "height": round(max(startHeight, endHeight), 4),
        "openings": [],
    }
    rec.update(extra)
    return rec


def arched_beam(wid, start, end, thickness, baseY, height, archRise, floor=1, **extra):
    rec = {
        "id": wid,
        "floor": floor,
        "type": "arched_beam",
        "start": [round(start[0], 4), round(start[1], 4)],
        "end": [round(end[0], 4), round(end[1], 4)],
        "thickness": round(thickness, 4),
        "baseY": round(baseY, 4),
        "height": round(height, 4),
        "archRise": round(archRise, 4),
        "openings": [],
    }
    rec.update(extra)
    return rec


def rect_poly(x0, z0, x1, z1):
    return [
        [round(x0, 4), round(z0, 4)],
        [round(x1, 4), round(z0, 4)],
        [round(x1, 4), round(z1, 4)],
        [round(x0, 4), round(z1, 4)],
    ]


def poly_area(pts):
    a = 0.0
    for i in range(len(pts)):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % len(pts)]
        a += x1 * z2 - x2 * z1
    return abs(a) * 0.5


# =============================================================================
# FLOOR 1 WALLS (23 CAD 1.32w components -> ~99-100% IoU, 0 pier overlaps)
# =============================================================================
def build_floor1_walls():
    walls = []

    # 1. West Pergola NW Concrete Pier (Comp 5)
    walls.append(v_wall("f1_w_pergola_nw_pier", "column", -4.1303, -3.6308, -7.8574, -7.6077, floor=1))

    # 2. Living Room West Exterior Wall (Comp 13, Comp 16, Comp 18 west leg)
    walls.append(v_wall(
        "f1_w_living_west", "exterior", 1.8683, 7.1685, -7.8574, -7.6077,
        openings=[
            {"id": "o_f1_living_w_n", "kind": "window", "a": 3.8199, "b": 4.6200, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
            {"id": "o_f1_living_w_s", "kind": "window", "a": 5.0179, "b": 5.8180, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=1,
    ))

    # 3. Living Room North Exterior Wall to West Patio (Comp 13 top, Comp 14, Comp 11 west nib)
    walls.append(h_wall(
        "f1_w_living_north", "exterior", -7.6077, -3.5056, 1.8683, 2.1181,
        openings=[
            {"id": "o_f1_living_n_w", "kind": "window", "a": -7.2563, "b": -6.4562, "sillHeight": 0.0, "height": 2.50, "swing": "none"},
            {"id": "o_f1_living_n_e", "kind": "window", "a": -4.5046, "b": -3.7045, "sillHeight": 0.0, "height": 2.50, "swing": "none"},
        ],
        floor=1,
    ))

    # 4. Living & Dining South Exterior Wall (Comp 18 inner, Comp 21, Comp 22, Comp 19 west)
    walls.append(h_wall(
        "f1_w_living_dining_south", "exterior", -7.6077, -0.0046, 6.6689, 6.9187,
        openings=[
            {"id": "o_f1_living_s_sliding", "kind": "sliding_door", "a": -6.9049, "b": -3.4548, "sillHeight": 0.0, "height": 2.50, "swing": "sliding"},
            {"id": "o_f1_dining_s_w", "kind": "window", "a": -2.6039, "b": -1.8038, "sillHeight": 0.45, "height": 2.05, "swing": "none"},
            {"id": "o_f1_dining_s_e", "kind": "window", "a": -0.8047, "b": -0.0046, "sillHeight": 0.45, "height": 2.05, "swing": "none"},
        ],
        floor=1,
    ))
    # South sunshade projection pier at X=[-2.8536..-2.6039], Z=[6.9187..7.1685] (Comp 21 south return)
    walls.append(v_wall("f1_w_dining_sw_pier", "exterior", 6.9187, 7.1685, -2.8536, -2.6039, floor=1))

    # 5. Kitchen South, SW Corner, East & North Walls (Comp 19, Comp 20, Comp 17, Comp 15)
    walls.append(v_wall("f1_w_kitchen_sw_corner", "exterior", 6.2202, 7.1685, -0.0046, 0.2452, floor=1))
    walls.append(h_wall(
        "f1_w_kitchen_south", "exterior", 0.2452, 4.4954, 6.9187, 7.1685,
        openings=[
            {"id": "o_f1_kitchen_s_win", "kind": "window", "a": 1.4432, "b": 3.9451, "sillHeight": 1.05, "height": 1.45, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(v_wall(
        "f1_w_kitchen_east", "exterior", 3.2188, 6.9187, 4.2457, 4.4954,
        openings=[
            {"id": "o_f1_kitchen_e_n", "kind": "window", "a": 4.6200, "b": 5.3185, "sillHeight": 1.05, "height": 1.45, "swing": "none"},
            {"id": "o_f1_kitchen_e_s", "kind": "window", "a": 5.5683, "b": 6.2710, "sillHeight": 1.05, "height": 1.45, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_kitchen_fridge_div", "interior", 3.5937, 4.2457, 4.4210, 4.5184, floor=1))
    walls.append(h_wall(
        "f1_w_kitchen_north", "exterior", 1.0453, 4.2457, 2.9690, 3.3204,
        openings=[
            {"id": "o_f1_kitchen_n_courtyard", "kind": "sliding_door", "a": 1.7438, "b": 3.3440, "sillHeight": 0.0, "height": 2.50, "swing": "sliding"},
        ],
        floor=1,
    ))
    # Kitchen NE step-out column / nib (Comp 15 east leg: X=[4.2457..4.9950])
    walls.append(h_wall("f1_w_kitchen_ne_ext", "exterior", 4.2457, 4.9950, 2.9690, 3.2188, floor=1))
    walls.append(v_wall("f1_w_kitchen_ne_nib", "exterior", 2.8674, 2.9690, 4.7452, 4.9950, floor=1))

    # 6. Main Entrance Wall & Foyer Coat Niche (Comp 12, Comp 10, Comp 8)
    walls.append(h_wall("f1_w_foyer_niche_top", "interior", 0.3933, 0.7955, 2.0207, 2.1181, floor=1))
    walls.append(h_wall("f1_w_foyer_niche_bot", "interior", 0.3933, 1.0453, 3.2188, 3.3204, floor=1))
    walls.append(v_wall(
        "f1_w_main_entrance", "exterior", -1.5818, 3.2188, 0.7955, 1.0453,
        openings=[
            {"id": "o_f1_guest_wc_win", "kind": "high_window", "a": -0.1806, "b": 0.3189, "sillHeight": 1.55, "height": 0.80, "swing": "none"},
            {"id": "o_f1_main_entrance", "kind": "entrance_door", "a": 0.6195, "b": 1.7710, "sillHeight": 0.0, "height": 2.35, "swing": "right_out"},
        ],
        floor=1,
    ))

    # 7. Guest WC Interior Partitions (Comp 8 & Comp 10 west)
    walls.append(h_wall("f1_w_guest_wc_north", "interior", -0.3052, 0.7955, -1.5818, -1.4802, floor=1))
    walls.append(v_wall(
        "f1_w_guest_wc_west", "interior", -1.4802, 0.5179, -0.3052, -0.2036,
        openings=[
            {"id": "o_f1_guest_wc_door", "kind": "door", "a": -0.4812, "b": 0.3189, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_guest_wc_south", "interior", -0.2036, 0.7955, 0.4205, 0.5179, floor=1))

    # 8. Hallway South Courtyard Window Wall (Comp 8 east + Comp 7 west)
    walls.append(h_wall(
        "f1_w_hallway_south", "exterior", 1.0453, 4.7452, -0.8791, -0.6293,
        openings=[
            {"id": "o_f1_hallway_courtyard_win", "kind": "window", "a": 1.7438, "b": 4.0467, "sillHeight": 0.50, "height": 1.95, "swing": "none"},
        ],
        floor=1,
    ))

    # 9. Stairwell West Exterior Wall (Comp 0 lower + Comp 11 vertical)
    walls.append(v_wall(
        "f1_w_stairwell_west", "exterior", -3.0296, 2.1181, -3.5056, -3.1542,
        openings=[
            {"id": "o_f1_stairwell_patio_sliding", "kind": "sliding_door", "a": -0.5320, "b": 1.7710, "sillHeight": 0.0, "height": 2.50, "swing": "sliding"},
        ],
        floor=1,
    ))

    # 10. Mamad Reinforced Concrete Box (Comp 0 upper + Comp 1 west)
    walls.append(v_wall("f1_w_mamad_west", "mamad", -6.7296, -3.0296, -3.5056, -3.2050, floor=1))
    walls.append(h_wall(
        "f1_w_mamad_north", "mamad", -3.2050, -0.1570, -6.7296, -6.3824,
        openings=[
            {"id": "o_f1_mamad_n_win", "kind": "window", "a": -2.0535, "b": -1.0545, "sillHeight": 1.05, "height": 1.15, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(v_wall("f1_w_mamad_east", "mamad", -6.7296, -2.8307, -0.1570, 0.0462, floor=1))
    walls.append(h_wall(
        "f1_w_mamad_south", "mamad", -3.1542, -0.1570, -3.0296, -2.8307,
        openings=[
            {"id": "o_f1_mamad_door", "kind": "mamad_door", "a": -1.2534, "b": -0.3560, "sillHeight": 0.0, "height": 2.15, "swing": "left_out"},
        ],
        floor=1,
    ))

    # 11. North Exterior Wall — Bedroom 1, Main Bath & Master Bath (Comp 1, Comp 2, Comp 3, Comp 4 north)
    walls.append(h_wall(
        "f1_w_north_ext", "exterior", 0.0462, 7.8948, -6.7296, -6.4798,
        openings=[
            {"id": "o_f1_bed1_n_win", "kind": "window", "a": 0.7955, "b": 2.1925, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
            {"id": "o_f1_laundry_door", "kind": "door", "a": 3.9959, "b": 4.7960, "sillHeight": 0.0, "height": 2.15, "swing": "right_in"},
            {"id": "o_f1_master_bath_n_win", "kind": "high_window", "a": 6.5444, "b": 7.1455, "sillHeight": 1.55, "height": 0.80, "swing": "none"},
        ],
        floor=1,
    ))

    # 12. Bedroom 1 South Wall & Bath Partitions (Comp 1, Comp 2, Comp 3)
    walls.append(h_wall(
        "f1_w_bed1_south", "interior", 0.0462, 3.3948, -2.9323, -2.8307,
        openings=[
            {"id": "o_f1_bed1_door", "kind": "door", "a": 0.7447, "b": 1.6464, "sillHeight": 0.0, "height": 2.15, "swing": "right_in"},
        ],
        floor=1,
    ))
    walls.append(v_wall("f1_w_bed1_bath_div", "interior", -6.4798, -2.9323, 3.2932, 3.3948, floor=1))
    # Main bath NW laundry alcove nib
    walls.append(h_wall("f1_w_bath_laundry_nib", "interior", 3.3948, 3.9959, -5.5823, -5.4807, floor=1))
    # Main bath SW recess + shaft closure + door wall (Comp 2 east + Comp 3 west)
    walls.append(h_wall("f1_w_main_bath_sw_step", "interior", 3.3948, 3.8943, -3.3810, -3.2794, floor=1))
    walls.append(v_wall("f1_w_main_bath_sw_ret", "interior", -3.2794, -2.8307, 3.7927, 3.8943, floor=1))
    walls.append(h_wall("f1_w_main_bath_shaft_s", "interior", 3.3948, 3.7927, -2.9323, -2.8307, floor=1, hideInCritic=True))
    walls.append(h_wall(
        "f1_w_main_bath_south", "interior", 3.8943, 4.8934, -2.9323, -2.8307,
        openings=[
            {"id": "o_f1_main_bath_door", "kind": "door", "a": 3.9959, "b": 4.8468, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=1,
    ))
    # Main bath tub alcove divider (Comp 3 center) — cleanly meets f1_w_main_master_bath_div at X=5.9432 (0 overlap, 0 gap!)
    walls.append(h_wall("f1_w_main_bath_tub_n", "interior", 5.2447, 5.9432, -4.9812, -4.8796, floor=1))
    walls.append(h_wall("f1_w_main_bath_tub_s", "interior", 4.9950, 5.9432, -3.3810, -3.2794, floor=1))
    walls.append(v_wall("f1_w_main_master_bath_div", "interior", -6.4798, -3.1820, 5.9432, 6.0448, floor=1))

    # 13. Master Bath Shower Nibs & South Door Wall (Comp 3 east + Comp 4 west)
    walls.append(h_wall("f1_w_master_bath_tub_w_nib", "interior", 6.0448, 6.4936, -5.4807, -5.3834, floor=1))
    walls.append(h_wall("f1_w_master_bath_tub_e_nib", "interior", 7.1963, 7.6450, -5.4807, -5.3834, floor=1))
    walls.append(h_wall(
        "f1_w_master_bath_south", "interior", 6.0448, 7.7466, -3.3810, -3.1820,
        openings=[
            {"id": "o_f1_master_bath_door", "kind": "door", "a": 6.0448, "b": 6.9465, "sillHeight": 0.0, "height": 2.15, "swing": "right_in"},
        ],
        floor=1,
    ))

    # 14. Master Bedroom West Wall (Comp 3 lower, Comp 7, Comp 9 west)
    #     Includes hallway entrance door [-2.7799..-1.8824] with full lintel, fireplace recess [-1.73..-1.03], and courtyard window
    walls.append(v_wall("f1_w_master_west_n", "interior", -3.7832, -2.7799, 4.8934, 4.9950, floor=1))
    walls.append(v_wall(
        "f1_w_master_west_door", "interior", -2.7799, -1.8824, 4.8934, 4.9950,
        openings=[
            {"id": "o_f1_master_entry_door", "kind": "door", "a": -2.7799, "b": -1.8824, "sillHeight": 0.0, "height": 2.15, "swing": "right_in"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_master_entry_niche_n", "interior", 4.5462, 4.9950, -1.8316, -1.7300, floor=1))
    walls.append(v_wall("f1_w_master_entry_niche_top", "interior", -1.8824, -1.8316, 4.8934, 4.9950, floor=1))
    walls.append(v_wall("f1_w_master_west_recess", "interior", -1.7300, -1.0315, 4.7452, 4.8468, floor=1))
    walls.append(v_wall(
        "f1_w_master_west_s", "exterior", -1.0315, 1.4704, 4.7452, 4.9950,
        openings=[
            {"id": "o_f1_master_courtyard_win", "kind": "window", "a": -0.4304, "b": 0.3613, "sillHeight": 0.45, "height": 2.05, "swing": "none"},
        ],
        floor=1,
    ))

    # 15. Master Bedroom South Wall (Comp 9 south)
    walls.append(h_wall("f1_w_master_south", "exterior", 4.9950, 8.8939, 1.1190, 1.3688, floor=1))

    # 16. Master Bath East Wall + Under-Stair Cross Wall + Master Bedroom East Wall (Comp 4 & Comp 9 east)
    walls.append(v_wall("f1_w_master_bath_east_n", "exterior", -6.4798, -3.7832, 7.6450, 7.8948, floor=1))
    walls.append(v_wall("f1_w_master_bath_east_s", "exterior", -3.7832, -3.3810, 7.6450, 7.7466, floor=1))
    # Under-stair cross wall enclosing Master NE niche: height 1.88m embeds cleanly into Step 12 concrete waist (1.82..2.10m)
    # while staying 4.5cm BELOW Step 11 tread (1.925m) -> ZERO gap inside Master Suite AND ZERO stair obstruction!
    walls.append(h_wall("f1_w_ext_stairs_cross", "exterior", 7.7466, 8.7923, -3.7832, -3.5800, floor=1, baseY=0.0, height=1.88))
    # Upper stair-stringer side closure wall on WEST side of Steps 11-16 (X=[7.7466..7.8906], y=1.88..3.50m):
    # Seals the gap between Master Bath/Suite and F2 Clinic east wall with ZERO intrusion into stair treads (X>=7.8906)!
    walls.append(v_wall("f1_w_ext_stairs_west_upper", "exterior", -3.7832, -2.2295, 7.7466, 7.8906, floor=1, baseY=1.88, height=1.62, hideInCritic=True))

    # Master East wall split cleanly so NO portion protrudes into Exterior Stairs Steps 12-16 or Landing 17:
    #   a) Z=[-3.5800..-2.2803] inner 14.8cm backing wall embeds into Steps 12-16 concrete waist (1.90m -> 2.75m, strictly < treads!)
    walls.append(sloped_parapet(
        "f1_w_master_east_under_stairs",
        start=[8.7182, -3.5800],
        end=[8.7182, -2.2803],
        thickness=0.1482,
        baseY=0.0,
        startHeight=1.90,
        endHeight=2.75,
        floor=1,
    ))
    #   b) Z=[-2.2803..-1.3278] directly beneath Landing 17 (baseY=2.795m): stops at y=2.79m (39cm above 2.40m window head!)
    walls.append(v_wall(
        "f1_w_master_east_under_landing", "exterior", -2.2803, -1.3278, 8.6441, 8.8939,
        openings=[
            {"id": "o_f1_master_e_win_n", "kind": "window", "a": -2.2803, "b": -1.3278, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=1,
        baseY=0.0,
        height=2.79,
    ))
    #   c) Z=[-1.3278..1.1190] south of Landing 17: full F1 ceiling height 3.12m
    walls.append(v_wall(
        "f1_w_master_east", "exterior", -1.3278, 1.1190, 8.6441, 8.8939,
        openings=[
            {"id": "o_f1_master_e_win_s", "kind": "window", "a": -1.3278, "b": -0.4812, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=1,
    ))

    # 17. East Exterior Staircase SLOPED PARAPET (מעקה — East-Facade 2D Sketch!)
    #     Outer 10.16cm strip X=[8.7923..8.8939] rises seamlessly from Step 1 (Z=-6.7296, h=1.05m)
    #     to Z=-2.2803 (h=4.02m), continuing smoothly via f2_w_ext_stairs_east_parapet_upper to 4.55m!
    #     Strictly disjoint from f1_w_master_east_under_stairs (X=[8.6441..8.7923]) -> 0 overlaps!
    walls.append(sloped_parapet(
        "f1_w_ext_stairs_east_parapet",
        start=[8.8431, -6.7296],
        end=[8.8431, -2.2803],
        thickness=0.1016,
        baseY=0.0,
        startHeight=1.05,
        endHeight=4.02,
        floor=1,
    ))

    # 18. Gently Arched Header Beam above East Patio Entrance (שביל כניסה, X=[4.7452..4.9950], Z=[1.4704..2.8674])
    #     Joins seamlessly between Master SW pilaster (Z=1.4704) and Kitchen NE pilaster (Z=2.8674),
    #     flat top flush with slab underside (y=3.12m), smooth segmental arch soffit springing at 2.35m -> crown 2.73m!
    walls.append(arched_beam(
        "f1_beam_patio_entrance_arch",
        start=[4.8701, 1.4704],
        end=[4.8701, 2.8674],
        thickness=0.2498,
        baseY=2.35,
        height=0.77,
        archRise=0.38,
        floor=1,
        hideInCritic=True,
    ))

    # 19. North Laundry Pergola U-Shaped Support Enclosure (exact CAD 0.72w north-fence niche, Z=[-9.7310..-8.4822])
    #     Stops 1.75m north of house wall (pergola does NOT extend to the house); hidden in critic-mask.
    walls.append(h_wall("f1_w_laundry_encl_n", "exterior", 2.8444, 6.0448, -9.7310, -9.4812, floor=1, baseY=0.0, height=2.55, hideInCritic=True))
    walls.append(v_wall("f1_w_laundry_encl_w", "exterior", -9.4812, -8.4822, 2.8444, 2.9460, floor=1, baseY=0.0, height=2.55, hideInCritic=True))
    walls.append(v_wall("f1_w_laundry_encl_e", "exterior", -9.4812, -8.4822, 5.9432, 6.0448, floor=1, baseY=0.0, height=2.55, hideInCritic=True))

    return walls


# =============================================================================
# FLOOR 2 WALLS (13 CAD 1.32w components + Sloped Parapet Upper + Railings + Parapets)
# =============================================================================
def build_floor2_walls():
    walls = []

    # 1. Floor 2 North-West Corner Pier & Office North Exterior Wall (Comp 0, Comp 1, Comp 2 north)
    #    Pier height 2.82m -> top at 6.32m, flush directly beneath pergola_f2_west_balcony (zero z-fighting!)
    walls.append(h_wall("f2_w_balcony_nw_pier", "exterior", -3.5056, -3.0060, -6.7296, -6.4798, floor=2, height=2.82))
    walls.append(h_wall(
        "f2_w_office_north", "exterior", -1.9562, 1.4940, -6.7296, -6.4798,
        openings=[
            {"id": "o_f2_office_n_win", "kind": "window", "a": -0.7581, "b": 0.0420, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
        ],
        floor=2,
    ))

    # 2. Office West Exterior Wall to מרפסת חדר (Comp 1 west + Comp 7 vertical)
    walls.append(v_wall(
        "f2_w_office_west", "exterior", -6.4798, -2.8264, -1.9562, -1.6556,
        openings=[
            {"id": "o_f2_office_balcony_door", "kind": "sliding_door", "a": -6.3782, "b": -4.5790, "sillHeight": 0.0, "height": 2.35, "swing": "sliding"},
        ],
        floor=2,
    ))

    # 3. Office South Wall & Balcony South Nib (Comp 7 bottom + Comp 2 south)
    walls.append(h_wall("f2_w_balcony_south", "exterior", -3.5056, -1.9562, -3.0762, -2.8264, floor=2))
    walls.append(h_wall(
        "f2_w_office_south", "interior", -1.6556, 1.2442, -2.9280, -2.8264,
        openings=[
            {"id": "o_f2_office_door", "kind": "door", "a": -1.2577, "b": -0.3560, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=2,
    ))

    # 4. Bath, Clinic WC & Clinic North Exterior Wall (Comp 2 step + Comp 4 + Comp 5 + Comp 6 north)
    walls.append(v_wall("f2_w_office_ne_step", "exterior", -6.4798, -5.5273, 1.2442, 1.4940, floor=2))
    walls.append(h_wall(
        "f2_w_clinic_north", "exterior", 1.4940, 7.8906, -5.7771, -5.5273,
        openings=[
            {"id": "o_f2_bath_n_win", "kind": "high_window", "a": 2.0443, "b": 2.6412, "sillHeight": 1.55, "height": 0.80, "swing": "none"},
            {"id": "o_f2_clinic_wc_n_win", "kind": "high_window", "a": 3.1450, "b": 3.7419, "sillHeight": 1.55, "height": 0.80, "swing": "none"},
            {"id": "o_f2_clinic_n_balcony_door", "kind": "sliding_door", "a": 4.7918, "b": 7.0947, "sillHeight": 0.0, "height": 2.35, "swing": "sliding"},
        ],
        floor=2,
    ))
    # NE corner structural pier for North Clinic Balcony (Comp 3): height 2.82m -> top flush at 6.32m under pergola!
    walls.append(v_wall("f2_w_north_balcony_ne_pier", "exterior", -6.7296, -6.2300, 7.6408, 7.8906, floor=2, height=2.82))

    # 5. Floor 2 Interior Partitions (Office/Bath/Clinic WC/Clinic) (Comp 2, Comp 4, Comp 5, Comp 8)
    walls.append(v_wall("f2_w_office_bath_div", "interior", -5.5273, -2.8264, 1.2442, 1.3416, floor=2))
    walls.append(h_wall(
        "f2_w_bath_south", "interior", 1.3416, 2.8444, -2.9280, -2.8264,
        openings=[
            {"id": "o_f2_bath_door", "kind": "door", "a": 1.9427, "b": 2.7428, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=2,
    ))
    walls.append(v_wall(
        "f2_w_bath_hall_div", "interior", -5.5273, -0.8791, 2.8444, 2.9418,
        openings=[
            {"id": "o_f2_clinic_vestibule_door", "kind": "door", "a": -2.2761, "b": -1.3786, "sillHeight": 0.0, "height": 2.15, "swing": "right_in"},
        ],
        floor=2,
    ))
    walls.append(h_wall(
        "f2_w_clinic_wc_south", "interior", 2.9418, 3.9451, -3.6773, -3.5800,
        openings=[
            {"id": "o_f2_clinic_wc_door", "kind": "door", "a": 3.0434, "b": 3.8435, "sillHeight": 0.0, "height": 2.15, "swing": "right_in"},
        ],
        floor=2,
    ))
    walls.append(v_wall(
        "f2_w_clinic_west", "interior", -5.5273, -2.3777, 3.9451, 4.0425,
        openings=[
            {"id": "o_f2_clinic_int_door", "kind": "door", "a": -3.4784, "b": -2.5767, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=2,
    ))

    # 6. Clinic South & East Exterior Walls (Comp 6, Comp 8 east, Comp 9, Comp 10)
    walls.append(h_wall("f2_w_clinic_vestibule_s", "interior", 4.0425, 4.7410, -2.4793, -2.3777, floor=2))
    walls.append(h_wall(
        "f2_w_clinic_south", "exterior", 4.7410, 7.8906, -2.4793, -2.2295,
        openings=[
            {"id": "o_f2_clinic_entry_door", "kind": "entrance_door", "a": 5.1939, "b": 6.0914, "sillHeight": 0.0, "height": 2.25, "swing": "left_in"},
            {"id": "o_f2_clinic_s_win", "kind": "window", "a": 6.6925, "b": 7.4926, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
        ],
        floor=2,
    ))
    walls.append(v_wall(
        "f2_w_clinic_east", "exterior", -5.5273, -2.4793, 7.6408, 7.8906,
        openings=[
            {"id": "o_f2_clinic_e_win", "kind": "window", "a": -3.4276, "b": -2.6275, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
        ],
        floor=2,
    ))

    # 7. Hallway / Lounge South Wall & East Solid Wall to מבואת גג לקליניקה (Comp 8)
    walls.append(h_wall("f2_w_hallway_south", "exterior", -0.0554, 4.7410, -0.8791, -0.6251, floor=2))
    walls.append(v_wall("f2_w_hallway_east", "exterior", -2.2295, -0.0282, 4.7410, 4.9950, floor=2))
    # Small interior step nib at stairwell NE corner (Comp 8 west)
    walls.append(v_wall("f2_w_stairwell_ne_nib", "interior", -1.3786, -0.5277, -0.3052, -0.2078, floor=2))
    walls.append(h_wall("f2_w_stairwell_ne_cap", "exterior", -0.2078, -0.0554, -0.8791, -0.5277, floor=2))

    # 8. Stairwell South Extension (+3.50 Landing + ויטרינה onto מרפסת גג) (Comp 7 lower, Comp 11, Comp 12)
    walls.append(v_wall(
        "f2_w_stairwell_west", "exterior", -2.8264, 2.2239, -3.5056, -3.1542,
        openings=[
            {"id": "o_f2_stairwell_w_win", "kind": "window", "a": -1.9755, "b": 1.0217, "sillHeight": 0.55, "height": 1.95, "swing": "none"},
        ],
        floor=2,
    ))
    walls.append(v_wall(
        "f2_w_stairwell_east", "exterior", -0.5277, 2.2239, -0.3052, -0.0554,
        openings=[
            {"id": "o_f2_stairwell_e_win", "kind": "window", "a": -0.5277, "b": 0.2724, "sillHeight": 0.55, "height": 1.95, "swing": "none"},
        ],
        floor=2,
    ))
    walls.append(h_wall(
        "f2_w_stairwell_south_vitrina", "exterior", -3.1542, -0.3052, 1.8726, 2.2239,
        openings=[
            {"id": "o_f2_vitrina_roof_terrace", "kind": "sliding_door", "a": -2.9552, "b": -0.5084, "sillHeight": 0.0, "height": 2.45, "swing": "sliding"},
        ],
        floor=2,
    ))

    # 9. East Exterior Stairs Upper SLOPED PARAPET Continuation (Z=-2.2803 -> Z=-1.3278, y=4.02m -> 4.55m)
    #    Sits flush on top of f1_w_master_east_under_landing (y=2.79m), seamlessly continuing the raked stucco wall
    #    from Z=-2.2803 (top=4.02m) up to Landing 17 / מבואת גג (top=4.55m) without blocking the Master window below!
    walls.append(sloped_parapet(
        "f2_w_ext_stairs_east_parapet_upper",
        start=[8.8431, -2.2803],
        end=[8.8431, -1.3278],
        thickness=0.1016,
        baseY=2.79,
        startHeight=1.23,   # 2.79 + 1.23 = 4.02m exact match!
        endHeight=1.76,     # 2.79 + 1.76 = 4.55m exact match with railing top!
        floor=2,
        hideInCritic=True,
    ))

    # 10. Architectural Vertical-Bar Metal Railings (height = 1.05m, top at y = 4.55m)
    #     A) מבואת גג לקליניקה East & South Vertical-Bar Railings (matches East-Facade 2D Sketch!)
    walls.append(v_wall("f2_rail_clinic_porch_e", "railing", -1.3278, 1.2480, 8.7923, 8.8939, floor=2, baseY=F2_ELEV, height=1.05))
    walls.append(h_wall("f2_rail_clinic_porch_s", "railing", 4.9950, 8.8939, 1.1980, 1.2980, floor=2, baseY=F2_ELEV, height=1.05))
    #     B) North Clinic Balcony (85cm deep) vertical-bar railing along Z=-6.6788
    walls.append(h_wall("f2_rail_north_clinic_balcony", "railing", 1.4940, 7.6408, -6.7296, -6.6280, floor=2, baseY=F2_ELEV, height=1.05))
    #     C) West Room Balcony (מרפסת חדר) north railing between NW pier & Office north wall
    walls.append(h_wall("f2_rail_west_balcony_n", "railing", -3.0060, -1.9562, -6.6600, -6.5600, floor=2, baseY=F2_ELEV, height=1.05))
    #     D) Interior Stairwell Void Guardrails (hidden in critic-mask)
    walls.append(v_wall("f2_rail_stairwell_e", "railing", -2.8264, 0.8735, -1.4000, -1.3100, floor=2, baseY=F2_ELEV, height=1.00, hideInCritic=True))
    walls.append(h_wall("f2_rail_stairwell_s", "railing", -2.3075, -1.3550, 0.8285, 0.9185, floor=2, baseY=F2_ELEV, height=1.00, hideInCritic=True))

    # 11. Floor 2 Roof Parapets (0.95m stucco curbs around מרפסת חדר, מרפסת גג, and 370x300 Patio Void)
    #     West Room Balcony (מרפסת חדר) West Parapet
    walls.append(v_wall("f2_para_west_balcony_w", "parapet", -6.4798, -3.0762, -3.5056, -3.3574, floor=2, baseY=F2_ELEV, height=1.05))

    #     Central Open-to-Sky Entry Courtyard Void Parapet Curb (370x300cm: X=[1.0453..4.7410], Z=[-0.0282..2.9732])
    walls.append(h_wall("f2_para_patio_n", "parapet", 0.8929, 4.7410, -0.1764, -0.0282, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(v_wall("f2_para_patio_w", "parapet", -0.0282, 3.2230, 0.8929, 1.0453, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(v_wall("f2_para_patio_e", "parapet", -0.0282, 2.9732, 4.7410, 4.9950, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(h_wall("f2_para_patio_s", "parapet", 1.0453, 4.9950, 2.9732, 3.2230, floor=2, baseY=F2_ELEV, height=0.95))

    #     South Roof Terrace (מרפסת גג 470cm deep over Living/Dining/Kitchen) Perimeter Parapet
    walls.append(h_wall("f2_para_terrace_nw", "parapet", -7.8574, -3.5056, 1.8726, 2.1223, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(v_wall("f2_para_terrace_w", "parapet", 2.1223, 7.1769, -7.8574, -7.6077, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(h_wall("f2_para_terrace_s", "parapet", -7.6077, 4.4912, 6.9272, 7.1769, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(v_wall("f2_para_terrace_e", "parapet", 3.2230, 6.9272, 4.2414, 4.4912, floor=2, baseY=F2_ELEV, height=0.95))

    return walls


# =============================================================================
# STAIRS (U-Shaped 20-Step Interior + 20-Step East Exterior -> +3.50m)
# =============================================================================
def build_stairs():
    riser = round(F2_ELEV / 20.0, 4)  # 0.175 m exact!

    # 1. Redesigned U-Shaped 20-Step Interior Staircase (0.00 -> +3.50m)
    #    - Steps 1-5: East leg climbing NORTH (X=[-2.2059..-1.3550], Z=-0.5277 -> -1.9290)
    #    - Steps 6-9: 4-Winder 180° North Turn (X=[-3.1542..-1.3550], Z=[-2.8264..-1.9290])
    #    - Steps 10-19: West leg climbing SOUTH (X=[-3.1542..-2.3075], Z=-1.9290 -> +0.8735)
    #    - Step 20: Riser up onto +3.50m Floor 2 Landing (Z >= 0.8735)
    east_z = [-0.5277, -0.8071, -1.0865, -1.3659, -1.6453, -1.9290]
    west_z = [-1.9290, -1.6453, -1.3659, -1.0865, -0.8071, -0.5277, -0.2483, 0.0353, 0.3147, 0.5941, 0.8735]

    int_steps = []
    # Steps 1..5 (East leg North)
    for i in range(5):
        idx = i + 1
        elev = round(idx * riser, 4)
        int_steps.append({
            "index": idx,
            "polygon": rect_poly(-2.2059, east_z[i + 1], -1.3550, east_z[i]),
            "elevation": elev,
            "riserHeight": riser,
        })
    # Steps 6..9 (4-winder 180° turn at north end)
    winders = [
        (6, [[-2.2059, -1.9290], [-1.3550, -1.9290], [-1.3550, -2.8264]]),
        (7, [[-2.2567, -1.9290], [-2.2059, -1.9290], [-1.3550, -2.8264], [-2.2567, -2.8264]]),
        (8, [[-3.1542, -2.8264], [-2.2567, -2.8264], [-2.2567, -1.9290], [-2.3075, -1.9290]]),
        (9, [[-3.1542, -1.9290], [-2.3075, -1.9290], [-3.1542, -2.8264]]),
    ]
    for idx, poly in winders:
        elev = round(idx * riser, 4)
        int_steps.append({
            "index": idx,
            "polygon": [[round(x, 4), round(z, 4)] for x, z in poly],
            "elevation": elev,
            "riserHeight": riser,
        })
    # Steps 10..19 (West leg South, cantilevered above headroom from step 13+)
    for j in range(10):
        idx = 10 + j
        elev = round(idx * riser, 4)
        st = {
            "index": idx,
            "polygon": rect_poly(-3.1542, west_z[j], -2.3075, west_z[j + 1]),
            "elevation": elev,
            "riserHeight": riser,
        }
        if idx >= 13:
            st["baseY"] = round(max(0.0, elev - 0.18), 4)
            st["aboveCutPlane"] = True
        int_steps.append(st)
    # Step 20: Top nosing transition flush with +3.50m Floor 2 landing
    int_steps.append({
        "index": 20,
        "polygon": rect_poly(-3.1542, 0.8735, -2.3075, 1.1500),
        "elevation": F2_ELEV,
        "baseY": round(F2_ELEV - 0.18, 4),
        "riserHeight": riser,
        "aboveCutPlane": True,
    })

    # 2. Exterior East 20-Step Staircase (steps 1-16 South, 17 SE Landing, 18-20 West onto מבואת גג לקליניקה)
    ext_z = [
        -6.7296, -6.4502, -6.1708, -5.8871, -5.6077, -5.3283, -5.0489, -4.7695, -4.4901,
        -4.2065, -3.9271, -3.6477, -3.3683, -3.0889, -2.8095, -2.5259, -2.2465,
    ]
    ext_x_turn = [7.8906, 7.6112, 7.3318, 7.0524]
    ext_steps = []
    for i in range(16):
        idx = i + 1
        elev = round(idx * riser, 4)
        st = {
            "index": idx,
            "polygon": rect_poly(7.8906, ext_z[i], 8.7923, ext_z[i + 1]),
            "elevation": elev,
            "riserHeight": riser,
        }
        if idx >= 12:
            # 28cm structural concrete stair waist slab ensures 100% solid overlapping risers over Master Suite NE niche
            st["baseY"] = round(max(0.0, elev - 0.28), 4)
            st["aboveCutPlane"] = True
        ext_steps.append(st)
    # Step 17: SE Corner Landing (rests flush on Master ceiling soffit at y=2.79m)
    elev17 = round(17 * riser, 4)
    ext_steps.append({
        "index": 17,
        "polygon": rect_poly(7.8906, -2.2465, 8.7923, -1.3278),
        "elevation": elev17,
        "baseY": 2.75,
        "riserHeight": riser,
        "aboveCutPlane": True,
    })
    # Steps 18..20: Turn West onto מבואת גג לקליניקה (+3.50m, solid risers down to Master ceiling soffit y=2.75m!)
    for j in range(3):
        idx = 18 + j
        elev = round(idx * riser, 4)
        ext_steps.append({
            "index": idx,
            "polygon": rect_poly(ext_x_turn[j + 1], -2.2295, ext_x_turn[j], -1.3278),
            "elevation": elev,
            "baseY": 2.75,
            "riserHeight": riser,
            "aboveCutPlane": True,
        })

    return [
        {"id": "interior_stairs", "floor": 1, "label": "Interior U-Shaped Staircase (20 steps -> +3.50m)", "steps": int_steps},
        {"id": "exterior_stairs", "floor": 1, "label": "Exterior East Staircase (20 steps -> Clinic Roof Porch)", "steps": ext_steps},
    ]


# =============================================================================
# ROOMS (Floor 1 + Floor 2)
# =============================================================================
def build_rooms():
    spec = [
        # --- FLOOR 1 (~153 sqm) ---
        {
            "id": "f1_living_dining", "floor": 1, "name": "Living Room & Dining", "nameHe": "חלל ציבורי",
            "floorMaterial": "porcelain_tile",
            "polygon": [
                [-7.6077, 2.1181], [-3.1542, 2.1181], [-3.1542, 0.5179],
                [0.7955, 0.5179], [0.7955, 3.3204], [0.2452, 3.3204],
                [0.2452, 6.6689], [-7.6077, 6.6689],
            ],
            "center": [-4.2, 4.4],
        },
        {
            "id": "f1_kitchen", "floor": 1, "name": "Kitchen", "nameHe": "מטבח",
            "floorMaterial": "porcelain_tile",
            "polygon": rect_poly(0.2452, 3.3204, 4.2457, 6.9187),
            "center": [2.25, 5.12],
        },
        {
            "id": "f1_hallway", "floor": 1, "name": "Hallway & Stair Foyer", "nameHe": "מסדרון ומבואה",
            "floorMaterial": "porcelain_tile",
            "polygon": [
                [-3.1542, -2.8307], [4.8934, -2.8307], [4.8934, -1.8316],
                [4.7452, -1.8316], [4.7452, -0.8791], [1.0453, -0.8791],
                [1.0453, -1.5818], [-0.3052, -1.5818], [-0.3052, 0.5179],
                [-3.1542, 0.5179],
            ],
            "center": [1.9, -2.1],
        },
        {
            "id": "f1_mamad", "floor": 1, "name": "Mamad (Safe Room)", "nameHe": "ממ״ד",
            "floorMaterial": "wood",
            "polygon": rect_poly(-3.2050, -6.3824, -0.1570, -3.0296),
            "center": [-1.68, -4.70],
        },
        {
            "id": "f1_bedroom_1", "floor": 1, "name": "Bedroom 1", "nameHe": "חדר 1",
            "floorMaterial": "wood",
            "polygon": rect_poly(0.0462, -6.4798, 3.2932, -2.9323),
            "center": [1.67, -4.70],
        },
        {
            "id": "f1_main_bath", "floor": 1, "name": "Main Bathroom & Laundry", "nameHe": "אמבטיה מרכזית",
            "floorMaterial": "bath_tile",
            "polygon": [
                [3.3948, -6.4798], [5.9432, -6.4798], [5.9432, -3.3810],
                [4.8934, -3.3810], [4.8934, -2.9323], [3.8943, -2.9323],
                [3.8943, -3.3810], [3.3948, -3.3810],
            ],
            "center": [4.65, -4.85],
        },
        {
            "id": "f1_master_bath", "floor": 1, "name": "Master Bathroom", "nameHe": "מקלחת הורים",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(6.0448, -6.4798, 7.6450, -3.3810),
            "center": [6.84, -4.93],
        },
        {
            "id": "f1_master_suite", "floor": 1, "name": "Master Bedroom", "nameHe": "הורים",
            "floorMaterial": "wood",
            "polygon": [
                [4.9950, -3.2794], [5.9432, -3.2794], [5.9432, -3.1820],
                [7.7466, -3.1820], [7.7466, -3.5800], [8.6441, -3.5800],
                [8.6441, 1.1190], [4.9950, 1.1190],
            ],
            "center": [6.82, -1.03],
        },
        {
            "id": "f1_guest_wc", "floor": 1, "name": "Guest WC", "nameHe": "שירותי אורחים",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(-0.2036, -1.4802, 0.7955, 0.4205),
            "center": [0.30, -0.53],
        },
        {
            # Clean honed architectural stone under West Garden Pergola (#177)
            "id": "f1_west_patio", "floor": 1, "name": "West Garden Patio", "nameHe": "מרפסת גן",
            "floorMaterial": "pergola_clean",
            "polygon": rect_poly(-7.8574, -4.1303, -3.5056, 1.8683),
            "center": [-5.68, -1.13],
        },
        {
            # Organic Galilee natural limestone flagstone on NW Workshop / BBQ Work Zone (#177)
            "id": "f1_nw_outdoor_zone", "floor": 1, "name": "NW Workshop & BBQ Zone", "nameHe": "מטבח חוץ / נגריה",
            "floorMaterial": "stone_patio",
            "polygon": rect_poly(-12.0061, -9.5405, -5.0042, -6.0395),
            "center": [-8.50, -7.79],
        },
        {
            # Clean honed architectural stone under North Laundry Pergola (#177)
            "id": "f1_north_laundry_patio", "floor": 1, "name": "North Laundry Patio", "nameHe": "מרפסת כביסה",
            "floorMaterial": "pergola_clean",
            "polygon": rect_poly(2.8444, -9.7310, 6.0448, -6.7296),
            "center": [4.44, -8.23],
        },
        {
            # Organic Galilee natural limestone flagstone on Central Patio & Entry Courtyard (#177)
            "id": "f1_entry_courtyard", "floor": 1, "name": "Central Entry Courtyard", "nameHe": "פטיו וכניסה",
            "floorMaterial": "stone_patio",
            "polygon": [
                [1.0453, -0.6293], [4.7452, -0.6293], [4.7452, 1.4704],
                [5.8000, 1.4704], [5.8000, 2.9690], [1.0453, 2.9690],
            ],
            "center": [3.10, 1.20],
        },

        # --- FLOOR 2 (+3.50m, ~57 sqm indoor + balconies & 470cm roof terrace) ---
        {
            "id": "f2_office", "floor": 2, "elevation": F2_ELEV, "name": "Office / Bedroom 2", "nameHe": "משרד / חדר",
            "floorMaterial": "wood",
            "polygon": rect_poly(-1.6556, -6.4798, 1.2442, -2.9280),
            "center": [-0.21, -4.70],
        },
        {
            "id": "f2_bath", "floor": 2, "elevation": F2_ELEV, "name": "Floor 2 Bathroom", "nameHe": "רחצה קומה ב׳",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(1.3416, -5.5273, 2.8444, -2.9280),
            "center": [2.09, -4.23],
        },
        {
            "id": "f2_clinic_wc", "floor": 2, "elevation": F2_ELEV, "name": "Clinic WC", "nameHe": "שירותי קליניקה",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(2.9418, -5.5273, 3.9451, -3.6773),
            "center": [3.44, -4.60],
        },
        {
            "id": "f2_clinic", "floor": 2, "elevation": F2_ELEV, "name": "Clinic", "nameHe": "קליניקה",
            "floorMaterial": "wood",
            "polygon": rect_poly(4.0425, -5.5273, 7.6408, -2.4793),
            "center": [5.84, -4.00],
        },
        {
            "id": "f2_hallway_lounge", "floor": 2, "elevation": F2_ELEV, "name": "Floor 2 Hallway & Lounge", "nameHe": "מבואת קומה ב׳",
            "floorMaterial": "porcelain_tile",
            "polygon": [
                [-1.3550, -2.8264], [2.8444, -2.8264], [2.8444, -3.5800],
                [3.9451, -3.5800], [3.9451, -2.3777], [4.7410, -2.3777],
                [4.7410, -0.8791], [-0.3052, -0.8791], [-0.3052, 1.8726],
                [-3.1542, 1.8726], [-3.1542, 0.8735], [-1.3550, 0.8735],
            ],
            "center": [1.60, -1.75],
        },
        {
            "id": "f2_west_balcony", "floor": 2, "elevation": F2_ELEV, "name": "Office Balcony", "nameHe": "מרפסת חדר",
            "floorMaterial": "pergola_clean",
            "polygon": rect_poly(-3.3574, -6.4798, -1.9562, -3.0762),
            "center": [-2.66, -4.78],
        },
        {
            "id": "f2_north_clinic_balcony", "floor": 2, "elevation": F2_ELEV, "name": "North Clinic Balcony", "nameHe": "מרפסת קליניקה צפונית",
            "floorMaterial": "pergola_clean",
            "polygon": rect_poly(1.4940, -6.6280, 7.6408, -5.7771),
            "center": [4.57, -6.20],
        },
        {
            "id": "f2_clinic_porch", "floor": 2, "elevation": F2_ELEV, "name": "Clinic Roof Porch", "nameHe": "מבואת גג לקליניקה",
            "floorMaterial": "pergola_clean",
            "polygon": [
                [4.9950, -2.2295], [7.0524, -2.2295], [7.0524, -1.3278],
                [8.7923, -1.3278], [8.7923, 1.1980], [4.9950, 1.1980],
            ],
            "center": [6.55, -0.45],
        },
        {
            "id": "f2_roof_terrace", "floor": 2, "elevation": F2_ELEV, "name": "South Roof Terrace", "nameHe": "מרפסת גג",
            "floorMaterial": "pergola_clean",
            "polygon": [
                [-7.6077, 2.1223], [-3.1542, 2.1223], [-3.1542, 2.2239],
                [-0.0554, 2.2239], [-0.0554, -0.6251], [0.8929, -0.6251],
                [0.8929, 3.2230], [4.2414, 3.2230], [4.2414, 6.9272],
                [-7.6077, 6.9272],
            ],
            "center": [-1.80, 4.65],
        },
    ]

    rooms = []
    for r in spec:
        rec = {
            "id": r["id"],
            "floor": r["floor"],
            "name": r["name"],
            "nameHe": r["nameHe"],
            "areaSqm": round(poly_area(r["polygon"]), 1),
            "floorMaterial": r["floorMaterial"],
            "polygon": [[round(x, 4), round(z, 4)] for x, z in r["polygon"]],
            "center": r["center"],
        }
        if "elevation" in r:
            rec["elevation"] = r["elevation"]
        rooms.append(rec)
    return rooms


# =============================================================================
# FLOOR SLABS (Ground Slab, Floor 2 Structural Slabs w/ Exact Voids, Roof Slabs)
# =============================================================================
def build_floor_slab():
    # Ground Floor (Floor 1) indoor structural footprint
    indoor_f1 = [
        [-7.8574, 1.8683],
        [-3.5056, 1.8683],
        [-3.5056, -6.7296],
        [7.8948, -6.7296],
        [7.8948, -3.7832],
        [8.8939, -3.7832],
        [8.8939, 1.3688],
        [4.7452, 1.3688],
        [4.7452, -0.6293],
        [1.0453, -0.6293],
        [1.0453, 2.9690],
        [4.9950, 2.9690],
        [4.9950, 3.2188],
        [4.4954, 3.2188],
        [4.4954, 7.1685],
        [-0.0046, 7.1685],
        [-0.0046, 6.9187],
        [-2.6039, 6.9187],
        [-2.6039, 7.1685],
        [-2.8536, 7.1685],
        [-2.8536, 6.9187],
        [-7.6077, 6.9187],
        [-7.6077, 7.1685],
        [-7.8574, 7.1685],
    ]

    west_patio = rect_poly(-7.8574, -4.1303, -3.5056, 1.8683)
    nw_outdoor_pad = rect_poly(-12.0061, -9.5405, -5.0042, -6.0395)
    north_laundry = rect_poly(2.8444, -9.7310, 6.0448, -6.7296)
    entry_courtyard = [
        [1.0453, -0.6293], [4.7452, -0.6293], [4.7452, 1.4704],
        [5.8000, 1.4704], [5.8000, 2.9690], [1.0453, 2.9690],
    ]

    # Floor 2 Structural Slabs (elevation = 3.50m, thickness = 0.38m -> underside 3.12m!)
    # 1) Enclosed Floor 2 Indoor Slab + Stairwell Perimeter (with REAL U-stairwell void hole!)
    f2_indoor_outer = [
        [-1.9562, -6.7296],
        [1.4940, -6.7296],
        [1.4940, -5.7771],
        [7.8906, -5.7771],
        [7.8906, -2.2295],
        [4.9950, -2.2295],
        [4.9950, -0.6251],
        [-0.0554, -0.6251],
        [-0.0554, 2.2239],
        [-3.5056, 2.2239],
        [-3.5056, -3.0762],
        [-1.9562, -3.0762],
    ]
    stairwell_void_hole = rect_poly(-3.1542, -2.8264, -1.3550, 0.8735)

    # 2) South Roof Terrace (מרפסת גג 470cm deep over Living/Dining/Kitchen + corridor west of 370x300 Patio Void!)
    f2_terrace_outer = [
        [-7.8574, 1.8726],
        [-3.5056, 1.8726],
        [-3.5056, 2.2239],
        [-0.0554, 2.2239],
        [-0.0554, -0.6251],
        [4.9950, -0.6251],
        [4.9950, 3.2230],
        [4.4912, 3.2230],
        [4.4912, 7.1769],
        [-7.8574, 7.1769],
    ]
    central_patio_void_hole = rect_poly(1.0453, -0.0282, 4.7410, 2.9732)

    # 3) West Room Balcony (מרפסת חדר, 140cm wide)
    f2_west_balcony = rect_poly(-3.5056, -6.7296, -1.9562, -3.0762)

    # 4) NEW North Clinic Balcony (אופציה ליציאה למרפסת קליניקה, 85cm deep)
    f2_north_clinic_balcony = rect_poly(1.4940, -6.7296, 7.8906, -5.7771)

    # 5) Clinic Roof Porch (מבואת גג לקליניקה over Master Suite, connects cleanly to top of East Stairs Step 20!)
    f2_clinic_porch = [
        [4.9950, -2.2295],
        [7.0524, -2.2295],
        [7.0524, -1.3278],
        [8.8939, -1.3278],
        [8.8939, 1.3730],
        [4.9950, 1.3730],
    ]

    upper_slabs = [
        {
            "id": "slab_f2_indoor",
            "floor": 2,
            "kind": "indoor",
            "elevation": F2_ELEV,
            "thickness": 0.38,
            "polygon": f2_indoor_outer,
            "holes": [stairwell_void_hole],
        },
        {
            "id": "slab_f2_roof_terrace",
            "floor": 2,
            "kind": "terrace",
            "elevation": F2_ELEV,
            "thickness": 0.38,
            "polygon": f2_terrace_outer,
            "holes": [central_patio_void_hole],
        },
        {
            "id": "slab_f2_west_balcony",
            "floor": 2,
            "kind": "balcony",
            "elevation": F2_ELEV,
            "thickness": 0.38,
            "polygon": f2_west_balcony,
        },
        {
            "id": "slab_f2_north_clinic_balcony",
            "floor": 2,
            "kind": "balcony",
            "elevation": F2_ELEV,
            "thickness": 0.38,
            "polygon": f2_north_clinic_balcony,
        },
        {
            "id": "slab_f2_clinic_porch",
            "floor": 2,
            "kind": "terrace",
            "elevation": F2_ELEV,
            "thickness": 0.38,
            "polygon": f2_clinic_porch,
        },
        {
            # Solid ceiling soffit under East Exterior Stairs Landing 17 & Steps 18-20 (y=2.63..2.79m):
            # Ends cleanly at inner face X=8.6441 of f1_w_master_east_under_landing (zero coplanar z-fighting!)
            "id": "slab_f1_master_stair_soffit",
            "floor": 2,
            "kind": "indoor",
            "elevation": 2.79,
            "thickness": 0.16,
            "polygon": rect_poly(7.0524, -2.2803, 8.6441, -1.3278),
        },
    ]

    # Floor 2 Roof Slab (top at y = 6.50m..6.78m, toggleable via Ceiling/Roof switch)
    roof_slabs = [
        {
            "id": "roof_f2_main",
            "floor": 2,
            "elevation": round(F2_ELEV + F2_CEIL, 4),  # 6.50 m
            "thickness": 0.28,
            "polygon": f2_indoor_outer,
        }
    ]

    # Material split (#177):
    # - Organic Galilee flagstone ('stone_patio') ONLY on Entry Courtyard/Patio & NW Workshop/BBQ pad
    # - Clean honed architectural stone ('pergola_clean') under West Garden Pergola & North Laundry Pergola
    return {
        "indoorPolygons": [indoor_f1],
        "patioPolygons": [
            {"polygon": west_patio, "material": "pergola_clean"},
            {"polygon": nw_outdoor_pad, "material": "stone_patio"},
            {"polygon": north_laundry, "material": "pergola_clean"},
            {"polygon": entry_courtyard, "material": "stone_patio"},
        ],
        "upperSlabs": upper_slabs,
        "roofSlabs": roof_slabs,
    }


# =============================================================================
# PERGOLAS (F1 West Garden 435x600 + F1 North Laundry Fence Niche + F2 Upper Small Balconies)
# =============================================================================
def build_pergolas():
    return [
        {
            "id": "pergola_west_garden",
            "label": "West Garden Pergola (מרפסת גן 435x600)",
            "floor": 1,
            "elevation": F1_CEIL,
            "beamHeight": 0.16,
            "polygon": rect_poly(-7.8574, -4.1303, -3.5056, 1.8683),
            "slatAxis": "x",
            "slatWidth": 0.055,
            "slatSpacing": 0.20,
        },
        {
            # Exact CAD 0.72w north-fence laundry alcove (Z=[-9.7310..-8.4822]):
            # Per user & CAD plan, does NOT extend south across the open walkway to the house wall (Z=-6.7296)!
            "id": "pergola_north_laundry",
            "label": "North Laundry Pergola (מרפסת כביסה מקורה בפרגולה)",
            "floor": 1,
            "elevation": 2.55,
            "beamHeight": 0.15,
            "polygon": rect_poly(2.8444, -9.7310, 6.0448, -8.4822),
            "slatAxis": "z",
            "slatWidth": 0.055,
            "slatSpacing": 0.19,
        },
        {
            # Upper small balcony pergola on F2 West Office Balcony (מרפסת חדר 140cm, resting on NW corner pier Comp 0)
            "id": "pergola_f2_west_balcony",
            "label": "F2 Office Balcony Pergola (פרגולה מרפסת חדר)",
            "floor": 2,
            "elevation": 6.32,
            "beamHeight": 0.16,
            "polygon": rect_poly(-3.5056, -6.7296, -1.9562, -3.0762),
            "slatAxis": "x",
            "slatWidth": 0.055,
            "slatSpacing": 0.20,
        },
        {
            # Upper small balcony pergola on F2 North Clinic Balcony (85cm deep, resting on NE corner pier Comp 3 — East sketch!)
            "id": "pergola_f2_north_clinic_balcony",
            "label": "F2 North Clinic Balcony Pergola (פרגולה מרפסת קליניקה)",
            "floor": 2,
            "elevation": 6.32,
            "beamHeight": 0.16,
            "polygon": rect_poly(1.4940, -6.7296, 7.8906, -5.7771),
            "slatAxis": "z",
            "slatWidth": 0.055,
            "slatSpacing": 0.22,
        },
    ]


# =============================================================================
# OUTDOOR FEATURES (NW 700x350 Workshop/BBQ Zone + 12 Exact CAD Stepping Stones)
# =============================================================================
def build_outdoor_features():
    # Exact 12 oval stepping stones extracted directly from F1 0.36w 12-pt vector ellipses
    cad_stones = [
        (-4.3586, -4.6425, 1.164, 0.694),
        (-4.3184, -5.3939, 1.008, 0.614),
        (-4.3692, -6.1835, 1.109, 0.559),
        (-4.3692, -7.0238, 1.109, 0.800),
        (-4.2930, -8.0228, 0.957, 0.783),
        (-3.2283, -8.0144, 0.614, 0.893),
        (-2.4134, -8.0144, 0.618, 0.893),
        (-1.5900, -8.0144, 0.614, 0.893),
        (-0.7857, -8.0144, 0.614, 0.893),
        (0.0928, -8.0144, 0.618, 0.893),
        (0.9458, -8.0144, 0.614, 0.893),
        (1.7797, -8.0144, 0.614, 0.893),
    ]

    feats = [
        # Cedar-clad woodworking workshop / storage shed on West half of NW 700x350 zone
        {
            "id": "f1_nw_storage_shed",
            "floor": 1,
            "baseY": 0.0,
            "room": "f1_nw_outdoor_zone",
            "kind": "nw_storage_shed",
            "center": [-10.15, -8.05],
            "width": 3.10,
            "depth": 2.45,
            "height": 2.20,
            "rotationDeg": 0,
            "colorHint": "cedar_anthracite",
        },
        # Outdoor BBQ & Prep Kitchen Counter on East half of NW 700x350 zone (facing South)
        {
            "id": "f1_nw_outdoor_bbq_kitchen",
            "floor": 1,
            "baseY": 0.0,
            "room": "f1_nw_outdoor_zone",
            "kind": "outdoor_bbq_kitchen",
            "center": [-6.65, -8.85],
            "width": 2.70,
            "depth": 0.78,
            "height": 0.90,
            "rotationDeg": 0,
            "colorHint": "concrete_cedar",
        },
    ]

    for idx, (cx, cz, w, d) in enumerate(cad_stones, start=1):
        feats.append({
            "id": f"f1_stepping_stone_{idx:02d}",
            "floor": 1,
            "baseY": 0.0,
            "room": "f1_nw_outdoor_zone",
            "kind": "stepping_stone",
            "center": [round(cx, 4), round(cz, 4)],
            "width": round(w, 3),
            "depth": round(d, 3),
            "height": 0.04,
            "rotationDeg": 0,
            "colorHint": "limestone_paver",
        })

    return feats


# =============================================================================
# FURNITURE (Floor 1 + Floor 2, exact v6 CAD coordinates & orientations)
# =============================================================================
def build_furniture():
    return [
        # === FLOOR 1: LIVING ROOM (500x455) ===
        {
            "id": "f1_furn_l_sofa", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "l_sofa",
            "center": [-5.626, 5.073], "width": 3.751, "depth": 2.954, "height": 0.84, "rotationDeg": 0,
            "polygon": [
                [-7.502, 3.596], [-6.600, 3.596], [-6.600, 5.650],
                [-3.751, 5.650], [-3.751, 6.550], [-7.502, 6.550],
            ],
            "colorHint": "warm_linen",
        },
        {
            "id": "f1_furn_coffee_table", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "coffee_table",
            "shape": "oval", "center": [-5.28, 4.42], "width": 1.68, "depth": 0.86, "height": 0.40, "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {
            "id": "f1_furn_armchair_n", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "armchair",
            "center": [-3.40, 4.18], "width": 0.72, "depth": 0.74, "height": 0.78, "rotationDeg": 70,
            "colorHint": "warm_taupe",
        },
        {
            "id": "f1_furn_armchair_s", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "armchair",
            "center": [-3.45, 5.20], "width": 0.72, "depth": 0.74, "height": 0.78, "rotationDeg": 122,
            "colorHint": "warm_taupe",
        },
        {
            "id": "f1_furn_tv_console", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "tv_console",
            "center": [-5.525, 2.34], "width": 1.60, "depth": 0.40, "height": 0.50, "rotationDeg": 0,
            "colorHint": "walnut",
        },

        # === FLOOR 1: DINING (260cm wide) + SOUTH BUILT-IN BENCH ===
        {
            "id": "f1_furn_dining_table", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "dining_table",
            "center": [-1.35, 5.08], "width": 1.00, "depth": 2.00, "height": 0.76, "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {"id": "f1_furn_chair_w1", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-1.99, 4.43], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 270, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_w2", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-1.99, 5.08], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 270, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_w3", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-1.99, 5.73], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 270, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_e1", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-0.71, 4.43], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_e2", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-0.71, 5.08], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_e3", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-0.71, 5.73], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 90, "colorHint": "warm_oak"},
        # Built-in deep window bench / shelf under Dining south windows (ספסל בנוי / מדף עמוק)
        {"id": "f1_furn_dining_s_bench", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "bench", "center": [-1.35, 6.46], "width": 2.45, "depth": 0.40, "height": 0.44, "rotationDeg": 0, "colorHint": "warm_oak"},

        # === FLOOR 1: KITCHEN (425x360, L-counter, 200x60 island + 2 stools, cooktop, sink, fridge) ===
        {
            "id": "f1_furn_kitchen_l_counter", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "kitchen_counter",
            "center": [2.245, 5.719], "width": 4.00, "depth": 2.40, "height": 0.90, "rotationDeg": 0,
            "polygon": [
                [0.2452, 6.2710], [3.5937, 6.2710], [3.5937, 4.5184],
                [4.2457, 4.5184], [4.2457, 6.9187], [0.2452, 6.9187],
            ],
            "colorHint": "matte_cream_stone",
        },
        {"id": "f1_furn_cooktop", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "cooktop", "center": [1.168, 6.576], "width": 0.70, "depth": 0.50, "height": 0.02, "elevation": 0.905, "rotationDeg": 0, "colorHint": "black_glass"},
        {"id": "f1_furn_sink", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "sink", "center": [2.954, 6.584], "width": 0.60, "depth": 0.52, "height": 0.28, "elevation": 0.905, "rotationDeg": 180, "colorHint": "stainless"},
        {"id": "f1_furn_fridge", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "fridge", "center": [3.716, 3.852], "width": 0.90, "depth": 0.80, "height": 2.05, "rotationDeg": 90, "colorHint": "brushed_stainless"},
        {"id": "f1_furn_island", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "kitchen_island", "center": [1.443, 4.870], "width": 1.998, "depth": 0.601, "height": 0.90, "rotationDeg": 0, "colorHint": "warm_oak_stone"},
        {"id": "f1_furn_stool_n", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "bar_stool", "center": [0.812, 4.38], "width": 0.42, "depth": 0.42, "height": 0.66, "rotationDeg": 0, "colorHint": "warm_oak"},
        {"id": "f1_furn_stool_s", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "bar_stool", "center": [0.812, 5.36], "width": 0.42, "depth": 0.42, "height": 0.66, "rotationDeg": 180, "colorHint": "warm_oak"},

        # === FLOOR 1: MAMAD NW (305x335, 10.9 sqm) ===
        {"id": "f1_furn_mamad_bed", "floor": 1, "baseY": 0.0, "room": "f1_mamad", "kind": "single_bed", "center": [-1.18, -5.78], "width": 1.20, "depth": 1.96, "height": 1.00, "rotationDeg": 90, "colorHint": "warm_linen"},
        {"id": "f1_furn_mamad_wardrobe", "floor": 1, "baseY": 0.0, "room": "f1_mamad", "kind": "wardrobe", "center": [-2.35, -3.36], "width": 1.55, "depth": 0.62, "height": 2.45, "rotationDeg": 180, "colorHint": "matte_cream"},

        # === FLOOR 1: BEDROOM 1 (325x355, 11.5 sqm — two single beds + SW wardrobe) ===
        {"id": "f1_furn_bed1_bed_w", "floor": 1, "baseY": 0.0, "room": "f1_bedroom_1", "kind": "single_bed", "center": [0.495, -5.481], "width": 0.90, "depth": 2.00, "height": 0.98, "rotationDeg": 0, "colorHint": "warm_linen"},
        {"id": "f1_furn_bed1_bed_e", "floor": 1, "baseY": 0.0, "room": "f1_bedroom_1", "kind": "single_bed", "center": [2.845, -5.481], "width": 0.90, "depth": 2.00, "height": 0.98, "rotationDeg": 0, "colorHint": "warm_linen"},
        {"id": "f1_furn_bed1_wardrobe", "floor": 1, "baseY": 0.0, "room": "f1_bedroom_1", "kind": "wardrobe", "center": [0.37, -3.68], "width": 1.45, "depth": 0.60, "height": 2.45, "rotationDeg": 270, "colorHint": "matte_cream"},

        # === FLOOR 1: MAIN BATH & LAUNDRY (255 wide, built-in tub + W/D + vanity + WC) ===
        {"id": "f1_furn_main_bath_wd", "floor": 1, "baseY": 0.0, "room": "f1_main_bath", "kind": "washer_dryer", "center": [3.645, -6.031], "width": 0.50, "depth": 0.90, "height": 0.85, "rotationDeg": 0, "colorHint": "white_appliance"},
        {"id": "f1_furn_main_bath_vanity", "floor": 1, "baseY": 0.0, "room": "f1_main_bath", "kind": "vanity", "center": [3.65, -4.65], "width": 1.25, "depth": 0.50, "height": 0.85, "rotationDeg": 270, "colorHint": "warm_oak_ceramic"},
        {"id": "f1_furn_main_bath_toilet", "floor": 1, "baseY": 0.0, "room": "f1_main_bath", "kind": "toilet", "center": [3.72, -3.72], "width": 0.40, "depth": 0.64, "height": 0.80, "rotationDeg": 270, "colorHint": "ceramic"},
        {"id": "f1_furn_main_bath_tub", "floor": 1, "baseY": 0.0, "room": "f1_main_bath", "kind": "bathtub", "center": [5.47, -4.13], "width": 0.92, "depth": 1.48, "height": 0.55, "rotationDeg": 0, "colorHint": "ceramic"},

        # === FLOOR 1: MASTER BATH (160x200 + 100 built-in tub) ===
        {"id": "f1_furn_master_bath_tub", "floor": 1, "baseY": 0.0, "room": "f1_master_bath", "kind": "bathtub", "center": [6.845, -5.980], "width": 1.56, "depth": 0.96, "height": 0.55, "rotationDeg": 0, "colorHint": "ceramic"},
        {"id": "f1_furn_master_bath_vanity", "floor": 1, "baseY": 0.0, "room": "f1_master_bath", "kind": "vanity", "center": [7.38, -4.60], "width": 1.15, "depth": 0.50, "height": 0.85, "rotationDeg": 90, "colorHint": "warm_oak_ceramic"},
        {"id": "f1_furn_master_bath_toilet", "floor": 1, "baseY": 0.0, "room": "f1_master_bath", "kind": "toilet", "center": [7.31, -3.72], "width": 0.40, "depth": 0.66, "height": 0.80, "rotationDeg": 90, "colorHint": "ceramic"},

        # === FLOOR 1: MASTER BEDROOM (365x430, 21.5 sqm) ===
        {"id": "f1_furn_master_bed", "floor": 1, "baseY": 0.0, "room": "f1_master_suite", "kind": "double_bed", "center": [7.65, -1.92], "width": 1.80, "depth": 1.96, "height": 1.10, "rotationDeg": 90, "colorHint": "warm_linen"},
        {"id": "f1_furn_master_ns_n", "floor": 1, "baseY": 0.0, "room": "f1_master_suite", "kind": "nightstand", "center": [8.46, -3.02], "width": 0.50, "depth": 0.30, "height": 0.50, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f1_furn_master_ns_s", "floor": 1, "baseY": 0.0, "room": "f1_master_suite", "kind": "nightstand", "center": [8.46, -0.78], "width": 0.50, "depth": 0.30, "height": 0.50, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f1_furn_master_wardrobe", "floor": 1, "baseY": 0.0, "room": "f1_master_suite", "kind": "wardrobe", "center": [6.82, 0.79], "width": 3.60, "depth": 0.62, "height": 2.45, "rotationDeg": 180, "colorHint": "matte_cream"},

        # === FLOOR 1: GUEST WC & HALLWAY / COURTYARD BENCHES ===
        {"id": "f1_furn_guest_wc_toilet", "floor": 1, "baseY": 0.0, "room": "f1_guest_wc", "kind": "toilet", "center": [0.46, -0.82], "width": 0.38, "depth": 0.64, "height": 0.80, "rotationDeg": 90, "colorHint": "ceramic"},
        {"id": "f1_furn_guest_wc_vanity", "floor": 1, "baseY": 0.0, "room": "f1_guest_wc", "kind": "vanity", "center": [0.30, -1.30], "width": 0.52, "depth": 0.32, "height": 0.85, "rotationDeg": 0, "colorHint": "warm_oak_ceramic"},
        {"id": "f1_furn_hallway_bench_in", "floor": 1, "baseY": 0.0, "room": "f1_hallway", "kind": "bench", "center": [2.90, -1.13], "width": 3.50, "depth": 0.48, "height": 0.46, "rotationDeg": 180, "colorHint": "warm_oak"},
        {"id": "f1_furn_courtyard_bench_out", "floor": 1, "baseY": 0.0, "room": "f1_entry_courtyard", "kind": "bench", "center": [2.90, -0.33], "width": 3.50, "depth": 0.56, "height": 0.45, "rotationDeg": 0, "colorHint": "warm_oak"},

        # === FLOOR 2 (+3.50m): OFFICE / ROOM (290x355, 10.3 sqm) ===
        {"id": "f2_furn_office_wardrobe", "floor": 2, "baseY": F2_ELEV, "room": "f2_office", "kind": "wardrobe", "center": [0.943, -5.853], "width": 1.25, "depth": 0.60, "height": 2.40, "rotationDeg": 90, "colorHint": "matte_cream"},
        {"id": "f2_furn_office_desk", "floor": 2, "baseY": F2_ELEV, "room": "f2_office", "kind": "desk", "center": [0.918, -3.608], "width": 1.36, "depth": 0.65, "height": 0.75, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f2_furn_office_chair", "floor": 2, "baseY": F2_ELEV, "room": "f2_office", "kind": "chair", "center": [0.35, -3.61], "width": 0.48, "depth": 0.48, "height": 0.88, "rotationDeg": 270, "colorHint": "warm_taupe"},

        # === FLOOR 2 (+3.50m): BATHROOM (150x260) ===
        {"id": "f2_furn_bath_shower", "floor": 2, "baseY": F2_ELEV, "room": "f2_bath", "kind": "shower", "center": [2.093, -5.00], "width": 1.46, "depth": 1.00, "height": 2.05, "rotationDeg": 0, "colorHint": "glass_stone"},
        {"id": "f2_furn_bath_vanity", "floor": 2, "baseY": F2_ELEV, "room": "f2_bath", "kind": "vanity", "center": [1.59, -3.55], "width": 1.15, "depth": 0.48, "height": 0.85, "rotationDeg": 270, "colorHint": "warm_oak_ceramic"},
        {"id": "f2_furn_bath_toilet", "floor": 2, "baseY": F2_ELEV, "room": "f2_bath", "kind": "toilet", "center": [2.50, -3.72], "width": 0.38, "depth": 0.64, "height": 0.80, "rotationDeg": 90, "colorHint": "ceramic"},

        # === FLOOR 2 (+3.50m): CLINIC WC (100x185) ===
        {"id": "f2_furn_clinic_wc_toilet", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic_wc", "kind": "toilet", "center": [3.443, -5.18], "width": 0.38, "depth": 0.64, "height": 0.80, "rotationDeg": 0, "colorHint": "ceramic"},
        {"id": "f2_furn_clinic_wc_vanity", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic_wc", "kind": "vanity", "center": [3.77, -4.40], "width": 0.42, "depth": 0.30, "height": 0.85, "rotationDeg": 90, "colorHint": "warm_oak_ceramic"},

        # === FLOOR 2 (+3.50m): CLINIC (360x305, 17.2 sqm) ===
        {"id": "f2_furn_clinic_sofa", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "l_sofa", "center": [4.517, -4.412], "width": 1.53, "depth": 0.68, "height": 0.82, "rotationDeg": 270, "colorHint": "warm_linen"},
        {"id": "f2_furn_clinic_coffee_table", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "coffee_table", "shape": "oval", "center": [5.266, -4.397], "width": 0.58, "depth": 0.88, "height": 0.42, "rotationDeg": 0, "colorHint": "warm_oak"},
        {"id": "f2_furn_clinic_armchair_n", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "armchair", "center": [6.688, -4.759], "width": 0.76, "depth": 0.78, "height": 0.82, "rotationDeg": 0, "colorHint": "warm_taupe"},
        {"id": "f2_furn_clinic_armchair_s", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "armchair", "center": [6.688, -3.176], "width": 0.76, "depth": 0.78, "height": 0.82, "rotationDeg": 180, "colorHint": "warm_taupe"},
        {"id": "f2_furn_clinic_side_table", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "coffee_table", "shape": "oval", "center": [6.705, -3.944], "width": 0.50, "depth": 0.50, "height": 0.52, "rotationDeg": 0, "colorHint": "warm_oak"},
        {"id": "f2_furn_clinic_storage", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "wardrobe", "center": [7.493, -4.526], "width": 1.72, "depth": 0.30, "height": 2.20, "rotationDeg": 90, "colorHint": "matte_cream"},

        # === FLOOR 2 (+3.50m): HALLWAY BUILT-IN STORAGE / SOFA (אחסנה / ספה) ===
        {"id": "f2_furn_hallway_bench", "floor": 2, "baseY": F2_ELEV, "room": "f2_hallway_lounge", "kind": "bench", "center": [1.318, -1.104], "width": 3.05, "depth": 0.45, "height": 0.46, "rotationDeg": 180, "colorHint": "warm_oak"},
    ]


def build_camera_presets():
    return [
        {"id": "overview", "name": "Exterior Overview", "pos": [-15.5, 13.5, 15.5], "target": [0.0, 2.2, -1.0]},
        {"id": "east_facade", "name": "East Facade & Sloped Parapet", "pos": [20.0, 5.2, -1.5], "target": [6.5, 2.8, -1.5]},
        {"id": "nw_bbq", "name": "NW Workshop & BBQ Zone", "pos": [-3.5, 5.0, -1.8], "target": [-8.5, 1.0, -7.8]},
        {"id": "bev", "name": "Top-Down BEV", "pos": [4.0, 32.0, 0.01], "target": [4.0, 0.0, 0.0]},
        {"id": "living", "name": "F1 Living & Dining", "pos": [-6.8, 1.65, 5.2], "target": [-1.0, 1.35, 4.2]},
        {"id": "kitchen", "name": "F1 Kitchen", "pos": [-1.2, 1.65, 4.6], "target": [3.2, 1.30, 5.1]},
        {"id": "master", "name": "F1 Master Suite", "pos": [5.4, 1.65, 0.5], "target": [7.6, 1.35, -1.6]},
        {"id": "patio", "name": "F1 West Garden Pergola", "pos": [-6.6, 1.85, -5.6], "target": [-3.0, 1.80, 0.5]},
        {"id": "f2_overview", "name": "F2 Second Floor Overview", "pos": [-9.5, 11.5, 6.5], "target": [2.0, 4.4, -3.2]},
        {"id": "f2_clinic", "name": "F2 Clinic & Porch", "pos": [5.2, 5.15, -0.5], "target": [5.8, 4.85, -4.4]},
        {"id": "f2_office", "name": "F2 Office & Balcony", "pos": [0.5, 5.15, -3.2], "target": [-2.2, 4.85, -4.8]},
        {"id": "f2_terrace", "name": "F2 470cm Roof Terrace", "pos": [-6.5, 5.30, 5.6], "target": [-1.0, 4.60, 0.5]},
    ]


# =============================================================================
# AUTOMATED DUAL-FLOOR CAD VECTOR SELF-CHECK (Token-stream PDF parser)
# =============================================================================
def tokenize_pdf(s):
    tokens = []
    i, n = 0, len(s)
    while i < n:
        c = s[i]
        if c in " \t\r\n\f\x00":
            i += 1
        elif c == "%":
            j = s.find("\n", i)
            i = n if j == -1 else j + 1
        elif c == "(":
            depth = 1
            j = i + 1
            while j < n and depth > 0:
                if s[j] == "\\":
                    j += 2
                    continue
                if s[j] == "(":
                    depth += 1
                elif s[j] == ")":
                    depth -= 1
                j += 1
            tokens.append(s[i:j])
            i = j
        elif c == "<" and i + 1 < n and s[i + 1] == "<":
            tokens.append("<<")
            i += 2
        elif c == ">" and i + 1 < n and s[i + 1] == ">":
            tokens.append(">>")
            i += 2
        elif c == "<":
            j = s.find(">", i + 1)
            tokens.append(s[i : j + 1])
            i = j + 1
        elif c in "[]":
            tokens.append(c)
            i += 1
        else:
            j = i + 1
            while j < n and s[j] not in " \t\r\n\f\x00()<>[]/%":
                j += 1
            tokens.append(s[i:j])
            i = j
    return tokens


def mat_mul(m1, m2):
    a1, b1, c1, d1, e1, f1 = m1
    a2, b2, c2, d2, e2, f2 = m2
    return (
        a1 * a2 + b1 * c2, a1 * b2 + b1 * d2,
        c1 * a2 + d1 * c2, c1 * b2 + d1 * d2,
        e1 * a2 + f1 * c2 + e2, e1 * b2 + f1 * d2 + f2,
    )


def apply_pt(m, x, y):
    a, b, c, d, e, f = m
    return (a * x + c * y + e, b * x + d * y + f)


def extract_cad_wall_polygons(pdf_path, origin):
    ox, oy = origin
    data = open(pdf_path, "rb").read()
    m = re.search(rb"\b4 0 obj\s*<<.*?>>\s*stream\r?\n(.*?)\r?\nendstream", data, re.S)
    raw = zlib.decompress(m.group(1)).decode("latin1")
    toks = tokenize_pdf(raw)

    stack, gstack = [], []
    ctm = (1, 0, 0, 1, 0, 0)
    lw = 1.0
    sc = (0.0, 0.0, 0.0)
    cur_subpaths, cur_path = [], []
    in_array, arr = False, []
    segs = []

    def to_m(pt):
        return ((pt[0] - ox) * M_PER_PT, ((PAGE_H_A4 - pt[1]) - oy) * M_PER_PT)

    for t in toks:
        if t == "[":
            in_array = True
            arr = []
            continue
        if t == "]":
            in_array = False
            stack.append(arr)
            continue
        if in_array:
            arr.append(t)
            continue
        if t[0] in "0123456789+-." or t[0] in "/(<":
            stack.append(t)
            continue
        if t == "q":
            gstack.append((ctm, lw, sc))
        elif t == "Q":
            if gstack:
                ctm, lw, sc = gstack.pop()
        elif t == "cm":
            ctm = mat_mul([float(x) for x in stack[-6:]], ctm)
        elif t == "w":
            lw = float(stack[-1])
        elif t in ("RG", "SC", "SCN"):
            try:
                sc = tuple(round(float(x), 3) for x in stack[-3:])
            except Exception:
                pass
        elif t == "m":
            x, y = float(stack[-2]), float(stack[-1])
            if cur_path:
                cur_subpaths.append(cur_path)
            cur_path = [apply_pt(ctm, x, y)]
        elif t == "l":
            cur_path.append(apply_pt(ctm, float(stack[-2]), float(stack[-1])))
        elif t == "re":
            x, y, w, h = [float(v) for v in stack[-4:]]
            if cur_path:
                cur_subpaths.append(cur_path)
            p1 = apply_pt(ctm, x, y)
            p2 = apply_pt(ctm, x + w, y)
            p3 = apply_pt(ctm, x + w, y + h)
            p4 = apply_pt(ctm, x, y + h)
            cur_subpaths.append([p1, p2, p3, p4, p1])
            cur_path = []
        elif t == "h":
            if cur_path:
                cur_path.append(cur_path[0])
                cur_subpaths.append(cur_path)
                cur_path = []
        elif t in ("S", "s", "f", "F", "f*", "B", "B*", "b", "b*", "n"):
            if cur_path:
                if t in ("s", "b", "b*"):
                    cur_path.append(cur_path[0])
                cur_subpaths.append(cur_path)
                cur_path = []
            eff_lw = round(lw * math.hypot(ctm[0], ctm[1]), 3)
            if t in ("S", "s") and abs(eff_lw - 1.32) < 0.05 and sc == (0.0, 0.0, 0.0):
                for sp in cur_subpaths:
                    for i in range(len(sp) - 1):
                        p1, p2 = to_m(sp[i]), to_m(sp[i + 1])
                        if math.hypot(p2[0] - p1[0], p2[1] - p1[1]) < 0.01:
                            continue
                        if min(p1[1], p2[1]) < -8.5 or max(p1[1], p2[1]) > 9.0:
                            continue
                        segs.append((p1, p2))
            cur_subpaths = []
        stack.clear()

    # Reconstruct closed wall polygons from 1.32w segments via endpoint chaining
    adj = defaultdict(list)

    def key(pt):
        return (round(pt[0] / 0.015), round(pt[1] / 0.015))

    node_pt = {}
    for p1, p2 in segs:
        k1, k2 = key(p1), key(p2)
        if k1 == k2:
            continue
        node_pt[k1] = p1
        node_pt[k2] = p2
        adj[k1].append(k2)
        adj[k2].append(k1)

    visited = set()
    polys = []
    for start in list(adj.keys()):
        if start in visited:
            continue
        # BFS component
        comp = []
        q = [start]
        visited.add(start)
        while q:
            u = q.pop()
            comp.append(u)
            for v in adj[u]:
                if v not in visited:
                    visited.add(v)
                    q.append(v)
        # Walk closed ring if degree == 2 everywhere
        if len(comp) >= 4 and all(len(set(adj[u])) == 2 for u in comp):
            ring = [comp[0]]
            prev = None
            cur = comp[0]
            while True:
                nbrs = [v for v in set(adj[cur]) if v != prev]
                if not nbrs:
                    break
                nxt = nbrs[0]
                if nxt == ring[0]:
                    break
                ring.append(nxt)
                prev, cur = cur, nxt
            if len(ring) >= 4:
                polys.append([node_pt[k] for k in ring])
    return polys


def point_in_poly(x, z, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, zi = poly[i]
        xj, zj = poly[j]
        if ((zi > z) != (zj > z)) and (x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def wall_solid_rects(walls, floor):
    rects = []
    for w in walls:
        if w.get("floor", 1) != floor:
            continue
        if w["type"] in ("parapet", "railing"):
            continue
        if w.get("hideInCritic"):
            continue
        x1, z1 = w["start"]
        x2, z2 = w["end"]
        t = w["thickness"]
        is_h = abs(z2 - z1) < abs(x2 - x1)
        length = abs(x2 - x1) if is_h else abs(z2 - z1)
        ops = sorted(w.get("openings", []), key=lambda o: o["offsetAlongWall"])
        cursor = 0.0
        spans = []
        for op in ops:
            o0 = op["offsetAlongWall"]
            o1 = o0 + op["width"]
            if o0 - cursor > 0.005:
                spans.append((cursor, o0))
            cursor = max(cursor, o1)
        if length - cursor > 0.005:
            spans.append((cursor, length))
        for a, b in spans:
            if is_h:
                rx0, rx1 = min(x1, x2) + a, min(x1, x2) + b
                rz0, rz1 = z1 - t * 0.5, z1 + t * 0.5
            else:
                rx0, rx1 = x1 - t * 0.5, x1 + t * 0.5
                rz0, rz1 = min(z1, z2) + a, min(z1, z2) + b
            rects.append((w["id"], rx0, rz0, rx1, rz1))
    return rects


def run_iou_check(label, pdf_path, origin, walls, floor):
    cad_polys = extract_cad_wall_polygons(pdf_path, origin)
    rects = wall_solid_rects(walls, floor)

    # Check pairwise pier overlaps (> 0.002 sqm)
    overlaps = []
    for i in range(len(rects)):
        id1, x0a, z0a, x1a, z1a = rects[i]
        for j in range(i + 1, len(rects)):
            id2, x0b, z0b, x1b, z1b = rects[j]
            ox = min(x1a, x1b) - max(x0a, x0b)
            oz = min(z1a, z1b) - max(z0a, z0b)
            if ox > 0.01 and oz > 0.01:
                overlaps.append((id1, id2, round(ox * oz, 4)))

    # 3cm grid IoU across house bounding box
    step = 0.03
    xs = [round(-8.5 + i * step, 4) for i in range(int(18.0 / step))]
    zs = [round(-7.2 + j * step, 4) for j in range(int(15.0 / step))]
    cad_bboxes = [(min(p[0] for p in poly), max(p[0] for p in poly), min(p[1] for p in poly), max(p[1] for p in poly), poly) for poly in cad_polys]

    inter = union = cad_only = json_only = 0
    for z in zs:
        act_cad = [b for b in cad_bboxes if b[2] <= z <= b[3]]
        act_rec = [r for r in rects if r[2] <= z <= r[4]]
        if not act_cad and not act_rec:
            continue
        for x in xs:
            in_cad = any(b[0] <= x <= b[1] and point_in_poly(x, z, b[4]) for b in act_cad)
            in_json = any(r[1] <= x <= r[3] for r in act_rec)
            if in_cad and in_json:
                inter += 1
                union += 1
            elif in_cad:
                cad_only += 1
                union += 1
            elif in_json:
                json_only += 1
                union += 1

    iou = (inter / union * 100.0) if union else 0.0
    print(f"[{label}] CAD polys={len(cad_polys)} | JSON piers={len(rects)} | Pier overlaps={len(overlaps)}")
    if overlaps:
        for ov in overlaps[:10]:
            print(f"  OVERLAP: {ov}")
    print(f"[{label}] Wall IoU = {iou:.2f}% (inter={inter}, cad_only={cad_only}, json_only={json_only})")
    return iou, len(overlaps)


def main():
    os.makedirs(SNAPSHOT_DIR, exist_ok=True)
    f1_walls = build_floor1_walls()
    f2_walls = build_floor2_walls()
    all_walls = f1_walls + f2_walls
    stairs = build_stairs()
    rooms = build_rooms()
    floor_slab = build_floor_slab()
    pergolas = build_pergolas()
    outdoor_features = build_outdoor_features()
    furniture = build_furniture()
    camera_presets = build_camera_presets()

    plan = {
        "meta": {
            "name": "Livne House — Option 6 (v6, 22.12.2026)",
            "snapshotId": SNAPSHOT_ID,
            "date": "2026-12-22",
            "units": "meters",
            "ceilingHeight": F1_CEIL,
            "slabThickness": 0.15,
            "floors": [
                {
                    "level": 1,
                    "name": "Ground Floor",
                    "nameHe": "קומת קרקע (~153 מ״ר)",
                    "elevation": F1_ELEV,
                    "ceilingHeight": F1_CEIL,
                    "planCadUrl": f"/plans/{SNAPSHOT_ID}/plan-cad-f1.png",
                },
                {
                    "level": 2,
                    "name": "Second Floor",
                    "nameHe": "קומה שנייה (~57 מ״ר)",
                    "elevation": F2_ELEV,
                    "ceilingHeight": F2_CEIL,
                    "planCadUrl": f"/plans/{SNAPSHOT_ID}/plan-cad-f2.png",
                },
            ],
            "site": {
                "lat": 32.96720389,
                "lon": 35.09612136,
                "northAngleDeg": -16.17,
                "elevationM": 18.74,
                "gush": 19959,
                "helka": 297,
                "migrash": 4,
                "timezone": "Asia/Jerusalem",
                "locationLabel": "Gush 19959 · Helka 297 · Lot 4",
                "cadParcelPolygon": [
                    [-12.0633, -9.7818],
                    [12.9473, -9.7818],
                    [13.0573, 10.2164],
                    [-11.9363, 10.2164],
                ],
                "cadRoadPolygon": [
                    [15.2079, -13.5918],
                    [20.9906, -13.5918],
                    [21.1430, 13.1967],
                    [15.3687, 13.1967],
                ],
            },
            "planImage": {
                "cadUrl": f"/plans/{SNAPSHOT_ID}/plan-cad-f1.png",
                "cadF2Url": f"/plans/{SNAPSHOT_ID}/plan-cad-f2.png",
                "coloredUrl": None,
                "pixelWidth": PIXEL_W,
                "pixelHeight": PIXEL_H,
                "widthMeters": WIDTH_M,
                "heightMeters": HEIGHT_M,
                "worldBounds": {
                    "minX": MIN_X_M,
                    "maxX": MAX_X_M,
                    "minZ": MIN_Z_M,
                    "maxZ": MAX_Z_M,
                },
            },
        },
        "walls": all_walls,
        "rooms": rooms,
        "stairs": stairs,
        "floorSlab": floor_slab,
        "pergolas": pergolas,
        "outdoorFeatures": outdoor_features,
        "furniture": furniture,
        "cameraPresets": camera_presets,
    }

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(plan, f, indent=2, ensure_ascii=False)

    f1_ops = sum(len(w.get("openings", [])) for w in f1_walls)
    f2_ops = sum(len(w.get("openings", [])) for w in f2_walls)
    print(f"Wrote {OUT_JSON}")
    print(f"  Floor 1: {len(f1_walls)} walls, {f1_ops} openings")
    print(f"  Floor 2: {len(f2_walls)} walls/railings/parapets, {f2_ops} openings")
    print(f"  Rooms: {len(rooms)} | Stairs: {len(stairs)} ({sum(len(s['steps']) for s in stairs)} steps)")
    print(f"  Pergolas: {len(pergolas)} | Outdoor features: {len(outdoor_features)} | Furniture: {len(furniture)}")

    # Update public/plans/index.json preserving v5-option5 and v1-base-floor1
    with open(INDEX_JSON, "r", encoding="utf-8") as f:
        idx = json.load(f)

    v6_entry = {
        "id": SNAPSHOT_ID,
        "label": "v6 — Option 6 (22.12.2026 · 2 Floors)",
        "date": "2026-12-22",
        "path": f"./plans/{SNAPSHOT_ID}",
        "notes": "2-floor Option 6: U-shaped 20-step interior stairs, 470cm south roof terrace + vitrina, North Clinic balcony (85cm), East stairs sloped parapet + Clinic porch vertical-bar railing, NW 700x350 workshop/BBQ zone + 12 stepping stones.",
    }
    existing = [p for p in idx.get("plans", []) if p.get("id") != SNAPSHOT_ID]
    idx["defaultPlan"] = SNAPSHOT_ID
    idx["plans"] = [v6_entry] + existing
    with open(INDEX_JSON, "w", encoding="utf-8") as f:
        json.dump(idx, f, indent=2, ensure_ascii=False)
    print(f"Updated {INDEX_JSON} (defaultPlan={SNAPSHOT_ID}, total plans={len(idx['plans'])})")

    # Automated Dual-Floor CAD Vector IoU & Overlap Self-Check
    print("\n--- Running Automated Dual-Floor CAD Vector Self-Check ---")
    run_iou_check("F1", F1_PDF, F1_ORIGIN, all_walls, floor=1)
    run_iou_check("F2", F2_PDF, F2_ORIGIN, all_walls, floor=2)

    # Automated 3D Exterior Stair Clearance Check (verify NO wall protrudes above ANY step 1..20!)
    ext_stair = next(s for s in stairs if s["id"] == "exterior_stairs")
    clashes = []
    for st in ext_stair["steps"]:
        xs = [p[0] for p in st["polygon"]]
        zs = [p[1] for p in st["polygon"]]
        sx0, sx1, sz0, sz1 = min(xs), max(xs), min(zs), max(zs)
        tread_y = st["elevation"]
        for w in all_walls:
            if w["type"] in ("railing",):
                continue
            x1, z1 = w["start"]
            x2, z2 = w["end"]
            t = w["thickness"]
            is_h = abs(z2 - z1) < abs(x2 - x1)
            wx0, wx1 = (min(x1, x2), max(x1, x2)) if is_h else (x1 - t * 0.5, x1 + t * 0.5)
            wz0, wz1 = (z1 - t * 0.5, z1 + t * 0.5) if is_h else (min(z1, z2), max(z1, z2))
            ox = min(sx1, wx1) - max(sx0, wx0)
            oz = min(sz1, wz1) - max(sz0, wz0)
            if ox > 0.015 and oz > 0.015:
                # Compute max top Y of wall inside the overlap region
                if w["type"] == "sloped_parapet":
                    L = math.hypot(x2 - x1, z2 - z1)
                    # sample endpoints of overlap along wall
                    if is_h:
                        ts = [(max(sx0, wx0) - x1) / (x2 - x1), (min(sx1, wx1) - x1) / (x2 - x1)]
                    else:
                        ts = [(max(sz0, wz0) - z1) / (z2 - z1), (min(sz1, wz1) - z1) / (z2 - z1)]
                    top_y = w["baseY"] + max(w["startHeight"] + (w["endHeight"] - w["startHeight"]) * max(0.0, min(1.0, u)) for u in ts)
                else:
                    top_y = w["baseY"] + w["height"]
                if top_y > tread_y - 0.01:
                    clashes.append((st["index"], w["id"], round(ox, 3), round(oz, 3), round(tread_y, 3), round(top_y, 3)))
    print(f"[STAIR CLEARANCE] Exterior stairs (20 steps) clashes = {len(clashes)}")
    for c in clashes:
        print(f"  CLASH step {c[0]} vs {c[1]}: ox={c[2]}m oz={c[3]}m treadY={c[4]}m wallTopY={c[5]}m")
    assert len(clashes) == 0, f"Found {len(clashes)} exterior stair obstructions!"


if __name__ == "__main__":
    main()
