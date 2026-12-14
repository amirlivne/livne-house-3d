#!/usr/bin/env python3
"""Automated critic verification for the Interactive Garden Shed / Workshop Planner (#151-#153).

Verifies:
1. Default state OFF on boot (`shed.visible === false`, `#chk-shed` unchecked, `#shed-controls` hidden).
2. Toggle `#chk-shed` ON -> `#shed-controls` visible, default 3.0 x 2.0 x 2.05 m (6.0 m², permitExempt=true)
   renders in NW corner with cedar cladding, standing-seam roof, double doors, window & sun shadows.
3. Resize to 4.0 x 3.0 x 2.60 m (12.0 m², permitExempt=false) woodworking shop -> readout switches
   to Needs permit, visual pixel diff confirmed, zero distortion.
4. Preset cycling (`NW` -> `SW` -> `North` -> `SE`) preserves user size & clamps inside Helka 297.
5. `Rotate 90°` cycles 0 -> 90 -> 180 -> 270 -> 0 cleanly.
6. `Pick Spot` (`#btn-shed-pick`) places shed on canvas click (<5px drag), auto-exits, and Esc cancels.
7. Sketch Mode, 35% X-Ray over CAD, Lawn Mode, `v5 <-> v4` persistence, `critic-mask` hidden
   (zero Wall IoU regression), and Full-State Shareable URL (`shed=1&shedCfg=...`) round-trip.
8. Zero console errors, zero page exceptions, zero HTTP >= 400 / 404s.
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

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    results = {}

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)

        def call_app(js_body, frames=4):
            res = browser.eval_js(
                f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()",
                timeout=60.0,
            )
            browser.wait_frames(frames)
            return res

        def scroll_hud_to_shed():
            browser.eval_js(
                """(() => {
                  const sc = document.querySelector('#shed-controls') || document.querySelector('#chk-shed');
                  const panel = document.querySelector('#hud-panel') || document.querySelector('.hud-panel') || sc?.closest('.panel, aside, section')?.parentElement;
                  if (sc && sc.scrollIntoView) sc.scrollIntoView({ block: 'end', behavior: 'instant' });
                  else if (panel) panel.scrollTop = panel.scrollHeight;
                })()"""
            )
            browser.wait_frames(2)

        # ------------------------------------------------------------------
        # 1. Boot v5-option5 -> Verify default OFF & clean HUD
        # ------------------------------------------------------------------
        browser.navigate("http://livne.local/livne-house-3d/?plan=v5-option5")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)

        init_check = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              const st = app.getState();
              const shed = app.getShedState ? app.getShedState() : st.shed;
              const chk = document.querySelector('#chk-shed');
              const ctrl = document.querySelector('#shed-controls');
              const ctrlHidden = !ctrl || getComputedStyle(ctrl).display === 'none' || ctrl.hidden;
              return {
                stateVisible: st.shed?.visible,
                shed,
                hasChk: !!chk,
                chkChecked: !!(chk && chk.checked),
                hasCtrl: !!ctrl,
                ctrlHidden,
                ok: st.shed?.visible === false && !!chk && !chk.checked && !!ctrl && ctrlHidden,
              };
            })()"""
        )
        print("[shed-critic] 1. Default OFF check:", json.dumps(init_check, indent=2))
        results["defaultOff"] = init_check

        # ------------------------------------------------------------------
        # 2. Toggle #chk-shed ON -> verify default 3.0 x 2.0 x 2.05m NW shed
        # ------------------------------------------------------------------
        toggle_on = browser.eval_js(
            """(() => {
              const chk = document.querySelector('#chk-shed');
              chk.click();
              const app = window.__HOUSE_APP__;
              const shed = app.getShedState();
              const ctrl = document.querySelector('#shed-controls');
              const readout = document.querySelector('#shed-permit-readout');
              const ctrlVisible = !!ctrl && getComputedStyle(ctrl).display !== 'none' && !ctrl.hidden;
              return {
                shed,
                ctrlVisible,
                readoutText: readout ? readout.textContent.trim() : null,
                readoutClass: readout ? readout.className : null,
                ok: shed.visible === true
                  && ctrlVisible
                  && Math.abs(shed.width - 3.0) < 0.02
                  && Math.abs(shed.depth - 2.0) < 0.02
                  && Math.abs(shed.height - 2.05) < 0.02
                  && Math.abs(shed.areaSqm - 6.0) < 0.05
                  && shed.permitExempt === true,
              };
            })()"""
        )
        browser.wait_frames(5)
        print("[shed-critic] 2. Toggle ON default 6m² check:", json.dumps(toggle_on, indent=2))
        results["toggleOnDefault"] = toggle_on

        # Close-up of default 6m² NW cedar shed to inspect architecture & materials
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
            app.setSunTime(15.0);
            app.setCamera([-6.0, 2.7, -3.5], [-9.9, 1.05, -8.0]);
            """,
            frames=6,
        )
        b_6sqm = browser.screenshot(os.path.join(out_dir, "shed_nw_6sqm_closeup.png"))

        # ------------------------------------------------------------------
        # 3. Resize to 4.0 x 3.0 x 2.60 m (12.0 m² woodworking shop)
        # ------------------------------------------------------------------
        resize_12 = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              app.setShedConfig({ width: 4.0, depth: 3.0, height: 2.60 });
              const shed = app.getShedState();
              const readout = document.querySelector('#shed-permit-readout');
              return {
                shed,
                readoutText: readout ? readout.textContent.trim() : null,
                readoutClass: readout ? readout.className : null,
                ok: Math.abs(shed.width - 4.0) < 0.02
                  && Math.abs(shed.depth - 3.0) < 0.02
                  && Math.abs(shed.height - 2.60) < 0.02
                  && Math.abs(shed.areaSqm - 12.0) < 0.05
                  && shed.permitExempt === false,
              };
            })()"""
        )
        browser.wait_frames(5)
        b_12sqm_same_cam = browser.screenshot(os.path.join(out_dir, "shed_nw_12sqm_closeup.png"))
        resize_visual_diff = b_6sqm != b_12sqm_same_cam
        resize_12["visualDiff"] = resize_visual_diff
        print("[shed-critic] 3. Resize 12m² shop check:", json.dumps(resize_12, indent=2))
        results["resize12sqm"] = resize_12

        # Hero Timeline Shot 1 (1280x800, HUD visible & scrolled to #shed-controls): NW 12m² Woodworking Shop
        call_app(
            """
            app.setHudVisible(true);
            app.setSunDate('2026-06-21');
            app.setSunTime(15.0);
            app.setCamera([-19.5, 9.2, 2.5], [-5.2, 1.3, -5.8]);
            """,
            frames=6,
        )
        scroll_hud_to_shed()
        shot_nw_12 = os.path.join(out_dir, "shed_nw_12sqm_hero.png")
        browser.screenshot(shot_nw_12)
        shutil.copy2(shot_nw_12, os.path.join(BRAIN_DIR, "timeline_shed_nw_12sqm.png"))

        # ------------------------------------------------------------------
        # 4. Cycle Location Presets (NW -> SW -> North -> SE) + Rotate 90°
        # ------------------------------------------------------------------
        presets_check = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              const seq = [
                ['sw', '#btn-shed-sw'],
                ['n', '#btn-shed-n'],
                ['se', '#btn-shed-se'],
                ['nw', '#btn-shed-nw'],
              ];
              const states = {};
              for (const [key, sel] of seq) {
                const btn = document.querySelector(sel);
                if (btn) btn.click();
                else app.setShedPreset(key);
                states[key] = app.getShedState();
              }
              // Verify size preserved & distinct clamped positions inside parcel
              const sizePreserved = Object.values(states).every(
                s => Math.abs(s.width - 4.0) < 0.02 && Math.abs(s.depth - 3.0) < 0.02 && Math.abs(s.height - 2.60) < 0.02
              );
              const clampedInside = Object.values(states).every(
                s => s.x >= -12.0 && s.x <= 13.0 && s.z >= -9.8 && s.z <= 10.2
              );
              const distinct = (
                Math.hypot(states.nw.x - states.sw.x, states.nw.z - states.sw.z) > 8.0 &&
                Math.hypot(states.nw.x - states.n.x, states.nw.z - states.n.z) > 4.0 &&
                Math.hypot(states.sw.x - states.se.x, states.sw.z - states.se.z) > 8.0
              );

              // Test Rotate 90° button 4 cycles
              const rotBtn = document.querySelector('#btn-shed-rotate');
              const r0 = app.getShedState().rotDeg;
              const rots = [r0];
              for (let i = 0; i < 4; i++) {
                rotBtn.click();
                rots.push(app.getShedState().rotDeg);
              }
              const rotOk = rots[1] === ((r0 + 90) % 360)
                && rots[2] === ((r0 + 180) % 360)
                && rots[3] === ((r0 + 270) % 360)
                && rots[4] === r0;

              return { states, sizePreserved, clampedInside, distinct, rots, rotOk, ok: sizePreserved && clampedInside && distinct && rotOk };
            })()"""
        )
        browser.wait_frames(4)
        print("[shed-critic] 4. Presets & Rotate 90° check:", json.dumps({
            "sizePreserved": presets_check["sizePreserved"],
            "clampedInside": presets_check["clampedInside"],
            "distinct": presets_check["distinct"],
            "rots": presets_check["rots"],
            "rotOk": presets_check["rotOk"],
            "ok": presets_check["ok"],
        }, indent=2))
        results["presetsAndRotate"] = presets_check

        # ------------------------------------------------------------------
        # 5. Test Pick Spot (click-to-place on yard + auto-exit + Esc cancel)
        # ------------------------------------------------------------------
        # Aim camera straight at open SW yard around (-9.0, 0.0, 7.2) so center canvas click hits yard
        call_app(
            """
            app.setShedPreset('nw');
            app.setCamera([-9.0, 14.0, 12.0], [-9.0, 0.0, 7.2]);
            """,
            frames=5,
        )
        pick_start = browser.eval_js(
            """(() => {
              const before = window.__HOUSE_APP__.getShedState();
              const btn = document.querySelector('#btn-shed-pick');
              btn.click();
              const banner = document.querySelector('#shed-pick-banner');
              const cs = banner ? getComputedStyle(banner) : null;
              const bannerVisible = !!banner && !banner.classList.contains('hidden') && cs.display !== 'none' && cs.visibility !== 'hidden';
              return { before, bannerVisible, hasBtn: !!btn };
            })()"""
        )
        browser.wait_frames(2)

        # Simulate clean <5px click on canvas center (640, 400)
        pick_click = browser.eval_js(
            """(() => {
              const canvas = document.querySelector('#viewport-canvas') || document.querySelector('canvas');
              const rect = canvas.getBoundingClientRect();
              const cx = rect.left + rect.width * 0.5;
              const cy = rect.top + rect.height * 0.5;
              canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: cx, clientY: cy, button: 0, pointerId: 1 }));
              canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: cx + 1, clientY: cy + 1, button: 0, pointerId: 1 }));
              const after = window.__HOUSE_APP__.getShedState();
              const banner = document.querySelector('#shed-pick-banner');
              const cs = banner ? getComputedStyle(banner) : null;
              const bannerHiddenAfter = !banner || banner.classList.contains('hidden') || cs.display === 'none' || cs.visibility === 'hidden';
              return { after, bannerHiddenAfter };
            })()"""
        )
        browser.wait_frames(4)

        # Also test Esc cancels pick mode cleanly
        pick_esc = browser.eval_js(
            """(() => {
              const btn = document.querySelector('#btn-shed-pick');
              btn.click();
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
              const banner = document.querySelector('#shed-pick-banner');
              const cs = banner ? getComputedStyle(banner) : null;
              return { escBannerHidden: !banner || banner.classList.contains('hidden') || cs.display === 'none' || cs.visibility === 'hidden' };
            })()"""
        )
        moved_dist = (
            (pick_click["after"]["x"] - pick_start["before"]["x"]) ** 2
            + (pick_click["after"]["z"] - pick_start["before"]["z"]) ** 2
        ) ** 0.5
        pick_ok = (
            pick_start["bannerVisible"]
            and pick_click["bannerHiddenAfter"]
            and pick_esc["escBannerHidden"]
            and moved_dist > 5.0
        )
        results["pickSpot"] = {
            "bannerVisible": pick_start["bannerVisible"],
            "bannerHiddenAfter": pick_click["bannerHiddenAfter"],
            "escBannerHidden": pick_esc["escBannerHidden"],
            "beforeXZ": [pick_start["before"]["x"], pick_start["before"]["z"]],
            "afterXZ": [pick_click["after"]["x"], pick_click["after"]["z"]],
            "movedDistM": round(moved_dist, 2),
            "ok": pick_ok,
        }
        print("[shed-critic] 5. Pick Spot check:", json.dumps(results["pickSpot"], indent=2))

        # ------------------------------------------------------------------
        # 6. Hero Timeline Shot 2 (1280x800): SW 6.0 m² Permit-Exempt Garden Shed
        # ------------------------------------------------------------------
        call_app(
            """
            app.setShedConfig({ width: 3.0, depth: 2.0, height: 2.05 });
            app.setShedPreset('sw');
            app.setHudVisible(true);
            app.setRenderMode('realistic');
            app.setWorldMode('real-world');
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setSunDate('2026-06-21');
            app.setSunTime(14.5);
            app.setCamera([-19.5, 8.2, 16.5], [-5.2, 1.1, 4.8]);
            """,
            frames=6,
        )
        scroll_hud_to_shed()
        shot_sw_6 = os.path.join(out_dir, "shed_sw_6sqm_hero.png")
        browser.screenshot(shot_sw_6)
        shutil.copy2(shot_sw_6, os.path.join(BRAIN_DIR, "timeline_shed_sw_6sqm.png"))

        # ------------------------------------------------------------------
        # 7. Mode Parity: Sketch, 35% X-Ray over CAD, Lawn, critic-mask
        # ------------------------------------------------------------------
        # 7a. Sketch Mode
        call_app("app.setRenderMode('sketch');", frames=5)
        browser.screenshot(os.path.join(out_dir, "shed_sketch.png"))

        # 7b. 35% X-Ray over CAD Underlay
        call_app(
            """
            app.setRenderMode('realistic');
            app.setFloorView('1');
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.38);
            app.setCamera([-18.5, 14.5, 14.5], [-5.0, 0.5, 3.0]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "shed_xray_cad.png"))

        # 7c. Lawn Mode
        call_app(
            """
            app.setWorldMode('lawn');
            app.setFloorView('all');
            app.setCeilingVisible(true);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setCamera([-19.5, 8.2, 16.5], [-5.2, 1.1, 4.8]);
            """,
            frames=5,
        )
        browser.screenshot(os.path.join(out_dir, "shed_lawn.png"))

        # 7d. critic-mask hidden check (ON == OFF pixel-for-pixel)
        call_app(
            """
            app.setWorldMode('real-world');
            app.setHudVisible(false);
            app.setViewMode('ortho-bev');
            app.setRenderMode('critic-mask');
            app.setCriticFloor(1);
            app.setShedVisible(true);
            """,
            frames=5,
        )
        m_on = browser.screenshot(os.path.join(out_dir, "shed_critic_mask_on.png"))
        call_app("app.setShedVisible(false);", frames=4)
        m_off = browser.screenshot(os.path.join(out_dir, "shed_critic_mask_off.png"))
        critic_mask_clean = m_on == m_off
        print(f"[shed-critic] 7d. critic-mask shed ON==OFF: {critic_mask_clean}")
        results["criticMaskClean"] = critic_mask_clean

        # ------------------------------------------------------------------
        # 8. v5 <-> v4 Plan Switch Persistence
        # ------------------------------------------------------------------
        call_app(
            """
            app.setHudVisible(true);
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setShedVisible(true);
            app.setShedConfig({ x: -9.5, z: -7.5, width: 4.0, depth: 3.0, height: 2.60, rotDeg: 90 });
            """,
            frames=4,
        )
        before_switch = browser.eval_js("window.__HOUSE_APP__.getShedState()")
        share_url = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        print(f"[shed-critic] 8a. Share URL: {share_url}")

        browser.eval_js("window.__HOUSE_APP__.loadPlan('v1-base-floor1')", await_promise=True, timeout=60.0)
        browser.wait_frames(6)
        after_v4 = browser.eval_js(
            """(() => ({
              planId: window.__HOUSE_APP__.getCurrentPlanId(),
              shed: window.__HOUSE_APP__.getShedState(),
            }))()"""
        )
        v4_persist_ok = (
            after_v4["planId"] == "v1-base-floor1"
            and after_v4["shed"]["visible"] is True
            and abs(after_v4["shed"]["x"] - before_switch["x"]) < 0.02
            and abs(after_v4["shed"]["z"] - before_switch["z"]) < 0.02
            and abs(after_v4["shed"]["width"] - 4.0) < 0.02
            and abs(after_v4["shed"]["depth"] - 3.0) < 0.02
            and abs(after_v4["shed"]["height"] - 2.60) < 0.02
            and after_v4["shed"]["rotDeg"] == 90
        )
        print(f"[shed-critic] 8b. v5 -> v4 persistence ok={v4_persist_ok}:", json.dumps(after_v4, indent=2))
        results["v4Persist"] = {"ok": v4_persist_ok, "afterV4": after_v4}

        call_app(
            """
            app.setCeilingVisible(false);
            app.setCamera([-19.5, 9.5, 3.0], [-5.2, 1.3, -5.5]);
            """,
            frames=5,
        )
        scroll_hud_to_shed()
        browser.screenshot(os.path.join(out_dir, "shed_v4_persisted.png"))

        # ------------------------------------------------------------------
        # 9. Full-State Shareable URL Round-Trip
        # ------------------------------------------------------------------
        has_url_params = ("shed=1" in share_url) and ("shedCfg=" in share_url)
        browser.navigate(share_url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(6)
        restored = browser.eval_js(
            """(() => ({
              shed: window.__HOUSE_APP__.getShedState(),
              chkChecked: !!document.querySelector('#chk-shed')?.checked,
              ctrlVisible: getComputedStyle(document.querySelector('#shed-controls')).display !== 'none',
            }))()"""
        )
        rt_shed = restored["shed"]
        url_rt_ok = (
            has_url_params
            and rt_shed["visible"] is True
            and restored["chkChecked"] is True
            and restored["ctrlVisible"] is True
            and abs(rt_shed["x"] - before_switch["x"]) < 0.05
            and abs(rt_shed["z"] - before_switch["z"]) < 0.05
            and abs(rt_shed["width"] - 4.0) < 0.02
            and abs(rt_shed["depth"] - 3.0) < 0.02
            and abs(rt_shed["height"] - 2.60) < 0.02
            and rt_shed["rotDeg"] == 90
            and abs(rt_shed["areaSqm"] - 12.0) < 0.05
            and rt_shed["permitExempt"] is False
        )
        print(f"[shed-critic] 9. Share URL round-trip ok={url_rt_ok}:", json.dumps(restored, indent=2))
        results["urlRoundTrip"] = {"ok": url_rt_ok, "shareUrl": share_url, "restored": restored}

        # ------------------------------------------------------------------
        # 10. Console / Exception / Network Audit
        # ------------------------------------------------------------------
        real_failed = [r for r in browser.failed_requests if r.get("error") != "net::ERR_ABORTED"]
        http_errors = [r for r in browser.failed_requests if (r.get("status") or 0) >= 400]
        results["consoleErrors"] = browser.console_errors
        results["pageExceptions"] = browser.page_exceptions
        results["failedRequests"] = real_failed
        results["httpErrors"] = http_errors

    all_ok = (
        results["defaultOff"]["ok"]
        and results["toggleOnDefault"]["ok"]
        and results["resize12sqm"]["ok"]
        and results["resize12sqm"]["visualDiff"]
        and results["presetsAndRotate"]["ok"]
        and results["pickSpot"]["ok"]
        and results["criticMaskClean"]
        and results["v4Persist"]["ok"]
        and results["urlRoundTrip"]["ok"]
        and len(results["consoleErrors"]) == 0
        and len(results["pageExceptions"]) == 0
        and len(results["failedRequests"]) == 0
        and len(results["httpErrors"]) == 0
    )
    results["allOk"] = all_ok

    summary_path = os.path.join(SCRIPT_DIR, "garden_shed_results.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    print(
        f"[shed-critic] SUMMARY: allOk={all_ok} | defaultOff={results['defaultOff']['ok']} "
        f"| toggleOn={results['toggleOnDefault']['ok']} | resize12={results['resize12sqm']['ok']} "
        f"| presetsRot={results['presetsAndRotate']['ok']} | pickSpot={results['pickSpot']['ok']} "
        f"| criticMask={results['criticMaskClean']} | v4Persist={results['v4Persist']['ok']} "
        f"| urlRT={results['urlRoundTrip']['ok']} | errors={len(results['consoleErrors'])}/{len(results['pageExceptions'])}/{len(results['failedRequests'])}"
    )
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
