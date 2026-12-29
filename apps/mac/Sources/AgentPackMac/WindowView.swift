import AgentPackKit
import SwiftUI

/// The strip the window's own buttons sit in.
let titleBar: CGFloat = 32

struct WindowView: View {
    let store: RosterStore
    let nav: Navigator

    var body: some View {
        Group {
            switch store.phase {
            case .signedOut: SignInView(store: store)
            case .loading: Loading(store: store)
            case .ready:
                HStack(spacing: 0) {
                    Sidebar(store: store, nav: nav)
                    page.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top).id(nav.place)
                }
                .overlay(alignment: .bottomTrailing) { Notice(store: store) }
            }
        }
        .foregroundStyle(Ink.ink)
        .tint(Ink.ink)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Ink.stock)
        .ignoresSafeArea()
        .environment(\.colorScheme, .light)
        .environment(\.canWrite, store.canWrite)
        .environment(\.open, Opener(from: "window") { nav.open($0) })
        .onChange(of: store.phase, initial: true) { _, phase in
            switch phase {
            case .ready: nav.start()
            case .signedOut: nav.reset()
            case .loading: break
            }
        }
    }

    @ViewBuilder private var page: some View {
        switch nav.place {
        case nil: Color.clear
        case let .list(kind): ListPage(store: store, nav: nav, kind: kind)
        case let .record(key):
            switch key.kind {
            case .agents: if let agent = store.find(key.id, Agent.self) { AgentPage(store: store, agent: agent) } else { gone(key) }
            case .rosters: if let roster = store.find(key.id, Roster.self) { RosterPage(store: store, roster: roster) } else { gone(key) }
            case .skills: if let skill = store.find(key.id, Skill.self) { SkillPage(store: store, skill: skill) } else { gone(key) }
            case .context: if let doc = store.find(key.id, Doc.self) { DocPage(store: store, doc: doc) } else { gone(key) }
            case .tools: if let tool = store.find(key.id, Tool.self) { ToolPage(store: store, tool: tool) } else { gone(key) }
            case .models: if let model = store.find(key.id, Model.self) { ModelPage(store: store, model: model) } else { gone(key) }
            }
        }
    }

    private func gone(_ key: Key) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("There's no \(key.kind.noun) called \(key.id)").font(.title(24))
            Button("See all \(key.kind.title.lowercased())") { nav.go(.list(key.kind)) }.buttonStyle(ComicButton())
        }
        .padding(36)
        .padding(.top, titleBar)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct Loading: View {
    let store: RosterStore
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if let error = store.error {
                ErrorBox(message: error)
                HStack(spacing: 12) {
                    Button("Reload") { Task { await store.reload() } }.buttonStyle(ComicButton(primary: true))
                    Button("Use another server") { store.signOut() }.buttonStyle(ComicButton())
                }
            } else {
                Text("Opening your roster").font(.letter(18, 600))
            }
        }
        .frame(maxWidth: 510)
        .padding(36)
    }
}

// MARK: Sidebar

private struct Sidebar: View {
    let store: RosterStore
    let nav: Navigator

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("agent-pack").font(.title(24)).padding(.horizontal, 18).padding(.top, titleBar + 12).padding(.bottom, 24)
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    ForEach(store.rosters) { roster in
                        VStack(alignment: .leading, spacing: 0) {
                            NavRow(name: roster.draft.name, status: roster.status, on: nav.place == .record(roster.key)) { nav.open(roster.key) }
                            ForEach(roster.draft.members) { member in
                                if let agent = store.find(member.id, Agent.self), !agent.archived { cast(agent, first: isFirst(agent.id, roster.id)) }
                            }
                        }
                    }
                    let others = loose
                    if !others.isEmpty {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(store.rosters.isEmpty ? "Your agents" : "Not in a roster").font(.letter(14)).padding(.horizontal, 18).padding(.bottom, 6)
                            ForEach(others) { cast($0, first: true) }
                        }
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Browse all").font(.letter(14)).padding(.horizontal, 18).padding(.bottom, 6)
                        ForEach(Kind.allCases, id: \.self) { kind in
                            NavRow(name: kind.title, count: store.count(kind), on: nav.place == .list(kind)) { nav.go(.list(kind)) }
                        }
                    }
                }
                .padding(.bottom, 18)
            }
            Rule()
            VStack(alignment: .leading, spacing: 6) {
                if let me = store.me { Text(me.canWrite ? "Signed in as \(me.name)" : "Signed in as \(me.name), read only").font(.letter(14)) }
                Button("Sign out") { Typing.shared.commitAll(); Task { await store.finishSaving(); store.signOut() } }.buttonStyle(TextLink()).help("Also signs out the agent-pack command on this Mac")
            }
            .padding(18)
        }
        .frame(width: 261, alignment: .leading)
        .background(Ink.paper)
        .overlay(alignment: .trailing) { Ink.ink.frame(width: Ink.px) }
    }

    private var loose: [Record<Agent>] {
        let members = Set(store.rosters.flatMap { $0.draft.members.map(\.id) })
        return store.agents.filter { !members.contains($0.id) }
    }

    /// An agent in two rosters is listed twice; only one row is marked, so it's clear there's one page.
    private func isFirst(_ id: String, _ roster: String) -> Bool { store.rosters.first { $0.draft.members.contains { $0.id == id } }?.id == roster }

    private func cast(_ agent: Record<Agent>, first: Bool) -> some View {
        CastRow(agent: agent, on: first && nav.place == .record(agent.key)) { nav.open(agent.key) }
    }
}

/// A line of the sidebar that opens a page.
private struct NavRow: View {
    let name: String
    var status = Status.published
    var count: Int?
    let on: Bool
    let open: () -> Void
    @State private var pointed = false

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Text(name).font(.letter(16, 700)).lineLimit(1)
                Spacer(minLength: 0)
                if let count { Text("\(count)").font(.pixel) }
                if status != .published { StatusSquare(status: status) }
            }
            .foregroundStyle(on ? Ink.paper : Ink.ink)
            .padding(.leading, 18)
            .padding(.trailing, 15)
            .frame(height: 36)
            .background(on ? Ink.ink : pointed ? Ink.stock : Ink.paper)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .onHover { pointed = $0 }
        .accessibilityLabel(status == .published ? name : "\(name), \(status.label)")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

private struct CastRow: View {
    let agent: Record<Agent>
    let on: Bool
    let open: () -> Void
    @State private var pointed = false

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Portrait(id: agent.id)
                Text(agent.draft.name).font(.letter(16, 600)).lineLimit(1)
                Spacer(minLength: 0)
                if agent.status != .published { StatusSquare(status: agent.status) }
            }
            .foregroundStyle(on ? Ink.paper : Ink.ink)
            .padding(.leading, 18)
            .padding(.trailing, 15)
            .padding(.vertical, 3)
            .background(on ? Ink.ink : pointed ? Ink.stock : Ink.paper)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .onHover { pointed = $0 }
        .accessibilityLabel("\(agent.draft.name), \(agent.status.label)")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The mark without its word, where the row's tooltip and label carry it.
private struct StatusSquare: View {
    let status: Status
    var body: some View {
        ZStack { Ink.paper; if status == .draft { Dither(on: Ink.ink, off: Ink.yellow) } }
            .frame(width: 18, height: 18)
            .inked()
            .help(status.label)
    }
}

// MARK: Sign in

struct SignInView: View {
    let store: RosterStore
    @State private var url = "http://localhost:8790"
    @State private var token = ""
    @State private var problem: String?
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("agent-pack").font(.title(66)).fixedSize()
            HStack(spacing: 0) {
                ForEach(["planner", "builder", "reviewer", "researcher", "scribe", "orchestrator"], id: \.self) { id in
                    Sprite(id: id, scale: 3).frame(maxWidth: .infinity)
                }
            }
            .padding(.top, 24)
            VStack(alignment: .leading, spacing: 15) {
                if let problem = problem ?? store.error { ErrorBox(message: problem) }
                field("Server") { BoxField(label: "Server", text: $url, submit: signIn) }
                field("API key") { BoxField(label: "API key", text: $token, placeholder: "ap_…", secure: true, submit: signIn) }
                Text("The login is shared with the agent-pack command on this Mac.").font(.letter(14))
                Button("Sign in", action: signIn).buttonStyle(ComicButton(primary: true)).disabled(busy || token.isEmpty)
            }
            .padding(24)
            .box()
        }
        .frame(width: 510)
        .padding(36)
        .onAppear { if let saved = Connection.load() { url = saved.url } }
    }

    private func field(_ name: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(name).font(.letter(14, 700)).accessibilityHidden(true)
            content()
        }
    }

    private func signIn() {
        guard !busy, !token.isEmpty else { return }
        busy = true
        problem = nil
        Task {
            do {
                try await store.signIn(Connection(url: url.trimmingCharacters(in: .whitespacesAndNewlines), token: token.trimmingCharacters(in: .whitespacesAndNewlines)))
                token = ""
            } catch let error as ApiError where error.status == 401 {
                problem = "The server didn't accept that key. Check it, or create a new one."
            } catch is URLError {
                problem = "Can't reach that server. Check the address and that it's running."
            } catch { problem = error.localizedDescription }
            busy = false
        }
    }
}
