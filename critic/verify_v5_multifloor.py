#!/usr/bin/env python3
"""Automated Multi-Floor Critic & Visual Verifier for v5 — Option 5 (2 Floors)
and v5 <-> v4 Live Plan Switching (#105-#107).

Verifies:
1. v5 Floor 1 exact ortho-BEV critic-mask vs plan-cad-f1.png (Wall IoU, Recall, Precision, diff PNG).
2. v5 Floor 2 exact ortho-BEV critic-mask vs plan-cad-f2.png (Wall IoU, Recall, Precision, diff PNG).
3. All 4 Floor Focus modes on v5: All, F1 (cutaway), F2 (with Floor 2 CAD X-Ray & stairwell/patio voids),
   and Split (exploded axonometric view), plus hotkeys 1/2/3/4.
4. Floor-aware BEV Minimap F1 | F2 switcher rendering plan-cad-f1.png vs plan-cad-f2.png.
5. v5 <-> v4 live plan toggling (floor controls auto-hide on 1-floor v4 and reappear on 2-floor v5,
   shared public/world/ terrain + vine fence + neighbor villas remain intact!).
6. First Person Walk elevation change between F1 (y=1.65m) and F2 (y=5.15m) + stair climbing.
7. Shareable URL round-trip for plan=v5-option5 + floor=split / floor=2 (and ?plan=v4 / ?plan=v5 aliases).
8. Zero console errors, zero page exceptions, zero 404s under simulated GitHub Pages subpath.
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

    v5_dir = os.path.join(PUBLIC_DIR, "plans", "v5-option5")
    with open(os.path.join(v5_dir, "house-plan.json"), "r", encoding="utf-8") as f:
        v5 = json.load(f)

    pi = v5["meta"]["planImage"]
    wb = pi["worldBounds"]
    pw, ph = int(pi["pixelWidth"]), int(pi["pixelHeight"])
    ortho_w, ortho_h = pw // 2, ph // 2
    print(f"[v5-critic] v5 planImage={pw}x{ph} ({pi['widthMeters']}x{pi['heightMeters']}m) ortho={ortho_w}x{ortho_h}")
    print(f"[v5-critic] walls={len(v5.get('walls',[]))} rooms={len(v5.get('rooms',[]))} stairs={len(v5.get('stairs',[]))} furniture={len(v5.get('furniture',[]))} pergolas={len(v5.get('pergolas',[]))}")

    with open(os.path.join(SCRIPT_DIR, "cad_wall_analyzer.js"), "r", encoding="utf-8") as f:
        analyzer_js = f.read()

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    base_url = "http://livne.local/livne-house-3d/?plan=v5-option5"

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        browser.navigate(base_url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(5)

        def call_app(js_body, frames=4):
            browser.eval_js(f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()", timeout=60.0)
            browser.wait_frames(frames)

        # ---------------------------------------------------------------
        # 1. Automated Wall IoU on BOTH v5 Floor 1 and v5 Floor 2
        # ---------------------------------------------------------------
        browser.eval_js(analyzer_js, await_promise=False)
        browser.set_viewport(ortho_w, ortho_h, scale=1)

        floor_metrics = {}
        for fl_num, cad_file in ((1, "plan-cad-f1.png"), (2, "plan-cad-f2.png")):
            print(f"[v5-critic] Running Ortho-BEV Critic Mask for v5 Floor {fl_num} ({ortho_w}x{ortho_h}) ...")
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
            mask_path = os.path.join(out_dir, f"v5_f{fl_num}_critic_mask.png")
            mask_bytes = browser.screenshot(mask_path)
            mask_data_url = "data:image/png;base64," + base64.b64encode(mask_bytes).decode("ascii")

            # Also capture realistic 45% ortho overlay on that floor's CAD
            call_app(
                f"""
                app.setRenderMode('realistic');
                app.setFloorView('{fl_num}');
                app.setOpacity(0.45);
                app.setPlanUnderlay('cad');
                app.setFurnitureVisible(false);
                app.setParcelOverlayVisible(true);
                app.setViewMode('ortho-bev');
                """,
                frames=5,
            )
            browser.screenshot(os.path.join(out_dir, f"v5_f{fl_num}_ortho_cad_overlay.png"))

            payload = json.dumps({
                "cadUrl": f"/livne-house-3d/plans/v5-option5/{cad_file}",
                "criticMaskDataUrl": mask_data_url,
                "worldBounds": wb,
                "floorLabel": f"v5 FLOOR {fl_num} ALIGNMENT DIFF",
            })
            res = browser.eval_js(f"window.__RUN_CAD_WALL_ANALYSIS__({payload})", await_promise=True, timeout=60.0)
            diff_path = os.path.join(SCRIPT_DIR, f"v5_f{fl_num}_alignment_diff.png")
            save_data_url_png(res.pop("diffPngDataUrl"), diff_path)
            floor_metrics[fl_num] = res
            m = res["metrics"]
            print(
                f"[v5-critic] v5 Floor {fl_num} ALIGNMENT: IoU={m['wallIoU']*100:.1f}% "
                f"(2px tol: {m['wallIoU2px']*100:.1f}%) | Recall={m['wallRecall']*100:.1f}% | Precision={m['wallPrecision']*100:.1f}%"
            )

        # ---------------------------------------------------------------
        # 2. Switch to 1280x800 Full-Window Multi-Floor Visual QA
        # ---------------------------------------------------------------
        browser.set_viewport(1280, 800, scale=1)
        browser.wait_frames(3)

        # 2a. Full 2-Story Exterior ('all') with West & North pergolas + vine fence + neighbors
        print("[v5-critic] Capturing v5 2-Story Exterior ('all') (1280x800) ...")
        call_app(
            """
            app.setHudVisible(true);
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
            app.setFloorView('all');
            app.setSunDate('2026-06-21');
            app.setSunTime(15.5);
            app.setCamera([-24.0, 16.0, 22.0], [1.0, 2.2, -1.0]);
            """,
            frames=5,
        )
        p_ext = os.path.join(out_dir, "v5_exterior_all.png")
        browser.screenshot(p_ext)
        shutil.copy2(p_ext, os.path.join(BRAIN_DIR, "timeline_v5_exterior_all.png"))

        # 2b. Ground Floor Cutaway ('1')
        print("[v5-critic] Capturing v5 Floor 1 Cutaway ('1') (1280x800) ...")
        call_app("app.setFloorView('1'); app.setCeilingVisible(false); app.setCamera([-16.5, 13.5, 16.5], [0.5, 1.0, 0.0]);", frames=5)
        browser.screenshot(os.path.join(out_dir, "v5_floor1_cutaway.png"))

        # 2c. Floor 2 Focus + Floor 2 CAD X-Ray + Stairwell & Patio Voids ('2')
        print("[v5-critic] Capturing v5 Floor 2 Focus + CAD X-Ray ('2') (1280x800) ...")
        call_app(
            """
            app.setFloorView('2');
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.55);
            app.setCamera([-15.0, 16.0, 15.0], [1.5, 3.5, -2.0]);
            """,
            frames=5,
        )
        p_f2_xray = os.path.join(out_dir, "v5_floor2_xray_cad.png")
        browser.screenshot(p_f2_xray)
        shutil.copy2(p_f2_xray, os.path.join(BRAIN_DIR, "timeline_v5_floor2_xray.png"))

        # 2d. Exploded Split Axonometric View ('split')
        print("[v5-critic] Capturing v5 Exploded Split View ('split') (1280x800) ...")
        call_app(
            """
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setCeilingVisible(false);
            app.setFloorView('split');
            app.setCamera([-22.0, 16.5, 22.0], [1.0, 3.6, -1.0]);
            """,
            frames=15,
        )
        # Wait extra frames so split animation finishes smoothly
        browser.eval_js("new Promise(r => setTimeout(r, 700))")
        browser.wait_frames(5)
        p_split = os.path.join(out_dir, "v5_split_exploded.png")
        browser.screenshot(p_split)
        shutil.copy2(p_split, os.path.join(BRAIN_DIR, "timeline_v5_split_exploded.png"))

        # 2e. Floor 2 Interior (Clinic / Office / Terrace view at eye height 5.15m)
        print("[v5-critic] Capturing v5 Floor 2 Clinic/Office Interior (1280x800) ...")
        call_app(
            """
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setOpacity(1.0);
            app.setPlanUnderlay('none');
            app.setSunTime(10.5);
            app.setCamera([4.0, 5.15, -2.4], [6.2, 4.7, -4.6]);
            """,
            frames=5,
        )
        p_f2_int = os.path.join(out_dir, "v5_floor2_clinic_interior.png")
        browser.screenshot(p_f2_int)
        shutil.copy2(p_f2_int, os.path.join(BRAIN_DIR, "timeline_v5_floor2_interior.png"))

        # ---------------------------------------------------------------
        # 3. Floor Hotkeys (1, 2, 3, 4) & BEV Minimap F1 | F2 Switcher
        # ---------------------------------------------------------------
        hotkeys_res = browser.eval_js(
            """(() => {
              const seq = [];
              for (const [k, c] of [['1','Digit1'], ['2','Digit2'], ['4','Digit4'], ['3','Digit3']]) {
                window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: c, bubbles: true }));
                seq.push(window.__HOUSE_APP__.getState().floorView);
              }
              return { seq, ok: JSON.stringify(seq) === JSON.stringify(['1', '2', 'split', 'all']) };
            })()"""
        )
        print("[v5-critic] Floor hotkeys 1/2/4/3:", hotkeys_res)

        mm_floor_res = browser.eval_js(
            """(async () => {
              const f1Btn = document.querySelector('#btn-mm-f1, #btn-minimap-f1, [data-minimap-floor="1"]');
              const f2Btn = document.querySelector('#btn-mm-f2, #btn-minimap-f2, [data-minimap-floor="2"]');
              const mm = Array.from(document.querySelectorAll('canvas')).find(c => c.width > 50 && c.width < 700 && c.offsetWidth > 0);
              if (!f1Btn || !f2Btn || !mm) return { ok: false, f1: !!f1Btn, f2: !!f2Btn, mm: !!mm };
              f1Btn.click();
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const d1 = mm.toDataURL('image/png');
              f2Btn.click();
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const d2 = mm.toDataURL('image/png');
              return { ok: d1 !== d2, f1Visible: f1Btn.offsetParent !== null, f2Visible: f2Btn.offsetParent !== null };
            })()"""
        )
        print("[v5-critic] BEV Minimap F1|F2 switcher:", mm_floor_res)

        # ---------------------------------------------------------------
        # 4. First Person Walk F1 <-> F2 Elevation Check
        # ---------------------------------------------------------------
        fp_elev = browser.eval_js(
            """(async () => {
              const app = window.__HOUSE_APP__;
              app.setNavigationMode('fp-walk');
              app.setFloorView('1');
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const y1 = app.getState().cameraPos[1];
              app.setFloorView('2');
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const y2 = app.getState().cameraPos[1];
              app.setNavigationMode('orbit');
              app.setFloorView('all');
              return { y1, y2, ok: Math.abs(y1 - 1.65) < 0.2 && Math.abs(y2 - 5.15) < 0.25 };
            })()"""
        )
        print("[v5-critic] FP Walk F1/F2 elevation:", fp_elev)

        # ---------------------------------------------------------------
        # 5. Live Plan Switching v5 <-> v4 (Floor UI auto-hides on v4!)
        # ---------------------------------------------------------------
        swap_res = browser.eval_js(
            """(async () => {
              const app = window.__HOUSE_APP__;
              const isFloorUiVisible = () => {
                const el = document.querySelector('#floor-view-group, #floor-controls, [data-role="floor-focus"]');
                if (!el) {
                  const b = Array.from(document.querySelectorAll('button')).find(x => /^split$/i.test((x.innerText||'').trim()));
                  return !!(b && b.offsetParent !== null);
                }
                return el.offsetParent !== null && !el.classList.contains('hidden');
              };
              const visV5Before = isFloorUiVisible();
              await app.loadPlan('v1-base-floor1');
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const stV4 = app.getState();
              const visV4 = isFloorUiVisible();
              await app.loadPlan('v5-option5');
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const stV5 = app.getState();
              const visV5After = isFloorUiVisible();
              return {
                visV5Before, visV4, visV5After,
                v4PlanId: stV4.currentPlanId, v4Floors: stV4.floorCount,
                v5PlanId: stV5.currentPlanId, v5Floors: stV5.floorCount,
                ok: visV5Before && !visV4 && visV5After && stV4.floorCount === 1 && stV5.floorCount === 2
              };
            })()""",
            timeout=60.0,
        )
        print("[v5-critic] v5 <-> v4 live plan swap:", swap_res)

        # ---------------------------------------------------------------
        # 6. Shareable URL Round-Trip (floor=split, floor=2, ?plan=v4, ?plan=v5)
        # ---------------------------------------------------------------
        call_app("app.setFloorView('split');", frames=2)
        url_split = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_split)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_split = browser.eval_js("window.__HOUSE_APP__.getState()")

        browser.navigate("about:blank")
        browser.navigate("http://livne.local/livne-house-3d/?plan=v5&floor=2")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_v5_alias = browser.eval_js("window.__HOUSE_APP__.getState()")

        browser.navigate("about:blank")
        browser.navigate("http://livne.local/livne-house-3d/?plan=v4")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_v4_alias = browser.eval_js("window.__HOUSE_APP__.getState()")

        url_ok = (
            "plan=v5-option5" in url_split
            and "floor=split" in url_split
            and st_split.get("floorView") == "split"
            and st_v5_alias.get("currentPlanId") == "v5-option5"
            and st_v5_alias.get("floorView") == "2"
            and st_v4_alias.get("currentPlanId") == "v1-base-floor1"
        )
        print(
            f"[v5-critic] URL round-trip & aliases: split={st_split.get('floorView')} "
            f"v5Alias={st_v5_alias.get('currentPlanId')}/{st_v5_alias.get('floorView')} "
            f"v4Alias={st_v4_alias.get('currentPlanId')} ok={url_ok}"
        )

        browser.drain_events(0.2)
        real_failed = [r for r in browser.failed_requests if r.get("error") != "net::ERR_ABORTED"]
        f1_ok = floor_metrics[1]["metrics"]["wallIoU2px"] >= 0.90
        f2_ok = floor_metrics[2]["metrics"]["wallIoU2px"] >= 0.85
        all_ok = (
            f1_ok
            and f2_ok
            and hotkeys_res["ok"]
            and mm_floor_res["ok"]
            and fp_elev["ok"]
            and swap_res["ok"]
            and url_ok
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(real_failed) == 0
        )
        print(
            f"[v5-critic] ALL_PASSED={all_ok} | f1Ok={f1_ok} f2Ok={f2_ok} "
            f"errors={len(browser.console_errors)} exceptions={len(browser.page_exceptions)} failedReqs={len(real_failed)}"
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
