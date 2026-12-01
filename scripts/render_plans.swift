import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import PDFKit

// Exact 1:100 architectural scale: 1 PDF pt = 2.54 / 72 meters
let mPerPt: Double = 2.54 / 72.0
let ptPerM: Double = 72.0 / 2.54

// Fixed house origin (0, 0) in PDF landscape coordinates (X right, Y_down)
let originXPt: Double = 460.0
let originYDownPt: Double = 398.0

// Full-parcel + East Asphalt Road + margins world bounds (meters, 3:2 exact aspect)
// Covers:
//   - Entire 25.00m x 20.00m blue parcel 297 (X=[-12.06..+13.06], Z=[-9.78..+10.22])
//   - 2501 north dim line (Z=-10.3m), north sewer manhole (Z=-13.0m)
//   - West trees/yard (X=-15.5..-12.06), South north-arrow + parking box (Z=+10.2..+12.2m)
//   - East asphalt road + TL=18.74 elevation label (X=+15.2..+23.5m)
//   - Cleanly stops above bottom title block (Z=+13.37m)
let minXM: Double = -15.5
let maxXM: Double = 23.5
let minZM: Double = -13.0
let maxZM: Double = 13.0

let widthMeters: Double = maxXM - minXM   // 39.0 m
let heightMeters: Double = maxZM - minZM  // 26.0 m
let pxPerMeter: Double = 80.0             // identical X & Z scale (zero skew!)

let pixelWidth = Int(round(widthMeters * pxPerMeter))   // 3120
let pixelHeight = Int(round(heightMeters * pxPerMeter)) // 2080

let minXPt = originXPt + minXM * ptPerM
let maxXPt = originXPt + maxXM * ptPerM
let minYDownPt = originYDownPt + minZM * ptPerM
let maxYDownPt = originYDownPt + maxZM * ptPerM

let args = CommandLine.arguments
if args.count < 5 {
    fputs("Usage: swift render_plans.swift <cad.pdf> <colored.pdf> <out_cad.png> <out_colored.png> [out_blend.png]\n", stderr)
    exit(1)
}

func renderPDF(pdfPath: String, outPath: String) -> CGImage {
    let url = URL(fileURLWithPath: pdfPath)
    guard let doc = PDFDocument(url: url), let page = doc.page(at: 0) else {
        fatalError("Failed to load PDF: \(pdfPath)")
    }
    let pageRef = page.pageRef!
    let mediaBox = pageRef.getBoxRect(.mediaBox)
    let rotation = pageRef.rotationAngle
    print("Rendering \(pdfPath): mediaBox=\(mediaBox), rotation=\(rotation)")

    let pageW: Double = (rotation == 90 || rotation == 270) ? Double(mediaBox.height) : Double(mediaBox.width)
    let pageH: Double = (rotation == 90 || rotation == 270) ? Double(mediaBox.width) : Double(mediaBox.height)

    let cropX = minXPt
    let cropY = pageH - maxYDownPt
    let cropW = maxXPt - minXPt
    let cropH = maxYDownPt - minYDownPt

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue
    guard let ctx = CGContext(
        data: nil,
        width: pixelWidth,
        height: pixelHeight,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: bitmapInfo
    ) else {
        fatalError("Failed to create CGContext")
    }

    ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight))

    ctx.interpolationQuality = .high
    ctx.setShouldAntialias(true)
    ctx.setAllowsAntialiasing(true)

    let scaleX = Double(pixelWidth) / cropW
    let scaleY = Double(pixelHeight) / cropH
    ctx.scaleBy(x: scaleX, y: scaleY)
    ctx.translateBy(x: -cropX, y: -cropY)

    let drawTransform = pageRef.getDrawingTransform(
        .mediaBox,
        rect: CGRect(x: 0, y: 0, width: pageW, height: pageH),
        rotate: 0,
        preserveAspectRatio: false
    )
    ctx.concatenate(drawTransform)
    ctx.drawPDFPage(pageRef)

    guard let img = ctx.makeImage() else {
        fatalError("Failed to make CGImage")
    }
    savePNG(image: img, to: outPath)
    print("Saved \(outPath) (\(img.width)x\(img.height)) [world X=\(minXM)..\(maxXM), Z=\(minZM)..\(maxZM), px/m=\(pxPerMeter)]")
    return img
}

func savePNG(image: CGImage, to path: String) {
    let url = URL(fileURLWithPath: path)
    let dir = url.deletingLastPathComponent()
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        fatalError("Failed to create PNG destination: \(path)")
    }
    CGImageDestinationAddImage(dest, image, nil)
    if !CGImageDestinationFinalize(dest) {
        fatalError("Failed to write PNG: \(path)")
    }
}

let cadImg = renderPDF(pdfPath: args[1], outPath: args[3])
let colImg = renderPDF(pdfPath: args[2], outPath: args[4])

if args.count >= 6 {
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let ctx = CGContext(
        data: nil,
        width: pixelWidth,
        height: pixelHeight,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    let rect = CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight)
    ctx.draw(colImg, in: rect)
    ctx.setAlpha(0.5)
    ctx.setBlendMode(.difference)
    ctx.draw(cadImg, in: rect)
    if let diffImg = ctx.makeImage() {
        savePNG(image: diffImg, to: args[5])
        print("Saved registration diff: \(args[5])")
    }
}
