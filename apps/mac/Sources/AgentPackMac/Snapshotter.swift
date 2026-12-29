import AgentPackKit
import AppKit
import SwiftUI

/// `agent-pack.app/Contents/MacOS/AgentPackMac --snapshot page.png` draws the window to a file with live data and exits.
/// `--page agents/planner` or `--page skills` picks the page, and `--width <n>` and `--height <n>` size the window.
/// `--menu` draws the menu strip, and `--agent <id>` picks who's on it.
/// For checking the design from a script; it changes nothing.
@MainActor
enum Snapshotter {
    private static func value(_ flag: String) -> String? {
        let all = CommandLine.arguments
        return all.firstIndex(of: flag).flatMap { all.indices.contains($0 + 1) ? all[$0 + 1] : nil }
    }

    static func run(_ store: RosterStore, _ nav: Navigator) -> Bool {
        guard let path = value("--snapshot") else { return false }
        NSApp.setActivationPolicy(.accessory)
        Task {
            await store.start()
            if let id = value("--agent") { store.agentId = id }
            if let page = value("--page")?.split(separator: "/").map(String.init), let kind = page.first.flatMap(Kind.init) { nav.go(page.count > 1 ? .record(Key(kind, page[1])) : .list(kind)) }
            let isMenu = CommandLine.arguments.contains("--menu")
            let width = value("--width").flatMap(Double.init) ?? 1240
            let root = isMenu ? AnyView(MenuView(store: store, openWindow: { _ in })) : AnyView(WindowView(store: store, nav: nav).frame(width: width, height: value("--height").flatMap(Double.init) ?? 1400))
            let view = NSHostingView(rootView: root)
            view.appearance = NSAppearance(named: .aqua)
            let window = NSWindow(contentRect: .zero, styleMask: .borderless, backing: .buffered, defer: false)
            window.contentView = view
            view.setFrameSize(view.fittingSize)
            try? await Task.sleep(for: .seconds(1))
            view.setFrameSize(view.fittingSize)
            view.layoutSubtreeIfNeeded()
            guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { exit(1) }
            view.cacheDisplay(in: view.bounds, to: bitmap)
            guard let png = bitmap.representation(using: .png, properties: [:]), (try? png.write(to: URL(filePath: path))) != nil else { exit(1) }
            exit(0)
        }
        return true
    }
}
