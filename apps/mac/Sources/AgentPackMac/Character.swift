import AgentPackKit
import SwiftUI

/// What a chooser is open for.
enum Equipping: Equatable {
    case slot(Slot), model, handoff
}

/// The agent like a game's character view: itself in the middle, talking, with its tools as gear down both sides.
/// The window shows it whole; the menu shows it small.
struct CharacterView: View {
    let store: RosterStore
    let agent: Record<Agent>
    let width: CGFloat
    var small = false
    let equip: (Equipping) -> Void
    @Environment(\.open) private var open

    private var stage: Color { Ink.color(Cast.shared.look(of: agent.id).stage) }
    private var slot: CGFloat { small ? 66 : 84 }
    /// Room for the model and stats on either side of the figure.
    private var wide: Bool { width >= 860 }

    var body: some View {
        HStack(alignment: .center, spacing: small ? 9 : 18) {
            gear(side: 0)
            VStack(spacing: 0) {
                Balloon {
                    InlineField(label: "Mission: the one question this agent answers", value: agent.draft.mission, placeholder: "What one question does this agent answer?",
                                font: .letter(small ? 18 : width > 1000 ? 28 : 24, 700)) { text in store.edit(agent) { $0.mission = text } }
                }
                .frame(maxWidth: 570)
                .padding(.bottom, small ? 9 : 18)
                Spacer(minLength: 0)
                HStack(alignment: .center, spacing: 18) {
                    if wide { firstModel.frame(maxWidth: .infinity, alignment: .trailing) }
                    Sprite(id: agent.id, scale: small ? 9 : 18).modifier(Hopping())
                    if wide { stats.frame(maxWidth: .infinity, alignment: .leading) }
                }
                InlineField(label: "Role", value: agent.draft.role, placeholder: store.canWrite ? "Add a role" : "No role", font: .title(18), alignment: .center) { text in store.edit(agent) { $0.role = text } }
                    .padding(.horizontal, 15)
                    .padding(.vertical, 9)
                    .box()
                if !wide, !small {
                    HStack(alignment: .top, spacing: 12) { firstModel.frame(maxWidth: .infinity, alignment: .leading); stats }.padding(.top, 12)
                }
            }
            gear(side: 1)
        }
        .padding(small ? 12 : 24)
        .background(stage)
        .inked()
    }

    // MARK: Beside the figure

    private var firstModel: some View {
        let models = agent.draft.models
        return VStack(alignment: .leading, spacing: 3) {
            Text("Runs").font(.title(18))
            if let first = models.first {
                if let known = store.model(first)?.name { Text(known).font(.letter(16, 600)) } else { Text(first).font(.pixel) }
                if models.count > 1 { Text("then \(count(models.count - 1, "more model"))").font(.letter(14)) }
            } else {
                Text("Harness default").font(.letter(16, 600))
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .box()
    }

    private var stats: some View {
        let d = agent.draft
        var lines = [("Skills", "\(d.carried(.skills).count)"), ("Docs", "\(d.carried(.context).count)"), ("Tools", "\(d.carried(.tools).count)"), ("Models", "\(d.models.count)")]
        if let tokens = d.models.first.flatMap({ store.model($0)?.contextTokens }) { lines.append(("Context", short(tokens))) }
        lines.append(("Effort", d.effort ?? "default"))
        return Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 3) {
            ForEach(lines, id: \.0) { name, value in
                GridRow {
                    Text(name).font(.letter(16, 600))
                    Text(value).font(.pixel).gridColumnAlignment(.trailing)
                }
            }
        }
        .fixedSize()
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .box()
    }

    // MARK: Gear

    /// Tools alternate between the sides, and there's always an empty slot to equip into.
    private func gear(side: Int) -> some View {
        let tools = agent.draft.carried(.tools)
        let rows = max(small ? 2 : 3, Int((Double(tools.count + 1) / 2).rounded(.up)))
        return VStack(spacing: 6) {
            ForEach(0 ..< rows, id: \.self) { row in
                let i = row * 2 + side
                VStack(spacing: 3) {
                    if tools.indices.contains(i) { filled(tools[i]) } else { empty(next: i == tools.count) }
                }
                .frame(width: slot + 12)
                .frame(minHeight: slot + 45, alignment: .top)
            }
        }
    }

    @ViewBuilder private func filled(_ carried: Carried) -> some View {
        let tool = store.find(carried.id, Tool.self)?.draft
        let name = tool?.name ?? carried.id
        Button { open(Key(.tools, carried.id)) } label: { FilledSlot(item: tool.map { $0.form == .builtin ? "tool" : $0.form.rawValue } ?? "tool", size: slot) }
            .buttonStyle(.plain)
            .help(tool.map { $0.summary.isEmpty ? "Open \(name)" : $0.summary } ?? "")
            .accessibilityLabel("\(name), \(tool?.form.label ?? "tool")")
            .overlay(alignment: .topTrailing) {
                if store.canWrite {
                    IconButton(mark: .remove, label: "Unequip \(name)", boxed: true) { store.edit(agent) { $0.unequip(carried.id, from: .tools) } }.offset(x: small ? 12 : 6, y: small ? -12 : -6)
                }
            }
        VStack(spacing: 0) {
            Text(name).font(.letter(14, 700))
            if let version = carried.version { Text("Pinned to v\(version)").font(.letter(14)) }
            if !carried.allow.isEmpty { Text(count(carried.allow.count, "action")).font(.letter(14)).help(carried.allow.joined(separator: ", ")) }
        }
        .multilineTextAlignment(.center)
        .lineLimit(3)
    }

    @ViewBuilder private func empty(next: Bool) -> some View {
        if store.canWrite {
            Button { equip(.slot(.tools)) } label: { EmptySlot(size: slot) }
                .buttonStyle(.plain)
                .accessibilityLabel("Equip a tool")
                .accessibilityHidden(!next)
            if next { Text("Equip a tool").font(.letter(14, 700)).multilineTextAlignment(.center).accessibilityHidden(true) }
        } else {
            Color.clear.frame(width: slot, height: slot).dashed()
        }
    }
}

private struct FilledSlot: View {
    let item: String
    let size: CGFloat
    @Environment(\.isFocused) private var focused
    var body: some View { Item(name: item, scale: 6).frame(width: size, height: size).box().contentShape(.rect).focusRing(focused) }
}

private struct EmptySlot: View {
    let size: CGFloat
    @Environment(\.isFocused) private var focused
    @State private var pointed = false
    var body: some View {
        Group {
            if pointed { Ink.paper.inked() } else { Color.clear.dashed() }
        }
        .frame(width: size, height: size)
        .contentShape(.rect)
        .focusRing(focused)
        .onHover { pointed = $0 }
    }
}

// MARK: Lists of what it carries

/// Skills or docs, one to a row.
struct CarriedList: View {
    let store: RosterStore
    let agent: Record<Agent>
    let slot: Slot
    var details = true
    let equip: (Equipping) -> Void
    @Environment(\.open) private var open

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(agent.draft.carried(slot)) { carried in
                let key = Key(slot.kind, carried.id), name = store.name(key)
                HStack(alignment: .center, spacing: 12) {
                    Item(name: slot == .skills ? "skill" : "context").frame(width: 36, height: 36).box()
                    VStack(alignment: .leading, spacing: 0) {
                        Button(name) { open(key) }.buttonStyle(NameLink())
                        if details, let words = detail(carried) { Text(words).font(.letter(14)).lineLimit(2).help(words) }
                    }
                    Spacer(minLength: 0)
                    if store.canWrite {
                        IconButton(mark: .remove, label: "Unequip \(name)") { store.edit(agent) { $0.unequip(carried.id, from: slot) } }
                    }
                }
            }
            if store.canWrite {
                HStack(spacing: 12) {
                    Color.clear.frame(width: 36, height: 36).dashed().accessibilityHidden(true)
                    Button("Equip a \(slot.noun)") { equip(.slot(slot)) }.buttonStyle(ComicButton(small: true))
                }
            } else if agent.draft.carried(slot).isEmpty {
                Text("No \(slot.noun)s equipped.").font(.letter())
            }
        }
    }

    private func detail(_ carried: Carried) -> String? {
        var words = slot == .skills ? store.find(carried.id, Skill.self)?.draft.summary ?? "" : store.find(carried.id, Doc.self)?.draft.summary ?? ""
        if let version = carried.version { words = "Pinned to v\(version). " + words }
        return words.isEmpty ? nil : words
    }
}

/// Models in the order they're tried.
struct ModelLadder: View {
    let store: RosterStore
    let agent: Record<Agent>
    let equip: (Equipping) -> Void

    var body: some View {
        let models = agent.draft.models
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(models.enumerated()), id: \.element) { i, ref in
                HStack(spacing: 12) {
                    Text("\(i + 1)").font(.pixel).frame(width: 36, height: 36).box()
                    VStack(alignment: .leading, spacing: 0) {
                        if let known = store.model(ref) {
                            Text(known.name).font(.letter(16, 600))
                            if let tokens = known.contextTokens { Text("\(short(tokens)) context").font(.letter(14)) }
                        } else {
                            Text(ref).font(.pixel).fixedSize(horizontal: false, vertical: true)
                        }
                        if let warning = store.modelWarning(ref) { Text(warning).font(.letter(14, 600)).fixedSize(horizontal: false, vertical: true) }
                    }
                    .help(ref)
                    Spacer(minLength: 0)
                    if store.canWrite {
                        HStack(spacing: 0) {
                            IconButton(mark: .earlier, label: "Try \(ref) earlier") { store.edit(agent) { $0.move(model: ref, by: -1) } }.disabled(i == 0)
                            IconButton(mark: .later, label: "Try \(ref) later") { store.edit(agent) { $0.move(model: ref, by: 1) } }.disabled(i == models.count - 1)
                            IconButton(mark: .remove, label: "Remove \(ref)") { store.edit(agent) { $0.models.removeAll { $0 == ref } } }
                        }
                    }
                }
            }
            if models.isEmpty { Text("No models yet. Harnesses will use their default.").font(.letter()).fixedSize(horizontal: false, vertical: true) }
            if store.canWrite { Button("Add a model") { equip(.model) }.buttonStyle(ComicButton(small: true)).padding(.top, 3) }
        }
    }
}

/// The chooser for whichever thing is being equipped.
struct EquipChooser: View {
    let store: RosterStore
    let agent: Record<Agent>
    let equipping: Equipping
    let close: () -> Void

    var body: some View {
        switch equipping {
        case let .slot(slot):
            Chooser(title: "Equip a \(slot.noun)", choices: choices(slot), pick: { id in
                store.edit(agent) { $0.equip(id, in: slot) }
                close()
            }, close: close)
        case .model:
            let have = agent.draft.models
            Chooser(title: "Search models, or type a ref", choices: store.modelChoices(without: have).map {
                Choice(id: $0.ref, name: $0.name, detail: detail($0))
            }, typed: { text in
                have.contains(text) ? "Already on the ladder." : Model.isRef(text) ? nil : "Model refs look like provider:model, for example ollama:qwen3-coder:30b."
            }, typedNote: store.typedModelNote, pick: { ref in
                store.edit(agent) { if !$0.models.contains(ref) { $0.models.append(ref) } }
                close()
            }, close: close)
        case .handoff:
            let have = Set(agent.draft[words: "handsOffTo"].items + [agent.id])
            Chooser(title: "Hand off to which agent?", choices: store.agents.filter { !have.contains($0.id) }.map { Choice(id: $0.id, name: $0.draft.name, detail: $0.draft.role, sprite: $0.id) },
                    none: "It already hands off to every other agent.", pick: { id in
                        store.edit(agent) { $0[words: "handsOffTo"].add(id) }
                        close()
                    }, close: close)
        }
    }

    /// The ref, since that's what gets saved, then what it holds and costs.
    private func detail(_ model: ModelFacts) -> String {
        var parts = [model.ref]
        if let tokens = model.contextTokens { parts.append("\(short(tokens)) context") }
        if let input = model.inputPrice, let output = model.outputPrice { parts.append("\(dollars(input)) in, \(dollars(output)) out per million tokens") }
        return (parts + model.strengths).joined(separator: ", ")
    }

    private func choices(_ slot: Slot) -> [Choice] {
        switch slot {
        case .skills: choices(store.list(Skill.self), slot)
        case .context: choices(store.list(Doc.self), slot)
        case .tools: choices(store.list(Tool.self), slot)
        }
    }

    private func choices<D: Draft>(_ records: [Record<D>], _ slot: Slot) -> [Choice] {
        let have = Set(agent.draft.carried(slot).map(\.id))
        return records.filter { !have.contains($0.id) }.map {
            Choice(id: $0.id, name: $0.draft.name, detail: $0.latestVersion == nil ? "Never published: publish it before this agent" : $0.draft.summary.isEmpty ? nil : $0.draft.summary)
        }
    }
}

func count(_ n: Int, _ noun: String) -> String { "\(n) \(noun)\(n == 1 ? "" : "s")" }
func dollars(_ n: Double) -> String { "$" + n.formatted(.number.precision(.fractionLength(n >= 1 && n == n.rounded() ? 0 : 2)).grouping(.never)) }
func short(_ tokens: Int) -> String {
    tokens >= 1_000_000 ? "\((Double(tokens) / 1_000_000).formatted(.number.precision(.fractionLength(0 ... 1))))M" : "\((Double(tokens) / 1000).formatted(.number.precision(.fractionLength(0))))k"
}
