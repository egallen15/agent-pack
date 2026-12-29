import AgentPackKit
import AppKit
import SwiftUI

/// Plain AppKit at the edges: both windows are square and borderless-looking, and a SwiftUI scene opens windows of its own.
@main
@MainActor
enum AgentPackApp {
    static let delegate = Delegate()

    static func main() {
        NSApplication.shared.delegate = delegate
        NSApplication.shared.setActivationPolicy(.regular)
        NSApplication.shared.run()
    }
}

@MainActor
final class Delegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let store = RosterStore()
    private var window: NSWindow?
    private var menu: MenuPanel?

    func applicationDidFinishLaunching(_: Notification) {
        Font.register()
        if Snapshotter.run(store) { return }
        NSApp.mainMenu = mainMenu()
        menu = MenuPanel(store: store, openWindow: { [weak self] in self?.openWindow() })
        openWindow()
        Task {
            await store.start()
            window?.dropFocus()
        }
    }

    @objc func openWindow() {
        if window == nil {
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 900), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
            window.title = "agent-pack"
            window.titleVisibility = .hidden
            window.titlebarAppearsTransparent = true
            window.isReleasedWhenClosed = false
            // It's a printed page: no dark version.
            window.appearance = NSAppearance(named: .aqua)
            window.contentMinSize = NSSize(width: 900, height: 600)
            let host = NSHostingView(rootView: WindowView(store: store))
            host.sizingOptions = []
            window.contentView = host
            window.delegate = self
            window.center()
            window.setFrameAutosaveName("main")
            self.window = window
        }
        NSApp.activate()
        window?.makeKeyAndOrderFront(nil)
        if store.phase == .ready { window?.dropFocus() }
    }

    /// Picks up changes made in the web app or the CLI.
    func windowDidBecomeKey(_: Notification) { if store.phase == .ready { Task { await store.reload() } } }

    func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows visible: Bool) -> Bool {
        if !visible { openWindow() }
        return true
    }

    /// The menu bar strip stays when the window closes.
    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }

    func applicationShouldTerminate(_: NSApplication) -> NSApplication.TerminateReply {
        Typing.shared.commitAll()
        Task {
            await store.finishSaving()
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    // MARK: Menus

    private func mainMenu() -> NSMenu {
        func item(_ title: String, _ action: Selector, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = modifiers
            item.target = target
            return item
        }
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let menu = NSMenu(title: title)
            menu.items = items
            let holder = NSMenuItem()
            holder.submenu = menu
            bar.addItem(holder)
            return menu
        }
        _ = add("agent-pack", [
            item("About agent-pack", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
            item("Hide agent-pack", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))), .separator(),
            item("Quit agent-pack", #selector(NSApplication.terminate(_:)), "q"),
        ])
        _ = add("File", [
            item("Open Main Window", #selector(openWindow), "0", target: self),
            item("Reload", #selector(reload), "r", target: self), .separator(),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
        ])
        _ = add("Edit", [
            item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        NSApp.windowsMenu = add("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:))), .separator(),
            item("Show Menu Bar Strip", #selector(showStrip), "m", [.command, .shift], target: self),
        ])
        NSApp.helpMenu = add("Help", [item("Open the Web App", #selector(openWebApp), target: self)])
        return bar
    }

    @objc private func showStrip() { menu?.open() }
    @objc private func reload() { Task { await store.reload() } }
    @objc private func openWebApp() { if let url = webPage(store, "agents") { NSWorkspace.shared.open(url) } }
}

extension NSWindow {
    /// A window that opens puts the cursor in its first field, which here is an agent's own words: a stray key would
    /// rewrite them. Nothing is focused until someone chooses to.
    func dropFocus() {
        DispatchQueue.main.async { self.makeFirstResponder(nil) }
    }
}
