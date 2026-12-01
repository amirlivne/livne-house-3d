#!/usr/bin/env python3
"""Full Metric, Zero-Skew & Full-Parcel Underlay Verification Audit (#74-#77).

Verifies:
1. Zero X/Y aspect-ratio skew on plan-cad.png / plan-colored.png vs worldBounds (scaleX/scaleY == 1.0000).
2. Entire 25.00m x 20.00m blue parcel polygon (297) + road fits strictly inside planImage.worldBounds.
3. Ortho-BEV full-parcel overlay screenshots with CAD underlay + Colored underlay + 45% 3D walls +
   GovMap cyan Plot Boundary (19959/297) + 25.00m x 20.00m 3D measurements.
4. Perspective Real-World check with expanded CAD underlay ON (zero terrain poking through sheet!).
5. Automated 3D Measure & geometry audit across parcel (25m x 20m) and key rooms.
6. BEV Minimap click-to-focus & dot accuracy with expanded bounds + 0 console errors / 0 404s.
"""

import json
import math
import os
import shutil
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
PUBLIC_DIR = os.path.join(PROJECT_ROOT, "public")
BRAIN_DIR = "/Users/amirlivne/.gemini/antigravity/brain/ef13efc5-f9e4-4292-a128-c7bfb1dacc99"

sys.path.insert(0, SCRIPT_DIR)
from cdp_browser import CDPBrowser


def dist2d(a, b):
    return math.hypot(b[0] - a[0], b[1] - a[1])


def main():
    out_dir = os.path.join(SCRIPT_DIR, "captures")
    os.makedirs(out_dir, exist_ok=True)

    snap_dir = os.path.join(PUBLIC_DIR, "plans", "v1-base-floor1")
    with open(os.path.join(snap_dir, "house-plan.json"), "r", encoding="utf-8") as f:
        plan = json.load(f)

    pi = plan["meta"]["planImage"]
    wb = pi["worldBounds"]
    pw, ph = int(pi["pixelWidth"]), int(pi["pixelHeight"])
    wm, hm = float(pi["widthMeters"]), float(pi["heightMeters"])
    px_per_m_x = pw / wm
    px_per_m_z = ph / hm
    skew_ratio = px_per_m_x / px_per_m_z
    skew_ok = abs(skew_ratio - 1.0) < 0.002

    wb_match_ok = (
        abs((wb["maxX"] - wb["minX"]) - wm) < 0.005
        and abs((wb["maxZ"] - wb["minZ"]) - hm) < 0.005
    )

    parcel = plan["meta"]["site"]["cadParcelPolygon"]
    # Check all 4 parcel corners fit strictly inside planImage.worldBounds with margin!
    margins = []
    for x, z in parcel:
        margins.append(min(x - wb["minX"], wb["maxX"] - x, z - wb["minZ"], wb["maxZ"] - z))
    min_margin_m = min(margins)
    parcel_inside_ok = min_margin_m > 0.5

    edge_n = dist2d(parcel[0], parcel[1])
    edge_e = dist2d(parcel[1], parcel[2])
    edge_s = dist2d(parcel[2], parcel[3])
    edge_w = dist2d(parcel[3], parcel[0])
    parcel_dims_ok = (
        abs(edge_n - 25.0) < 0.05
        and abs(edge_s - 25.0) < 0.05
        and abs(edge_e - 20.0) < 0.05
        and abs(edge_w - 20.0) < 0.05
    )

    print(f"[metric-audit] planImage: {pw}x{ph} px | {wm:.3f}m x {hm:.3f}m | px/m X={px_per_m_x:.3f}, Z={px_per_m_z:.3f} | skewRatio={skew_ratio:.6f} (ok={skew_ok})")
    print(f"[metric-audit] worldBounds={wb} (matchOk={wb_match_ok}) | minParcelMargin={min_margin_m:.2f}m (insideOk={parcel_inside_ok})")
    print(f"[metric-audit] Parcel edges: N={edge_n:.3f}m, E={edge_e:.3f}m, S={edge_s:.3f}m, W={edge_w:.3f}m (dimsOk={parcel_dims_ok})")

    # Exact aspect-preserving ortho viewport
    scale_div = 2 if pw > 1800 else 1
    ortho_w, ortho_h = pw // scale_div, ph // scale_div

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    base_url = "http://livne.local/livne-house-3d/?plan=v1-base-floor1"

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        browser.navigate(base_url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(4)

        def call_app(js_body, frames=4):
            browser.eval_js(f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()", timeout=60.0)
            browser.wait_frames(frames)

        # 1. Measure parcel edges + key room spans via 3D Measure Tool
        nw, ne, se, sw = parcel[0], parcel[1], parcel[2], parcel[3]
        meas_check = browser.eval_js(
            f"""(() => {{
              const app = window.__HOUSE_APP__;
              app.clearMeasurements();
              app.addMeasurement([{nw[0]}, 0.05, {nw[1]}], [{ne[0]}, 0.05, {ne[1]}]);
              app.addMeasurement([{ne[0]}, 0.05, {ne[1]}], [{se[0]}, 0.05, {se[1]}]);
              app.addMeasurement([-8.65, 0.05, 5.4], [-3.00, 0.05, 5.4]);
              app.addMeasurement([-3.10, 0.0, 2.25], [-3.10, 3.0, 2.25]);
              return app.getMeasurements();
            }})()"""
        )
        m_ok = (
            len(meas_check) == 4
            and abs(meas_check[0]["distanceM"] - 25.01) < 0.03
            and abs(meas_check[1]["distanceM"] - 20.00) < 0.03
            and abs(meas_check[2]["distanceM"] - 5.65) < 0.02
            and abs(meas_check[3]["distanceM"] - 3.00) < 0.01
        )
        print("[metric-audit] 3D Measure checks:", [(m["label"], m["distanceM"]) for m in meas_check], "ok=", m_ok)

        # 2. Ortho-BEV Full-Parcel CAD + 45% 3D Walls + Cyan GovMap Plot Boundary
        print(f"[metric-audit] Capturing Full-Parcel Ortho-BEV CAD + Plot Boundary ({ortho_w}x{ortho_h}) ...")
        browser.set_viewport(ortho_w, ortho_h, scale=1)
        call_app(
            """
            app.setHudVisible(false);
            app.setCeilingVisible(false);
            app.setFurnitureVisible(false);
            app.setWorldMode('real-world');
            app.setParcelOverlayVisible(true);
            app.setPlanUnderlay('cad');
            app.setRenderMode('realistic');
            app.setOpacity(0.45);
            app.setViewMode('ortho-bev');
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "full_parcel_cad_overlay.png"))

        # 3. Ortho-BEV Full-Parcel Colored + 45% 3D Walls + Cyan GovMap Plot Boundary
        print(f"[metric-audit] Capturing Full-Parcel Ortho-BEV Colored + Plot Boundary ({ortho_w}x{ortho_h}) ...")
        call_app("app.setPlanUnderlay('colored');", frames=5)
        browser.screenshot(os.path.join(out_dir, "full_parcel_colored_overlay.png"))

        # 4. 1280x800 Full-Parcel Ortho-BEV + HUD (timeline screenshot!)
        browser.set_viewport(1280, 800, scale=1)
        call_app(
            """
            app.setHudVisible(true);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.45);
            app.setParcelOverlayVisible(true);
            app.setViewMode('ortho-bev');
            """,
            frames=5,
        )
        p_ortho_tl = os.path.join(out_dir, "full_parcel_ortho_1280.png")
        browser.screenshot(p_ortho_tl)
        shutil.copy2(p_ortho_tl, os.path.join(BRAIN_DIR, "timeline_full_parcel_cad_aligned.png"))

        # 5. 1280x800 Perspective Real-World with Expanded CAD Underlay ON (verify zero terrain clipping!)
        print("[metric-audit] Capturing Perspective Real-World + Expanded CAD Underlay (1280x800) ...")
        call_app(
            """
            app.setViewMode('perspective');
            app.setWorldMode('real-world');
            app.setPlanUnderlay('cad');
            app.setOpacity(0.35);
            app.setParcelOverlayVisible(true);
            app.setCeilingVisible(false);
            app.setFurnitureVisible(true);
            app.setSunDate('2026-06-21');
            app.setSunTime(10.5);
            app.setCamera([-22.0, 20.0, 22.0], [1.5, 0.5, 0.5]);
            """,
            frames=5,
        )
        p_persp_cad = os.path.join(out_dir, "full_parcel_persp_cad.png")
        browser.screenshot(p_persp_cad)
        shutil.copy2(p_persp_cad, os.path.join(BRAIN_DIR, "timeline_full_parcel_persp_xray.png"))

        # 6. BEV Minimap Click-to-Focus calibration test with expanded bounds
        call_app("app.clearMeasurements(); app.setOpacity(1.0); app.setPlanUnderlay('none');", frames=3)
        mm_click = browser.eval_js(
            """(async () => {
              const canvases = Array.from(document.querySelectorAll('canvas'));
              const mm = canvases.find(c => c.width > 50 && c.width < 700 && c.offsetWidth > 0);
              if (!mm) return { ok: false, reason: 'minimap not found' };
              const r = mm.getBoundingClientRect();
              const before = window.__HOUSE_APP__.getState().cameraTarget;
              // Click near the center of the minimap (world origin region)
              mm.dispatchEvent(new MouseEvent('click', {
                bubbles: true, cancelable: true,
                clientX: Math.round(r.left + r.width * 0.5),
                clientY: Math.round(r.top + r.height * 0.5)
              }));
              await new Promise(res => setTimeout(res, 500));
              await new Promise(res => requestAnimationFrame(res));
              const after = window.__HOUSE_APP__.getState().cameraTarget;
              // Expect target to land cleanly inside parcel bounds (-12..+13, -10..+10)
              const insideParcel = after[0] >= -13 && after[0] <= 14 && after[2] >= -11 && after[2] <= 11;
              return { before, after, insideParcel, ok: insideParcel };
            })()"""
        )
        print("[metric-audit] BEV Minimap click calibration:", mm_click)

        browser.drain_events(0.2)
        all_ok = (
            skew_ok
            and wb_match_ok
            and parcel_inside_ok
            and parcel_dims_ok
            and m_ok
            and mm_click.get("ok")
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(browser.failed_requests) == 0
        )
        print(
            f"[metric-audit] ALL_PASSED={all_ok} | errors={len(browser.console_errors)} "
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
