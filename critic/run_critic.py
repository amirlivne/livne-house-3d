#!/usr/bin/env python3
"""Automated Self-Critic & Visual Verifier for the Livne House 3D model.

Runs headless Google Chrome (WebGL2 SwiftShader) via CDP remote-debugging-pipe
against the Livne House 3D app (including GitHub Pages subpath simulation to
catch any non-relative asset URLs), verifies versioned snapshot routing
(?plan=v1-base-floor1) and Snapshot Switcher HUD, captures all deterministic
views, computes exact pixel-level 3D-vs-2D wall alignment metrics (Recall,
Precision, IoU + 1m grid hotspots + alignment_diff.png), verifies BEV minimap
live movement, and audits browser console errors & 404s.
"""

import argparse
import base64
import json
import os
import shutil
import sys
import time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
PUBLIC_DIR = os.path.join(PROJECT_ROOT, "public")
DIST_DIR = os.path.join(PROJECT_ROOT, "dist")
BRAIN_DIR = "/Users/amirlivne/.gemini/antigravity/brain/ef13efc5-f9e4-4292-a128-c7bfb1dacc99"

sys.path.insert(0, SCRIPT_DIR)
from cdp_browser import CDPBrowser


def save_data_url_png(data_url, out_path):
    _, b64 = data_url.split(",", 1)
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(base64.b64decode(b64))


def pick_preset(presets, keywords, fallback_index=0):
    for kw in keywords:
        for p in presets:
            hay = (p.get("id", "") + " " + p.get("name", "")).lower()
            if kw in hay:
                return p
    if presets and 0 <= fallback_index < len(presets):
        return presets[fallback_index]
    return None


def resolve_snapshot(plan_id=None):
    """Resolve snapshot folder & house-plan.json via public/plans/index.json."""
    index_path = os.path.join(PUBLIC_DIR, "plans", "index.json")
    if os.path.isfile(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            reg = json.load(f)
        target_id = plan_id or reg.get("defaultPlan") or "v1-base-floor1"
        entry = next((p for p in reg.get("plans", []) if p.get("id") == target_id), None)
        if not entry and reg.get("plans"):
            entry = reg["plans"][0]
            target_id = entry["id"]
        if entry:
            rel_path = entry["path"].lstrip("./").rstrip("/")
            plan_dir = os.path.join(PUBLIC_DIR, rel_path)
            plan_json = os.path.join(plan_dir, "house-plan.json")
            return target_id, rel_path, plan_dir, plan_json, reg

    # Fallback to direct v1-base-floor1 or legacy public/plans/house-plan.json
    v1_dir = os.path.join(PUBLIC_DIR, "plans", "v1-base-floor1")
    if os.path.isfile(os.path.join(v1_dir, "house-plan.json")):
        return "v1-base-floor1", "plans/v1-base-floor1", v1_dir, os.path.join(v1_dir, "house-plan.json"), None
    return None, "plans", os.path.join(PUBLIC_DIR, "plans"), os.path.join(PUBLIC_DIR, "plans", "house-plan.json"), None


def resolve_plan_asset_url(asset_url, snapshot_rel_path, base_path):
    """Resolve cadUrl / coloredUrl relative to snapshot_rel_path under base_path."""
    prefix = ("/" + base_path.strip("/")) if base_path and base_path.strip("/") else ""
    if not asset_url:
        return f"{prefix}/{snapshot_rel_path}/plan-cad.png"
    if asset_url.startswith("http://") or asset_url.startswith("https://"):
        return asset_url
    if asset_url.startswith("/"):
        return f"{prefix}{asset_url}"
    clean = asset_url.lstrip("./")
    if clean.startswith("plans/"):
        return f"{prefix}/{clean}"
    return f"{prefix}/{snapshot_rel_path}/{clean}"


def main():
    parser = argparse.ArgumentParser(description="Livne House 3D Automated Critic")
    parser.add_argument("--url", default=None, help="Optional live dev server URL (e.g. http://127.0.0.1:5173)")
    parser.add_argument("--plan", default="v1-base-floor1", help="Snapshot plan ID to verify")
    parser.add_argument("--base-path", default="/livne-house-3d", help="Simulated GitHub Pages subpath (use '' for root)")
    parser.add_argument("--tag", default="iter1", help="Iteration tag for timeline screenshots (e.g. iter1, final)")
    parser.add_argument("--save-timeline", action="store_true", help="Copy 1280x800 timeline PNGs to brain dir")
    args = parser.parse_args()

    plan_id, snap_rel, plan_dir, plan_json_path, registry = resolve_snapshot(args.plan)
    if not os.path.isfile(plan_json_path):
        print(f"ERROR: Missing {plan_json_path}", file=sys.stderr)
        sys.exit(2)

    with open(plan_json_path, "r", encoding="utf-8") as f:
        plan = json.load(f)

    plan_img = plan["meta"]["planImage"]
    world_bounds = plan_img["worldBounds"]
    pw = int(plan_img.get("pixelWidth", 2640))
    ph = int(plan_img.get("pixelHeight", 2100))

    # Exact aspect-preserving ortho capture dimensions (half-res of 2640x2100 = 1320x1050)
    if pw > 1600:
        ortho_w = pw // 2
        ortho_h = ph // 2
    else:
        ortho_w, ortho_h = pw, ph

    presets = plan.get("cameraPresets", [])

    # Build static roots mirroring src/serve.py (public/ first, then dist/ if built, then project root)
    static_roots = [PUBLIC_DIR]
    if os.path.isdir(DIST_DIR) and os.path.isfile(os.path.join(DIST_DIR, "index.html")):
        static_roots.append(DIST_DIR)
    static_roots.append(PROJECT_ROOT)

    use_static = args.url is None
    base_path = args.base_path.rstrip("/") if use_static else ""
    if use_static:
        q = f"?plan={plan_id}" if plan_id else ""
        target_url = f"http://livne.local{base_path}/{q}"
    else:
        target_url = args.url

    out_dir = os.path.join(SCRIPT_DIR, "captures")
    os.makedirs(out_dir, exist_ok=True)

    with open(os.path.join(SCRIPT_DIR, "alignment_analyzer.js"), "r", encoding="utf-8") as f:
        analyzer_js = f.read()

    report = {
        "tag": args.tag,
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "planId": plan_id,
        "snapshotPath": snap_rel,
        "simulatedBasePath": base_path,
        "targetUrl": target_url,
        "orthoSize": [ortho_w, ortho_h],
        "snapshotCheck": None,
        "captures": {},
        "alignment": None,
        "minimapTest": None,
        "consoleErrors": [],
        "pageExceptions": [],
        "failedRequests": [],
        "timelineScreenshots": [],
    }

    with CDPBrowser(static_roots=static_roots if use_static else None, base_path=base_path, timeout=60.0) as browser:
        browser.start(width=1280, height=800)
        print(f"[critic] Navigating to {target_url} (subpath={base_path or '/'}) ...")
        browser.navigate(target_url)

        # Wait for window.__HOUSE_APP__ and its ready promise
        app_ready = browser.eval_js(
            """(async () => {
              const t0 = Date.now();
              while (!window.__HOUSE_APP__ && Date.now() - t0 < 20000) {
                await new Promise(r => setTimeout(r, 100));
              }
              if (!window.__HOUSE_APP__) return { ok: false, reason: 'window.__HOUSE_APP__ missing' };
              if (window.__HOUSE_APP__.ready) await window.__HOUSE_APP__.ready;
              return {
                ok: true,
                methods: Object.keys(window.__HOUSE_APP__),
                hasWebGL: !!document.querySelector('canvas'),
                currentPlanId: typeof window.__HOUSE_APP__.getCurrentPlanId === 'function'
                  ? window.__HOUSE_APP__.getCurrentPlanId() : null
              };
            })()""",
            timeout=60.0,
        )
        print("[critic] App ready:", app_ready)
        if not app_ready or not app_ready.get("ok"):
            raise RuntimeError(f"App failed to initialize: {app_ready}")

        browser.wait_frames(3)

        # Verify Snapshot Routing & Snapshot Switcher HUD
        snap_check = browser.eval_js(
            f"""(() => {{
              const app = window.__HOUSE_APP__;
              const currentId = typeof app.getCurrentPlanId === 'function' ? app.getCurrentPlanId() : null;
              const hasLoadPlan = typeof app.loadPlan === 'function';
              const selects = Array.from(document.querySelectorAll('select'));
              const planSelect = selects.find(s =>
                Array.from(s.options).some(o => o.value === {json.dumps(plan_id)} || o.text.includes('v1'))
              );
              const buttons = Array.from(document.querySelectorAll('button')).map(b => (b.innerText || b.title || '').trim());
              return {{
                expectedPlanId: {json.dumps(plan_id)},
                actualPlanId: currentId,
                planIdMatches: currentId === {json.dumps(plan_id)},
                hasLoadPlan,
                switcherFound: !!planSelect,
                switcherOptions: planSelect ? Array.from(planSelect.options).map(o => ({{ value: o.value, text: o.text }})) : [],
                hasNewTabBtn: buttons.some(t => /new tab/i.test(t)),
                hasShareBtn: buttons.some(t => /share|copy.*link/i.test(t)),
              }};
            }})()"""
        )
        report["snapshotCheck"] = snap_check
        print("[critic] Snapshot & HUD check:", snap_check)

        # --- Helper to safely invoke __HOUSE_APP__ methods ---
        def call_app(js_body, frames=3):
            browser.eval_js(f"(() => {{ const app = window.__HOUSE_APP__; {js_body} }})()", timeout=60.0)
            browser.wait_frames(frames)

        # --- A. Exact Ortho-BEV Critic Mask ---
        print(f"[critic] Capturing Exact Ortho-BEV Critic Mask ({ortho_w}x{ortho_h}) ...")
        browser.set_viewport(ortho_w, ortho_h, scale=1)
        call_app(
            """
            app.setHudVisible(false);
            app.setCeilingVisible(false);
            app.setPlanUnderlay('none');
            app.setOpacity(1.0);
            app.setViewMode('ortho-bev');
            app.setRenderMode('critic-mask');
            """,
            frames=4,
        )
        mask_path = os.path.join(out_dir, "capture_critic_mask.png")
        mask_png_bytes = browser.screenshot(mask_path)
        report["captures"]["critic_mask"] = mask_path

        # --- B. Exact Ortho-BEV 2D+3D Overlay ---
        print(f"[critic] Capturing Exact Ortho-BEV 2D+3D Overlay ({ortho_w}x{ortho_h}) ...")
        call_app(
            """
            app.setHudVisible(false);
            app.setCeilingVisible(false);
            app.setPlanUnderlay('cad');
            app.setRenderMode('realistic');
            app.setOpacity(0.45);
            app.setViewMode('ortho-bev');
            """,
            frames=4,
        )
        overlay_path = os.path.join(out_dir, "capture_ortho_overlay.png")
        browser.screenshot(overlay_path)
        report["captures"]["ortho_overlay"] = overlay_path

        # --- Run Pixel-Exact Alignment Analyzer inside Chrome ---
        print("[critic] Running pixel-exact 3D-vs-2D alignment analysis ...")
        browser.eval_js(analyzer_js, await_promise=False)
        mask_data_url = "data:image/png;base64," + base64.b64encode(mask_png_bytes).decode("ascii")
        cad_url = resolve_plan_asset_url(plan_img.get("cadUrl", "plan-cad.png"), snap_rel, base_path)
        colored_url = resolve_plan_asset_url(plan_img.get("coloredUrl", "plan-colored.png"), snap_rel, base_path)
        payload = json.dumps(
            {
                "cadUrl": cad_url,
                "coloredUrl": colored_url,
                "criticMaskDataUrl": mask_data_url,
                "worldBounds": world_bounds,
            }
        )
        align_res = browser.eval_js(
            f"window.__RUN_ALIGNMENT_ANALYSIS__({payload})",
            await_promise=True,
            timeout=60.0,
        )

        diff_path = os.path.join(SCRIPT_DIR, "alignment_diff.png")
        debug_mask_path = os.path.join(SCRIPT_DIR, "cad_wall_mask_debug.png")
        save_data_url_png(align_res.pop("diffPngDataUrl"), diff_path)
        save_data_url_png(align_res.pop("debugMaskPngDataUrl"), debug_mask_path)
        report["alignment"] = align_res
        report["captures"]["alignment_diff"] = diff_path
        report["captures"]["cad_wall_mask_debug"] = debug_mask_path

        m = align_res["metrics"]
        print(
            f"[critic] ALIGNMENT: IoU={m['wallIoU']*100:.1f}% (2px tol: {m['wallIoU2px']*100:.1f}%) | "
            f"Recall={m['wallRecall']*100:.1f}% | Precision={m['wallPrecision']*100:.1f}%"
        )

        # --- Switch to 1280x800 Full-Window Views (with HUD + BEV Minimap) ---
        browser.set_viewport(1280, 800, scale=1)
        browser.wait_frames(2)

        def set_view_preset(preset_obj, fallback_pos, fallback_target):
            if preset_obj and preset_obj.get("id"):
                pid = json.dumps(preset_obj["id"])
                call_app(f"app.goToPreset({pid});", frames=3)
            else:
                p_js = json.dumps(fallback_pos)
                t_js = json.dumps(fallback_target)
                call_app(f"app.setCamera({p_js}, {t_js});", frames=3)

        overview_p = pick_preset(presets, ["overview", "exterior", "hero"], 0)
        living_p = pick_preset(presets, ["living", "kitchen", "salon"], 1)
        master_p = pick_preset(presets, ["master", "parent", "suite", "horim"], 2)
        patio_p = pick_preset(presets, ["patio", "courtyard", "yard", "garden"], 3)

        # C1. Realistic Mode — Exterior Cutaway Overview (1280x800, real floor materials!)
        print("[critic] Capturing Realistic Overview (1280x800) ...")
        call_app(
            """
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setLightingEnabled(true);
            app.setOpacity(1.0);
            app.setPlanUnderlay('none');
            app.setCeilingVisible(false);
            app.setHudVisible(true);
            """,
            frames=3,
        )
        set_view_preset(overview_p, [-10.5, 11.5, 11.5], [0.0, 1.0, 0.0])
        p_overview = os.path.join(out_dir, "capture_realistic_overview.png")
        browser.screenshot(p_overview)
        report["captures"]["realistic_overview"] = p_overview

        # C1b. Realistic Mode — Exterior Overview with Ceiling ON
        print("[critic] Capturing Realistic Overview Ceiling ON (1280x800) ...")
        call_app("app.setCeilingVisible(true);", frames=3)
        p_overview_ceil = os.path.join(out_dir, "capture_realistic_overview_ceiling.png")
        browser.screenshot(p_overview_ceil)
        report["captures"]["realistic_overview_ceiling"] = p_overview_ceil

        # C2. Realistic Mode — Living / Kitchen Interior (with ceiling ON)
        print("[critic] Capturing Realistic Living/Kitchen Interior (1280x800) ...")
        set_view_preset(living_p, [-5.5, 1.65, 5.2], [2.5, 1.4, 4.5])
        p_living = os.path.join(out_dir, "capture_realistic_living.png")
        browser.screenshot(p_living)
        report["captures"]["realistic_living"] = p_living

        # C3. Realistic Mode — Master Suite Interior (with ceiling ON)
        print("[critic] Capturing Realistic Master Suite (1280x800) ...")
        set_view_preset(master_p, [-3.0, 1.65, -4.5], [-0.5, 1.4, -5.0])
        p_master = os.path.join(out_dir, "capture_realistic_master.png")
        browser.screenshot(p_master)
        report["captures"]["realistic_master"] = p_master

        # C4. Realistic Mode — Courtyard / Patio (with ceiling ON)
        print("[critic] Capturing Realistic Courtyard/Patio (1280x800) ...")
        set_view_preset(patio_p, [-7.5, 2.2, -3.5], [1.0, 1.5, 1.5])
        p_patio = os.path.join(out_dir, "capture_realistic_patio.png")
        browser.screenshot(p_patio)
        report["captures"]["realistic_patio"] = p_patio

        # D. Sketch Mode View (1280x800)
        print("[critic] Capturing Sketch Mode View (1280x800) ...")
        call_app(
            """
            app.setViewMode('perspective');
            app.setRenderMode('sketch');
            app.setOpacity(1.0);
            app.setPlanUnderlay('none');
            app.setCeilingVisible(false);
            app.setHudVisible(true);
            """,
            frames=3,
        )
        set_view_preset(overview_p, [-10.5, 11.5, 11.5], [0.0, 1.0, 0.0])
        p_sketch = os.path.join(out_dir, "capture_sketch.png")
        browser.screenshot(p_sketch)
        report["captures"]["sketch"] = p_sketch

        # E1. Opacity X-Ray Perspective View (CAD Underlay, 1280x800)
        print("[critic] Capturing Opacity X-Ray Perspective View (1280x800) ...")
        call_app(
            """
            app.setViewMode('perspective');
            app.setRenderMode('realistic');
            app.setLightingEnabled(true);
            app.setOpacity(0.35);
            app.setPlanUnderlay('cad');
            app.setCeilingVisible(false);
            app.setHudVisible(true);
            """,
            frames=3,
        )
        set_view_preset(overview_p, [-8.5, 12.5, 9.5], [0.0, 0.2, 0.0])
        p_xray = os.path.join(out_dir, "capture_xray_cad.png")
        browser.screenshot(p_xray)
        report["captures"]["xray_cad"] = p_xray

        # E2. Colored Plan Underlay Perspective View (1280x800)
        print("[critic] Capturing Colored Plan Underlay View (1280x800) ...")
        call_app("app.setPlanUnderlay('colored'); app.setOpacity(0.4);", frames=3)
        p_colored = os.path.join(out_dir, "capture_xray_colored.png")
        browser.screenshot(p_colored)
        report["captures"]["xray_colored"] = p_colored

        # F. BEV Minimap Movement Test (3 distinct camera poses + WASD + pixel-diff verification)
        print("[critic] Running BEV Minimap Movement Test ...")
        call_app(
            """
            app.setRenderMode('realistic');
            app.setOpacity(1.0);
            app.setPlanUnderlay('none');
            app.setCeilingVisible(false);
            app.setHudVisible(true);
            """,
            frames=2,
        )

        def snap_minimap_canvas():
            return browser.eval_js(
                """(() => {
                  const canvases = Array.from(document.querySelectorAll('canvas'));
                  const mm = canvases.find(c => c.width > 50 && c.width < 700 && c.offsetWidth > 0);
                  if (!mm) return { found: false, canvasCount: canvases.length };
                  const rect = mm.getBoundingClientRect();
                  return {
                    found: true,
                    width: mm.width,
                    height: mm.height,
                    rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
                    dataUrl: mm.toDataURL('image/png')
                  };
                })()""",
                timeout=60.0,
            )

        mm_poses = [
            ("pos1_sw", [-6.0, 2.5, 5.5], [2.0, 1.2, 4.0]),
            ("pos2_ne", [5.0, 2.5, -4.0], [-2.0, 1.2, 1.0]),
            ("pos3_center_rot", [0.0, 2.5, 0.5], [0.0, 1.2, -5.0]),
        ]
        mm_snaps = []
        wasd_moved = False
        for label, pos, tgt in mm_poses:
            call_app(f"app.setCamera({json.dumps(pos)}, {json.dumps(tgt)});", frames=3)
            if label == "pos3_center_rot":
                before_cam = browser.eval_js("window.__HOUSE_APP__.getState().cameraPos", timeout=30.0)
                browser.eval_js("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));", timeout=30.0)
                browser.wait_frames(5)
                browser.eval_js("window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', code: 'KeyW', bubbles: true }));", timeout=30.0)
                browser.wait_frames(2)
                after_cam = browser.eval_js("window.__HOUSE_APP__.getState().cameraPos", timeout=30.0)
                if before_cam and after_cam:
                    dist = sum((a - b) ** 2 for a, b in zip(before_cam, after_cam)) ** 0.5
                    wasd_moved = dist > 0.05
                    print(f"[critic] WASD 'W' movement delta: {dist:.3f}m (moved={wasd_moved})")
            snap = snap_minimap_canvas()
            full_path = os.path.join(out_dir, f"capture_minimap_{label}.png")
            browser.screenshot(full_path)
            report["captures"][f"minimap_{label}"] = full_path
            mm_snaps.append({"label": label, "snap": snap})

        mm_diff = browser.eval_js(
            f"""(async () => {{
              const snaps = {json.dumps([s['snap'] for s in mm_snaps])};
              if (snaps.some(s => !s.found)) return {{ ok: false, reason: 'minimap canvas not found', snaps }};
              async function loadPx(url) {{
                const img = new Image();
                img.src = url;
                await new Promise((ok, err) => {{ img.onload = ok; img.onerror = err; }});
                const c = document.createElement('canvas');
                c.width = img.width; c.height = img.height;
                const ctx = c.getContext('2d');
                ctx.drawImage(img, 0, 0);
                return ctx.getImageData(0, 0, c.width, c.height).data;
              }}
              const p0 = await loadPx(snaps[0].dataUrl);
              const p1 = await loadPx(snaps[1].dataUrl);
              const p2 = await loadPx(snaps[2].dataUrl);
              function diffCount(a, b) {{
                let d = 0;
                for (let i = 0; i < a.length; i += 4) {{
                  if (Math.abs(a[i]-b[i]) + Math.abs(a[i+1]-b[i+1]) + Math.abs(a[i+2]-b[i+2]) > 25) d++;
                }}
                return d;
              }}
              const d01 = diffCount(p0, p1);
              const d12 = diffCount(p1, p2);
              const d02 = diffCount(p0, p2);
              return {{
                ok: d01 > 20 && d12 > 20 && d02 > 20,
                canvasSize: [snaps[0].width, snaps[0].height],
                diffPixels_0_1: d01,
                diffPixels_1_2: d12,
                diffPixels_0_2: d02
              }};
            }})()"""
        )
        if isinstance(mm_diff, dict):
            mm_diff["wasdMoved"] = wasd_moved
        report["minimapTest"] = mm_diff
        print("[critic] Minimap test:", mm_diff)

        # Save ortho-BEV 2D+3D overlay in 1280x800 as well for Swarm UI Timeline
        call_app(
            """
            app.setViewMode('ortho-bev');
            app.setRenderMode('realistic');
            app.setOpacity(0.45);
            app.setPlanUnderlay('cad');
            app.setCeilingVisible(false);
            app.setHudVisible(true);
            """,
            frames=8,
        )
        p_ortho_1280 = os.path.join(out_dir, "capture_ortho_overlay_1280x800.png")
        browser.screenshot(p_ortho_1280)
        report["captures"]["ortho_overlay_1280x800"] = p_ortho_1280

        browser.drain_events(0.2)
        report["consoleErrors"] = browser.console_errors
        report["pageExceptions"] = browser.page_exceptions
        report["failedRequests"] = browser.failed_requests

    if args.save_timeline:
        os.makedirs(BRAIN_DIR, exist_ok=True)
        timeline_map = [
            (p_overview, f"timeline_{args.tag}_realistic.png"),
            (p_ortho_1280, f"timeline_{args.tag}_ortho_overlay.png"),
            (p_sketch, f"timeline_{args.tag}_sketch.png"),
            (p_xray, f"timeline_{args.tag}_xray.png"),
            (p_living, f"timeline_{args.tag}_living.png"),
        ]
        for src, dst_name in timeline_map:
            dst = os.path.join(BRAIN_DIR, dst_name)
            shutil.copy2(src, dst)
            report["timelineScreenshots"].append(dst)

    report_path = os.path.join(SCRIPT_DIR, "report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"[critic] Report saved to {report_path}")
    print(f"[critic] Console errors: {len(report['consoleErrors'])}, Exceptions: {len(report['pageExceptions'])}, Failed reqs: {len(report['failedRequests'])}")
    if report["consoleErrors"]:
        print("  CONSOLE ERRORS:", report["consoleErrors"][:10])
    if report["pageExceptions"]:
        print("  PAGE EXCEPTIONS:", report["pageExceptions"][:10])
    if report["failedRequests"]:
        print("  FAILED REQUESTS:", report["failedRequests"][:10])


if __name__ == "__main__":
    main()
