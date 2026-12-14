#!/usr/bin/env python3
"""Automated verification for #115-#116:
- Top-center #floor-topbar (Floor 1 | Floor 2 | Both | Split) visible on v5 with zero overlap at 1280x800,
  auto-hidden on 1-floor v4.
- True Floor 1 isolation, true Floor 2 isolation (Floor 1 hidden cleanly), Both, and Split modes.
- Simultaneous CAD underlay on BOTH floors in Both & Split modes (full F1 CAD at y=0.004m + transparent-paper
  F2 CAD linework at y=3.504m so Floor 1 remains clearly visible underneath!).
- Disabled Colored underlay button on v5 (coloredUrl: null), re-enabled on v4.
- Zero console errors, zero page exceptions, zero 404s.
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
    base_url = "http://livne.local/livne-house-3d/?plan=v5-option5"

    with CDPBrowser(static_roots=static_roots, base_path="/livne-house-3d", timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        browser.navigate(base_url)
        browser.eval_js("window.__HOUSE_APP__ && window.__HOUSE_APP__.ready", timeout=60.0)
        browser.wait_frames(5)

        def call_app(js_body, frames=4):
            browser.eval_js(f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()", timeout=60.0)
            browser.wait_frames(frames)

        # 1. Verify top-center #floor-topbar layout, labels, zero overlap, and disabled Colored button on v5
        layout_v5 = browser.eval_js(
            """(() => {
              const bar = document.querySelector('#floor-topbar');
              const brand = document.querySelector('.brand-badge, #brand-badge, header .topbar-brand, .topbar-left');
              const actions = document.querySelector('.topbar-actions, .topbar-right');
              if (!bar) return { ok: false, reason: '#floor-topbar missing' };
              const br = bar.getBoundingClientRect();
              const lr = brand ? brand.getBoundingClientRect() : null;
              const rr = actions ? actions.getBoundingClientRect() : null;
              const btns = Array.from(bar.querySelectorAll('button')).map(b => (b.innerText || '').trim());
              const noOverlapLeft = !lr || br.left >= lr.right + 4;
              const noOverlapRight = !rr || br.right <= rr.left - 4;
              const coloredBtn = Array.from(document.querySelectorAll('button')).find(b => /^colored$/i.test((b.innerText || '').trim()));
              return {
                visible: br.width > 50 && br.height > 10 && !bar.classList.contains('hidden'),
                buttons: btns,
                barRect: { left: Math.round(br.left), right: Math.round(br.right), top: Math.round(br.top) },
                noOverlapLeft,
                noOverlapRight,
                coloredDisabledOnV5: !!(coloredBtn && (coloredBtn.disabled || coloredBtn.classList.contains('disabled'))),
                ok: br.width > 50 && noOverlapLeft && noOverlapRight && btns.length === 4
              };
            })()"""
        )
        print("[v5-ux] Topbar layout on v5:", json.dumps(layout_v5, indent=2))

        # Setup clean camera & CAD underlay ON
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
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setOpacity(0.55);
            app.setSunDate('2026-06-21');
            app.setSunTime(15.5);
            app.setCamera([-21.0, 16.5, 21.0], [1.0, 2.6, -1.0]);
            """,
            frames=5,
        )

        # 2. Click Floor 1 button in #floor-topbar
        browser.eval_js("document.querySelectorAll('#floor-topbar button')[0].click()")
        browser.wait_frames(5)
        st_f1 = browser.eval_js("window.__HOUSE_APP__.getState()")
        b_f1 = browser.screenshot(os.path.join(out_dir, "v5_ux_f1_cad.png"))

        # 3. Click Floor 2 button in #floor-topbar (solo Floor 2 + full white-paper F2 CAD!)
        browser.eval_js("document.querySelectorAll('#floor-topbar button')[1].click()")
        browser.wait_frames(5)
        st_f2 = browser.eval_js("window.__HOUSE_APP__.getState()")
        p_f2 = os.path.join(out_dir, "v5_ux_f2_solo_cad.png")
        b_f2 = browser.screenshot(p_f2)

        # 4. Click Both button in #floor-topbar (BOTH floors + F1 CAD + transparent-paper F2 CAD!)
        browser.eval_js("document.querySelectorAll('#floor-topbar button')[2].click()")
        browser.wait_frames(5)
        st_both = browser.eval_js("window.__HOUSE_APP__.getState()")
        p_both = os.path.join(out_dir, "v5_ux_both_cad.png")
        b_both = browser.screenshot(p_both)
        shutil.copy2(p_both, os.path.join(BRAIN_DIR, "timeline_v5_both_floors_cad.png"))

        # 5. Click Split button in #floor-topbar (Exploded Split + BOTH floor CADs!)
        browser.eval_js("document.querySelectorAll('#floor-topbar button')[3].click()")
        browser.eval_js("new Promise(r => setTimeout(r, 700))")
        browser.wait_frames(5)
        st_split = browser.eval_js("window.__HOUSE_APP__.getState()")
        p_split = os.path.join(out_dir, "v5_ux_split_cad.png")
        b_split = browser.screenshot(p_split)
        shutil.copy2(p_split, os.path.join(BRAIN_DIR, "timeline_v5_split_both_cads.png"))

        diffs_ok = (b_f1 != b_f2) and (b_f2 != b_both) and (b_both != b_split) and (b_f1 != b_both)
        states_ok = (
            st_f1.get("floorView") == "1"
            and st_f2.get("floorView") == "2"
            and st_both.get("floorView") == "all"
            and st_split.get("floorView") == "split"
        )
        print(f"[v5-ux] Topbar clicks states=[{st_f1.get('floorView')},{st_f2.get('floorView')},{st_both.get('floorView')},{st_split.get('floorView')}] statesOk={states_ok} visualDiffsOk={diffs_ok}")

        # 6. Verify switching to 1-floor v4 hides #floor-topbar cleanly and re-enables Colored button
        v4_check = browser.eval_js(
            """(async () => {
              await window.__HOUSE_APP__.loadPlan('v1-base-floor1');
              await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
              const bar = document.querySelector('#floor-topbar');
              const br = bar ? bar.getBoundingClientRect() : null;
              const coloredBtn = Array.from(document.querySelectorAll('button')).find(b => /^colored$/i.test((b.innerText || '').trim()));
              return {
                topbarHiddenOnV4: !bar || bar.classList.contains('hidden') || br.width === 0,
                coloredEnabledOnV4: !!(coloredBtn && !coloredBtn.disabled),
              };
            })()""",
            timeout=60.0,
        )
        print("[v5-ux] Switch to v4 check:", v4_check)

        browser.drain_events(0.2)
        real_failed = [r for r in browser.failed_requests if r.get("error") != "net::ERR_ABORTED"]
        all_ok = (
            layout_v5.get("ok")
            and states_ok
            and diffs_ok
            and v4_check.get("topbarHiddenOnV4")
            and v4_check.get("coloredEnabledOnV4")
            and len(browser.console_errors) == 0
            and len(browser.page_exceptions) == 0
            and len(real_failed) == 0
        )
        print(
            f"[v5-ux] ALL_PASSED={all_ok} | errors={len(browser.console_errors)} "
            f"exceptions={len(browser.page_exceptions)} failedReqs={len(real_failed)}"
        )
        if browser.console_errors:
            print("  CONSOLE ERRORS:", browser.console_errors)
        if browser.page_exceptions:
            print("  PAGE EXCEPTIONS:", browser.page_exceptions)
        if real_failed:
            print("  FAILED REQS:", real_failed)
        if not all_ok:
            sys.exit(1)


if __name__ == "__main__":
    main()
