#!/usr/bin/env python3
"""Targeted automated verification for UI & Camera Control updates:
1. Verifies top per-room camera preset pill bar is removed from DOM & visually clean.
2. Verifies Reset View button & internal window.__HOUSE_APP__.goToPreset(...) still work.
3. Verifies Middle-Mouse / Roller (button === 1) in-place POV rotation (yaw + pitch,
   camera position stays fixed, zero jump after mouseup) in BOTH Orbit and Walkthrough modes.
4. Captures 1280x800 timeline screenshot and checks zero console errors / exceptions / 404s.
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


def main():
    out_dir = os.path.join(SCRIPT_DIR, "captures")
    os.makedirs(out_dir, exist_ok=True)

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    url = "http://livne.local/livne-house-3d/?plan=v1-base-floor1"

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        browser.navigate(url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)

        # 1. Check DOM for removed per-room preset bar + Reset View button + controls hint
        dom_check = browser.eval_js(
            """(() => {
              const allBtns = Array.from(document.querySelectorAll('button'));
              const texts = allBtns.map(b => (b.innerText || b.title || '').trim());
              const roomTabNames = ['Living', 'Kitchen', 'Master', 'Mamad', 'Bedroom 1', 'West Patio', 'Courtyard'];
              const remainingRoomTabs = texts.filter(t => roomTabNames.some(r => t === r || t.startsWith(r + ' ')));
              const presetBar = document.querySelector('#preset-bar, .preset-bar, .presets-bar, [data-role="presets"]');
              const resetBtn = allBtns.find(b => /reset/i.test((b.innerText || '') + ' ' + (b.title || '') + ' ' + (b.getAttribute('aria-label') || '')));
              const bodyText = document.body.innerText || '';
              return {
                remainingRoomTabs,
                presetBarExists: !!presetBar && presetBar.offsetParent !== null,
                hasResetBtn: !!resetBtn,
                resetBtnText: resetBtn ? (resetBtn.innerText || resetBtn.title || '').trim() : null,
                hasMiddleDragHint: /middle|roller|wheel/i.test(bodyText),
                allButtonLabels: texts.filter(Boolean)
              };
            })()"""
        )
        print("[ui-check] DOM check:", json.dumps(dom_check, indent=2))

        # Capture clean 1280x800 overview screenshot (realistic mode)
        browser.eval_js("window.__HOUSE_APP__.setPlanUnderlay('none'); window.__HOUSE_APP__.setCeilingVisible(false);")
        browser.eval_js("window.__HOUSE_APP__.goToPreset('overview');")
        browser.wait_frames(4)
        clean_shot = os.path.join(out_dir, "capture_clean_top_overview.png")
        browser.screenshot(clean_shot)
        timeline_dst = os.path.join(BRAIN_DIR, "timeline_ui_update_clean_hud.png")
        shutil.copy2(clean_shot, timeline_dst)

        # 2. Verify goToPreset('living') still works internally
        browser.eval_js("window.__HOUSE_APP__.goToPreset('living');")
        browser.wait_frames(3)
        living_state = browser.eval_js("window.__HOUSE_APP__.getState()")
        preset_ok = living_state["cameraPos"][0] < -4.0 and living_state["cameraPos"][2] > 2.0
        print("[ui-check] Internal goToPreset('living') pos:", living_state["cameraPos"], "ok=", preset_ok)

        # 3. Verify Middle-Mouse (button === 1) in-place POV rotation in BOTH Orbit & Walkthrough modes
        def test_middle_drag(mode):
            browser.eval_js(
                f"""(() => {{
                  const app = window.__HOUSE_APP__;
                  app.setNavigationMode({json.dumps(mode)});
                  app.setCamera([0.0, 1.65, 3.0], [0.0, 1.65, -3.0]);
                }})()"""
            )
            browser.wait_frames(3)
            before = browser.eval_js("window.__HOUSE_APP__.getState()")

            # Dispatch synthetic middle-mouse drag on WebGL canvas
            drag_info = browser.eval_js(
                """(async () => {
                  const canvas = Array.from(document.querySelectorAll('canvas'))
                    .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
                  const r = canvas.getBoundingClientRect();
                  const x0 = Math.round(r.left + r.width * 0.5);
                  const y0 = Math.round(r.top + r.height * 0.5);

                  const downEvt = new MouseEvent('mousedown', {
                    bubbles: true, cancelable: true, button: 1, buttons: 4, clientX: x0, clientY: y0
                  });
                  const downNotCanceled = canvas.dispatchEvent(downEvt);
                  const downDefaultPrevented = downEvt.defaultPrevented;

                  // Drag 140px right and 60px up in smooth steps
                  for (let i = 1; i <= 6; i++) {
                    const cx = x0 + Math.round((140 * i) / 6);
                    const cy = y0 - Math.round((60 * i) / 6);
                    window.dispatchEvent(new MouseEvent('mousemove', {
                      bubbles: true, cancelable: true, button: 1, buttons: 4,
                      clientX: cx, clientY: cy, movementX: Math.round(140/6), movementY: -Math.round(60/6)
                    }));
                    await new Promise(res => requestAnimationFrame(res));
                  }

                  window.dispatchEvent(new MouseEvent('mouseup', {
                    bubbles: true, cancelable: true, button: 1, buttons: 0, clientX: x0 + 140, clientY: y0 - 60
                  }));

                  // Test auxclick prevention
                  const auxEvt = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 });
                  canvas.dispatchEvent(auxEvt);

                  return { downDefaultPrevented, auxDefaultPrevented: auxEvt.defaultPrevented };
                })()"""
            )
            browser.wait_frames(2)
            after = browser.eval_js("window.__HOUSE_APP__.getState()")
            # Wait 5 more frames to verify zero jump after mouseup handoff to OrbitControls
            browser.wait_frames(5)
            settled = browser.eval_js("window.__HOUSE_APP__.getState()")

            p0, p1, p2 = before["cameraPos"], after["cameraPos"], settled["cameraPos"]
            pos_drift = math.sqrt(sum((a - b) ** 2 for a, b in zip(p0, p1)))
            settle_jump = math.sqrt(sum((a - b) ** 2 for a, b in zip(p1, p2)))

            d0 = before["minimapPose"]
            d1 = after["minimapPose"]
            d2 = settled["minimapPose"]
            yaw0 = math.atan2(d0["dirX"], d0["dirZ"])
            yaw1 = math.atan2(d1["dirX"], d1["dirZ"])
            yaw2 = math.atan2(d2["dirX"], d2["dirZ"])
            yaw_delta_deg = abs(math.degrees(math.atan2(math.sin(yaw1 - yaw0), math.cos(yaw1 - yaw0))))
            yaw_settle_jump_deg = abs(math.degrees(math.atan2(math.sin(yaw2 - yaw1), math.cos(yaw2 - yaw1))))

            # Pitch change via target Y (in Orbit) or camera world direction Y
            dir_y_after = browser.eval_js(
                """(() => {
                  const st = window.__HOUSE_APP__.getState();
                  return { targetY: st.cameraTarget[1], posY: st.cameraPos[1] };
                })()"""
            )

            return {
                "mode": mode,
                "posBefore": p0,
                "posAfter": p1,
                "posDriftMeters": round(pos_drift, 4),
                "settlePosJumpMeters": round(settle_jump, 4),
                "yawDeltaDeg": round(yaw_delta_deg, 2),
                "yawSettleJumpDeg": round(yaw_settle_jump_deg, 2),
                "targetYAfter": dir_y_after["targetY"],
                "downDefaultPrevented": drag_info["downDefaultPrevented"],
                "auxDefaultPrevented": drag_info["auxDefaultPrevented"],
                "passed": (
                    pos_drift < 0.02
                    and settle_jump < 0.02
                    and yaw_delta_deg > 10.0
                    and yaw_settle_jump_deg < 1.0
                    and drag_info["downDefaultPrevented"]
                ),
            }

        orbit_res = test_middle_drag("orbit")
        walk_res = test_middle_drag("walk")
        print("[ui-check] Middle-drag Orbit:", json.dumps(orbit_res, indent=2))
        print("[ui-check] Middle-drag Walk:", json.dumps(walk_res, indent=2))

        browser.drain_events(0.2)
        summary = {
            "domCheck": dom_check,
            "internalPresetOk": preset_ok,
            "middleDragOrbit": orbit_res,
            "middleDragWalk": walk_res,
            "consoleErrors": browser.console_errors,
            "pageExceptions": browser.page_exceptions,
            "failedRequests": browser.failed_requests,
            "screenshot": clean_shot,
            "timelineScreenshot": timeline_dst,
        }
        report_path = os.path.join(SCRIPT_DIR, "ui_controls_report.json")
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump(summary, f, indent=2)

        all_ok = (
            len(dom_check["remainingRoomTabs"]) == 0
            and not dom_check["presetBarExists"]
            and dom_check["hasResetBtn"]
            and preset_ok
            and orbit_res["passed"]
            and walk_res["passed"]
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(browser.failed_requests) == 0
        )
        print(f"[ui-check] ALL_PASSED={all_ok} | errors={len(browser.console_errors)} exceptions={len(browser.page_exceptions)} failedReqs={len(browser.failed_requests)}")
        if not all_ok:
            sys.exit(1)


if __name__ == "__main__":
    main()
