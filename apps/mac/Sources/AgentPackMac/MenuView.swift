import AgentPackKit
import SwiftUI

/// The strip under the menu bar: the roster's cast, and the chosen agent's loadout.
struct MenuView: View {
    static let width: CGFloat = 543
    let store: RosterStore
    /// Opens the window, on a record's page if one is given.
    let openWindow: (Key?) -> Void
    @State private var equipping: Equipping?

    var body: some View {
        VStack(spacing: 0) {
            switch store.phase {
            case .signedOut:
                VStack(alignment: .leading, spacing: 12) {
                    Text("Sign in to see your roster").font(.title(18))
                    if let error = store.error { ErrorBox(message: error) }
                    Button("Sign in") { openWindow(nil) }.buttonStyle(ComicButton(primary: true))
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
            case .loading:
                VStack(alignment: .leading, spacing: 12) {
                    if let error = store.error {
                        ErrorBox(message: error)
                        Button("Reload") { Task { await store.reload() } }.buttonStyle(ComicButton(primary: true))
                    } else { Text("Opening your roster").font(.letter(16, 600)) }
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
            case .ready: strip
            }
            Rule()
            HStack(spacing: 18) {
                Button("Open agent-pack") { openWindow(store.agent?.key) }.buttonStyle(TextLink())
                Spacer()
                Button("Quit") { NSApp.terminate(nil) }.buttonStyle(TextLink())
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 9)
            .background(Ink.paper)
        }
        .foregroundStyle(Ink.ink)
        .tint(Ink.ink)
        .frame(width: Self.width)
        .background(Ink.stock)
        .inked()
        .environment(\.colorScheme, .light)
        .environment(\.canWrite, store.canWrite)
        .environment(\.open, Opener(from: "strip") { openWindow($0) })
        .onChange(of: store.agentId) { equipping = nil }
    }

    @ViewBuilder private var strip: some View {
        header
        cast
        if let error = store.error { ErrorBox(message: error) { store.error = nil }.padding(.horizontal, 12).padding(.top, 12) }
        if let agent = store.agent {
            PublishBar(store: store, record: agent, small: true).padding(.top, 12)
            if let equipping {
                EquipChooser(store: store, agent: agent, equipping: equipping) { self.equipping = nil }
            } else {
                VStack(spacing: 12) {
                    if agent.status == .published, let roster = store.roster { RosterNotice(store: store, roster: roster) }
                    CharacterView(store: store, agent: agent, width: Self.width - 24, small: true) { equipping = $0 }
                    section("Models") { ModelLadder(store: store, agent: agent) { equipping = $0 } }.box()
                    section("Skills") { CarriedList(store: store, agent: agent, slot: .skills, details: false) { equipping = $0 } }.box()
                }
                .padding(12)
                .id(agent.id)
            }
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(store.roster?.draft.name ?? "Agents").font(.title(24))
            if let version = store.roster?.latestVersion { Text("v\(version)").font(.pixel) }
            Spacer()
            if store.rosters.count > 1 {
                Menu("Switch roster") {
                    ForEach(store.rosters) { roster in
                        Button(roster.draft.name) {
                            store.rosterId = roster.id
                            if let first = roster.draft.members.first { choose(first.id) }
                        }
                    }
                }
                .menuStyle(.button)
                .buttonStyle(ComicButton(small: true))
                .fixedSize()
            }
        }
        .padding(.horizontal, 15)
        .padding(.top, 12)
        .padding(.bottom, 9)
    }

    private var members: [Record<Agent>] {
        guard let roster = store.roster, !roster.draft.members.isEmpty else { return store.agents }
        return roster.draft.members.compactMap { member in store.agents.first { $0.id == member.id } }
    }

    /// Comic panels sharing their lines: up to five to a row, and every row as full as the others.
    private var cast: some View {
        let all = members
        let lines = max(1, Int((Double(all.count) / 5).rounded(.up)))
        let rows = (0 ..< lines).map { Array(all[all.count * $0 / lines ..< all.count * ($0 + 1) / lines]) }
        return VStack(spacing: -Ink.px) {
            ForEach(rows.indices, id: \.self) { i in
                HStack(spacing: -Ink.px) { ForEach(rows[i]) { agent in CastPanel(agent: agent, on: agent.id == store.agentId) { choose(agent.id) } } }
            }
        }
        .padding(.horizontal, 12)
    }

    private func choose(_ id: String) {
        Typing.shared.commitAll()
        store.agentId = id
    }

    private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(title).font(.title(18))
            content()
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct CastPanel: View {
    let agent: Record<Agent>
    let on: Bool
    let choose: () -> Void
    @Environment(\.isFocused) private var focused

    var body: some View {
        Button(action: choose) {
            VStack(spacing: 0) {
                Sprite(id: agent.id, scale: 3)
                    .modifier(Hopping())
                    .padding(.top, 12)
                    .frame(maxWidth: .infinity)
                    .background(Ink.color(Cast.shared.look(of: agent.id).stage))
                Rule()
                Text(agent.draft.name)
                    .font(.letter(14, 700))
                    .lineLimit(1)
                    .padding(.horizontal, 3)
                    .frame(maxWidth: .infinity)
                    .frame(height: 27)
                    .foregroundStyle(on ? Ink.paper : Ink.ink)
                    .background { if on { Ink.ink } else if agent.status == .published { Ink.paper } else { Ink.yellow } }
            }
            .inked()
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .help("\(agent.draft.name): \(agent.status.label.lowercased())")
        .accessibilityLabel("\(agent.draft.name), \(agent.status.label)")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
