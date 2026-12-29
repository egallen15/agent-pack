import SwiftUI

/// Text being typed that hasn't been saved. A click on a Mac button doesn't take focus from a field, so whatever
/// publishes or leaves the page saves these first.
@MainActor
final class Typing {
    static let shared = Typing()
    private var commits: [UUID: () -> Void] = [:]
    func began(_ id: UUID, commit: @escaping () -> Void) { commits[id] = commit }
    func ended(_ id: UUID) { commits[id] = nil }
    func commitAll() { for commit in commits.values { commit() } }
}

/// Reads as text until you point at it. Saves when you leave it or press Return; Escape puts it back.
struct InlineField: View {
    let label: String
    let value: String
    var placeholder = ""
    let font: Font
    var required = false
    var alignment = TextAlignment.leading
    let save: (String) -> Void

    @Environment(\.isEnabled) private var enabled
    @FocusState private var focused: Bool
    @State private var text = ""
    @State private var pointed = false
    @State private var id = UUID()

    var body: some View {
        if enabled {
            field
        } else {
            // A disabled field greys its words, and these are still there to be read.
            Text(value.isEmpty ? placeholder : value)
                .font(font)
                .foregroundStyle(value.isEmpty ? Ink.soft : Ink.ink)
                .multilineTextAlignment(alignment)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: alignment == .center ? .center : .leading)
        }
    }

    private var field: some View {
        TextField("", text: $text, axis: .vertical)
            .textFieldStyle(.plain)
            .labelsHidden()
            .background(alignment: alignment == .center ? .center : .topLeading) { Hint(text: placeholder, shown: text.isEmpty) }
            .font(font)
            .foregroundStyle(Ink.ink)
            .multilineTextAlignment(alignment)
            .focused($focused)
            .background(alignment: .bottom) {
                if focused || (pointed && enabled) { Ink.ink.frame(height: Ink.px).offset(y: Ink.px) }
            }
            .onHover { pointed = $0 }
            .onAppear { text = value }
            .onChange(of: value) { if !focused { text = value } }
            .onChange(of: text) {
                if text != value { Typing.shared.began(id, commit: commit) } else { Typing.shared.ended(id) }
            }
            .onChange(of: focused) { if !focused { commit() } }
            .onSubmit { focused = false }
            .onExitCommand { text = value; focused = false }
            .onDisappear(perform: commit)
            .accessibilityLabel(label)
    }

    private func commit() {
        Typing.shared.ended(id)
        // One line each: a pasted line break becomes a space.
        let clean = text.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespaces)
        if clean == value || (required && clean.isEmpty) { text = value } else { save(clean) }
    }
}

/// Placeholder text. The system's own is too pale to read.
private struct Hint: View {
    let text: String
    let shown: Bool
    var body: some View { if shown { Text(text).foregroundStyle(Ink.soft).allowsHitTesting(false).accessibilityHidden(true) } }
}

struct BoxField: View {
    let label: String
    @Binding var text: String
    var placeholder = ""
    var secure = false
    var submit: () -> Void = {}
    @FocusState private var focused: Bool

    var body: some View {
        Group {
            if secure { SecureField("", text: $text) } else { TextField("", text: $text) }
        }
        .textFieldStyle(.plain)
        .labelsHidden()
        .background(alignment: .leading) { Hint(text: placeholder, shown: text.isEmpty) }
        .font(.letter())
        .foregroundStyle(Ink.ink)
        .focused($focused)
        .onSubmit(submit)
        .padding(.horizontal, 12)
        .frame(minHeight: 42)
        .box()
        .focusRing(focused)
        .accessibilityLabel(label)
    }
}

// MARK: Picker

struct Choice: Identifiable {
    let id: String
    let name: String
    var detail: String?
}

/// Lies over the page like an inset panel: a gutter around it, not a shadow under it.
struct Chooser: View {
    let title: String
    let choices: [Choice]
    /// Lets something outside the list be typed. Returns what's wrong with it, or nil.
    var typed: ((String) -> String?)?
    let pick: (String) -> Void
    let close: () -> Void

    @State private var query = ""
    @State private var at = 0
    @FocusState private var focused: Bool

    private var matches: [Choice] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return choices }
        var found = choices.filter { $0.name.localizedCaseInsensitiveContains(q) || $0.id.localizedCaseInsensitiveContains(q) }
        if let typed, typed(q) == nil, !found.contains(where: { $0.id == q }) { found.append(Choice(id: q, name: "Use \(q)")) }
        return found
    }

    var body: some View {
        let matches = matches
        VStack(spacing: 0) {
            HStack {
                TextField("", text: $query)
                    .textFieldStyle(.plain)
                    .accessibilityLabel(title)
                    .background(alignment: .leading) { Hint(text: title, shown: query.isEmpty) }
                    .font(.letter(18, 600))
                    .foregroundStyle(Ink.ink)
                    .focused($focused)
                    .onSubmit { if matches.indices.contains(at) { pick(matches[at].id) } }
                    .onKeyPress(.downArrow) { at = min(at + 1, matches.count - 1); return .handled }
                    .onKeyPress(.upArrow) { at = max(at - 1, 0); return .handled }
                    .onExitCommand(perform: close)
                IconButton(mark: .remove, label: "Close", action: close)
            }
            .padding(.horizontal, 15)
            .frame(height: 57)
            Rule()
            if matches.isEmpty {
                Text(empty).font(.letter()).fixedSize(horizontal: false, vertical: true).padding(18).frame(maxWidth: .infinity, alignment: .leading)
            } else {
                ScrollViewReader { scroll in
                    ScrollView {
                        VStack(spacing: 0) {
                            ForEach(Array(matches.enumerated()), id: \.element.id) { i, choice in
                                row(choice, on: i == at).id(i).onHover { if $0 { at = i } }
                            }
                        }
                    }
                    .frame(maxHeight: 330)
                    .fixedSize(horizontal: false, vertical: true)
                    .onChange(of: at) { scroll.scrollTo(at) }
                }
            }
        }
        .box()
        .padding(12)
        .background(Ink.stock)
        // The field takes focus once it's in the window, not while it's being added.
        .task { focused = true }
        .onChange(of: query) { at = 0 }
        .accessibilityAddTraits(.isModal)
    }

    private var empty: String {
        let q = query.trimmingCharacters(in: .whitespaces)
        if let typed, !q.isEmpty, let problem = typed(q) { return problem }
        return q.isEmpty ? "Everything in the library is already equipped." : "Nothing matches “\(q)”."
    }

    private func row(_ choice: Choice, on: Bool) -> some View {
        Button { pick(choice.id) } label: {
            VStack(alignment: .leading, spacing: 0) {
                Text(choice.name).font(.letter(16, 600))
                if let detail = choice.detail { Text(detail).font(.letter(14)).lineLimit(2) }
            }
            .multilineTextAlignment(.leading)
            .foregroundStyle(on ? Ink.paper : Ink.ink)
            .padding(.horizontal, 18)
            .padding(.vertical, 7)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(on ? Ink.ink : Ink.paper)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
    }
}
