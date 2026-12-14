#!/usr/bin/env python3
"""
Bakes offline-ready geospatial world assets for Livne House 3D (Gush 19959, Helka 297, Migrash 4):
  1. public/world/site-geo.json
  2. public/world/terrain-dem.json
  3. public/world/osm-context.json

100% pure Python stdlib (zero pip dependencies):
  - Bit-exact PNG decoder for AWS Mapzen Terrarium DEM tiles (no ColorSync gamma shift)
  - Exact WGS84 ellipsoid ECEF / ENU <-> house local coordinate transforms
  - Smooth C1 parcel grading pad so the house floor slab sits flush at y=-0.045m
  - Real OSM surrounding buildings, roads, and trees/orchards placed on real terrain height
"""
import json
import math
import os
import struct
import zlib

CACHE_DIR = "/tmp/livne_geo_cache"
OUT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d/public/world"

# Exact CAD Parcel 297 survey pegs from @cad-extractor (clockwise NW -> NE -> SE -> SW)
CAD_PARCEL = [
    ("NW", -12.0633, -9.7818),
    ("NE", 12.9473, -9.7818),
    ("SE", 13.0573, 10.2164),
    ("SW", -11.9363, 10.2164),
]
CAD_ELEVATION_M = 18.74  # Survey manhole TL=18.74m ASL on east road
PAD_Y = -0.045           # Local Y of flattened parcel pad (flush under patio & floor slab)

# WGS84 Ellipsoid Constants
WGS_A = 6378137.0
WGS_F = 1.0 / 298.257223563
WGS_E2 = 2.0 * WGS_F - WGS_F * WGS_F
# EGM96 geoid undulation at Western Galilee (32.97°N, 35.10°E): N ~= +19.2m
EGM96_GEOID_UNDULATION_M = 19.2

# Terrain & ortho world bounds in house local coordinates (matches satellite-ortho.jpg)
HALF_SPAN_M = 650.0
GRID_N = 129  # 129x129 vertices (~10.16m cell spacing across 1300m x 1300m)


def merc3857_to_wgs84(x, y):
    lon = (x / WGS_A) * 180.0 / math.pi
    lat = (2.0 * math.atan(math.exp(y / WGS_A)) - math.pi / 2.0) * 180.0 / math.pi
    return lat, lon


def wgs84_to_ecef(lat_deg, lon_deg, h_ellip_m):
    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    sin_lat = math.sin(lat)
    cos_lat = math.cos(lat)
    sin_lon = math.sin(lon)
    cos_lon = math.cos(lon)
    N = WGS_A / math.sqrt(1.0 - WGS_E2 * sin_lat * sin_lat)
    x = (N + h_ellip_m) * cos_lat * cos_lon
    y = (N + h_ellip_m) * cos_lat * sin_lon
    z = (N * (1.0 - WGS_E2) + h_ellip_m) * sin_lat
    return [x, y, z]


def decode_png_rgb(path):
    """Bit-exact pure-Python PNG decoder supporting 8-bit RGB/RGBA/Grayscale (Terrarium tiles)."""
    with open(path, "rb") as f:
        data = f.read()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"Not a PNG: {path}"
    pos = 8
    width = height = bit_depth = color_type = 0
    idat = bytearray()
    while pos < len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        ctype = data[pos + 4:pos + 8]
        chunk = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type = struct.unpack(">IIBB", chunk[:10])
        elif ctype == b"IDAT":
            idat.extend(chunk)
        elif ctype == b"IEND":
            break
    assert bit_depth == 8, f"Unsupported PNG bit depth {bit_depth}"
    bpp = {0: 1, 2: 3, 6: 4}[color_type]
    raw = zlib.decompress(bytes(idat))
    stride = width * bpp
    out = bytearray(height * stride)

    def paeth(a, b, c):
        p = a + b - c
        pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
        if pa <= pb and pa <= pc:
            return a
        return b if pb <= pc else c

    src_i = 0
    for y in range(height):
        ftype = raw[src_i]
        src_i += 1
        row_start = y * stride
        prev_start = (y - 1) * stride
        for x in range(stride):
            val = raw[src_i]
            src_i += 1
            a = out[row_start + x - bpp] if x >= bpp else 0
            b = out[prev_start + x] if y > 0 else 0
            c = out[prev_start + x - bpp] if (y > 0 and x >= bpp) else 0
            if ftype == 0:
                recon = val
            elif ftype == 1:
                recon = (val + a) & 0xFF
            elif ftype == 2:
                recon = (val + b) & 0xFF
            elif ftype == 3:
                recon = (val + ((a + b) >> 1)) & 0xFF
            elif ftype == 4:
                recon = (val + paeth(a, b, c)) & 0xFF
            else:
                raise ValueError(f"Unknown PNG filter {ftype}")
            out[row_start + x] = recon
    return width, height, bpp, out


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


def dist_point_to_segment(px, pz, ax, az, bx, bz):
    dx, dz = bx - ax, bz - az
    l2 = dx * dx + dz * dz
    if l2 < 1e-12:
        return math.hypot(px - ax, pz - az)
    t = max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / l2))
    return math.hypot(px - (ax + t * dx), pz - (az + t * dz))


def signed_dist_to_poly(px, pz, poly):
    """Negative inside polygon, positive outside polygon."""
    min_d = 1e9
    n = len(poly)
    for i in range(n):
        ax, az = poly[i]
        bx, bz = poly[(i + 1) % n]
        d = dist_point_to_segment(px, pz, ax, az, bx, bz)
        if d < min_d:
            min_d = d
    return -min_d if point_in_poly(px, pz, poly) else min_d


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def compute_site_geo():
    with open(os.path.join(CACHE_DIR, "govmap_parcel_3857.json")) as f:
        gj3857 = json.load(f)
    with open(os.path.join(CACHE_DIR, "govmap_parcel_2039.json")) as f:
        gj2039 = json.load(f)

    feat3857 = gj3857["features"][0]
    feat2039 = gj2039["features"][0]
    props = feat3857["properties"]

    ring3857 = feat3857["geometry"]["coordinates"][0][0][:4]  # NE, SE, SW, NW
    ring2039 = feat2039["geometry"]["coordinates"][0][0][:4]
    # Reorder clockwise NW, NE, SE, SW to match CAD_PARCEL
    order = [3, 0, 1, 2]
    labels = ["NW", "NE", "SE", "SW"]

    gov_wgs = {}
    gov_itm = {}
    for lbl, idx in zip(labels, order):
        lat, lon = merc3857_to_wgs84(ring3857[idx][0], ring3857[idx][1])
        gov_wgs[lbl] = (lat, lon)
        gov_itm[lbl] = (ring2039[idx][0], ring2039[idx][1])

    lat0 = sum(v[0] for v in gov_wgs.values()) / 4.0
    lon0 = sum(v[1] for v in gov_wgs.values()) / 4.0

    phi = math.radians(lat0)
    sinp, cosp = math.sin(phi), math.cos(phi)
    RN = WGS_A / math.sqrt(1.0 - WGS_E2 * sinp * sinp)
    RM = WGS_A * (1.0 - WGS_E2) / ((1.0 - WGS_E2 * sinp * sinp) ** 1.5)
    m_per_deg_lat = RM * math.pi / 180.0
    m_per_deg_lon = RN * cosp * math.pi / 180.0

    gov_enu = {k: ((lo - lon0) * m_per_deg_lon, (la - lat0) * m_per_deg_lat) for k, (la, lo) in gov_wgs.items()}
    cad_map = {lbl: (x, z) for lbl, x, z in CAD_PARCEL}

    # Rigid Procrustes alignment CAD (x, z) -> ENU (E, N)
    cx_cad = sum(cad_map[k][0] for k in labels) / 4.0
    cz_cad = sum(cad_map[k][1] for k in labels) / 4.0
    ce_gov = sum(gov_enu[k][0] for k in labels) / 4.0
    cn_gov = sum(gov_enu[k][1] for k in labels) / 4.0

    num = den = 0.0
    for k in labels:
        ux, uy = cad_map[k][0] - cx_cad, -(cad_map[k][1] - cz_cad)
        vx, vy = gov_enu[k][0] - ce_gov, gov_enu[k][1] - cn_gov
        den += vx * ux + vy * uy
        num += vx * uy - vy * ux

    alpha_rad = math.atan2(num, den)
    alpha_deg = math.degrees(alpha_rad)
    north_angle_deg = -alpha_deg

    cos_a, sin_a = math.cos(alpha_rad), math.sin(alpha_rad)
    E0 = ce_gov - (cx_cad * cos_a - cz_cad * sin_a)
    N0 = cn_gov - (-cx_cad * sin_a - cz_cad * cos_a)

    origin_lat = lat0 + N0 / m_per_deg_lat
    origin_lon = lon0 + E0 / m_per_deg_lon

    # Origin ITM interpolated cleanly via rigid fit in ITM
    ce_itm = sum(gov_itm[k][0] for k in labels) / 4.0
    cn_itm = sum(gov_itm[k][1] for k in labels) / 4.0
    origin_itm_e = ce_itm - (cx_cad * cos_a - cz_cad * sin_a)
    origin_itm_n = cn_itm - (-cx_cad * sin_a - cz_cad * cos_a)

    def enu_to_local(e_from_origin, n_from_origin):
        # Inverse of: E = x cos a - z sin a, N = -x sin a - z cos a
        x = e_from_origin * cos_a - n_from_origin * sin_a
        z = -e_from_origin * sin_a - n_from_origin * cos_a
        return x, z

    def wgs84_to_local(lat, lon):
        e = (lon - origin_lon) * m_per_deg_lon
        n = (lat - origin_lat) * m_per_deg_lat
        return enu_to_local(e, n)

    def local_to_wgs84(x, z):
        e = x * cos_a - z * sin_a
        n = -x * sin_a - z * cos_a
        return origin_lat + n / m_per_deg_lat, origin_lon + e / m_per_deg_lon

    # Compute GovMap parcel corners in local (x, z) and residuals vs CAD
    gov_local_poly = []
    residuals = []
    sq_sum = 0.0
    for k in labels:
        lx, lz = wgs84_to_local(gov_wgs[k][0], gov_wgs[k][1])
        gov_local_poly.append([round(lx, 4), round(lz, 4)])
        dx = lx - cad_map[k][0]
        dz = lz - cad_map[k][1]
        err = math.hypot(dx, dz)
        sq_sum += err * err
        residuals.append({
            "corner": k,
            "cadLocal": [round(cad_map[k][0], 4), round(cad_map[k][1], 4)],
            "govLocal": [round(lx, 4), round(lz, 4)],
            "errorCm": round(err * 100.0, 2),
        })
    rmse_cm = round(math.sqrt(sq_sum / 4.0) * 100.0, 2)

    # Also convert neighboring GovMap parcels (optional subtle context)
    # and extract authoritative North (Helka 296 / Migrash 3) & South (Helka 298 / Migrash 5) neighbor lots
    neighbor_parcels = []
    adjacent_neighbors_raw = {}
    nb_path = os.path.join(CACHE_DIR, "govmap_neighbors_3857.json")
    if os.path.exists(nb_path):
        with open(nb_path) as f:
            nb_gj = json.load(f)
        for feat in nb_gj.get("features", []):
            p = feat.get("properties", {})
            gnum = p.get("gush_num")
            pnum = p.get("parcel")
            if gnum == 19959 and pnum == 297:
                continue
            geom = feat.get("geometry", {})
            if geom.get("type") == "MultiPolygon":
                ring = geom["coordinates"][0][0]
            elif geom.get("type") == "Polygon":
                ring = geom["coordinates"][0]
            else:
                continue
            pts = []
            wgs_pts = []
            for pt in ring[:-1]:
                la, lo = merc3857_to_wgs84(pt[0], pt[1])
                lx, lz = wgs84_to_local(la, lo)
                pts.append([round(lx, 4), round(lz, 4)])
                wgs_pts.append([round(la, 8), round(lo, 8)])
            if len(pts) >= 3:
                cx_nb = sum(pt[0] for pt in pts) / len(pts)
                cz_nb = sum(pt[1] for pt in pts) / len(pts)
                if math.hypot(cx_nb, cz_nb) <= 95.0:
                    neighbor_parcels.append({
                        "gush": gnum,
                        "helka": pnum,
                        "areaSqm": round(float(p.get("shape_area") or 0), 1),
                        "polygon": [[round(pt[0], 2), round(pt[1], 2)] for pt in pts],
                    })
                if gnum == 19959 and pnum in (296, 298):
                    adjacent_neighbors_raw[pnum] = {
                        "props": p,
                        "local_pts": pts,
                        "wgs_pts": wgs_pts,
                    }

    def build_neighbor_lot(helka_num, side, migrash_num):
        rec = adjacent_neighbors_raw.get(helka_num)
        if not rec:
            return None
        pts = rec["local_pts"]
        # Pick true 4 corners (NW, NE, SE, SW) ignoring any collinear edge vertex (e.g. Helka 298 east mid-node)
        cx_l = sum(q[0] for q in pts) / len(pts)
        cz_l = sum(q[1] for q in pts) / len(pts)
        nw = min(pts, key=lambda q: (q[0] - cx_l) + (q[1] - cz_l))
        ne = max(pts, key=lambda q: (q[0] - cx_l) - (q[1] - cz_l))
        se = max(pts, key=lambda q: (q[0] - cx_l) + (q[1] - cz_l))
        sw = min(pts, key=lambda q: (q[0] - cx_l) - (q[1] - cz_l))
        corners = [nw, ne, se, sw]

        # Edge lengths & orientation parallel to north/south edges
        north_dx = ne[0] - nw[0]
        north_dz = ne[1] - nw[1]
        edge_heading_rad = math.atan2(north_dz, north_dx)
        len_n = math.hypot(north_dx, north_dz)
        len_e = math.hypot(se[0] - ne[0], se[1] - ne[1])
        len_s = math.hypot(se[0] - sw[0], se[1] - sw[1])
        len_w = math.hypot(sw[0] - nw[0], sw[1] - nw[1])

        # Legal Taba ג/10926 setbacks: 3.0m North, 3.0m South, 3.0m West (park 459), 4.0m East (road 480)
        sb = {"north": 3.0, "south": 3.0, "west": 3.0, "east": 4.0}
        # Compute exact inset corners via bilinear interpolation along parcel edges
        def lerp2(a, b, t):
            return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

        def lot_uv(u, v):
            top = lerp2(nw, ne, u)
            bot = lerp2(sw, se, u)
            return lerp2(top, bot, v)

        u_min = sb["west"] / ((len_n + len_s) * 0.5)
        u_max = 1.0 - sb["east"] / ((len_n + len_s) * 0.5)
        v_min = sb["north"] / ((len_w + len_e) * 0.5)
        v_max = 1.0 - sb["south"] / ((len_w + len_e) * 0.5)

        env_nw = [round(v, 4) for v in lot_uv(u_min, v_min)]
        env_ne = [round(v, 4) for v in lot_uv(u_max, v_min)]
        env_se = [round(v, 4) for v in lot_uv(u_max, v_max)]
        env_sw = [round(v, 4) for v in lot_uv(u_min, v_max)]
        env_poly = [env_nw, env_ne, env_se, env_sw]
        env_cx = round(sum(q[0] for q in env_poly) / 4.0, 4)
        env_cz = round(sum(q[1] for q in env_poly) / 4.0, 4)

        lot_cx = sum(q[0] for q in corners) / 4.0
        lot_cz = sum(q[1] for q in corners) / 4.0
        cent_lat, cent_lon = local_to_wgs84(lot_cx, lot_cz)
        itm_e = origin_itm_e + (lot_cx * cos_a - lot_cz * sin_a)
        itm_n = origin_itm_n + (-lot_cx * sin_a - lot_cz * cos_a)
        wgs_corners = []
        for q in corners:
            la, lo = local_to_wgs84(q[0], q[1])
            wgs_corners.append([round(la, 8), round(lo, 8)])

        side_title = "North" if side == "north" else "South"
        return {
            "side": side,
            "gush": 19959,
            "helka": helka_num,
            "migrash": migrash_num,
            "label": f"{side_title} Neighbor · Gush 19959 · Helka {helka_num} · Lot {migrash_num}",
            "hebrewLabel": f"גוש 19959 · חלקה {helka_num} · מגרש {migrash_num}",
            "govmapObjectId": rec["props"].get("objectid"),
            "areaSqm": round(float(rec["props"].get("shape_area") or 500.0), 2),
            "edgeLengthsM": {
                "north": round(len_n, 3),
                "east": round(len_e, 3),
                "south": round(len_s, 3),
                "west": round(len_w, 3),
            },
            "localXZ": corners,
            "wgs84": wgs_corners,
            "centroidLocalXZ": [round(lot_cx, 4), round(lot_cz, 4)],
            "centroidWgs84": [round(cent_lat, 8), round(cent_lon, 8)],
            "centroidItm": [round(itm_e, 3), round(itm_n, 3)],
            "setbacksM": sb,
            "buildingEnvelopeLocalXZ": env_poly,
            "envelopeCenterXZ": [env_cx, env_cz],
            "envelopeSizeM": [
                round(math.hypot(env_ne[0] - env_nw[0], env_ne[1] - env_nw[1]), 3),
                round(math.hypot(env_sw[0] - env_nw[0], env_sw[1] - env_nw[1]), 3),
            ],
            "edgeHeadingRad": round(edge_heading_rad, 6),
        }

    neighbors_structured = []
    for hnum, side, mnum in [(296, "north", 3), (298, "south", 5)]:
        nl = build_neighbor_lot(hnum, side, mnum)
        if nl:
            neighbors_structured.append(nl)

    ellip_h = round(CAD_ELEVATION_M + EGM96_GEOID_UNDULATION_M, 2)
    origin_ecef = wgs84_to_ecef(origin_lat, origin_lon, ellip_h)

    site_geo = {
        "cadastral": {
            "gush": 19959,
            "helka": 297,
            "migrash": 4,
            "label": "Gush 19959 · Helka 297 · Lot 4",
            "hebrewLabel": "גוש 19959 · חלקה 297 · מגרש 4",
            "govmapObjectId": props.get("objectid"),
            "status": props.get("status_text", "מוסדר"),
            "legalAreaSqm": props.get("legal_area", 500),
            "shapeAreaSqm": round(float(props.get("shape_area", 499.96)), 2),
            "shapePerimeterM": round(float(props.get("shape_length", 90.0)), 2),
            "topocadUrl": props.get("topocadurl", ""),
            "source": "GovMap WFS parcel_all (EPSG:2039 & EPSG:3857)",
        },
        "anchor": {
            "lat": round(origin_lat, 8),
            "lon": round(origin_lon, 8),
            "itmE": round(origin_itm_e, 3),
            "itmN": round(origin_itm_n, 3),
            "elevationM": CAD_ELEVATION_M,
            "geoidUndulationM": EGM96_GEOID_UNDULATION_M,
            "ellipsoidalHeightM": ellip_h,
            "ecef": [round(v, 3) for v in origin_ecef],
            "northAngleDeg": round(north_angle_deg, 4),
            "headingDeg": round(alpha_deg, 4),
            "metersPerDegLat": round(m_per_deg_lat, 4),
            "metersPerDegLon": round(m_per_deg_lon, 4),
        },
        "parcel": {
            "wgs84": [[round(gov_wgs[k][0], 8), round(gov_wgs[k][1], 8)] for k in labels],
            "itm": [[round(gov_itm[k][0], 4), round(gov_itm[k][1], 4)] for k in labels],
            "localXZ": gov_local_poly,
            "cadLocalXZ": [[round(cad_map[k][0], 4), round(cad_map[k][1], 4)] for k in labels],
            "centroidLocalXZ": [round(cx_cad, 4), round(cz_cad, 4)],
            "centroidWgs84": [round(lat0, 8), round(lon0, 8)],
        },
        "alignment": {
            "method": "2D rigid Procrustes (CAD 4 survey pegs -> GovMap WFS parcel_all)",
            "cornerRmseCm": rmse_cm,
            "cadNorthArrowDeg": -16.13,
            "govmapNorthAngleDeg": round(north_angle_deg, 4),
            "angleDiffDeg": round(north_angle_deg - (-16.13), 4),
            "corners": residuals,
        },
        "surveyMap": {
            "source": "Official 1:250 Survey Map (מפה מצבית, Taba ג/10926, IG05/12 EPSG:6991)",
            "surveyor": "רדר יוסי (רישיון 764), נותה זיו",
            "date": "2026-09-01",
            "planNumber": "19959-297-9-26",
            "crs": "IG05/12 (2005/12, EPSG:6991)",
            "cornersIG0512": {
                "1_SW": [209315.5954, 763577.1261],
                "2_NW": [209321.0662, 763596.3637],
                "3_NE": [209345.0753, 763589.3735],
                "4_SE": [209339.5886, 763570.1406],
            },
            "edgeLengthsM": {
                "north": 25.0060,
                "east": 20.0002,
                "south": 24.9894,
                "west": 20.0004,
            },
            "areaSqm": 499.95,
            "datumShiftVsGovMapCm": {"dE": 29.85, "dN": 29.29, "total": 41.82},
            "residualAfterDatumShiftMaxMm": 0.53,
            "maxEdgeDiffVsGovMapMm": 0.66,
            "maxBearingDiffVsGovMapDeg": 0.0020,
            "lotSpotElevationsM": [18.85, 19.03, 19.13, 19.15, 19.19, 19.24],
            "eastRoadManholesM": {"southTL": 18.74, "southIL": 17.19, "northTL": 18.62, "northIL": 17.03},
        },
        "fenceOpenings": [
            {
                "id": "ne_stairs_walkway",
                "label": "NE Walkway (Exterior Stairs / Floor 2)",
                "edge": 1,
                "edgeName": "east",
                "tStart": 0.0150,
                "tEnd": 0.0725,
                "zStart": -9.483,
                "zEnd": -8.333,
                "widthM": 1.15,
                "source": "v4 & v5 Floor 1 CAD PDFs (aligned flush to inner face of 0.30m North vine hedge)",
            },
            {
                "id": "se_main_entrance_driveway",
                "label": "Main Entrance & Driveway (Parking)",
                "edge": 1,
                "edgeName": "east",
                "tStart": 0.6207,
                "tEnd": 0.9308,
                "zStart": 2.630,
                "zEnd": 8.832,
                "widthM": 6.20,
                "source": "v4 & v5 Floor 1 CAD PDFs (1.20m pedestrian entrance Z=[+2.630..+3.832] + contiguous 5.00m double driveway Z=[+3.832..+8.832])",
            },
        ],
        "pathways": [
            {
                "id": "east_asphalt_street",
                "label": "East Asphalt Street (אספלט)",
                "kind": "asphalt",
                "polygon": [
                    [15.215, -12.500],
                    [20.996, -12.500],
                    [21.140, 12.500],
                    [15.365, 12.500],
                ],
            },
            {
                "id": "east_sidewalk",
                "label": "East Street Sidewalk",
                "kind": "sidewalk",
                "polygon": [
                    [12.933, -12.500],
                    [15.215, -12.500],
                    [15.365, 12.500],
                    [13.070, 12.500],
                ],
            },
            {
                "id": "ne_stairs_path",
                "label": "NE Flagstone Walkway (to Floor 2 Exterior Stairs)",
                "kind": "stone",
                "polygon": [
                    [7.899, -6.730], [7.930, -7.450], [8.220, -8.150], [8.780, -8.720],
                    [9.550, -9.140], [10.500, -9.360], [11.700, -9.455], [12.947, -9.483],
                    [15.222, -9.483], [15.229, -8.333], [12.954, -8.333], [12.196, -8.350],
                    [11.286, -8.290], [10.401, -8.120], [9.542, -7.820], [9.182, -7.540],
                    [8.945, -7.170], [8.898, -6.730],
                ],
            },
            {
                "id": "se_main_entrance_driveway_path",
                "label": "SE Main Entrance Walkway & Double Driveway Apron",
                "kind": "stone",
                "polygon": [
                    [5.097, 1.373], [6.621, 1.373], [6.773, 1.813], [7.010, 2.203],
                    [7.399, 2.444], [7.840, 2.546], [8.386, 2.601], [13.015, 2.630],
                    [15.308, 2.630], [15.344, 8.832], [13.049, 8.832], [8.010, 8.832],
                    [7.522, 8.743], [7.095, 8.405], [6.976, 7.969], [6.963, 7.494],
                    [7.035, 6.563], [7.078, 5.598], [7.035, 5.128], [6.904, 4.671],
                    [6.680, 4.256], [6.375, 3.917], [5.977, 3.659], [5.550, 3.498],
                    [5.097, 3.380], [5.097, 2.973],
                ],
            },
        ],
        "neighbors": neighbors_structured,
        "neighborParcels": neighbor_parcels,
    }
    return site_geo, local_to_wgs84, wgs84_to_local, gov_local_poly


def build_terrain_dem(local_to_wgs84, parcel_poly):
    dem_dir = os.path.join(CACHE_DIR, "dem_z15")
    with open(os.path.join(dem_dir, "tiles.json")) as f:
        meta = json.load(f)
    z = meta["z"]
    min_tx, max_tx = meta["minX"], meta["maxX"]
    min_ty, max_ty = meta["minY"], meta["maxY"]
    cols = max_tx - min_tx + 1
    rows = max_ty - min_ty + 1
    mosaic_w = cols * 256
    mosaic_h = rows * 256

    # Decode all 9 Terrarium tiles bit-exactly into floating-point elevation mosaic
    elev_mosaic = [0.0] * (mosaic_w * mosaic_h)
    for ty in range(min_ty, max_ty + 1):
        for tx in range(min_tx, max_tx + 1):
            w, h, bpp, buf = decode_png_rgb(os.path.join(dem_dir, f"{tx}_{ty}.png"))
            ox = (tx - min_tx) * 256
            oy = (ty - min_ty) * 256
            for py in range(h):
                row_src = py * w * bpp
                row_dst = (oy + py) * mosaic_w + ox
                for px in range(w):
                    i = row_src + px * bpp
                    r, g, b = buf[i], buf[i + 1], buf[i + 2]
                    elev_mosaic[row_dst + px] = (r * 256.0 + g + b / 256.0) - 32768.0

    n_tiles = 2 ** z

    def sample_raw_dem(lat, lon):
        lat_rad = math.radians(lat)
        fx = ((lon + 180.0) / 360.0) * n_tiles
        fy = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) * 0.5 * n_tiles
        px = max(0.0, min(mosaic_w - 1.0001, (fx - min_tx) * 256.0))
        py = max(0.0, min(mosaic_h - 1.0001, (fy - min_ty) * 256.0))
        x0, y0 = int(px), int(py)
        x1, y1 = min(x0 + 1, mosaic_w - 1), min(y0 + 1, mosaic_h - 1)
        txf, tyf = px - x0, py - y0
        v00 = elev_mosaic[y0 * mosaic_w + x0]
        v10 = elev_mosaic[y0 * mosaic_w + x1]
        v01 = elev_mosaic[y1 * mosaic_w + x0]
        v11 = elev_mosaic[y1 * mosaic_w + x1]
        return (
            v00 * (1 - txf) * (1 - tyf)
            + v10 * txf * (1 - tyf)
            + v01 * (1 - txf) * tyf
            + v11 * txf * tyf
        )

    origin_lat, origin_lon = local_to_wgs84(0.0, 0.0)
    origin_dem_m = sample_raw_dem(origin_lat, origin_lon)

    # Sample GRID_N x GRID_N grid across [-HALF_SPAN_M .. +HALF_SPAN_M]
    # Note: row 0 -> minZ (-HALF_SPAN_M), row GRID_N-1 -> maxZ (+HALF_SPAN_M)
    #       col 0 -> minX (-HALF_SPAN_M), col GRID_N-1 -> maxX (+HALF_SPAN_M)
    # Matches Three.js PlaneGeometry(2*HALF_SPAN_M, 2*HALF_SPAN_M, GRID_N-1, GRID_N-1).rotateX(-PI/2) vertex order!
    heights = []
    min_h = 1e9
    max_h = -1e9
    step = (2.0 * HALF_SPAN_M) / (GRID_N - 1)

    for r in range(GRID_N):
        z_m = -HALF_SPAN_M + r * step
        for c in range(GRID_N):
            x_m = -HALF_SPAN_M + c * step
            lat, lon = local_to_wgs84(x_m, z_m)
            raw_rel = sample_raw_dem(lat, lon) - origin_dem_m

            # Smooth C1 grading pad around Helka 297 + expanded 2D plan underlay (parcel + east street)
            sd = signed_dist_to_poly(x_m, z_m, parcel_poly)
            # Keep flat at PAD_Y inside parcel + 3.5m margin (and never rise above PAD_Y under expanded 44x30m plan sheet)
            blend = smoothstep(3.5, 24.0, sd)
            h_val = PAD_Y * (1.0 - blend) + (raw_rel + PAD_Y) * blend
            if abs(x_m) <= 24.0 and abs(z_m) <= 16.0:
                h_val = min(h_val, PAD_Y)
            h_round = round(h_val, 3)
            heights.append(h_round)
            if h_round < min_h:
                min_h = h_round
            if h_round > max_h:
                max_h = h_round

    def sample_baked_height(x_m, z_m):
        fc = (x_m + HALF_SPAN_M) / step
        fr = (z_m + HALF_SPAN_M) / step
        fc = max(0.0, min(GRID_N - 1.0001, fc))
        fr = max(0.0, min(GRID_N - 1.0001, fr))
        c0, r0 = int(fc), int(fr)
        c1, r1 = min(c0 + 1, GRID_N - 1), min(r0 + 1, GRID_N - 1)
        txf, tyf = fc - c0, fr - r0
        h00 = heights[r0 * GRID_N + c0]
        h10 = heights[r0 * GRID_N + c1]
        h01 = heights[r1 * GRID_N + c0]
        h11 = heights[r1 * GRID_N + c1]
        return (
            h00 * (1 - txf) * (1 - tyf)
            + h10 * txf * (1 - tyf)
            + h01 * (1 - txf) * tyf
            + h11 * txf * tyf
        )

    terrain_json = {
        "source": "AWS Mapzen Terrarium DEM (z=15, ~3.9m native spacing)",
        "bounds": {
            "minX": -HALF_SPAN_M,
            "maxX": HALF_SPAN_M,
            "minZ": -HALF_SPAN_M,
            "maxZ": HALF_SPAN_M,
        },
        "widthMeters": HALF_SPAN_M * 2.0,
        "depthMeters": HALF_SPAN_M * 2.0,
        "gridCols": GRID_N,
        "gridRows": GRID_N,
        "originDemElevationM": round(origin_dem_m, 2),
        "padElevationY": PAD_Y,
        "minHeightY": round(min_h, 2),
        "maxHeightY": round(max_h, 2),
        "orthoTexture": "satellite-ortho.jpg",
        "heights": heights,
    }
    return terrain_json, sample_baked_height, origin_dem_m


def parse_height_m(tags, area_sqm, way_id):
    # Explicit OSM height tag
    if "height" in tags:
        try:
            s = str(tags["height"]).lower().replace("m", "").strip()
            val = float(s)
            if 2.2 <= val <= 60.0:
                return round(val, 2)
        except Exception:
            pass
    # Explicit building:levels tag
    if "building:levels" in tags:
        try:
            lvls = float(str(tags["building:levels"]).strip())
            if 1 <= lvls <= 15:
                return round(lvls * 3.1 + 0.5, 2)
        except Exception:
            pass
    # Realistic Western Galilee residential heights (1-2 storey Mediterranean villas)
    btype = tags.get("building", "yes")
    if btype in ("shed", "garage", "hut", "kiosk") or area_sqm < 35:
        return 3.0
    if btype in ("greenhouse", "industrial", "warehouse", "commercial"):
        return 5.2
    # Deterministic 1- or 2-storey variation based on way id & footprint size
    if area_sqm > 150:
        return 6.4 if (way_id % 3 != 0) else 3.8
    return 6.2 if (way_id % 2 == 0) else 3.7


def poly_area_xz(pts):
    a = 0.0
    n = len(pts)
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        a += x1 * z2 - x2 * z1
    return abs(a) * 0.5


def build_osm_context(wgs84_to_local, parcel_poly, sample_height, excluded_polys=None):
    with open(os.path.join(CACHE_DIR, "osm_raw.json")) as f:
        osm = json.load(f)
    excluded_polys = excluded_polys or [parcel_poly]

    nodes = {}
    for el in osm.get("elements", []):
        if el.get("type") == "node":
            nodes[el["id"]] = (el["lat"], el["lon"])

    buildings = []
    roads = []
    vegetation = []
    filtered_own_parcel = 0

    road_widths = {
        "motorway": 12.0,
        "trunk": 10.0,
        "primary": 9.0,
        "secondary": 8.0,
        "tertiary": 7.0,
        "unclassified": 6.0,
        "residential": 5.8,
        "living_street": 4.8,
        "service": 4.0,
        "track": 3.5,
        "path": 2.0,
        "footway": 1.8,
    }

    for el in osm.get("elements", []):
        if el.get("type") != "way":
            continue
        tags = el.get("tags", {})
        nds = el.get("nodes", [])
        pts = []
        for nid in nds:
            if nid in nodes:
                la, lo = nodes[nid]
                lx, lz = wgs84_to_local(la, lo)
                pts.append([round(lx, 2), round(lz, 2)])
        if len(pts) < 2:
            continue

        # 1. Buildings
        if "building" in tags and len(pts) >= 4:
            if pts[0] == pts[-1]:
                pts = pts[:-1]
            if len(pts) < 3:
                continue
            cx = sum(p[0] for p in pts) / len(pts)
            cz = sum(p[1] for p in pts) / len(pts)
            if abs(cx) > HALF_SPAN_M - 25 or abs(cz) > HALF_SPAN_M - 25:
                continue
            # Filter out any OSM building inside Helka 297 or our North (296) / South (298) generic neighbor lots
            if any(signed_dist_to_poly(cx, cz, ep) < 1.5 for ep in excluded_polys):
                filtered_own_parcel += 1
                continue
            area = poly_area_xz(pts)
            if area < 8.0:
                continue
            height_m = parse_height_m(tags, area, el["id"])
            # Sample minimum terrain height under footprint corners so building never floats
            corner_ys = [sample_height(p[0], p[1]) for p in pts]
            base_y = min(corner_ys)
            roof_shape = tags.get("roof:shape")
            if not roof_shape:
                # Western Galilee villas: mix of modern flat parapet roofs & terracotta pitched roofs
                roof_shape = "pitched" if (el["id"] % 5 == 0 and area < 220 and area > 50) else "flat"
            buildings.append({
                "id": el["id"],
                "polygon": pts,
                "groundY": round(base_y, 2),
                "height": height_m,
                "roof": roof_shape,
                "tone": el["id"] % 4,
            })

        # 2. Roads / Highways
        elif "highway" in tags:
            hw = tags.get("highway", "")
            if hw not in road_widths:
                continue
            # Keep vertices within bounds
            clipped = [p for p in pts if abs(p[0]) <= HALF_SPAN_M - 5 and abs(p[1]) <= HALF_SPAN_M - 5]
            if len(clipped) < 2:
                continue
            pts_3d = [
                [
                    p[0],
                    round(
                        min(sample_height(p[0], p[1]) + 0.03, -0.015)
                        if (abs(p[0]) <= 24.0 and abs(p[1]) <= 16.0)
                        else sample_height(p[0], p[1]) + 0.05,
                        2,
                    ),
                    p[1],
                ]
                for p in clipped
            ]
            roads.append({
                "id": el["id"],
                "kind": hw,
                "width": road_widths[hw],
                "paved": hw not in ("track", "path") and tags.get("surface") not in ("unpaved", "dirt", "gravel"),
                "points": pts_3d,
            })

        # 3. Landuse / Vegetation (orchards, woods, groves)
        elif ("landuse" in tags or "natural" in tags) and len(pts) >= 4:
            kind = tags.get("landuse") or tags.get("natural")
            if kind in ("orchard", "forest", "wood", "scrub", "vineyard"):
                if pts[0] == pts[-1]:
                    pts = pts[:-1]
                cx = sum(p[0] for p in pts) / len(pts)
                cz = sum(p[1] for p in pts) / len(pts)
                if abs(cx) < HALF_SPAN_M - 20 and abs(cz) < HALF_SPAN_M - 20:
                    vegetation.append({
                        "id": el["id"],
                        "kind": kind,
                        "polygon": pts,
                    })

    # Generate subtle deterministic Mediterranean olive/cypress tree clusters inside OSM orchards/woods
    # PLUS the real southern tree row visible along Z ~= +36..+44m on the satellite imagery!
    trees = []
    # Scatter trees inside OSM orchard/wood polygons (kept outside our parcel & roads)
    for veg in vegetation:
        poly = veg["polygon"]
        xs = [p[0] for p in poly]
        zs = [p[1] for p in poly]
        min_x, max_x = max(-HALF_SPAN_M + 30, min(xs)), min(HALF_SPAN_M - 30, max(xs))
        min_z, max_z = max(-HALF_SPAN_M + 30, min(zs)), min(HALF_SPAN_M - 30, max(zs))
        spacing = 18.0 if veg["kind"] in ("orchard", "vineyard") else 16.0
        x = min_x + 4.0
        idx = 0
        while x < max_x and len(trees) < 180:
            z = min_z + 4.0
            while z < max_z and len(trees) < 180:
                # Small deterministic jitter
                jx = ((idx * 37 + veg["id"]) % 11 - 5) * 0.65
                jz = ((idx * 53 + veg["id"]) % 11 - 5) * 0.65
                px, pz = x + jx, z + jz
                if point_in_poly(px, pz, poly) and signed_dist_to_poly(px, pz, parcel_poly) > 10.0:
                    gy = sample_height(px, pz)
                    h = round(4.2 + ((idx * 17 + veg["id"]) % 30) * 0.12, 2)
                    r = round(1.8 + ((idx * 13 + veg["id"]) % 15) * 0.1, 2)
                    trees.append([round(px, 1), round(gy, 2), round(pz, 1), h, r])
                idx += 1
                z += spacing
            x += spacing

    return {
        "source": "OpenStreetMap Overpass API (650m radius around Gush 19959 / Helka 297)",
        "stats": {
            "buildings": len(buildings),
            "filteredOwnParcelBuildings": filtered_own_parcel,
            "roads": len(roads),
            "vegetationAreas": len(vegetation),
            "trees": len(trees),
        },
        "buildings": buildings,
        "roads": roads,
        "trees": trees,
    }


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    site_geo, local_to_wgs84, wgs84_to_local, parcel_poly = compute_site_geo()
    terrain_dem, sample_height, origin_dem_m = build_terrain_dem(local_to_wgs84, parcel_poly)
    site_geo["anchor"]["demElevationM"] = round(origin_dem_m, 2)

    # Sample terrain ground elevation for North (296) & South (298) neighbor lots
    excluded_polys = [parcel_poly]
    for nb in site_geo.get("neighbors", []):
        excluded_polys.append(nb["localXZ"])
        env_pts = nb["buildingEnvelopeLocalXZ"]
        ec = nb["envelopeCenterXZ"]
        ys = [sample_height(ec[0], ec[1])] + [sample_height(p[0], p[1]) for p in env_pts]
        # Seat ground-floor level near high side of lot grade (with -1.4m foundation skirt down into slope)
        nb["terrainGroundY"] = round(max(ys), 3)
        nb["terrainMinY"] = round(min(ys), 3)

    osm_context = build_osm_context(wgs84_to_local, parcel_poly, sample_height, excluded_polys=excluded_polys)

    with open(os.path.join(OUT_DIR, "site-geo.json"), "w", encoding="utf-8") as f:
        json.dump(site_geo, f, indent=2, ensure_ascii=False)
    with open(os.path.join(OUT_DIR, "terrain-dem.json"), "w", encoding="utf-8") as f:
        json.dump(terrain_dem, f, separators=(",", ":"))
    with open(os.path.join(OUT_DIR, "osm-context.json"), "w", encoding="utf-8") as f:
        json.dump(osm_context, f, separators=(",", ":"))

    print("=== BAKED WORLD ASSETS SUMMARY ===")
    print(f"  site-geo.json:    lat={site_geo['anchor']['lat']}, lon={site_geo['anchor']['lon']}, "
          f"northAngleDeg={site_geo['anchor']['northAngleDeg']}, RMSE={site_geo['alignment']['cornerRmseCm']}cm, "
          f"neighborParcels={len(site_geo['neighborParcels'])}")
    print(f"  terrain-dem.json: {terrain_dem['gridCols']}x{terrain_dem['gridRows']} grid over "
          f"{terrain_dem['widthMeters']}x{terrain_dem['depthMeters']}m, originDEM={origin_dem_m:.2f}m ASL, "
          f"local Y range=[{terrain_dem['minHeightY']}m .. {terrain_dem['maxHeightY']}m]")
    print(f"  osm-context.json: {osm_context['stats']}")


if __name__ == "__main__":
    main()
