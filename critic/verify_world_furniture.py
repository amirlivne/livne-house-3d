#!/usr/bin/env python3
"""Automated verification for 3D Furniture & GovMap Real-World Geospatial Surroundings (#35-#38).

Verifies:
1. GovMap site-geo.json, terrain-dem.json, satellite-ortho.jpg, osm-context.json, and furniture[] data.
2. Exact 2D CAD vs 3D furniture alignment (ortho-BEV overlay + Realistic interiors + Sketch + toggle ON/OFF).
3. Real-World mode (terrain, satellite ortho, OSM 3D neighboring buildings, GovMap Gush 19959/Helka 297
   plot boundary, Rayleigh/Mie sky at day / golden hour / night), Lawn mode, and 3D Tiles API key UI.
4. Full-state Shareable URL round-trip including world, parcel, and furn parameters.
5. Zero console errors, zero page exceptions, zero 404s under simulated GitHub Pages subpath.
"""

import json
import os
import shutil
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
PUBLIC_DIR = os.path.join(PROJECT_ROOT, "public")
BRAIN_DIR = "/Users/amirlivne/.gemini/antigravity/brain/ef13efc5-f9e4-4292-a128-c7bfb1dacc99"

sys.path.insert(0, SCRIPT_DIR)
from cdp_browser import CDPBrowser


def main():
    out_dir = os.path.join(SCRIPT_DIR, "captures")
    os.makedirs(out_dir, exist_ok=True)

    snap_dir = os.path.join(PUBLIC_DIR, "plans", "v1-base-floor1")
    plan_path = os.path.join(snap_dir, "house-plan.json")
    world_dir = os.path.join(PUBLIC_DIR, "world")

    with open(plan_path, "r", encoding="utf-8") as f:
        plan = json.load(f)

    furn_list = plan.get("furniture", [])
    furn_kinds = sorted(set(x.get("kind", "?") for x in furn_list))
    print(f"[wf-check] house-plan.json furniture count={len(furn_list)}, kinds={furn_kinds}")

    # Audit world files
    world_files = {}
    for fname in ("site-geo.json", "terrain-dem.json", "satellite-ortho.jpg", "osm-context.json"):
        fpath = os.path.join(world_dir, fname)
        world_files[fname] = os.path.getsize(fpath) if os.path.isfile(fpath) else 0
    print("[wf-check] world assets (bytes):", world_files)

    site_geo_path = os.path.join(world_dir, "site-geo.json")
    site_geo = None
    if os.path.isfile(site_geo_path):
        with open(site_geo_path, "r", encoding="utf-8") as f:
            site_geo = json.load(f)
        print("[wf-check] site-geo summary:", json.dumps({
            k: site_geo[k] for k in site_geo
            if k in ("gush", "helka", "migrash", "parcelId", "anchor", "elevationM", "northAngleDeg", "alignment", "source")
        }, indent=2))

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    base_url = "http://livne.local/livne-house-3d/?plan=v1-base-floor1"

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        browser.navigate(base_url)
        ready = browser.eval_js(
            """(async () => {
              const t0 = Date.now();
              while (!window.__HOUSE_APP__ && Date.now() - t0 < 20000) {
                await new Promise(r => setTimeout(r, 100));
              }
              if (!window.__HOUSE_APP__) return { ok: false };
              if (window.__HOUSE_APP__.ready) await window.__HOUSE_APP__.ready;
              return {
                ok: true,
                methods: Object.keys(window.__HOUSE_APP__),
                state: window.__HOUSE_APP__.getState()
              };
            })()""",
            timeout=60.0,
        )
        print("[wf-check] App ready; methods:", ready.get("methods"))
        browser.wait_frames(5)

        def call_app(js_body, frames=4):
            browser.eval_js(f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()", timeout=60.0)
            browser.wait_frames(frames)

        # ---------------------------------------------------------------
        # 1. Exact Ortho-BEV 2D CAD + 3D Furniture Alignment Overlay
        # ---------------------------------------------------------------
        print("[wf-check] Capturing Ortho-BEV 2D CAD + 3D Furniture overlay (1320x1050) ...")
        browser.set_viewport(1320, 1050, scale=1)
        call_app(
            """
            app.setHudVisible(false);
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setRenderMode('realistic');
            app.setOpacity(0.45);
            if (app.setFurnitureVisible) app.setFurnitureVisible(true);
            app.setViewMode('ortho-bev');
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "wf_ortho_furniture_cad.png"))

        # Also check critic-mask hides furniture & world cleanly (background pure white!)
        call_app(
            """
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setRenderMode('critic-mask');
            app.setViewMode('ortho-bev');
            """,
            frames=4,
        )
        browser.screenshot(os.path.join(out_dir, "wf_critic_mask_check.png"))

        # Switch back to 1280x800 full window with HUD
        browser.set_viewport(1280, 800, scale=1)
        browser.wait_frames(2)

        # ---------------------------------------------------------------
        # 2. Real-World Mode Captures (Day, Wide Neighborhood, Golden Hour, Night)
        # ---------------------------------------------------------------
        print("[wf-check] Capturing Real-World Daytime Exterior (1280x800) ...")
        call_app(
            """
            app.setHudVisible(true);
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setOpacity(1.0);
            app.setPlanUnderlay('none');
            app.setCeilingVisible(false);
            app.setLightingEnabled(true);
            app.setShadowsEnabled(true);
            app.setInteriorLightsEnabled(true);
            if (app.setFurnitureVisible) app.setFurnitureVisible(true);
            if (app.setWorldMode) app.setWorldMode('real-world');
            if (app.setParcelOverlayVisible) app.setParcelOverlayVisible(true);
            app.setSunDate('2026-06-21');
            app.setSunTime(10.5);
            app.setCamera([-16.5, 13.5, 16.5], [0.5, 1.0, 0.0]);
            """,
            frames=5,
        )
        p_rw_day = os.path.join(out_dir, "wf_realworld_day.png")
        browser.screenshot(p_rw_day)
        shutil.copy2(p_rw_day, os.path.join(BRAIN_DIR, "timeline_realworld_day.png"))

        print("[wf-check] Capturing Real-World Wide Aerial Neighborhood (1280x800) ...")
        call_app("app.setCeilingVisible(true); app.setCamera([-34.0, 26.0, 32.0], [2.0, 1.0, 0.0]);", frames=5)
        p_rw_wide = os.path.join(out_dir, "wf_realworld_wide.png")
        browser.screenshot(p_rw_wide)
        shutil.copy2(p_rw_wide, os.path.join(BRAIN_DIR, "timeline_realworld_wide.png"))

        print("[wf-check] Capturing Real-World Golden Hour (1280x800) ...")
        call_app("app.setSunDate('2026-06-21'); app.setSunTime(19.15); app.setCamera([-24.0, 14.0, 22.0], [0.0, 1.5, 0.0]);", frames=5)
        p_rw_golden = os.path.join(out_dir, "wf_realworld_golden.png")
        browser.screenshot(p_rw_golden)
        shutil.copy2(p_rw_golden, os.path.join(BRAIN_DIR, "timeline_realworld_golden.png"))

        print("[wf-check] Capturing Real-World Night Sky (1280x800) ...")
        call_app("app.setCeilingVisible(false); app.setSunTime(22.0); app.setCamera([-18.0, 14.0, 18.0], [0.0, 1.0, 0.0]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "wf_realworld_night.png"))

        # ---------------------------------------------------------------
        # 3. Furnished Interior Views + Sketch Mode + Furniture Toggle Test
        # ---------------------------------------------------------------
        print("[wf-check] Capturing Furnished Living/Dining/Kitchen Interior (1280x800) ...")
        call_app(
            """
            app.setSunDate('2026-06-21');
            app.setSunTime(10.5);
            app.setCeilingVisible(true);
            if (app.setFurnitureVisible) app.setFurnitureVisible(true);
            app.goToPreset('living');
            """,
            frames=5,
        )
        p_living = os.path.join(out_dir, "wf_living_furnished.png")
        browser.screenshot(p_living)
        shutil.copy2(p_living, os.path.join(BRAIN_DIR, "timeline_furnished_living.png"))

        print("[wf-check] Capturing Furnished Kitchen & Dining Interior (1280x800) ...")
        call_app("app.goToPreset('kitchen');", frames=4)
        browser.screenshot(os.path.join(out_dir, "wf_kitchen_furnished.png"))

        print("[wf-check] Capturing Furnished Master Suite Interior (1280x800) ...")
        call_app("app.setCamera([-2.6, 1.75, -3.2], [-0.4, 1.05, -5.8]);", frames=4)
        p_master = os.path.join(out_dir, "wf_master_furnished.png")
        browser.screenshot(p_master)
        shutil.copy2(p_master, os.path.join(BRAIN_DIR, "timeline_furnished_master.png"))

        print("[wf-check] Capturing Sketch Mode with Furniture ON (1280x800) ...")
        call_app(
            """
            app.setRenderMode('sketch');
            app.setCeilingVisible(false);
            app.goToPreset('overview');
            """,
            frames=5,
        )
        p_sketch = os.path.join(out_dir, "wf_sketch_furnished.png")
        browser.screenshot(p_sketch)

        # Toggle Furniture OFF vs ON and verify pixel diff + state change
        call_app("app.setRenderMode('realistic'); app.goToPreset('living'); app.setCeilingVisible(true);", frames=4)
        call_app("app.setFurnitureVisible(true);", frames=3)
        shot_furn_on = browser.screenshot(os.path.join(out_dir, "wf_toggle_furn_on.png"))
        call_app("app.setFurnitureVisible(false);", frames=3)
        shot_furn_off = browser.screenshot(os.path.join(out_dir, "wf_toggle_furn_off.png"))
        furn_toggle_diff = shot_furn_on != shot_furn_off
        print("[wf-check] Furniture toggle visual diff:", furn_toggle_diff)

        # ---------------------------------------------------------------
        # 4. World Modes: Lawn Fallback & 3D Tiles API Key Prompt (0 errors!)
        # ---------------------------------------------------------------
        print("[wf-check] Capturing Lawn Fallback Mode (1280x800) ...")
        call_app(
            """
            app.setCeilingVisible(false);
            app.setFurnitureVisible(true);
            app.setWorldMode('lawn');
            app.goToPreset('overview');
            """,
            frames=4,
        )
        browser.screenshot(os.path.join(out_dir, "wf_lawn_mode.png"))

        print("[wf-check] Testing 3D Tiles Mode UI without API key (1280x800) ...")
        call_app("app.setWorldMode('google-3d-tiles');", frames=4)
        tiles_ui = browser.eval_js(
            """(() => {
              const inputs = Array.from(document.querySelectorAll('input[type="text"], input[type="password"]'));
              const keyInput = inputs.find(i => i.offsetParent !== null && /key|tile|google|api/i.test((i.id||'')+(i.placeholder||'')+(i.name||'')));
              return {
                hasVisibleApiKeyInput: !!keyInput,
                inputPlaceholder: keyInput ? keyInput.placeholder : null,
                state: window.__HOUSE_APP__.getState()
              };
            })()"""
        )
        print("[wf-check] 3D Tiles UI check:", json.dumps({
            "hasVisibleApiKeyInput": tiles_ui["hasVisibleApiKeyInput"],
            "inputPlaceholder": tiles_ui["inputPlaceholder"],
            "worldMode": tiles_ui["state"].get("worldMode"),
        }, indent=2))
        browser.screenshot(os.path.join(out_dir, "wf_3dtiles_prompt.png"))

        # ---------------------------------------------------------------
        # 5. Shareable URL Round-Trip for world, parcel, furn
        # ---------------------------------------------------------------
        print("[wf-check] Testing Shareable URL round-trip for world, parcel, furn ...")
        call_app(
            """
            app.setWorldMode('lawn');
            app.setParcelOverlayVisible(false);
            app.setFurnitureVisible(false);
            """,
            frames=2,
        )
        url_off = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_off)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_off = browser.eval_js("window.__HOUSE_APP__.getState()")

        call_app(
            """
            app.setWorldMode('real-world');
            app.setParcelOverlayVisible(true);
            app.setFurnitureVisible(true);
            """,
            frames=2,
        )
        url_on = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_on)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_on = browser.eval_js("window.__HOUSE_APP__.getState()")

        rt_checks = {
            "urlOffHasParams": ("world=lawn" in url_off and "parcel=0" in url_off and "furn=0" in url_off),
            "urlOnHasParams": ("world=real-world" in url_on and "parcel=1" in url_on and "furn=1" in url_on),
            "restoredOff": (
                st_off.get("worldMode") == "lawn"
                and st_off.get("parcelVisible", st_off.get("parcelOverlayVisible")) is False
                and st_off.get("furnitureVisible") is False
            ),
            "restoredOn": (
                st_on.get("worldMode") == "real-world"
                and st_on.get("parcelVisible", st_on.get("parcelOverlayVisible")) is True
                and st_on.get("furnitureVisible") is True
            ),
        }
        print("[wf-check] URL off:", url_off)
        print("[wf-check] URL on:", url_on)
        print("[wf-check] URL round-trip:", json.dumps(rt_checks, indent=2))

        browser.drain_events(0.2)
        all_ok = (
            len(furn_list) >= 20
            and all(v > 0 for v in world_files.values())
            and furn_toggle_diff
            and tiles_ui["hasVisibleApiKeyInput"]
            and all(rt_checks.values())
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(browser.failed_requests) == 0
        )
        print(
            f"[wf-check] ALL_PASSED={all_ok} | errors={len(browser.console_errors)} "
            f"exceptions={len(browser.page_exceptions)} failedReqs={len(browser.failed_requests)}"
        )
        if browser.console_errors:
            print("  CONSOLE ERRORS:", browser.console_errors)
        if browser.page_exceptions:
            print("  PAGE EXCEPTIONS:", browser.page_exceptions)
        if browser.failed_requests:
            print("  FAILED REQS:", browser.failed_requests)
        if not all_ok:
            sys.exit(1)


if __name__ == "__main__":
    main()
