import AgentPackKit
import SwiftUI

/// Yellow while a record has changes nobody else can see. It holds the view's one pink button.
struct PublishBar<D: Draft>: View {
    let store: RosterStore
    let record: Record<D>
    var small = false
    @State private var note = ""
    @State private var busy = false

    var body: some View {
        if store.canWrite, record.unpublished {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(record.latestVersion == nil ? "Not published yet." : "Unpublished changes.").font(.letter(16, 700))
                        Text(record.latestVersion.map { "Everything still runs v\($0)." } ?? "Rosters and hum only see published versions.").font(.letter(14))
                    }
                    .fixedSize()
                    if small { Spacer(minLength: 0) } else { BoxField(label: "Version note", text: $note, placeholder: "What changed (optional)", submit: publish) }
                    Button("Publish v\(record.nextVersion)", action: publish).buttonStyle(ComicButton(primary: true)).disabled(busy)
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
        guard Typing.shared.commitAll() else { store.notice = Typing.refusal; return }
        busy = true
        Task {
            let words = note.trimmingCharacters(in: .whitespaces)
            await store.publish(record.key, note: words.isEmpty ? nil : words)
            if store.error == nil { note = "" }
            busy = false
        }
    }
}

/// A published agent still has to be picked up by the roster before anything runs it.
struct RosterNotice: View {
    let store: RosterStore
    let roster: Record<Roster>
    /// The view's one pink button, unless something else has it.
    var primary = true
    @Environment(\.open) private var open
    @State private var busy = false

    var body: some View {
        let stale = store.stale(in: roster.id)
        if store.canWrite, !roster.archived, !stale.isEmpty {
            HStack(spacing: 18) {
                Text(words(stale)).font(.letter()).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                if roster.dirty {
                    // Publishing would also send out its other edits, so look at them first.
                    Button("Open \(roster.draft.name)") { open(roster.key) }.buttonStyle(ComicButton())
                } else {
                    Button("Publish \(roster.draft.name) v\(roster.nextVersion)") {
                        busy = true
                        Task { await store.publishStale(roster.id); busy = false }
                    }
                    .buttonStyle(ComicButton(primary: primary))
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
        return roster.dirty ? "\(start) It has other unpublished changes too, so check them before you publish it." : "\(start) Publish it to use the newer \(stale.count == 1 ? "version" : "versions")."
    }
}
