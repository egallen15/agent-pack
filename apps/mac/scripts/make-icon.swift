// Draws the app icon: the builder on its stage, from the same art as everything else.
// Usage: swift make-icon.swift <cast.json> <out.iconset>
import AppKit

struct Cast: Decodable {
    struct Look: Decodable { let head, body, accent, stage: String }
    let colors, inks: [String: String]
    let heads: [String: [String]]
    let core: [String: Look]
}

let cast = try JSONDecoder().decode(Cast.self, from: Data(contentsOf: URL(filePath: CommandLine.arguments[1])))
let out = URL(filePath: CommandLine.arguments[2])
let look = cast.core["builder"]!
let rows = cast.heads[look.head]!.map { $0 + String($0.reversed()) }

func color(_ name: String) -> NSColor {
    let v = Int(cast.colors[name]!.dropFirst(), radix: 16)!
    return NSColor(srgbRed: CGFloat(v >> 16) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
}

func draw(_ pixels: Int) -> Data {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.current = context
    // A 1024 grid with y down. macOS wants the rounded tile and its margin; everything inside is square.
    let transform = NSAffineTransform()
    transform.translateX(by: 0, yBy: CGFloat(pixels))
    transform.scaleX(by: CGFloat(pixels) / 1024, yBy: -CGFloat(pixels) / 1024)
    transform.concat()
    NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 186, yRadius: 186).addClip()
    color(look.stage).setFill()
    NSRect(x: 100, y: 100, width: 824, height: 824).fill()
    context.shouldAntialias = false
    let scale: CGFloat = 40
    for (y, row) in rows.enumerated() {
        for (x, letter) in row.enumerated() where letter != "." {
            color(letter == "a" ? look.body : letter == "b" ? look.accent : cast.inks[String(letter)]!).setFill()
            NSRect(x: 512 + (CGFloat(x) - 8) * scale, y: 924 - 120 - (16 - CGFloat(y)) * scale, width: scale, height: scale).fill()
        }
    }
    // The bar it stands on.
    color("ink").setFill()
    NSRect(x: 100, y: 804, width: 824, height: 24).fill()
    color("paper").setFill()
    NSRect(x: 100, y: 828, width: 824, height: 96).fill()
    return bitmap.representation(using: .png, properties: [:])!
}

try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
for size in [16, 32, 128, 256, 512] {
    try draw(size).write(to: out.appending(path: "icon_\(size)x\(size).png"))
    try draw(size * 2).write(to: out.appending(path: "icon_\(size)x\(size)@2x.png"))
}
