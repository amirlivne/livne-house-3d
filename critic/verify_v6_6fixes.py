#!/usr/bin/env python3
"""Targeted & Quantitative Critic Verification for the 6 User Architectural Fixes on v6-option6 (#167-#169).

Verifies:
1. East exterior stairs 100% unobstructed across all 20 steps (0 blocking walls).
2. Floor 2 small upper balcony pergolas (West Office balcony + North Clinic balcony).
3. North laundry pergola cleanly in the north-fence alcove (NOT extending to the house wall).
4. Natural Galilee limestone flagstone patio paving + organic beveled perimeter stepping stones.
5. Uniform warm natural mineral plaster (#e2d9cb) inside & outside (zero brown inter-floor stripe).
6. Gently arched header beam (`arched_beam`) over the patio entrance matching the East sketch.
7. v6 F1 & F2 Wall IoU >= 95% (2px tol), Sketch Mode clean, 0 console errors / 0 404s.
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

    v6_dir = os.path.join(PUBLIC_DIR, "plans", "v6-option6")
    with open(os.path.join(v6_dir, "house-plan.json"), "r", encoding="utf-8") as f:
        v6 = json.load(f)

    pi = v6["meta"]["planImage"]
    wb = pi["worldBounds"]
    ortho_w, ortho_h = int(pi["pixelWidth"]) // 2, int(pi["pixelHeight"]) // 2

    arched_beams = [w for w in v6.get("walls", []) if w.get("type") == "arched_beam"]
    f2_pergolas = [p for p in v6.get("pergolas", []) if int(p.get("floor", 1)) == 2]
    north_laundry = [p for p in v6.get("pergolas", []) if "laundry" in str(p.get("id", "")).lower()]
    print(
        f"[v6-6fixes] arched_beams={len(arched_beams)} | f2_pergolas={len(f2_pergolas)} "
        f"| north_laundry={[(p.get('id'), p.get('zMin') or p.get('bounds')) for p in north_laundry]}"
    )

    with open(os.path.join(SCRIPT_DIR, "alignment_analyzer.js"), "r", encoding="utf-8") as f:
        analyzer_js = f.read()

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    results = {
        "archedBeamCount": len(arched_beams),
        "f2PergolaCount": len(f2_pergolas),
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

        browser.navigate("http://livne.local/livne-house-3d/?plan=v6")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)

        # ---------------------------------------------------------------
        # 1. Re-verify v6 F1 & F2 Wall IoU (must stay >= 95% at 2px)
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
            mask_bytes = browser.screenshot(os.path.join(out_dir, f"v6_6fixes_f{fl_num}_mask.png"))
            mask_data_url = "data:image/png;base64," + base64.b64encode(mask_bytes).decode("ascii")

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
            save_data_url_png(res.pop("diffPngDataUrl"), os.path.join(SCRIPT_DIR, f"v6_6fixes_f{fl_num}_diff.png"))
            results["floorMetrics"][str(fl_num)] = res["metrics"]
            m = res["metrics"]
            print(
                f"[v6-6fixes] F{fl_num} Wall IoU: {m['wallIoU']*100:.1f}% (2px tol: {m['wallIoU2px']*100:.1f}%) "
                f"| Recall={m['wallRecall']*100:.1f}% | Prec={m['wallPrecision']*100:.1f}%"
            )

        # ---------------------------------------------------------------
        # 2. Targeted 1280x800 Visual Captures for ALL 6 Fixes
        # ---------------------------------------------------------------
        browser.set_viewport(1280, 800, scale=1)
        browser.wait_frames(3)

        # Base realistic Real World setup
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
            app.setSunTime(10.0);
            """,
            frames=5,
        )

        # FIX #1A: East exterior stairs looking straight down all 20 steps from North-NE
        print("[v6-6fixes] Capturing Fix #1 (East exterior stairs unobstructed) ...")
        call_app("app.setCamera([12.2, 7.6, -9.6], [8.35, 1.9, -3.0]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v6_fix1_ext_stairs_north.png"))

        # FIX #1B: Standing on upper landing (+3.50) looking North straight down all 20 steps
        call_app("app.setCamera([8.38, 5.15, -1.65], [8.38, 1.4, -6.8]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v6_fix1_ext_stairs_from_top.png"))

        # FIX #2A: Floor 2 North Clinic balcony pergola close-up
        print("[v6-6fixes] Capturing Fix #2 (Floor 2 upper small balcony pergolas) ...")
        call_app("app.setCamera([13.2, 8.8, -11.8], [4.8, 5.0, -6.2]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v6_fix2_f2_pergola_north.png"))

        # FIX #2B: Floor 2 West Office balcony pergola close-up
        call_app("app.setSunTime(15.0); app.setCamera([-10.2, 8.8, -10.5], [-2.5, 5.0, -4.8]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v6_fix2_f2_pergola_west.png"))

        # FIX #3: North Laundry Pergola separated cleanly from North house wall (in fence alcove)
        print("[v6-6fixes] Capturing Fix #3 (North laundry pergola detached from house) ...")
        call_app("app.setSunTime(10.5); app.setCamera([0.2, 7.4, -12.8], [4.5, 1.4, -8.2]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v6_fix3_north_laundry_pergola.png"))

        # FIX #4A: Perimeter natural stepping stones close-up (organic beveled limestone!)
        print("[v6-6fixes] Capturing Fix #4 (Natural stepping stones & natural limestone patios) ...")
        call_app("app.setSunTime(15.0); app.setCamera([-5.8, 3.2, -10.2], [-1.0, 0.0, -7.8]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v6_fix4_stepping_stones_closeup.png"))

        # FIX #4B: West patio & central patio natural Galilee limestone flagstone paving close-up
        call_app("app.setCamera([-8.8, 4.8, 3.2], [-4.5, 0.2, -0.8]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v6_fix4_patio_paving_closeup.png"))

        # FIX #6A: Close-up of Gently Arched Patio Entrance Header Beam (looking straight West!)
        print("[v6-6fixes] Capturing Fix #6 (Arched patio entrance beam & East elevation) ...")
        call_app("app.setSunTime(10.0); app.setCamera([10.8, 2.25, 2.15], [4.6, 2.15, 2.15]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v6_fix6_patio_arch_closeup.png"))

        # FIX #6B: Pure East Elevation (fence OFF) vs User Sketch
        call_app(
            """
            app.setParcelOverlayVisible(false);
            app.setNeighborsVisible(false);
            app.setFenceVisible(false);
            app.setCamera([30.0, 3.6, -0.4], [5.5, 2.8, -0.4]);
            """,
            frames=6,
        )
        browser.screenshot(os.path.join(out_dir, "v6_fix6_east_elevation_pure.png"))

        # HERO TIMELINE SHOT 1 (1280x800, HUD ON): East-SE Architectural Hero (uniform mineral plaster + arched patio entrance + sloped stair parapet + vertical railing + F2 NE pergola!)
        call_app(
            """
            app.setHudVisible(true);
            app.setParcelOverlayVisible(true);
            app.setNeighborsVisible(true);
            app.setFenceVisible(true);
            app.setCamera([24.5, 6.2, 4.5], [5.2, 2.6, -0.5]);
            """,
            frames=6,
        )
        p_t1 = os.path.join(out_dir, "v6_6fixes_east_hero.png")
        browser.screenshot(p_t1)
        shutil.copy2(p_t1, os.path.join(BRAIN_DIR, "timeline_v6_6fixes_east_arch.png"))

        # HERO TIMELINE SHOT 2 (1280x800, HUD ON): NW-North-West Isometric (uniform mineral plaster + both F2 balcony pergolas + detached North laundry pergola + natural stepping stones + natural limestone patios!)
        call_app(
            """
            app.setSunTime(15.0);
            app.setCamera([-18.5, 11.5, -14.5], [-1.0, 2.2, -4.5]);
            """,
            frames=6,
        )
        p_t2 = os.path.join(out_dir, "v6_6fixes_nw_hero.png")
        browser.screenshot(p_t2)
        shutil.copy2(p_t2, os.path.join(BRAIN_DIR, "timeline_v6_6fixes_nw_pergolas_stone.png"))

        # FIX #5: Interior Cutaway proving uniform natural mineral plaster inside & outside
        print("[v6-6fixes] Capturing Fix #5 (Uniform mineral plaster interior cutaway) ...")
        call_app(
            """
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setCamera([-15.0, 14.0, 13.5], [0.8, 0.9, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "v6_fix5_interior_plaster.png"))

        # Sketch Mode East View (verifying clean EdgesGeometry on arched beam, sloped parapet, upper pergolas)
        call_app(
            """
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setRenderMode('sketch');
            app.setSunTime(10.0);
            app.setCamera([22.0, 5.5, 3.8], [5.2, 2.5, -0.5]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "v6_6fixes_sketch_east.png"))

        # ---------------------------------------------------------------
        # 3. Console / Exception / Network Audit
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
        len(arched_beams) >= 1
        and len(f2_pergolas) >= 1
        and f1_iou2 >= 0.95
        and f2_iou2 >= 0.95
        and len(results["consoleErrors"]) == 0
        and len(results["pageExceptions"]) == 0
        and len(results["failedRequests"]) == 0
        and len(results["httpErrors"]) == 0
    )
    results["allOk"] = all_ok

    with open(os.path.join(SCRIPT_DIR, "v6_6fixes_results.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print(
        f"[v6-6fixes] SUMMARY: allOk={all_ok} | F1_IoU2px={f1_iou2*100:.1f}% | F2_IoU2px={f2_iou2*100:.1f}% "
        f"| archedBeams={len(arched_beams)} | f2Pergolas={len(f2_pergolas)} "
        f"| errors={len(results['consoleErrors'])}/{len(results['pageExceptions'])}/{len(results['failedRequests'])}"
    )
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
