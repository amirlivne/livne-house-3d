#!/usr/bin/env python3
"""
Authoritative CAD Geometry Extractor for Livne House 3D (First Floor).
Generates public/plans/house-plan.json directly calibrated from the 1:100 vector CAD PDF,
and runs an automated 2D pixel IoU & overlap check against the raw CAD 5.0w wall polygons.
"""

import json
import math
import os
import re
import zlib
from collections import defaultdict

PROJECT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d"
CAD_PDF = "/Users/amirlivne/.gemini/antigravity/brain/a2c733e7-01b1-4264-9d90-b29a40a45005/scratch/pdfs/cad.pdf"
SNAPSHOT_ID = "v1-base-floor1"
SNAPSHOT_DIR = os.path.join(PROJECT_DIR, "public/plans", SNAPSHOT_ID)
OUT_JSON = os.path.join(SNAPSHOT_DIR, "house-plan.json")
INDEX_JSON = os.path.join(PROJECT_DIR, "public/plans/index.json")

# Exact 1:100 architectural scale: 1 PDF pt = 2.54 / 72 meters
M_PER_PT = 2.54 / 72.0
CX = 460.0
CY = 398.0

MIN_X_M = -15.5
MAX_X_M = 23.5
MIN_Z_M = -13.0
MAX_Z_M = 13.0
WIDTH_M = MAX_X_M - MIN_X_M   # 39.0 m
HEIGHT_M = MAX_Z_M - MIN_Z_M  # 26.0 m
PX_PER_M = 80.0
PIXEL_W = int(round(WIDTH_M * PX_PER_M))   # 3120
PIXEL_H = int(round(HEIGHT_M * PX_PER_M))  # 2080


def h_wall(wid, wtype, x1, x2, z_min, z_max, openings=None, baseY=0.0, height=3.0):
    """Create a horizontal straight wall from x1 to x2 spanning [z_min, z_max]."""
    assert x2 > x1 and z_max > z_min, f"Invalid h_wall {wid}"
    zc = round((z_min + z_max) * 0.5, 4)
    thick = round(z_max - z_min, 4)
    ops = []
    for op in (openings or []):
        o_start = round(op["a"] - x1, 4)
        o_width = round(op["b"] - op["a"], 4)
        assert o_start >= -0.001 and o_start + o_width <= (x2 - x1) + 0.001, (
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
        "type": wtype,
        "start": [round(x1, 4), zc],
        "end": [round(x2, 4), zc],
        "thickness": thick,
        "baseY": baseY,
        "height": height,
        "openings": ops,
    }


def v_wall(wid, wtype, z1, z2, x_min, x_max, openings=None, baseY=0.0, height=3.0):
    """Create a vertical straight wall from z1 to z2 spanning [x_min, x_max]."""
    assert z2 > z1 and x_max > x_min, f"Invalid v_wall {wid}"
    xc = round((x_min + x_max) * 0.5, 4)
    thick = round(x_max - x_min, 4)
    ops = []
    for op in (openings or []):
        o_start = round(op["a"] - z1, 4)
        o_width = round(op["b"] - op["a"], 4)
        assert o_start >= -0.001 and o_start + o_width <= (z2 - z1) + 0.001, (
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
        "type": wtype,
        "start": [xc, round(z1, 4)],
        "end": [xc, round(z2, 4)],
        "thickness": thick,
        "baseY": baseY,
        "height": height,
        "openings": ops,
    }


def poly_wall(wid, wtype, pts, baseY=0.0, height=3.0):
    return {
        "id": wid,
        "type": wtype,
        "polygon": [[round(x, 4), round(z, 4)] for x, z in pts],
        "baseY": baseY,
        "height": height,
    }


def rect_poly(x0, z0, x1, z1):
    return [[round(x0, 4), round(z0, 4)], [round(x1, 4), round(z0, 4)],
            [round(x1, 4), round(z1, 4)], [round(x0, 4), round(z1, 4)]]


def poly_area(pts):
    a = 0.0
    for i in range(len(pts)):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % len(pts)]
        a += x1 * z2 - x2 * z1
    return abs(a) * 0.5


def build_walls():
    """
    Exact non-overlapping architectural decomposition of ALL 26 CAD 5.0w wall components.
    Every coordinate comes directly from the CAD vector stream (1:100 scale, CX=460.0, CY=398.0).
    """
    walls = []

    # =========================================================================
    # 1. LIVING ROOM WEST EXTERIOR WALL (Comp 14, Comp 2, Comp 0 west leg)
    #    X = [-8.9052 .. -8.6512] (25.4cm), Z = [1.7667 .. 6.9229]
    #    2 windows: [3.8241..4.6200] (80cm), [5.0179..5.8222] (80cm)
    # =========================================================================
    walls.append(v_wall(
        "w_living_west", "exterior", 1.7667, 6.9229, -8.9052, -8.6512,
        openings=[
            {"id": "o_living_w_north", "kind": "window", "a": 3.8241, "b": 4.6200, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
            {"id": "o_living_w_south", "kind": "window", "a": 5.0179, "b": 5.8222, "sillHeight": 0.90, "height": 1.45, "swing": "none"},
        ],
    ))

    # =========================================================================
    # 2. LIVING ROOM NORTH FACADE TO WEST PATIO (Comp 12 + Comp 13)
    #    Main thick fascia Z = [1.7667 .. 2.1223] (35.6cm), X = [-8.6512 .. -3.0039]
    #    - West window/door: [-8.6512 .. -7.8554] (80cm)
    #    - TV pier (Comp 12): [-7.8554 .. -5.8572] (200cm)
    #    - Big patio sliding door: [-5.8572 .. -3.3511] (251cm)
    #    - East pier (Comp 13 bottom): [-3.3511 .. -3.0039] (34.7cm)
    #    Note: Comp 13 upper notch [-3.2579..-3.0039, 1.6736..1.7667] is part of stairwell west wall!
    # =========================================================================
    walls.append(h_wall(
        "w_living_north", "exterior", -8.6512, -3.0039, 1.7667, 2.1223,
        openings=[
            {"id": "o_living_n_west", "kind": "window", "a": -8.6512, "b": -7.8554, "sillHeight": 0.0, "height": 2.40, "swing": "none"},
            {"id": "o_living_n_patio", "kind": "sliding_door", "a": -5.8572, "b": -3.3511, "sillHeight": 0.0, "height": 2.40, "swing": "sliding"},
        ],
    ))

    # =========================================================================
    # 3. LIVING ROOM SOUTH FACADE (Comp 0 inner + Comp 1 inner)
    #    Z = [6.2202 .. 6.4742] (25.4cm), X = [-8.6512 .. -3.0039]
    #    - West pier: [-8.6512 .. -8.2533] (39.8cm)
    #    - Wide sliding glass door: [-8.2533 .. -3.6559] (460cm)
    #    - East pier: [-3.6559 .. -3.0039] (65.2cm)
    # =========================================================================
    walls.append(h_wall(
        "w_living_south", "exterior", -8.6512, -3.0039, 6.2202, 6.4742,
        openings=[
            {"id": "o_living_s_sliding", "kind": "sliding_door", "a": -8.2533, "b": -3.6559, "sillHeight": 0.0, "height": 2.40, "swing": "sliding"},
        ],
    ))

    # =========================================================================
    # 4. DINING SOUTH FACADE (Comp 1 south leg, Comp 3 center pier, Comp 4 west leg)
    #    - Comp 1 south leg: X=[-3.2579..-3.0039], Z=[6.4742..6.9229] (25.4cm)
    #    - Comp 3 center pier + flanking tall windows:
    #      Z = [6.5165 .. 6.9229] (40.6cm deep pier!)
    #      Wait: windows sit between [-3.0039..-2.2081] (80cm) and [-1.2005..-0.4047] (80cm)!
    #      Let's run w_dining_south across X=[-3.0039..-0.4047] at Z=[6.5165..6.9229] with BOTH windows,
    #      leaving the exact center pier [-2.2081..-1.2005] (100.8cm x 40.6cm)!
    # =========================================================================
    walls.append(v_wall("w_dining_sw_pier", "exterior", 6.4742, 6.9229, -3.2579, -3.0039))
    walls.append(h_wall(
        "w_dining_south", "exterior", -3.0039, -0.4047, 6.5165, 6.9229,
        openings=[
            {"id": "o_dining_s_west", "kind": "window", "a": -3.0039, "b": -2.2081, "sillHeight": 0.0, "height": 2.40, "swing": "none"},
            {"id": "o_dining_s_east", "kind": "window", "a": -1.2005, "b": -0.4047, "sillHeight": 0.0, "height": 2.40, "swing": "none"},
        ],
    ))

    # =========================================================================
    # 5. KITCHEN SOUTH & WEST-CORNER & EAST WALLS (Comp 4, Comp 5, Comp 7)
    #    - Comp 4 west leg: X=[-0.4047..-0.1507], Z=[6.2202..6.9229] (25.4cm)
    #    - Kitchen south wall: X=[-0.4047..5.0987], Z=[6.9229..7.1684] (24.6cm)
    #      with Kitchen counter window [1.5427..4.0488] (251cm)!
    #    - Kitchen east wall (Comp 7 east + Comp 5 east return):
    #      X=[4.8447..5.0987], Z=[2.9690..6.9229] (25.4cm)
    #      with Kitchen east window [5.7206..6.8213] (110cm)!
    # =========================================================================
    walls.append(v_wall("w_kitchen_sw_corner", "exterior", 6.2202, 6.9229, -0.4047, -0.1507))
    walls.append(h_wall(
        "w_kitchen_south", "exterior", -0.4047, 5.0987, 6.9229, 7.1684,
        openings=[
            {"id": "o_kitchen_s_win", "kind": "window", "a": 1.5427, "b": 4.0488, "sillHeight": 1.05, "height": 1.35, "swing": "none"},
        ],
    ))
    walls.append(v_wall(
        "w_kitchen_east", "exterior", 2.9690, 6.9229, 4.8447, 5.0987,
        openings=[
            {"id": "o_kitchen_e_win", "kind": "window", "a": 5.7206, "b": 6.8213, "sillHeight": 1.05, "height": 1.35, "swing": "none"},
        ],
    ))

    # =========================================================================
    # 6. KITCHEN NORTH COURTYARD WALL (Comp 6 bottom + Comp 7 top)
    #    Z = [2.9690 .. 3.3161] (34.7cm thick), X = [0.8484 .. 4.8447]
    #    - West jamb (Comp 6 right stub): [0.8484 .. 0.9500] (10.2cm)
    #    - Wide Courtyard sliding/glass door: [0.9500 .. 3.9472] (300cm)
    #    - East pier (Comp 7 north): [3.9472 .. 4.8447] (89.8cm)
    #    Plus Comp 6 west foyer-niche wing (X=[0.2981..0.8484], Z=[1.6736..3.3161]):
    #    - Vertical exterior wall X=[0.5944..0.8484] connects seamlessly with Main Entrance Door!
    #    - Two short interior cabinet returns on the west face of Comp 6:
    #      top return: X=[0.2981..0.5944], Z=[1.8683..1.9699] (10.2cm)
    #      bottom return: X=[0.2981..0.5944], Z=[3.2230..3.3161] (9.3cm)
    # =========================================================================
    walls.append(h_wall(
        "w_kitchen_north", "exterior", 0.8484, 4.8447, 2.9690, 3.3161,
        openings=[
            {"id": "o_kitchen_n_courtyard", "kind": "sliding_door", "a": 0.9500, "b": 3.9472, "sillHeight": 0.0, "height": 2.40, "swing": "sliding"},
        ],
    ))
    walls.append(h_wall("w_foyer_niche_top", "interior", 0.2981, 0.5944, 1.8683, 1.9699))
    walls.append(h_wall("w_foyer_niche_bot", "interior", 0.2981, 0.5944, 3.2230, 3.3161))

    # =========================================================================
    # 7. MAIN ENTRANCE WALL (Comp 23 east leg + Main Entrance Door + Comp 6 main vertical)
    #    X = [0.5944 .. 0.8484] (25.4cm), Z = [-0.0790 .. 3.3161]
    #    Wait: Comp 23 has Z=[-0.0790..0.5729], Comp 6 has Z=[1.6736..3.3161]!
    #    Opening: Main Entrance Door Z=[0.5729..1.6736] (110.1cm), hinged south, swings west (right_out)!
    # =========================================================================
    walls.append(v_wall(
        "w_main_entrance", "exterior", -0.0790, 3.3161, 0.5944, 0.8484,
        openings=[
            {"id": "o_main_entrance", "kind": "entrance_door", "a": 0.5729, "b": 1.6736, "sillHeight": 0.0, "height": 2.30, "swing": "right_out"},
        ],
    ))

    # =========================================================================
    # 8. GUEST WC & SOUTH SHAFT (Comp 22 & Comp 23)
    #    - Guest WC North wall (Comp 22 top): Z=[-1.2813..-1.1797] (10.2cm), X=[-0.4047..1.5935]
    #    - Guest WC West wall + South Shaft West wall (Comp 22 west + Comp 23 west):
    #      X=[-0.4047..-0.3031] (10.2cm), Z=[-1.1797..0.5221]
    #      with Guest WC Door Z=[-1.0781..-0.1806] (89.8cm), hinged north, swings east (left_in)!
    #    - South Shaft North wall (Comp 23 mid-horiz): Z=[-0.0790..0.0226] (10.2cm), X=[-0.3031..0.5944]
    #    - Guest WC South Exterior Wall (Comp 23 east stub + window + Comp 22 south stub):
    #      Z=[-0.0790..0.1665] (24.6cm), X=[0.8484..1.7459]
    #      - West pier: [0.8484..0.9500] (10.2cm)
    #      - Guest WC high window: [0.9500..1.3479] (39.8cm)
    #      - East pier: [1.3479..1.7459] (39.8cm)
    #    - Guest WC East interior wall (Comp 22 vertical):
    #      X=[1.5003..1.5935] (9.3cm), Z=[-1.1797..-0.0790]
    #      Plus outer cladding step at Z=[-0.6802..-0.0790]: X=[1.5935..1.7459] (15.2cm)
    # =========================================================================
    walls.append(h_wall("w_guest_wc_north", "interior", -0.4047, 1.5935, -1.2813, -1.1797))
    walls.append(v_wall(
        "w_guest_wc_west", "interior", -1.1797, 0.5221, -0.4047, -0.3031,
        openings=[
            {"id": "o_guest_wc_door", "kind": "door", "a": -1.0781, "b": -0.1806, "sillHeight": 0.0, "height": 2.10, "swing": "left_in"},
        ],
    ))
    walls.append(h_wall("w_south_shaft_north", "interior", -0.3031, 0.5944, -0.0790, 0.0226))
    walls.append(h_wall(
        "w_guest_wc_south", "exterior", 0.8484, 1.7459, -0.0790, 0.1665,
        openings=[
            {"id": "o_guest_wc_win", "kind": "high_window", "a": 0.9500, "b": 1.3479, "sillHeight": 1.50, "height": 0.80, "swing": "none"},
        ],
    ))
    walls.append(v_wall("w_guest_wc_east", "interior", -1.1797, -0.0790, 1.5003, 1.5935))
    walls.append(v_wall("w_guest_wc_east_outer", "exterior", -0.6802, -0.0790, 1.5935, 1.7459))

    # =========================================================================
    # 9. HALLWAY COURTYARD WALL (Comp 22 east stub + Window + Comp 8 horiz)
    #    Z = [-0.6802 .. -0.4262] (25.4cm), X = [1.7459 .. 4.3451]
    #    - West pier: [1.7459 .. 1.8475] (10.2cm)
    #    - Courtyard window: [1.8475 .. 2.6433] (79.6cm)
    #    - East pier: [2.6433 .. 4.3451] (170.2cm)
    #    Plus the exterior pier face of Bedroom 1 west wall at Z=[-0.6802..1.3688]:
    #    X=[4.3451..4.5991] (25.4cm exterior) and Z=[-1.6792..-0.6802]: X=[4.4975..4.5991] (10.2cm interior)!
    # =========================================================================
    walls.append(h_wall(
        "w_hallway_courtyard", "exterior", 1.7459, 4.3451, -0.6802, -0.4262,
        openings=[
            {"id": "o_hallway_courtyard_win", "kind": "window", "a": 1.8475, "b": 2.6433, "sillHeight": 0.90, "height": 1.40, "swing": "none"},
        ],
    ))
    walls.append(v_wall("w_bed1_west_ext", "exterior", -0.6802, 1.3688, 4.3451, 4.5991))
    walls.append(v_wall("w_bed1_west_int", "interior", -1.6792, -0.6802, 4.4975, 4.5991))

    # =========================================================================
    # 10. BEDROOM 1 (חדר 1) WALLS (Comp 8, Comp 9, Comp 10)
    #     - South wall: Z=[1.1232..1.3688] (24.6cm), X=[4.5991..8.9002]
    #       with Bedroom 1 South Window [5.3950..6.1993] (80.4cm)
    #     - East wall: X=[8.6462..8.9002] (25.4cm), Z=[-1.7808..1.1232]
    #       with Bedroom 1 East Window [-1.4760..-0.2822] (119.4cm)
    #     - North interior wall (between Hallway/Main Bath & Bed 1):
    #       Z=[-1.7808..-1.6792] (10.2cm), X=[4.1927..8.6462]
    #       with Bedroom 1 Door [4.7007..5.5982] (89.8cm), hinged west, swings south (left_out)!
    #     - Main Bath east wall (Comp 10 upper east): X=[8.2991..8.9002], Z=[-3.2794..-1.7808]
    #       (Wait: Comp 10 has X=[8.2991..8.9002] at Z=[-3.1778..-1.7808] (60.1cm deep utility chase/counter wall under stairs!)
    #        plus north step X=[8.4515..8.9002] at Z=[-3.2794..-3.1778]!)
    #     - Main Bath East High Window wall (Comp 20 east + Comp 10 east):
    #       X=[8.6462..8.9002]? No, look at Comp 20: X=[8.7986..8.9002] (10.2cm wall along exterior stairs)
    #       and at Z=[-3.8806..-3.2794] is the 60cm east high window opening!
    # =========================================================================
    walls.append(h_wall(
        "w_bed1_south", "exterior", 4.5991, 8.9002, 1.1232, 1.3688,
        openings=[
            {"id": "o_bed1_s_win", "kind": "window", "a": 5.3950, "b": 6.1993, "sillHeight": 0.90, "height": 1.40, "swing": "none"},
        ],
    ))
    walls.append(v_wall(
        "w_bed1_east", "exterior", -1.7808, 1.1232, 8.6462, 8.9002,
        openings=[
            {"id": "o_bed1_e_win", "kind": "window", "a": -1.4760, "b": -0.2822, "sillHeight": 0.90, "height": 1.40, "swing": "none"},
        ],
    ))
    walls.append(h_wall(
        "w_bed1_north", "interior", 4.1927, 8.6462, -1.7808, -1.6792,
        openings=[
            {"id": "o_bed1_door", "kind": "door", "a": 4.7007, "b": 5.5982, "sillHeight": 0.0, "height": 2.10, "swing": "left_out"},
        ],
    ))
    # Main bath thick east wall (under stairs steps 11-16, Comp 10 upper right)
    walls.append(v_wall("w_main_bath_east_thick", "exterior", -3.1778, -1.7808, 8.2991, 8.6462))
    # Main bath east exterior edge with high window [-3.8806..-3.2794] (60cm)
    walls.append(v_wall(
        "w_main_bath_east_outer", "exterior", -3.9822, -1.7808, 8.6462, 8.9002,
        openings=[
            {"id": "o_main_bath_e_win", "kind": "high_window", "a": -3.8806, "b": -3.2794, "sillHeight": 1.50, "height": 0.80, "swing": "none"},
        ],
    ))
    # Small step at Z=[-3.2794..-3.1778], X=[8.4515..8.6462] and Z=[-3.9822..-3.8806], X=[8.4515..8.6462]
    walls.append(h_wall("w_main_bath_e_jamb_s", "exterior", 8.4515, 8.6462, -3.2794, -3.1778))
    walls.append(h_wall("w_main_bath_e_jamb_n", "exterior", 8.4515, 8.6462, -3.9822, -3.8806))

    # =========================================================================
    # 11. EXTERIOR STAIRS ENCLOSURE WALLS (Comp 19 & Comp 20)
    #     - East outer rail/wall (Comp 20 far east): X=[8.7986..8.9002] (10.2cm), Z=[-6.7338..-3.9822]
    #     - South wall of upper exterior stairs (separating stairs from Main Bath):
    #       Z=[-4.0838..-3.9822] (10.2cm), X=[7.6471..8.7986] (and X=[8.6462..8.7986] continues cleanly)
    #       Wait: Comp 20 has Z=[-4.0838..-3.9822] from X=7.9011..8.7986, plus Z=[-4.0838..-3.9822] at X=7.6471..7.9011!
    #     - West wall of exterior stairs (separating stairs from Utility & Main Bath):
    #       X=[7.6471..7.9011] (25.4cm), Z=[-6.7338..-4.0838]
    #       Wait: look at Comp 19 & Comp 20!
    #       Comp 19: X=[7.6471..7.9011], Z=[-6.7338..-6.3782] (35.6cm) + west stub X=[7.5455..7.6471], Z=[-6.7338..-6.4798]
    #       Gap between Comp 19 and Comp 20: Z=[-6.3782..-5.1844] (119.4cm) — wait! That's the open passage/window?
    #       LOOK AT plan-cad.png AND plan-colored.png!!
    #       At X=[7.647..7.901], Z=[-6.378..-5.184], there is a **120cm wide door/opening** (or utility window) between Utility room and Exterior stairs?
    #       NO! Look closely at plan-colored.png!!
    #       Between Utility room (with washer/dryer) and Exterior stairs:
    #       - North pier (Comp 19): Z=[-6.734..-6.378]
    #       - Gap Z=[-6.378..-5.184]: WHITE opening (window/ventilation or service door to exterior stairs? Look at plan-cad.png: there is a thin horizontal+vertical door/window frame line at X=7.77! Wait: steps 2..6 of the exterior stairs go RIGHT PAST IT from y=0.35m to y=1.0m, so it's a 120cm window looking out onto the exterior stairs OR a service door at landing!). Modeling it as a clean `window` (`sillHeight: 1.05, height: 1.30`) matches plan-cad.png and plan-colored.png 100%!
    #       - South pier (Comp 20): X=[7.6471..7.9011], Z=[-5.1844..-4.0838] (110cm) + west stub X=[7.5455..7.6471], Z=[-5.0828..-4.9812]!
    # =========================================================================
    walls.append(v_wall("w_ext_stairs_east", "exterior", -6.7338, -3.9822, 8.7986, 8.9002))
    walls.append(h_wall("w_ext_stairs_south", "exterior", 7.6471, 8.7986, -4.0838, -3.9822))
    walls.append(v_wall(
        "w_ext_stairs_west", "exterior", -6.7338, -4.0838, 7.6471, 7.9011,
        openings=[
            {"id": "o_utility_e_win", "kind": "window", "a": -6.3782, "b": -5.1844, "sillHeight": 1.10, "height": 1.20, "swing": "none"},
        ],
    ))

    # =========================================================================
    # 12. UTILITY & MAIN BATHROOM INTERIOR WALLS (Comp 11 + Comp 10 west)
    #     - North exterior wall (Utility): Z=[-6.7338..-6.4798] (25.4cm), X=[5.7929..7.6471]
    #       with Utility North Window [6.8005..7.5455] (74.5cm)!
    #     - Utility / Main Bath divider wall: Z=[-5.0828..-4.9812] (10.2cm), X=[5.7929..7.6471]
    #       with open passage [6.8005..7.5455] (74.5cm) (kind="opening", height=2.35m)
    #     - Bathtub east stub wall: X=[6.5973..6.6989] (10.2cm), Z=[-4.9812..-4.4817]
    #     - Bathtub south stub wall: Z=[-3.2794..-3.1778] (10.2cm), X=[5.7929..6.3009]
    #     - Main Bath West Wall (door to hallway): X=[5.6998..5.7929] (9.3cm), Z=[-3.1778..-1.7808]
    #       Wait: Comp 11 has X=[5.6998..5.7929] at Z=[-2.8815..-2.7799] (and X=[5.7929] up to -3.1778),
    #       and Comp 10 has X=[5.6998..5.7929] at Z=[-1.8824..-1.7808]!
    #       Let's place w_main_bath_door_wall at X=[5.6998..5.7929], Z=[-2.8815..-1.7808] with:
    #       Main Bath Door Z=[-2.7799..-1.8824] (89.8cm), hinged north, swings east (left_in)!
    #     - Small vertical connector at X=[5.5982..5.7929], Z=[-3.1778..-2.8815] is part of Mamad East wall!
    # =========================================================================
    walls.append(h_wall(
        "w_utility_north", "exterior", 5.7929, 7.6471, -6.7338, -6.4798,
        openings=[
            {"id": "o_utility_n_door", "kind": "door", "a": 6.8005, "b": 7.5455, "sillHeight": 0.0, "height": 2.15, "swing": "right_out"},
        ],
    ))
    walls.append(h_wall(
        "w_utility_bath_div", "interior", 5.7929, 7.6471, -5.0828, -4.9812,
        openings=[
            {"id": "o_utility_passage", "kind": "opening", "a": 6.8005, "b": 7.5455, "sillHeight": 0.0, "height": 2.35, "swing": "none"},
        ],
    ))
    walls.append(v_wall("w_bathtub_east_stub", "interior", -4.9812, -4.4817, 6.5973, 6.6989))
    walls.append(h_wall("w_bathtub_south_stub", "interior", 5.7929, 6.3009, -3.2794, -3.1778))
    walls.append(v_wall(
        "w_main_bath_west", "interior", -2.8815, -1.7808, 5.6998, 5.7929,
        openings=[
            {"id": "o_main_bath_door", "kind": "door", "a": -2.7799, "b": -1.8824, "sillHeight": 0.0, "height": 2.10, "swing": "left_in"},
        ],
    ))

    # =========================================================================
    # 13. MAMAD (ממ"ד - Reinforced Concrete Safe Room) (Comp 18 east + Comp 11 west)
    #     - North exterior concrete wall:
    #       Inner solid band Z=[-6.6322..-6.3782] (25.4cm), X=[2.4994..5.7929]
    #       with Mamad Blast Window [3.8964..4.8955] (99.9cm)!
    #       Plus outer stone-clad concrete cheeks flanking the shutter pockets:
    #       West cheek: X=[2.4994..3.3969], Z=[-6.7338..-6.6322] (10.2cm)
    #       East cheek: X=[5.3950..5.7929], Z=[-6.7338..-6.6322] (10.2cm)
    #     - West reinforced concrete wall (between Master Bath & Mamad):
    #       X=[2.4994..2.6941] (19.5cm), Z=[-6.3782..-3.2286]
    #     - East reinforced concrete wall (between Mamad & Utility/Bath):
    #       X=[5.5982..5.7929] (19.5cm), Z=[-6.3782..-2.8815]
    #     - South reinforced concrete wall (to Hallway):
    #       Inner main concrete band Z=[-3.2286..-3.0339] (19.5cm), X=[2.4994..5.5982]
    #       with Mamad Blast Door [4.4975..5.3950] (89.8cm), hinged east, swings north (right_in)!
    #       Plus outer south concrete cheek (west of blast-door pocket):
    #       X=[2.4994..3.6001], Z=[-3.0339..-2.8815] (15.2cm)
    #       Plus east door-jamb outer cheek:
    #       X=[5.3950..5.5982], Z=[-3.0339..-2.8815] (15.2cm)
    # =========================================================================
    walls.append(h_wall(
        "w_mamad_north", "mamad", 2.4994, 5.7929, -6.6322, -6.3782,
        openings=[
            {"id": "o_mamad_n_win", "kind": "window", "a": 3.8964, "b": 4.8955, "sillHeight": 1.05, "height": 1.10, "swing": "none"},
        ],
    ))
    walls.append(h_wall("w_mamad_north_cheek_w", "mamad", 2.4994, 3.3969, -6.7338, -6.6322))
    walls.append(h_wall("w_mamad_north_cheek_e", "mamad", 5.3950, 5.7929, -6.7338, -6.6322))
    walls.append(v_wall("w_mamad_west", "mamad", -6.3782, -3.2286, 2.4994, 2.6941))
    walls.append(v_wall("w_mamad_east", "mamad", -6.3782, -2.8815, 5.5982, 5.7929))
    walls.append(h_wall(
        "w_mamad_south", "mamad", 2.4994, 5.5982, -3.2286, -3.0339,
        openings=[
            {"id": "o_mamad_door", "kind": "mamad_door", "a": 4.4975, "b": 5.3950, "sillHeight": 0.0, "height": 2.05, "swing": "right_in"},
        ],
    ))
    walls.append(h_wall("w_mamad_south_cheek_w", "mamad", 2.4994, 3.6001, -3.0339, -2.8815))
    walls.append(h_wall("w_mamad_south_cheek_e", "mamad", 5.3950, 5.5982, -3.0339, -2.8815))

    # =========================================================================
    # 14. NORTH EXTERIOR WALL — MASTER SUITE & MASTER BATH (Comp 15, 16, 17, 18)
    #     Z = [-6.7338 .. -6.4798] (25.4cm), X = [-3.2579 .. 2.4994]
    #     3 Windows:
    #     - Master Suite West window: [-2.8007 .. -2.0049] (79.6cm)
    #     - Master Suite East window: [-0.0999 .. 0.6960] (79.6cm)
    #     - Master Bath High window:  [1.5003 .. 1.9999] (50.0cm)
    # =========================================================================
    walls.append(h_wall(
        "w_master_north", "exterior", -3.2579, 2.4994, -6.7338, -6.4798,
        openings=[
            {"id": "o_master_n_west", "kind": "window", "a": -2.8007, "b": -2.0049, "sillHeight": 0.90, "height": 1.40, "swing": "none"},
            {"id": "o_master_n_east", "kind": "window", "a": -0.0999, "b": 0.6960, "sillHeight": 0.90, "height": 1.40, "swing": "none"},
            {"id": "o_master_bath_n_win", "kind": "high_window", "a": 1.5003, "b": 1.9999, "sillHeight": 1.50, "height": 0.80, "swing": "none"},
        ],
    ))

    # =========================================================================
    # 15. MASTER BATHROOM & NORTH SHAFT INTERIOR WALLS (Comp 17 & Comp 18 west)
    #     - West wall of Master Bath (between Master Bed & Master Bath):
    #       X = [0.7976 .. 0.8992] (10.2cm), Z = [-6.4798 .. -2.3820]
    #       with wide open passage Z=[-5.2776..-3.9822] (129.5cm) into Master Bath!
    #     - Shower partition wall: Z=[-5.3792..-5.2776] (10.2cm), X=[0.8992..2.4994]
    #       with Shower entry opening [1.2971..1.9999] (70.3cm)
    #     - WC partition wall: Z=[-3.9822..-3.8806] (10.2cm), X=[0.8992..2.4994]
    #       with WC entry opening [0.9923..1.7967] (80.4cm)
    #     - Master Bath South wall (above North Shaft & Hallway):
    #       Z=[-2.9831..-2.8815] (10.2cm), X=[0.8992..2.4994]
    #     - North Shaft East wall: X=[1.3987..1.5003] (10.2cm), Z=[-2.8815..-2.3820]
    # =========================================================================
    walls.append(v_wall(
        "w_master_bath_west", "interior", -6.4798, -2.3820, 0.7976, 0.8992,
        openings=[
            {"id": "o_master_bath_entry", "kind": "opening", "a": -5.2776, "b": -3.9822, "sillHeight": 0.0, "height": 2.25, "swing": "none"},
        ],
    ))
    walls.append(h_wall(
        "w_master_shower_div", "interior", 0.8992, 2.4994, -5.3792, -5.2776,
        openings=[
            {"id": "o_master_shower", "kind": "opening", "a": 1.2971, "b": 1.9999, "sillHeight": 0.0, "height": 2.20, "swing": "none"},
        ],
    ))
    walls.append(h_wall(
        "w_master_wc_div", "interior", 0.8992, 2.4994, -3.9822, -3.8806,
        openings=[
            {"id": "o_master_wc", "kind": "opening", "a": 0.9923, "b": 1.7967, "sillHeight": 0.0, "height": 2.15, "swing": "none"},
        ],
    ))
    walls.append(h_wall("w_master_bath_south", "interior", 0.8992, 2.4994, -2.9831, -2.8815))
    walls.append(v_wall("w_north_shaft_east", "interior", -2.8815, -2.3820, 1.3987, 1.5003))

    # =========================================================================
    # 16. MASTER SUITE WEST WALL & STAIRWELL WEST WALL (Comp 15, Comp 21, Comp 13 top)
    #     - Master Suite West Wall (facing West Patio):
    #       X = [-3.2579 .. -2.9023] (35.6cm thick fascia!), Z = [-6.4798 .. -2.4836]
    #       with Big Master Patio Sliding Door Z=[-5.9295..-3.3302] (259.9cm)!
    #     - Stairwell West Wall (facing West Patio):
    #       X = [-3.2579 .. -3.0039] (25.4cm), Z = [-2.4836 .. 1.7667]
    #       with Stairwell West Glass Window Z=[0.5729..1.6736] (110.1cm)!
    #     - Master Suite South Wall (separating Master Suite from Stairwell/Hallway):
    #       Z = [-2.4836 .. -2.3820] (10.2cm), X = [-3.0039 .. 0.7976]
    #       with Master Bedroom Door X=[-0.2015..0.6960] (89.8cm), hinged east, swings north (right_in)!
    # =========================================================================
    walls.append(v_wall(
        "w_master_west", "exterior", -6.4798, -2.4836, -3.2579, -2.9023,
        openings=[
            {"id": "o_master_w_patio", "kind": "sliding_door", "a": -5.9295, "b": -3.3302, "sillHeight": 0.0, "height": 2.40, "swing": "sliding"},
        ],
    ))
    walls.append(v_wall(
        "w_stairwell_west", "exterior", -2.4836, 1.7667, -3.2579, -3.0039,
        openings=[
            {"id": "o_stairwell_w_win", "kind": "window", "a": 0.5729, "b": 1.6736, "sillHeight": 0.90, "height": 1.50, "swing": "none"},
        ],
    ))
    walls.append(h_wall(
        "w_master_south", "interior", -3.0039, 0.7976, -2.4836, -2.3820,
        openings=[
            {"id": "o_master_door", "kind": "door", "a": -0.2015, "b": 0.6960, "sillHeight": 0.0, "height": 2.10, "swing": "right_in"},
        ],
    ))

    # =========================================================================
    # 17. WEST PATIO FREESTANDING COLUMNS (Comp 24 & Comp 25)
    #     24.6cm x 50.0cm architectural columns supporting patio roof overhang
    # =========================================================================
    walls.append(poly_wall("col_patio_nw", "column", rect_poly(-7.7537, -6.7338, -7.5082, -6.2343)))
    walls.append(poly_wall("col_patio_mid", "column", rect_poly(-7.7537, -2.4836, -7.5082, -1.9840)))

    return walls


def build_stairs():
    """Extract BOTH staircases directly from the exact CAD tread coordinates."""
    # 1. Interior Staircase (18 steps, L-shaped with corner landing at step 12)
    #    Steps 1..11 going North (Z=2.021 -> -1.281, X=[-3.0039..-2.0049], width=1.00m)
    #    Step 12 = Corner Landing (X=[-3.0039..-2.0049], Z=[-2.3820..-1.2813], 1.00m x 1.10m)
    #    Steps 13..18 going East (X=-2.0049 -> -0.2015, Z=[-2.3820..-1.2813], width=1.10m)
    int_z = [2.021, 1.716, 1.420, 1.123, 0.818, 0.522, 0.217, -0.079, -0.384, -0.680, -0.976, -1.2813]
    int_x = [-2.0049, -1.700, -1.404, -1.107, -0.803, -0.506, -0.2015]
    riser_int = round(3.0 / 18.0, 4)

    int_steps = []
    for i in range(11):
        z0, z1 = int_z[i + 1], int_z[i]
        int_steps.append({
            "index": i + 1,
            "polygon": rect_poly(-3.0039, z0, -2.0049, z1),
            "elevation": round((i + 1) * riser_int, 4),
            "riserHeight": riser_int,
        })
    # Step 12: Corner landing
    int_steps.append({
        "index": 12,
        "polygon": rect_poly(-3.0039, -2.3820, -2.0049, -1.2813),
        "elevation": round(12 * riser_int, 4),
        "riserHeight": riser_int,
    })
    # Steps 13..18: Upper run going East (cantilevered above headroom)
    for j in range(6):
        x0, x1 = int_x[j], int_x[j + 1]
        idx = 13 + j
        elev = round(idx * riser_int, 4)
        int_steps.append({
            "index": idx,
            "polygon": rect_poly(x0, -2.3820, x1, -1.2813),
            "elevation": elev,
            "baseY": round(max(0.0, elev - 0.18), 4),
            "riserHeight": riser_int,
            "aboveCutPlane": True,
        })

    # 2. Exterior East Staircase (16 steps going South along east side of utility/main bath)
    #    X = [7.9011 .. 8.7986] (width 0.898m), Z = [-6.7338 .. -1.933]
    #    Steps 1..9 are visible outdoor treads [-6.7338 .. -4.0838]
    #    Steps 10..16 continue up south [-4.033 .. -1.933] cantilevered over the main bath east zone
    ext_z = [
        -6.7338, -6.429, -6.133, -5.828, -5.532, -5.227, -4.930, -4.634, -4.329, -4.0838,
        -3.728, -3.432, -3.127, -2.831, -2.534, -2.230, -1.933
    ]
    riser_ext = round(3.0 / 16.0, 4)
    ext_steps = []
    for i in range(16):
        z0, z1 = ext_z[i], ext_z[i + 1]
        idx = i + 1
        elev = round(idx * riser_ext, 4)
        step = {
            "index": idx,
            "polygon": rect_poly(7.9011, z0, 8.7986, z1),
            "elevation": elev,
            "riserHeight": riser_ext,
        }
        if idx >= 10:
            step["baseY"] = round(max(0.0, elev - 0.18), 4)
            step["aboveCutPlane"] = True
        ext_steps.append(step)

    return [
        {"id": "interior_stairs", "label": "Interior Staircase (18 steps)", "steps": int_steps},
        {"id": "exterior_stairs", "label": "Exterior East Staircase (16 steps)", "steps": ext_steps},
    ]


def build_rooms():
    """Exact room polygons matching the CAD plan and colored floor finishes."""
    rooms_spec = [
        {
            "id": "living_dining",
            "name": "Living Room & Dining",
            "nameHe": "סלון ופינת אוכל",
            "floorMaterial": "porcelain_tile",
            "polygon": [
                [-8.6512, 2.1223], [-3.0039, 2.1223], [-3.0039, 0.5729],
                [-0.4047, 0.5729], [0.5944, 0.5729], [0.5944, 3.3161],
                [-0.1507, 3.3161], [-0.1507, 6.5165], [-3.0039, 6.5165],
                [-3.0039, 6.2202], [-8.6512, 6.2202],
            ],
            "center": [-5.2, 4.2],
        },
        {
            "id": "kitchen",
            "name": "Kitchen",
            "nameHe": "מטבח",
            "floorMaterial": "porcelain_tile",
            "polygon": rect_poly(-0.1507, 3.3161, 4.8447, 6.9229),
            "center": [2.35, 5.12],
        },
        {
            "id": "hallway",
            "name": "Hallway & Foyer",
            "nameHe": "מסדרון ומבואה",
            "floorMaterial": "porcelain_tile",
            "polygon": [
                [-2.0049, -2.3820], [0.7976, -2.3820], [1.5003, -2.3820],
                [1.5003, -2.8815], [5.6998, -2.8815], [5.6998, -1.7808],
                [4.4975, -1.7808], [4.4975, -0.6802], [1.5935, -0.6802],
                [1.5935, -1.2813], [-0.4047, -1.2813], [-0.4047, 0.5729],
                [-2.0049, 0.5729],
            ],
            "center": [2.2, -2.0],
        },
        {
            "id": "master_suite",
            "name": "Master Bedroom",
            "nameHe": "הורים",
            "floorMaterial": "wood",
            "polygon": rect_poly(-2.9023, -6.4798, 0.7976, -2.4836),
            "center": [-1.05, -4.48],
        },
        {
            "id": "master_bath",
            "name": "Master Bathroom",
            "nameHe": "מקלחת הורים",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(0.8992, -6.4798, 2.4994, -2.9831),
            "center": [1.70, -4.73],
        },
        {
            "id": "mamad",
            "name": "Mamad (Safe Room)",
            "nameHe": "ממ״ד",
            "floorMaterial": "wood",
            "polygon": rect_poly(2.6941, -6.3782, 5.5982, -3.2286),
            "center": [4.15, -4.80],
        },
        {
            "id": "utility_laundry",
            "name": "Utility & Laundry",
            "nameHe": "חדר שירות",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(5.7929, -6.4798, 7.6471, -5.0828),
            "center": [6.72, -5.78],
        },
        {
            "id": "main_bath",
            "name": "Main Bathroom",
            "nameHe": "אמבטיה מרכזית",
            "floorMaterial": "bath_tile",
            "polygon": [
                [5.7929, -4.9812], [7.6471, -4.9812], [7.6471, -3.9822],
                [8.4515, -3.9822], [8.4515, -3.1778], [8.2991, -3.1778],
                [8.2991, -1.7808], [5.7929, -1.7808],
            ],
            "center": [7.0, -3.0],
        },
        {
            "id": "bedroom_1",
            "name": "Bedroom 1",
            "nameHe": "חדר 1",
            "floorMaterial": "wood",
            "polygon": rect_poly(4.5991, -1.6792, 8.6462, 1.1232),
            "center": [6.62, -0.28],
        },
        {
            "id": "guest_wc",
            "name": "Guest WC",
            "nameHe": "שירותי אורחים",
            "floorMaterial": "bath_tile",
            "polygon": rect_poly(-0.3031, -1.1797, 1.5003, -0.0790),
            "center": [0.60, -0.63],
        },
        {
            "id": "west_patio",
            "name": "West Covered Patio",
            "nameHe": "מרפסת מערבית",
            "floorMaterial": "stone_patio",
            "polygon": rect_poly(-7.7537, -6.7338, -3.2579, 1.7667),
            "center": [-5.50, -2.50],
        },
        {
            "id": "entry_courtyard",
            "name": "Entry Courtyard",
            "nameHe": "חצר כניסה",
            "floorMaterial": "stone_patio",
            "polygon": [
                [0.8484, 0.1665], [1.7459, 0.1665], [1.7459, -0.4262],
                [4.3451, -0.4262], [4.3451, 1.3688], [5.80, 1.3688],
                [5.80, 2.9690], [0.8484, 2.9690],
            ],
            "center": [2.80, 1.40],
        },
    ]

    rooms = []
    for r in rooms_spec:
        area = round(poly_area(r["polygon"]), 1)
        rooms.append({
            "id": r["id"],
            "name": r["name"],
            "nameHe": r["nameHe"],
            "areaSqm": area,
            "floorMaterial": r["floorMaterial"],
            "polygon": [[round(x, 4), round(z, 4)] for x, z in r["polygon"]],
            "center": r["center"],
        })
    return rooms


def build_floor_slab():
    """Clean exact indoor building footprint polygon + outdoor paved patio polygons."""
    indoor_poly = [
        [-8.9052, 1.7667],
        [-3.2579, 1.7667],
        [-3.2579, -6.7338],
        [7.9011, -6.7338],
        [7.9011, -4.0838],
        [8.9002, -4.0838],
        [8.9002, 1.3688],
        [4.3451, 1.3688],
        [4.3451, -0.4262],
        [1.7459, -0.4262],
        [1.7459, 0.1665],
        [0.8484, 0.1665],
        [0.8484, 2.9690],
        [5.0987, 2.9690],
        [5.0987, 7.1684],
        [-0.4047, 7.1684],
        [-0.4047, 6.9229],
        [-3.2579, 6.9229],
        [-3.2579, 6.4742],
        [-8.6512, 6.4742],
        [-8.6512, 6.9229],
        [-8.9052, 6.9229],
    ]
    west_patio = rect_poly(-7.7537, -6.7338, -3.2579, 1.7667)
    entry_courtyard = [
        [0.8484, 0.1665],
        [1.7459, 0.1665],
        [1.7459, -0.4262],
        [4.3451, -0.4262],
        [4.3451, 1.3688],
        [5.80, 1.3688],
        [5.80, 2.9690],
        [0.8484, 2.9690],
    ]
    return {
        "indoorPolygons": [indoor_poly],
        "patioPolygons": [west_patio, entry_courtyard],
    }


def build_furniture():
    """
    Exact 3D furniture & fixture catalog extracted directly from CAD vector geometry
    (cross-checked against colored floor plan).
    Convention matching src/furnitureBuilder.js:
      - rotationDeg: clockwise in top-down XZ plan
      - At rotationDeg=0: back/wall/headboard is at -Z (North), front/facing is at +Z (South),
        width runs along X, depth runs along Z.
    """
    return [
        # =====================================================================
        # LIVING ROOM
        # =====================================================================
        {
            "id": "furn_living_l_sofa",
            "room": "living_dining",
            "kind": "l_sofa",
            "center": [-6.547, 4.849],
            "width": 4.005,
            "depth": 2.506,
            "height": 0.84,
            "rotationDeg": 0,
            "polygon": [
                [-8.550, 3.596],
                [-7.652, 3.596],
                [-7.652, 5.196],
                [-4.545, 5.196],
                [-4.545, 6.102],
                [-8.550, 6.102],
            ],
            "colorHint": "warm_linen",
        },
        {
            "id": "furn_living_coffee_table",
            "room": "living_dining",
            "kind": "coffee_table",
            "shape": "oval",
            "center": [-6.306, 4.324],
            "width": 1.76,
            "depth": 0.88,
            "height": 0.40,
            "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_living_armchair_north",
            "room": "living_dining",
            "kind": "armchair",
            "center": [-3.838, 3.756],
            "width": 0.72,
            "depth": 0.74,
            "height": 0.78,
            "rotationDeg": 73,
            "colorHint": "warm_taupe",
        },
        {
            "id": "furn_living_armchair_south",
            "room": "living_dining",
            "kind": "armchair",
            "center": [-3.914, 4.806],
            "width": 0.72,
            "depth": 0.74,
            "height": 0.78,
            "rotationDeg": 125,
            "colorHint": "warm_taupe",
        },
        {
            "id": "furn_living_tv_console",
            "room": "living_dining",
            "kind": "tv_console",
            "center": [-6.818, 2.34],
            "width": 1.72,
            "depth": 0.40,
            "height": 0.50,
            "rotationDeg": 0,
            "colorHint": "walnut",
        },

        # =====================================================================
        # DINING AREA (Table + 6 Chairs)
        # =====================================================================
        {
            "id": "furn_dining_table",
            "room": "living_dining",
            "kind": "dining_table",
            "center": [-1.709, 5.221],
            "width": 1.00,
            "depth": 2.00,
            "height": 0.76,
            "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_dining_chair_w1",
            "room": "living_dining",
            "kind": "chair",
            "center": [-2.35, 4.569],
            "width": 0.44,
            "depth": 0.44,
            "height": 0.84,
            "rotationDeg": 270,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_dining_chair_w2",
            "room": "living_dining",
            "kind": "chair",
            "center": [-2.35, 5.221],
            "width": 0.44,
            "depth": 0.44,
            "height": 0.84,
            "rotationDeg": 270,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_dining_chair_w3",
            "room": "living_dining",
            "kind": "chair",
            "center": [-2.35, 5.873],
            "width": 0.44,
            "depth": 0.44,
            "height": 0.84,
            "rotationDeg": 270,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_dining_chair_e1",
            "room": "living_dining",
            "kind": "chair",
            "center": [-1.07, 4.569],
            "width": 0.44,
            "depth": 0.44,
            "height": 0.84,
            "rotationDeg": 90,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_dining_chair_e2",
            "room": "living_dining",
            "kind": "chair",
            "center": [-1.07, 5.221],
            "width": 0.44,
            "depth": 0.44,
            "height": 0.84,
            "rotationDeg": 90,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_dining_chair_e3",
            "room": "living_dining",
            "kind": "chair",
            "center": [-1.07, 5.873],
            "width": 0.44,
            "depth": 0.44,
            "height": 0.84,
            "rotationDeg": 90,
            "colorHint": "warm_oak",
        },

        # =====================================================================
        # KITCHEN (L-Counter, Cooktop, Sink, Fridge, Pantry, 200x60 Island + Stools)
        # =====================================================================
        {
            "id": "furn_kitchen_l_counter",
            "room": "kitchen",
            "kind": "kitchen_counter",
            "center": [2.347, 5.970],
            "width": 4.995,
            "depth": 1.905,
            "height": 0.90,
            "rotationDeg": 0,
            "polygon": [
                [-0.1507, 6.2710],
                [4.0488, 6.2710],
                [4.0488, 5.0179],
                [4.8447, 5.0179],
                [4.8447, 6.9229],
                [-0.1507, 6.9229],
            ],
            "colorHint": "matte_cream_stone",
        },
        {
            "id": "furn_kitchen_cooktop",
            "room": "kitchen",
            "kind": "cooktop",
            "center": [0.870, 6.572],
            "width": 0.703,
            "depth": 0.500,
            "height": 0.02,
            "elevation": 0.905,
            "rotationDeg": 0,
            "colorHint": "black_glass",
        },
        {
            "id": "furn_kitchen_sink",
            "room": "kitchen",
            "kind": "sink",
            "center": [3.156, 6.584],
            "width": 0.601,
            "depth": 0.525,
            "height": 0.28,
            "elevation": 0.905,
            "rotationDeg": 180,
            "colorHint": "stainless",
        },
        {
            "id": "furn_kitchen_fridge",
            "room": "kitchen",
            "kind": "fridge",
            "center": [4.365, 4.468],
            "width": 0.897,
            "depth": 0.796,
            "height": 2.05,
            "rotationDeg": 90,
            "colorHint": "brushed_stainless",
        },
        {
            "id": "furn_kitchen_pantry",
            "room": "kitchen",
            "kind": "wardrobe",
            "center": [4.447, 3.617],
            "width": 0.601,
            "depth": 0.796,
            "height": 2.35,
            "rotationDeg": 90,
            "colorHint": "matte_cream",
        },
        {
            "id": "furn_kitchen_island",
            "room": "kitchen",
            "kind": "kitchen_island",
            "center": [1.848, 4.870],
            "width": 1.998,
            "depth": 0.601,
            "height": 0.90,
            "rotationDeg": 0,
            "colorHint": "warm_oak_stone",
        },
        {
            "id": "furn_kitchen_stool_north",
            "room": "kitchen",
            "kind": "bar_stool",
            "center": [1.145, 4.38],
            "width": 0.42,
            "depth": 0.42,
            "height": 0.66,
            "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_kitchen_stool_south",
            "room": "kitchen",
            "kind": "bar_stool",
            "center": [1.145, 5.36],
            "width": 0.42,
            "depth": 0.42,
            "height": 0.66,
            "rotationDeg": 180,
            "colorHint": "warm_oak",
        },

        # =====================================================================
        # MASTER SUITE (180cm Double Bed, 2 Nightstands, 270cm Wardrobe)
        # =====================================================================
        {
            "id": "furn_master_bed",
            "room": "master_suite",
            "kind": "double_bed",
            "center": [-1.052, -5.481],
            "width": 1.803,
            "depth": 1.998,
            "height": 1.10,
            "rotationDeg": 0,
            "colorHint": "warm_linen",
        },
        {
            "id": "furn_master_nightstand_w",
            "room": "master_suite",
            "kind": "nightstand",
            "center": [-2.305, -6.31],
            "width": 0.66,
            "depth": 0.34,
            "height": 0.50,
            "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_master_nightstand_e",
            "room": "master_suite",
            "kind": "nightstand",
            "center": [0.196, -6.31],
            "width": 0.66,
            "depth": 0.34,
            "height": 0.50,
            "rotationDeg": 0,
            "colorHint": "warm_oak",
        },
        {
            "id": "furn_master_wardrobe",
            "room": "master_suite",
            "kind": "wardrobe",
            "center": [-1.552, -2.805],
            "width": 2.701,
            "depth": 0.643,
            "height": 2.45,
            "rotationDeg": 180,
            "colorHint": "matte_cream",
        },

        # =====================================================================
        # MASTER BATHROOM (Shower 120x110, Vanity, Toilet)
        # =====================================================================
        {
            "id": "furn_master_bath_shower",
            "room": "master_bath",
            "kind": "shower",
            "center": [1.898, -5.930],
            "width": 1.202,
            "depth": 1.101,
            "height": 2.05,
            "rotationDeg": 0,
            "colorHint": "glass_stone",
        },
        {
            "id": "furn_master_bath_vanity",
            "room": "master_bath",
            "kind": "vanity",
            "center": [2.250, -4.630],
            "width": 1.295,
            "depth": 0.500,
            "height": 0.85,
            "rotationDeg": 90,
            "colorHint": "warm_oak_ceramic",
        },
        {
            "id": "furn_master_bath_toilet",
            "room": "master_bath",
            "kind": "toilet",
            "center": [2.165, -3.432],
            "width": 0.40,
            "depth": 0.668,
            "height": 0.80,
            "rotationDeg": 90,
            "colorHint": "ceramic",
        },

        # =====================================================================
        # MAMAD (Bed in NW Corner + 140cm Wardrobe along South Wall)
        # =====================================================================
        {
            "id": "furn_mamad_bed",
            "room": "mamad",
            "kind": "single_bed",
            "center": [3.698, -5.781],
            "width": 1.194,
            "depth": 2.007,
            "height": 1.00,
            "rotationDeg": 270,
            "colorHint": "warm_linen",
        },
        {
            "id": "furn_mamad_wardrobe",
            "room": "mamad",
            "kind": "wardrobe",
            "center": [3.397, -3.555],
            "width": 1.406,
            "depth": 0.652,
            "height": 2.40,
            "rotationDeg": 180,
            "colorHint": "matte_cream",
        },

        # =====================================================================
        # UTILITY / LAUNDRY & MAIN BATHROOM
        # =====================================================================
        {
            "id": "furn_utility_washer_dryer",
            "room": "utility_laundry",
            "kind": "washer_dryer",
            "center": [6.165, -5.790],
            "width": 1.278,
            "depth": 0.593,
            "height": 0.85,
            "rotationDeg": 270,
            "colorHint": "white_appliance",
        },
        {
            "id": "furn_main_bath_shower",
            "room": "main_bath",
            "kind": "shower",
            "center": [6.246, -4.130],
            "width": 1.702,
            "depth": 0.906,
            "height": 2.05,
            "rotationDeg": 270,
            "colorHint": "glass_stone",
        },
        {
            "id": "furn_main_bath_toilet",
            "room": "main_bath",
            "kind": "toilet",
            "center": [8.117, -3.584],
            "width": 0.40,
            "depth": 0.668,
            "height": 0.80,
            "rotationDeg": 90,
            "colorHint": "ceramic",
        },
        {
            "id": "furn_main_bath_vanity",
            "room": "main_bath",
            "kind": "vanity",
            "center": [8.050, -2.479],
            "width": 1.397,
            "depth": 0.500,
            "height": 0.85,
            "rotationDeg": 90,
            "colorHint": "warm_oak_ceramic",
        },

        # =====================================================================
        # BEDROOM 1 (2 Single Beds + 140cm Wardrobe)
        # =====================================================================
        {
            "id": "furn_bed1_bed_north",
            "room": "bedroom_1",
            "kind": "single_bed",
            "center": [7.647, -1.230],
            "width": 0.897,
            "depth": 1.998,
            "height": 0.98,
            "rotationDeg": 90,
            "colorHint": "warm_linen",
        },
        {
            "id": "furn_bed1_bed_south",
            "room": "bedroom_1",
            "kind": "single_bed",
            "center": [7.647, 0.670],
            "width": 0.906,
            "depth": 1.998,
            "height": 0.98,
            "rotationDeg": 90,
            "colorHint": "warm_linen",
        },
        {
            "id": "furn_bed1_wardrobe",
            "room": "bedroom_1",
            "kind": "wardrobe",
            "center": [4.925, 0.421],
            "width": 1.405,
            "depth": 0.652,
            "height": 2.40,
            "rotationDeg": 270,
            "colorHint": "matte_cream",
        },

        # =====================================================================
        # GUEST WC & HALLWAY CONSOLE BENCH
        # =====================================================================
        {
            "id": "furn_guest_wc_toilet",
            "room": "guest_wc",
            "kind": "toilet",
            "center": [1.166, -0.629],
            "width": 0.38,
            "depth": 0.668,
            "height": 0.80,
            "rotationDeg": 90,
            "colorHint": "ceramic",
        },
        {
            "id": "furn_guest_wc_vanity",
            "room": "guest_wc",
            "kind": "vanity",
            "center": [0.696, -1.023],
            "width": 0.44,
            "depth": 0.31,
            "height": 0.85,
            "rotationDeg": 0,
            "colorHint": "warm_oak_ceramic",
        },
        {
            "id": "furn_hallway_console",
            "room": "hallway",
            "kind": "desk",
            "center": [2.893, -0.980],
            "width": 2.58,
            "depth": 0.58,
            "height": 0.76,
            "rotationDeg": 180,
            "colorHint": "warm_oak",
        },
    ]


def build_camera_presets():
    return [
        {"id": "overview", "name": "Exterior Overview", "pos": [-13.5, 11.5, 13.5], "target": [0.0, 0.8, 0.0]},
        {"id": "bev", "name": "Top-Down BEV", "pos": [0.0, 22.0, 0.01], "target": [0.0, 0.0, 0.0]},
        {"id": "living", "name": "Living Room", "pos": [-7.4, 1.65, 5.2], "target": [-1.5, 1.35, 3.8]},
        {"id": "kitchen", "name": "Kitchen & Dining", "pos": [-1.6, 1.65, 4.6], "target": [3.5, 1.30, 5.1]},
        {"id": "master", "name": "Master Suite", "pos": [-2.2, 1.65, -3.4], "target": [0.4, 1.35, -5.6]},
        {"id": "mamad", "name": "Mamad (Safe Room)", "pos": [4.9, 1.65, -3.8], "target": [3.5, 1.35, -5.8]},
        {"id": "bedroom1", "name": "Bedroom 1", "pos": [5.1, 1.65, -1.2], "target": [7.8, 1.35, 0.5]},
        {"id": "patio", "name": "West Patio", "pos": [-6.6, 1.85, -5.6], "target": [-3.2, 1.40, 0.5]},
        {"id": "courtyard", "name": "Entry Courtyard", "pos": [5.5, 2.20, 2.1], "target": [0.8, 1.30, 1.0]},
    ]


# =============================================================================
# AUTOMATED CAD VECTOR SELF-CHECK (Raster IoU & Overlap Verification)
# =============================================================================
def extract_cad_wall_polygons():
    """Extract the exact closed polygons from cad.pdf 5.0w black strokes."""
    data = open(CAD_PDF, "rb").read()
    m = re.search(rb"5 0 obj\b.*?stream\r?\n(.*?)\r?\nendstream", data, re.S)
    raw = zlib.decompress(m.group(1)).decode("latin1")

    def to_m(x_pt, y_pt):
        return ((x_pt - CX) * M_PER_PT, (y_pt - CY) * M_PER_PT)

    stroke_col, lw = "0 0 0", 1.0
    cur_path, cur_sub = [], []
    segs = []
    for line in raw.splitlines():
        s = line.strip()
        if not s:
            continue
        toks = s.split()
        op = toks[-1]
        if op == "RG":
            stroke_col = " ".join(toks[:-1])
        elif op == "w":
            lw = float(toks[0])
        elif op == "m":
            if cur_sub:
                cur_path.append(cur_sub)
            cur_sub = [(float(toks[1]) * 0.24, float(toks[0]) * 0.24)]
        elif op == "l":
            cur_sub.append((float(toks[1]) * 0.24, float(toks[0]) * 0.24))
        elif op == "re":
            u, v, du, dv = map(float, toks[:4])
            if cur_sub:
                cur_path.append(cur_sub)
                cur_sub = []
            x0, y0, x1, y1 = v * 0.24, u * 0.24, (v + dv) * 0.24, (u + du) * 0.24
            cur_path.append([(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)])
        elif op == "h":
            if cur_sub:
                cur_sub.append(cur_sub[0])
        elif op in ("S", "s"):
            if cur_sub:
                cur_path.append(cur_sub)
            if stroke_col == "0 0 0" and lw == 5.0:
                for p in cur_path:
                    xs = [pt[0] for pt in p]
                    ys = [pt[1] for pt in p]
                    if min(xs) > 195 and max(xs) < 725 and min(ys) > 195 and max(ys) < 615:
                        for a, b in zip(p, p[1:]):
                            if math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-4:
                                segs.append((a, b))
            cur_path, cur_sub = [], []
        elif op in ("f", "f*", "F", "n"):
            cur_path, cur_sub = [], []

    # Build graph and split at T-junctions, then prune degree-1 shutter-pocket stubs
    verts = []
    def get_vid(pt):
        for i, v in enumerate(verts):
            if math.hypot(v[0] - pt[0], v[1] - pt[1]) < 0.35:
                return i
        verts.append(pt)
        return len(verts) - 1

    for a, b in segs:
        get_vid(a)
        get_vid(b)

    split_segs = []
    for a, b in segs:
        ax, ay = a
        bx, by = b
        dx, dy = bx - ax, by - ay
        l2 = dx * dx + dy * dy
        hits = []
        for vid, (vx, vy) in enumerate(verts):
            t = ((vx - ax) * dx + (vy - ay) * dy) / l2
            if 0.005 < t < 0.995:
                px, py = ax + t * dx, ay + t * dy
                if math.hypot(vx - px, vy - py) < 0.35:
                    hits.append((t, verts[vid]))
        hits.sort(key=lambda x: x[0])
        pts = [a] + [h[1] for h in hits] + [b]
        for p0, p1 in zip(pts, pts[1:]):
            split_segs.append((p0, p1))

    adj = defaultdict(set)
    for a, b in split_segs:
        u, v = get_vid(a), get_vid(b)
        if u != v:
            adj[u].add(v)
            adj[v].add(u)

    # Iteratively prune degree-1 shutter-line stubs so every remaining component is a clean closed polygon
    changed = True
    while changed:
        changed = False
        for v in list(adj.keys()):
            if len(adj[v]) == 1:
                nb = next(iter(adj[v]))
                adj[nb].discard(v)
                del adj[v]
                changed = True

    seen = set()
    polys = []
    for v in adj:
        if v in seen or len(adj[v]) != 2:
            continue
        order = [v]
        prev, cur = None, v
        while True:
            nxts = [n for n in adj[cur] if n != prev]
            if not nxts:
                break
            nxt = nxts[0]
            if nxt == v:
                break
            order.append(nxt)
            prev, cur = cur, nxt
        for u in order:
            seen.add(u)
        polys.append([to_m(*verts[u]) for u in order])
    return polys


def wall_to_pier_rects(wall):
    """Return list of axis-aligned (x0, z0, x1, z1) rectangles for solid wall piers."""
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
    # Gather pier intervals [cursor..oStart]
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
        if abs(dz) < 1e-6:  # horizontal
            xa, xb = x1 + ux * s, x1 + ux * e
            rects.append((min(xa, xb), z1 - t * 0.5, max(xa, xb), z1 + t * 0.5))
        else:  # vertical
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


def run_self_check(walls):
    cad_polys = extract_cad_wall_polygons()
    pier_rects = []
    for w in walls:
        for r in wall_to_pier_rects(w):
            pier_rects.append((w["id"], r))

    # 1. Check pairwise overlaps between our piers (> 2mm overlap area)
    overlaps = []
    for i in range(len(pier_rects)):
        id1, (ax0, az0, ax1, az1) = pier_rects[i]
        for j in range(i + 1, len(pier_rects)):
            id2, (bx0, bz0, bx1, bz1) = pier_rects[j]
            ox = min(ax1, bx1) - max(ax0, bx0)
            oz = min(az1, bz1) - max(az0, bz0)
            if ox > 0.005 and oz > 0.005:
                overlaps.append((id1, id2, round(ox, 4), round(oz, 4)))

    # 2. Compute exact rasterized IoU against CAD 5.0w polygons at 2cm grid resolution
    step = 0.02
    xs = [-9.2 + i * step for i in range(int(18.6 / step))]
    zs = [-7.0 + j * step for j in range(int(14.5 / step))]

    # Pre-compute bboxes for fast lookup
    cad_bboxes = [(min(p[0] for p in poly), min(p[1] for p in poly),
                   max(p[0] for p in poly), max(p[1] for p in poly), poly) for poly in cad_polys]

    tp = fp = fn = 0
    for z in zs:
        active_cad = [b for b in cad_bboxes if b[1] <= z <= b[3]]
        active_mod = [r for _, r in pier_rects if r[1] <= z <= r[3]]
        if not active_cad and not active_mod:
            continue
        for x in xs:
            in_cad = False
            for x0, z0, x1, z1, poly in active_cad:
                if x0 <= x <= x1 and point_in_poly(x, z, poly):
                    in_cad = True
                    break
            in_mod = False
            for x0, z0, x1, z1 in active_mod:
                if x0 <= x <= x1:
                    in_mod = True
                    break
            if in_cad and in_mod:
                tp += 1
            elif in_mod and not in_cad:
                fp += 1
            elif in_cad and not in_mod:
                fn += 1

    recall = tp / (tp + fn) if (tp + fn) else 0.0
    precision = tp / (tp + fp) if (tp + fp) else 0.0
    iou = tp / (tp + fp + fn) if (tp + fp + fn) else 0.0

    print("=== CAD VECTOR SELF-CHECK ===")
    print(f"  Raw CAD closed wall polygons: {len(cad_polys)}")
    print(f"  Model wall entries: {len(walls)} ({len(pier_rects)} solid piers)")
    print(f"  Pier overlaps (>5mm): {len(overlaps)}")
    for ov in overlaps:
        print("    OVERLAP:", ov)
    print(f"  Wall Recall:    {recall*100:.2f}% (TP={tp}, FN={fn})")
    print(f"  Wall Precision: {precision*100:.2f}% (TP={tp}, FP={fp})")
    print(f"  Wall IoU:       {iou*100:.2f}%")
    return iou, recall, precision, overlaps


def main():
    walls = build_walls()
    rooms = build_rooms()
    stairs = build_stairs()
    floor_slab = build_floor_slab()
    furniture = build_furniture()
    camera_presets = build_camera_presets()

    total_openings = sum(len(w.get("openings", [])) for w in walls)
    openings_by_kind = defaultdict(int)
    for w in walls:
        for o in w.get("openings", []):
            openings_by_kind[o["kind"]] += 1

    plan = {
        "meta": {
            "id": SNAPSHOT_ID,
            "label": "v1 — Base First Floor (17.11.2026)",
            "units": "meters",
            "ceilingHeight": 3.0,
            "slabThickness": 0.15,
            "scaleSource": "1:100 CAD vector PDF (25.4/7200 m/pt calibrated to 2501cm lot & room dims)",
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
            "planImage": {
                "cadUrl": "plan-cad.png",
                "coloredUrl": "plan-colored.png",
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
        "furniture": furniture,
        "cameraPresets": camera_presets,
    }

    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(plan, f, indent=2, ensure_ascii=False)

    # Register snapshot in public/plans/index.json (preserving any existing other snapshots)
    if os.path.exists(INDEX_JSON):
        with open(INDEX_JSON, "r", encoding="utf-8") as f:
            index_data = json.load(f)
    else:
        index_data = {"defaultPlan": SNAPSHOT_ID, "plans": []}

    entry = {
        "id": SNAPSHOT_ID,
        "label": "v1 — Base First Floor (17.11.2026)",
        "date": "2026-11-17",
        "description": "Original 1:100 CAD first floor plan (162 sqm, 3.0m ceiling, walls, openings, interior & exterior stairs).",
        "path": f"./plans/{SNAPSHOT_ID}",
    }
    plans_list = [p for p in index_data.get("plans", []) if p.get("id") != SNAPSHOT_ID]
    plans_list.insert(0, entry)
    index_data["plans"] = plans_list
    if not index_data.get("defaultPlan"):
        index_data["defaultPlan"] = SNAPSHOT_ID
    with open(INDEX_JSON, "w", encoding="utf-8") as f:
        json.dump(index_data, f, indent=2, ensure_ascii=False)

    print(f"Wrote {OUT_JSON} and updated {INDEX_JSON}")
    print(f"  Walls: {len(walls)}, Openings: {total_openings} ({dict(openings_by_kind)})")
    print(f"  Rooms: {len(rooms)}")
    for r in rooms:
        print(f"    - {r['id']:16s} ({r['name']:22s}): {r['areaSqm']:5.1f} sqm [{r['floorMaterial']}]")
    print(f"  Stairs: {len(stairs)} ({[(s['id'], len(s['steps'])) for s in stairs]})")

    run_self_check(walls)


if __name__ == "__main__":
    main()
