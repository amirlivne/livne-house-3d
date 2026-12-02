#!/usr/bin/env python3
"""Automated verification for Shared public/world/ Promotion & 1.5m x 0.30m
Living Climbing Vine Property Border Fence (#86-#89).

Verifies:
1. Clean 3-layer separation: public/world/* exists, old public/plans/v1-base-floor1/world/ removed,
   subpath /livne-house-3d/ loads cleanly with 0 console errors, 0 exceptions, 0 404s.
2. Vine border fence default ON, #chk-fence toggle ON/OFF with real pixel diff, fence=0/1 URL
   round-trip, and exact 1.50m height x 0.30m thickness around the 25m x 20m parcel.
3. Visual captures in Real World (wide + close-up), Lawn mode, Interior view, Sketch Mode,
   and 35% X-Ray over CAD underlay.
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

    # 1. Clean 3-layer filesystem audit
    shared_world = os.path.join(PUBLIC_DIR, "world")
    legacy_world = os.path.join(PUBLIC_DIR, "plans", "v1-base-floor1", "world")
    required_files = ("site-geo.json", "terrain-dem.json", "satellite-ortho.jpg", "osm-context.json")
    sizes = {f: (os.path.getsize(os.path.join(shared_world, f)) if os.path.isfile(os.path.join(shared_world, f)) else 0) for f in required_files}
    legacy_removed = not os.path.exists(legacy_world)
    fs_ok = all(v > 0 for v in sizes.values()) and legacy_removed
    print(f"[fence-check] Shared public/world/ sizes={sizes} | legacyRemoved={legacy_removed} | fsOk={fs_ok}")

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

        # 2. Default ON, #chk-fence toggle, and fence dimension metadata check
        init_check = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              const st0 = app.getState();
              const siteInfo = typeof app.getSiteInfo === 'function' ? app.getSiteInfo() : null;
              const chk = document.querySelector('#chk-fence');
              const defaultChecked = !!(chk && chk.checked);

              if (chk) chk.click();
              const stOff = app.getState();
              if (chk) chk.click();
              const stOn = app.getState();

              const fm = siteInfo?.fenceMetrics || null;
              const dimsOk = !!(
                fm &&
                Math.abs(fm.heightM - 1.50) <= 0.15 &&
                Math.abs(fm.widthM - 0.30) <= 0.02 &&
                Math.abs(fm.perimeterM - 90.0) <= 0.5
              );

              return {
                defaultFenceVisible: st0.fenceVisible,
                hasChkFence: !!chk,
                defaultChecked,
                toggledOff: stOff.fenceVisible,
                toggledBackOn: stOn.fenceVisible,
                fenceMetrics: fm,
                dimsOk,
                ok: st0.fenceVisible === true && !!chk && defaultChecked && stOff.fenceVisible === false && stOn.fenceVisible === true && dimsOk
              };
            })()"""
        )
        print("[fence-check] Init & toggle check:", json.dumps(init_check, indent=2))

        # Verify actual rendered pixel difference between fence ON vs OFF
        call_app(
            """
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setWorldMode('real-world');
            app.setParcelOverlayVisible(true);
            app.setFurnitureVisible(true);
            app.setCeilingVisible(false);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setSunDate('2026-06-21');
            app.setSunTime(16.0);
            app.setCamera([-21.0, 14.5, 21.0], [0.5, 1.0, 0.5]);
            app.setFenceVisible(true);
            """,
            frames=5,
        )
        shot_wide = os.path.join(out_dir, "fence_realworld_wide.png")
        b_on = browser.screenshot(shot_wide)
        shutil.copy2(shot_wide, os.path.join(BRAIN_DIR, "timeline_vine_fence_exterior.png"))

        call_app("app.setFenceVisible(false);", frames=4)
        b_off = browser.screenshot(os.path.join(out_dir, "fence_realworld_off.png"))
        fence_visual_diff = b_on != b_off
        print("[fence-check] Fence ON vs OFF visual diff:", fence_visual_diff)

        # Turn fence back ON for all visual QA captures
        call_app("app.setFenceVisible(true);", frames=3)

        # 3b. Close-up eye-level shot right beside the 1.5m living vine hedge (SW yard / West Patio)
        print("[fence-check] Capturing Close-Up Vine Foliage shot (1280x800) ...")
        call_app("app.setCeilingVisible(true); app.setCamera([-11.0, 1.55, 8.8], [-11.8, 1.15, -2.0]);", frames=5)
        shot_close = os.path.join(out_dir, "fence_closeup.png")
        browser.screenshot(shot_close)
        shutil.copy2(shot_close, os.path.join(BRAIN_DIR, "timeline_vine_fence_closeup.png"))

        # 3c. Lawn mode (fence stays visible!)
        print("[fence-check] Capturing Lawn Mode with Vine Fence (1280x800) ...")
        call_app("app.setWorldMode('lawn'); app.setCeilingVisible(false); app.setCamera([-20.0, 14.0, 20.0], [0.5, 1.0, 0.5]);", frames=4)
        browser.screenshot(os.path.join(out_dir, "fence_lawn.png"))

        # 3d. Interior Living Room looking out through wooden sliding doors toward the vine fence
        print("[fence-check] Capturing Interior Looking Out at Vine Fence (1280x800) ...")
        call_app(
            """
            app.setWorldMode('real-world');
            app.setCeilingVisible(true);
            app.setSunTime(10.5);
            app.setCamera([-4.5, 1.65, 4.5], [-12.0, 1.15, 2.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "fence_interior_view.png"))

        # 3e. Sketch Mode with Vine Fence
        print("[fence-check] Capturing Sketch Mode with Vine Fence (1280x800) ...")
        call_app(
            """
            app.setRenderMode('sketch');
            app.setCeilingVisible(false);
            app.setCamera([-21.0, 14.5, 21.0], [0.5, 1.0, 0.5]);
            """,
            frames=4,
        )
        browser.screenshot(os.path.join(out_dir, "fence_sketch.png"))

        # 3f. 35% X-Ray Opacity over CAD Underlay
        print("[fence-check] Capturing 35% X-Ray Opacity over CAD Underlay (1280x800) ...")
        call_app(
            """
            app.setRenderMode('realistic');
            app.setOpacity(0.35);
            app.setPlanUnderlay('cad');
            app.setCamera([-22.0, 19.0, 22.0], [1.0, 0.6, 0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "fence_xray_cad.png"))

        # 4. Shareable URL round-trip for fence=0 and fence=1
        call_app("app.setOpacity(1.0); app.setPlanUnderlay('none'); app.setFenceVisible(false);", frames=2)
        url_f0 = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_f0)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_f0 = browser.eval_js("window.__HOUSE_APP__.getState()")

        call_app("app.setFenceVisible(true);", frames=2)
        url_f1 = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_f1)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_f1 = browser.eval_js("window.__HOUSE_APP__.getState()")

        rt_ok = (
            "fence=0" in url_f0
            and "fence=1" in url_f1
            and st_f0.get("fenceVisible") is False
            and st_f1.get("fenceVisible") is True
        )
        print(f"[fence-check] URL round-trip: f0={st_f0.get('fenceVisible')} f1={st_f1.get('fenceVisible')} ok={rt_ok}")

        browser.drain_events(0.2)
        all_ok = (
            fs_ok
            and init_check.get("ok")
            and fence_visual_diff
            and rt_ok
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(browser.failed_requests) == 0
        )
        print(
            f"[fence-check] ALL_PASSED={all_ok} | errors={len(browser.console_errors)} "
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
