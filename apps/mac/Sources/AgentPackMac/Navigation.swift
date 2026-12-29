import AgentPackKit
import SwiftUI

/// A page of the window.
enum Place: Hashable {
    case list(Kind), record(Key)
}

/// Where the window is and has been.
@MainActor
@Observable
final class Navigator {
    let store: RosterStore
    private(set) var place: Place?
    private var past: [Place] = []
    private var future: [Place] = []
    /// The kind whose list has its "New" form open.
    var creating: Kind?

    init(store: RosterStore) { self.store = store }

    var canGoBack: Bool { !past.isEmpty }
    var canGoForward: Bool { !future.isEmpty }

    /// Opens on an agent, since they're what the app is about.
    func start() {
        guard place == nil else { return }
        place = store.agent.map { .record($0.key) } ?? .list(.agents)
    }

    func reset() { place = nil; past = []; future = []; creating = nil }

    func open(_ key: Key) { go(.record(key)) }

    func go(_ next: Place) {
        guard next != place, leave() else { return }
        if let place { past.append(place) }
        future = []
        show(next)
    }

    func back() {
        guard canGoBack, leave(), let place else { return }
        future.append(place)
        show(past.removeLast())
    }

    func forward() {
        guard canGoForward, leave(), let place else { return }
        past.append(place)
        show(future.removeLast())
    }

    /// Opens the form for a new record.
    func create(_ kind: Kind) {
        go(.list(kind))
        if place == .list(kind) { creating = kind }
    }

    /// Saves what's being typed. Text the page refused would be lost, so it stays put and says so.
    private func leave() -> Bool {
        if Typing.shared.commitAll() { return true }
        store.notice = Typing.refusal
        return false
    }

    private func show(_ next: Place) {
        creating = nil
        store.error = nil
        place = next
        // The menu bar strip follows the window to an agent, but not the other way round.
        if case let .record(key) = next, key.kind == .agents { store.agentId = key.id }
    }
}

/// Compared by where it's called from, so passing it down doesn't redraw every page.
struct Opener: Equatable {
    let from: String
    let go: @MainActor (Key) -> Void
    @MainActor func callAsFunction(_ key: Key) { go(key) }
    static func == (a: Opener, b: Opener) -> Bool { a.from == b.from }
}

extension EnvironmentValues {
    /// Goes to a record's page. From the menu strip, that opens the window on it.
    @Entry var open = Opener(from: "nowhere") { _ in }
    /// Whether the signed-in key may change things. Fields turn into plain text when it can't.
    @Entry var canWrite = true
}
