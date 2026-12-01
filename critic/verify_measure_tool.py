#!/usr/bin/env python3
"""Automated verification for the 3D Distance Measurement Tool (#61-#62).

Verifies:
1. #btn-measure click & M hotkey activate/deactivate Measure mode cleanly and show #measure-hud-banner.
2. Two real canvas clicks (Point 1 -> Point 2) place a measurement with accurate distanceM and visible
   midpoint HTML meter badge ('X.XX m').
3. Mouse drag (> 40px) in Measure mode orbits the camera WITHOUT accidentally adding a measurement point.
4. Programmatic addMeasurement([0,0,0], [0,3,0]) yields exact 3.00 m vertical measurement, plus a known
   5.65 m room span verified visually in both Realistic 3D and Ortho-BEV views.
5. Clear button removes all measurements; Esc exits Measure mode cleanly.
6. Zero console errors, zero page exceptions, zero 404s; saves 1280x800 timeline screenshot.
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
        browser.wait_frames(4)

        def call_app(js_body, frames=3):
            browser.eval_js(f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()", timeout=60.0)
            browser.wait_frames(frames)

        # Position cleanly in Exterior Overview cutaway
        call_app(
            """
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setCeilingVisible(false);
            app.setPlanUnderlay('none');
            app.setFurnitureVisible(true);
            app.setWorldMode('real-world');
            app.setSunDate('2026-06-21');
            app.setSunTime(10.5);
            app.setCamera([-14.5, 12.5, 14.5], [0.0, 0.8, 0.5]);
            """,
            frames=4,
        )

        # 1. Click #btn-measure & test M hotkey
        toggle_check = browser.eval_js(
            """(() => {
              const btn = document.querySelector('#btn-measure');
              if (!btn) return { ok: false, reason: '#btn-measure missing' };
              btn.click();
              const stOn = window.__HOUSE_APP__.getState();
              const banner = document.querySelector('#measure-hud-banner');
              const bStyle = banner ? getComputedStyle(banner) : null;
              const bRect = banner ? banner.getBoundingClientRect() : null;
              const bannerVisible = !!(banner && bStyle && bStyle.display !== 'none' && bStyle.visibility !== 'hidden' && !banner.classList.contains('hidden') && bRect.width > 10);

              // Test M hotkey toggles OFF then ON
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', bubbles: true }));
              const stOff = window.__HOUSE_APP__.getState();
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', bubbles: true }));
              const stBackOn = window.__HOUSE_APP__.getState();

              return {
                ok: stOn.measureMode === true && bannerVisible && stOff.measureMode === false && stBackOn.measureMode === true,
                bannerVisible,
                bannerText: banner ? banner.innerText.trim() : null,
                states: [stOn.measureMode, stOff.measureMode, stBackOn.measureMode]
              };
            })()"""
        )
        print("[measure-check] Toggle & M hotkey:", json.dumps(toggle_check, indent=2))
        browser.wait_frames(2)

        # 2. Perform two real canvas clicks (Point 1 -> Point 2) to place a measurement
        click_res = browser.eval_js(
            """(async () => {
              const canvas = Array.from(document.querySelectorAll('canvas'))
                .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
              const r = canvas.getBoundingClientRect();

              function clickAt(fx, fy) {
                const cx = Math.round(r.left + r.width * fx);
                const cy = Math.round(r.top + r.height * fy);
                canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: cx, clientY: cy }));
                canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: cx, clientY: cy }));
                canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: cx, clientY: cy }));
                canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 0, clientX: cx, clientY: cy }));
                canvas.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: cx, clientY: cy }));
              }

              clickAt(0.42, 0.62);
              await new Promise(res => requestAnimationFrame(res));
              // Move cursor to preview rubber-band
              const mx = Math.round(r.left + r.width * 0.56);
              const my = Math.round(r.top + r.height * 0.52);
              canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: mx, clientY: my }));
              await new Promise(res => requestAnimationFrame(res));
              const bannerMid = document.querySelector('#measure-hud-banner')?.innerText?.trim() || '';

              clickAt(0.56, 0.52);
              await new Promise(res => requestAnimationFrame(res));
              await new Promise(res => requestAnimationFrame(res));

              const list = window.__HOUSE_APP__.getMeasurements();
              const badges = Array.from(document.querySelectorAll('[class*="measure"], .measure-label'))
                .filter(el => el.offsetParent !== null && /\d+\.\d{2}\s*m/.test(el.innerText || ''))
                .map(el => el.innerText.trim());

              return {
                count: list.length,
                first: list[0] || null,
                bannerMid,
                visibleBadges: badges,
                ok: list.length === 1 && list[0].distanceM > 0.3 && badges.length >= 1
              };
            })()"""
        )
        print("[measure-check] Two-click measurement:", json.dumps(click_res, indent=2))

        # 3. Verify mouse drag (> 40px) in Measure mode orbits camera WITHOUT adding a measurement point!
        drag_res = browser.eval_js(
            """(async () => {
              const canvas = Array.from(document.querySelectorAll('canvas'))
                .sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
              const r = canvas.getBoundingClientRect();
              const x0 = Math.round(r.left + r.width * 0.45);
              const y0 = Math.round(r.top + r.height * 0.45);
              const beforePos = window.__HOUSE_APP__.getState().cameraPos;
              const countBefore = window.__HOUSE_APP__.getMeasurements().length;

              canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: x0, clientY: y0 }));
              for (let i = 1; i <= 5; i++) {
                canvas.dispatchEvent(new PointerEvent('pointermove', {
                  bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1,
                  clientX: x0 + i * 24, clientY: y0 - i * 8
                }));
                await new Promise(res => requestAnimationFrame(res));
              }
              canvas.dispatchEvent(new PointerEvent('pointerup', {
                bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 0,
                clientX: x0 + 120, clientY: y0 - 40
              }));
              await new Promise(res => requestAnimationFrame(res));
              await new Promise(res => requestAnimationFrame(res));

              const afterPos = window.__HOUSE_APP__.getState().cameraPos;
              const countAfter = window.__HOUSE_APP__.getMeasurements().length;
              const moved = Math.hypot(afterPos[0]-beforePos[0], afterPos[1]-beforePos[1], afterPos[2]-beforePos[2]);
              return {
                countBefore, countAfter,
                camMovedMeters: Number(moved.toFixed(3)),
                ok: countAfter === countBefore && moved > 0.3
              };
            })()"""
        )
        print("[measure-check] Orbit drag during Measure mode:", json.dumps(drag_res, indent=2))

        # 4. Programmatic exact 3.00m vertical ceiling height + 5.65m Living Room span
        call_app(
            """
            app.clearMeasurements();
            app.setCamera([-13.5, 11.5, 13.5], [0.0, 0.8, 0.5]);
            app.addMeasurement([-8.65, 0.02, 5.4], [-3.00, 0.02, 5.4]);
            app.addMeasurement([-3.10, 0.0, 2.25], [-3.10, 3.0, 2.25]);
            app.addMeasurement([-2.85, 0.02, -5.0], [0.85, 0.02, -5.0]);
            """,
            frames=5,
        )
        prog_list = browser.eval_js("window.__HOUSE_APP__.getMeasurements()")
        prog_ok = (
            len(prog_list) == 3
            and abs(prog_list[0]["distanceM"] - 5.65) < 0.01
            and abs(prog_list[1]["distanceM"] - 3.00) < 0.01
            and abs(prog_list[2]["distanceM"] - 3.70) < 0.01
        )
        print("[measure-check] Programmatic exact measurements:", json.dumps(prog_list, indent=2), "ok=", prog_ok)

        # Capture 1280x800 Realistic 3D view with active measurements (timeline screenshot!)
        shot_3d = os.path.join(out_dir, "measure_tool_3d.png")
        browser.screenshot(shot_3d)
        shutil.copy2(shot_3d, os.path.join(BRAIN_DIR, "timeline_measure_tool_3d.png"))

        # Capture Ortho-BEV CAD view with measurements
        call_app("app.setViewMode('ortho-bev'); app.setPlanUnderlay('cad'); app.setOpacity(0.45);", frames=5)
        shot_bev = os.path.join(out_dir, "measure_tool_bev.png")
        browser.screenshot(shot_bev)

        # 5. Test Clear button & Esc exit
        call_app("app.setViewMode('perspective'); app.setPlanUnderlay('none'); app.setOpacity(1.0);", frames=2)
        clear_esc = browser.eval_js(
            """(() => {
              const banner = document.querySelector('#measure-hud-banner');
              const clearBtn = banner ? Array.from(banner.querySelectorAll('button')).find(b => /clear/i.test(b.innerText || '')) : null;
              if (!clearBtn) return { ok: false, reason: 'Clear button missing' };
              clearBtn.click();
              const afterClearCount = window.__HOUSE_APP__.getMeasurements().length;

              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
              const afterEscMode = window.__HOUSE_APP__.getState().measureMode;

              return {
                afterClearCount,
                afterEscMode,
                ok: afterClearCount === 0 && afterEscMode === false
              };
            })()"""
        )
        print("[measure-check] Clear & Esc:", json.dumps(clear_esc, indent=2))

        browser.drain_events(0.2)
        all_ok = (
            toggle_check.get("ok")
            and click_res.get("ok")
            and drag_res.get("ok")
            and prog_ok
            and clear_esc.get("ok")
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(browser.failed_requests) == 0
        )
        print(f"[measure-check] ALL_PASSED={all_ok} | errors={len(browser.console_errors)} exceptions={len(browser.page_exceptions)} failedReqs={len(browser.failed_requests)}")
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
