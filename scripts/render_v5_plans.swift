import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import PDFKit

// Exact 1:100 architectural scale matching v4 and GovMap Helka 297:
// 1 PDF pt = 2.54 / 72 meters
let mPerPt: Double = 2.54 / 72.0
let ptPerM: Double = 72.0 / 2.54

// Exact same worldBounds & pixel size as v4 (3120x2080, 80 px/m, zero skew, zero jump v4 <-> v5!)
let minXM: Double = -15.5
let maxXM: Double = 23.5
let minZM: Double = -13.0
let maxZM: Double = 13.0

let widthMeters: Double = maxXM - minXM   // 39.0 m
let heightMeters: Double = maxZM - minZM  // 26.0 m
let pxPerMeter: Double = 80.0

let pixelWidth = Int(round(widthMeters * pxPerMeter))   // 3120
let pixelHeight = Int(round(heightMeters * pxPerMeter)) // 2080

// Registered House Origin (0, 0) in each A4 PDF's Y-down pt coordinates
// Computed directly from exact Helka 297 NW & NE survey peg circles:
//   v5 F1: NW=(52.800, 12.480), NE=(761.640, 12.480) -> origin=(394.6908, 289.7593)
//   v5 F2: NW=(74.280, 12.960), NE=(783.120, 12.960) -> origin=(416.1708, 290.1193)
// Note: F2 red envelope is +0.360 pt below F1 red envelope (97.080 vs 96.720), matching walls to 0.00 pt!
let f1OriginXPt: Double = 394.6908
let f1OriginYDownPt: Double = 289.7593
let f2OriginXPt: Double = 416.1708
let f2OriginYDownPt: Double = 290.1193

let f1Pdf = "/Users/amirlivne/.gemini/antigravity/brain/1fdec7f4-8ece-4b8f-afa1-fcdef26692ec/.user_uploaded/media_1797233951233_4523d63a.pdf"
let f2Pdf = "/Users/amirlivne/.gemini/antigravity/brain/1fdec7f4-8ece-4b8f-afa1-fcdef26692ec/.user_uploaded/media_1797233951223_1a446327.pdf"
let outDir = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d/public/plans/v5-option5"
let outF1 = "\(outDir)/plan-cad-f1.png"
let outF2 = "\(outDir)/plan-cad-f2.png"
let outDiff = "/Users/amirlivne/.gemini/antigravity/brain/a2c733e7-01b1-4264-9d90-b29a40a45005/scratch/v5-f1-f2-reg-diff.png"

func renderV5PDF(pdfPath: String, originXPt: Double, originYDownPt: Double, titleBlockYDownPt: Double, outPath: String) -> CGImage {
    let url = URL(fileURLWithPath: pdfPath)
    guard let doc = PDFDocument(url: url), let page = doc.page(at: 0) else {
        fatalError("Failed to load PDF: \(pdfPath)")
    }
    let pageRef = page.pageRef!
    let mediaBox = pageRef.getBoxRect(.mediaBox)
    let pageW = Double(mediaBox.width)
    let pageH = Double(mediaBox.height)

    let minXPt = originXPt + minXM * ptPerM
    let maxXPt = originXPt + maxXM * ptPerM
    let minYDownPt = originYDownPt + minZM * ptPerM
    let maxYDownPt = originYDownPt + maxZM * ptPerM

    let cropX = minXPt
    let cropY = pageH - maxYDownPt
    let cropW = maxXPt - minXPt
    let cropH = maxYDownPt - minYDownPt

    let cs = CGColorSpaceCreateDeviceRGB()
    let ctx = CGContext(
        data: nil, width: pixelWidth, height: pixelHeight, bitsPerComponent: 8, bytesPerRow: 0,
        space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!

    ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight))

    ctx.interpolationQuality = .high
    ctx.setShouldAntialias(true)
    ctx.setAllowsAntialiasing(true)

    let scaleX = Double(pixelWidth) / cropW
    let scaleY = Double(pixelHeight) / cropH
    ctx.saveGState()
    ctx.scaleBy(x: scaleX, y: scaleY)
    ctx.translateBy(x: -cropX, y: -cropY)

    // Clip out the A4 title block along the bottom (y_disp < pageH - titleBlockYDownPt)
    // and cleanly clip to the PDF page rectangle [0..pageW, pageH - titleBlockYDownPt .. pageH]
    let clipBottomYDisp = pageH - titleBlockYDownPt
    ctx.clip(to: CGRect(x: 0, y: clipBottomYDisp, width: pageW, height: pageH - clipBottomYDisp))

    ctx.drawPDFPage(pageRef)
    ctx.restoreGState()

    let img = ctx.makeImage()!
    savePNG(image: img, to: outPath)
    print("Saved \(outPath) (\(img.width)x\(img.height)) [origin=(\(originXPt),\(originYDownPt))]")
    return img
}

func savePNG(image: CGImage, to path: String) {
    let url = URL(fileURLWithPath: path)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, image, nil)
    CGImageDestinationFinalize(dest)
}

// Title block horizontal border is at Y_down ~= 542.5 pt in both A4 PDFs
let img1 = renderV5PDF(pdfPath: f1Pdf, originXPt: f1OriginXPt, originYDownPt: f1OriginYDownPt, titleBlockYDownPt: 542.0, outPath: outF1)
let img2 = renderV5PDF(pdfPath: f2Pdf, originXPt: f2OriginXPt, originYDownPt: f2OriginYDownPt, titleBlockYDownPt: 542.4, outPath: outF2)

// Save F1 vs F2 overlay check (F1 in red-tinted, F2 in blue-tinted, overlap dark)
let cs = CGColorSpaceCreateDeviceRGB()
let ctx = CGContext(data: nil, width: pixelWidth, height: pixelHeight, bitsPerComponent: 8, bytesPerRow: 0,
                    space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
let rect = CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight)
ctx.draw(img1, in: rect)
ctx.setAlpha(0.55)
ctx.setBlendMode(.multiply)
ctx.draw(img2, in: rect)
savePNG(image: ctx.makeImage()!, to: outDiff)
print("Saved F1/F2 registration overlay:", outDiff)
