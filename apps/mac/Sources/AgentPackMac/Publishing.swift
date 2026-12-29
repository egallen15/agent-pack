import AgentPackKit
import SwiftUI

/// Yellow while the agent has changes nobody else can see. It holds the view's one pink button.
struct PublishBar: View {
    let store: RosterStore
    let agent: Record<Agent>
    var small = false
    @State private var note = ""
    @State private var busy = false

    var body: some View {
        if store.canWrite, agent.status != .published {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(agent.latestVersion == nil ? "Not published yet." : "Unpublished changes.").font(.letter(16, 700))
                        Text(agent.latestVersion.map { "Everything still runs v\($0)." } ?? "Rosters and hum only see published versions.").font(.letter(14))
                    }
                    .fixedSize()
                    if small { Spacer(minLength: 0) } else { BoxField(label: "Version note", text: $note, placeholder: "What changed (optional)", submit: publish) }
                    Button("Publish v\(agent.nextVersion)", action: publish).buttonStyle(ComicButton(primary: true)).disabled(busy)
                }
                .padding(.horizontal, small ? 12 : 36)
                .padding(.vertical, 12)
                .background(Ink.yellow)
                // The edge is still printing.
                Dither(on: Ink.yellow).frame(height: 12)
            }
        }
    }

    private func publish() {
        guard !busy else { return }
        Typing.shared.commitAll()
        busy = true
        Task {
            let words = note.trimmingCharacters(in: .whitespaces)
            await store.publishAgent(agent.id, note: words.isEmpty ? nil : words)
            if store.error == nil { note = "" }
            busy = false
        }
    }
}

/// A published agent still has to be picked up by the roster before anything runs it.
struct RosterNotice: View {
    let store: RosterStore
    let agent: Record<Agent>
    let roster: Record<Roster>
    @State private var busy = false

    var body: some View {
        let stale = store.stale(in: roster.id)
        if store.canWrite, agent.status == .published, !stale.isEmpty {
            HStack(spacing: 18) {
                Text(words(stale)).font(.letter()).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                if roster.dirty {
                    // Publishing would also send out edits this app doesn't show.
                    if let url = webPage(store, "rosters", roster.id) { Link("Open \(roster.draft.name)", destination: url).buttonStyle(ComicButton()) }
                } else {
                    Button("Publish \(roster.draft.name) v\(roster.nextVersion)") {
                        busy = true
                        Task { await store.publishRoster(roster.id); busy = false }
                    }
                    .buttonStyle(ComicButton(primary: true))
                    .disabled(busy)
                }
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 12)
            .box()
        }
    }

    private func words(_ stale: [RosterStore.Stale]) -> String {
        let old = stale.map { "\($0.name) v\($0.running)" }.formatted(.list(type: .and))
        let start = "\(roster.draft.name) still runs \(old)."
        return roster.dirty ? "\(start) It has other unpublished changes too, so check and publish it in the web app." : "\(start) Publish it to use the newer \(stale.count == 1 ? "version" : "versions")."
    }
}

/// The web app covers what this one doesn't yet. It's served from the same address.
@MainActor
func webPage(_ store: RosterStore, _ parts: String...) -> URL? {
    guard let base = store.client?.base.absoluteString else { return nil }
    return URL(string: "\(base.hasSuffix("/") ? base : base + "/")#/\(parts.joined(separator: "/"))")
}
