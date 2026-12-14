#!/usr/bin/env python3
"""Combined automated critic verification for:
  A) v5 Floor 2 Upper-Porch Door <-> Top-of-Stairs Window Swap (#137-#138)
  B) East Street-to-Entrances Stone Pathways, Driveway & Street (#139-#141)

Checks:
1. Programmatic validation of v5 house-plan.json openings + shared site-geo.json pathways.
2. v5 Floor 1 & Floor 2 Ortho-BEV `critic-mask` Wall IoU via `cad_wall_analyzer.js`
   (confirming ~98-100% 2px Wall IoU and pathways/fence cleanly hidden in critic-mask).
3. Close-up 3D exterior & top-of-stairs interior captures of Floor 2 stairwell & upper porch
   (plus 1280x800 timeline screenshot `timeline_v5_f2_porch_door_fixed.png`).
4. East aerial, NE street-level, SE street-level, Lawn, Sketch, CAD-underlay-ON (v5 & v4),
   and v4 realistic exterior captures of the new East stone pathways & asphalt street
   (plus 1280x800 timeline screenshot `timeline_east_pathways_aerial.png`).
5. Zero console errors, zero page exceptions, zero HTTP >= 400 / 404s.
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
    with open(out_path, "wb") as f:
        f.write(base64.b64decode(b64))


def main():
    out_dir = os.path.join(SCRIPT_DIR, "captures")
    os.makedirs(out_dir, exist_ok=True)

    # ------------------------------------------------------------------
    # 1. Programmatic JSON Checks (v5 house-plan.json & site-geo.json)
    # ------------------------------------------------------------------
    v5_plan_path = os.path.join(PUBLIC_DIR, "plans", "v5-option5", "house-plan.json")
    with open(v5_plan_path, "r", encoding="utf-8") as f:
        v5_plan = json.load(f)

    hall_south_openings = []
    stair_east_openings = []
    for w in v5_plan.get("walls", []):
        if w.get("id") == "f2_w_hallway_south":
            hall_south_openings = w.get("openings", [])
        elif w.get("id") == "f2_w_stairwell_east":
            stair_east_openings = w.get("openings", [])

    porch_door_ok = any(
        o.get("id") == "o_f2_roof_terrace_door"
        and o.get("kind") in ("door", "sliding_door")
        and float(o.get("sillHeight", 1.0)) <= 0.05
        for o in hall_south_openings
    )
    stair_win_ok = any(
        o.get("id") == "o_f2_stairwell_e_win"
        and o.get("kind") == "window"
        and float(o.get("sillHeight", 0.0)) >= 0.80
        for o in stair_east_openings
    )
    print(f"[verify] F2 swap JSON check: porchDoorOk={porch_door_ok} | stairWinOk={stair_win_ok}")
    print(f"  f2_w_hallway_south openings: {hall_south_openings}")
    print(f"  f2_w_stairwell_east openings: {stair_east_openings}")

    site_geo_path = os.path.join(PUBLIC_DIR, "world", "site-geo.json")
    with open(site_geo_path, "r", encoding="utf-8") as f:
        site_geo = json.load(f)

    geo_pathways = site_geo.get("pathways") or []
    print(f"[verify] site-geo.json pathways count: {len(geo_pathways)}")
    for p in geo_pathways:
        pts = p.get("polygon") or p.get("points") or []
        print(f"  - {p.get('id')} ({p.get('kind') or p.get('type') or p.get('material')}) pts={len(pts)}")
    pathways_json_ok = isinstance(geo_pathways, list) and len(geo_pathways) >= 3

    pi = v5_plan["meta"]["planImage"]
    wb = pi["worldBounds"]
    ortho_w, ortho_h = int(pi["pixelWidth"]) // 2, int(pi["pixelHeight"]) // 2

    with open(os.path.join(SCRIPT_DIR, "cad_wall_analyzer.js"), "r", encoding="utf-8") as f:
        analyzer_js = f.read()

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    results = {
        "porchDoorOk": porch_door_ok,
        "stairWinOk": stair_win_ok,
        "pathwaysJsonOk": pathways_json_ok,
        "geoPathwayCount": len(geo_pathways),
        "floorMetrics": {},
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
        # 2. Load v5-option5
        # ------------------------------------------------------------------
        browser.navigate("http://livne.local/livne-house-3d/?plan=v5-option5")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)

        site_info_v5 = browser.eval_js(
            "(() => window.__HOUSE_APP__.getSiteInfo ? window.__HOUSE_APP__.getSiteInfo() : null)()"
        )
        results["siteInfoV5"] = site_info_v5
        print("[verify] v5 siteInfo pathway/fence summary:", json.dumps({
            "fenceMetrics": (site_info_v5 or {}).get("fenceMetrics"),
            "pathwaySummary": (site_info_v5 or {}).get("pathwaySummary"),
        }, indent=2))

        # ------------------------------------------------------------------
        # 2a. Wall IoU via Ortho-BEV Critic Mask for Floor 1 & Floor 2
        # ------------------------------------------------------------------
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
            mask_path = os.path.join(out_dir, f"swap_v5_f{fl_num}_critic_mask.png")
            mask_bytes = browser.screenshot(mask_path)
            mask_data_url = "data:image/png;base64," + base64.b64encode(mask_bytes).decode("ascii")

            payload = json.dumps({
                "cadUrl": f"/livne-house-3d/plans/v5-option5/{cad_file}",
                "criticMaskDataUrl": mask_data_url,
                "worldBounds": wb,
                "floorLabel": f"v5 FLOOR {fl_num} ALIGNMENT DIFF",
            })
            res = browser.eval_js(
                f"window.__RUN_CAD_WALL_ANALYSIS__({payload})",
                await_promise=True,
                timeout=60.0,
            )
            save_data_url_png(
                res.pop("diffPngDataUrl"),
                os.path.join(SCRIPT_DIR, f"swap_v5_f{fl_num}_alignment_diff.png"),
            )
            results["floorMetrics"][str(fl_num)] = res["metrics"]
            m = res["metrics"]
            print(
                f"[verify] v5 Floor {fl_num} Wall IoU: {m['wallIoU']*100:.1f}% "
                f"(2px tol: {m['wallIoU2px']*100:.1f}%) | Recall={m['wallRecall']*100:.1f}% | Prec={m['wallPrecision']*100:.1f}%"
            )

        # Also capture Floor 1 Ortho-BEV with CAD underlay ON (verify pathways do NOT z-fight/cover CAD!)
        call_app(
            """
            app.setHudVisible(false);
            app.setViewMode('ortho-bev');
            app.setRenderMode('realistic');
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setFurnitureVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.50);
            app.setParcelOverlayVisible(true);
            app.setFenceVisible(true);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "pathways_v5_cad_underlay_ortho.png"))

        # Capture Floor 2 Ortho-BEV with CAD underlay ON (verify door/window align with F2 CAD!)
        call_app(
            """
            app.setFloorView('2');
            app.setPlanUnderlay('cad');
            app.setOpacity(0.55);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "f2_swap_ortho_cad.png"))

        # ------------------------------------------------------------------
        # 2b. Switch back to 1280x800 for 3D Exterior & Interior Visual QA
        # ------------------------------------------------------------------
        browser.set_viewport(1280, 800, scale=1)
        browser.wait_frames(3)

        # --- PART A: Floor 2 Upper-Porch Door <-> Top-of-Stairs Window ---
        # Hero exterior view from upper roof terrace looking at BOTH the sliding door
        # (f2_w_hallway_south) and stairwell window (f2_w_stairwell_east)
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
            app.setSunTime(15.0);
            app.setCamera([3.6, 6.2, 4.0], [-0.1, 4.5, -0.9]);
            """,
            frames=6,
        )
        shot_f2_ext = os.path.join(out_dir, "f2_swap_exterior_porch.png")
        browser.screenshot(shot_f2_ext)
        shutil.copy2(shot_f2_ext, os.path.join(BRAIN_DIR, "timeline_v5_f2_porch_door_fixed.png"))

        # Cutaway Floor 2 view (ceiling OFF, floorView='2') showing stairwell landing + door + window clearly
        call_app(
            """
            app.setHudVisible(false);
            app.setFloorView('2');
            app.setCeilingVisible(false);
            app.setCamera([4.2, 8.2, 4.2], [-0.4, 4.4, -1.2]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "f2_swap_cutaway_porch.png"))

        # Interior view from top of stairs (+3.50 landing) looking south/southwest toward door & window
        call_app(
            """
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setCamera([0.8, 5.15, -3.4], [-0.05, 4.55, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "f2_swap_interior_top_stairs.png"))

        # Second interior angle standing right at top of stairs looking SE across both openings
        call_app(
            """
            app.setCamera([-1.35, 5.15, -2.1], [0.55, 4.60, -0.75]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "f2_swap_interior_landing_se.png"))

        # --- PART B: East Street-to-Entrances Stone Pathways & Driveway ---
        # Hero East Aerial View (1280x800, full HUD -> timeline screenshot!)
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
            app.setCamera([28.5, 14.5, 13.5], [10.0, 0.8, -0.5]);
            """,
            frames=6,
        )
        shot_path_aerial = os.path.join(out_dir, "pathways_east_aerial.png")
        browser.screenshot(shot_path_aerial)
        shutil.copy2(shot_path_aerial, os.path.join(BRAIN_DIR, "timeline_east_pathways_aerial.png"))

        # Street-level perspective 1: Looking from East asphalt street through NE opening to Floor 2 exterior stairs
        call_app(
            """
            app.setHudVisible(false);
            app.setCamera([19.8, 2.5, -6.2], [9.0, 0.8, -8.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "pathways_street_ne_closeup.png"))

        # Street-level perspective 2: Looking from East asphalt street through SE opening to parking & main entrance
        call_app(
            """
            app.setCamera([21.8, 3.2, 5.6], [7.2, 0.8, 4.0]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "pathways_street_se_closeup.png"))

        # Lawn Mode (East Aerial)
        call_app(
            """
            app.setHudVisible(true);
            app.setWorldMode('lawn');
            app.setCamera([28.5, 14.5, 13.5], [10.0, 0.8, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "pathways_lawn_mode.png"))

        # Sketch Mode (East Aerial)
        call_app(
            """
            app.setWorldMode('real-world');
            app.setRenderMode('sketch');
            app.setCamera([27.5, 13.5, 12.5], [10.0, 0.8, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "pathways_sketch_mode.png"))

        # CAD Underlay ON in Perspective X-Ray (verify NO z-fighting over the CAD paper!)
        call_app(
            """
            app.setRenderMode('realistic');
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.45);
            app.setCamera([24.0, 15.5, 11.0], [9.5, 0.5, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "pathways_cad_underlay_persp.png"))

        # ------------------------------------------------------------------
        # 3. Verify Shared Pathways on v4 (v1-base-floor1)
        # ------------------------------------------------------------------
        browser.navigate("http://livne.local/livne-house-3d/?plan=v1-base-floor1")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)

        call_app(
            """
            app.setHudVisible(true);
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setWorldMode('real-world');
            app.setCeilingVisible(false);
            app.setFurnitureVisible(true);
            app.setParcelOverlayVisible(true);
            app.setNeighborsVisible(true);
            app.setFenceVisible(true);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setSunDate('2026-06-21');
            app.setSunTime(10.0);
            app.setCamera([28.0, 14.5, 13.0], [10.0, 0.8, -0.5]);
            """,
            frames=6,
        )
        browser.screenshot(os.path.join(out_dir, "pathways_v4_east_aerial.png"))

        # Verify v4 Colored Plan underlay ON has zero z-fighting with pathways
        call_app(
            """
            app.setPlanUnderlay('colored');
            app.setOpacity(0.45);
            app.setCamera([24.0, 15.5, 11.0], [9.5, 0.5, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "pathways_v4_colored_underlay.png"))

        # ------------------------------------------------------------------
        # 4. Console / Exception / Network Audit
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

    f1_iou2 = results["floorMetrics"]["1"]["wallIoU2px"]
    f2_iou2 = results["floorMetrics"]["2"]["wallIoU2px"]

    all_ok = (
        porch_door_ok
        and stair_win_ok
        and pathways_json_ok
        and f1_iou2 >= 0.95
        and f2_iou2 >= 0.98
        and len(results["consoleErrors"]) == 0
        and len(results["pageExceptions"]) == 0
        and len(results["failedRequests"]) == 0
        and len(results["httpErrors"]) == 0
    )
    results["allOk"] = all_ok

    summary_path = os.path.join(SCRIPT_DIR, "f2_swap_and_pathways_results.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print(
        f"[verify] SUMMARY: allOk={all_ok} | porchDoorOk={porch_door_ok} | stairWinOk={stair_win_ok} "
        f"| pathwaysJsonOk={pathways_json_ok} | F1_IoU2px={f1_iou2*100:.1f}% | F2_IoU2px={f2_iou2*100:.1f}% "
        f"| consoleErrors={len(results['consoleErrors'])} | pageExceptions={len(results['pageExceptions'])} "
        f"| failedRequests={len(results['failedRequests'])}"
    )
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
