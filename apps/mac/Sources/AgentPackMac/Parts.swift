import AgentPackKit
import AppKit
import SwiftUI

// MARK: Pages

/// What every record's page has: the publish bar, a masthead, its own parts, then changes, history and archiving.
struct RecordPage<D: Draft, Under: View, Content: View, Over: View>: View {
    let store: RosterStore
    let record: Record<D>
    /// Directly below the name.
    @ViewBuilder var under: Under
    /// The page's own parts, given the width they have.
    @ViewBuilder let content: (CGFloat) -> Content
    /// A chooser lying over the page, while one is open.
    @ViewBuilder var over: Over

    @Environment(\.open) private var open
    @State private var width: CGFloat = 900

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: titleBar)
            PublishBar(store: store, record: record)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    PageError(store: store)
                    masthead.padding(.bottom, 12)
                    content(width)
                    if record.latestVersion != nil, record.dirty { changes }
                    history
                    if store.canWrite { archive }
                }
                .frame(maxWidth: 1180, alignment: .leading)
                .onGeometryChange(for: CGFloat.self, of: \.size.width) { width = $0 }
                .padding(.horizontal, 36)
                .padding(.top, 12)
                .padding(.bottom, 60)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .overlay(alignment: .top) { over }
        .task(id: record.latestVersion) { await store.loadVersions(record.key) }
    }

    private var masthead: some View {
        HStack(alignment: .top, spacing: 24) {
            VStack(spacing: 0) {
                Text(record.latestVersion.map { "v\($0)" } ?? "new").font(.pixelBig)
                if let date = store.versions[record.key]?.first?.date { Text(date, format: .dateTime.day().month()).font(.letter(14)) }
            }
            .padding(.horizontal, 12)
            .frame(minWidth: 93, minHeight: 84)
            .box()
            VStack(alignment: .leading, spacing: 6) {
                InlineField(label: "Name", value: record.draft.name, font: .title(48), required: true) { text in store.edit(record) { $0.name = text } }
                under
                HStack(spacing: 18) {
                    Text(record.id).font(.pixel).textSelection(.enabled)
                    StatusMark(status: record.status)
                }
            }
        }
    }

    @ViewBuilder private var changes: some View {
        if let published = store.published[record.key], let version = record.latestVersion {
            Section("Changes since v\(version)") {
                let lines = Changes.between(published: published, draft: record.draft.json)
                if lines.isEmpty { Text("The draft matches the published version.").font(.letter()) } else { ChangeList(lines: lines) }
            }
        }
    }

    private var history: some View {
        Section("Versions") {
            if record.latestVersion == nil {
                Text("Nothing published yet.").font(.letter())
            } else if let versions = store.versions[record.key] {
                HistoryList(versions: versions)
            }
        }
    }

    private var archive: some View {
        HStack(spacing: 12) {
            Button("\(record.archived ? "Restore" : "Archive") this \(D.kind.noun)") {
                guard Typing.shared.commitAll() else { store.notice = Typing.refusal; return }
                Task { await store.setArchived(record.key, !record.archived) }
            }
            .buttonStyle(ComicButton(small: true))
            Text(record.archived ? "It's hidden from lists until you restore it." : "Hides it from lists. Nothing published changes, and you can restore it.").font(.letter(14))
        }
        .padding(.top, 24)
    }
}

extension RecordPage where Under == EmptyView, Over == EmptyView {
    init(store: RosterStore, record: Record<D>, @ViewBuilder content: @escaping (CGFloat) -> Content) {
        self.init(store: store, record: record, under: { EmptyView() }, content: content, over: { EmptyView() })
    }
}

struct PageError: View {
    let store: RosterStore
    var body: some View { if let error = store.error { ErrorBox(message: error) { store.error = nil } } }
}

/// A titled part further down a page.
struct Section<Content: View>: View {
    let title: String
    let content: Content
    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(.title(24)).accessibilityAddTraits(.isHeader)
            content
        }
        .padding(.top, 24)
    }
}

/// A paper box with a title and a line about what it's for.
struct Panel<Content: View>: View {
    let title: String
    var hint: String?
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.title(18)).accessibilityAddTraits(.isHeader)
            if let hint { Text(hint).font(.letter(14)).fixedSize(horizontal: false, vertical: true).padding(.top, 3) }
            content.padding(.top, 12)
        }
        .padding(18)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .box()
    }
}

/// Side by side when there's room, stacked when there isn't.
struct Pair<Content: View>: View {
    let width: CGFloat
    @ViewBuilder let content: Content
    var body: some View {
        let layout = width >= 860 ? AnyLayout(HStackLayout(alignment: .top, spacing: 12)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
        layout { content }.fixedSize(horizontal: false, vertical: true)
    }
}

/// Says a thing once, at the foot of the window.
struct Notice: View {
    let store: RosterStore
    var body: some View {
        if let notice = store.notice {
            Text(notice)
                .font(.letter(16, 600))
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 18)
                .padding(.vertical, 12)
                .box()
                .padding(24)
                .task(id: notice) {
                    AccessibilityNotification.Announcement(notice).post()
                    try? await Task.sleep(for: .seconds(5))
                    if !Task.isCancelled { store.notice = nil }
                }
        }
    }
}

// MARK: Versions

private struct ChangeList: View {
    let lines: [Change]
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    Text(mark(line.sort)).frame(width: 24, alignment: .leading)
                    Text(line.text.isEmpty ? " " : line.text).strikethrough(line.sort == .removed).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .foregroundStyle(line.sort == .removed ? Ink.red : Ink.ink)
                .padding(.horizontal, 15)
                .padding(.vertical, 2)
                .background(line.sort == .added ? Ink.yellow : Ink.paper)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(line.sort == .added ? "Added: " : line.sort == .removed ? "Removed: " : "")\(line.text)")
            }
        }
        .font(.code)
        .textSelection(.enabled)
        .padding(.vertical, 12)
        .box()
    }
    private func mark(_ sort: Change.Sort) -> String { sort == .added ? "+" : sort == .removed ? "-" : "" }
}

private struct HistoryList: View {
    let versions: [Version]
    var body: some View {
        VStack(spacing: 0) {
            ForEach(versions) { version in
                if version != versions.first { Rule() }
                HStack(alignment: .firstTextBaseline, spacing: 18) {
                    Text("v\(version.version)").font(.pixel).frame(width: 48, alignment: .leading)
                    Text(version.note ?? "No note").font(.letter()).foregroundStyle(version.note == nil ? Ink.soft : Ink.ink).frame(maxWidth: .infinity, alignment: .leading)
                    VStack(alignment: .trailing, spacing: 0) {
                        Text(version.publishedBy ?? "Unknown")
                        if let date = version.date { Text(date, format: .dateTime.day().month().year().hour().minute()) }
                    }
                    .font(.letter(14))
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 9)
            }
        }
        .box()
    }
}

// MARK: Choices

/// One square of a row you pick from; filled in when it's chosen.
struct ChoiceSquare: View {
    let name: String
    let on: Bool
    let choose: () -> Void
    @Environment(\.canWrite) private var canWrite
    var body: some View {
        Group {
            if canWrite { Button(action: choose) { Face(name: name, on: on) }.buttonStyle(.plain) } else { Face(name: name, on: on) }
        }
        .accessibilityAddTraits(on ? .isSelected : [])
    }
    private struct Face: View {
        let name: String
        let on: Bool
        @Environment(\.isFocused) private var focused
        var body: some View {
            Text(name)
                .font(.letter(14, 700))
                .fixedSize()
                .foregroundStyle(on ? Ink.paper : Ink.ink)
                .padding(.horizontal, 9)
                .frame(height: 33)
                .background(on ? Ink.ink : Ink.paper)
                .inked()
                .contentShape(.rect)
                .focusRing(focused)
        }
    }
}

// MARK: Layouts

/// Things of different widths, wrapped like words.
struct Flow: Layout {
    var gap: CGFloat = 9

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let frames = frames(subviews, width: proposal.width ?? .infinity)
        return CGSize(width: frames.map(\.maxX).max() ?? 0, height: frames.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (view, frame) in zip(subviews, frames(subviews, width: bounds.width)) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func frames(_ subviews: Subviews, width: CGFloat) -> [CGRect] {
        var at = CGPoint.zero, tallest: CGFloat = 0
        return subviews.map { view in
            var size = view.sizeThatFits(.unspecified)
            if size.width > width { size = view.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
            if at.x > 0, at.x + size.width > width + 0.5 { at = CGPoint(x: 0, y: at.y + tallest + gap); tallest = 0 }
            defer { at.x += size.width + gap; tallest = max(tallest, size.height) }
            return CGRect(origin: at, size: size)
        }
    }
}

/// A comic page: every row fills the width, and the first panel in each run of five is wider.
struct ComicPage: Layout {
    private let gutter: CGFloat = 12

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? 900
        return CGSize(width: width, height: frames(subviews, width: width).map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (view, frame) in zip(subviews, frames(subviews, width: bounds.width)) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func frames(_ subviews: Subviews, width: CGFloat) -> [CGRect] {
        var rows: [[(Int, CGFloat)]] = [], used: CGFloat = 0
        for i in subviews.indices {
            let basis: CGFloat = min(i % 5 == 0 ? 390 : 264, width)
            if rows.isEmpty || used + gutter + basis > width { rows.append([]); used = basis } else { used += gutter + basis }
            rows[rows.count - 1].append((i, basis))
        }
        var frames: [CGRect] = [], y: CGFloat = 0
        for row in rows {
            let spare = width - row.map(\.1).reduce(0, +) - gutter * CGFloat(row.count - 1)
            var x: CGFloat = 0
            let edges = row.map { _, basis in
                defer { x += basis + spare / CGFloat(row.count) + gutter }
                return (x.rounded(), (x + basis + spare / CGFloat(row.count)).rounded())
            }
            let height = zip(row, edges).map { subviews[$0.0].sizeThatFits(ProposedViewSize(width: $1.1 - $1.0, height: nil)).height }.max() ?? 0
            frames += edges.map { CGRect(x: $0.0, y: y, width: $0.1 - $0.0, height: height.rounded(.up)) }
            y += height.rounded(.up) + gutter
        }
        return frames
    }
}
