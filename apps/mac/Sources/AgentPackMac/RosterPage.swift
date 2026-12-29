import AgentPackKit
import AppKit
import SwiftUI

struct RosterPage: View {
    let store: RosterStore
    let roster: Record<Roster>
    @State private var adding = false
    @State private var copied = false

    var body: some View {
        RecordPage(store: store, record: roster) {
            InlineField(label: "What this roster is for", value: roster.draft.summary, placeholder: store.canWrite ? "What is this team for?" : "", font: .letter()) { text in store.edit(roster) { $0.summary = text } }
                .frame(maxWidth: 630, alignment: .leading)
        } content: { _ in
            if roster.status == .published { RosterNotice(store: store, roster: roster) }
            ComicPage {
                ForEach(roster.draft.members) { member in
                    AgentPanel(store: store, id: member.id, remove: store.canWrite ? { store.edit(roster) { $0.remove(member.id) } } : nil)
                }
                if store.canWrite { AddPanel { adding = true } }
            }
            if roster.latestVersion != nil { command }
        } over: {
            if adding {
                Over(close: { adding = false }) {
                    let have = Set(roster.draft.members.map(\.id))
                    Chooser(title: "Add an agent to this roster", choices: store.agents.filter { !have.contains($0.id) }.map {
                        Choice(id: $0.id, name: $0.draft.name, detail: $0.latestVersion == nil ? "Never published: publish it before this roster" : $0.draft.role, sprite: $0.id)
                    }, none: "Every agent is already in this roster.", pick: { id in
                        store.edit(roster) { $0.add(id) }
                        adding = false
                    }, close: { adding = false })
                }
            }
        }
    }

    private var command: some View {
        let line = "agent-pack apply \(roster.id) --target=claude-code,codex,copilot"
        return Section("Use it in a repo") {
            Text("Run this in the repo. It writes each agent, its skills and its docs there. Edits made in the repo are kept or merged, never overwritten.")
                .font(.letter()).fixedSize(horizontal: false, vertical: true).frame(maxWidth: 630, alignment: .leading)
            HStack(spacing: 12) {
                Text(line).font(.code).textSelection(.enabled).padding(.horizontal, 15).frame(minHeight: 42).box()
                Button(copied ? "Copied" : "Copy") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(line, forType: .string)
                    copied = true
                }
                .buttonStyle(ComicButton())
            }
        }
    }
}

/// One agent on a comic page: its words, itself and its gear, then who it is.
struct AgentPanel: View {
    let store: RosterStore
    let id: String
    var remove: (() -> Void)?
    @Environment(\.open) private var open

    var body: some View {
        let agent = store.find(id, Agent.self)
        VStack(alignment: .leading, spacing: 0) {
            Group {
                if let mission = agent?.draft.mission, !mission.isEmpty {
                    Balloon(tail: 0.15) { Text(mission).font(.letter(18, 600)).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading) }
                } else {
                    Text(agent == nil ? "This agent no longer exists." : "No mission yet").font(.letter(16, 600))
                }
            }
            .padding([.top, .horizontal], 15)
            Spacer(minLength: 9)
            HStack(alignment: .bottom, spacing: 12) {
                Sprite(id: id).modifier(Hopping())
                if let agent { Gear(store: store, agent: agent.draft).padding(.bottom, 12) }
            }
            .padding(.horizontal, 15)
            .frame(maxWidth: .infinity, alignment: .leading)
            Rule()
            caption(agent)
        }
        .frame(maxHeight: .infinity)
        .background(Ink.color(Cast.shared.look(of: id).stage))
        .inked()
    }

    private func caption(_ agent: Record<Agent>?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                if let agent { Button(agent.draft.name) { open(agent.key) }.buttonStyle(NameLink(size: 18, title: true)) } else { Text(id).font(.title(18)) }
                Spacer(minLength: 0)
                if let agent { StatusMark(status: agent.status) }
            }
            HStack(spacing: 12) {
                if let models = agent?.draft.models {
                    if let first = models.first {
                        Text(store.model(first)?.name ?? first).font(.letter(14)).lineLimit(1).truncationMode(.middle).help(first)
                        if models.count > 1 { Text("and \(models.count - 1) more").font(.letter(14)).fixedSize() }
                    } else { Text("No model").font(.letter(14)).foregroundStyle(Ink.soft) }
                }
                Spacer(minLength: 0)
                if let remove { IconButton(mark: .remove, label: "Remove \(agent?.draft.name ?? id) from this roster", action: remove) }
            }
            .frame(minHeight: 27)
        }
        .padding(.horizontal, 15)
        .padding(.vertical, 9)
        .background(Ink.paper)
    }
}

/// What an agent carries, one square each: up to six, the last counting the rest.
private struct Gear: View {
    let store: RosterStore
    let agent: Agent

    var body: some View {
        let all = Slot.allCases.flatMap { slot in agent.carried(slot).map { (slot, store.name(Key(slot.kind, $0.id))) } }
        let shown = all.count > 6 ? Array(all.prefix(5)) : all
        let rest = all.dropFirst(shown.count).map { "\($0.0.noun.capitalized): \($0.1)" }
        Flow(gap: 6) {
            ForEach(Array(shown.enumerated()), id: \.offset) { _, item in
                Item(name: item.0 == .skills ? "skill" : item.0 == .context ? "context" : "tool")
                    .frame(width: 36, height: 36)
                    .box()
                    .help("\(item.0.noun.capitalized): \(item.1)")
                    .accessibilityElement()
                    .accessibilityLabel("\(item.0.noun): \(item.1)")
            }
            if !rest.isEmpty { Text("+\(rest.count)").font(.pixel).frame(width: 36, height: 36).box().help(rest.joined(separator: "\n")) }
        }
    }
}

/// The empty place at the end of the page.
private struct AddPanel: View {
    let add: () -> Void
    var body: some View { Button(action: add) { Face() }.buttonStyle(.plain) }
    private struct Face: View {
        @Environment(\.isFocused) private var focused
        @State private var pointed = false
        var body: some View {
            Text("Add an agent")
                .font(.letter(16, 700))
                .frame(maxWidth: .infinity, minHeight: 210, maxHeight: .infinity)
                .background { if pointed { Ink.paper } }
                .dashed()
                .contentShape(.rect)
                .focusRing(focused)
                .onHover { pointed = $0 }
        }
    }
}
