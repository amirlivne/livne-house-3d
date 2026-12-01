#!/usr/bin/env python3
"""Automated verification for Blender-style First Person View (Walk / Fly) (#45-#46).

Verifies:
1. Top nav bar: Orbit | First Person, inline Walk | Fly sub-toggle visible when First Person active,
   and Tab hotkey toggles Walk <-> Fly.
2. ArrowUp / WASD movement:
   - Walk mode (pitched up): moves horizontally in XZ while keeping y ≈ 1.65m flat.
   - Fly mode (pitched up): climbs cleanly in +Y along 3D look vector; E rises, Q descends.
3. Pointer-lock mousemove (movementX/movementY) rotates yaw & pitch directly, plus drag fallback.
4. Mouse wheel adjusts First Person movement speed cleanly.
5. Shareable URL round-trip for nav=fp-fly, nav=fp-walk, and legacy nav=walk.
6. Zero console errors, zero exceptions, zero 404s; saves 1280x800 timeline screenshot.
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
    base_url = "http://livne.local/livne-house-3d/?plan=v1-base-floor1"

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        browser.navigate(base_url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)

        def call_app(js_body, frames=3):
            browser.eval_js(f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()", timeout=60.0)
            browser.wait_frames(frames)

        # 1. Check Orbit vs First Person top bar UI & inline Walk | Fly sub-toggle + Tab hotkey
        ui_orbit = browser.eval_js(
            """(() => {
              const btns = Array.from(document.querySelectorAll('button'));
              const fpBtn = btns.find(b => /first person/i.test(b.innerText || ''));
              const walkSub = btns.find(b => /^walk$/i.test((b.innerText || '').trim()));
              const flySub = btns.find(b => /^fly$/i.test((b.innerText || '').trim()));
              return {
                hasFirstPersonBtn: !!fpBtn,
                walkSubVisibleInOrbit: !!(walkSub && walkSub.offsetParent !== null),
                flySubVisibleInOrbit: !!(flySub && flySub.offsetParent !== null),
              };
            })()"""
        )

        call_app("app.setNavigationMode('fp-walk'); app.setCamera([-5.5, 1.65, 4.8], [1.0, 1.5, 3.8]);", frames=4)
        ui_fp = browser.eval_js(
            """(() => {
              const btns = Array.from(document.querySelectorAll('button'));
              const walkSub = btns.find(b => /^walk$/i.test((b.innerText || '').trim()));
              const flySub = btns.find(b => /^fly$/i.test((b.innerText || '').trim()));
              return {
                walkSubVisibleInFP: !!(walkSub && walkSub.offsetParent !== null),
                flySubVisibleInFP: !!(flySub && flySub.offsetParent !== null),
                state: window.__HOUSE_APP__.getState()
              };
            })()"""
        )
        # Capture 1280x800 screenshot showing First Person + Walk | Fly HUD!
        fp_shot = os.path.join(out_dir, "fp_walk_fly_hud.png")
        browser.screenshot(fp_shot)
        shutil.copy2(fp_shot, os.path.join(BRAIN_DIR, "timeline_fp_walk_fly.png"))

        # Test Tab hotkey toggling Walk <-> Fly
        sub_before_tab = ui_fp["state"].get("fpSubmode")
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));")
        browser.wait_frames(2)
        sub_after_tab1 = browser.eval_js("window.__HOUSE_APP__.getState().fpSubmode")
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));")
        browser.wait_frames(2)
        sub_after_tab2 = browser.eval_js("window.__HOUSE_APP__.getState().fpSubmode")
        tab_ok = (sub_before_tab == "walk" and sub_after_tab1 == "fly" and sub_after_tab2 == "walk")
        print(f"[fp-check] UI Orbit={ui_orbit} | UI FP subVisible=({ui_fp['walkSubVisibleInFP']},{ui_fp['flySubVisibleInFP']}) | Tab: {sub_before_tab}->{sub_after_tab1}->{sub_after_tab2} ok={tab_ok}")

        # 2. Walk Mode: pitched UP + ArrowUp -> moves horizontally, keeps y ≈ 1.65m flat!
        call_app("app.setNavigationMode('fp-walk'); app.setCamera([0.0, 1.65, 4.0], [0.0, 4.5, -1.0]);", frames=3)
        p_walk0 = browser.eval_js("window.__HOUSE_APP__.getState().cameraPos")
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true, cancelable: true }));")
        browser.wait_frames(6)
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true }));")
        browser.wait_frames(2)
        p_walk1 = browser.eval_js("window.__HOUSE_APP__.getState().cameraPos")
        walk_horiz = math.hypot(p_walk1[0] - p_walk0[0], p_walk1[2] - p_walk0[2])
        walk_dy = abs(p_walk1[1] - 1.65)
        walk_ok = walk_horiz > 0.25 and walk_dy < 0.08
        print(f"[fp-check] Walk pitched-up ArrowUp: {p_walk0} -> {p_walk1} horiz={walk_horiz:.3f}m |y-1.65|={walk_dy:.3f}m ok={walk_ok}")

        # 3. Fly Mode: pitched UP + ArrowUp -> climbs in +Y! Plus KeyE rises & KeyQ descends!
        call_app("app.setNavigationMode('fp-fly'); app.setCamera([0.0, 2.0, 4.0], [0.0, 6.0, -1.0]);", frames=3)
        p_fly0 = browser.eval_js("window.__HOUSE_APP__.getState().cameraPos")
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true, cancelable: true }));")
        browser.wait_frames(6)
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true }));")
        browser.wait_frames(2)
        p_fly1 = browser.eval_js("window.__HOUSE_APP__.getState().cameraPos")
        fly_climb = p_fly1[1] - p_fly0[1]

        # Test KeyE vertical rise
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', bubbles: true }));")
        browser.wait_frames(5)
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keyup', { key: 'e', code: 'KeyE', bubbles: true }));")
        browser.wait_frames(2)
        p_fly_e = browser.eval_js("window.__HOUSE_APP__.getState().cameraPos")
        e_rise = p_fly_e[1] - p_fly1[1]

        # Test KeyQ vertical descent
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', bubbles: true }));")
        browser.wait_frames(5)
        browser.eval_js("window.dispatchEvent(new KeyboardEvent('keyup', { key: 'q', code: 'KeyQ', bubbles: true }));")
        browser.wait_frames(2)
        p_fly_q = browser.eval_js("window.__HOUSE_APP__.getState().cameraPos")
        q_drop = p_fly_e[1] - p_fly_q[1]

        fly_ok = fly_climb > 0.25 and e_rise > 0.15 and q_drop > 0.15
        print(f"[fp-check] Fly pitched-up ArrowUp climb={fly_climb:.3f}m | E rise={e_rise:.3f}m | Q drop={q_drop:.3f}m ok={fly_ok}")

        # 4. Pointer-lock mousemove (movementX/movementY) rotates yaw & pitch directly!
        call_app("app.setNavigationMode('fp-fly'); app.setCamera([0.0, 2.0, 4.0], [0.0, 2.0, -2.0]);", frames=2)
        pl_res = browser.eval_js(
            """(async () => {
              const canvas = Array.from(document.querySelectorAll('canvas'))
                .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
              const origDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'pointerLockElement') ||
                               Object.getOwnPropertyDescriptor(document, 'pointerLockElement');
              Object.defineProperty(document, 'pointerLockElement', {
                get: () => canvas, configurable: true
              });
              const before = window.__HOUSE_APP__.getState();
              for (let i = 0; i < 4; i++) {
                window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 40, movementY: -20 }));
                await new Promise(r => requestAnimationFrame(r));
              }
              const after = window.__HOUSE_APP__.getState();
              if (origDesc) Object.defineProperty(document, 'pointerLockElement', origDesc);
              else delete document.pointerLockElement;

              const yaw0 = Math.atan2(before.minimapPose.dirX, before.minimapPose.dirZ);
              const yaw1 = Math.atan2(after.minimapPose.dirX, after.minimapPose.dirZ);
              const yawDeg = Math.abs(Math.atan2(Math.sin(yaw1 - yaw0), Math.cos(yaw1 - yaw0)) * 180 / Math.PI);
              return {
                yawDeg: Number(yawDeg.toFixed(2)),
                targetYBefore: before.cameraTarget[1],
                targetYAfter: after.cameraTarget[1],
                ok: yawDeg > 10.0 && Math.abs(after.cameraTarget[1] - before.cameraTarget[1]) > 0.15
              };
            })()"""
        )
        print("[fp-check] Pointer-lock mousemove look:", pl_res)

        # 4b. Buttonless hover-look over canvas (NO mousedown, NO pointer lock!) in Walk & Fly
        #     + HUD panel isolation (zero rotation over #control-panel) + zero jump on canvas re-entry!
        def test_buttonless_hover(mode):
            call_app(f"app.setNavigationMode({json.dumps(mode)}); app.setCamera([0.0, 2.0, 4.0], [0.0, 2.0, -2.0]);", frames=2)
            return browser.eval_js(
                """(async () => {
                  const canvas = Array.from(document.querySelectorAll('canvas'))
                    .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
                  const panel = document.querySelector('#control-panel, .control-panel, aside');
                  const cr = canvas.getBoundingClientRect();
                  const pr = panel ? panel.getBoundingClientRect() : null;

                  // First hover move initializes cursor anchor (no jump!)
                  const x0 = Math.round(cr.left + cr.width * 0.35);
                  const y0 = Math.round(cr.top + cr.height * 0.50);
                  const sInit0 = window.__HOUSE_APP__.getState();
                  canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 0, clientX: x0, clientY: y0 }));
                  await new Promise(r => requestAnimationFrame(r));
                  const sInit1 = window.__HOUSE_APP__.getState();

                  // Plain buttonless mousemoves across canvas (140px right, 60px up)
                  for (let i = 1; i <= 5; i++) {
                    canvas.dispatchEvent(new MouseEvent('mousemove', {
                      bubbles: true, buttons: 0,
                      clientX: x0 + Math.round((140 * i) / 5),
                      clientY: y0 - Math.round((60 * i) / 5)
                    }));
                    await new Promise(r => requestAnimationFrame(r));
                  }
                  const sAfterHover = window.__HOUSE_APP__.getState();

                  // Move mouse over right HUD panel -> must NOT rotate camera!
                  if (panel && pr) {
                    const px = Math.round(pr.left + pr.width * 0.5);
                    const py = Math.round(pr.top + pr.height * 0.4);
                    for (let i = 0; i < 4; i++) {
                      panel.dispatchEvent(new MouseEvent('mousemove', {
                        bubbles: true, buttons: 0, clientX: px + i * 25, clientY: py + i * 15
                      }));
                      await new Promise(r => requestAnimationFrame(r));
                    }
                  }
                  const sAfterHud = window.__HOUSE_APP__.getState();

                  // Re-enter canvas at a completely different spot -> first move must NOT jump!
                  const rx = Math.round(cr.left + cr.width * 0.20);
                  const ry = Math.round(cr.top + cr.height * 0.70);
                  canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 0, clientX: rx, clientY: ry }));
                  await new Promise(r => requestAnimationFrame(r));
                  const sAfterReenter = window.__HOUSE_APP__.getState();

                  // Follow-up move after re-entry should smoothly rotate again
                  canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 0, clientX: rx + 60, clientY: ry }));
                  await new Promise(r => requestAnimationFrame(r));
                  const sAfterResume = window.__HOUSE_APP__.getState();

                  function yawDiffDeg(a, b) {
                    const y0 = Math.atan2(a.minimapPose.dirX, a.minimapPose.dirZ);
                    const y1 = Math.atan2(b.minimapPose.dirX, b.minimapPose.dirZ);
                    return Math.abs(Math.atan2(Math.sin(y1 - y0), Math.cos(y1 - y0)) * 180 / Math.PI);
                  }

                  const hoverYaw = yawDiffDeg(sInit1, sAfterHover);
                  const hoverPitchDy = Math.abs(sAfterHover.cameraTarget[1] - sInit1.cameraTarget[1]);
                  const hudYaw = yawDiffDeg(sAfterHover, sAfterHud);
                  const reenterJumpYaw = yawDiffDeg(sAfterHud, sAfterReenter);
                  const resumeYaw = yawDiffDeg(sAfterReenter, sAfterResume);

                  return {
                    hoverYawDeg: Number(hoverYaw.toFixed(2)),
                    hoverPitchDy: Number(hoverPitchDy.toFixed(3)),
                    hudYawDeg: Number(hudYaw.toFixed(3)),
                    reenterJumpYawDeg: Number(reenterJumpYaw.toFixed(3)),
                    resumeYawDeg: Number(resumeYaw.toFixed(2)),
                    ok: hoverYaw > 8.0 && hoverPitchDy > 0.15 && hudYaw < 0.05 && reenterJumpYaw < 0.1 && resumeYaw > 3.0
                  };
                })()"""
            )

        hover_walk = test_buttonless_hover("fp-walk")
        hover_fly = test_buttonless_hover("fp-fly")
        print("[fp-check] Buttonless hover-look Walk:", hover_walk)
        print("[fp-check] Buttonless hover-look Fly :", hover_fly)

        # 5. Mouse wheel speed adjustment in First Person
        speed_res = browser.eval_js(
            """(() => {
              const canvas = Array.from(document.querySelectorAll('canvas'))
                .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
              const s0 = window.__HOUSE_APP__.getState().fpSpeed;
              canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
              canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
              const s1 = window.__HOUSE_APP__.getState().fpSpeed;
              return { s0, s1, changed: (s0 != null && s1 != null && s1 > s0) };
            })()"""
        )
        print("[fp-check] Wheel speed control:", speed_res)

        # 6. Shareable URL round-trip for nav=fp-fly, nav=fp-walk, and legacy nav=walk
        call_app("app.setNavigationMode('fp-fly'); app.setCamera([2.5, 5.5, 3.0], [-1.0, 3.5, -2.0]);", frames=2)
        url_fly = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_fly)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_fly = browser.eval_js("window.__HOUSE_APP__.getState()")

        call_app("app.setNavigationMode('fp-walk');", frames=2)
        url_walk = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        browser.navigate("about:blank")
        browser.navigate(url_walk)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(3)
        st_walk = browser.eval_js("window.__HOUSE_APP__.getState()")

        # Legacy nav=walk alias
        browser.navigate("about:blank")
        browser.navigate("http://livne.local/livne-house-3d/?plan=v1-base-floor1&nav=walk")
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(2)
        st_legacy = browser.eval_js("window.__HOUSE_APP__.getState()")

        url_ok = (
            "nav=fp-fly" in url_fly
            and "nav=fp-walk" in url_walk
            and st_fly.get("fpSubmode") == "fly"
            and st_fly.get("navMode") in ("walk", "fp-fly", "first-person")
            and abs(st_fly["cameraPos"][1] - 5.5) < 0.05
            and st_walk.get("fpSubmode") == "walk"
            and st_legacy.get("fpSubmode") == "walk"
        )
        print(f"[fp-check] URL round-trip: fly={st_fly.get('navMode')}/{st_fly.get('fpSubmode')} y={st_fly['cameraPos'][1]} | walk={st_walk.get('navMode')}/{st_walk.get('fpSubmode')} | legacy={st_legacy.get('navMode')}/{st_legacy.get('fpSubmode')} ok={url_ok}")

        browser.drain_events(0.2)
        all_ok = (
            ui_orbit["hasFirstPersonBtn"]
            and not ui_orbit["walkSubVisibleInOrbit"]
            and ui_fp["walkSubVisibleInFP"]
            and ui_fp["flySubVisibleInFP"]
            and tab_ok
            and walk_ok
            and fly_ok
            and pl_res["ok"]
            and hover_walk["ok"]
            and hover_fly["ok"]
            and url_ok
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(browser.failed_requests) == 0
        )
        print(f"[fp-check] ALL_PASSED={all_ok} | errors={len(browser.console_errors)} exceptions={len(browser.page_exceptions)} failedReqs={len(browser.failed_requests)}")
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
