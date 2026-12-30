import AgentPackKit
import AppKit
import SwiftUI

/// Text being typed that hasn't been saved. A click on a Mac button doesn't take focus from a field, so whatever
/// publishes or leaves the page saves these first.
@MainActor
final class Typing {
    static let shared = Typing()
    static let refusal = "Something you typed here isn't saved yet. Fix the field with the red box, or press Escape in it to put it back."
    private var commits: [UUID: () -> Void] = [:]
    /// Fields holding text that can't be saved as it is.
    private var refused: Set<UUID> = []

    func began(_ id: UUID, commit: @escaping () -> Void) { commits[id] = commit }
    func ended(_ id: UUID) { commits[id] = nil }
    func refuse(_ id: UUID, _ refuse: Bool) { if refuse { refused.insert(id) } else { refused.remove(id) } }

    /// False when a field on the page couldn't be saved.
    @discardableResult
    func commitAll() -> Bool {
        for commit in commits.values { commit() }
        return refused.isEmpty
    }
}

/// Reads as text until you point at it. Saves when you leave it or press Return; Escape puts it back.
struct InlineField: View {
    let label: String
    let value: String
    var placeholder = ""
    let font: Font
    var required = false
    var alignment = TextAlignment.leading
    /// What's wrong with the text, if it can't be saved.
    var check: ((String) -> String?)?
    let save: (String) -> Void

    @Environment(\.canWrite) private var canWrite
    @FocusState private var focused: Bool
    @State private var text = ""
    @State private var pointed = false
    @State private var problem: String?
    @State private var id = UUID()

    var body: some View {
        if canWrite {
            VStack(alignment: .leading, spacing: 9) {
                field
                if let problem { ErrorBox(message: problem) }
            }
        } else {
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
                if focused || pointed { Ink.ink.frame(height: Ink.px).offset(y: Ink.px) }
            }
            .onHover { pointed = $0 }
            .onAppear { text = value }
            .onChange(of: value) { if !focused, problem == nil { text = value } }
            .onChange(of: text) {
                if text != value { Typing.shared.began(id, commit: commit) } else { Typing.shared.ended(id) }
                if problem != nil, check?(text) == nil { refuse(nil) }
            }
            .onChange(of: focused) { if !focused { commit() } }
            .onSubmit { focused = false }
            .onExitCommand { text = value; refuse(nil); focused = false }
            .onDisappear { commit(); Typing.shared.refuse(id, false) }
            .accessibilityLabel(label)
    }

    private func refuse(_ problem: String?) {
        self.problem = problem
        Typing.shared.refuse(id, problem != nil)
    }

    private func commit() {
        Typing.shared.ended(id)
        // One line each: a pasted line break becomes a space.
        let clean = text.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespaces)
        if clean == value || (required && clean.isEmpty) { text = value; refuse(nil); return }
        let wrong = check?(clean)
        refuse(wrong)
        if wrong == nil { save(clean) }
    }
}

/// A named field in a box, for the plainer pages.
struct LabelledField: View {
    let label: String
    let value: String
    var placeholder = ""
    var required = false
    var check: ((String) -> String?)?
    let save: (String) -> Void
    var body: some View {
        Labelled(label) {
            InlineField(label: label, value: value, placeholder: placeholder, font: .letter(), required: required, check: check, save: save)
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .frame(minHeight: 42)
                .box()
        }
    }
}

struct Labelled<Content: View>: View {
    let label: String
    let content: Content
    init(_ label: String, @ViewBuilder content: () -> Content) {
        self.label = label
        self.content = content()
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.letter(14, 700)).accessibilityHidden(true)
            content
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}

/// A list of short lines you can add to, reword and remove from.
struct WordList: View {
    let words: Words
    let adding: String
    /// An empty square instead of a solid one, for what an agent doesn't do.
    var hollow = false
    var check: ((String) -> String?)?
    let change: (@escaping @MainActor (inout Words) -> Void) -> Void
    @Environment(\.canWrite) private var canWrite

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            // The text is part of each line's identity, so a line never shows another's half-typed words.
            ForEach(Array(words.items.enumerated()), id: \.element) { _, item in
                HStack(alignment: .firstTextBaseline, spacing: 9) {
                    bullet
                    InlineField(label: item, value: item, font: .letter(), check: { $0.isEmpty ? nil : check?($0) }) { text in change { $0.replace(item, with: text) } }
                    if canWrite { IconButton(mark: .remove, label: "Remove \(item)") { change { $0.remove(item) } }.alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 } }
                }
            }
            if canWrite {
                AddField(label: adding, check: check) { text in change { $0.add(text) } }
            } else if words.items.isEmpty {
                Text("Nothing listed.").font(.letter())
            }
        }
    }

    private var bullet: some View {
        Group { if hollow { Ink.paper.inked() } else { Ink.ink } }
            .frame(width: 9, height: 9)
            .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 1 }
            .accessibilityHidden(true)
    }
}

/// Adds a line on Return and stays ready for the next.
private struct AddField: View {
    let label: String
    var check: ((String) -> String?)?
    let add: (String) -> Void
    @FocusState private var focused: Bool
    @State private var text = ""
    @State private var pointed = false
    @State private var problem: String?
    @State private var id = UUID()

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            TextField("", text: $text)
                .textFieldStyle(.plain)
                .labelsHidden()
                .background(alignment: .leading) { Hint(text: label, shown: text.isEmpty) }
                .font(.letter())
                .foregroundStyle(Ink.ink)
                .focused($focused)
                .background(alignment: .bottom) { if focused || pointed { Ink.ink.frame(height: Ink.px).offset(y: Ink.px) } }
                .onHover { pointed = $0 }
                .onChange(of: text) {
                    if text.isEmpty { Typing.shared.ended(id) } else { Typing.shared.began(id, commit: commit) }
                    if problem != nil, text.isEmpty || check?(text) == nil { refuse(nil) }
                }
                .onChange(of: focused) { if !focused { commit() } }
                .onSubmit { commit(); focused = true }
                .onExitCommand { text = ""; refuse(nil); focused = false }
                .onDisappear { commit(); Typing.shared.refuse(id, false) }
                .accessibilityLabel(label)
            if let problem { ErrorBox(message: problem) }
        }
    }

    private func refuse(_ problem: String?) {
        self.problem = problem
        Typing.shared.refuse(id, problem != nil)
    }

    private func commit() {
        Typing.shared.ended(id)
        let clean = text.trimmingCharacters(in: .whitespaces)
        let wrong = clean.isEmpty ? nil : check?(clean)
        refuse(wrong)
        guard wrong == nil else { return }
        text = ""
        if !clean.isEmpty { add(clean) }
    }
}

/// A long text: instructions, a skill's body, a tool's configuration. It grows with its words and the page scrolls.
struct LongField: View {
    let label: String
    let value: String
    var placeholder = ""
    var minHeight: CGFloat = 210
    var check: ((String) -> String?)?
    /// Lays the text out the way it's stored.
    var tidy: (String) -> String = { $0 }
    let save: (String) -> Void

    @Environment(\.canWrite) private var canWrite
    @State private var text: String?
    @State private var pause: Task<Void, Never>?
    @State private var focused = false
    @State private var problem: String?
    @State private var id = UUID()

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            CodeText(label: label, text: Binding(get: { text ?? value }, set: typed), editable: canWrite, minHeight: minHeight, focused: { focused = $0; if !$0 { commit() } }, escape: escape)
                .background(alignment: .topLeading) { Hint(text: placeholder, shown: (text ?? value).isEmpty).font(.code).padding(CodeText.inset) }
                .box()
                .focusRing(focused)
            if let problem { ErrorBox(message: problem) }
        }
        .onDisappear { commit(); Typing.shared.refuse(id, false) }
    }

    private func typed(_ new: String) {
        text = new
        Typing.shared.began(id, commit: commit)
        if problem != nil, check?(new) == nil {
            problem = nil
            Typing.shared.refuse(id, false)
        }
        // Saves at a pause too, so the publish bar shows up while you're still in the text.
        pause?.cancel()
        pause = Task {
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            let clean = tidy(new)
            if check?(clean) == nil { save(clean) }
        }
    }

    /// Escape gives up on text that can't be saved, and otherwise only leaves: a long edit is too much to lose to one key.
    private func escape() {
        pause?.cancel()
        guard problem != nil else { return }
        text = nil
        problem = nil
        Typing.shared.ended(id)
        Typing.shared.refuse(id, false)
    }

    private func commit() {
        pause?.cancel()
        Typing.shared.ended(id)
        guard let typed = text else { return }
        let clean = tidy(typed)
        let wrong = clean == value ? nil : check?(clean)
        problem = wrong
        Typing.shared.refuse(id, wrong != nil)
        guard wrong == nil else { return }
        if clean != value { save(clean) }
        text = nil
    }
}

/// AppKit's text view, so a long document is quick to type in and nobody's quotes get curled in a config.
private struct CodeText: NSViewRepresentable {
    static let inset: CGFloat = 15
    let label: String
    @Binding var text: String
    let editable: Bool
    let minHeight: CGFloat
    let focused: (Bool) -> Void
    let escape: () -> Void

    final class View: NSTextView {
        var focused: (Bool) -> Void = { _ in }
        override func becomeFirstResponder() -> Bool {
            let took = super.becomeFirstResponder()
            if took { focused(true) }
            return took
        }
        override func resignFirstResponder() -> Bool {
            let left = super.resignFirstResponder()
            if left { focused(false) }
            return left
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: CodeText
        init(_ parent: CodeText) { self.parent = parent }
        func textDidChange(_ note: Notification) { if let view = note.object as? NSTextView { parent.text = view.string } }
        /// Tab moves on, as in the page's other fields. Option-Tab types one.
        func textView(_ view: NSTextView, doCommandBy command: Selector) -> Bool {
            switch command {
            case #selector(NSResponder.insertTab(_:)): view.window?.selectNextKeyView(nil)
            case #selector(NSResponder.insertBacktab(_:)): view.window?.selectPreviousKeyView(nil)
            case #selector(NSResponder.cancelOperation(_:)): parent.escape(); view.window?.makeFirstResponder(nil)
            default: return false
            }
            return true
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> View {
        let storage = NSTextStorage(), layout = NSLayoutManager(), container = NSTextContainer()
        storage.addLayoutManager(layout)
        layout.addTextContainer(container)
        container.widthTracksTextView = true
        container.lineFragmentPadding = 0
        let view = View(frame: .zero, textContainer: container)
        view.delegate = context.coordinator
        view.isRichText = false
        view.allowsUndo = true
        view.drawsBackground = false
        view.textContainerInset = NSSize(width: Self.inset, height: Self.inset)
        view.insertionPointColor = .black
        view.isVerticallyResizable = false
        view.isAutomaticQuoteSubstitutionEnabled = false
        view.isAutomaticDashSubstitutionEnabled = false
        view.isAutomaticTextReplacementEnabled = false
        view.isAutomaticSpellingCorrectionEnabled = false
        view.setAccessibilityLabel(label)
        return view
    }

    private static let attributes: [NSAttributedString.Key: Any] = {
        let style = NSMutableParagraphStyle()
        style.lineHeightMultiple = 1.2
        return [.font: NSFont(name: "JetBrainsMono-Regular", size: 14) ?? .monospacedSystemFont(ofSize: 14, weight: .regular), .foregroundColor: NSColor.black, .paragraphStyle: style]
    }()

    func updateNSView(_ view: View, context: Context) {
        context.coordinator.parent = self
        view.focused = focused
        view.isEditable = editable
        view.typingAttributes = Self.attributes
        if view.string != text {
            view.textStorage?.setAttributedString(NSAttributedString(string: text, attributes: Self.attributes))
            view.undoManager?.removeAllActions(withTarget: view.textStorage as Any)
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView view: View, context _: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 2 * Self.inset, let layout = view.layoutManager, let container = view.textContainer else { return nil }
        container.size = NSSize(width: width - 2 * Self.inset, height: .greatestFiniteMagnitude)
        layout.ensureLayout(for: container)
        return CGSize(width: width, height: max(minHeight, (layout.usedRect(for: container).height + 2 * Self.inset).rounded(.up)))
    }
}

/// Placeholder text. The system's own is too pale to read.
struct Hint: View {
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
    /// The agent to draw beside it.
    var sprite: String?
}

/// Lies over the page like an inset panel: a gutter around it, not a shadow under it.
struct Chooser: View {
    let title: String
    let choices: [Choice]
    /// What to say when there's nothing left to choose.
    var none = "Everything in the library is already equipped."
    /// Lets something outside the list be typed. Returns what's wrong with it, or nil.
    var typed: ((String) -> String?)?
    /// Says something under text that was typed rather than chosen.
    var typedNote: ((String) -> String)?
    let pick: (String) -> Void
    let close: () -> Void

    @State private var query = ""
    @State private var at = 0
    @FocusState private var focused: Bool

    private var matches: [Choice] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return choices }
        // Every word has to appear, in any order.
        let words = q.split(separator: " ")
        var found = choices.filter { choice in words.allSatisfy { "\(choice.id) \(choice.name)".localizedCaseInsensitiveContains($0) } }
        if let typed, typed(q) == nil, !found.contains(where: { $0.id == q }) { found.append(Choice(id: q, name: "Use \(q)", detail: typedNote?(q))) }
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
        return q.isEmpty ? none : "Nothing matches “\(q)”."
    }

    private func row(_ choice: Choice, on: Bool) -> some View {
        Button { pick(choice.id) } label: {
            HStack(spacing: 12) {
                if let id = choice.sprite { Portrait(id: id) }
                VStack(alignment: .leading, spacing: 0) {
                    Text(choice.name).font(.letter(16, 600))
                    if let detail = choice.detail { Text(detail).font(.letter(14)).lineLimit(2) }
                }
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
