#!/usr/bin/env python3
"""
Diagnostic Furniture Overlay Verifier for Livne House 3D.
Renders every item in house-plan.json's furniture[] (footprints + front-facing arrows)
directly on top of plan-cad.png (and plan-colored.png) to verify exact size, position,
and rotationDeg alignment.
"""

import argparse
import json
import math
import os
import subprocess
import tempfile

PROJECT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d"
DEFAULT_SNAPSHOT = "v1-base-floor1"
OUT_CAD = os.path.join(PROJECT_DIR, "scripts/verify_furniture_overlay.png")
OUT_COLORED = os.path.join(PROJECT_DIR, "scripts/verify_furniture_overlay_colored.png")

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

let items = spec["items"] as! [[String: Any]]
for it in items {
    let poly = it["polygon"] as! [[Double]]
    let kind = it["kind"] as! String
    let isFixture = ["shower", "vanity", "toilet", "washer_dryer", "sink", "cooktop"].contains(kind)
    let isKitchen = ["kitchen_counter", "kitchen_island", "fridge", "bar_stool"].contains(kind)
    if isFixture {
        ctx.setFillColor(red: 0.0, green: 0.72, blue: 0.95, alpha: 0.42)
        ctx.setStrokeColor(red: 0.0, green: 0.40, blue: 0.75, alpha: 0.95)
    } else if isKitchen {
        ctx.setFillColor(red: 0.95, green: 0.55, blue: 0.05, alpha: 0.42)
        ctx.setStrokeColor(red: 0.75, green: 0.30, blue: 0.0, alpha: 0.95)
    } else {
        ctx.setFillColor(red: 0.65, green: 0.15, blue: 0.85, alpha: 0.38)
        ctx.setStrokeColor(red: 0.45, green: 0.0, blue: 0.65, alpha: 0.95)
    }
    ctx.setLineWidth(2.2)
    ctx.beginPath()
    ctx.move(to: toPx(poly[0][0], poly[0][1]))
    for pt in poly.dropFirst() { ctx.addLine(to: toPx(pt[0], pt[1])) }
    ctx.closePath()
    ctx.drawPath(using: .fillStroke)

    // Draw front-facing arrow from center toward +Z_local
    if let arrow = it["arrow"] as? [[Double]], arrow.count == 2 {
        ctx.setStrokeColor(red: 0.95, green: 0.05, blue: 0.15, alpha: 0.95)
        ctx.setLineWidth(2.4)
        let p0 = toPx(arrow[0][0], arrow[0][1])
        let p1 = toPx(arrow[1][0], arrow[1][1])
        ctx.beginPath()
        ctx.move(to: p0)
        ctx.addLine(to: p1)
        ctx.strokePath()
        ctx.setFillColor(red: 0.95, green: 0.05, blue: 0.15, alpha: 1.0)
        ctx.fillEllipse(in: CGRect(x: p1.x - 4, y: p1.y - 4, width: 8, height: 8))
    }
}

let outImg = ctx.makeImage()!
let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[3]) as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, outImg, nil)
CGImageDestinationFinalize(dest)
print("Saved:", args[3])
'''


def item_footprint(it):
    if "polygon" in it and len(it["polygon"]) >= 3:
        return it["polygon"], None
    cx, cz = it["center"]
    w, d = it["width"], it["depth"]
    rot = math.radians(it.get("rotationDeg", 0.0))
    # Same convention as furnitureBuilder.js: rotRad = -rotationDeg (clockwise in XZ)
    # Local (lx, lz) -> World:
    #   wx = cx + lx * cos(rot) - lz * sin(rot)
    #   wz = cz + lx * sin(rot) + lz * cos(rot)
    c, s = math.cos(rot), math.sin(rot)
    def xform(lx, lz):
        return [cx + lx * c - lz * s, cz + lx * s + lz * c]

    if it.get("shape") == "oval":
        poly = [xform((w * 0.5) * math.cos(a), (d * 0.5) * math.sin(a))
                for a in [2 * math.pi * k / 24 for k in range(24)]]
    else:
        poly = [
            xform(-w * 0.5, -d * 0.5),
            xform( w * 0.5, -d * 0.5),
            xform( w * 0.5,  d * 0.5),
            xform(-w * 0.5,  d * 0.5),
        ]
    # Front-facing arrow: center -> +Z_local * min(0.35, d*0.42)
    arrow_len = min(0.35, d * 0.42)
    arrow = [[cx, cz], xform(0.0, arrow_len)]
    return poly, arrow


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", default=DEFAULT_SNAPSHOT)
    args = parser.parse_args()

    snap_dir = os.path.join(PROJECT_DIR, "public/plans", args.snapshot)
    plan = json.load(open(os.path.join(snap_dir, "house-plan.json"), encoding="utf-8"))
    wb = plan["meta"]["planImage"]["worldBounds"]

    out_items = []
    for it in plan.get("furniture", []):
        poly, arrow = item_footprint(it)
        rec = {"id": it["id"], "kind": it["kind"], "polygon": poly}
        if arrow is not None:
            rec["arrow"] = arrow
        out_items.append(rec)

    spec = {
        "minX": wb["minX"], "maxX": wb["maxX"],
        "minZ": wb["minZ"], "maxZ": wb["maxZ"],
        "items": out_items,
    }
    print(f"Rendering {len(out_items)} furniture items...")

    with tempfile.TemporaryDirectory() as tmp:
        sw = os.path.join(tmp, "draw.swift")
        sp = os.path.join(tmp, "spec.json")
        open(sw, "w").write(SWIFT_SRC)
        json.dump(spec, open(sp, "w"))
        subprocess.run(["swift", sw, os.path.join(snap_dir, "plan-cad.png"), sp, OUT_CAD], check=True)
        subprocess.run(["swift", sw, os.path.join(snap_dir, "plan-colored.png"), sp, OUT_COLORED], check=True)


if __name__ == "__main__":
    main()
