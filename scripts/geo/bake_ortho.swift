#!/usr/bin/env swift
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

// Exact GovMap-aligned anchor for Gush 19959, Helka 297, Migrash 4
let ORIGIN_LAT = 32.96720389
let ORIGIN_LON = 35.09612136
let ALPHA_DEG = 16.1749 // True bearing of plan-Up (-Z) CW from True North
let ALPHA_RAD = ALPHA_DEG * Double.pi / 180.0
let COS_A = cos(ALPHA_RAD)
let SIN_A = sin(ALPHA_RAD)

// Exact WGS84 radii of curvature at ORIGIN_LAT
let WGS_A = 6378137.0
let WGS_F = 1.0 / 298.257223563
let WGS_E2 = 2.0 * WGS_F - WGS_F * WGS_F
let PHI = ORIGIN_LAT * Double.pi / 180.0
let SIN_P = sin(PHI)
let COS_P = cos(PHI)
let RN = WGS_A / sqrt(1.0 - WGS_E2 * SIN_P * SIN_P)
let RM = WGS_A * (1.0 - WGS_E2) / pow(1.0 - WGS_E2 * SIN_P * SIN_P, 1.5)
let M_PER_DEG_LAT = RM * Double.pi / 180.0
let M_PER_DEG_LON = RN * COS_P * Double.pi / 180.0

let CACHE_DIR = "/tmp/livne_geo_cache"
let ORTHO_DIR = "\(CACHE_DIR)/ortho_z18"
let OUT_DIR = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d/public/plans/v1-base-floor1/world"
let OUT_JPG = "\(OUT_DIR)/satellite-ortho.jpg"
let VERIFY_PNG = "\(CACHE_DIR)/verify_ortho_alignment.png"

let HALF_SPAN_M = 650.0 // [-650m .. +650m] in house local X & Z
let OUT_SIZE = 2048

struct TileMeta: Decodable {
    let z: Int
    let minX: Int
    let maxX: Int
    let minY: Int
    let maxY: Int
}

func loadImage(_ path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

func saveImage(_ img: CGImage, to path: String, isJpeg: Bool, quality: CGFloat = 0.86) {
    let url = URL(fileURLWithPath: path)
    let uti = isJpeg ? UTType.jpeg.identifier : UTType.png.identifier
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, uti as CFString, 1, nil) else {
        fatalError("Cannot create image destination at \(path)")
    }
    var opts: [CFString: Any] = [:]
    if isJpeg {
        opts[kCGImageDestinationLossyCompressionQuality] = quality
    }
    CGImageDestinationAddImage(dest, img, opts as CFDictionary)
    if !CGImageDestinationFinalize(dest) {
        fatalError("Failed to finalize image \(path)")
    }
}

// 1. Load tile metadata
let metaData = try Data(contentsOf: URL(fileURLWithPath: "\(ORTHO_DIR)/tiles.json"))
let meta = try JSONDecoder().decode(TileMeta.self, from: metaData)
let cols = meta.maxX - meta.minX + 1
let rows = meta.maxY - meta.minY + 1
let mosaicW = cols * 256
let mosaicH = rows * 256
print("Stitching \(cols)x\(rows) z=\(meta.z) tiles into \(mosaicW)x\(mosaicH) mosaic...")

// 2. Stitch raw Web Mercator mosaic (top-down row 0 = north)
let cs = CGColorSpaceCreateDeviceRGB()
var mosaicBuf = [UInt8](repeating: 0, count: mosaicW * mosaicH * 4)
mosaicBuf.withUnsafeMutableBytes { rawPtr in
    guard let ctx = CGContext(
        data: rawPtr.baseAddress,
        width: mosaicW,
        height: mosaicH,
        bitsPerComponent: 8,
        bytesPerRow: mosaicW * 4,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        fatalError("Failed to create mosaic CGContext")
    }
    for ty in meta.minY...meta.maxY {
        for tx in meta.minX...meta.maxX {
            let path = "\(ORTHO_DIR)/\(tx)_\(ty).jpg"
            guard let tileImg = loadImage(path) else {
                print("Warning: missing tile \(tx)_\(ty)")
                continue
            }
            let ix = (tx - meta.minX) * 256
            // CoreGraphics origin is bottom-left, so flip Y when drawing into top-down memory buffer
            let iyFromTop = (ty - meta.minY) * 256
            let cgY = mosaicH - iyFromTop - 256
            ctx.draw(tileImg, in: CGRect(x: ix, y: cgY, width: 256, height: 256))
        }
    }
}
print("Mosaic stitched. Resampling rotated house-local orthophoto (\(OUT_SIZE)x\(OUT_SIZE))...")

let nTiles = pow(2.0, Double(meta.z))

@inline(__always)
func localXZToMosaicPx(_ x: Double, _ z: Double) -> (Double, Double) {
    let e = x * COS_A - z * SIN_A
    let n = -x * SIN_A - z * COS_A
    let lat = ORIGIN_LAT + n / M_PER_DEG_LAT
    let lon = ORIGIN_LON + e / M_PER_DEG_LON
    let latRad = lat * Double.pi / 180.0
    let fx = ((lon + 180.0) / 360.0) * nTiles
    let fy = (1.0 - asinh(tan(latRad)) / Double.pi) * 0.5 * nTiles
    let px = (fx - Double(meta.minX)) * 256.0
    let py = (fy - Double(meta.minY)) * 256.0
    return (px, py)
}

@inline(__always)
func sampleBilinear(_ buf: [UInt8], _ w: Int, _ h: Int, _ px: Double, _ py: Double) -> (UInt8, UInt8, UInt8) {
    let cx = min(max(px, 0.0), Double(w - 1) - 1e-4)
    let cy = min(max(py, 0.0), Double(h - 1) - 1e-4)
    let x0 = Int(cx)
    let y0 = Int(cy)
    let x1 = min(x0 + 1, w - 1)
    let y1 = min(y0 + 1, h - 1)
    let fx = cx - Double(x0)
    let fy = cy - Double(y0)
    let w00 = (1.0 - fx) * (1.0 - fy)
    let w10 = fx * (1.0 - fy)
    let w01 = (1.0 - fx) * fy
    let w11 = fx * fy

    // Note: CGContext memory row 0 is TOP of image (y=0 in top-down coords!)
    let i00 = (y0 * w + x0) * 4
    let i10 = (y0 * w + x1) * 4
    let i01 = (y1 * w + x0) * 4
    let i11 = (y1 * w + x1) * 4

    let r = Double(buf[i00]) * w00 + Double(buf[i10]) * w10 + Double(buf[i01]) * w01 + Double(buf[i11]) * w11
    let g = Double(buf[i00 + 1]) * w00 + Double(buf[i10 + 1]) * w10 + Double(buf[i01 + 1]) * w01 + Double(buf[i11 + 1]) * w11
    let b = Double(buf[i00 + 2]) * w00 + Double(buf[i10 + 2]) * w10 + Double(buf[i01 + 2]) * w01 + Double(buf[i11 + 2]) * w11
    return (UInt8(min(255.0, max(0.0, r + 0.5))),
            UInt8(min(255.0, max(0.0, g + 0.5))),
            UInt8(min(255.0, max(0.0, b + 0.5))))
}

func renderOrtho(outSize: Int, halfSpanM: Double) -> [UInt8] {
    var out = [UInt8](repeating: 255, count: outSize * outSize * 4)
    let span = halfSpanM * 2.0
    for row in 0..<outSize {
        // row 0 = top = minZ (-halfSpanM), row outSize-1 = bottom = maxZ (+halfSpanM)
        let z = -halfSpanM + (Double(row) + 0.5) / Double(outSize) * span
        let rowOff = row * outSize * 4
        for col in 0..<outSize {
            let x = -halfSpanM + (Double(col) + 0.5) / Double(outSize) * span
            let (mx, my) = localXZToMosaicPx(x, z)
            let (r, g, b) = sampleBilinear(mosaicBuf, mosaicW, mosaicH, mx, my)
            let idx = rowOff + col * 4
            out[idx] = r
            out[idx + 1] = g
            out[idx + 2] = b
            out[idx + 3] = 255
        }
    }
    return out
}

try FileManager.default.createDirectory(atPath: OUT_DIR, withIntermediateDirectories: true)

var mainBuf = renderOrtho(outSize: OUT_SIZE, halfSpanM: HALF_SPAN_M)
mainBuf.withUnsafeMutableBytes { ptr in
    let ctx = CGContext(
        data: ptr.baseAddress,
        width: OUT_SIZE,
        height: OUT_SIZE,
        bitsPerComponent: 8,
        bytesPerRow: OUT_SIZE * 4,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    let img = ctx.makeImage()!
    saveImage(img, to: OUT_JPG, isJpeg: true, quality: 0.78)
}
print("Saved \(OUT_JPG)")

// 3. Render zoomed [-65m .. +65m] visual alignment verification image with CAD parcel, house footprint & east road!
let VER_SIZE = 1024
let VER_HALF = 65.0
var verBuf = renderOrtho(outSize: VER_SIZE, halfSpanM: VER_HALF)
verBuf.withUnsafeMutableBytes { ptr in
    let ctx = CGContext(
        data: ptr.baseAddress,
        width: VER_SIZE,
        height: VER_SIZE,
        bitsPerComponent: 8,
        bytesPerRow: VER_SIZE * 4,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    // Convert world (x, z) to CGContext coordinates (origin bottom-left: y = VER_SIZE - row)
    func toCG(_ x: Double, _ z: Double) -> CGPoint {
        let px = (x + VER_HALF) / (2.0 * VER_HALF) * Double(VER_SIZE)
        let row = (z + VER_HALF) / (2.0 * VER_HALF) * Double(VER_SIZE)
        return CGPoint(x: px, y: Double(VER_SIZE) - row)
    }

    // CAD Parcel 297 (cyan)
    let parcel: [(Double, Double)] = [
        (-12.0633, -9.7818), (12.9473, -9.7818),
        (13.0573, 10.2164), (-11.9363, 10.2164)
    ]
    ctx.setStrokeColor(CGColor(red: 0.0, green: 0.95, blue: 1.0, alpha: 1.0))
    ctx.setLineWidth(3.5)
    ctx.move(to: toCG(parcel[0].0, parcel[0].1))
    for i in 1..<parcel.count { ctx.addLine(to: toCG(parcel[i].0, parcel[i].1)) }
    ctx.closePath()
    ctx.strokePath()

    // House walls outer box approx [-8.9..+8.9, -7.0..+7.0] (bright yellow)
    let house: [(Double, Double)] = [(-8.9, -6.9), (8.9, -6.9), (8.9, 6.9), (-8.9, 6.9)]
    ctx.setStrokeColor(CGColor(red: 1.0, green: 0.9, blue: 0.1, alpha: 0.95))
    ctx.setLineWidth(2.5)
    ctx.move(to: toCG(house[0].0, house[0].1))
    for i in 1..<house.count { ctx.addLine(to: toCG(house[i].0, house[i].1)) }
    ctx.closePath()
    ctx.strokePath()

    // East Asphalt Road curbs (magenta)
    ctx.setStrokeColor(CGColor(red: 1.0, green: 0.2, blue: 0.85, alpha: 1.0))
    ctx.setLineWidth(3.0)
    ctx.move(to: toCG(15.2079, -13.5918))
    ctx.addLine(to: toCG(15.2841, -1.2474))
    ctx.addLine(to: toCG(15.3687, 13.1967))
    ctx.strokePath()
    ctx.move(to: toCG(20.9906, -13.5918))
    ctx.addLine(to: toCG(21.0668, -1.2813))
    ctx.addLine(to: toCG(21.1430, 13.1967))
    ctx.strokePath()

    let img = ctx.makeImage()!
    saveImage(img, to: VERIFY_PNG, isJpeg: false)
}
print("Saved visual verification image: \(VERIFY_PNG)")
