#!/usr/bin/env python3
"""
Full Metric & Aspect-Ratio Skew Audit for Livne House 3D.
1. Verifies Surveyor ITM coordinates (1-4) from the official 1:250 Survey Map.
2. Checks X-scale vs Y-scale independently in CAD PDF & Colored PDF (scaleX / scaleY).
3. Audits every printed CAD dimension against exact 3D wall/parcel coordinates in house-plan.json.
"""

import json
import math
import os
import re
import zlib

PROJECT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d"
PLAN_JSON = os.path.join(PROJECT_DIR, "public/plans/v1-base-floor1/house-plan.json")
CAD_PDF = "/Users/amirlivne/.gemini/antigravity/brain/a2c733e7-01b1-4264-9d90-b29a40a45005/scratch/pdfs/cad.pdf"
COLORED_PDF = "/Users/amirlivne/.gemini/antigravity/brain/a2c733e7-01b1-4264-9d90-b29a40a45005/scratch/pdfs/colored.pdf"

# Official 1:250 Survey Map ITM (EPSG:2039) parcel corners (1-09-26, 2005/12)
SURVEY_ITM = {
    "SW (1)": (209315.5954, 763577.1261),
    "NW (2)": (209321.0662, 763596.3637),
    "NE (3)": (209345.0753, 763589.3735),
    "SE (4)": (209339.5886, 763570.1406),
}


def dist(a, b):
    return math.hypot(b[0] - a[0], b[1] - a[1])


def check_survey_itm():
    p1, p2, p3, p4 = SURVEY_ITM["SW (1)"], SURVEY_ITM["NW (2)"], SURVEY_ITM["NE (3)"], SURVEY_ITM["SE (4)"]
    eN = dist(p2, p3)
    eE = dist(p3, p4)
    eS = dist(p4, p1)
    eW = dist(p1, p2)
    # Shoelace area
    pts = [p2, p3, p4, p1]
    area = abs(sum(pts[i][0] * pts[(i + 1) % 4][1] - pts[(i + 1) % 4][0] * pts[i][1] for i in range(4))) * 0.5
    # Bearing of West edge (SW -> NW) = Plan-Up (-Z) direction in True North azimuth (CW from N)
    # In ITM (E, N): azimuth CW from North = atan2(dE, dN)
    az_plan_up = math.degrees(math.atan2(p2[0] - p1[0], p2[1] - p1[1]))
    # North edge (NW -> NE) = Plan-Right (+X) direction:
    az_plan_right = math.degrees(math.atan2(p3[0] - p2[0], p3[1] - p2[1]))
    # Note: if Plan-Up (-Z) points at azimuth +15.88° (NNE), then True North is -15.88° CCW from Plan-Up!
    # Wait: let's check both edges!
    north_from_west = -az_plan_up
    north_from_north = -(az_plan_right - 90.0)
    corner_angle_nw = az_plan_right - az_plan_up

    print("=== 1. OFFICIAL 1:250 SURVEY MAP ITM AUDIT ===")
    print(f"  Edges: N={eN:.4f}m, E={eE:.4f}m, S={eS:.4f}m, W={eW:.4f}m")
    print(f"  Area:  {area:.4f} sqm (legal: 500.00 sqm)")
    print(f"  NW corner interior angle: {corner_angle_nw:.4f} deg (90.00 deg = orthogonal)")
    print(f"  True North CW from Plan-Up (-Z): via N-edge={north_from_north:.4f} deg, via W-edge={north_from_west:.4f} deg")


def check_pdf_skew():
    print("\n=== 2. PDF STREAM X/Y ASPECT SKEW CHECK ===")
    cad_data = open(CAD_PDF, "rb").read()
    m = re.search(rb"5 0 obj\b.*?stream\r?\n(.*?)\r?\nendstream", cad_data, re.S)
    cad_raw = zlib.decompress(m.group(1)).decode("latin1")
    cad_cms = [l.strip() for l in cad_raw.splitlines() if l.strip().endswith(" cm")]
    print("  CAD PDF cm transforms:", cad_cms)

    col_data = open(COLORED_PDF, "rb").read()
    mc = re.search(rb"3 0 obj\b.*?stream\r?\n(.*?)\r?\nendstream", col_data, re.S)
    col_raw = zlib.decompress(mc.group(1)).decode("latin1")
    col_cms = sorted(set(re.findall(r"[-0-9.]+\s+[-0-9.]+\s+[-0-9.]+\s+[-0-9.]+\s+[-0-9.]+\s+[-0-9.]+\s+cm", col_raw)))
    print("  Colored PDF distinct cm transforms:", col_cms[:5])


def wall_bounds(plan):
    """Map wall id -> (x0, z0, x1, z1) of full wall bounding box."""
    wb = {}
    for w in plan["walls"]:
        if "polygon" in w:
            xs = [p[0] for p in w["polygon"]]
            zs = [p[1] for p in w["polygon"]]
            wb[w["id"]] = (min(xs), min(zs), max(xs), max(zs))
        else:
            x1, z1 = w["start"]
            x2, z2 = w["end"]
            t = w["thickness"]
            if abs(z2 - z1) < 1e-6:
                wb[w["id"]] = (min(x1, x2), z1 - t * 0.5, max(x1, x2), z1 + t * 0.5)
            else:
                wb[w["id"]] = (x1 - t * 0.5, min(z1, z2), x1 + t * 0.5, max(z1, z2))
    return wb


def check_house_plan_metrics():
    plan = json.load(open(PLAN_JSON, encoding="utf-8"))
    wb = wall_bounds(plan)
    parcel = plan["meta"]["site"]["cadParcelPolygon"]
    stairs = {s["id"]: s for s in plan["stairs"]}
    furn = {f["id"]: f for f in plan["furniture"]}

    # Helper to measure exact interior span between wall faces
    def x_span(w_left, w_right, left_face="max", right_face="min"):
        a = wb[w_left][2 if left_face == "max" else 0]
        b = wb[w_right][0 if right_face == "min" else 2]
        return (b - a) * 100.0

    def z_span(w_top, w_bot, top_face="max", bot_face="min"):
        a = wb[w_top][3 if top_face == "max" else 1]
        b = wb[w_bot][1 if bot_face == "min" else 3]
        return (b - a) * 100.0

    # Stair bounds
    int_steps = stairs["interior_stairs"]["steps"]
    st_x0 = min(p[0] for s in int_steps[:11] for p in s["polygon"])
    st_x1 = max(p[0] for s in int_steps[:11] for p in s["polygon"])
    st_z0 = min(p[1] for s in int_steps for p in s["polygon"])
    st_z1 = max(p[1] for s in int_steps for p in s["polygon"])

    checks = [
        # (Label, Axis, Printed_cm, Model_cm)
        ("Parcel North edge",       "X", 2501.0, dist(parcel[0], parcel[1]) * 100.0),
        ("Parcel South edge",       "X", 2500.0, dist(parcel[3], parcel[2]) * 100.0),
        ("Parcel West edge",        "Z", 2000.0, dist(parcel[0], parcel[3]) * 100.0),
        ("Parcel East edge",        "Z", 2000.0, dist(parcel[1], parcel[2]) * 100.0),
        ("West Patio width",        "X",  450.0, (wb["w_master_west"][0] - wb["col_patio_nw"][0]) * 100.0),
        ("West Patio depth",        "Z",  850.0, (wb["w_living_north"][1] - wb["col_patio_nw"][1]) * 100.0),
        ("Living Room width",       "X",  565.0, x_span("w_living_west", "w_dining_sw_pier", "max", "max")),
        ("Living Room depth",       "Z",  410.0, z_span("w_living_north", "w_living_south")),
        ("Dining Area width",       "X",  260.0, x_span("w_dining_sw_pier", "w_kitchen_sw_corner", "max", "min")),
        ("Dining Area depth",       "Z",  410.0, z_span("w_living_north", "w_living_south")),
        ("Dining South pier depth", "Z",   40.0, (wb["w_dining_south"][3] - wb["w_dining_south"][1]) * 100.0),
        ("Dining pier recess",      "Z",   30.0, (wb["w_dining_south"][1] - wb["w_living_south"][1]) * 100.0),
        ("Kitchen width",           "X",  525.0, (wb["w_kitchen_east"][0] - wb["w_kitchen_sw_corner"][0]) * 100.0),
        ("Kitchen depth",           "Z",  360.0, z_span("w_kitchen_north", "w_kitchen_south")),
        ("Kitchen Island length",   "X",  200.0, furn["furn_kitchen_island"]["width"] * 100.0),
        ("Kitchen Island depth",    "Z",   60.0, furn["furn_kitchen_island"]["depth"] * 100.0),
        ("Master Bedroom width",    "X",  370.0, x_span("w_master_west", "w_master_bath_west")),
        ("Master Bedroom depth",    "Z",  400.0, z_span("w_master_north", "w_master_south")),
        ("Master Bed width",        "X",  180.0, furn["furn_master_bed"]["width"] * 100.0),
        ("Master Bath shower D",    "Z",  110.0, z_span("w_master_north", "w_master_shower_div")),
        ("Master Bath middle D",    "Z",  130.0, z_span("w_master_shower_div", "w_master_wc_div")),
        ("Master Bath WC D",        "Z",   90.0, z_span("w_master_wc_div", "w_master_bath_south")),
        ("Master Bath width",       "X",  170.0, (wb["w_mamad_west"][0] - wb["w_master_bath_west"][0]) * 100.0),
        ("Mamad width",             "X",  290.0, x_span("w_mamad_west", "w_mamad_east")),
        ("Mamad depth",             "Z",  315.0, z_span("w_mamad_north", "w_mamad_south")),
        ("Utility width",           "X",  185.0, x_span("w_mamad_east", "w_ext_stairs_west")),
        ("Utility depth",           "Z",  140.0, z_span("w_utility_north", "w_utility_bath_div")),
        ("Main Bath tub width",     "X",   90.0, (wb["w_bathtub_east_stub"][2] - wb["w_mamad_east"][2]) * 100.0),
        ("Main Bath east corr W",   "X",   95.0, (wb["w_ext_stairs_west"][0] - wb["w_bathtub_east_stub"][2]) * 100.0),
        ("Main Bath depth",         "Z",  320.0, z_span("w_utility_bath_div", "w_bed1_north")),
        ("Main Bath lower width",   "X",  250.0, (wb["w_main_bath_east_thick"][0] - wb["w_mamad_east"][2]) * 100.0),
        ("Bedroom 1 width",         "X",  405.0, x_span("w_bed1_west_int", "w_bed1_east")),
        ("Bedroom 1 depth",         "Z",  280.0, z_span("w_bed1_north", "w_bed1_south")),
        ("Hallway depth",           "Z",  235.0, (wb["w_hallway_courtyard"][1] - wb["w_mamad_south"][3]) * 100.0),
        ("Entry Courtyard width",   "X",  350.0, (wb["w_bed1_west_ext"][0] - wb["w_main_entrance"][2]) * 100.0),
        ("Entry Courtyard depth",   "Z",  340.0, (wb["w_kitchen_north"][1] - wb["w_hallway_courtyard"][3]) * 100.0),
        ("Foyer width (stairs-ent)","X",  260.0, (wb["w_main_entrance"][0] - st_x1) * 100.0),
        ("Stair flight width",      "X",  100.0, (st_x1 - st_x0) * 100.0),
        ("Stairway total run",      "Z",  450.0, (st_z1 - wb["w_master_south"][1]) * 100.0),
    ]

    print("\n=== 3. FULL ROOM & PARCEL METRIC AUDIT (39 PRINTED CAD DIMENSIONS) ===")
    print(f"  {'Measurement':28s} | Axis | Printed | Model   | Delta  | Ratio")
    print("  " + "-" * 72)
    x_ratios, z_ratios = [], []
    max_abs_err = 0.0
    for label, axis, printed, model in checks:
        delta = model - printed
        ratio = model / printed
        max_abs_err = max(max_abs_err, abs(delta))
        if axis == "X":
            x_ratios.append(ratio)
        else:
            z_ratios.append(ratio)
        flag = "  <-- CHECK" if abs(delta) > 1.5 else ""
        print(f"  {label:28s} |  {axis}   | {printed:7.1f} | {model:7.2f} | {delta:+6.2f} | {ratio:.5f}{flag}")

    mean_x = sum(x_ratios) / len(x_ratios)
    mean_z = sum(z_ratios) / len(z_ratios)
    print("  " + "-" * 72)
    print(f"  Mean X ratio: {mean_x:.6f} ({len(x_ratios)} dims)")
    print(f"  Mean Z ratio: {mean_z:.6f} ({len(z_ratios)} dims)")
    print(f"  Aspect ratio skew (scaleX / scaleY): {mean_x / mean_z:.6f} ({(mean_x/mean_z - 1)*100:+.4f}%)")
    print(f"  Max absolute error across all {len(checks)} dimensions: {max_abs_err:.2f} cm")

    # Also check planImage px/m symmetry
    pi = plan["meta"]["planImage"]
    px_per_m_x = pi["pixelWidth"] / pi["widthMeters"]
    px_per_m_z = pi["pixelHeight"] / pi["heightMeters"]
    print(f"\n  Current planImage: {pi['pixelWidth']}x{pi['pixelHeight']} px, {pi['widthMeters']}x{pi['heightMeters']} m")
    print(f"  px/m X = {px_per_m_x:.4f}, px/m Z = {px_per_m_z:.4f}, aspect skew = {px_per_m_x/px_per_m_z:.6f}")


if __name__ == "__main__":
    check_survey_itm()
    check_pdf_skew()
    check_house_plan_metrics()
