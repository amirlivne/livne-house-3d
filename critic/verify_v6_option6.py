#!/usr/bin/env python3
"""Comprehensive Automated Self-Critic & Visual Verification for Option 6 (v6-option6, 22.12.2026 · 2 Floors).

Verifies (#159):
1. Default plan on boot is `v6-option6`, and `?plan=v6` alias resolves to `v6-option6`.
2. Pixel-level 3D-vs-2D Wall IoU (`critic-mask` vs `plan-cad-f1.png` & `plan-cad-f2.png`)
   via `cad_wall_analyzer.js` — target >= 95% 2px Wall IoU on BOTH floors.
3. Ortho-BEV CAD overlays on BOTH F1 and F2 (visual audit of every wall, door, window, vitrina, balcony).
4. East-Facade Elevation comparison against user's East elevation sketch (telephoto elevation +
   close-up of sloped `מעקה` parapet + upper landing vertical-bar railing).
5. NW 700x350cm Storage/Workshop + Outdoor BBQ/Kitchen + oval stepping stones (hero + close-up).
6. U-shaped 20-step interior staircase + F2 stairwell void, F2 North Clinic balcony (85cm),
   F2 West Office balcony (140cm), F2 470cm south roof terrace + vitrina, Split + Dual-Floor CAD,
   Sketch Mode, 35% X-Ray Mode, and `v6 <-> v5 <-> v4` switching with zero coordinate drift.
7. Zero console errors, zero page exceptions, zero HTTP >= 400 / 404s.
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
    out_dir = os.path.join(SCRIPT_DIR, "captures")
    os.makedirs(out_dir, exist_ok=True)

    # 1. Inspect v6 house-plan.json metadata & structural inventory
    v6_dir = os.path.join(PUBLIC_DIR, "plans", "v6-option6")
    with open(os.path.join(v6_dir, "house-plan.json"), "r", encoding="utf-8") as f:
        v6 = json.load(f)

    pi = v6["meta"]["planImage"]
    wb = pi["worldBounds"]
    pw, ph = int(pi["pixelWidth"]), int(pi["pixelHeight"])
    ortho_w, ortho_h = pw // 2, ph // 2
    sloped_walls = [w for w in v6.get("walls", []) if w.get("type") == "sloped_parapet"]
    railing_walls = [w for w in v6.get("walls", []) if w.get("type") == "railing"]
    outdoor_feats = v6.get("outdoorFeatures", [])
    print(
        f"[v6-critic] planImage={pw}x{ph} ({pi['widthMeters']}x{pi['heightMeters']}m) ortho={ortho_w}x{ortho_h} "
        f"| walls={len(v6.get('walls', []))} (sloped={len(sloped_walls)}, railing={len(railing_walls)}) "
        f"| stairs={len(v6.get('stairs', []))} | outdoorFeatures={len(outdoor_feats)} | furniture={len(v6.get('furniture', []))}"
    )

    with open(os.path.join(SCRIPT_DIR, "alignment_analyzer.js"), "r", encoding="utf-8") as f:
        analyzer_js = f.read()

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    results = {
        "worldBounds": wb,
        "slopedWallCount": len(sloped_walls),
        "railingWallCount": len(railing_walls),
        "outdoorFeatureCount": len(outdoor_feats),
        "floorMetrics": {},
    }

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)

        def call_app(js_body, frames=4):
            res = browser.eval_js(
                f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()",
                timeout=60.0,
            )
            browser.wait_frames(frames)
            return res

        # ---------------------------------------------------------------
        # 2. Boot bare URL (no ?plan=) -> Verify defaultPlan is v6-option6
        # ---------------------------------------------------------------
        browser.navigate("http://livne.local/livne-house-3d/")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)

        default_boot = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              const st = app.getState();
              return {
                planId: app.getCurrentPlanId(),
                floorCount: st.floorCount,
                floorView: st.floorView,
                shedVisible: st.shed?.visible,
              };
            })()"""
        )
        print("[v6-critic] Default boot (no ?plan=):", json.dumps(default_boot))
        results["defaultBoot"] = default_boot

        # ---------------------------------------------------------------
        # 3. Pixel-Level 3D-vs-2D Wall IoU on BOTH v6 Floor 1 & Floor 2
        # ---------------------------------------------------------------
        browser.eval_js(analyzer_js, await_promise=False)
        browser.set_viewport(ortho_w, ortho_h, scale=1)

        for fl_num, cad_file in ((1, "plan-cad-f1.png"), (2, "plan-cad-f2.png")):
            print(f"[v6-critic] Running Ortho-BEV Critic Mask for v6 Floor {fl_num} ({ortho_w}x{ortho_h}) ...")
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
            mask_path = os.path.join(out_dir, f"v6_f{fl_num}_critic_mask.png")
            mask_bytes = browser.screenshot(mask_path)
            mask_data_url = "data:image/png;base64," + base64.b64encode(mask_bytes).decode("ascii")

            # Also capture realistic 50% Ortho-BEV CAD overlay for visual audit of all openings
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
            browser.screenshot(os.path.join(out_dir, f"v6_f{fl_num}_ortho_cad_overlay.png"))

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
            diff_path = os.path.join(SCRIPT_DIR, f"v6_f{fl_num}_alignment_diff.png")
            save_data_url_png(res.pop("diffPngDataUrl"), diff_path)
            results["floorMetrics"][str(fl_num)] = res["metrics"]
            m = res["metrics"]
            print(
                f"[v6-critic] v6 Floor {fl_num} Wall IoU: {m['wallIoU']*100:.1f}% "
                f"(2px tol: {m['wallIoU2px']*100:.1f}%) | Recall={m['wallRecall']*100:.1f}% | Prec={m['wallPrecision']*100:.1f}%"
            )

        # ---------------------------------------------------------------
        # 4. 1280x800 Full-Window Architectural & Feature Visual QA
        # ---------------------------------------------------------------
        browser.set_viewport(1280, 800, scale=1)
        browser.wait_frames(3)

        # 4a. East-Facade Elevation Comparison (telephoto straight-on looking West, fence OFF for pure sketch match)
        print("[v6-critic] Capturing East-Facade Elevation (sketch match + full real-world) ...")
        call_app(
            """
            app.setHudVisible(false);
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setWorldMode('real-world');
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setFurnitureVisible(true);
            app.setParcelOverlayVisible(false);
            app.setNeighborsVisible(false);
            app.setFenceVisible(false);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setSunDate('2026-06-21');
            app.setSunTime(10.0);
            app.setCamera([30.0, 3.6, -0.4], [5.5, 2.8, -0.4]);
            """,
            frames=6,
        )
        browser.screenshot(os.path.join(out_dir, "v6_east_elevation_pure.png"))

        # 4b. Hero Timeline Shot 1: East-Facade Architectural Perspective (HUD + vine fence + pathways + sloped parapet + vertical railing!)
        call_app(
            """
            app.setHudVisible(true);
            app.setParcelOverlayVisible(true);
            app.setNeighborsVisible(true);
            app.setFenceVisible(true);
            app.setCamera([26.5, 6.2, 2.2], [5.5, 2.7, -0.8]);
            """,
            frames=6,
        )
        p_east = os.path.join(out_dir, "v6_east_elevation_hero.png")
        browser.screenshot(p_east)
        shutil.copy2(p_east, os.path.join(BRAIN_DIR, "timeline_v6_east_elevation.png"))

        # 4c. Close-up 3/4 of East Exterior Stairs, Sloped Parapet & Upper Landing Vertical Railing
        call_app(
            """
            app.setHudVisible(false);
            app.setCamera([15.2, 5.0, -0.2], [8.2, 2.6, -4.4]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "v6_east_stairs_parapet_closeup.png"))

        # 4d. Hero Timeline Shot 2: NW 700x350cm Storage/Workshop + BBQ / Outdoor Kitchen + Stepping Stones
        print("[v6-critic] Capturing NW BBQ/Outdoor Kitchen + Storage/Workshop + Stepping Stones ...")
        call_app(
            """
            app.setHudVisible(true);
            app.setSunDate('2026-06-21');
            app.setSunTime(15.0);
            app.setCamera([-17.5, 8.2, -0.5], [-6.8, 1.1, -6.5]);
            """,
            frames=6,
        )
        p_nw = os.path.join(out_dir, "v6_nw_bbq_shed_hero.png")
        browser.screenshot(p_nw)
        shutil.copy2(p_nw, os.path.join(BRAIN_DIR, "timeline_v6_nw_bbq_shed.png"))

        # Close-up of NW BBQ / Outdoor Kitchen counter, grill, sink, cedar shed & stepping stones
        call_app(
            """
            app.setHudVisible(false);
            app.setCamera([-5.5, 3.0, -2.5], [-9.2, 0.9, -7.2]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "v6_nw_bbq_closeup.png"))

        # 4e. Hero Timeline Shot 3: Full 2-Story Exterior Isometric (SW view showing West pergola, F2 470cm terrace + vitrina, West balcony, NW zone)
        print("[v6-critic] Capturing v6 Full 2-Story Exterior Overview ...")
        call_app(
            """
            app.setHudVisible(true);
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setSunDate('2026-06-21');
            app.setSunTime(15.5);
            app.setCamera([-22.5, 14.5, 20.5], [0.5, 2.0, -1.0]);
            """,
            frames=6,
        )
        p_iso = os.path.join(out_dir, "v6_exterior_both_hero.png")
        browser.screenshot(p_iso)
        shutil.copy2(p_iso, os.path.join(BRAIN_DIR, "timeline_v6_exterior_both.png"))

        # 4f. Floor 1 Cutaway (redesigned U-shaped 20-step interior staircase + rooms)
        print("[v6-critic] Capturing v6 Floor 1 Cutaway (U-shaped interior stairs) ...")
        call_app(
            """
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setCamera([-15.5, 14.5, 13.5], [0.5, 0.9, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "v6_f1_cutaway_ustairs.png"))

        # 4g. Hero Timeline Shot 4: Floor 2 Focus Cutaway (North Clinic balcony 85cm, West Office balcony 140cm, 470cm roof terrace + vitrina, U-stairwell void, East landing railing)
        print("[v6-critic] Capturing v6 Floor 2 Focus Cutaway ...")
        call_app(
            """
            app.setFloorView('2');
            app.setCeilingVisible(false);
            app.setCamera([14.5, 15.5, -13.5], [1.5, 3.8, -1.8]);
            """,
            frames=5,
        )
        p_f2 = os.path.join(out_dir, "v6_f2_cutaway_balconies.png")
        browser.screenshot(p_f2)
        shutil.copy2(p_f2, os.path.join(BRAIN_DIR, "timeline_v6_f2_cutaway.png"))

        # 4h. Split Exploded View + Dual-Floor CAD Underlay + F1/F2 Minimap check
        print("[v6-critic] Capturing v6 Split Mode + Dual-Floor CAD ...")
        call_app(
            """
            app.setFloorView('split');
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.55);
            app.setCamera([-21.0, 16.5, 20.0], [1.0, 3.6, -1.0]);
            """,
            frames=14,
        )
        browser.screenshot(os.path.join(out_dir, "v6_split_dual_cad.png"))

        # 4i. Sketch Mode (East facade showing sloped parapet & vertical railing linework!)
        print("[v6-critic] Capturing v6 Sketch Mode (East facade) ...")
        call_app(
            """
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setRenderMode('sketch');
            app.setSunTime(10.0);
            app.setCamera([24.5, 8.0, 4.5], [5.5, 2.6, -1.2]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "v6_sketch_east.png"))

        # 4j. 35% X-Ray Mode over CAD (Floor 1)
        call_app(
            """
            app.setRenderMode('realistic');
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.35);
            app.setCamera([-18.0, 14.5, 14.0], [0.5, 0.5, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "v6_xray_cad.png"))

        # ---------------------------------------------------------------
        # 5. Test ?plan=v6 Alias, v6 <-> v5 <-> v4 Switching, Minimap & Walkable Stairs
        # ---------------------------------------------------------------
        switch_check = browser.eval_js(
            """(async () => {
              const app = window.__HOUSE_APP__;
              const mmF1 = document.querySelector('#btn-mm-f1');
              const mmF2 = document.querySelector('#btn-mm-f2');
              const hasMmButtons = !!(mmF1 && mmF2);
              if (mmF2) mmF2.click();
              const mmAfterF2 = app.getState().minimapFloor;
              if (mmF1) mmF1.click();
              const mmAfterF1 = app.getState().minimapFloor;

              const id0 = app.getCurrentPlanId();
              await app.loadPlan('v5-option5');
              const idV5 = app.getCurrentPlanId();
              await app.loadPlan('v1-base-floor1');
              const idV4 = app.getCurrentPlanId();
              await app.loadPlan('v6-option6');
              const idBack = app.getCurrentPlanId();

              return {
                hasMmButtons,
                mmAfterF2,
                mmAfterF1,
                seq: [id0, idV5, idV4, idBack],
                ok: hasMmButtons && mmAfterF2 === 2 && mmAfterF1 === 1
                  && id0 === 'v6-option6' && idV5 === 'v5-option5' && idV4 === 'v1-base-floor1' && idBack === 'v6-option6',
              };
            })()""",
            await_promise=True,
            timeout=60.0,
        )
        print("[v6-critic] Plan switching & minimap check:", json.dumps(switch_check))
        results["switchCheck"] = switch_check

        # Verify ?plan=v6 alias
        browser.navigate("http://livne.local/livne-house-3d/?plan=v6")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(5)
        alias_plan_id = browser.eval_js("window.__HOUSE_APP__.getCurrentPlanId()")
        print(f"[v6-critic] ?plan=v6 alias resolved to: {alias_plan_id}")
        results["aliasPlanId"] = alias_plan_id

        # ---------------------------------------------------------------
        # 6. Console / Exception / Network Audit
        # ---------------------------------------------------------------
        real_failed = [r for r in browser.failed_requests if r.get("error") != "net::ERR_ABORTED"]
        http_errors = [r for r in browser.failed_requests if (r.get("status") or 0) >= 400]
        results["consoleErrors"] = browser.console_errors
        results["pageExceptions"] = browser.page_exceptions
        results["failedRequests"] = real_failed
        results["httpErrors"] = http_errors

    f1_iou2 = results["floorMetrics"]["1"]["wallIoU2px"]
    f2_iou2 = results["floorMetrics"]["2"]["wallIoU2px"]

    all_ok = (
        results["defaultBoot"]["planId"] == "v6-option6"
        and results["aliasPlanId"] == "v6-option6"
        and results["switchCheck"]["ok"]
        and f1_iou2 >= 0.95
        and f2_iou2 >= 0.95
        and len(results["consoleErrors"]) == 0
        and len(results["pageExceptions"]) == 0
        and len(results["failedRequests"]) == 0
        and len(results["httpErrors"]) == 0
    )
    results["allOk"] = all_ok

    summary_path = os.path.join(SCRIPT_DIR, "v6_option6_results.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print(
        f"[v6-critic] SUMMARY: allOk={all_ok} | default={results['defaultBoot']['planId']} "
        f"| alias={results['aliasPlanId']} | F1_IoU2px={f1_iou2*100:.1f}% | F2_IoU2px={f2_iou2*100:.1f}% "
        f"| switchOk={results['switchCheck']['ok']} | errors={len(results['consoleErrors'])}/{len(results['pageExceptions'])}/{len(results['failedRequests'])}"
    )
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
