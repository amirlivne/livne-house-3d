#!/usr/bin/env python3
"""Automated verification for Real-Location Solar Simulation, Scrollable Date/Time
Controls, and Full-State Shareable URLs (#26-#28).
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

    plan_path = os.path.join(PUBLIC_DIR, "plans", "v1-base-floor1", "house-plan.json")
    with open(plan_path, "r", encoding="utf-8") as f:
        plan = json.load(f)
    site = plan.get("meta", {}).get("site")
    print("[solar-check] meta.site in house-plan.json:", site)
    assert site and isinstance(site.get("northAngleDeg"), (int, float)), "Missing meta.site.northAngleDeg"

    static_roots = [PUBLIC_DIR, PROJECT_ROOT]
    base_url = "http://livne.local/livne-house-3d/?plan=v1-base-floor1"

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        browser.navigate(base_url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(4)

        # ---------------------------------------------------------------
        # 1. Astronomical Solar Position Verification (32.9671°N, 35.0962°E)
        # ---------------------------------------------------------------
        solar_cases = [
            ("summer_noon", "2026-06-21", 12 + 40 / 60, (77.0, 82.5), (150.0, 215.0)),
            ("winter_noon", "2026-12-21", 11 + 40 / 60, (31.0, 36.0), (160.0, 200.0)),
            ("summer_morning", "2026-06-21", 8.0, (22.0, 42.0), (65.0, 110.0)),
            ("summer_afternoon", "2026-06-21", 16.5, (25.0, 48.0), (248.0, 292.0)),
            ("summer_night", "2026-06-21", 22.0, (-45.0, 0.0), (0.0, 360.0)),
        ]

        solar_results = {}
        browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              app.setViewMode('perspective');
              app.setRenderMode('realistic');
              app.setOpacity(1.0);
              app.setPlanUnderlay('none');
              app.setCeilingVisible(false);
              app.setLightingEnabled(true);
              app.setShadowsEnabled(true);
              app.setInteriorLightsEnabled(true);
              app.goToPreset('overview');
            })()"""
        )
        browser.wait_frames(3)

        for name, iso_date, hour_val, alt_range, az_range in solar_cases:
            info = browser.eval_js(
                f"""(() => {{
                  const app = window.__HOUSE_APP__;
                  app.setSunDate({json.dumps(iso_date)});
                  app.setSunTime({hour_val});
                  return app.getSolarInfo();
                }})()"""
            )
            browser.wait_frames(4)
            alt = float(info.get("altitudeDeg", info.get("altitude", -999)))
            az = float(info.get("azimuthDeg", info.get("azimuth", -999)))
            alt_ok = alt_range[0] <= alt <= alt_range[1]
            az_ok = az_range[0] <= az <= az_range[1]
            solar_results[name] = {
                "date": iso_date,
                "hour": round(hour_val, 3),
                "info": info,
                "altOk": alt_ok,
                "azOk": az_ok,
            }
            print(f"[solar-check] {name}: alt={alt:.2f}° (ok={alt_ok}) az={az:.2f}° (ok={az_ok}) raw={info}")

            if name in ("summer_morning", "summer_afternoon", "winter_noon", "summer_night"):
                shot = os.path.join(out_dir, f"solar_{name}.png")
                browser.screenshot(shot)
                if name == "summer_afternoon":
                    shutil.copy2(shot, os.path.join(BRAIN_DIR, "timeline_solar_afternoon.png"))
                elif name == "winter_noon":
                    shutil.copy2(shot, os.path.join(BRAIN_DIR, "timeline_solar_winter_noon.png"))

        # Capture close-up interior Living Room shot to inspect warm wooden windows/sliding doors & entrance door
        browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              app.setSunDate('2026-06-21');
              app.setSunTime(10.5);
              app.setCeilingVisible(true);
              app.goToPreset('living');
            })()"""
        )
        browser.wait_frames(4)
        wood_shot = os.path.join(out_dir, "solar_wood_living.png")
        browser.screenshot(wood_shot)
        shutil.copy2(wood_shot, os.path.join(BRAIN_DIR, "timeline_solar_wood_living.png"))
        browser.eval_js("window.__HOUSE_APP__.setCeilingVisible(false); window.__HOUSE_APP__.goToPreset('overview');")
        browser.wait_frames(3)

        # Check HUD layout fit at 1280x800
        hud_fit = browser.eval_js(
            """(() => {
              const panel = document.querySelector('#control-panel, .control-panel, aside, .hud-panel');
              const rect = panel ? panel.getBoundingClientRect() : null;
              const dateSlider = document.querySelector('input[type="range"][id*="date" i], input[type="range"][data-control*="date" i]');
              const timeSlider = document.querySelector('input[type="range"][id*="time" i], input[type="range"][data-control*="time" i]');
              return {
                panelRect: rect ? { top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: Math.round(rect.height), scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight } : null,
                viewportHeight: window.innerHeight,
                hasDateSlider: !!dateSlider,
                hasTimeSlider: !!timeSlider,
                dateSliderId: dateSlider ? dateSlider.id : null,
                timeSliderId: timeSlider ? timeSlider.id : null,
              };
            })()"""
        )
        print("[solar-check] HUD fit:", json.dumps(hud_fit, indent=2))

        # ---------------------------------------------------------------
        # 2. Mouse-Wheel Scroll Scrubbing on Date & Time Sliders
        # ---------------------------------------------------------------
        browser.eval_js("window.__HOUSE_APP__.setSunDate('2026-06-21'); window.__HOUSE_APP__.setSunTime(14.0);")
        browser.wait_frames(2)

        wheel_test = browser.eval_js(
            """(async () => {
              const app = window.__HOUSE_APP__;
              const dateSlider = document.querySelector('input[type="range"][id*="date" i], input[type="range"][data-control*="date" i]');
              const timeSlider = document.querySelector('input[type="range"][id*="time" i], input[type="range"][data-control*="time" i]');
              if (!dateSlider || !timeSlider) return { ok: false, reason: 'sliders missing' };

              const before = app.getState();
              const pos0 = [...before.cameraPos];

              // Wheel up on Date slider (and check parent row too)
              const wDate = new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
              dateSlider.dispatchEvent(wDate);
              await new Promise(r => requestAnimationFrame(r));
              const afterDate = app.getState();

              // Wheel down on Time slider
              const wTime = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
              timeSlider.dispatchEvent(wTime);
              await new Promise(r => requestAnimationFrame(r));
              const afterTime = app.getState();

              const pos1 = afterTime.cameraPos;
              const camDrift = Math.hypot(pos1[0]-pos0[0], pos1[1]-pos0[1], pos1[2]-pos0[2]);
              const dateBefore = before.sunDate ?? before.date;
              const dateAfter = afterDate.sunDate ?? afterDate.date;
              const timeBefore = before.sunTime ?? before.time;
              const timeAfter = afterTime.sunTime ?? afterTime.time;

              return {
                ok: (dateAfter !== dateBefore) && (Math.abs(timeAfter - timeBefore) > 0.01) && (camDrift < 0.01),
                dateBefore, dateAfter,
                timeBefore, timeAfter,
                camDrift: Number(camDrift.toFixed(5)),
                dateWheelPrevented: wDate.defaultPrevented,
                timeWheelPrevented: wTime.defaultPrevented,
              };
            })()"""
        )
        print("[solar-check] Wheel scroll scrubbing test:", json.dumps(wheel_test, indent=2))

        # ---------------------------------------------------------------
        # 3. Full Shareable URL Round-Trip in a Fresh Navigation
        # ---------------------------------------------------------------
        expected = browser.eval_js(
            """(() => {
              const app = window.__HOUSE_APP__;
              app.setViewMode('perspective');
              app.setNavigationMode('walk');
              app.setCamera([4.25, 1.65, -2.15], [-1.85, 1.42, 3.10]);
              app.setRenderMode('sketch');
              app.setOpacity(0.45);
              app.setPlanUnderlay('cad');
              app.setCeilingVisible(true);
              app.setDoorsOpen(false);
              app.setLightingEnabled(true);
              app.setShadowsEnabled(true);
              app.setInteriorLightsEnabled(false);
              app.setSunDate('2026-06-21');
              app.setSunTime(16.25);
              return {
                shareUrl: app.getShareUrl(),
                state: app.getState()
              };
            })()"""
        )
        browser.wait_frames(3)
        # Re-read shareUrl after frames settle
        share_url = browser.eval_js("window.__HOUSE_APP__.getShareUrl()")
        state_before = browser.eval_js("window.__HOUSE_APP__.getState()")
        print("[solar-check] Generated shareUrl:", share_url)

        # Navigate away to about:blank to destroy all JS state, then load share_url fresh!
        browser.navigate("about:blank")
        browser.navigate(share_url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(4)
        state_after = browser.eval_js("window.__HOUSE_APP__.getState()")

        # Compare every single field!
        p0, p1 = state_before["cameraPos"], state_after["cameraPos"]
        pos_err = math.sqrt(sum((a - b) ** 2 for a, b in zip(p0, p1)))
        d0, d1 = state_before["minimapPose"], state_after["minimapPose"]
        yaw0 = math.atan2(d0["dirX"], d0["dirZ"])
        yaw1 = math.atan2(d1["dirX"], d1["dirZ"])
        yaw_err = abs(math.degrees(math.atan2(math.sin(yaw1 - yaw0), math.cos(yaw1 - yaw0))))

        def get_field(st, *names):
            for n in names:
                if n in st:
                    return st[n]
            return None

        checks = {
            "planId": get_field(state_after, "currentPlanId") == get_field(state_before, "currentPlanId"),
            "navMode": get_field(state_after, "navMode", "navigationMode") == "walk",
            "viewMode": get_field(state_after, "viewMode") == "perspective",
            "renderMode": get_field(state_after, "renderMode") == "sketch",
            "opacity": abs(float(get_field(state_after, "opacity")) - 0.45) < 0.02,
            "planUnderlay": get_field(state_after, "planUnderlay", "underlayMode") == "cad",
            "ceilingVisible": get_field(state_after, "ceilingVisible") is True,
            "doorsOpen": get_field(state_after, "doorsOpen") is False,
            "lightingEnabled": get_field(state_after, "lightingEnabled") is True,
            "shadowsEnabled": get_field(state_after, "shadowsEnabled") is True,
            "interiorLightsEnabled": get_field(state_after, "interiorLightsEnabled") is False,
            "sunDate": get_field(state_after, "sunDate", "date") == "2026-06-21",
            "sunTime": abs(float(get_field(state_after, "sunTime", "time")) - 16.25) < 0.03,
            "cameraPosExact": pos_err < 0.03,
            "cameraYawExact": yaw_err < 1.5,
        }
        roundtrip_ok = all(checks.values())
        print("[solar-check] URL Round-Trip checks:", json.dumps(checks, indent=2))
        print(f"[solar-check] URL Round-Trip posErr={pos_err:.4f}m yawErr={yaw_err:.2f}° ok={roundtrip_ok}")
        if not roundtrip_ok:
            print("  BEFORE:", json.dumps(state_before, indent=2))
            print("  AFTER:", json.dumps(state_after, indent=2))

        browser.drain_events(0.2)
        all_solar_ok = all(v["altOk"] and v["azOk"] for v in solar_results.values())
        all_ok = (
            all_solar_ok
            and wheel_test.get("ok", False)
            and roundtrip_ok
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(browser.failed_requests) == 0
        )
        print(
            f"[solar-check] ALL_PASSED={all_ok} | solar={all_solar_ok} wheel={wheel_test.get('ok')} "
            f"roundtrip={roundtrip_ok} errors={len(browser.console_errors)} exceptions={len(browser.page_exceptions)} "
            f"failedReqs={len(browser.failed_requests)}"
        )
        if browser.console_errors:
            print("  CONSOLE ERRORS:", browser.console_errors)
        if browser.page_exceptions:
            print("  EXCEPTIONS:", browser.page_exceptions)
        if browser.failed_requests:
            print("  FAILED REQS:", browser.failed_requests)
        if not all_ok:
            sys.exit(1)


if __name__ == "__main__":
    main()
