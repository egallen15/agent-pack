import AgentPackKit
import SwiftUI

/// The strip the window's own buttons sit in.
let titleBar: CGFloat = 32

struct WindowView: View {
    let store: RosterStore

    var body: some View {
        Group {
            switch store.phase {
            case .signedOut: SignInView(store: store)
            case .loading: Loading(store: store)
            case .ready:
                HStack(spacing: 0) {
                    Sidebar(store: store)
                    if let agent = store.agent { AgentPage(store: store, agent: agent).id(agent.id) } else { NoAgents(store: store) }
                }
            }
        }
        .foregroundStyle(Ink.ink)
        .tint(Ink.ink)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Ink.stock)
        .ignoresSafeArea()
        .environment(\.colorScheme, .light)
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

private struct NoAgents: View {
    let store: RosterStore
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("No agents yet").font(.title(24))
            Text("Create one in the web app, or import the core team, then reload.").font(.letter())
            HStack(spacing: 12) {
                if let url = webPage(store, "agents") { Link("Open the web app", destination: url).buttonStyle(ComicButton(primary: true)) }
                Button("Reload") { Task { await store.reload() } }.buttonStyle(ComicButton())
            }
        }
        .padding(36)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: Sidebar

private struct Sidebar: View {
    let store: RosterStore

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("agent-pack").font(.title(24)).padding(.horizontal, 18).padding(.top, titleBar + 12).padding(.bottom, 24)
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    ForEach(store.rosters) { roster in
                        VStack(alignment: .leading, spacing: 0) {
                            Text(roster.draft.name).font(.letter(14)).padding(.horizontal, 18).padding(.bottom, 6)
                            ForEach(roster.draft.members) { row($0.id, in: roster.id) }
                        }
                    }
                    let others = loose
                    if !others.isEmpty {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(store.rosters.isEmpty ? "Agents" : "Not in a roster").font(.letter(14)).padding(.horizontal, 18).padding(.bottom, 6)
                            ForEach(others) { row($0.id, in: nil) }
                        }
                    }
                }
            }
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

    @ViewBuilder private func row(_ id: String, in roster: String?) -> some View {
        if let agent = store.agents.first(where: { $0.id == id }) {
            let on = store.agentId == id && (roster == nil || store.rosterId == roster)
            CastRow(agent: agent, on: on) {
                Typing.shared.commitAll()
                store.agentId = id
                if let roster { store.rosterId = roster }
                Task { await store.loadDetails() }
            }
        }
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
                Sprite(id: agent.id, scale: 3)
                    .padding(.top, 6)
                    .padding(.horizontal, 3)
                    .background(Ink.color(Cast.shared.look(of: agent.id).stage))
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

// MARK: Agent

private struct AgentPage: View {
    let store: RosterStore
    let agent: Record<Agent>
    @State private var equipping: Equipping?
    @State private var width: CGFloat = 0

    var body: some View {
        VStack(spacing: 0) {
            // Yellow or mint right up to the top of the window.
            (store.canWrite && agent.status != .published ? Ink.yellow : Ink.stock).frame(height: titleBar - 12)
            PublishBar(store: store, agent: agent)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let error = store.error { ErrorBox(message: error) { store.error = nil } }
                    masthead.padding(.bottom, 12)
                    if let roster = store.roster { RosterNotice(store: store, agent: agent, roster: roster) }
                    CharacterView(store: store, agent: agent, width: width) { equipping = $0 }
                    panel("Skills", "What it knows how to do.") { CarriedList(store: store, agent: agent, slot: .skills) { equipping = $0 } }
                    let side = width >= 860 ? AnyLayout(HStackLayout(alignment: .top, spacing: 12)) : AnyLayout(VStackLayout(spacing: 12))
                    side {
                        panel("Models", "Tried in order, cheapest first. The next one takes over when a task needs more.") {
                            ModelLadder(store: store, agent: agent) { equipping = $0 }
                            effort.padding(.top, 12)
                        }
                        panel("Context", "Docs it reads before working.") { CarriedList(store: store, agent: agent, slot: .context) { equipping = $0 } }
                    }
                    if let url = webPage(store, "agents", agent.id) {
                        HStack(spacing: 12) {
                            Text("Scope, handoffs, instructions and history are in the web app for now.").font(.letter())
                            Link("Open \(agent.draft.name)", destination: url).buttonStyle(ComicButton(small: true))
                        }
                        .padding(.top, 12)
                    }
                }
                .frame(maxWidth: 1180, alignment: .leading)
                .onGeometryChange(for: CGFloat.self, of: \.size.width) { width = $0 }
                .padding(.horizontal, 36)
                .padding(.top, 24)
                .padding(.bottom, 60)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .overlay(alignment: .top) {
            if let equipping {
                EquipChooser(store: store, agent: agent, equipping: equipping) { self.equipping = nil }
                    .frame(maxWidth: 624)
                    .padding(.top, 96)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .background { Color.clear.contentShape(.rect).onTapGesture { self.equipping = nil } }
            }
        }
    }

    private var masthead: some View {
        HStack(alignment: .top, spacing: 24) {
            VStack(spacing: 0) {
                Text(agent.latestVersion.map { "v\($0)" } ?? "new").font(.pixelBig)
                if let date = store.publishedOn[agent.id] { Text(date, format: .dateTime.day().month()).font(.letter(14)) }
            }
            .padding(.horizontal, 12)
            .frame(minWidth: 93, minHeight: 84)
            .box()
            VStack(alignment: .leading, spacing: 6) {
                InlineField(label: "Agent name", value: agent.draft.name, font: .title(48), required: true) { text in store.edit(agent.id) { $0.name = text } }
                    .disabled(!store.canWrite)
                HStack(spacing: 18) {
                    Text(agent.id).font(.pixel).textSelection(.enabled)
                    StatusMark(status: agent.status)
                }
            }
        }
    }

    private var effort: some View {
        HStack(spacing: 6) {
            Text("Effort").font(.letter(16, 600)).padding(.trailing, 6)
            Choices(options: [nil] + Agent.efforts.map(Optional.some), chosen: agent.draft.effort) { value in store.edit(agent.id) { $0.effort = value } }
                .disabled(!store.canWrite)
        }
    }

    private func panel(_ title: String, _ hint: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.title(18))
            Text(hint).font(.letter(14)).fixedSize(horizontal: false, vertical: true).padding(.top, 3).padding(.bottom, 12)
            content()
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .box()
    }
}

/// A row of joined squares with one filled in.
private struct Choices: View {
    let options: [String?]
    let chosen: String?
    let choose: (String?) -> Void

    var body: some View {
        HStack(spacing: -Ink.px) {
            ForEach(options, id: \.self) { option in
                Button { choose(option) } label: {
                    Text(option?.capitalized ?? "Default")
                        .font(.letter(14, 700))
                        .fixedSize()
                        .foregroundStyle(option == chosen ? Ink.paper : Ink.ink)
                        .padding(.horizontal, 9)
                        .frame(height: 33)
                        .background(option == chosen ? Ink.ink : Ink.paper)
                        .inked()
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(option == chosen ? .isSelected : [])
            }
        }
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
