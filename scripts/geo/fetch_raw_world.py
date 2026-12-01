#!/usr/bin/env python3
"""
Fetches raw geospatial datasets for Livne House (Gush 19959, Helka 297, Migrash 4):
  1. GovMap WFS `parcel_all` (EPSG:3857 & EPSG:2039) + nearby parcels in Gush 19959
  2. AWS Mapzen Terrarium DEM tiles (z=15, 3x3 grid covering ~3km x 3km at ~4m spacing)
  3. Esri World Imagery aerial/satellite orthophoto tiles (z=18, covering +/-700m around site)
  4. OpenStreetMap buildings, roads, and vegetation/landuse via Overpass API (650m radius)

Saves all raw downloads into /tmp/livne_geo_cache/ so subsequent baking runs 100% offline.
"""
import concurrent.futures
import json
import math
import os
import time
import urllib.parse
import urllib.request

CACHE_DIR = "/tmp/livne_geo_cache"
ORIGIN_LAT = 32.96720389
ORIGIN_LON = 35.09612136
RADIUS_M = 650.0  # local world half-span in meters

UA = "LivneHouse3D/1.0 (architectural-geospatial-builder)"


def fetch_bytes(url, data=None, headers=None, timeout=25, retries=3):
    hdrs = {"User-Agent": UA}
    if headers:
        hdrs.update(headers)
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, data=data, headers=hdrs)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except Exception as e:
            last_err = e
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def latlon_to_tile(lat, lon, z):
    n = 2 ** z
    lat_rad = math.radians(lat)
    x = int(math.floor((lon + 180.0) / 360.0 * n))
    y = int(math.floor((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n))
    return x, y


def fetch_govmap():
    print("[1/4] Fetching GovMap WFS parcel_all (Gush 19959, Helka 297 + neighbors)...")
    for crs, fname in [("EPSG:3857", "govmap_parcel_3857.json"), ("EPSG:2039", "govmap_parcel_2039.json")]:
        out = os.path.join(CACHE_DIR, fname)
        if not os.path.exists(out):
            url = (
                "https://www.govmap.gov.il/api/data/mapi/wfs"
                "?service=WFS&version=2.0.0&request=GetFeature"
                "&typeNames=parcel_all"
                "&cql_filter=gush_num=19959+AND+parcel=297"
                f"&srsName={crs}&outputFormat=application/json"
            )
            raw = fetch_bytes(url, timeout=25)
            with open(out, "wb") as f:
                f.write(raw)
        print(f"  saved {fname}")

    # Nearby parcels in Gush 19959 within ~120m (for context & verification)
    out_nb = os.path.join(CACHE_DIR, "govmap_neighbors_3857.json")
    if not os.path.exists(out_nb):
        # 3906883, 3890951 +/- 150m in EPSG:3857
        bbox = "3906730,3890800,3907040,3891100,EPSG:3857"
        url = (
            "https://www.govmap.gov.il/api/data/mapi/wfs"
            "?service=WFS&version=2.0.0&request=GetFeature"
            "&typeNames=parcel_all"
            f"&bbox={bbox}&srsName=EPSG:3857&outputFormat=application/json"
        )
        try:
            raw = fetch_bytes(url, timeout=25)
            with open(out_nb, "wb") as f:
                f.write(raw)
            print("  saved govmap_neighbors_3857.json")
        except Exception as e:
            print(f"  warning: neighbors fetch skipped ({e})")


def fetch_dem_tiles():
    print("[2/4] Fetching AWS Mapzen Terrarium DEM tiles (z=15)...")
    z = 15
    cx, cy = latlon_to_tile(ORIGIN_LAT, ORIGIN_LON, z)
    dem_dir = os.path.join(CACHE_DIR, "dem_z15")
    os.makedirs(dem_dir, exist_ok=True)
    tiles = [(tx, ty) for tx in range(cx - 1, cx + 2) for ty in range(cy - 1, cy + 2)]

    def dl(t):
        tx, ty = t
        out = os.path.join(dem_dir, f"{tx}_{ty}.png")
        if os.path.exists(out) and os.path.getsize(out) > 100:
            return out
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{tx}/{ty}.png"
        raw = fetch_bytes(url, timeout=20)
        with open(out, "wb") as f:
            f.write(raw)
        return out

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        list(ex.map(dl, tiles))

    meta = {"z": z, "minX": cx - 1, "maxX": cx + 1, "minY": cy - 1, "maxY": cy + 1}
    with open(os.path.join(dem_dir, "tiles.json"), "w") as f:
        json.dump(meta, f, indent=2)
    print(f"  fetched {len(tiles)} DEM tiles: x=[{cx-1}..{cx+1}], y=[{cy-1}..{cy+1}]")


def fetch_ortho_tiles():
    print("[3/4] Fetching Esri World Imagery aerial tiles (z=18)...")
    z = 18
    # Need +/- 650m * sqrt(2) ~= 920m margin to cover rotated 1300x1300m square cleanly!
    # At lat 32.97, 1 deg lat ~= 110900m, 1 deg lon ~= 93350m
    dlat = 960.0 / 110900.0
    dlon = 960.0 / 93350.0
    x_min, y_min = latlon_to_tile(ORIGIN_LAT + dlat, ORIGIN_LON - dlon, z)
    x_max, y_max = latlon_to_tile(ORIGIN_LAT - dlat, ORIGIN_LON + dlon, z)

    ortho_dir = os.path.join(CACHE_DIR, "ortho_z18")
    os.makedirs(ortho_dir, exist_ok=True)
    tiles = [(tx, ty) for tx in range(x_min, x_max + 1) for ty in range(y_min, y_max + 1)]
    print(f"  tile grid: x=[{x_min}..{x_max}] ({x_max-x_min+1}), y=[{y_min}..{y_max}] ({y_max-y_min+1}) = {len(tiles)} tiles")

    def dl(t):
        tx, ty = t
        out = os.path.join(ortho_dir, f"{tx}_{ty}.jpg")
        if os.path.exists(out) and os.path.getsize(out) > 200:
            return out
        url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{ty}/{tx}"
        raw = fetch_bytes(url, timeout=20)
        with open(out, "wb") as f:
            f.write(raw)
        return out

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        list(ex.map(dl, tiles))

    meta = {"z": z, "minX": x_min, "maxX": x_max, "minY": y_min, "maxY": y_max}
    with open(os.path.join(ortho_dir, "tiles.json"), "w") as f:
        json.dump(meta, f, indent=2)
    print(f"  fetched {len(tiles)} aerial tiles cleanly")


def fetch_osm():
    print("[4/4] Fetching OpenStreetMap buildings, roads, and vegetation via Overpass API...")
    out = os.path.join(CACHE_DIR, "osm_raw.json")
    if os.path.exists(out) and os.path.getsize(out) > 500:
        print("  cached osm_raw.json exists")
        return

    r = int(RADIUS_M)
    query = f"""[out:json][timeout:30];
(
  way["building"](around:{r},{ORIGIN_LAT},{ORIGIN_LON});
  relation["building"](around:{r},{ORIGIN_LAT},{ORIGIN_LON});
  way["highway"](around:{r},{ORIGIN_LAT},{ORIGIN_LON});
  way["landuse"~"orchard|forest|meadow|grass|farmland|residential|vineyard"](around:{r},{ORIGIN_LAT},{ORIGIN_LON});
  way["natural"~"wood|tree_row|scrub|water|coastline"](around:{r},{ORIGIN_LAT},{ORIGIN_LON});
  node["natural"="tree"](around:{r},{ORIGIN_LAT},{ORIGIN_LON});
);
out body;
>;
out skel qt;"""

    mirrors = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
        "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
        "https://overpass.private.coffee/api/interpreter",
    ]
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err = None
    for endpoint in mirrors:
        try:
            print(f"  querying {endpoint} ...")
            raw = fetch_bytes(
                endpoint,
                data=body,
                headers={"Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded"},
                timeout=35,
                retries=2,
            )
            parsed = json.loads(raw.decode("utf-8"))
            if "elements" in parsed and len(parsed["elements"]) > 0:
                with open(out, "wb") as f:
                    f.write(raw)
                print(f"  saved osm_raw.json ({len(parsed['elements'])} elements)")
                return
        except Exception as e:
            print(f"  mirror {endpoint} failed: {e}")
            last_err = e
    raise RuntimeError(f"All Overpass mirrors failed: {last_err}")


def main():
    os.makedirs(CACHE_DIR, exist_ok=True)
    fetch_govmap()
    fetch_dem_tiles()
    fetch_ortho_tiles()
    fetch_osm()
    print("ALL RAW WORLD DATA FETCHED SUCCESSFULLY.")


if __name__ == "__main__":
    main()
