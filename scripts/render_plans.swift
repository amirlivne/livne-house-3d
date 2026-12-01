import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import PDFKit

// Exact 1:100 architectural scale: 1 PDF pt = 2.54 / 72 meters
let mPerPt: Double = 2.54 / 72.0
let ptPerM: Double = 72.0 / 2.54

// Crop box centered on red building envelope (X=[202.8..717.1], Y_down=[205.0..603.6])
let centerXPt: Double = 460.0
let centerYDownPt: Double = 398.0
let widthMeters: Double = 22.0
let heightMeters: Double = 17.5
let pxPerMeter: Double = 120.0

let pixelWidth = Int(round(widthMeters * pxPerMeter))   // 2640
let pixelHeight = Int(round(heightMeters * pxPerMeter)) // 2100

let halfWPt = (widthMeters / 2.0) * ptPerM
let halfHPt = (heightMeters / 2.0) * ptPerM

let minXPt = centerXPt - halfWPt
let maxXPt = centerXPt + halfWPt
let minYDownPt = centerYDownPt - halfHPt
let maxYDownPt = centerYDownPt + halfHPt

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

    // Display landscape size is 1191 x 842 (origin bottom-left in CoreGraphics display space)
    let pageW: Double = (rotation == 90 || rotation == 270) ? Double(mediaBox.height) : Double(mediaBox.width)
    let pageH: Double = (rotation == 90 || rotation == 270) ? Double(mediaBox.width) : Double(mediaBox.height)

    // In CoreGraphics display coordinates (origin bottom-left, Y up):
    // X_disp = X_pt (0..1191)
    // Y_disp = pageH - Y_down_pt (0..842)
    // So our crop rectangle in display coordinates is:
    //   x: [minXPt .. maxXPt]
    //   y: [pageH - maxYDownPt .. pageH - minYDownPt]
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

    // White background
    ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight))

    ctx.interpolationQuality = .high
    ctx.setShouldAntialias(true)
    ctx.setAllowsAntialiasing(true)

    // Map crop rect [cropX..cropX+cropW, cropY..cropY+cropH] -> [0..pixelWidth, 0..pixelHeight]
    let scaleX = Double(pixelWidth) / cropW
    let scaleY = Double(pixelHeight) / cropH
    ctx.scaleBy(x: scaleX, y: scaleY)
    ctx.translateBy(x: -cropX, y: -cropY)

    // Apply page rotation transform so PDF draws into display rect (0, 0, pageW, pageH)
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
    print("Saved \(outPath) (\(img.width)x\(img.height))")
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
    // Save 50/50 registration check blend (colored in normal, cad inverted red tint on top)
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
