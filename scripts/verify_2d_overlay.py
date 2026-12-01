#!/usr/bin/env python3
"""
Diagnostic 2D Overlay Verifier for Livne House 3D.
Renders house-plan.json (walls in translucent red, openings in cyan, stairs in yellow,
slab outline in green) directly on top of plan-cad.png (and plan-colored.png) using
macOS CoreGraphics via Swift, with zero external Python packages required.
"""

import argparse
import json
import math
import os
import subprocess
import tempfile

PROJECT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d"
DEFAULT_SNAPSHOT = "v1-base-floor1"
OUT_CAD_OVERLAY = os.path.join(PROJECT_DIR, "scripts/verify_overlay_cad.png")
OUT_COLORED_OVERLAY = os.path.join(PROJECT_DIR, "scripts/verify_overlay_colored.png")

SWIFT_SRC = r'''
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
if args.count < 4 {
    fputs("Usage: swift draw.swift <base.png> <shapes.json> <out.png>\n", stderr)
    exit(1)
}

func loadPNG(_ path: String) -> CGImage {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        fatalError("Failed to load PNG: \(path)")
    }
    return img
}

let baseImg = loadPNG(args[1])
let w = baseImg.width
let h = baseImg.height

let data = try Data(contentsOf: URL(fileURLWithPath: args[2]))
let spec = try JSONSerialization.jsonObject(with: data) as! [String: Any]
let minX = spec["minX"] as! Double
let maxX = spec["maxX"] as! Double
let minZ = spec["minZ"] as! Double
let maxZ = spec["maxZ"] as! Double

func toPx(_ x: Double, _ z: Double) -> CGPoint {
    // CGContext has origin at bottom-left, Y upward; world Z goes south (downward in image)
    let px = (x - minX) / (maxX - minX) * Double(w)
    let py = (maxZ - z) / (maxZ - minZ) * Double(h)
    return CGPoint(x: px, y: py)
}

let cs = CGColorSpaceCreateDeviceRGB()
let ctx = CGContext(
    data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
    space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
)!
ctx.draw(baseImg, in: CGRect(x: 0, y: 0, width: w, height: h))

func drawPolys(_ key: String, fill: (CGFloat, CGFloat, CGFloat, CGFloat), stroke: (CGFloat, CGFloat, CGFloat, CGFloat), lineWidth: CGFloat) {
    guard let polys = spec[key] as? [[[Double]]] else { return }
    ctx.setFillColor(red: fill.0, green: fill.1, blue: fill.2, alpha: fill.3)
    ctx.setStrokeColor(red: stroke.0, green: stroke.1, blue: stroke.2, alpha: stroke.3)
    ctx.setLineWidth(lineWidth)
    for poly in polys {
        guard poly.count >= 3 else { continue }
        ctx.beginPath()
        let p0 = toPx(poly[0][0], poly[0][1])
        ctx.move(to: p0)
        for pt in poly.dropFirst() {
            ctx.addLine(to: toPx(pt[0], pt[1]))
        }
        ctx.closePath()
        ctx.drawPath(using: .fillStroke)
    }
}

// 1m faint world grid
ctx.setStrokeColor(red: 0.2, green: 0.4, blue: 0.9, alpha: 0.16)
ctx.setLineWidth(1.0)
var gx = ceil(minX)
while gx <= floor(maxX) {
    ctx.beginPath()
    ctx.move(to: toPx(gx, minZ))
    ctx.addLine(to: toPx(gx, maxZ))
    ctx.strokePath()
    gx += 1.0
}
var gz = ceil(minZ)
while gz <= floor(maxZ) {
    ctx.beginPath()
    ctx.move(to: toPx(minX, gz))
    ctx.addLine(to: toPx(maxX, gz))
    ctx.strokePath()
    gz += 1.0
}

// CAD Road polygon (orange)
drawPolys("road", fill: (1.0, 0.5, 0.0, 0.08), stroke: (0.95, 0.45, 0.0, 0.9), lineWidth: 2.5)
// CAD Parcel 297 polygon (bright cyan — 25.00m x 20.00m)
drawPolys("parcel", fill: (0.0, 0.85, 1.0, 0.04), stroke: (0.0, 0.85, 1.0, 0.98), lineWidth: 3.5)
// Indoor slab outline (green)
drawPolys("indoorSlabs", fill: (0.0, 0.8, 0.2, 0.05), stroke: (0.0, 0.65, 0.15, 0.8), lineWidth: 2.0)
// Stairs (yellow)
drawPolys("stairs", fill: (1.0, 0.85, 0.0, 0.45), stroke: (0.85, 0.55, 0.0, 0.95), lineWidth: 1.5)
// Openings (cyan)
drawPolys("openings", fill: (0.0, 0.9, 1.0, 0.55), stroke: (0.0, 0.5, 0.75, 0.95), lineWidth: 1.8)
// Wall piers (translucent red)
drawPolys("walls", fill: (1.0, 0.08, 0.08, 0.48), stroke: (0.85, 0.0, 0.0, 0.95), lineWidth: 1.5)

let outImg = ctx.makeImage()!
let outUrl = URL(fileURLWithPath: args[3])
let dest = CGImageDestinationCreateWithURL(outUrl as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, outImg, nil)
CGImageDestinationFinalize(dest)
print("Saved overlay:", args[3])
'''


def rect_to_poly(x0, z0, x1, z1):
    return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]


def extract_shapes(plan):
    wb = plan["meta"]["planImage"]["worldBounds"]
    wall_polys = []
    opening_polys = []
    stair_polys = []

    for w in plan["walls"]:
        if "polygon" in w:
            wall_polys.append(w["polygon"])
            continue
        x1, z1 = w["start"]
        x2, z2 = w["end"]
        t = w["thickness"]
        dx, dz = x2 - x1, z2 - z1
        L = math.hypot(dx, dz)
        ux, uz = dx / L, dz / L
        nx, nz = -uz * (t * 0.5), ux * (t * 0.5)

        def seg_poly(s, e):
            ax, az = x1 + ux * s, z1 + uz * s
            bx, bz = x1 + ux * e, z1 + uz * e
            return [
                [ax - nx, az - nz],
                [bx - nx, bz - nz],
                [bx + nx, bz + nz],
                [ax + nx, az + nz],
            ]

        ops = sorted(w.get("openings", []), key=lambda o: o["offsetAlongWall"])
        cur = 0.0
        for op in ops:
            s = max(cur, op["offsetAlongWall"])
            e = min(L, s + op["width"])
            if s - cur > 0.003:
                wall_polys.append(seg_poly(cur, s))
            if e - s > 0.003:
                opening_polys.append(seg_poly(s, e))
            cur = e
        if L - cur > 0.003:
            wall_polys.append(seg_poly(cur, L))

    for st in plan.get("stairs", []):
        for step in st.get("steps", []):
            stair_polys.append(step["polygon"])

    site = plan.get("meta", {}).get("site", {})
    parcel_polys = [site["cadParcelPolygon"]] if site.get("cadParcelPolygon") else []
    road_polys = [site["cadRoadPolygon"]] if site.get("cadRoadPolygon") else []

    return {
        "minX": wb["minX"],
        "maxX": wb["maxX"],
        "minZ": wb["minZ"],
        "maxZ": wb["maxZ"],
        "walls": wall_polys,
        "openings": opening_polys,
        "stairs": stair_polys,
        "indoorSlabs": plan.get("floorSlab", {}).get("indoorPolygons", []),
        "parcel": parcel_polys,
        "road": road_polys,
    }


def main():
    parser = argparse.ArgumentParser(description="Verify 2D CAD overlay for a plan snapshot.")
    parser.add_argument("--snapshot", default=DEFAULT_SNAPSHOT, help="Snapshot folder under public/plans/")
    args = parser.parse_args()

    snap_dir = os.path.join(PROJECT_DIR, "public/plans", args.snapshot)
    plan_json = os.path.join(snap_dir, "house-plan.json")
    cad_png = os.path.join(snap_dir, "plan-cad.png")
    colored_png = os.path.join(snap_dir, "plan-colored.png")

    with open(plan_json, "r", encoding="utf-8") as f:
        plan = json.load(f)
    shapes = extract_shapes(plan)
    print(
        f"[{args.snapshot}] Overlay shapes: {len(shapes['walls'])} wall piers, "
        f"{len(shapes['openings'])} openings, {len(shapes['stairs'])} stair steps"
    )

    with tempfile.TemporaryDirectory() as tmp:
        swift_path = os.path.join(tmp, "draw.swift")
        shapes_path = os.path.join(tmp, "shapes.json")
        with open(swift_path, "w") as f:
            f.write(SWIFT_SRC)
        with open(shapes_path, "w") as f:
            json.dump(shapes, f)

        full_parcel_out = os.path.join(PROJECT_DIR, "scripts/verify_full_parcel_overlay.png")
        subprocess.run(["swift", swift_path, cad_png, shapes_path, OUT_CAD_OVERLAY], check=True)
        subprocess.run(["swift", swift_path, cad_png, shapes_path, full_parcel_out], check=True)
        subprocess.run(["swift", swift_path, colored_png, shapes_path, OUT_COLORED_OVERLAY], check=True)


if __name__ == "__main__":
    main()
