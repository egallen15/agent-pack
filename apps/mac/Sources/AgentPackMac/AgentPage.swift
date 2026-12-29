import AgentPackKit
import SwiftUI

struct AgentPage: View {
    let store: RosterStore
    let agent: Record<Agent>
    @Environment(\.open) private var open
    @State private var equipping: Equipping?

    var body: some View {
        RecordPage(store: store, record: agent, under: { EmptyView() }) { width in
            if agent.status == .published {
                ForEach(Array(outdated.enumerated()), id: \.element.id) { i, roster in RosterNotice(store: store, roster: roster, primary: i == 0) }
            }
            CharacterView(store: store, agent: agent, width: width) { equipping = $0 }
            Panel(title: "Skills", hint: "What it knows how to do.") { CarriedList(store: store, agent: agent, slot: .skills) { equipping = $0 } }
            Pair(width: width) {
                Panel(title: "Models", hint: "Tried in order, cheapest first. The next one takes over when a task needs more.") {
                    VStack(alignment: .leading, spacing: 18) {
                        ModelLadder(store: store, agent: agent) { equipping = $0 }
                        effort
                    }
                }
                Panel(title: "Context", hint: "Docs it reads before working.") { CarriedList(store: store, agent: agent, slot: .context) { equipping = $0 } }
            }
            Pair(width: width) {
                Panel(title: "Owns") { words("owns", adding: "Add something it owns") }
                Panel(title: "Doesn't") { words("doesNot", adding: "Add something it must not do", hollow: true) }
            }
            Pair(width: width) {
                Panel(title: "Hands off to", hint: "Who takes over when the work isn't its own.") { handoffs }
                Panel(title: "Runs on", hint: "Where this agent can be used. None chosen means everywhere.") { targets }
            }
            Section("Instructions") {
                LongField(label: "Instructions", value: agent.draft.instructions, placeholder: "The system prompt this agent runs with.") { text in store.edit(agent) { $0.instructions = text } }
            }
            Section("In rosters") { UsedBy(store: store, key: agent.key, none: "Not in any roster yet.") }
        } over: {
            if let equipping {
                Over(close: { self.equipping = nil }) { EquipChooser(store: store, agent: agent, equipping: equipping) { self.equipping = nil } }
            }
        }
    }

    /// Rosters that run an older version of this agent.
    private var outdated: [Record<Roster>] { store.rosters.filter { store.stale(in: $0.id).contains { $0.id == agent.id } } }

    private func words(_ key: String, adding: String, hollow: Bool = false) -> some View {
        WordList(words: agent.draft[words: key], adding: adding, hollow: hollow) { change in store.edit(agent) { change(&$0[words: key]) } }
    }

    private var effort: some View {
        HStack(spacing: 6) {
            Text("Effort").font(.letter(16, 600)).padding(.trailing, 6)
            HStack(spacing: -Ink.px) {
                ForEach([nil] + Agent.efforts.map(Optional.some), id: \.self) { option in
                    ChoiceSquare(name: option?.capitalized ?? "Default", on: option == agent.draft.effort) { store.edit(agent) { $0.effort = option } }
                }
            }
        }
    }

    private var handoffs: some View {
        Flow {
            let others = agent.draft[words: "handsOffTo"].items
            ForEach(others, id: \.self) { id in
                let name = store.name(Key(.agents, id))
                AgentChip(id: id, name: name, open: { open(Key(.agents, id)) }, remove: store.canWrite ? { store.edit(agent) { $0[words: "handsOffTo"].remove(id) } } : nil)
            }
            if store.canWrite {
                Button("Add an agent") { equipping = .handoff }.buttonStyle(ComicButton(small: true))
            } else if others.isEmpty { Text("Nobody.").font(.letter()) }
        }
    }

    private var targets: some View {
        Flow(gap: 6) {
            ForEach(Agent.allTargets, id: \.self) { target in
                ChoiceSquare(name: Self.targetNames[target] ?? target, on: agent.draft.targets.contains(target)) { store.edit(agent) { $0.toggle(target: target) } }
            }
        }
    }

    private static let targetNames = ["claude-code": "Claude Code", "codex": "Codex", "copilot": "Copilot", "opencode": "opencode"]
}

/// Holds a chooser over the page. A click beside it closes it.
struct Over<Content: View>: View {
    let close: () -> Void
    @ViewBuilder let content: Content
    var body: some View {
        content
            .frame(maxWidth: 624)
            .padding(.top, 96)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background { Color.clear.contentShape(.rect).onTapGesture(perform: close) }
    }
}

struct AgentChip: View {
    let id, name: String
    let open: () -> Void
    var remove: (() -> Void)?
    var body: some View {
        HStack(alignment: .bottom, spacing: 9) {
            Sprite(id: id, scale: 3)
            HStack(spacing: 6) {
                Button(name, action: open).buttonStyle(NameLink(size: 16))
                if let remove { IconButton(mark: .remove, label: "Remove \(name)", action: remove) }
            }
            .frame(height: 42)
        }
        .padding(.top, 6)
        .padding(.horizontal, 9)
        .background(Ink.color(Cast.shared.look(of: id).stage))
        .inked()
    }
}

/// A name that opens its page: underlined when you point at it.
struct NameLink: ButtonStyle {
    var size: CGFloat = 16
    var title = false
    func makeBody(configuration: Configuration) -> some View { Face(label: configuration.label, font: title ? .title(size) : .letter(size, 600)) }
    private struct Face: View {
        let label: Configuration.Label
        let font: Font
        @Environment(\.isFocused) private var focused
        @State private var pointed = false
        var body: some View {
            label.font(font).underline(pointed).multilineTextAlignment(.leading).foregroundStyle(Ink.ink).contentShape(.rect).focusRing(focused).onHover { pointed = $0 }
        }
    }
}

/// The drafts that point at a record, as links.
struct UsedBy: View {
    let store: RosterStore
    let key: Key
    let none: String
    @Environment(\.open) private var open
    var body: some View {
        let users = store.users(of: key)
        if users.isEmpty {
            Text(none).font(.letter())
        } else {
            Flow {
                ForEach(users, id: \.self) { user in
                    if user.kind == .agents { AgentChip(id: user.id, name: store.name(user), open: { open(user) }) }
                    else { Button(store.name(user)) { open(user) }.buttonStyle(ComicButton(small: true)) }
                }
            }
        }
    }
}
