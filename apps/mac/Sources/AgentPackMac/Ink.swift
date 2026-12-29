import AgentPackKit
import AppKit
import CoreText
import SwiftUI

/// The printed page: DESIGN.md at the repo root has the rules and the reasons for them.
enum Ink {
    /// The design pixel. Borders, steps, shadows and sprite scales are all multiples of it.
    static let px: CGFloat = 3

    static let ink = color("ink")
    static let soft = color("ink-soft")
    static let paper = color("paper")
    static let stock = color("stock")
    static let pink = color("pink")
    static let cobalt = color("cobalt")
    static let yellow = color("yellow")
    static let red = color("red")

    static func color(_ name: String) -> Color {
        let value = Int(Cast.shared.colors[name]?.dropFirst() ?? "0", radix: 16) ?? 0
        return Color(.sRGB, red: Double(value >> 16) / 255, green: Double(value >> 8 & 255) / 255, blue: Double(value & 255) / 255)
    }
}

/// Dela Gothic One for titles, Shantell Sans for reading, Departure Mono for names machines use.
extension Font {
    static func title(_ size: CGFloat) -> Font { .custom("DelaGothicOne-Regular", fixedSize: size) }

    static func letter(_ size: CGFloat = 16, _ weight: Int = 500) -> Font {
        let axis = 0x7767_6874 // wght
        let descriptor = CTFontDescriptorCreateWithAttributes([
            kCTFontNameAttribute: "ShantellSans-Light",
            kCTFontVariationAttribute: [axis: weight],
        ] as CFDictionary)
        return Font(CTFontCreateWithFontDescriptor(descriptor, size, nil))
    }

    /// Its pixels only land cleanly at these two sizes.
    static let pixel = Font.custom("DepartureMono-Regular", fixedSize: 16.5)
    /// For text that runs past a few lines.
    static let code = Font.custom("JetBrainsMono-Regular", fixedSize: 14)
    static let pixelBig = Font.custom("DepartureMono-Regular", fixedSize: 33)

    /// The fonts sit in the app bundle; scripts/build-app.sh copies them from the web app's packages.
    static func register() {
        let files = Bundle.main.urls(forResourcesWithExtension: "woff2", subdirectory: "Fonts") ?? []
        for file in files { CTFontManagerRegisterFontsForURL(file as CFURL, .process, nil) }
    }
}

extension View {
    func inked(_ color: Color = Ink.ink) -> some View { overlay(Rectangle().strokeBorder(color, lineWidth: Ink.px).allowsHitTesting(false)) }
    /// A dashed edge marks an empty place.
    func dashed(_ color: Color = Ink.ink) -> some View {
        overlay(Rectangle().strokeBorder(color, style: StrokeStyle(lineWidth: Ink.px, dash: [9, 6])).allowsHitTesting(false))
    }
    func box() -> some View { background(Ink.paper).inked() }
}

struct Rule: View {
    var body: some View { Rectangle().fill(Ink.ink).frame(height: Ink.px) }
}

// MARK: Pixels

/// A text grid, one letter to a square, with its edges on whole points.
struct Pixels: View {
    let rows: [String]
    let scale: CGFloat
    var costume: (body: String, accent: String)?

    var body: some View {
        let width = rows.first?.count ?? 0
        Canvas(rendersAsynchronously: false) { context, _ in
            for (y, row) in rows.enumerated() {
                var x = 0
                let letters = Array(row)
                while x < letters.count {
                    var end = x + 1
                    while end < letters.count, letters[end] == letters[x] { end += 1 }
                    if let name = colorName(letters[x]) {
                        let run = CGRect(x: CGFloat(x) * scale, y: CGFloat(y) * scale, width: CGFloat(end - x) * scale, height: scale)
                        context.fill(Path(run), with: .color(Ink.color(name)), style: FillStyle(antialiased: false))
                    }
                    x = end
                }
            }
        }
        .frame(width: CGFloat(width) * scale, height: CGFloat(rows.count) * scale)
        .accessibilityHidden(true)
    }

    private func colorName(_ letter: Character) -> String? {
        switch letter {
        case ".": nil
        case "a": costume?.body
        case "b": costume?.accent
        default: Cast.shared.inks[String(letter)]
        }
    }
}

struct Sprite: View {
    let id: String
    var scale: CGFloat = 6

    var body: some View {
        let look = Cast.shared.look(of: id)
        Pixels(rows: Cast.shared.head(look.head), scale: scale, costume: (look.body, look.accent))
    }
}

/// A small sprite on its own colour, for rows and chips.
struct Portrait: View {
    let id: String
    var body: some View {
        Sprite(id: id, scale: 3).padding(.top, 6).padding(.horizontal, 3).background(Ink.color(Cast.shared.look(of: id).stage))
    }
}

struct Item: View {
    let name: String
    var scale: CGFloat = 3
    var body: some View { Pixels(rows: Cast.shared.items[name] ?? [], scale: scale) }
}

/// Pointing at it makes it hop, in jumps.
struct Hopping: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var pointed = false
    @State private var up = false

    func body(content: Content) -> some View {
        content
            .offset(y: up ? -2 * Ink.px : 0)
            .onHover { pointed = $0 }
            .task(id: pointed) {
                up = false
                guard pointed, !still else { return }
                while !Task.isCancelled {
                    up.toggle()
                    try? await Task.sleep(for: .milliseconds(250))
                }
            }
    }
}

/// A checkerboard of design pixels: not finished printing. Only drafts wear it.
struct Dither: View {
    let on: Color
    var off: Color?

    var body: some View {
        Canvas { context, size in
            if let off { context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(off)) }
            var squares = Path()
            for y in 0 ..< Int((size.height / Ink.px).rounded(.up)) {
                for x in stride(from: y % 2, to: Int((size.width / Ink.px).rounded(.up)), by: 2) {
                    squares.addRect(CGRect(x: CGFloat(x) * Ink.px, y: CGFloat(y) * Ink.px, width: Ink.px, height: Ink.px))
                }
            }
            context.fill(squares, with: .color(on), style: FillStyle(antialiased: false))
        }
        .accessibilityHidden(true)
    }
}

/// A square and a word, always both. When a draft is published its dither prints solid in four steps.
struct StatusMark: View {
    let status: Status
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var printed = 4

    var body: some View {
        HStack(spacing: 8) {
            ZStack(alignment: .top) {
                Ink.paper
                if status == .draft || printed < 4 { Dither(on: Ink.ink, off: Ink.yellow) }
                if status == .published { Ink.cobalt.frame(height: 18 * CGFloat(printed) / 4) }
            }
            .frame(width: 18, height: 18)
            .inked()
            Text(status.label).font(.letter(14, 600)).fixedSize()
        }
        .accessibilityElement(children: .combine)
        .onChange(of: status) { old, new in
            guard old == .draft, new == .published, !still else { return }
            printed = 0
            Task {
                for step in 1 ... 4 {
                    try? await Task.sleep(for: .milliseconds(150))
                    printed = step
                }
            }
        }
    }
}

// MARK: Balloon

/// Corners that step in pixels. Nothing else has them, so they always mean someone is talking.
struct SteppedBox: Shape {
    var inset: CGFloat = 0
    func path(in rect: CGRect) -> Path {
        let u = Ink.px, r = rect.insetBy(dx: inset, dy: inset)
        let steps: [(CGFloat, CGFloat)] = inset == 0 ? [(3, 0), (1, 1), (0, 3)] : [(2, 0), (1, 1), (0, 2)]
        var path = Path()
        for (x, y) in steps { path.addRect(r.insetBy(dx: x * u, dy: y * u)) }
        return path
    }
}

struct Balloon<Content: View>: View {
    /// How far along the bottom edge the tail hangs, 0 to 1.
    var tail: CGFloat = 0.5
    @ViewBuilder let content: Content

    var body: some View {
        content
            .padding(.horizontal, 18)
            .padding(.vertical, 15)
            .background { SteppedBox().fill(Ink.ink); SteppedBox(inset: Ink.px).fill(Ink.paper) }
            .overlay(alignment: .bottom) {
                GeometryReader { box in
                    Pixels(rows: Cast.shared.tail, scale: Ink.px).offset(x: (box.size.width * tail).rounded(), y: box.size.height - Ink.px)
                }
                .allowsHitTesting(false)
            }
            .padding(.bottom, 12)
    }
}

// MARK: Buttons

/// Only things you can press cast a shadow, and pressing one uses it up.
struct ComicButton: ButtonStyle {
    var primary = false
    var small = false

    func makeBody(configuration: Configuration) -> some View {
        Face(configuration: configuration, primary: primary, small: small)
    }

    private struct Face: View {
        let configuration: Configuration
        let primary, small: Bool
        @Environment(\.isEnabled) private var enabled
        @Environment(\.isFocused) private var focused
        @State private var pointed = false

        var body: some View {
            let inverted = pointed && enabled
            let down = configuration.isPressed && enabled
            configuration.label
                .font(.letter(small ? 14 : 16, 700))
                .lineLimit(1)
                .fixedSize()
                .foregroundStyle(!enabled ? Ink.soft : inverted ? Ink.paper : Ink.ink)
                .padding(.horizontal, small ? 12 : 15)
                .frame(minHeight: small ? 33 : 42)
                .background(inverted ? Ink.ink : primary && enabled ? Ink.pink : Ink.paper)
                .modifier(Edge(enabled: enabled))
                .offset(x: down ? Ink.px : 0, y: down ? Ink.px : 0)
                .background { if enabled { Ink.ink.offset(x: Ink.px, y: Ink.px) } }
                .focusRing(focused)
                .contentShape(.rect)
                .onHover { pointed = $0 }
        }
    }

    private struct Edge: ViewModifier {
        let enabled: Bool
        func body(content: Content) -> some View {
            if enabled { content.inked() } else { content.dashed(Ink.soft) }
        }
    }
}

extension View {
    /// Three design pixels of ink with a gap, in place of the system's blue glow.
    func focusRing(_ on: Bool) -> some View {
        overlay { if on { Rectangle().strokeBorder(Ink.ink, lineWidth: Ink.px).padding(-2 * Ink.px).allowsHitTesting(false) } }
            .focusEffectDisabled()
    }
}

/// A bare square that inverts under the pointer, for remove and reorder.
struct IconButton: View {
    enum Mark { case remove, earlier, later }
    let mark: Mark
    let label: String
    var boxed = false
    let action: () -> Void

    var body: some View {
        Button(action: action) { MarkShape(mark: mark).stroke(style: StrokeStyle(lineWidth: Ink.px, lineCap: .square)).frame(width: 9, height: 9) }
            .buttonStyle(Style(boxed: boxed))
            .help(label)
            .accessibilityLabel(label)
    }

    private struct Style: ButtonStyle {
        let boxed: Bool
        func makeBody(configuration: Configuration) -> some View { Face(label: configuration.label, boxed: boxed) }
        private struct Face: View {
            let label: Configuration.Label
            let boxed: Bool
            @Environment(\.isEnabled) private var enabled
            @Environment(\.isFocused) private var focused
            @State private var pointed = false
            var body: some View {
                label
                    .foregroundStyle(pointed ? Ink.paper : Ink.ink)
                    .frame(width: 27, height: 27)
                    .background(pointed ? Ink.ink : boxed ? Ink.paper : .clear)
                    .overlay { if boxed || focused { Rectangle().strokeBorder(Ink.ink, lineWidth: Ink.px) } }
                    .contentShape(.rect)
                    .focusEffectDisabled()
                    .onHover { pointed = $0 }
                    .opacity(enabled ? 1 : 0)
            }
        }
    }

    private struct MarkShape: Shape {
        let mark: Mark
        func path(in r: CGRect) -> Path {
            var p = Path()
            switch mark {
            case .remove:
                p.move(to: CGPoint(x: r.minX, y: r.minY)); p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
                p.move(to: CGPoint(x: r.maxX, y: r.minY)); p.addLine(to: CGPoint(x: r.minX, y: r.maxY))
            case .earlier, .later:
                // Up is earlier: the list runs down the page.
                let tip = mark == .earlier ? r.minY : r.maxY
                p.move(to: CGPoint(x: r.midX, y: r.minY)); p.addLine(to: CGPoint(x: r.midX, y: r.maxY))
                p.move(to: CGPoint(x: r.minX, y: r.midY)); p.addLine(to: CGPoint(x: r.midX, y: tip)); p.addLine(to: CGPoint(x: r.maxX, y: r.midY))
            }
            return p
        }
    }
}

struct TextLink: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { Face(label: configuration.label) }
    private struct Face: View {
        let label: Configuration.Label
        @Environment(\.isFocused) private var focused
        var body: some View {
            label.font(.letter(14, 700)).underline().foregroundStyle(Ink.ink).contentShape(.rect).focusRing(focused)
        }
    }
}

/// The app's own words when something failed: what happened and what to do next.
struct ErrorBox: View {
    let message: String
    var dismiss: (() -> Void)?
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text(message).font(.letter()).textSelection(.enabled).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
            if let dismiss { IconButton(mark: .remove, label: "Dismiss", action: dismiss) }
        }
        .padding(.horizontal, 15)
        .padding(.vertical, 12)
        .background(Ink.paper)
        .inked(Ink.red)
    }
}
