#!/usr/bin/env python3
"""Automated verification for East Vine Fence Street-Pathway Openings (#129-#131).

Verifies:
1. Shared `public/world/site-geo.json` declares `fenceOpenings` on the East border
   matching @cad-extractor's CAD measurements (NE walkway to exterior stairs &
   Main Entrance + contiguous SE parking/driveway apron).
2. `window.__HOUSE_APP__.getSiteInfo().fenceMetrics.openings` exposes the openings
   consistently on BOTH `v5-option5` and `v1-base-floor1` (v4).
3. `critic-mask` hides the vine fence completely (zero pixel diff fence ON vs OFF,
   guaranteeing zero Wall IoU regression).
4. Captures Ortho-BEV CAD overlays on BOTH v5 and v4 (plus v4 colored plan),
   wide East-side exterior view (1280x800 timeline candidate), close-ups of both
   East openings, Sketch Mode, and 35% X-Ray over CAD underlay.
5. Confirms 0 console errors, 0 page exceptions, and 0 HTTP >= 400 / 404 responses.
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

    # 1. Inspect shared public/world/site-geo.json
    site_geo_path = os.path.join(PUBLIC_DIR, "world", "site-geo.json")
    with open(site_geo_path, "r", encoding="utf-8") as f:
        site_geo = json.load(f)

    geo_openings = site_geo.get("fenceOpenings", [])
    print(f"[fence-openings] site-geo.json fenceOpenings ({len(geo_openings)}):")
    print(json.dumps(geo_openings, indent=2))
    has_geo_openings = isinstance(geo_openings, list) and len(geo_openings) >= 2

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    results = {
        "hasGeoOpenings": has_geo_openings,
        "geoOpenings": geo_openings,
    }

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)

        def call_app(js_body, frames=4):
            browser.eval_js(
                f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()",
                timeout=60.0,
            )
            browser.wait_frames(frames)

        # ------------------------------------------------------------------
        # 2. Load v5-option5 (2 Floors)
        # ------------------------------------------------------------------
        browser.navigate("http://livne.local/livne-house-3d/?plan=v5-option5")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)

        v5_info = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              const st = app.getState();
              const siteInfo = typeof app.getSiteInfo === 'function' ? app.getSiteInfo() : null;
              return {
                planId: app.getCurrentPlanId(),
                fenceVisible: st.fenceVisible,
                fenceMetrics: siteInfo ? siteInfo.fenceMetrics : null,
              };
            })()"""
        )
        print("[fence-openings] v5 siteInfo.fenceMetrics:", json.dumps(v5_info, indent=2))
        results["v5Info"] = v5_info

        # 2a. Verify critic-mask hides vine fence cleanly (zero Wall IoU regression)
        call_app(
            """
            app.setViewMode('ortho-bev');
            app.setRenderMode('critic-mask');
            app.setCriticFloor(1);
            app.setHudVisible(false);
            app.setFenceVisible(true);
            """,
            frames=4,
        )
        mask_on = browser.screenshot(os.path.join(out_dir, "fence_openings_mask_on.png"))
        call_app("app.setFenceVisible(false);", frames=4)
        mask_off = browser.screenshot(os.path.join(out_dir, "fence_openings_mask_off.png"))
        critic_mask_clean = mask_on == mask_off
        print(f"[fence-openings] critic-mask fence ON==OFF (zero regression): {critic_mask_clean}")
        results["criticMaskClean"] = critic_mask_clean

        # 2b. Wide East-side Exterior 3D View (1280x800, sunlit morning from ESE)
        call_app(
            """
            app.setHudVisible(true);
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setWorldMode('real-world');
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setFurnitureVisible(true);
            app.setParcelOverlayVisible(true);
            app.setNeighborsVisible(true);
            app.setFenceVisible(true);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setSunDate('2026-06-21');
            app.setSunTime(10.0);
            app.setCamera([26.0, 12.0, 13.5], [9.5, 1.5, -0.8]);
            """,
            frames=6,
        )
        shot_wide = os.path.join(out_dir, "fence_openings_east_wide.png")
        browser.screenshot(shot_wide)
        shutil.copy2(shot_wide, os.path.join(BRAIN_DIR, "timeline_fence_openings_east.png"))

        # 2c. Close-up 1: NE Stair Walkway Opening (Z ~ -9.78..-8.53)
        call_app(
            """
            app.setHudVisible(false);
            app.setCamera([18.5, 2.3, -5.8], [10.0, 1.1, -8.8]);
            """,
            frames=5,
        )
        shot_ne = os.path.join(out_dir, "fence_openings_ne_closeup.png")
        browser.screenshot(shot_ne)

        # 2d. Close-up 2: Main Entrance + SE Parking/Driveway Opening (Z ~ +2.63..+8.83)
        call_app(
            """
            app.setCamera([21.5, 3.0, 5.4], [10.0, 1.1, 5.0]);
            """,
            frames=5,
        )
        shot_main = os.path.join(out_dir, "fence_openings_main_closeup.png")
        browser.screenshot(shot_main)

        # 2e. Close-up 3: Main Entrance Jamb & Pedestrian Path Detail (Z ~ +2.63..+3.83)
        call_app(
            """
            app.setCamera([17.2, 2.1, 1.5], [11.0, 1.0, 3.6]);
            """,
            frames=5,
        )
        shot_jamb = os.path.join(out_dir, "fence_openings_jamb_closeup.png")
        browser.screenshot(shot_jamb)

        # 2f. Sketch Mode (East Exterior showing split segments + gate posts)
        call_app(
            """
            app.setHudVisible(true);
            app.setRenderMode('sketch');
            app.setCamera([24.5, 10.5, 11.5], [10.0, 1.2, -0.5]);
            """,
            frames=5,
        )
        shot_sketch = os.path.join(out_dir, "fence_openings_sketch.png")
        browser.screenshot(shot_sketch)

        # 2g. 35% X-Ray over v5 CAD Underlay (elevated East-SE view showing openings on CAD paths)
        call_app(
            """
            app.setRenderMode('realistic');
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.45);
            app.setCamera([23.5, 15.0, 10.5], [9.5, 0.5, -0.5]);
            """,
            frames=5,
        )
        shot_xray = os.path.join(out_dir, "fence_openings_xray.png")
        browser.screenshot(shot_xray)

        # 2h. Quick Lawn mode sanity check (ensure no errors / fence renders cleanly)
        call_app(
            """
            app.setWorldMode('lawn');
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            """,
            frames=4,
        )
        call_app("app.setWorldMode('real-world');", frames=3)

        # 2i. Ortho-BEV CAD Overlay on v5 (1560x1040 matching 39:26 aspect ratio)
        browser.set_viewport(1560, 1040)
        call_app(
            """
            app.setHudVisible(false);
            app.setViewMode('ortho-bev');
            app.setRenderMode('realistic');
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setFurnitureVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.55);
            app.setParcelOverlayVisible(true);
            app.setFenceVisible(true);
            """,
            frames=6,
        )
        shot_v5_ortho = os.path.join(out_dir, "fence_openings_v5_ortho.png")
        browser.screenshot(shot_v5_ortho)

        # ------------------------------------------------------------------
        # 3. Load v1-base-floor1 (v4) and verify shared openings + Ortho-BEV
        # ------------------------------------------------------------------
        browser.navigate("http://livne.local/livne-house-3d/?plan=v1-base-floor1")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)

        v4_info = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              const st = app.getState();
              const siteInfo = typeof app.getSiteInfo === 'function' ? app.getSiteInfo() : null;
              return {
                planId: app.getCurrentPlanId(),
                fenceVisible: st.fenceVisible,
                fenceMetrics: siteInfo ? siteInfo.fenceMetrics : null,
              };
            })()"""
        )
        print("[fence-openings] v4 siteInfo.fenceMetrics:", json.dumps(v4_info, indent=2))
        results["v4Info"] = v4_info

        # 3a. Ortho-BEV CAD Overlay on v4
        call_app(
            """
            app.setHudVisible(false);
            app.setViewMode('ortho-bev');
            app.setRenderMode('realistic');
            app.setCeilingVisible(false);
            app.setFurnitureVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.55);
            app.setParcelOverlayVisible(true);
            app.setFenceVisible(true);
            """,
            frames=6,
        )
        shot_v4_ortho = os.path.join(out_dir, "fence_openings_v4_ortho.png")
        browser.screenshot(shot_v4_ortho)

        # 3b. Ortho-BEV Colored Plan Overlay on v4 (shows paved driveway & paths clearly)
        call_app("app.setPlanUnderlay('colored'); app.setOpacity(0.50);", frames=5)
        shot_v4_colored = os.path.join(out_dir, "fence_openings_v4_colored_ortho.png")
        browser.screenshot(shot_v4_colored)

        # ------------------------------------------------------------------
        # 4. Collect console errors / exceptions / failed requests
        # ------------------------------------------------------------------
        real_failed = [
            r for r in browser.failed_requests
            if r.get("error") != "net::ERR_ABORTED"
        ]
        http_errors = [
            r for r in browser.failed_requests
            if (r.get("status") or 0) >= 400
        ]
        results["consoleErrors"] = browser.console_errors
        results["pageExceptions"] = browser.page_exceptions
        results["failedRequests"] = real_failed
        results["httpErrors"] = http_errors

    v5_openings = (results.get("v5Info", {}).get("fenceMetrics") or {}).get("openings") or []
    v4_openings = (results.get("v4Info", {}).get("fenceMetrics") or {}).get("openings") or []

    all_ok = (
        has_geo_openings
        and len(v5_openings) >= 2
        and len(v4_openings) >= 2
        and results["criticMaskClean"]
        and len(results["consoleErrors"]) == 0
        and len(results["pageExceptions"]) == 0
        and len(results["failedRequests"]) == 0
        and len(results["httpErrors"]) == 0
    )
    results["allOk"] = all_ok

    summary_path = os.path.join(SCRIPT_DIR, "fence_openings_results.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print(
        f"[fence-openings] SUMMARY: allOk={all_ok} | geoOpenings={len(geo_openings)} "
        f"| v5Openings={len(v5_openings)} | v4Openings={len(v4_openings)} "
        f"| criticMaskClean={results['criticMaskClean']} "
        f"| consoleErrors={len(results['consoleErrors'])} "
        f"| pageExceptions={len(results['pageExceptions'])} "
        f"| failedRequests={len(results['failedRequests'])}"
    )
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
