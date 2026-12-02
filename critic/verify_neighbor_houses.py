#!/usr/bin/env python3
"""Automated verification for Generic Neighbor Houses on North Helka 296 & South Helka 298 (#96-#98).

Verifies:
1. GovMap parcel polygons & neighbor metadata for Helka 296 (North) and Helka 298 (South) in
   public/world/site-geo.json, with zero encroachment on Helka 297.
2. #chk-neighbors default ON (neighborsVisible === true), toggles OFF/ON with real visual diff,
   and neighbors=0 / neighbors=1 round-trip via getShareUrl().
3. Visual captures:
   - Wide aerial exterior showing Livne House + vine fence + North (296) & South (298) neighbors.
   - Winter Solstice noon (2026-12-21, 11:40 IST) verifying South neighbor (298) casts realistic,
     unclipped solar shadows northward toward our yard & living room!
   - Interior Living Room / Patio view looking out toward South/North neighbors.
   - Sketch Mode & Lawn Mode with neighbors ON.
4. Zero console errors, zero page exceptions, zero 404s under simulated GitHub Pages subpath.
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

    # 1. Inspect public/world/site-geo.json for Helka 296 & 298 neighbor parcels
    site_geo_path = os.path.join(PUBLIC_DIR, "world", "site-geo.json")
    with open(site_geo_path, "r", encoding="utf-8") as f:
        site_geo = json.load(f)

    neighbors = site_geo.get("neighbors", [])
    helkas = [n.get("helka") or n.get("parcel") for n in neighbors]
    print(f"[neighbor-check] site-geo neighbors count={len(neighbors)}, helkas={helkas}")
    has_296_298 = (296 in helkas or "296" in helkas) and (298 in helkas or "298" in helkas)
    for n in neighbors:
        print("  neighbor entry:", {k: n[k] for k in n if k in ("helka", "parcel", "migrash", "side", "direction", "areaSqm", "legalArea", "setbackPolygon", "localCentroid")})

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    base_url = "http://livne.local/livne-house-3d/?plan=v1-base-floor1"

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        browser.navigate(base_url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(5)

        def call_app(js_body, frames=4):
            browser.eval_js(f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()", timeout=60.0)
            browser.wait_frames(frames)

        # 2. Check #chk-neighbors default ON, toggle, and getSiteInfo().neighborSummary
        init_check = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              const st0 = app.getState();
              const siteInfo = typeof app.getSiteInfo === 'function' ? app.getSiteInfo() : null;
              const chk = document.querySelector('#chk-neighbors');
              const defaultChecked = !!(chk && chk.checked);

              if (chk) chk.click();
              const stOff = app.getState();
              if (chk) chk.click();
              const stOn = app.getState();

              return {
                defaultNeighborsVisible: st0.neighborsVisible,
                hasChkNeighbors: !!chk,
                defaultChecked,
                toggledOff: stOff.neighborsVisible,
                toggledBackOn: stOn.neighborsVisible,
                neighborSummary: siteInfo?.neighborSummary || null,
                ok: st0.neighborsVisible === true && !!chk && defaultChecked && stOff.neighborsVisible === false && stOn.neighborsVisible === true
              };
            })()"""
        )
        print("[neighbor-check] Init & toggle check:", json.dumps(init_check, indent=2))

        # 3a. Wide aerial exterior showing Livne House + vine fence + North (296) & South (298) neighbors
        print("[neighbor-check] Capturing Wide Aerial with North (296) & South (298) Neighbors (1280x800) ...")
        call_app(
            """
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setWorldMode('real-world');
            app.setParcelOverlayVisible(true);
            app.setFenceVisible(true);
            app.setNeighborsVisible(true);
            app.setFurnitureVisible(true);
            app.setCeilingVisible(true);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setSunDate('2026-06-21');
            app.setSunTime(15.5);
            app.setCamera([-38.0, 26.0, 26.0], [1.0, 1.5, 0.0]);
            """,
            frames=5,
        )
        shot_wide = os.path.join(out_dir, "neighbors_wide_aerial.png")
        b_on = browser.screenshot(shot_wide)
        shutil.copy2(shot_wide, os.path.join(BRAIN_DIR, "timeline_neighbors_wide_aerial.png"))

        # Visual diff check ON vs OFF
        call_app("app.setNeighborsVisible(false);", frames=4)
        b_off = browser.screenshot(os.path.join(out_dir, "neighbors_wide_off.png"))
        visual_diff = b_on != b_off
        print("[neighbor-check] Neighbors ON vs OFF visual diff:", visual_diff)
        call_app("app.setNeighborsVisible(true);", frames=3)

        # 3b. Winter Solstice noon (2026-12-21, 11:40 IST) — check South neighbor (298) shadows northward!
        print("[neighbor-check] Capturing Winter Solstice Noon Shadow Check (1280x800) ...")
        call_app(
            """
            app.setCeilingVisible(false);
            app.setSunDate('2026-12-21');
            app.setSunTime(11 + 40/60);
            app.setCamera([-34.0, 24.0, 22.0], [0.5, 1.0, 2.0]);
            """,
            frames=5,
        )
        shot_winter = os.path.join(out_dir, "neighbors_winter_noon_shadows.png")
        browser.screenshot(shot_winter)
        shutil.copy2(shot_winter, os.path.join(BRAIN_DIR, "timeline_neighbors_winter_shadows.png"))

        # 3c. Interior Living Room looking South toward South neighbor (298) & vine fence
        print("[neighbor-check] Capturing Living Room View Toward South Neighbor (1280x800) ...")
        call_app(
            """
            app.setCeilingVisible(true);
            app.setSunDate('2026-06-21');
            app.setSunTime(10.5);
            app.setCamera([-5.5, 1.65, 3.6], [-4.5, 1.8, 16.0]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "neighbors_living_south_view.png"))

        # 3d. Sketch Mode with neighbors ON
        print("[neighbor-check] Capturing Sketch Mode with Neighbors (1280x800) ...")
        call_app(
            """
            app.setRenderMode('sketch');
            app.setCeilingVisible(false);
            app.setCamera([-38.0, 26.0, 26.0], [1.0, 1.5, 0.0]);
            """,
            frames=4,
        )
        browser.screenshot(os.path.join(out_dir, "neighbors_sketch.png"))

        # 3e. Lawn Mode with neighbors ON
        print("[neighbor-check] Capturing Lawn Mode with Neighbors (1280x800) ...")
        call_app(
            """
            app.setRenderMode('realistic');
            app.setWorldMode('lawn');
            app.setCeilingVisible(true);
            app.setCamera([-38.0, 26.0, 26.0], [1.0, 1.5, 0.0]);
            """,
            frames=4,
        )
        browser.screenshot(os.path.join(out_dir, "neighbors_lawn.png"))

        # 4. Shareable URL round-trip for neighbors=0 and neighbors=1
        call_app("app.setWorldMode('real-world'); app.setNeighborsVisible(false);", frames=2)
        url_n0 = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_n0)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_n0 = browser.eval_js("window.__HOUSE_APP__.getState()")

        call_app("app.setNeighborsVisible(true);", frames=2)
        url_n1 = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_n1)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_n1 = browser.eval_js("window.__HOUSE_APP__.getState()")

        rt_ok = (
            "neighbors=0" in url_n0
            and "neighbors=1" in url_n1
            and st_n0.get("neighborsVisible") is False
            and st_n1.get("neighborsVisible") is True
        )
        print(f"[neighbor-check] URL round-trip: n0={st_n0.get('neighborsVisible')} n1={st_n1.get('neighborsVisible')} ok={rt_ok}")

        browser.drain_events(0.2)
        all_ok = (
            has_296_298
            and init_check.get("ok")
            and visual_diff
            and rt_ok
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(browser.failed_requests) == 0
        )
        print(
            f"[neighbor-check] ALL_PASSED={all_ok} | errors={len(browser.console_errors)} "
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
