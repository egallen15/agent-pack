import Foundation

/// A line of what changed since the published version.
public struct Change: Equatable, Sendable {
    public enum Sort: Sendable { case same, added, removed, gap }
    public let sort: Sort
    public let text: String
}

public enum Changes {
    /// Changed lines with two unchanged ones around them; empty when nothing differs.
    public static func between(published: JSONValue, draft: JSONValue) -> [Change] {
        let old = lines(unpinned(published)), new = lines(unpinned(draft))
        let difference = new.difference(from: old)
        guard !difference.isEmpty else { return [] }
        var removed = Set<Int>(), added = Set<Int>()
        for step in difference {
            switch step {
            case let .remove(at, _, _): removed.insert(at)
            case let .insert(at, _, _): added.insert(at)
            }
        }
        var all: [Change] = [], i = 0, j = 0
        while i < old.count || j < new.count {
            if removed.contains(i) { all.append(Change(sort: .removed, text: old[i])); i += 1 }
            else if added.contains(j) { all.append(Change(sort: .added, text: new[j])); j += 1 }
            else { all.append(Change(sort: .same, text: old[i])); i += 1; j += 1 }
        }
        var shown: [Change] = []
        for (n, line) in all.enumerated() {
            if all[max(0, n - 2) ... min(all.count - 1, n + 2)].contains(where: { $0.sort != .same }) { shown.append(line) }
            else if shown.last?.sort != .gap { shown.append(Change(sort: .gap, text: "…")) }
        }
        return shown
    }

    /// Publishing pins versions the draft leaves open, so they aren't changes.
    static func unpinned(_ value: JSONValue) -> JSONValue {
        switch value {
        case let .array(items): .array(items.map(unpinned))
        case let .object(fields): .object(fields.filter { key, value in !(key == "version" && value.int != nil) }.mapValues(unpinned))
        default: value
        }
    }

    /// Laid out like YAML, so a changed line of a long document shows as that line and not as the whole document.
    static func lines(_ value: JSONValue, indent: String = "") -> [String] {
        switch value {
        case let .object(fields):
            fields.sorted { $0.key < $1.key }.flatMap { key, value in entry("\(key):", value, indent) }
        case let .array(items):
            items.flatMap { entry("-", $0, indent) }
        default: [indent + plain(value)]
        }
    }

    private static func entry(_ label: String, _ value: JSONValue, _ indent: String) -> [String] {
        let deeper = indent + "  "
        switch value {
        case let .object(fields) where fields.isEmpty: return ["\(indent)\(label) {}"]
        case let .array(items) where items.isEmpty: return ["\(indent)\(label) []"]
        case .object, .array: return ["\(indent)\(label)"] + lines(value, indent: deeper)
        case let .string(text) where text.contains("\n"): return ["\(indent)\(label)"] + text.components(separatedBy: "\n").map { deeper + $0 }
        default: return ["\(indent)\(label) \(plain(value))"]
        }
    }

    private static func plain(_ value: JSONValue) -> String {
        switch value {
        case .null: "null"
        case let .bool(v): "\(v)"
        case let .int(v): "\(v)"
        case let .double(v): "\(v)"
        case let .string(v): v
        case .array, .object: ""
        }
    }
}

public extension JSONValue {
    /// Indented JSON with its keys in order, for editing by hand.
    var pretty: String {
        if self == .object([:]) { return "{}" }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }

    /// Reads hand-written JSON that must be an object; nil when it isn't.
    static func object(from text: String) -> JSONValue? {
        if text.allSatisfy(\.isWhitespace) { return .object([:]) }
        guard let value = try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)), case .object = value else { return nil }
        return value
    }
}
