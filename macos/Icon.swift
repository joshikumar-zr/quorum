import AppKit

let output = URL(fileURLWithPath: CommandLine.arguments[1])
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        let graphics = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.current = graphics
        let ctx = graphics.cgContext
        ctx.scaleBy(x: CGFloat(pixels)/1024, y: CGFloat(pixels)/1024)
        let tile = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824),
                                xRadius: 184, yRadius: 184)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -18), blur: 30, color: NSColor.black.withAlphaComponent(0.27).cgColor)
        NSColor.systemBlue.setFill()
        tile.fill()
        ctx.restoreGState()
        NSGradient(colors: [
            NSColor(srgbRed: 0.47, green: 0.79, blue: 1, alpha: 1),
            NSColor(srgbRed: 0.16, green: 0.43, blue: 1, alpha: 1),
            NSColor(srgbRed: 0.08, green: 0.21, blue: 0.78, alpha: 1)
        ])!.draw(in: tile, angle: -62)
        NSColor.white.withAlphaComponent(0.36).setStroke()
        tile.lineWidth = 4
        tile.stroke()
        ctx.translateBy(x: 512, y: 512)
        ctx.scaleBy(x: 18, y: -18)
        NSColor.white.setFill()
        let mark = NSBezierPath()
        mark.move(to: NSPoint(x: -1, y: -17))
        mark.curve(to: NSPoint(x: 2, y: -17), controlPoint1: NSPoint(x: 0, y: -18), controlPoint2: NSPoint(x: 1, y: -17.5))
        mark.line(to: NSPoint(x: 11, y: -12))
        mark.line(to: NSPoint(x: 4, y: -8))
        mark.line(to: NSPoint(x: -6, y: -13))
        mark.close()
        let centre = NSBezierPath()
        for step in 0..<6 {
            mark.fill()
            let angle = CGFloat(step) * .pi/3
            let point = NSPoint(x: 8*sin(angle), y: -8*cos(angle))
            if step == 0 { centre.move(to: point) } else { centre.line(to: point) }
            ctx.rotate(by: .pi/3)
        }
        centre.fill()
        NSGraphicsContext.current = nil
        try bitmap.representation(using: .png, properties: [:])!.write(
            to: output.appendingPathComponent("icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"))
    }
}
