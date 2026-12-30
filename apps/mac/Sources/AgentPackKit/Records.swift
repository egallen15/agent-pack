import Foundation

/// The kinds of record, by their name in API paths. People see rosters called teams.
public enum Kind: String, Sendable, CaseIterable {
    case rosters, agents, skills, context, tools, models

    /// What one of them is called.
    public var noun: String {
        switch self {
        case .rosters: "team"
        case .agents: "agent"
        case .skills: "skill"
        case .context: "doc"
        case .tools: "tool"
        case .models: "model"
        }
    }

    public var title: String { self == .rosters ? "Teams" : rawValue.capitalized }

    /// The least a new record can hold; the server fills in the rest.
    func blank(_ id: String) -> JSONValue {
        switch self {
        case .skills, .context: .object(["name": .string(id), "body": .string("# \(id)\n")])
        case .tools: .object(["name": .string(id), "kind": .string("mcp")])
        case .models: .object(["name": .string(id), "ref": .string("provider:\(id)")])
        case .agents, .rosters: .object(["name": .string(id)])
        }
    }

    /// The server's rule for an id.
    public static func isId(_ text: String) -> Bool { text.count <= 64 && text.wholeMatch(of: /[a-z0-9][a-z0-9-]*/) != nil }
}

/// Which record, across every kind.
public struct Key: Hashable, Sendable {
    public let kind: Kind
    public let id: String
    public init(_ kind: Kind, _ id: String) {
        self.kind = kind
        self.id = id
    }
}

/// A record's contents, read through typed accessors over the JSON it arrived as.
public protocol Contents: Equatable, Sendable {
    var json: JSONValue { get set }
    init(json: JSONValue)
}

/// Contents of one known kind.
public protocol Draft: Contents {
    static var kind: Kind { get }
}

public extension Contents {
    var name: String {
        get { text("name") }
        set { json["name"] = .string(newValue) }
    }
    var summary: String {
        get { text("description") }
        set { json["description"] = .string(newValue) }
    }

    func text(_ key: String) -> String { json[key]?.string ?? "" }
    /// An emptied optional field is left out, not stored blank.
    mutating func set(_ key: String, optional text: String) { json[key] = text.isEmpty ? nil : .string(text) }
}

/// A list of words a person edits. Items are found by what they say, so an edit still lands after the list changed elsewhere.
public struct Words: Equatable, Sendable {
    public private(set) var items: [String]
    public init(_ items: [String]) { self.items = items }
    public mutating func add(_ item: String) { if !item.isEmpty, !items.contains(item) { items.append(item) } }
    public mutating func remove(_ item: String) { if let i = items.firstIndex(of: item) { items.remove(at: i) } }
    public mutating func replace(_ old: String, with new: String) {
        guard let i = items.firstIndex(of: old) else { return }
        if new.isEmpty || (new != old && items.contains(new)) { items.remove(at: i) } else { items[i] = new }
    }
}

public extension Contents {
    subscript(words key: String) -> Words {
        get { Words(json[key]?.strings ?? []) }
        set { json[key] = .array(newValue.items.map(JSONValue.string)) }
    }
}

/// Contents of any kind, for code that treats them all alike.
public struct AnyContents: Contents {
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
}

/// A working copy, and how it compares with what's published.
public struct Record<D: Contents>: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public var latestVersion: Int?
    public var dirty: Bool
    public var archived: Bool
    public var draft: D

    enum CodingKeys: CodingKey { case id, latestVersion, dirty, archived, draft }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        latestVersion = try c.decodeIfPresent(Int.self, forKey: .latestVersion)
        dirty = try c.decode(Bool.self, forKey: .dirty)
        archived = try c.decode(Bool.self, forKey: .archived)
        draft = D(json: try c.decode(JSONValue.self, forKey: .draft))
    }

    init<Other: Contents>(_ other: Record<Other>) {
        id = other.id
        latestVersion = other.latestVersion
        dirty = other.dirty
        archived = other.archived
        draft = D(json: other.draft.json)
    }

    public var status: Status { archived ? .archived : latestVersion == nil ? .neverPublished : dirty ? .draft : .published }
    /// Has something to publish.
    public var unpublished: Bool { status == .neverPublished || status == .draft }
    public var nextVersion: Int { (latestVersion ?? 0) + 1 }
}

public extension Record where D: Draft {
    var key: Key { Key(D.kind, id) }
}

public enum Status: Sendable {
    case neverPublished, draft, published, archived

    public var label: String {
        switch self {
        case .neverPublished: "Never published"
        case .draft: "Draft"
        case .published: "Published"
        case .archived: "Archived"
        }
    }
}

/// One line of a record's history.
public struct Version: Decodable, Identifiable, Equatable, Sendable {
    public let version: Int
    public let note: String?
    public let publishedBy: String?
    public let createdAt: String
    public var id: Int { version }
    public var date: Date? { try? Date(createdAt, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }
}

struct Published: Decodable, Sendable {
    let data: JSONValue
}

/// Something an agent carries. Equipping only ever changes these lists.
public enum Slot: String, Sendable, CaseIterable {
    case skills, context, tools
    public var kind: Kind { Kind(rawValue: rawValue)! }
    public var noun: String { kind.noun }
}

public struct Agent: Draft {
    public static let kind = Kind.agents
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }

    public var role: String {
        get { text("role") }
        set { json["role"] = .string(newValue) }
    }
    public var mission: String {
        get { text("mission") }
        set { json["mission"] = .string(newValue) }
    }
    public var instructions: String {
        get { text("instructions") }
        set { json["instructions"] = .string(newValue) }
    }

    private var loadout: JSONValue {
        get { json["loadout"] ?? .object([:]) }
        set { json["loadout"] = newValue }
    }

    public func carried(_ slot: Slot) -> [Carried] { (loadout[slot.rawValue]?.array ?? []).compactMap(Carried.init) }

    public mutating func equip(_ id: String, in slot: Slot) {
        guard !carried(slot).contains(where: { $0.id == id }) else { return }
        var ref: [String: JSONValue] = ["id": .string(id)]
        if slot == .tools { ref["allow"] = .array([]) }
        loadout[slot.rawValue] = .array((loadout[slot.rawValue]?.array ?? []) + [.object(ref)])
    }

    public mutating func unequip(_ id: String, from slot: Slot) {
        loadout[slot.rawValue] = .array((loadout[slot.rawValue]?.array ?? []).filter { $0["id"]?.string != id })
    }

    /// Model refs in the order they're tried, cheapest first.
    public var models: [String] {
        get { loadout["models"]?.strings ?? [] }
        set { loadout["models"] = .array(newValue.map(JSONValue.string)) }
    }

    /// Moves a model one step earlier (-1) or later (1), wherever it is by now.
    public mutating func move(model ref: String, by delta: Int) {
        guard let i = models.firstIndex(of: ref), models.indices.contains(i + delta) else { return }
        models.swapAt(i, i + delta)
    }

    public var effort: String? {
        get { loadout["params"]?["effort"]?.string }
        set {
            var params = loadout["params"] ?? .object([:])
            params["effort"] = newValue.map(JSONValue.string)
            loadout["params"] = params
        }
    }
    public static let efforts = ["low", "medium", "high", "max"]

    /// Where the agent may be rendered. Empty means everywhere.
    public var targets: [String] { loadout["targets"]?.strings ?? [] }
    public mutating func toggle(target: String) {
        let now = targets
        loadout["targets"] = .array((now.contains(target) ? now.filter { $0 != target } : now + [target]).map(JSONValue.string))
    }
    public static let allTargets = ["claude-code", "codex", "copilot", "opencode", "hum"]
}

public struct Carried: Identifiable, Equatable, Sendable {
    public let id: String
    public let version: Int?
    /// The only actions of a tool the agent may use; empty means all of them.
    public let allow: [String]

    init?(_ json: JSONValue) {
        guard let id = json["id"]?.string else { return nil }
        self.id = id
        version = json["version"]?.int
        allow = json["allow"]?.strings ?? []
    }
}

public struct Roster: Draft {
    public static let kind = Kind.rosters
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }

    public var members: [Carried] { (json["members"]?.array ?? []).compactMap(Carried.init) }
    public mutating func add(_ id: String) {
        guard !members.contains(where: { $0.id == id }) else { return }
        json["members"] = .array((json["members"]?.array ?? []) + [.object(["id": .string(id)])])
    }
    public mutating func remove(_ id: String) {
        json["members"] = .array((json["members"]?.array ?? []).filter { $0["id"]?.string != id })
    }
}

/// Skills and docs are both a body of Markdown with a line about when it matters.
public struct Skill: Draft {
    public static let kind = Kind.skills
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
    public var body: String {
        get { text("body") }
        set { json["body"] = .string(newValue) }
    }
    /// Names of the extra files it ships with.
    public var files: [String] { if case let .object(files) = json["files"] { files.keys.sorted() } else { [] } }
}

public struct Doc: Draft {
    public static let kind = Kind.context
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
    public var body: String {
        get { text("body") }
        set { json["body"] = .string(newValue) }
    }
    public var topic: String {
        get { json["kind"]?.string ?? "other" }
        set { json["kind"] = .string(newValue) }
    }
    public static let topics = ["project", "decisions", "users", "security", "design", "architecture", "domain", "runbook", "rules", "work", "other"]
}

public struct Tool: Draft {
    public enum Form: String, Sendable, CaseIterable {
        case mcp, cli, builtin
        public var label: String {
            switch self {
            case .mcp: "MCP server"
            case .cli: "Command"
            case .builtin: "Built in"
            }
        }
    }

    public static let kind = Kind.tools
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
    public var form: Form {
        get { json["kind"]?.string.flatMap(Form.init) ?? .builtin }
        set { json["kind"] = .string(newValue.rawValue) }
    }
    public var config: JSONValue {
        get { json["config"] ?? .object([:]) }
        set { json["config"] = newValue }
    }
    /// The server's rule for the name of a secret.
    public static func isEnvName(_ text: String) -> Bool { text.wholeMatch(of: /[A-Z_][A-Z0-9_]*/) != nil }
}

public struct Model: Draft {
    public static let kind = Kind.models
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
    public var ref: String {
        get { text("ref") }
        set { json["ref"] = .string(newValue) }
    }
    public var contextTokens: Int? { json["contextTokens"]?.int }
    public var strengths: [String] { json["strengths"]?.strings ?? [] }

    /// A number as someone would type it, or nothing.
    public func number(_ key: String) -> String {
        switch json[key] {
        case let .int(n): String(n)
        case let .double(n): "\(n)"
        default: ""
        }
    }
    /// Reads a typed number; false when it isn't one the server would take.
    public static func parse(_ text: String, whole: Bool) -> JSONValue? {
        if let n = Int(text) { return n > 0 || (n == 0 && !whole) ? .int(n) : nil }
        guard !whole, let n = Double(text), n.isFinite, n >= 0 else { return nil }
        return .double(n)
    }

    /// The server's rule for a model ref: `provider:model`.
    public static func isRef(_ text: String) -> Bool { text.wholeMatch(of: /[a-z][a-z0-9-]*:.+/) != nil }
}
