#!/usr/bin/env python3
"""
Dual-Floor Diagnostic Overlay Verifier for v6 — Option 6 (22.12.2026 · 2 Floors).
Renders scripts/verify_v6_f1_overlay.png (Floor 1 over plan-cad-f1.png) and
scripts/verify_v6_f2_overlay.png (Floor 2 over plan-cad-f2.png) showing:
  - Structural walls (red), sloped parapets (bright orange), openings (cyan)
  - Vertical-bar railings (teal), roof parapets (amber-brown)
  - Stairs (yellow), upper-slab void holes (magenta outline), pergolas (olive)
  - Outdoor features: NW shed, BBQ kitchen, 12 oval stepping stones (emerald)
  - Furniture footprints + front-facing arrows (purple/red)
  - GovMap Helka 297 parcel polygon (bright cyan)
"""

import json
import math
import os
import subprocess
import tempfile

PROJECT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d"
SNAP_DIR = os.path.join(PROJECT_DIR, "public/plans/v6-option6")
PLAN_JSON = os.path.join(SNAP_DIR, "house-plan.json")
F1_PNG = os.path.join(SNAP_DIR, "plan-cad-f1.png")
F2_PNG = os.path.join(SNAP_DIR, "plan-cad-f2.png")
OUT_F1 = os.path.join(PROJECT_DIR, "scripts/verify_v6_f1_overlay.png")
OUT_F2 = os.path.join(PROJECT_DIR, "scripts/verify_v6_f2_overlay.png")

SWIFT_SRC = r'''
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
func loadPNG(_ path: String) -> CGImage {
    let url = URL(fileURLWithPath: path)
    let src = CGImageSourceCreateWithURL(url as CFURL, nil)!
    return CGImageSourceCreateImageAtIndex(src, 0, nil)!
}

let baseImg = loadPNG(args[1])
let w = baseImg.width, h = baseImg.height
let data = try Data(contentsOf: URL(fileURLWithPath: args[2]))
let spec = try JSONSerialization.jsonObject(with: data) as! [String: Any]
let minX = spec["minX"] as! Double, maxX = spec["maxX"] as! Double
let minZ = spec["minZ"] as! Double, maxZ = spec["maxZ"] as! Double

func toPx(_ x: Double, _ z: Double) -> CGPoint {
    CGPoint(
        x: (x - minX) / (maxX - minX) * Double(w),
        y: (maxZ - z) / (maxZ - minZ) * Double(h)
    )
}

let cs = CGColorSpaceCreateDeviceRGB()
let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                    space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.draw(baseImg, in: CGRect(x: 0, y: 0, width: w, height: h))

func drawPolys(_ key: String, fill: (CGFloat, CGFloat, CGFloat, CGFloat), stroke: (CGFloat, CGFloat, CGFloat, CGFloat), lw: CGFloat) {
    guard let polys = spec[key] as? [[[Double]]] else { return }
    ctx.setFillColor(red: fill.0, green: fill.1, blue: fill.2, alpha: fill.3)
    ctx.setStrokeColor(red: stroke.0, green: stroke.1, blue: stroke.2, alpha: stroke.3)
    ctx.setLineWidth(lw)
    for poly in polys {
        guard poly.count >= 3 else { continue }
        ctx.beginPath()
        ctx.move(to: toPx(poly[0][0], poly[0][1]))
        for pt in poly.dropFirst() { ctx.addLine(to: toPx(pt[0], pt[1])) }
        ctx.closePath()
        ctx.drawPath(using: .fillStroke)
    }
}

drawPolys("parcel", fill: (0.0, 0.85, 1.0, 0.03), stroke: (0.0, 0.82, 1.0, 0.95), lw: 3.0)
drawPolys("pergolas", fill: (0.45, 0.65, 0.15, 0.16), stroke: (0.35, 0.55, 0.10, 0.90), lw: 2.2)
drawPolys("outdoor", fill: (0.10, 0.72, 0.35, 0.32), stroke: (0.04, 0.48, 0.20, 0.95), lw: 2.0)
drawPolys("voids", fill: (0.95, 0.0, 0.75, 0.14), stroke: (0.85, 0.0, 0.70, 0.95), lw: 3.0)
drawPolys("stairs", fill: (1.0, 0.85, 0.0, 0.42), stroke: (0.85, 0.55, 0.0, 0.95), lw: 1.5)
drawPolys("parapets", fill: (0.75, 0.45, 0.10, 0.38), stroke: (0.60, 0.30, 0.0, 0.95), lw: 1.8)
drawPolys("sloped_parapets", fill: (1.0, 0.45, 0.0, 0.58), stroke: (0.90, 0.30, 0.0, 0.98), lw: 2.5)
drawPolys("railings", fill: (0.0, 0.75, 0.65, 0.48), stroke: (0.0, 0.50, 0.45, 0.95), lw: 2.2)
drawPolys("furniture", fill: (0.65, 0.15, 0.85, 0.32), stroke: (0.45, 0.0, 0.65, 0.90), lw: 1.8)
drawPolys("openings", fill: (0.0, 0.90, 1.0, 0.55), stroke: (0.0, 0.50, 0.75, 0.95), lw: 1.8)
drawPolys("walls", fill: (1.0, 0.08, 0.08, 0.50), stroke: (0.85, 0.0, 0.0, 0.95), lw: 1.6)

if let arrows = spec["arrows"] as? [[[Double]]] {
    ctx.setStrokeColor(red: 0.95, green: 0.05, blue: 0.15, alpha: 0.9)
    ctx.setFillColor(red: 0.95, green: 0.05, blue: 0.15, alpha: 1.0)
    ctx.setLineWidth(2.0)
    for arr in arrows {
        let p0 = toPx(arr[0][0], arr[0][1])
        let p1 = toPx(arr[1][0], arr[1][1])
        ctx.beginPath(); ctx.move(to: p0); ctx.addLine(to: p1); ctx.strokePath()
        ctx.fillEllipse(in: CGRect(x: p1.x - 3.5, y: p1.y - 3.5, width: 7, height: 7))
    }
}

let outImg = ctx.makeImage()!
let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[3]) as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, outImg, nil)
CGImageDestinationFinalize(dest)
print("Saved:", args[3])
'''


def item_poly_and_arrow(it, oval_kinds=("stepping_stone",)):
    if "polygon" in it and len(it["polygon"]) >= 3:
        return it["polygon"], None
    cx, cz = it["center"]
    w, d = it["width"], it["depth"]
    rot = math.radians(it.get("rotationDeg", 0.0))
    c, s = math.cos(rot), math.sin(rot)

    def xf(lx, lz):
        return [cx + lx * c - lz * s, cz + lx * s + lz * c]

    if it.get("shape") == "oval" or it.get("kind") in oval_kinds:
        poly = [xf(w * 0.5 * math.cos(a), d * 0.5 * math.sin(a)) for a in [2 * math.pi * k / 20 for k in range(20)]]
    else:
        poly = [xf(-w * 0.5, -d * 0.5), xf(w * 0.5, -d * 0.5), xf(w * 0.5, d * 0.5), xf(-w * 0.5, d * 0.5)]
    arr = None if it.get("kind") in oval_kinds else [[cx, cz], xf(0.0, min(0.32, d * 0.40))]
    return poly, arr


def build_floor_spec(plan, floor_num):
    wb = plan["meta"]["planImage"]["worldBounds"]
    walls_p, openings_p, railings_p, parapets_p, sloped_p = [], [], [], [], []
    for w in plan["walls"]:
        if w.get("floor", 1) != floor_num:
            continue
        target = walls_p
        if w["type"] == "railing":
            target = railings_p
        elif w["type"] == "parapet":
            target = parapets_p
        elif w["type"] == "sloped_parapet":
            target = sloped_p

        if "polygon" in w:
            target.append(w["polygon"])
            continue
        x1, z1 = w["start"]
        x2, z2 = w["end"]
        t = w["thickness"]
        dx, dz = x2 - x1, z2 - z1
        L = math.hypot(dx, dz)
        ux, uz = dx / L, dz / L
        nx, nz = -uz * t * 0.5, ux * t * 0.5

        def seg_poly(s, e):
            ax, az = x1 + ux * s, z1 + uz * s
            bx, bz = x1 + ux * e, z1 + uz * e
            return [[ax - nx, az - nz], [bx - nx, bz - nz], [bx + nx, bz + nz], [ax + nx, az + nz]]

        ops = sorted(w.get("openings", []), key=lambda o: o["offsetAlongWall"])
        cur = 0.0
        for op in ops:
            s = max(cur, op["offsetAlongWall"])
            e = min(L, s + op["width"])
            if s - cur > 0.003:
                target.append(seg_poly(cur, s))
            if e - s > 0.003:
                openings_p.append(seg_poly(s, e))
            cur = e
        if L - cur > 0.003:
            target.append(seg_poly(cur, L))

    stairs_p = []
    for st in plan.get("stairs", []):
        for step in st.get("steps", []):
            if floor_num == 1 or step.get("aboveCutPlane"):
                stairs_p.append(step["polygon"])

    furn_p, arrows = [], []
    for f in plan.get("furniture", []):
        if f.get("floor", 1) != floor_num:
            continue
        p, a = item_poly_and_arrow(f)
        furn_p.append(p)
        if a:
            arrows.append(a)

    outdoor_p = []
    for f in plan.get("outdoorFeatures", []):
        if f.get("floor", 1) != floor_num:
            continue
        p, a = item_poly_and_arrow(f)
        outdoor_p.append(p)
        if a:
            arrows.append(a)

    voids_p = []
    if floor_num == 2:
        for us in plan.get("floorSlab", {}).get("upperSlabs", []):
            for h in us.get("holes", []):
                voids_p.append(h)

    perg_p = [pg["polygon"] for pg in plan.get("pergolas", [])] if floor_num == 2 else []
    parcel_p = [plan["meta"]["site"]["cadParcelPolygon"]]

    return {
        "minX": wb["minX"], "maxX": wb["maxX"], "minZ": wb["minZ"], "maxZ": wb["maxZ"],
        "walls": walls_p, "openings": openings_p, "railings": railings_p,
        "parapets": parapets_p, "sloped_parapets": sloped_p,
        "stairs": stairs_p, "furniture": furn_p, "outdoor": outdoor_p,
        "arrows": arrows, "voids": voids_p, "pergolas": perg_p, "parcel": parcel_p,
    }


def main():
    plan = json.load(open(PLAN_JSON, encoding="utf-8"))
    with tempfile.TemporaryDirectory() as tmp:
        sw = os.path.join(tmp, "draw.swift")
        open(sw, "w").write(SWIFT_SRC)
        for fl, base_png, out_png in [(1, F1_PNG, OUT_F1), (2, F2_PNG, OUT_F2)]:
            sp = os.path.join(tmp, f"spec_f{fl}.json")
            json.dump(build_floor_spec(plan, fl), open(sp, "w"))
            subprocess.run(["swift", sw, base_png, sp, out_png], check=True)


if __name__ == "__main__":
    main()
