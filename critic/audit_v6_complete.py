#!/usr/bin/env python3
"""Exhaustive 3D & 2D Architectural Audit for Option 6 (v6-option6) prior to GitHub Pages publish (#176-#179).

Audits:
1. Quantitative F1 & F2 2px Wall IoU (>= 98% target) + Ortho-BEV CAD overlays.
2. User Issue #1: Master Bathroom, Main Bathroom & Master Suite from interior eye-level + cutaway
   (zero missing walls, zero corner slits, 100% ceiling closure under East exterior stairs).
3. User Issue #2: Central Patio Void & Arched Entrance Beam from ground-level INSIDE patio looking UP
   (zero floating parapets, zero backface-culled slab edges).
4. Both staircases (20-step East exterior + 20-step U-shaped interior) from bottom & top.
5. Material Split (#177): Organic Galilee flagstone ONLY on walkways/stepping stones/Central Patio/NW Workshop;
   clean honed natural architectural stone under West Pergola, North Laundry Pergola & all F2 balconies/terraces.
6. All 4 Exterior Facades (North, South, East, West) + F1 & F2 cutaways.
7. Plan switching (`v6 <-> v5 <-> v4`) + 0 console errors / 0 page exceptions / 0 HTTP >= 400 / 404s.
"""

import base64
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


def save_data_url_png(data_url, out_path):
    _, b64 = data_url.split(",", 1)
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(base64.b64decode(b64))


def main():
    out_dir = os.path.join(SCRIPT_DIR, "captures", "audit_v6")
    os.makedirs(out_dir, exist_ok=True)

    v6_dir = os.path.join(PUBLIC_DIR, "plans", "v6-option6")
    with open(os.path.join(v6_dir, "house-plan.json"), "r", encoding="utf-8") as f:
        v6 = json.load(f)

    pi = v6["meta"]["planImage"]
    wb = pi["worldBounds"]
    ortho_w, ortho_h = int(pi["pixelWidth"]) // 2, int(pi["pixelHeight"]) // 2

    with open(os.path.join(SCRIPT_DIR, "alignment_analyzer.js"), "r", encoding="utf-8") as f:
        analyzer_js = f.read()

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    results = {"floorMetrics": {}}

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)

        def call_app(js_body, frames=4):
            res = browser.eval_js(
                f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()",
                timeout=60.0,
            )
            browser.wait_frames(frames)
            return res

        browser.navigate("http://livne.local/livne-house-3d/")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)
        results["defaultPlanId"] = browser.eval_js("window.__HOUSE_APP__.getCurrentPlanId()")

        # ---------------------------------------------------------------
        # 1. F1 & F2 Wall IoU + Ortho-BEV CAD Overlays (1560x1040)
        # ---------------------------------------------------------------
        browser.eval_js(analyzer_js, await_promise=False)
        browser.set_viewport(ortho_w, ortho_h, scale=1)

        for fl_num, cad_file in ((1, "plan-cad-f1.png"), (2, "plan-cad-f2.png")):
            call_app(
                f"""
                app.setHudVisible(false);
                app.setCeilingVisible(false);
                app.setPlanUnderlay('none');
                app.setOpacity(1.0);
                if (app.setCriticFloor) app.setCriticFloor({fl_num});
                app.setViewMode('ortho-bev');
                app.setRenderMode('critic-mask');
                """,
                frames=5,
            )
            mask_bytes = browser.screenshot(os.path.join(out_dir, f"audit_v6_f{fl_num}_mask.png"))
            mask_data_url = "data:image/png;base64," + base64.b64encode(mask_bytes).decode("ascii")

            call_app(
                f"""
                app.setRenderMode('realistic');
                app.setFloorView('{fl_num}');
                app.setOpacity(0.50);
                app.setPlanUnderlay('cad');
                app.setFurnitureVisible(false);
                app.setParcelOverlayVisible(true);
                app.setViewMode('ortho-bev');
                """,
                frames=5,
            )
            browser.screenshot(os.path.join(out_dir, f"audit_v6_f{fl_num}_ortho_cad.png"))

            payload = json.dumps({
                "cadUrl": f"/livne-house-3d/plans/v6-option6/{cad_file}",
                "coloredUrl": f"/livne-house-3d/plans/v6-option6/{cad_file}",
                "criticMaskDataUrl": mask_data_url,
                "worldBounds": wb,
            })
            res = browser.eval_js(
                f"window.__RUN_ALIGNMENT_ANALYSIS__({payload})",
                await_promise=True,
                timeout=60.0,
            )
            save_data_url_png(res.pop("diffPngDataUrl"), os.path.join(SCRIPT_DIR, f"audit_v6_f{fl_num}_diff.png"))
            results["floorMetrics"][str(fl_num)] = res["metrics"]
            m = res["metrics"]
            print(
                f"[audit-v6] F{fl_num} Wall IoU: {m['wallIoU']*100:.1f}% (2px tol: {m['wallIoU2px']*100:.1f}%) "
                f"| Recall={m['wallRecall']*100:.1f}% | Prec={m['wallPrecision']*100:.1f}%"
            )

        # ---------------------------------------------------------------
        # 2. Switch to 1280x800 for Exhaustive 3D Interior & Exterior Audit
        # ---------------------------------------------------------------
        browser.set_viewport(1280, 800, scale=1)
        browser.wait_frames(3)

        call_app(
            """
            app.setHudVisible(false);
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
            app.setSunTime(10.5);
            """,
            frames=5,
        )

        # --- ISSUE #1: Master Bathroom, Main Bathroom & Master Suite ---
        print("[audit-v6] Capturing Master Bath, Main Bath & Master Suite (4 angles) ...")
        # Inside Master Bath looking NE (North + East walls + ceiling + built-in tub)
        call_app("app.setCamera([6.20, 1.65, -3.55], [7.55, 1.55, -6.25]);", frames=5)
        p_mb_ne = os.path.join(out_dir, "audit_01_master_bath_interior_ne.png")
        browser.screenshot(p_mb_ne)

        # Inside Master Bath looking SW (South + West walls + SW corner + doorway + ceiling)
        call_app("app.setCamera([7.48, 1.65, -6.20], [6.05, 1.55, -3.25]);", frames=5)
        p_mb_sw = os.path.join(out_dir, "audit_02_master_bath_interior_sw.png")
        browser.screenshot(p_mb_sw)
        shutil.copy2(p_mb_sw, os.path.join(BRAIN_DIR, "timeline_audit_v6_master_bath.png"))

        # Inside Master Suite looking NE at stair soffit, Master Bath entry & East wall
        call_app("app.setCamera([5.30, 1.60, 0.75], [8.30, 2.15, -2.95]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_03_master_suite_ne_soffit.png"))

        # Oblique Floor 1 cutaway zoomed on Master Bath + Main Bath + Master Suite + Entry Door Wall
        call_app(
            """
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setCamera([5.8, 9.2, -9.8], [5.8, 1.1, -3.2]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "audit_04_baths_master_cutaway.png"))

        # --- ISSUE #2: Central Patio Void & Parapets & Arch LOOKING UP from Ground Level ---
        print("[audit-v6] Capturing Central Patio looking UP at all 4 sides & arch (3 angles) ...")
        call_app(
            """
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setSunTime(10.0);
            app.setCamera([1.45, 1.50, 2.55], [4.55, 3.70, -0.35]);
            """,
            frames=5,
        )
        p_patio_ne = os.path.join(out_dir, "audit_05_patio_lookup_ne.png")
        browser.screenshot(p_patio_ne)
        shutil.copy2(p_patio_ne, os.path.join(BRAIN_DIR, "timeline_audit_v6_patio_lookup.png"))

        call_app("app.setCamera([4.55, 1.50, -0.35], [1.45, 3.70, 2.55]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_06_patio_lookup_sw.png"))

        call_app("app.setCamera([9.8, 2.1, 2.15], [3.5, 2.7, 1.85]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_07_patio_arch_courtyard.png"))

        # --- STAIRCASES: East Exterior & Interior U-Stairs ---
        print("[audit-v6] Capturing East Exterior & Interior U-Stairs (4 angles) ...")
        call_app("app.setCamera([8.40, 1.75, -7.25], [8.40, 3.75, -1.80]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_08_ext_stairs_up.png"))

        call_app("app.setCamera([8.40, 5.15, -1.65], [8.40, 1.40, -6.80]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_09_ext_stairs_down.png"))

        call_app("app.setCamera([-0.45, 1.65, 1.35], [-2.15, 2.85, -1.95]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_10_int_ustairs_f1_up.png"))

        call_app("app.setCamera([-1.25, 5.20, 1.25], [-2.20, 1.90, -2.05]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_11_int_ustairs_f2_down.png"))

        # --- MATERIAL SPLIT (#177): Flagstone vs Clean Honed Pergola Stone ---
        print("[audit-v6] Capturing Material Split comparisons (#177) ...")
        call_app("app.setSunTime(15.0); app.setCamera([-15.2, 9.2, -1.5], [-6.2, 0.4, -4.5]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_12_material_split_west_nw.png"))

        call_app("app.setSunTime(10.0); app.setCamera([19.5, 11.5, 7.5], [3.8, 1.6, 0.2]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_13_material_split_east_patio.png"))

        # --- ALL 4 EXTERIOR FACADES + F1 & F2 CUTAWAYS ---
        print("[audit-v6] Capturing all 4 Exterior Facades + F1/F2 Cutaways ...")
        # East Hero (HUD ON -> timeline)
        call_app(
            """
            app.setHudVisible(true);
            app.setSunTime(10.0);
            app.setCamera([24.5, 6.5, 4.5], [5.2, 2.6, -0.5]);
            """,
            frames=6,
        )
        p_east = os.path.join(out_dir, "audit_14_facade_east.png")
        browser.screenshot(p_east)
        shutil.copy2(p_east, os.path.join(BRAIN_DIR, "timeline_audit_v6_east.png"))

        # North Facade (HUD OFF)
        call_app("app.setHudVisible(false); app.setSunTime(11.0); app.setCamera([2.2, 7.2, -21.5], [1.5, 2.4, -3.5]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_15_facade_north.png"))

        # NW-West Hero (HUD ON -> timeline)
        call_app(
            """
            app.setHudVisible(true);
            app.setSunTime(15.0);
            app.setCamera([-20.5, 10.8, -11.5], [-2.0, 1.8, -3.5]);
            """,
            frames=6,
        )
        p_nw = os.path.join(out_dir, "audit_16_facade_nw_west.png")
        browser.screenshot(p_nw)
        shutil.copy2(p_nw, os.path.join(BRAIN_DIR, "timeline_audit_v6_nw_west.png"))

        # South Facade (HUD OFF)
        call_app("app.setHudVisible(false); app.setSunTime(14.5); app.setCamera([-1.5, 8.2, 22.0], [0.5, 2.4, 1.0]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "audit_17_facade_south.png"))

        # Floor 1 Cutaway (HUD ON -> timeline)
        call_app(
            """
            app.setHudVisible(true);
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setSunTime(15.0);
            app.setCamera([-15.0, 14.5, 13.5], [1.0, 0.9, -0.8]);
            """,
            frames=5,
        )
        p_f1c = os.path.join(out_dir, "audit_18_f1_cutaway.png")
        browser.screenshot(p_f1c)
        shutil.copy2(p_f1c, os.path.join(BRAIN_DIR, "timeline_audit_v6_f1_cutaway.png"))

        # Floor 2 Cutaway (HUD ON -> timeline)
        call_app(
            """
            app.setFloorView('2');
            app.setCeilingVisible(false);
            app.setSunTime(10.5);
            app.setCamera([14.5, 15.5, -13.5], [1.5, 3.8, -1.8]);
            """,
            frames=5,
        )
        p_f2c = os.path.join(out_dir, "audit_19_f2_cutaway.png")
        browser.screenshot(p_f2c)
        shutil.copy2(p_f2c, os.path.join(BRAIN_DIR, "timeline_audit_v6_f2_cutaway.png"))

        # ---------------------------------------------------------------
        # 3. Verify v6 <-> v5 <-> v4 Switching + Zero Errors
        # ---------------------------------------------------------------
        switch_check = browser.eval_js(
            """(async () => {
              const app = window.__HOUSE_APP__;
              const id0 = app.getCurrentPlanId();
              await app.loadPlan('v5-option5');
              const idV5 = app.getCurrentPlanId();
              await app.loadPlan('v1-base-floor1');
              const idV4 = app.getCurrentPlanId();
              await app.loadPlan('v6-option6');
              const idBack = app.getCurrentPlanId();
              return {
                seq: [id0, idV5, idV4, idBack],
                ok: id0 === 'v6-option6' && idV5 === 'v5-option5' && idV4 === 'v1-base-floor1' && idBack === 'v6-option6',
              };
            })()""",
            await_promise=True,
            timeout=60.0,
        )
        results["switchCheck"] = switch_check

        real_failed = [r for r in browser.failed_requests if r.get("error") != "net::ERR_ABORTED"]
        http_errors = [r for r in browser.failed_requests if (r.get("status") or 0) >= 400]
        results["consoleErrors"] = browser.console_errors
        results["pageExceptions"] = browser.page_exceptions
        results["failedRequests"] = real_failed
        results["httpErrors"] = http_errors

    f1_iou2 = results["floorMetrics"]["1"]["wallIoU2px"]
    f2_iou2 = results["floorMetrics"]["2"]["wallIoU2px"]

    all_ok = (
        results["defaultPlanId"] == "v6-option6"
        and results["switchCheck"]["ok"]
        and f1_iou2 >= 0.98
        and f2_iou2 >= 0.98
        and len(results["consoleErrors"]) == 0
        and len(results["pageExceptions"]) == 0
        and len(results["failedRequests"]) == 0
        and len(results["httpErrors"]) == 0
    )
    results["allOk"] = all_ok

    with open(os.path.join(SCRIPT_DIR, "audit_v6_complete_results.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print(
        f"[audit-v6] SUMMARY: allOk={all_ok} | default={results['defaultPlanId']} "
        f"| F1_IoU2px={f1_iou2*100:.1f}% | F2_IoU2px={f2_iou2*100:.1f}% "
        f"| switchOk={results['switchCheck']['ok']} "
        f"| errors={len(results['consoleErrors'])}/{len(results['pageExceptions'])}/{len(results['failedRequests'])}"
    )
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
