import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import PDFKit

// Exact 1:100 architectural scale matching v4, v5, and GovMap Helka 297:
// 1 PDF pt = 2.54 / 72 meters
let mPerPt: Double = 2.54 / 72.0
let ptPerM: Double = 72.0 / 2.54

// Exact same worldBounds & pixel size as v4 and v5 (3120x2080, 80 px/m, zero skew, zero jump v4 <-> v5 <-> v6!)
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
//   v6 F1: NW=(74.2800, 12.9600), NE=(783.1200, 12.9600) -> origin=(416.1708, 290.2393)
//   v6 F2: NW=(74.2800, 12.8400), NE=(783.0000, 12.8400) -> origin=(416.1708, 290.1193)
// Note: F1 & F2 shared outer walls (North Z=-6.7296, West X=-3.5056) align to 0.0000 m!
let f1OriginXPt: Double = 416.1708
let f1OriginYDownPt: Double = 290.2393
let f2OriginXPt: Double = 416.1708
let f2OriginYDownPt: Double = 290.1193

let f1Pdf = "/Users/amirlivne/.gemini/antigravity/brain/1fdec7f4-8ece-4b8f-afa1-fcdef26692ec/.user_uploaded/media_1798031306525_760a053c.pdf"
let f2Pdf = "/Users/amirlivne/.gemini/antigravity/brain/1fdec7f4-8ece-4b8f-afa1-fcdef26692ec/.user_uploaded/media_1798031306288_79e4b4dc.pdf"
let outDir = "/Users/amirlivne/.gemini/antigravity/scratch/livne-house-3d/public/plans/v6-option6"
let outF1 = "\(outDir)/plan-cad-f1.png"
let outF2 = "\(outDir)/plan-cad-f2.png"
let outDiff = "/Users/amirlivne/.gemini/antigravity/brain/a2c733e7-01b1-4264-9d90-b29a40a45005/scratch/v6-f1-f2-reg-diff.png"

func renderV6PDF(pdfPath: String, originXPt: Double, originYDownPt: Double, titleBlockYDownPt: Double, outPath: String) -> CGImage {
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

    // Clip out the A4 title block along the bottom (y_down >= titleBlockYDownPt)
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

let img1 = renderV6PDF(pdfPath: f1Pdf, originXPt: f1OriginXPt, originYDownPt: f1OriginYDownPt, titleBlockYDownPt: 546.0, outPath: outF1)
let img2 = renderV6PDF(pdfPath: f2Pdf, originXPt: f2OriginXPt, originYDownPt: f2OriginYDownPt, titleBlockYDownPt: 546.0, outPath: outF2)

// Save F1 vs F2 overlay check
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
