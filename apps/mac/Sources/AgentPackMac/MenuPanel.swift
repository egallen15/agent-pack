import AgentPackKit
import AppKit
import SwiftUI

/// The menu bar item and the panel under it. `MenuBarExtra` puts its window in system glass with round corners, and it
/// never shrinks back after growing; this one is square and always matches its content.
@MainActor
final class MenuPanel: NSObject, NSWindowDelegate {
    private let store: RosterStore
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let panel = KeyPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    private var clicks: Any?

    init(store: RosterStore, openWindow: @escaping (Key?) -> Void) {
        self.store = store
        super.init()
        item.button?.image = Self.icon
        item.button?.setAccessibilityLabel("agent-pack")
        item.button?.target = self
        item.button?.action = #selector(toggle)
        item.button?.sendAction(on: .leftMouseDown)

        let content = Fitted(resized: { [weak self] in self?.fit($0) }) {
            MenuView(store: store, openWindow: { [weak self] key in self?.close(); openWindow(key) })
        }
        let host = NSHostingView(rootView: content)
        host.sizingOptions = []
        panel.contentView = host
        panel.setContentSize(host.fittingSize)
        panel.delegate = self
        panel.onEscape = { [weak self] in self?.close() }
        panel.appearance = NSAppearance(named: .aqua)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = .popUpMenu
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .none
        panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary, .ignoresCycle]
    }

    /// The antenna head's outline in one colour, so the menu bar can tint it.
    private static let icon: NSImage = {
        let rows = Cast.shared.head("antenna")
        let image = NSImage(size: NSSize(width: 16, height: 16), flipped: true) { _ in
            NSColor.black.setFill()
            for (y, row) in rows.enumerated() {
                for (x, letter) in row.enumerated() where letter == "k" { NSRect(x: x, y: y, width: 1, height: 1).fill() }
            }
            return true
        }
        image.isTemplate = true
        return image
    }()

    @objc private func toggle() { panel.isVisible ? close() : open() }

    func open() {
        guard !panel.isVisible else { return }
        place(panel.frame.size)
        panel.makeKeyAndOrderFront(nil)
        panel.dropFocus()
        // The button clears its own highlight when the click ends, so set it after that.
        DispatchQueue.main.async { [self] in item.button?.highlight(panel.isVisible) }
        clicks = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            MainActor.assumeIsolated { self?.dismiss() }
        }
        if store.phase != .signedOut { Task { await store.reload() } }
    }

    private func close() {
        Typing.shared.commitAll()
        if let clicks { NSEvent.removeMonitor(clicks) }
        clicks = nil
        panel.orderOut(nil)
        item.button?.highlight(false)
    }

    /// For a click or focus change elsewhere. A click on the menu bar item is left to `toggle`, which would otherwise reopen it.
    private func dismiss() {
        if let anchor, anchor.contains(NSEvent.mouseLocation) { return }
        close()
    }

    func windowDidResignKey(_: Notification) { if panel.isVisible { dismiss() } }

    private var anchor: NSRect? { item.button?.window?.frame }

    private func fit(_ size: CGSize) {
        guard size.height > 0, size != panel.frame.size else { return }
        place(size)
    }

    /// Hangs from the menu bar under the icon, kept on its screen. Taller than the screen, it scrolls.
    private func place(_ size: CGSize) {
        guard let anchor, let area = (item.button?.window?.screen ?? NSScreen.main)?.visibleFrame.insetBy(dx: 9, dy: 9) else { return }
        let height = min(size.height, area.height)
        let x = max(area.minX, min(anchor.midX - size.width / 2, area.maxX - size.width))
        panel.setFrame(NSRect(x: x.rounded(), y: (anchor.minY - 3 - height).rounded(), width: size.width, height: height), display: true)
    }
}

/// Borderless windows can't take the keyboard by default; the panel has text fields.
private final class KeyPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    var onEscape: () -> Void = {}
    override func cancelOperation(_: Any?) { onEscape() }
}

/// Reports its content's full size, and scrolls when the panel can't be that tall.
private struct Fitted<Content: View>: View {
    let resized: (CGSize) -> Void
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView {
            content
                .fixedSize()
                .onGeometryChange(for: CGSize.self, of: \.size) { resized($0) }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.never)
    }
}
