#!/usr/bin/env python3
"""
Authoritative 2-Floor CAD Geometry Extractor for Livne House 3D — v5 (Option 5, 03.12.2026).
Generates public/plans/v5-option5/house-plan.json locked dead-on to the exact same fixed
GovMap Gush 19959 / Helka 297 coordinate system as v4, updates public/plans/index.json,
and runs automated 2D CAD vector IoU & overlap self-checks on BOTH Floor 1 and Floor 2.
"""

import json
import math
import os
import re
import zlib
from collections import defaultdict

PROJECT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d"
F1_PDF = "/Users/amirlivne/.gemini/antigravity/brain/1fdec7f4-8ece-4b8f-afa1-fcdef26692ec/.user_uploaded/media_1797233951233_4523d63a.pdf"
F2_PDF = "/Users/amirlivne/.gemini/antigravity/brain/1fdec7f4-8ece-4b8f-afa1-fcdef26692ec/.user_uploaded/media_1797233951223_1a446327.pdf"
SNAPSHOT_ID = "v5-option5"
SNAPSHOT_DIR = os.path.join(PROJECT_DIR, "public/plans", SNAPSHOT_ID)
OUT_JSON = os.path.join(SNAPSHOT_DIR, "house-plan.json")
INDEX_JSON = os.path.join(PROJECT_DIR, "public/plans/index.json")

# Exact 1:100 architectural scale matching v4 & GovMap Helka 297
M_PER_PT = 2.54 / 72.0
PAGE_H_A4 = 595.32001
F1_ORIGIN = (394.6908, 289.7593)
F2_ORIGIN = (416.1708, 290.1193)

# Identical worldBounds & pixel resolution as v4 (zero jump when toggling v4 <-> v5!)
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


def h_wall(wid, wtype, x1, x2, z_min, z_max, openings=None, floor=1, baseY=None, height=None):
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
        assert o_start >= -0.002 and o_start + o_width <= (x2 - x1) + 0.002, (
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
    return {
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


def v_wall(wid, wtype, z1, z2, x_min, x_max, openings=None, floor=1, baseY=None, height=None):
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
        assert o_start >= -0.002 and o_start + o_width <= (z2 - z1) + 0.002, (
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
    return {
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


def poly_wall(wid, wtype, pts, floor=1, baseY=None, height=None):
    if baseY is None:
        baseY = F1_ELEV if floor == 1 else F2_ELEV
    if height is None:
        height = F1_CEIL if floor == 1 else F2_CEIL
    return {
        "id": wid,
        "floor": floor,
        "type": wtype,
        "polygon": [[round(x, 4), round(z, 4)] for x, z in pts],
        "baseY": round(baseY, 4),
        "height": round(height, 4),
    }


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
# FLOOR 1 WALLS (25 CAD 1.76w components -> 100% IoU, 0 pier overlaps)
# =============================================================================
def build_floor1_walls():
    walls = []

    # 1. Living West exterior wall (Comp 12, Comp 2, Comp 0 west leg)
    walls.append(v_wall(
        "f1_w_living_west", "exterior", 1.7710, 7.1727, -8.9031, -8.6533,
        openings=[
            {"id": "o_f1_living_w_n", "kind": "window", "a": 3.8199, "b": 4.6200, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
            {"id": "o_f1_living_w_s", "kind": "window", "a": 5.0222, "b": 5.8223, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=1,
    ))

    # 2. Living North exterior wall to West Patio (Comp 10 + Comp 11 bottom)
    walls.append(h_wall(
        "f1_w_living_north", "exterior", -8.6533, -3.0018, 1.7710, 2.1223,
        openings=[
            {"id": "o_f1_living_n_w", "kind": "window", "a": -8.6533, "b": -7.8532, "sillHeight": 0.0, "height": 2.50, "swing": "none"},
            {"id": "o_f1_living_n_patio", "kind": "sliding_door", "a": -5.8551, "b": -3.3532, "sillHeight": 0.0, "height": 2.50, "swing": "sliding"},
        ],
        floor=1,
    ))

    # 3. Living South exterior wall (Comp 0 inner + Comp 1 inner)
    walls.append(h_wall(
        "f1_w_living_south", "exterior", -8.6533, -3.0018, 6.2202, 6.4700,
        openings=[
            {"id": "o_f1_living_s_sliding", "kind": "sliding_door", "a": -8.2554, "b": -3.6537, "sillHeight": 0.0, "height": 2.50, "swing": "sliding"},
        ],
        floor=1,
    ))

    # 4. Dining South facade (Comp 1 south leg, Comp 3 pier + flanking tall windows)
    walls.append(v_wall("f1_w_dining_sw_pier", "exterior", 6.4700, 7.1727, -3.2516, -3.0018, floor=1))
    walls.append(h_wall(
        "f1_w_dining_south", "exterior", -3.0018, -0.4025, 6.6732, 6.9229,
        openings=[
            {"id": "o_f1_dining_s_w", "kind": "window", "a": -3.0018, "b": -2.2017, "sillHeight": 0.0, "height": 2.50, "swing": "none"},
            {"id": "o_f1_dining_s_e", "kind": "window", "a": -1.2026, "b": -0.4025, "sillHeight": 0.0, "height": 2.50, "swing": "none"},
        ],
        floor=1,
    ))

    # 5. Kitchen South, West corner, East & North walls (Comp 4, Comp 5, Comp 8, Comp 7, Comp 6)
    walls.append(v_wall("f1_w_kitchen_sw_corner", "exterior", 6.2202, 6.9229, -0.4025, -0.1528, floor=1))
    walls.append(h_wall(
        "f1_w_kitchen_south", "exterior", -0.4025, 5.0966, 6.9229, 7.1727,
        openings=[
            {"id": "o_f1_kitchen_s_win", "kind": "window", "a": 1.5448, "b": 4.0467, "sillHeight": 1.05, "height": 1.45, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(v_wall(
        "f1_w_kitchen_east", "exterior", 2.8716, 6.9229, 4.8468, 5.0966,
        openings=[
            {"id": "o_f1_kitchen_e_n", "kind": "window", "a": 4.6200, "b": 5.3227, "sillHeight": 1.05, "height": 1.45, "swing": "none"},
            {"id": "o_f1_kitchen_e_s", "kind": "window", "a": 5.5725, "b": 6.2710, "sillHeight": 1.05, "height": 1.45, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_kitchen_fridge_div", "interior", 4.1949, 4.8468, 4.4210, 4.5226, floor=1))
    walls.append(h_wall("f1_w_kitchen_ne_nib", "exterior", 4.7452, 4.8468, 2.8716, 2.9732, floor=1))
    walls.append(h_wall(
        "f1_w_kitchen_north", "exterior", 0.8463, 4.8468, 2.9732, 3.3204,
        openings=[
            {"id": "o_f1_kitchen_n_courtyard", "kind": "sliding_door", "a": 1.7480, "b": 3.9451, "sillHeight": 0.0, "height": 2.50, "swing": "sliding"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_foyer_niche_top", "interior", 0.2960, 0.5965, 1.7710, 1.8726, floor=1))
    walls.append(h_wall("f1_w_foyer_niche_bot", "interior", 0.2960, 0.5965, 3.2230, 3.3204, floor=1))

    # 6. Main Entrance Wall (Comp 21 east + Main Entrance Door + Comp 6 vertical)
    walls.append(v_wall(
        "f1_w_main_entrance", "exterior", -0.1806, 3.3204, 0.5965, 0.8463,
        openings=[
            {"id": "o_f1_main_entrance", "kind": "entrance_door", "a": 0.4713, "b": 1.5720, "sillHeight": 0.0, "height": 2.35, "swing": "right_out"},
        ],
        floor=1,
    ))

    # 7. Guest WC & South Shaft (Comp 20 & Comp 21)
    walls.append(h_wall("f1_w_guest_wc_north", "interior", -0.4025, 1.5956, -1.3786, -1.2770, floor=1))
    walls.append(v_wall(
        "f1_w_guest_wc_west", "interior", -1.2770, 0.4205, -0.4025, -0.3052,
        openings=[
            {"id": "o_f1_guest_wc_door", "kind": "door", "a": -1.1797, "b": -0.2780, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_south_shaft_north", "interior", -0.3052, 0.5965, -0.1806, -0.0790, floor=1))
    walls.append(h_wall(
        "f1_w_guest_wc_south", "exterior", 0.8463, 1.7480, -0.1806, 0.0692,
        openings=[
            {"id": "o_f1_guest_wc_win", "kind": "high_window", "a": 0.9479, "b": 1.3458, "sillHeight": 1.55, "height": 0.80, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(v_wall("f1_w_guest_wc_east", "interior", -1.2770, -0.1806, 1.4982, 1.5956, floor=1))
    walls.append(v_wall("f1_w_guest_wc_east_outer", "exterior", -0.8791, -0.1806, 1.5956, 1.7480, floor=1))

    # 8. Hallway South Courtyard Wall & Master West Wall (Comp 20 east + Comp 22 + Comp 9 west)
    walls.append(h_wall(
        "f1_w_hallway_courtyard", "exterior", 1.7480, 4.7452, -0.8791, -0.6293,
        openings=[
            {"id": "o_f1_hallway_courtyard_win", "kind": "window", "a": 1.8454, "b": 3.4456, "sillHeight": 0.70, "height": 1.70, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(v_wall(
        "f1_w_master_west_ext", "exterior", -1.0273, 1.3730, 4.7452, 4.9950,
        openings=[
            {"id": "o_f1_master_w_patio_win", "kind": "window", "a": -0.4304, "b": 0.3655, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(v_wall("f1_w_master_flue_west", "interior", -1.7300, -1.0273, 4.7452, 4.8468, floor=1))
    walls.append(h_wall("f1_w_master_flue_north", "interior", 4.5462, 4.9950, -1.8274, -1.7300, floor=1))

    # 9. Master Suite East (הורים 21.5 מ"ר) (Comp 9, Comp 18, Comp 19, Comp 22 top)
    walls.append(h_wall("f1_w_master_south", "exterior", 4.9950, 8.8981, 1.1233, 1.3730, floor=1))
    walls.append(h_wall("f1_w_master_sw_nib", "exterior", 4.7452, 5.0966, 1.3730, 1.4704, floor=1))
    walls.append(v_wall(
        "f1_w_master_east", "exterior", -3.5800, 1.1233, 8.6483, 8.8981,
        openings=[
            {"id": "o_f1_master_e_win", "kind": "window", "a": -2.2803, "b": -0.4769, "sillHeight": 1.05, "height": 1.35, "swing": "none"},
        ],
        floor=1,
    ))
    # Master Entry Door wall (between Comp 19 west and Comp 22 top nib)
    walls.append(v_wall(
        "f1_w_master_entry", "interior", -3.3810, -1.8274, 4.8976, 4.9950,
        openings=[
            {"id": "o_f1_master_door", "kind": "door", "a": -2.7799, "b": -1.8782, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_master_entry_jamb", "interior", 4.8468, 4.8976, -2.9280, -2.8307, floor=1))
    # Master Suite / Master Bath divider wall (Comp 19 + Comp 18 mid)
    walls.append(h_wall(
        "f1_w_master_north", "interior", 4.9950, 7.7466, -3.3810, -3.1778,
        openings=[
            {"id": "o_f1_master_bath_door", "kind": "door", "a": 6.0491, "b": 6.9465, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=1,
    ))

    # 10. Master Bath (NE) & Exterior East Stairs Enclosure (Comp 17, Comp 18)
    walls.append(v_wall("f1_w_ext_stairs_east", "exterior", -6.7296, -3.5800, 8.7965, 8.8981, floor=1))
    walls.append(h_wall("f1_w_ext_stairs_south", "exterior", 7.6450, 8.7965, -3.7789, -3.5800, floor=1))
    walls.append(v_wall("f1_w_ext_stairs_west", "exterior", -6.7296, -3.7789, 7.6450, 7.8990, floor=1))
    walls.append(v_wall("f1_w_master_bath_se_corner", "exterior", -3.5800, -3.3810, 7.6450, 7.7466, floor=1))
    walls.append(h_wall(
        "f1_w_master_bath_north", "exterior", 5.9475, 7.6450, -6.7296, -6.4798,
        openings=[
            {"id": "o_f1_master_bath_n_win", "kind": "high_window", "a": 6.5486, "b": 7.1455, "sillHeight": 1.55, "height": 0.80, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(h_wall(
        "f1_w_master_bath_shower_div", "interior", 6.0491, 7.6450, -5.4807, -5.3791,
        openings=[
            {"id": "o_f1_master_shower_entry", "kind": "opening", "a": 6.4978, "b": 7.1963, "sillHeight": 0.0, "height": 2.20, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(v_wall("f1_w_master_bath_west", "interior", -6.4798, -3.7789, 5.9475, 6.0491, floor=1))

    # 11. Main Bath (255x310) & Laundry Closet / Shaft (Comp 15, Comp 16, Comp 17)
    walls.append(h_wall(
        "f1_w_main_bath_north", "exterior", 3.2974, 5.9475, -6.7296, -6.4798,
        openings=[
            {"id": "o_f1_main_bath_n_win", "kind": "high_window", "a": 4.1483, "b": 4.7452, "sillHeight": 1.55, "height": 0.80, "swing": "none"},
            {"id": "o_f1_laundry_n_door", "kind": "door", "a": 5.0458, "b": 5.8459, "sillHeight": 0.0, "height": 2.20, "swing": "right_out"},
        ],
        floor=1,
    ))
    walls.append(v_wall(
        "f1_w_laundry_shaft_west", "interior", -6.4798, -3.7789, 4.8976, 4.9950,
        openings=[
            {"id": "o_f1_laundry_passage", "kind": "opening", "a": -6.0776, "b": -4.5790, "sillHeight": 0.0, "height": 2.35, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_laundry_shaft_south", "interior", 4.9950, 5.9475, -3.8805, -3.7789, floor=1))
    walls.append(v_wall("f1_w_main_bath_west", "interior", -6.4798, -2.8307, 3.2974, 3.3948, floor=1))
    walls.append(h_wall("f1_w_main_bath_tub_stub", "interior", 3.3948, 3.7969, -5.5781, -5.4807, floor=1))
    walls.append(h_wall("f1_w_main_bath_sw_niche_top", "interior", 3.3948, 3.8985, -3.3810, -3.2794, floor=1))
    walls.append(v_wall("f1_w_main_bath_sw_niche_e", "interior", -3.2794, -2.9280, 3.7969, 3.8985, floor=1))
    walls.append(h_wall(
        "f1_w_main_bath_south", "interior", 3.7969, 4.8468, -2.9280, -2.8307,
        openings=[
            {"id": "o_f1_main_bath_door", "kind": "door", "a": 3.9959, "b": 4.8468, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=1,
    ))

    # 12. Bedroom 1 (חדר 1 11.5 מ"ר, 325x355) (Comp 14 east + Comp 15 west)
    walls.append(h_wall(
        "f1_w_bed1_north", "exterior", 0.0462, 3.2974, -6.7296, -6.4798,
        openings=[
            {"id": "o_f1_bed1_n_win", "kind": "window", "a": 0.7955, "b": 2.1967, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(h_wall(
        "f1_w_bed1_south", "interior", 0.0462, 3.2974, -2.9280, -2.8307,
        openings=[
            {"id": "o_f1_bed1_door", "kind": "door", "a": 0.1478, "b": 1.0453, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=1,
    ))

    # 13. Mamad NW (ממ"ד 10.2 מ"ר, 280x335) (Comp 13 + Comp 14 west)
    walls.append(h_wall(
        "f1_w_mamad_north", "mamad", -3.2516, 0.0462, -6.5814, -6.3782,
        openings=[
            {"id": "o_f1_mamad_n_win", "kind": "window", "a": -2.0535, "b": -1.0545, "sillHeight": 1.05, "height": 1.15, "swing": "none"},
        ],
        floor=1,
    ))
    walls.append(h_wall("f1_w_mamad_n_cheek_w", "mamad", -3.2516, -2.5531, -6.7296, -6.5814, floor=1))
    walls.append(h_wall("f1_w_mamad_n_lip_w", "mamad", -2.5531, -2.0535, -6.7296, -6.6788, floor=1))
    walls.append(h_wall("f1_w_mamad_n_lip_e", "mamad", -1.0545, -0.5549, -6.7296, -6.6788, floor=1))
    walls.append(h_wall("f1_w_mamad_n_cheek_e", "mamad", -0.5549, 0.0462, -6.7296, -6.5814, floor=1))
    walls.append(v_wall("f1_w_mamad_west", "mamad", -6.3782, -2.1279, -3.2516, -2.9552, floor=1))
    walls.append(v_wall("f1_w_mamad_east", "mamad", -6.3782, -2.8307, -0.1528, 0.0462, floor=1))
    walls.append(h_wall(
        "f1_w_mamad_south_door", "mamad", -1.7530, -0.1528, -3.0296, -2.8307,
        openings=[
            {"id": "o_f1_mamad_door", "kind": "mamad_door", "a": -1.3550, "b": -0.4533, "sillHeight": 0.0, "height": 2.05, "swing": "left_in"},
        ],
        floor=1,
    ))
    walls.append(v_wall("f1_w_mamad_south_step", "mamad", -2.8307, -2.3311, -1.7530, -1.5540, floor=1))
    walls.append(h_wall("f1_w_mamad_south_wardrobe", "mamad", -2.9552, -1.5540, -2.3311, -2.1279, floor=1))
    walls.append(v_wall("f1_w_mamad_stair_nib", "mamad", -2.1279, -1.9798, -1.6514, -1.5540, floor=1))

    # 14. Stairwell West Wall (Comp 13 bottom + Comp 11 top)
    walls.append(v_wall(
        "f1_w_stairwell_west", "exterior", -2.1279, 1.7710, -3.2516, -3.0018,
        openings=[
            {"id": "o_f1_stairwell_w_win", "kind": "window", "a": 0.5729, "b": 1.6694, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=1,
    ))

    # 15. West Garden Patio Columns (Comp 23 & Comp 24)
    walls.append(poly_wall("f1_col_patio_nw", "column", rect_poly(-7.7516, -6.7296, -7.5018, -6.2300), floor=1))
    walls.append(poly_wall("f1_col_patio_mid", "column", rect_poly(-7.7516, -2.4793, -7.5018, -1.9798), floor=1))

    return walls


# =============================================================================
# FLOOR 2 WALLS (15 CAD 1.76w components + 3 Glass Railings + Roof Parapets)
# =============================================================================
def build_floor2_walls():
    walls = []

    # 1. Floor 2 North Exterior Wall (Comp 9 balcony pier + Comp 12, 14, 7, 13, 8)
    walls.append(h_wall("f2_w_balcony_nw_pier", "exterior", -3.2558, -2.8028, -5.7771, -5.5273, floor=2))
    walls.append(h_wall(
        "f2_w_north_main", "exterior", -2.1551, 7.8948, -5.7771, -5.5273,
        openings=[
            {"id": "o_f2_office_n_win", "kind": "window", "a": -0.7539, "b": 0.0462, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
            {"id": "o_f2_bath_n_win", "kind": "high_window", "a": 2.0443, "b": 2.6455, "sillHeight": 1.50, "height": 0.80, "swing": "none"},
            {"id": "o_f2_clinic_wc_n_win", "kind": "high_window", "a": 3.1450, "b": 3.7461, "sillHeight": 1.50, "height": 0.80, "swing": "none"},
            {"id": "o_f2_clinic_n_win", "kind": "window", "a": 6.6968, "b": 7.4969, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
        ],
        floor=2,
    ))

    # 2. Floor 2 Office West Wall facing West Room Balcony (Comp 12, Comp 11, Comp 10)
    walls.append(v_wall(
        "f2_w_office_west", "exterior", -5.5273, -2.3777, -2.1551, -1.8546,
        openings=[
            {"id": "o_f2_balcony_door", "kind": "sliding_door", "a": -5.4299, "b": -4.5282, "sillHeight": 0.0, "height": 2.35, "swing": "sliding"},
            {"id": "o_f2_office_w_win", "kind": "window", "a": -3.6308, "b": -2.7291, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
        ],
        floor=2,
    ))
    walls.append(h_wall("f2_w_balcony_south", "exterior", -3.2558, -2.1551, -2.6275, -2.3777, floor=2))

    # 3. Floor 2 Stairwell Enclosure (Comp 10, Comp 0, Comp 1, Comp 2)
    walls.append(v_wall(
        "f2_w_stairwell_west", "exterior", -2.3777, 2.0207, -3.2558, -3.0060,
        openings=[
            {"id": "o_f2_stairwell_w_win", "kind": "window", "a": 0.5729, "b": 1.6736, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=2,
    ))
    walls.append(h_wall(
        "f2_w_stairwell_south", "exterior", -3.0060, -0.1528, 1.7710, 2.0207,
        openings=[
            {"id": "o_f2_stairwell_s_win", "kind": "window", "a": -2.9044, "b": -0.5041, "sillHeight": 0.55, "height": 1.90, "swing": "none"},
        ],
        floor=2,
    ))
    walls.append(v_wall(
        "f2_w_stairwell_east", "exterior", -1.3786, 1.7710, -0.4025, -0.1528,
        openings=[
            {"id": "o_f2_stairwell_e_win", "kind": "window", "a": -1.0273, "b": 0.0734, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
        floor=2,
    ))

    # 4. Floor 2 Hallway South Wall & Clinic West Exterior Wall (Comp 2 + Comp 3)
    #    Directly south of the +3.50 landing / step 20 sits the upper-porch exit door ("אופציה ליציאה למרפסת גג")
    walls.append(h_wall(
        "f2_w_hallway_south", "exterior", -0.1528, 4.1949, -1.3786, -1.1289,
        openings=[
            {"id": "o_f2_roof_terrace_door", "kind": "sliding_door", "a": -0.0554, "b": 1.1469, "sillHeight": 0.0, "height": 2.35, "swing": "sliding"},
        ],
        floor=2,
    ))
    walls.append(v_wall("f2_w_clinic_west_ext", "exterior", -2.4793, -1.3786, 3.9451, 4.1949, floor=2))

    # 5. Floor 2 Clinic South Wall & East Wall (Comp 3, Comp 4, Comp 5, Comp 6, Comp 8)
    walls.append(h_wall(
        "f2_w_clinic_south", "exterior", 4.1949, 7.8948, -2.4793, -2.2295,
        openings=[
            {"id": "o_f2_clinic_s_win_w", "kind": "window", "a": 4.3938, "b": 5.1939, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
            {"id": "o_f2_clinic_entry_door", "kind": "entrance_door", "a": 5.4945, "b": 6.3962, "sillHeight": 0.0, "height": 2.25, "swing": "left_in"},
            {"id": "o_f2_clinic_s_win_e", "kind": "window", "a": 6.6968, "b": 7.4969, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
        ],
        floor=2,
    ))
    walls.append(v_wall(
        "f2_w_clinic_east", "exterior", -5.5273, -2.4793, 7.6450, 7.8948,
        openings=[
            {"id": "o_f2_clinic_e_win", "kind": "window", "a": -3.4276, "b": -2.6275, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
        ],
        floor=2,
    ))

    # 6. Floor 2 Interior Partitions (Comp 14, Comp 7, Comp 13, Comp 3 north)
    walls.append(v_wall("f2_w_office_bath_div", "interior", -5.5273, -2.3777, 1.2442, 1.3458, floor=2))
    walls.append(h_wall(
        "f2_w_bath_south", "interior", 1.3458, 2.8444, -2.4793, -2.3777,
        openings=[
            {"id": "o_f2_bath_door", "kind": "door", "a": 1.9470, "b": 2.7471, "sillHeight": 0.0, "height": 2.15, "swing": "left_in"},
        ],
        floor=2,
    ))
    walls.append(v_wall("f2_w_bath_wc_div", "interior", -5.5273, -2.3777, 2.8444, 2.9460, floor=2))
    walls.append(h_wall(
        "f2_w_clinic_wc_south", "interior", 2.9460, 3.9451, -3.6773, -3.5800,
        openings=[
            {"id": "o_f2_clinic_wc_door", "kind": "door", "a": 3.0476, "b": 3.8477, "sillHeight": 0.0, "height": 2.15, "swing": "right_in"},
        ],
        floor=2,
    ))
    walls.append(v_wall("f2_w_clinic_wc_east", "interior", -5.5273, -3.5800, 3.9451, 4.0467, floor=2))
    walls.append(h_wall(
        "f2_w_clinic_hall_door_wall", "interior", 2.9460, 3.9451, -2.4793, -2.3777,
        openings=[
            {"id": "o_f2_clinic_int_door", "kind": "door", "a": 3.0476, "b": 3.8477, "sillHeight": 0.0, "height": 2.15, "swing": "right_in"},
        ],
        floor=2,
    ))

    # 7. Floor 2 Glass & Dark-Metal Architectural Railings (height = 1.05m)
    walls.append(h_wall("f2_rail_stairwell", "railing", -1.8546, -0.3260, -2.4793, -2.3777, floor=2, baseY=F2_ELEV, height=1.05))
    walls.append(v_wall("f2_rail_west_balcony", "railing", -5.5273, -2.6275, -3.2558, -3.1540, floor=2, baseY=F2_ELEV, height=1.05))
    walls.append(h_wall("f2_rail_clinic_landing", "railing", 4.1949, 6.7940, -1.2300, -1.1289, floor=2, baseY=F2_ELEV, height=1.05))

    # 8. Floor 2 Roof Parapets (height = 0.85m / 0.95m around roof terrace, patio void & inaccessible roofs)
    # North inaccessible roof parapet (גג ללא גישה)
    walls.append(h_wall("f2_para_north", "parapet", -3.2558, 7.8948, -6.7296, -6.5310, floor=2, baseY=F2_ELEV, height=0.80))
    walls.append(v_wall("f2_para_north_w", "parapet", -6.5310, -5.7771, -3.2558, -3.0530, floor=2, baseY=F2_ELEV, height=0.80))
    walls.append(v_wall("f2_para_north_e", "parapet", -6.5310, -5.7771, 7.6960, 7.8948, floor=2, baseY=F2_ELEV, height=0.80))

    # East inaccessible roof parapet (over Master Suite; shares west parapet f2_para_patio_e cleanly!)
    walls.append(h_wall("f2_para_east_roof_n", "parapet", 6.7940, 8.8940, -1.3280, -1.1289, floor=2, baseY=F2_ELEV, height=0.80))
    walls.append(v_wall("f2_para_east_roof_e", "parapet", -1.1289, 1.3730, 8.6440, 8.8940, floor=2, baseY=F2_ELEV, height=0.80))
    walls.append(h_wall("f2_para_east_roof_s", "parapet", 4.9950, 8.6440, 1.1233, 1.3730, floor=2, baseY=F2_ELEV, height=0.80))

    # Central Open-to-Sky Patio Void parapet curb (-0.05 פטיו: void [1.744..4.745, -0.028..2.973])
    walls.append(h_wall("f2_para_patio_n", "parapet", 1.4940, 4.9950, -0.2780, -0.0280, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(v_wall("f2_para_patio_w", "parapet", -0.0280, 3.2230, 1.4940, 1.7440, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(v_wall("f2_para_patio_e", "parapet", -0.0280, 2.9730, 4.7450, 4.9950, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(h_wall("f2_para_patio_s", "parapet", 1.7440, 5.0966, 2.9730, 3.2230, floor=2, baseY=F2_ELEV, height=0.95))

    # South Roof Terrace perimeter parapet (אופציה למרפסת גג over Living/Dining/Kitchen)
    walls.append(h_wall("f2_para_terrace_nw", "parapet", -8.9031, -3.2558, 1.7710, 2.0207, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(v_wall("f2_para_terrace_w", "parapet", 2.0207, 7.1727, -8.9031, -8.6533, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(h_wall("f2_para_terrace_s", "parapet", -8.6533, 5.0966, 6.9229, 7.1727, floor=2, baseY=F2_ELEV, height=0.95))
    walls.append(v_wall("f2_para_terrace_e", "parapet", 3.2230, 6.9229, 4.8468, 5.0966, floor=2, baseY=F2_ELEV, height=0.95))

    return walls


# =============================================================================
# STAIRS (BOTH 20-step staircases climbing 0.00m -> 3.50m at 0.175m/riser!)
# =============================================================================
def build_stairs():
    riser = round(F2_ELEV / 20.0, 4)  # 0.175 m exact!

    # 1. Interior 20-Step Staircase (steps 1-12 North, 13 Landing, 14-20 East up to +3.50m)
    int_z = [2.122, 1.843, 1.559, 1.280, 1.000, 0.721, 0.442, 0.162, -0.117, -0.401, -0.680, -0.960, -1.239]
    int_x = [-2.003, -1.723, -1.444, -1.165, -0.885, -0.606, -0.326, -0.046]

    int_steps = []
    for i in range(12):
        idx = i + 1
        elev = round(idx * riser, 4)
        int_steps.append({
            "index": idx,
            "polygon": rect_poly(-3.0018, int_z[i + 1], -2.0030, int_z[i]),
            "elevation": elev,
            "riserHeight": riser,
        })
    # Step 13: Corner Landing
    elev13 = round(13 * riser, 4)
    int_steps.append({
        "index": 13,
        "polygon": rect_poly(-3.0018, -2.1279, -2.0030, -1.2390),
        "elevation": elev13,
        "riserHeight": riser,
    })
    # Steps 14..20: Upper run going East (cantilevered above headroom)
    for j in range(7):
        idx = 14 + j
        elev = round(idx * riser, 4)
        int_steps.append({
            "index": idx,
            "polygon": rect_poly(int_x[j], -2.1279, int_x[j + 1], -1.2390),
            "elevation": elev,
            "baseY": round(max(0.0, elev - 0.18), 4),
            "riserHeight": riser,
            "aboveCutPlane": True,
        })

    # 2. Exterior East 20-Step Staircase (steps 1-16 South, 17 SE Landing, 18-20 West onto Clinic Landing)
    ext_z = [
        -6.730, -6.450, -6.171, -5.887, -5.608, -5.328, -5.049, -4.769, -4.490,
        -4.211, -3.927, -3.648, -3.368, -3.089, -2.809, -2.530, -2.247
    ]
    ext_x_turn = [7.895, 7.615, 7.336, 7.056]
    ext_steps = []
    for i in range(16):
        idx = i + 1
        elev = round(idx * riser, 4)
        st = {
            "index": idx,
            "polygon": rect_poly(7.8990, ext_z[i], 8.7965, ext_z[i + 1]),
            "elevation": elev,
            "riserHeight": riser,
        }
        if idx >= 12:
            st["baseY"] = round(max(0.0, elev - 0.18), 4)
            st["aboveCutPlane"] = True
        ext_steps.append(st)
    # Step 17: SE Corner Landing
    elev17 = round(17 * riser, 4)
    ext_steps.append({
        "index": 17,
        "polygon": rect_poly(7.8950, -2.2470, 8.7965, -1.3280),
        "elevation": elev17,
        "baseY": round(elev17 - 0.18, 4),
        "riserHeight": riser,
        "aboveCutPlane": True,
    })
    # Steps 18..20: Turn West onto Floor 2 Clinic SE Landing
    for j in range(3):
        idx = 18 + j
        elev = round(idx * riser, 4)
        ext_steps.append({
            "index": idx,
            "polygon": rect_poly(ext_x_turn[j + 1], -2.2295, ext_x_turn[j], -1.3280),
            "elevation": elev,
            "baseY": round(elev - 0.18, 4),
            "riserHeight": riser,
            "aboveCutPlane": True,
        })

    return [
        {"id": "interior_stairs", "floor": 1, "label": "Interior Staircase (20 steps -> +3.50m)", "steps": int_steps},
        {"id": "exterior_stairs", "floor": 1, "label": "Exterior East Staircase (20 steps -> Clinic)", "steps": ext_steps},
    ]


# =============================================================================
# ROOMS (Floor 1 + Floor 2)
# =============================================================================
def build_rooms():
    spec = [
        # --- FLOOR 1 ---
        {
            "id": "f1_living_dining", "floor": 1, "name": "Living Room & Dining", "nameHe": "חלל ציבורי",
            "floorMaterial": "porcelain_tile",
            "polygon": [
                [-8.6533, 2.1223], [-3.0018, 2.1223], [-3.0018, 0.4713],
                [0.5965, 0.4713], [0.5965, 3.3204], [-0.1528, 3.3204],
                [-0.1528, 6.6732], [-3.0018, 6.6732], [-3.0018, 6.2202], [-8.6533, 6.2202],
            ],
            "center": [-5.0, 4.2],
        },
        {
            "id": "f1_kitchen", "floor": 1, "name": "Kitchen", "nameHe": "מטבח",
            "floorMaterial": "porcelain_tile",
            "polygon": rect_poly(-0.1528, 3.3204, 4.8468, 6.9229),
            "center": [2.35, 5.12],
        },
        {
            "id": "f1_hallway", "floor": 1, "name": "Hallway & Foyer", "nameHe": "מסדרון ומבואה",
            "floorMaterial": "porcelain_tile",
            "polygon": [
                [-2.0030, -2.1279], [-1.5540, -2.1279], [-1.5540, -2.8307],
                [4.8976, -2.8307], [4.8976, -1.8274], [4.7452, -1.8274],
                [4.7452, -0.8791], [1.5956, -0.8791], [1.5956, -1.3786],
                [-0.4025, -1.3786], [-0.4025, 0.4713], [-2.0030, 0.4713],
            ],
            "center": [2.2, -2.0],
        },
        {
            "id": "f1_mamad", "floor": 1, "name": "Mamad (Safe Room)", "nameHe": "ממ״ד",
            "floorMaterial": "wood",
            "polygon": [
                [-2.9552, -6.3782], [-0.1528, -6.3782], [-0.1528, -3.0296],
                [-1.7530, -3.0296], [-1.7530, -2.3311], [-2.9552, -2.3311],
            ],
            "center": [-1.55, -4.65],
        },
        {
            "id": "f1_bedroom_1", "floor": 1, "name": "Bedroom 1", "nameHe": "חדר 1",
            "floorMaterial": "wood",
            "polygon": rect_poly(0.0462, -6.4798, 3.2974, -2.9280),
            "center": [1.67, -4.70],
        },
        {
            "id": "f1_main_bath", "floor": 1, "name": "Main Bathroom & Laundry", "nameHe": "אמבטיה מרכזית",
            "floorMaterial": "bath_tile",
            "polygon": [
                [3.3948, -6.4798], [5.9475, -6.4798], [5.9475, -3.8805],
                [4.8976, -3.8805], [4.8976, -2.9280], [3.8985, -2.9280],
                [3.8985, -3.3810], [3.3948, -3.3810],
            ],
            "center": [4.55, -4.85],
        },
        {
            "id": "f1_master_bath", "floor": 1, "name": "Master Bathroom", "nameHe": "מקלחת הורים",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(6.0491, -6.4798, 7.6450, -3.3810),
            "center": [6.85, -4.93],
        },
        {
            "id": "f1_master_suite", "floor": 1, "name": "Master Bedroom", "nameHe": "הורים",
            "floorMaterial": "wood",
            "polygon": rect_poly(4.9950, -3.1778, 8.6483, 1.1233),
            "center": [6.82, -1.03],
        },
        {
            "id": "f1_guest_wc", "floor": 1, "name": "Guest WC", "nameHe": "שירותי אורחים",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(-0.3052, -1.2770, 1.4982, -0.1806),
            "center": [0.60, -0.73],
        },
        {
            "id": "f1_west_patio", "floor": 1, "name": "West Garden Patio", "nameHe": "מרפסת גן",
            "floorMaterial": "stone_patio",
            "polygon": rect_poly(-7.7516, -6.7296, -3.2516, 1.7710),
            "center": [-5.50, -2.50],
        },
        {
            "id": "f1_north_laundry_patio", "floor": 1, "name": "North Laundry Patio", "nameHe": "מרפסת כביסה",
            "floorMaterial": "stone_patio",
            "polygon": rect_poly(2.8440, -9.7310, 6.0450, -6.7296),
            "center": [4.44, -8.23],
        },
        {
            "id": "f1_entry_courtyard", "floor": 1, "name": "Central Entry Courtyard", "nameHe": "פטיו וכניסה",
            "floorMaterial": "stone_patio",
            "polygon": [
                [0.8463, 0.0692], [1.7480, 0.0692], [1.7480, -0.6293],
                [4.7452, -0.6293], [4.7452, 1.4704], [5.8000, 1.4704],
                [5.8000, 2.9732], [0.8463, 2.9732],
            ],
            "center": [3.10, 1.25],
        },

        # --- FLOOR 2 (+3.50m) ---
        {
            "id": "f2_office", "floor": 2, "elevation": F2_ELEV, "name": "Office / Bedroom 2", "nameHe": "משרד / חדר",
            "floorMaterial": "wood",
            "polygon": rect_poly(-1.8546, -5.5273, 1.2442, -2.4793),
            "center": [-0.30, -4.00],
        },
        {
            "id": "f2_bath", "floor": 2, "elevation": F2_ELEV, "name": "Floor 2 Bathroom", "nameHe": "רחצה קומה ב׳",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(1.3458, -5.5273, 2.8444, -2.4793),
            "center": [2.10, -4.00],
        },
        {
            "id": "f2_clinic_wc", "floor": 2, "elevation": F2_ELEV, "name": "Clinic WC", "nameHe": "שירותי קליניקה",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(2.9460, -5.5273, 3.9451, -3.6773),
            "center": [3.45, -4.60],
        },
        {
            "id": "f2_clinic", "floor": 2, "elevation": F2_ELEV, "name": "Clinic", "nameHe": "קליניקה",
            "floorMaterial": "wood",
            "polygon": rect_poly(4.0467, -5.5273, 7.6450, -2.4793),
            "center": [5.85, -4.00],
        },
        {
            "id": "f2_hallway", "floor": 2, "elevation": F2_ELEV, "name": "Floor 2 Landing", "nameHe": "מבואת קומה ב׳",
            "floorMaterial": "porcelain_tile",
            "polygon": [
                [-0.3260, -2.3777], [3.9451, -2.3777], [3.9451, -1.3786], [-0.3260, -1.3786],
            ],
            "center": [1.80, -1.88],
        },
        {
            "id": "f2_west_balcony", "floor": 2, "elevation": F2_ELEV, "name": "Office Balcony", "nameHe": "מרפסת חדר",
            "floorMaterial": "stone_patio",
            "polygon": rect_poly(-3.1540, -5.5273, -2.1551, -2.6275),
            "center": [-2.65, -4.08],
        },
        {
            "id": "f2_clinic_landing", "floor": 2, "elevation": F2_ELEV, "name": "Clinic Entrance Landing", "nameHe": "מרפסת כניסה לקליניקה",
            "floorMaterial": "stone_patio",
            "polygon": rect_poly(4.1949, -2.2295, 7.0560, -1.2300),
            "center": [5.60, -1.73],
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
        [-8.9031, 1.7710],
        [-3.2516, 1.7710],
        [-3.2516, -6.7296],
        [7.8990, -6.7296],
        [7.8990, -3.7789],
        [8.8981, -3.7789],
        [8.8981, 1.3730],
        [4.7452, 1.3730],
        [4.7452, -0.6293],
        [1.7480, -0.6293],
        [1.7480, 0.0692],
        [0.8463, 0.0692],
        [0.8463, 2.9732],
        [5.0966, 2.9732],
        [5.0966, 7.1727],
        [-0.4025, 7.1727],
        [-0.4025, 6.9229],
        [-3.0018, 6.9229],
        [-3.0018, 7.1727],
        [-3.2516, 7.1727],
        [-3.2516, 6.4700],
        [-8.6533, 6.4700],
        [-8.6533, 7.1727],
        [-8.9031, 7.1727],
    ]

    west_patio = rect_poly(-7.7516, -6.7296, -3.2516, 1.7710)
    north_laundry = rect_poly(2.8440, -9.7310, 6.0450, -6.7296)
    entry_courtyard = [
        [0.8463, 0.0692], [1.7480, 0.0692], [1.7480, -0.6293],
        [4.7452, -0.6293], [4.7452, 1.4704], [5.8000, 1.4704],
        [5.8000, 2.9732], [0.8463, 2.9732],
    ]

    # Floor 2 Structural Slabs (elevation = 3.50m, thickness = 0.38m -> underside 3.12m!)
    # 1) Enclosed Floor 2 Indoor Slab + Stairwell Perimeter (with REAL L-shaped stairwell void hole!)
    f2_indoor_outer = [
        [-2.1551, -5.7771],
        [7.8948, -5.7771],
        [7.8948, -2.2295],
        [4.1949, -2.2295],
        [4.1949, -1.1289],
        [-0.1528, -1.1289],
        [-0.1528, 2.0207],
        [-3.2558, 2.0207],
        [-3.2558, -2.6275],
        [-2.1551, -2.6275],
    ]
    stairwell_void_hole = [
        [-3.0060, -2.3777],
        [-0.3260, -2.3777],
        [-0.3260, -1.3786],
        [-0.4025, -1.3786],
        [-0.4025, 1.7710],
        [-3.0060, 1.7710],
    ]

    # 2) South Roof Terrace (אופציה למרפסת גג over Living/Dining/Kitchen + corridor around central patio void!)
    #    Cleanly wraps around the -0.05 פטיו void [1.744..4.745, -0.028..2.973]!
    f2_terrace_outer = [
        [-8.9031, 1.7710],
        [-3.2558, 1.7710],
        [-3.2558, 2.0207],
        [-0.1528, 2.0207],
        [-0.1528, -1.1289],
        [4.9950, -1.1289],
        [4.9950, 2.9732],
        [5.0966, 2.9732],
        [5.0966, 7.1727],
        [-8.9031, 7.1727],
    ]
    central_patio_void_hole = rect_poly(1.7440, -0.0280, 4.7450, 2.9730)

    # 3) West Room Balcony (מרפסת חדר)
    f2_west_balcony = rect_poly(-3.2558, -5.7771, -2.1551, -2.6275)

    # 4) Clinic SE Entrance Balcony Landing
    f2_clinic_landing = rect_poly(4.1949, -2.2295, 7.0560, -1.1289)

    # 5) North Inaccessible Roof (גג ללא גישה)
    f2_roof_north = rect_poly(-3.2558, -6.7296, 7.8948, -5.7771)

    # 6) East Inaccessible Roof (over Master Suite)
    f2_roof_east = rect_poly(4.9950, -1.3280, 8.8981, 1.3730)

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
            "id": "slab_f2_clinic_landing",
            "floor": 2,
            "kind": "balcony",
            "elevation": F2_ELEV,
            "thickness": 0.38,
            "polygon": f2_clinic_landing,
        },
        {
            "id": "slab_f2_roof_north",
            "floor": 2,
            "kind": "roof_inaccessible",
            "elevation": F2_ELEV,
            "thickness": 0.38,
            "polygon": f2_roof_north,
        },
        {
            "id": "slab_f2_roof_east",
            "floor": 2,
            "kind": "roof_inaccessible",
            "elevation": F2_ELEV,
            "thickness": 0.38,
            "polygon": f2_roof_east,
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

    return {
        "indoorPolygons": [indoor_f1],
        "patioPolygons": [west_patio, north_laundry, entry_courtyard],
        "upperSlabs": upper_slabs,
        "roofSlabs": roof_slabs,
    }


# =============================================================================
# PERGOLAS (West Garden Patio Pergola + North Laundry Pergola)
# =============================================================================
def build_pergolas():
    return [
        {
            "id": "pergola_west_garden",
            "label": "West Garden Pergola (מרפסת גן)",
            "floor": 1,
            "elevation": F1_CEIL,
            "beamHeight": 0.16,
            "polygon": rect_poly(-7.7516, -6.7296, -3.2516, 1.7710),
            "slatAxis": "x",
            "slatWidth": 0.055,
            "slatSpacing": 0.20,
        },
        {
            "id": "pergola_north_laundry",
            "label": "North Laundry Pergola (מרפסת כביסה מקורה בפרגולה)",
            "floor": 1,
            "elevation": F1_CEIL,
            "beamHeight": 0.16,
            "polygon": rect_poly(2.8440, -9.7310, 6.0450, -6.7296),
            "slatAxis": "z",
            "slatWidth": 0.055,
            "slatSpacing": 0.19,
        },
    ]


# =============================================================================
# FURNITURE (Floor 1 + Floor 2, exact CAD coordinates & orientations)
# =============================================================================
def build_furniture():
    return [
        # === FLOOR 1: LIVING ROOM ===
        {
            "id": "f1_furn_l_sofa", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "l_sofa",
            "center": [-6.547, 4.849], "width": 4.005, "depth": 2.506, "height": 0.84, "rotationDeg": 0,
            "polygon": [
                [-8.550, 3.596], [-7.652, 3.596], [-7.652, 5.196],
                [-4.545, 5.196], [-4.545, 6.102], [-8.550, 6.102],
            ],
            "colorHint": "warm_linen",
        },
        {
            "id": "f1_furn_coffee_table", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "coffee_table",
            "shape": "oval", "center": [-6.306, 4.324], "width": 1.76, "depth": 0.88, "height": 0.40, "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {
            "id": "f1_furn_armchair_n", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "armchair",
            "center": [-3.838, 3.756], "width": 0.72, "depth": 0.74, "height": 0.78, "rotationDeg": 73,
            "colorHint": "warm_taupe",
        },
        {
            "id": "f1_furn_armchair_s", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "armchair",
            "center": [-3.914, 4.806], "width": 0.72, "depth": 0.74, "height": 0.78, "rotationDeg": 125,
            "colorHint": "warm_taupe",
        },
        {
            "id": "f1_furn_tv_console", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "tv_console",
            "center": [-6.818, 2.34], "width": 1.72, "depth": 0.40, "height": 0.50, "rotationDeg": 0,
            "colorHint": "walnut",
        },

        # === FLOOR 1: DINING ===
        {
            "id": "f1_furn_dining_table", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "dining_table",
            "center": [-1.709, 5.221], "width": 1.00, "depth": 2.00, "height": 0.76, "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {"id": "f1_furn_chair_w1", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-2.35, 4.569], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 270, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_w2", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-2.35, 5.221], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 270, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_w3", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-2.35, 5.873], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 270, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_e1", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-1.07, 4.569], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_e2", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-1.07, 5.221], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f1_furn_chair_e3", "floor": 1, "baseY": 0.0, "room": "f1_living_dining", "kind": "chair", "center": [-1.07, 5.873], "width": 0.44, "depth": 0.44, "height": 0.84, "rotationDeg": 90, "colorHint": "warm_oak"},

        # === FLOOR 1: KITCHEN (L-counter, cooktop, sink, fridge, 250x60 island + 2 stools) ===
        {
            "id": "f1_furn_kitchen_l_counter", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "kitchen_counter",
            "center": [2.347, 5.722], "width": 5.00, "depth": 2.40, "height": 0.90, "rotationDeg": 0,
            "polygon": [
                [-0.1528, 6.2710], [4.1949, 6.2710], [4.1949, 4.5226],
                [4.8468, 4.5226], [4.8468, 6.9229], [-0.1528, 6.9229],
            ],
            "colorHint": "matte_cream_stone",
        },
        {"id": "f1_furn_cooktop", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "cooktop", "center": [0.870, 6.576], "width": 0.70, "depth": 0.50, "height": 0.02, "elevation": 0.905, "rotationDeg": 0, "colorHint": "black_glass"},
        {"id": "f1_furn_sink", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "sink", "center": [3.158, 6.586], "width": 0.60, "depth": 0.52, "height": 0.28, "elevation": 0.905, "rotationDeg": 180, "colorHint": "stainless"},
        {"id": "f1_furn_fridge", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "fridge", "center": [4.365, 3.852], "width": 0.90, "depth": 0.78, "height": 2.05, "rotationDeg": 90, "colorHint": "brushed_stainless"},
        {"id": "f1_furn_island", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "kitchen_island", "center": [1.545, 4.872], "width": 2.498, "depth": 0.597, "height": 0.90, "rotationDeg": 0, "colorHint": "warm_oak_stone"},
        {"id": "f1_furn_stool_n", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "bar_stool", "center": [0.665, 4.38], "width": 0.42, "depth": 0.42, "height": 0.66, "rotationDeg": 0, "colorHint": "warm_oak"},
        {"id": "f1_furn_stool_s", "floor": 1, "baseY": 0.0, "room": "f1_kitchen", "kind": "bar_stool", "center": [0.665, 5.36], "width": 0.42, "depth": 0.42, "height": 0.66, "rotationDeg": 180, "colorHint": "warm_oak"},

        # === FLOOR 1: MAMAD NW ===
        {"id": "f1_furn_mamad_bed", "floor": 1, "baseY": 0.0, "room": "f1_mamad", "kind": "single_bed", "center": [-1.979, -5.779], "width": 1.20, "depth": 1.96, "height": 1.00, "rotationDeg": 270, "colorHint": "warm_linen"},
        {"id": "f1_furn_mamad_wardrobe", "floor": 1, "baseY": 0.0, "room": "f1_mamad", "kind": "wardrobe", "center": [-2.344, -2.655], "width": 1.22, "depth": 0.64, "height": 2.45, "rotationDeg": 180, "colorHint": "matte_cream"},

        # === FLOOR 1: BEDROOM 1 (North-Center) ===
        {"id": "f1_furn_bed1_wardrobe", "floor": 1, "baseY": 0.0, "room": "f1_bedroom_1", "kind": "wardrobe", "center": [0.372, -5.779], "width": 1.40, "depth": 0.65, "height": 2.45, "rotationDeg": 270, "colorHint": "matte_cream"},
        {"id": "f1_furn_bed1_bed_n", "floor": 1, "baseY": 0.0, "room": "f1_bedroom_1", "kind": "single_bed", "center": [2.847, -5.478], "width": 0.90, "depth": 2.00, "height": 0.98, "rotationDeg": 0, "colorHint": "warm_linen"},
        {"id": "f1_furn_bed1_bed_s", "floor": 1, "baseY": 0.0, "room": "f1_bedroom_1", "kind": "single_bed", "center": [2.296, -3.379], "width": 0.90, "depth": 2.00, "height": 0.98, "rotationDeg": 90, "colorHint": "warm_linen"},

        # === FLOOR 1: MAIN BATH & LAUNDRY ===
        {"id": "f1_furn_main_bath_tub", "floor": 1, "baseY": 0.0, "room": "f1_main_bath", "kind": "shower", "center": [4.146, -6.029], "width": 1.50, "depth": 0.90, "height": 2.05, "rotationDeg": 0, "colorHint": "glass_stone"},
        {"id": "f1_furn_main_bath_vanity", "floor": 1, "baseY": 0.0, "room": "f1_main_bath", "kind": "vanity", "center": [3.650, -4.850], "width": 1.20, "depth": 0.50, "height": 0.85, "rotationDeg": 270, "colorHint": "warm_oak_ceramic"},
        {"id": "f1_furn_main_bath_toilet", "floor": 1, "baseY": 0.0, "room": "f1_main_bath", "kind": "toilet", "center": [3.730, -3.760], "width": 0.40, "depth": 0.66, "height": 0.80, "rotationDeg": 270, "colorHint": "ceramic"},
        {"id": "f1_furn_main_bath_washer", "floor": 1, "baseY": 0.0, "room": "f1_main_bath", "kind": "washer_dryer", "center": [5.626, -4.278], "width": 0.60, "depth": 0.60, "height": 0.85, "rotationDeg": 90, "colorHint": "white_appliance"},

        # === FLOOR 1: MASTER BATH (NE) ===
        {"id": "f1_furn_master_bath_shower", "floor": 1, "baseY": 0.0, "room": "f1_master_bath", "kind": "shower", "center": [7.046, -5.980], "width": 1.20, "depth": 1.00, "height": 2.05, "rotationDeg": 0, "colorHint": "glass_stone"},
        {"id": "f1_furn_master_bath_vanity", "floor": 1, "baseY": 0.0, "room": "f1_master_bath", "kind": "vanity", "center": [7.380, -4.780], "width": 1.15, "depth": 0.50, "height": 0.85, "rotationDeg": 90, "colorHint": "warm_oak_ceramic"},
        {"id": "f1_furn_master_bath_toilet", "floor": 1, "baseY": 0.0, "room": "f1_master_bath", "kind": "toilet", "center": [7.313, -3.750], "width": 0.40, "depth": 0.66, "height": 0.80, "rotationDeg": 90, "colorHint": "ceramic"},

        # === FLOOR 1: MASTER BEDROOM (East, 21.5 sqm) ===
        {"id": "f1_furn_master_bed", "floor": 1, "baseY": 0.0, "room": "f1_master_suite", "kind": "double_bed", "center": [7.673, -1.379], "width": 1.80, "depth": 1.96, "height": 1.10, "rotationDeg": 90, "colorHint": "warm_linen"},
        {"id": "f1_furn_master_ns_n", "floor": 1, "baseY": 0.0, "room": "f1_master_suite", "kind": "nightstand", "center": [8.473, -2.742], "width": 0.66, "depth": 0.30, "height": 0.50, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f1_furn_master_ns_s", "floor": 1, "baseY": 0.0, "room": "f1_master_suite", "kind": "nightstand", "center": [8.473, -0.007], "width": 0.66, "depth": 0.30, "height": 0.50, "rotationDeg": 90, "colorHint": "warm_oak"},
        {"id": "f1_furn_master_wardrobe", "floor": 1, "baseY": 0.0, "room": "f1_master_suite", "kind": "wardrobe", "center": [6.822, 0.797], "width": 3.65, "depth": 0.65, "height": 2.45, "rotationDeg": 180, "colorHint": "matte_cream"},

        # === FLOOR 1: GUEST WC & HALLWAY BENCHES ===
        {"id": "f1_furn_guest_wc_toilet", "floor": 1, "baseY": 0.0, "room": "f1_guest_wc", "kind": "toilet", "center": [1.164, -0.729], "width": 0.38, "depth": 0.66, "height": 0.80, "rotationDeg": 90, "colorHint": "ceramic"},
        {"id": "f1_furn_guest_wc_vanity", "floor": 1, "baseY": 0.0, "room": "f1_guest_wc", "kind": "vanity", "center": [0.696, -1.120], "width": 0.44, "depth": 0.30, "height": 0.85, "rotationDeg": 0, "colorHint": "warm_oak_ceramic"},
        {"id": "f1_furn_hallway_bench_in", "floor": 1, "baseY": 0.0, "room": "f1_hallway", "kind": "desk", "center": [3.070, -1.130], "width": 2.90, "depth": 0.50, "height": 0.48, "rotationDeg": 180, "colorHint": "warm_oak"},

        # === FLOOR 2 (+3.50m): OFFICE / ROOM (9.4 sqm) ===
        {"id": "f2_furn_office_desk", "floor": 2, "baseY": F2_ELEV, "room": "f2_office", "kind": "desk", "center": [-1.580, -3.578], "width": 1.55, "depth": 0.55, "height": 0.75, "rotationDeg": 270, "colorHint": "warm_oak"},
        {"id": "f2_furn_office_chair", "floor": 2, "baseY": F2_ELEV, "room": "f2_office", "kind": "chair", "center": [-1.050, -3.630], "width": 0.48, "depth": 0.48, "height": 0.88, "rotationDeg": 90, "colorHint": "warm_taupe"},
        {"id": "f2_furn_office_wardrobe", "floor": 2, "baseY": F2_ELEV, "room": "f2_office", "kind": "wardrobe", "center": [0.946, -4.903], "width": 1.25, "depth": 0.60, "height": 2.40, "rotationDeg": 90, "colorHint": "matte_cream"},

        # === FLOOR 2 (+3.50m): FLOOR 2 BATHROOM ===
        {"id": "f2_furn_bath_shower", "floor": 2, "baseY": F2_ELEV, "room": "f2_bath", "kind": "shower", "center": [2.095, -4.980], "width": 1.48, "depth": 1.05, "height": 2.05, "rotationDeg": 0, "colorHint": "glass_stone"},
        {"id": "f2_furn_bath_vanity", "floor": 2, "baseY": F2_ELEV, "room": "f2_bath", "kind": "vanity", "center": [1.596, -3.078], "width": 1.20, "depth": 0.50, "height": 0.85, "rotationDeg": 270, "colorHint": "warm_oak_ceramic"},

        # === FLOOR 2 (+3.50m): CLINIC WC ===
        {"id": "f2_furn_clinic_wc_toilet", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic_wc", "kind": "toilet", "center": [3.446, -5.195], "width": 0.38, "depth": 0.66, "height": 0.80, "rotationDeg": 0, "colorHint": "ceramic"},
        {"id": "f2_furn_clinic_wc_vanity", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic_wc", "kind": "vanity", "center": [3.770, -4.400], "width": 0.42, "depth": 0.30, "height": 0.85, "rotationDeg": 90, "colorHint": "warm_oak_ceramic"},

        # === FLOOR 2 (+3.50m): CLINIC (14.3 sqm) ===
        {"id": "f2_furn_clinic_sofa", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "l_sofa", "center": [4.470, -4.375], "width": 1.56, "depth": 0.72, "height": 0.82, "rotationDeg": 270, "colorHint": "warm_linen"},
        {"id": "f2_furn_clinic_coffee_table", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "coffee_table", "shape": "oval", "center": [5.270, -4.397], "width": 0.58, "depth": 0.88, "height": 0.42, "rotationDeg": 0, "colorHint": "warm_oak"},
        {"id": "f2_furn_clinic_armchair_n", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "armchair", "center": [6.990, -4.825], "width": 0.74, "depth": 0.72, "height": 0.82, "rotationDeg": 0, "colorHint": "warm_taupe"},
        {"id": "f2_furn_clinic_armchair_s", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "armchair", "center": [6.990, -3.120], "width": 0.74, "depth": 0.72, "height": 0.82, "rotationDeg": 180, "colorHint": "warm_taupe"},
        {"id": "f2_furn_clinic_side_table", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "coffee_table", "shape": "oval", "center": [7.006, -3.944], "width": 0.50, "depth": 0.50, "height": 0.52, "rotationDeg": 0, "colorHint": "warm_oak"},
        {"id": "f2_furn_clinic_storage", "floor": 2, "baseY": F2_ELEV, "room": "f2_clinic", "kind": "wardrobe", "center": [5.698, -5.379], "width": 1.73, "depth": 0.30, "height": 2.20, "rotationDeg": 0, "colorHint": "matte_cream"},
    ]


def build_camera_presets():
    return [
        {"id": "overview", "name": "Exterior Overview", "pos": [-15.5, 13.5, 15.5], "target": [0.0, 2.2, -1.0]},
        {"id": "bev", "name": "Top-Down BEV", "pos": [4.0, 32.0, 0.01], "target": [4.0, 0.0, 0.0]},
        {"id": "living", "name": "F1 Living & Dining", "pos": [-7.4, 1.65, 5.2], "target": [-1.5, 1.35, 3.8]},
        {"id": "kitchen", "name": "F1 Kitchen", "pos": [-1.6, 1.65, 4.6], "target": [3.5, 1.30, 5.1]},
        {"id": "master", "name": "F1 Master Suite", "pos": [5.4, 1.65, 0.5], "target": [7.6, 1.35, -1.6]},
        {"id": "patio", "name": "F1 West Garden Pergola", "pos": [-6.6, 1.85, -5.6], "target": [-3.0, 1.80, 0.5]},
        {"id": "f2_overview", "name": "F2 Second Floor Overview", "pos": [-9.5, 11.5, 6.5], "target": [2.0, 4.4, -3.2]},
        {"id": "f2_clinic", "name": "F2 Clinic", "pos": [4.5, 5.15, -2.9], "target": [6.9, 4.85, -4.4]},
        {"id": "f2_office", "name": "F2 Office & Balcony", "pos": [0.8, 5.15, -3.0], "target": [-2.0, 4.85, -4.4]},
        {"id": "f2_terrace", "name": "F2 Roof Terrace", "pos": [-6.5, 5.30, 5.6], "target": [1.5, 4.80, -2.5]},
    ]


# =============================================================================
# AUTOMATED DUAL-FLOOR CAD VECTOR SELF-CHECK
# =============================================================================
def mat_mul(m1, m2):
    a1, b1, c1, d1, e1, f1 = m1
    a2, b2, c2, d2, e2, f2 = m2
    return (
        a1 * a2 + c1 * b2, b1 * a2 + d1 * b2,
        a1 * c2 + c1 * d2, b1 * c2 + d1 * d2,
        a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1,
    )


def mat_pt(m, x, y):
    a, b, c, d, e, f = m
    return (a * x + c * y + e, b * x + d * y + f)


def extract_cad_wall_polygons(pdf_path, stream_objs, origin):
    ox, oy = origin
    data = open(pdf_path, "rb").read()
    full_raw = []
    for num in stream_objs:
        m = re.search(rf"\b{num} 0 obj\b.*?stream\r?\n(.*?)\r?\nendstream".encode(), data, re.S)
        if m:
            full_raw.append(zlib.decompress(m.group(1)).decode("latin1"))
    raw = "\n".join(full_raw)
    ctm = (1, 0, 0, 1, 0, 0)
    stack = []
    sc = "0 0 0"
    lw = 1.0
    cur_path, cur_sub, segs = [], [], []

    def to_m(x, y):
        px, py = mat_pt(ctm, x, y)
        return ((px - ox) * M_PER_PT, ((PAGE_H_A4 - py) - oy) * M_PER_PT)

    for line in raw.splitlines():
        s = line.strip()
        if not s or s.startswith("%"):
            continue
        toks = s.split()
        op = toks[-1]
        if op == "q":
            stack.append((ctm, sc, lw))
        elif op == "Q":
            if stack:
                ctm, sc, lw = stack.pop()
        elif op == "cm" and len(toks) >= 7:
            ctm = mat_mul(ctm, tuple(float(t) for t in toks[-7:-1]))
        elif op == "RG":
            sc = " ".join(f"{float(t):.2f}" for t in toks[:-1])
        elif op == "w":
            lw = round(float(toks[0]), 3)
        elif op == "m" and len(toks) >= 3:
            if cur_sub:
                cur_path.append(cur_sub)
            cur_sub = [to_m(float(toks[0]), float(toks[1]))]
        elif op == "l" and len(toks) >= 3:
            cur_sub.append(to_m(float(toks[0]), float(toks[1])))
        elif op == "re" and len(toks) >= 5:
            x, y, w, h = map(float, toks[:4])
            if cur_sub:
                cur_path.append(cur_sub)
                cur_sub = []
            cur_path.append([to_m(x, y), to_m(x + w, y), to_m(x + w, y + h), to_m(x, y + h), to_m(x, y)])
        elif op == "h":
            if cur_sub:
                cur_sub.append(cur_sub[0])
        elif op in ("S", "s"):
            if cur_sub:
                cur_path.append(cur_sub)
            if sc == "0.00 0.00 0.00" and abs(lw - 1.76) < 0.05:
                for p in cur_path:
                    xs = [q[0] for q in p]
                    zs = [q[1] for q in p]
                    if min(xs) > -9.5 and max(xs) < 9.5 and min(zs) > -7.2 and max(zs) < 7.6:
                        for a, b in zip(p, p[1:]):
                            if math.hypot(a[0] - b[0], a[1] - b[1]) > 0.003:
                                segs.append((a, b))
            cur_path, cur_sub = [], []
        elif op in ("f", "f*", "F", "n"):
            cur_path, cur_sub = [], []

    verts = []
    def get_vid(pt):
        for i, v in enumerate(verts):
            if math.hypot(v[0] - pt[0], v[1] - pt[1]) < 0.012:
                return i
        verts.append(pt)
        return len(verts) - 1

    for a, b in segs:
        get_vid(a)
        get_vid(b)

    split_segs = []
    for a, b in segs:
        ax, az = a
        bx, bz = b
        dx, dz = bx - ax, bz - az
        l2 = dx * dx + dz * dz
        hits = []
        for vid, (vx, vz) in enumerate(verts):
            t = ((vx - ax) * dx + (vz - az) * dz) / l2
            if 0.005 < t < 0.995:
                if math.hypot(vx - (ax + t * dx), vz - (az + t * dz)) < 0.012:
                    hits.append((t, verts[vid]))
        hits.sort()
        pts = [a] + [h[1] for h in hits] + [b]
        for p0, p1 in zip(pts, pts[1:]):
            split_segs.append((p0, p1))

    adj = defaultdict(set)
    for a, b in split_segs:
        u, v = get_vid(a), get_vid(b)
        if u != v:
            adj[u].add(v)
            adj[v].add(u)

    # Prune any internal degree-1 divider stubs
    changed = True
    while changed:
        changed = False
        for v in list(adj.keys()):
            if len(adj[v]) == 1:
                nb = next(iter(adj[v]))
                adj[nb].discard(v)
                del adj[v]
                changed = True

    # Trace outer closed loops (for pure deg-2 components, trace loop; for deg-3, take bbox union via face walk)
    seen = set()
    polys = []
    for v in adj:
        if v in seen:
            continue
        # Connected component
        st = [v]
        comp = []
        seen.add(v)
        while st:
            cur = st.pop()
            comp.append(cur)
            for nb in adj[cur]:
                if nb not in seen:
                    seen.add(nb)
                    st.append(nb)
        if all(len(adj[u]) == 2 for u in comp):
            order = [comp[0]]
            prev, cur = None, comp[0]
            while True:
                nxt = [n for n in adj[cur] if n != prev][0]
                if nxt == comp[0]:
                    break
                order.append(nxt)
                prev, cur = cur, nxt
            polys.append([verts[u] for u in order])
        else:
            # Handle Comp 19 (T-junction in F1 Master Entry): trace outer boundary by right-most turn walk
            start = min(comp, key=lambda u: (verts[u][0], verts[u][1]))
            cur = start
            prev_ang = math.pi  # coming from -X
            order = [cur]
            for _ in range(len(comp) * 3):
                best = None
                best_turn = 1e9
                for nb in adj[cur]:
                    ang = math.atan2(verts[nb][1] - verts[cur][1], verts[nb][0] - verts[cur][0])
                    turn = (ang - prev_ang + math.pi) % (2 * math.pi)
                    if turn < 1e-4:
                        turn = 2 * math.pi
                    if turn < best_turn:
                        best_turn = turn
                        best = (nb, ang)
                nxt, ang = best
                if nxt == start:
                    break
                order.append(nxt)
                prev_ang = ang
                cur = nxt
            polys.append([verts[u] for u in order])
    return polys


def wall_to_pier_rects(wall):
    if "polygon" in wall:
        xs = [p[0] for p in wall["polygon"]]
        zs = [p[1] for p in wall["polygon"]]
        return [(min(xs), min(zs), max(xs), max(zs))]
    x1, z1 = wall["start"]
    x2, z2 = wall["end"]
    t = wall["thickness"]
    dx, dz = x2 - x1, z2 - z1
    L = math.hypot(dx, dz)
    ux, uz = dx / L, dz / L
    ops = sorted(wall.get("openings", []), key=lambda o: o["offsetAlongWall"])
    intervals = []
    cur = 0.0
    for op in ops:
        s = max(cur, op["offsetAlongWall"])
        e = min(L, s + op["width"])
        if s - cur > 0.003:
            intervals.append((cur, s))
        cur = e
    if L - cur > 0.003:
        intervals.append((cur, L))
    rects = []
    for s, e in intervals:
        if abs(dz) < 1e-6:
            xa, xb = x1 + ux * s, x1 + ux * e
            rects.append((min(xa, xb), z1 - t * 0.5, max(xa, xb), z1 + t * 0.5))
        else:
            za, zb = z1 + uz * s, z1 + uz * e
            rects.append((x1 - t * 0.5, min(za, zb), x1 + t * 0.5, max(za, zb)))
    return rects


def point_in_poly(x, z, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, zi = poly[i]
        xj, zj = poly[j]
        if ((zi > z) != (zj > z)) and (x < (xj - xi) * (z - zi) / (zj - zi) + xi):
            inside = not inside
        j = i
    return inside


def run_floor_check(label, walls, pdf_path, stream_objs, origin):
    cad_polys = extract_cad_wall_polygons(pdf_path, stream_objs, origin)
    # Exclude low railings & parapets from structural 1.76w wall IoU check
    struct_walls = [w for w in walls if w["type"] not in ("railing", "parapet")]
    pier_rects = [(w["id"], r) for w in struct_walls for r in wall_to_pier_rects(w)]

    overlaps = []
    for i in range(len(pier_rects)):
        id1, (ax0, az0, ax1, az1) = pier_rects[i]
        for j in range(i + 1, len(pier_rects)):
            id2, (bx0, bz0, bx1, bz1) = pier_rects[j]
            ox = min(ax1, bx1) - max(ax0, bx0)
            oz = min(az1, bz1) - max(az0, bz0)
            if ox > 0.005 and oz > 0.005:
                overlaps.append((id1, id2, round(ox, 4), round(oz, 4)))

    step = 0.02
    xs = [-9.2 + i * step for i in range(int(18.6 / step))]
    zs = [-7.0 + j * step for j in range(int(14.5 / step))]
    cad_bboxes = [
        (min(p[0] for p in poly), min(p[1] for p in poly),
         max(p[0] for p in poly), max(p[1] for p in poly), poly)
        for poly in cad_polys
    ]
    tp = fp = fn = 0
    fn_samples = []
    fp_samples = []
    for z in zs:
        active_cad = [b for b in cad_bboxes if b[1] <= z <= b[3]]
        active_mod = [r for _, r in pier_rects if r[1] <= z <= r[3]]
        if not active_cad and not active_mod:
            continue
        for x in xs:
            in_cad = any(x0 <= x <= x1 and point_in_poly(x, z, poly) for x0, z0, x1, z1, poly in active_cad)
            in_mod = any(x0 <= x <= x1 for x0, z0, x1, z1 in active_mod)
            if in_cad and in_mod:
                tp += 1
            elif in_mod and not in_cad:
                fp += 1
                if len(fp_samples) < 5:
                    fp_samples.append((round(x, 2), round(z, 2)))
            elif in_cad and not in_mod:
                fn += 1
                if len(fn_samples) < 5:
                    fn_samples.append((round(x, 2), round(z, 2)))

    rec = tp / (tp + fn) if (tp + fn) else 0.0
    prec = tp / (tp + fp) if (tp + fp) else 0.0
    iou = tp / (tp + fp + fn) if (tp + fp + fn) else 0.0
    print(f"=== {label} CAD VECTOR SELF-CHECK ===")
    print(f"  Raw CAD 1.76w wall polygons: {len(cad_polys)}")
    print(f"  Model structural walls: {len(struct_walls)} ({len(pier_rects)} piers), Total entries (incl. railings/parapets): {len(walls)}")
    print(f"  Pier overlaps (>5mm): {len(overlaps)}")
    for ov in overlaps:
        print("    OVERLAP:", ov)
    print(f"  Wall Recall:    {rec*100:.2f}% (TP={tp}, FN={fn}) {fn_samples if fn else ''}")
    print(f"  Wall Precision: {prec*100:.2f}% (TP={tp}, FP={fp}) {fp_samples if fp else ''}")
    print(f"  Wall IoU:       {iou*100:.2f}%")
    return iou, overlaps


def main():
    f1_walls = build_floor1_walls()
    f2_walls = build_floor2_walls()
    walls = f1_walls + f2_walls
    rooms = build_rooms()
    stairs = build_stairs()
    floor_slab = build_floor_slab()
    pergolas = build_pergolas()
    furniture = build_furniture()
    camera_presets = build_camera_presets()

    plan = {
        "meta": {
            "id": SNAPSHOT_ID,
            "label": "v5 — Option 5 (03.12.2026 · 2 Floors)",
            "units": "meters",
            "ceilingHeight": F1_CEIL,
            "slabThickness": 0.15,
            "scaleSource": "1:100 CAD vector PDFs (v5 F1 + F2 registered dead-on to Helka 297 pegs)",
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
                "cadElevationM": 18.74,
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
            "floors": [
                {
                    "level": 1,
                    "id": "floor1",
                    "label": "Floor 1",
                    "labelHe": "קומת קרקע",
                    "elevation": F1_ELEV,
                    "ceilingHeight": F1_CEIL,
                    "slabThickness": 0.38,
                    "cadUrl": "plan-cad-f1.png",
                    "coloredUrl": None,
                },
                {
                    "level": 2,
                    "id": "floor2",
                    "label": "Floor 2",
                    "labelHe": "קומה שניה",
                    "elevation": F2_ELEV,
                    "ceilingHeight": F2_CEIL,
                    "slabThickness": 0.30,
                    "cadUrl": "plan-cad-f2.png",
                    "coloredUrl": None,
                },
            ],
            "planImage": {
                "cadUrl": "plan-cad-f1.png",
                "coloredUrl": None,
                "pixelWidth": PIXEL_W,
                "pixelHeight": PIXEL_H,
                "widthMeters": WIDTH_M,
                "heightMeters": HEIGHT_M,
                "worldBounds": {
                    "minX": round(MIN_X_M, 4),
                    "maxX": round(MAX_X_M, 4),
                    "minZ": round(MIN_Z_M, 4),
                    "maxZ": round(MAX_Z_M, 4),
                },
            },
        },
        "walls": walls,
        "rooms": rooms,
        "stairs": stairs,
        "floorSlab": floor_slab,
        "pergolas": pergolas,
        "furniture": furniture,
        "cameraPresets": camera_presets,
    }

    os.makedirs(SNAPSHOT_DIR, exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(plan, f, indent=2, ensure_ascii=False)
        f.write("\n")

    # Update public/plans/index.json (preserve v1-base-floor1 with updated v4 label, add v5-option5 as default!)
    index_data = {
        "defaultPlan": "v5-option5",
        "plans": [
            {
                "id": "v5-option5",
                "label": "v5 — Option 5 (03.12.2026 · 2 Floors)",
                "date": "2026-12-03",
                "description": "Option 5 two-story plan: Ground Floor (~156 sqm, ±0.00) + Second Floor (~44 sqm, +3.50, Office, Clinic, roof terraces, voids, and West & North pergolas).",
                "path": "./plans/v5-option5",
            },
            {
                "id": "v1-base-floor1",
                "label": "v4 — Option 4 (17.11.2026 · 1 Floor)",
                "date": "2026-11-17",
                "description": "Original 1:100 CAD first floor plan (162 sqm, 3.0m ceiling, walls, openings, interior & exterior stairs).",
                "path": "./plans/v1-base-floor1",
            },
        ],
    }
    with open(INDEX_JSON, "w", encoding="utf-8") as f:
        json.dump(index_data, f, indent=2, ensure_ascii=False)
        f.write("\n")

    f1_ops = sum(len(w.get("openings", [])) for w in f1_walls)
    f2_ops = sum(len(w.get("openings", [])) for w in f2_walls)
    print(f"Wrote {OUT_JSON} and updated {INDEX_JSON}")
    print(f"  F1: {len(f1_walls)} walls, {f1_ops} openings | F2: {len(f2_walls)} walls (incl. railings/parapets), {f2_ops} openings")
    print(f"  Rooms: {len(rooms)} | Stairs: {len(stairs)} ({[(s['id'], len(s['steps'])) for s in stairs]})")
    print(f"  Upper slabs: {len(floor_slab['upperSlabs'])} | Pergolas: {len(pergolas)} | Furniture: {len(furniture)}")

    run_floor_check("v5 FLOOR 1", f1_walls, F1_PDF, [12, 21, 23], F1_ORIGIN)
    run_floor_check("v5 FLOOR 2", f2_walls, F2_PDF, [12, 22, 23], F2_ORIGIN)


if __name__ == "__main__":
    main()
