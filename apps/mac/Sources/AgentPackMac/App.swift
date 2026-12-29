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
final class Delegate: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuItemValidation {
    let store = RosterStore()
    private lazy var nav = Navigator(store: store)
    private var window: NSWindow?
    private var menu: MenuPanel?

    func applicationDidFinishLaunching(_: Notification) {
        Font.register()
        if Snapshotter.run(store, nav) { return }
        NSApp.mainMenu = mainMenu()
        menu = MenuPanel(store: store, openWindow: { [weak self] key in
            self?.openWindow()
            if let key { self?.nav.open(key) }
        })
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
            let host = NSHostingView(rootView: WindowView(store: store, nav: nav))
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

    func windowWillClose(_: Notification) { Typing.shared.commitAll() }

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
        let new = NSMenu(title: "New")
        new.items = Kind.allCases.enumerated().map { i, kind in
            let made = item(kind.noun.capitalized, #selector(create(_:)), kind == .agents ? "n" : "", target: self)
            made.tag = i
            return made
        }
        let newItem = NSMenuItem(title: "New", action: nil, keyEquivalent: "")
        newItem.submenu = new
        _ = add("File", [
            newItem, .separator(),
            item("Open Main Window", #selector(openWindow), "0", target: self),
            item("Reload", #selector(reload), "r", target: self), .separator(),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
        ])
        _ = add("Edit", [
            item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        _ = add("Go", [
            item("Back", #selector(back), "[", target: self), item("Forward", #selector(forward), "]", target: self), .separator(),
        ] + Kind.allCases.enumerated().map { i, kind in
            let place = item(kind.title, #selector(browse(_:)), "\(i + 1)", target: self)
            place.tag = i
            return place
        })
        NSApp.windowsMenu = add("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:))), .separator(),
            item("Show Menu Bar Strip", #selector(showStrip), "m", [.command, .shift], target: self),
        ])
        NSApp.helpMenu = add("Help", [item("Open the Web App", #selector(openWebApp), target: self)])
        return bar
    }

    @objc private func showStrip() { menu?.open() }
    @objc private func reload() { Task { await store.reload() } }
    @objc private func openWebApp() { if let url = store.client?.base { NSWorkspace.shared.open(url) } }
    @objc private func back() { nav.back() }
    @objc private func forward() { nav.forward() }
    @objc private func browse(_ sender: NSMenuItem) { openWindow(); nav.go(.list(Kind.allCases[sender.tag])) }
    @objc private func create(_ sender: NSMenuItem) { openWindow(); nav.create(Kind.allCases[sender.tag]) }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(back): window?.isVisible == true && nav.canGoBack
        case #selector(forward): window?.isVisible == true && nav.canGoForward
        case #selector(browse(_:)): store.phase == .ready
        case #selector(create(_:)): store.phase == .ready && store.canWrite
        case #selector(openWebApp): store.client != nil
        default: true
        }
    }
}

extension NSWindow {
    /// A window that opens puts the cursor in its first field, which here is an agent's own words: a stray key would
    /// rewrite them. Nothing is focused until someone chooses to.
    func dropFocus() {
        DispatchQueue.main.async { self.makeFirstResponder(nil) }
    }
}
