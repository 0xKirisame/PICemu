#!/usr/bin/env swift
// Draws the PIC24 Lab app icon (1024x1024 PNG): graphite instrument tile with a matte 28-pin DIP,
// steel leads, amber status markers and a waveform trace.
import Foundation
import AppKit

let outPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "build/icon_1024.png"
let size: CGFloat = 1024
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
let ctx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = ctx
let cg = ctx.cgContext

func color(_ hex: UInt32, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: a)
}
func rounded(_ r: CGRect, _ radius: CGFloat) -> NSBezierPath { NSBezierPath(roundedRect: r, xRadius: radius, yRadius: radius) }
func grad(_ colors: [UInt32], _ locs: [CGFloat]? = nil, angle: CGFloat) -> NSGradient {
    NSGradient(colors: colors.map { color($0) }, atLocations: locs, colorSpace: .sRGB)!
}

// background tile
let tile = CGRect(x: 64, y: 64, width: 896, height: 896)
let tilePath = rounded(tile, 196)
cg.saveGState()
tilePath.addClip()
grad([0x262e34, 0x171c20, 0x0f1215], [0, 0.55, 1], angle: -60).draw(in: tile, angle: -60)
// fine engineering grid
color(0xffffff, 0.028).setStroke()
let grid = NSBezierPath()
for x in stride(from: 128.0, through: 896.0, by: 64.0) { grid.move(to: CGPoint(x: x, y: 64)); grid.line(to: CGPoint(x: x, y: 960)) }
for y in stride(from: 128.0, through: 896.0, by: 64.0) { grid.move(to: CGPoint(x: 64, y: y)); grid.line(to: CGPoint(x: 960, y: y)) }
grid.lineWidth = 2
grid.stroke()
cg.restoreGState()
color(0x4a5a65, 0.9).setStroke()
tilePath.lineWidth = 4
tilePath.stroke()

// pins: six per side, steel with amber / grey markers
let pinY: [CGFloat] = [760, 652, 544, 436, 328, 220]
for (i, y) in pinY.enumerated() {
    let marker = i % 3 == 1 ? color(0xd6a13f) : color(0x63b580)
    for side in 0..<2 {
        let x: CGFloat = side == 0 ? 200 : 706
        let pin = rounded(CGRect(x: x, y: y - 19, width: 118, height: 38), 5)
        grad([0xb9c2c8, 0x8c969e, 0x6d777f], nil, angle: -90).draw(in: pin, angle: -90)
        color(0x1a2024, 0.7).setStroke(); pin.lineWidth = 2; pin.stroke()
        // square status marker near the outer end
        let mx: CGFloat = side == 0 ? 212 : 782
        marker.setFill()
        rounded(CGRect(x: mx, y: y - 8, width: 16, height: 16), 2).fill()
    }
}

// chip body
let body = CGRect(x: 292, y: 236, width: 440, height: 552)
let bodyPath = rounded(body, 34)
cg.saveGState()
cg.setShadow(offset: CGSize(width: 0, height: -18), blur: 34, color: NSColor.black.withAlphaComponent(0.6).cgColor)
color(0x1b2024).setFill()
bodyPath.fill()
cg.restoreGState()
cg.saveGState()
bodyPath.addClip()
grad([0x2a3137, 0x1c2226, 0x14181b], [0, 0.42, 1], angle: -70).draw(in: body, angle: -70)
cg.restoreGState()
color(0x4d5a63, 0.95).setStroke(); bodyPath.lineWidth = 4; bodyPath.stroke()
color(0x8b969e, 0.16).setStroke()
let innerLine = rounded(CGRect(x: 314, y: 258, width: 396, height: 508), 18)
innerLine.lineWidth = 2; innerLine.stroke()

// notch + pin 1
let notch = NSBezierPath()
notch.move(to: CGPoint(x: 452, y: 788)); notch.curve(to: CGPoint(x: 572, y: 788), controlPoint1: CGPoint(x: 468, y: 730), controlPoint2: CGPoint(x: 556, y: 730)); notch.close()
color(0x111518).setFill(); notch.fill()
color(0x4d5a63, 0.9).setStroke(); notch.lineWidth = 3; notch.stroke()
color(0xd6a13f, 0.95).setFill()
rounded(CGRect(x: 338, y: 716, width: 18, height: 18), 3).fill()

// laser markings
func drawText(_ s: String, in rect: CGRect, font: NSFont, color: NSColor, tracking: CGFloat = 0) {
    let style = NSMutableParagraphStyle(); style.alignment = .center
    (s as NSString).draw(in: rect, withAttributes: [.font: font, .foregroundColor: color, .kern: tracking, .paragraphStyle: style])
}
drawText("MICROCHIP", in: CGRect(x: 312, y: 676, width: 400, height: 36), font: .systemFont(ofSize: 22, weight: .semibold), color: color(0x8d99a2), tracking: 5)
color(0x9aa6ae, 0.28).setFill()
rounded(CGRect(x: 380, y: 664, width: 264, height: 2), 1).fill()

let titleFont = NSFont.systemFont(ofSize: 138, weight: .bold)
drawText("PIC24", in: CGRect(x: 312, y: 492, width: 400, height: 164), font: titleFont, color: color(0xe7ebee), tracking: 1)
drawText("LAB", in: CGRect(x: 312, y: 420, width: 400, height: 54), font: .monospacedSystemFont(ofSize: 31, weight: .semibold), color: color(0xd6a13f), tracking: 15)

// signal trace across the chip
let trace = NSBezierPath()
let pts: [CGPoint] = [CGPoint(x: 356, y: 376), CGPoint(x: 398, y: 376), CGPoint(x: 414, y: 400), CGPoint(x: 438, y: 346), CGPoint(x: 462, y: 406), CGPoint(x: 484, y: 376), CGPoint(x: 532, y: 376), CGPoint(x: 548, y: 360), CGPoint(x: 564, y: 376), CGPoint(x: 668, y: 376)]
trace.move(to: pts[0]); for p in pts.dropFirst() { trace.line(to: p) }
trace.lineWidth = 6; trace.lineJoinStyle = .miter; trace.lineCapStyle = .butt
color(0xc9a45a).setStroke(); trace.stroke()

// status markers at the foot of the package
for (i, c) in [0xd6a13f, 0x63b580, 0x6f7c86].enumerated() {
    color(UInt32(c)).setFill()
    rounded(CGRect(x: 402 + CGFloat(i) * 78, y: 300, width: 30, height: 12), 2).fill()
}

NSGraphicsContext.restoreGraphicsState()
let png = rep.representation(using: .png, properties: [:])!
try png.write(to: URL(fileURLWithPath: outPath))
print("Wrote \(outPath)")
