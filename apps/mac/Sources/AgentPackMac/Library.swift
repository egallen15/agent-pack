import AgentPackKit
import SwiftUI

// MARK: Lists

/// Everything of one kind. Agents get a comic page; the rest are plain rows.
struct ListPage: View {
    let store: RosterStore
    let nav: Navigator
    let kind: Kind

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                PageError(store: store)
                VStack(alignment: .leading, spacing: 6) {
                    Text(kind.title).font(.title(48)).accessibilityAddTraits(.isHeader)
                    Text(intro).font(.letter()).fixedSize(horizontal: false, vertical: true).frame(maxWidth: 630, alignment: .leading)
                }
                if store.canWrite {
                    if nav.creating == kind { NewRecord(store: store, nav: nav, kind: kind) }
                    else { Button("New \(kind.noun)") { nav.create(kind) }.buttonStyle(ComicButton(primary: true)) }
                }
                switch kind {
                case .rosters: rows(Roster.self)
                case .agents: cast
                case .skills: rows(Skill.self)
                case .context: rows(Doc.self)
                case .tools: rows(Tool.self)
                case .models: rows(Model.self)
                }
            }
            .frame(maxWidth: 1180, alignment: .leading)
            .padding(.horizontal, 36)
            .padding(.top, titleBar + 12)
            .padding(.bottom, 60)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var intro: String {
        switch kind {
        case .rosters: "A team is a set of agents you can hand to hum or write into a repo. Publishing one fixes the exact version of each agent it runs."
        case .agents: "Every agent answers one question and carries a loadout: the skills, docs, tools and models it works with."
        case .skills: "Instructions an agent follows for one kind of task. Each is a SKILL.md."
        case .context: "Docs agents read before they work: the project, decisions, rules, design."
        case .tools: "MCP servers and commands agents can call. Secrets stay with whoever runs the agent; only their names are kept here."
        case .models: "Your own notes on models: strengths, prices and hum aliases. Agents can already use any well-known model without adding it here. Add local models and the ones you want at the top of the list."
        }
    }

    @ViewBuilder private var cast: some View {
        if store.agents.isEmpty { empty } else { ComicPage { ForEach(store.agents) { AgentPanel(store: store, id: $0.id) } } }
        archived(Agent.self)
    }

    @ViewBuilder private func rows<D: Draft>(_: D.Type) -> some View {
        let records = store.list(D.self)
        if records.isEmpty { empty } else { RecordRows(store: store, records: records) }
        archived(D.self)
    }

    @ViewBuilder private func archived<D: Draft>(_: D.Type) -> some View {
        let old = store.list(D.self, archived: true)
        if !old.isEmpty { Section("Archived") { RecordRows(store: store, records: old) } }
    }

    private var empty: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("No \(kind.noun)s yet").font(.title(24))
            Text(kind == .models ? "You don't need any to get started: agents choose from a list of well-known models. Add one here to give it strengths, notes or a hum alias."
                : store.canWrite ? "Create one above, or import the core team on the server, then reload." : "Someone with a key that can write has to add the first one.")
                .font(.letter()).fixedSize(horizontal: false, vertical: true)
            if kind != .models, store.canWrite {
                Text("npm run admin -w @agent-pack/server -- import-packs --publish").font(.code).textSelection(.enabled).padding(.horizontal, 15).padding(.vertical, 12).box().padding(.top, 9)
            }
        }
        .padding(24)
        .frame(maxWidth: 630, alignment: .leading)
        .dashed()
    }
}

private struct RecordRows<D: Draft>: View {
    let store: RosterStore
    let records: [Record<D>]
    @Environment(\.open) private var open

    var body: some View {
        VStack(spacing: 0) {
            ForEach(records) { record in
                if record.id != records.first?.id { Rule() }
                Button { open(record.key) } label: { Row(record: record) }.buttonStyle(.plain)
            }
        }
        .box()
    }

    private struct Row: View {
        let record: Record<D>
        @Environment(\.isFocused) private var focused
        @State private var pointed = false

        var body: some View {
            HStack(spacing: 18) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(record.draft.name).font(.title(18)).underline(pointed)
                    Text(record.id).font(.pixel).foregroundStyle(Ink.soft)
                }
                .frame(width: 240, alignment: .leading)
                VStack(alignment: .leading, spacing: 6) {
                    if let model = record.draft as? Model { Text(model.ref).font(.pixel) }
                    else if !record.draft.summary.isEmpty { Text(record.draft.summary).font(.letter()).lineLimit(2) }
                    if let roster = record.draft as? Roster, !roster.members.isEmpty {
                        Flow(gap: 6) { ForEach(roster.members) { Sprite(id: $0.id, scale: 3) } }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Text(record.latestVersion.map { "v\($0)" } ?? "").font(.pixel)
                StatusMark(status: record.status).frame(width: 156, alignment: .leading)
            }
            .multilineTextAlignment(.leading)
            .foregroundStyle(Ink.ink)
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
            .contentShape(.rect)
            .focusRing(focused)
            .onHover { pointed = $0 }
        }
    }
}

/// Asks only for an id; everything else is filled in on the page it opens.
private struct NewRecord: View {
    let store: RosterStore
    let nav: Navigator
    let kind: Kind
    @State private var id = ""
    @State private var problem: String?
    @State private var busy = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                BoxField(label: "Id for the new \(kind.noun)", text: $id, placeholder: "An id, for example \(example)", submit: create).focused($focused).frame(width: 390)
                Button("Create \(kind.noun)", action: create).buttonStyle(ComicButton(primary: true)).disabled(busy || id.isEmpty)
                Button("Cancel") { nav.creating = nil }.buttonStyle(ComicButton())
            }
            if let problem { ErrorBox(message: problem).frame(maxWidth: 630) }
        }
        .task { focused = true }
        .onExitCommand { nav.creating = nil }
        .onChange(of: id) { problem = nil }
    }

    private var example: String {
        switch kind {
        case .agents: "ux-designer"
        case .rosters: "product-team"
        default: "my-\(kind.noun)"
        }
    }

    private func create() {
        guard !busy, !id.isEmpty else { return }
        busy = true
        Task {
            let key = Key(kind, id.trimmingCharacters(in: .whitespaces))
            do {
                try await store.create(key)
                nav.open(key)
            } catch is URLError {
                problem = "Can't reach the server. Check that it's running, then try again."
            } catch { problem = error.localizedDescription }
            busy = false
        }
    }
}

// MARK: Pages

/// A skill and a doc: when it matters, then the words themselves.
struct SkillPage: View {
    let store: RosterStore
    let skill: Record<Skill>
    var body: some View {
        RecordPage(store: store, record: skill) { _ in
            LabelledField(label: "When to use it", value: skill.draft.summary, placeholder: "A sentence or two an agent reads to decide whether this skill fits.") { text in store.edit(skill) { $0.summary = text } }
            Labelled("SKILL.md") { LongField(label: "SKILL.md", value: skill.draft.body, minHeight: 330) { text in store.edit(skill) { $0.body = text } } }
            if !skill.draft.files.isEmpty {
                Labelled("Ships with") { Text(skill.draft.files.joined(separator: "\n")).font(.pixel).textSelection(.enabled) }
            }
            Section("Equipped by") { UsedBy(store: store, key: skill.key, none: "No agents use this yet.") }
        }
    }
}

struct DocPage: View {
    let store: RosterStore
    let doc: Record<Doc>
    var body: some View {
        RecordPage(store: store, record: doc) { width in
            Labelled("About") {
                Flow(gap: 6) {
                    ForEach(Doc.topics, id: \.self) { topic in ChoiceSquare(name: topic.capitalized, on: topic == doc.draft.topic) { store.edit(doc) { $0.topic = topic } } }
                }
            }
            Pair(width: width) {
                LabelledField(label: "What it's for", value: doc.draft.summary) { text in store.edit(doc) { $0.summary = text } }
                LabelledField(label: "File name in a repo", value: doc.draft.text("fileName"), placeholder: "PROJECT.md") { text in store.edit(doc) { $0.set("fileName", optional: text) } }
            }
            Labelled("Contents") { LongField(label: "Contents", value: doc.draft.body, minHeight: 330) { text in store.edit(doc) { $0.body = text } } }
            Section("Equipped by") { UsedBy(store: store, key: doc.key, none: "No agents use this yet.") }
        }
    }
}

struct ToolPage: View {
    let store: RosterStore
    let tool: Record<Tool>
    var body: some View {
        RecordPage(store: store, record: tool) { _ in
            Labelled("Kind") {
                HStack(spacing: -Ink.px) {
                    ForEach(Tool.Form.allCases, id: \.self) { form in ChoiceSquare(name: form.label, on: form == tool.draft.form) { store.edit(tool) { $0.form = form } } }
                }
            }
            LabelledField(label: "What it does", value: tool.draft.summary) { text in store.edit(tool) { $0.summary = text } }
            Labelled("Configuration, as JSON") {
                LongField(label: "Configuration, as JSON", value: tool.draft.config.pretty, minHeight: 150, check: { JSONValue.object(from: $0) == nil ? "Not saved: this isn't a valid JSON object. Look for a missing quote, comma or bracket." : nil },
                          tidy: { JSONValue.object(from: $0)?.pretty ?? $0 }) { text in
                    guard let config = JSONValue.object(from: text) else { return }
                    store.edit(tool) { $0.config = config }
                }
            }
            Panel(title: "Secrets it needs", hint: "Names only. The values stay with whoever runs the agent.") {
                WordList(words: tool.draft[words: "env"], adding: "Add a name, for example LINEAR_API_KEY", check: { Tool.isEnvName($0) ? nil : "Use capital letters, numbers and underscores, for example LINEAR_API_KEY. Never paste the secret itself." }) { change in store.edit(tool) { change(&$0[words: "env"]) } }
            }
            Section("Equipped by") { UsedBy(store: store, key: tool.key, none: "No agents use this yet.") }
        }
    }
}

struct ModelPage: View {
    let store: RosterStore
    let model: Record<Model>
    var body: some View {
        RecordPage(store: store, record: model) { width in
            LabelledField(label: "Model ref", value: model.draft.ref, placeholder: "anthropic:claude-sonnet-5-5", required: true, check: { Model.isRef($0) ? nil : "Model refs look like provider:model, for example ollama:qwen3-coder:30b." }) { text in store.edit(model) { $0.ref = text } }
            Pair(width: width) {
                number("Context window, in tokens", "contextTokens", whole: true)
                LabelledField(label: "hum alias", value: model.draft.text("humAlias"), placeholder: "local.coder") { text in store.edit(model) { $0.set("humAlias", optional: text) } }
            }
            Pair(width: width) {
                number("Input price, in dollars per million tokens", "inputPricePerMTok", whole: false)
                number("Output price, in dollars per million tokens", "outputPricePerMTok", whole: false)
            }
            Panel(title: "Good at") {
                WordList(words: model.draft[words: "strengths"], adding: "Add a strength") { change in store.edit(model) { change(&$0[words: "strengths"]) } }
            }
            Labelled("Notes") { LongField(label: "Notes", value: model.draft.text("notes"), minHeight: 120) { text in store.edit(model) { $0.set("notes", optional: text) } } }
            Section("Used by") { UsedBy(store: store, key: model.key, none: "No agents use this yet.") }
        }
    }

    private func number(_ label: String, _ key: String, whole: Bool) -> some View {
        func parse(_ text: String) -> JSONValue? { Model.parse(whole ? text.filter { $0 != "," && $0 != " " } : text, whole: whole) }
        return LabelledField(label: label, value: model.draft.number(key), check: { text in
            text.isEmpty || parse(text) != nil ? nil : whole ? "Use a whole number, for example 200000." : "Use a number, for example 2.50."
        }) { text in store.edit(model) { $0.json[key] = text.isEmpty ? nil : parse(text) } }
    }
}
