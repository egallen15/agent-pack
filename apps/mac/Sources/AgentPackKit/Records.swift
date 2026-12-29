import Foundation

/// The kinds of record, by their name in API paths.
public enum Kind: String, Sendable, CaseIterable {
    case skills, context, tools, models, agents, rosters
}

/// A record's draft, read through typed accessors over the JSON it arrived as.
public protocol Draft: Equatable, Sendable {
    var json: JSONValue { get set }
    init(json: JSONValue)
}

public extension Draft {
    var name: String {
        get { json["name"]?.string ?? "" }
        set { json["name"] = .string(newValue) }
    }
    var summary: String { json["description"]?.string ?? "" }
}

/// A working copy, and how it compares with what's published.
public struct Record<D: Draft>: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public var latestVersion: Int?
    public var dirty: Bool
    public var draft: D

    enum CodingKeys: CodingKey { case id, latestVersion, dirty, draft }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        latestVersion = try c.decodeIfPresent(Int.self, forKey: .latestVersion)
        dirty = try c.decode(Bool.self, forKey: .dirty)
        draft = D(json: try c.decode(JSONValue.self, forKey: .draft))
    }

    public var status: Status { latestVersion == nil ? .neverPublished : dirty ? .draft : .published }
    public var nextVersion: Int { (latestVersion ?? 0) + 1 }
}

public enum Status: Sendable {
    case neverPublished, draft, published

    public var label: String {
        switch self {
        case .neverPublished: "Never published"
        case .draft: "Draft"
        case .published: "Published"
        }
    }
}

/// One line of a list, without the draft.
public struct Summary: Decodable, Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let latestVersion: Int?
}

public struct Published<D: Draft>: Decodable, Sendable {
    public let version: Int
    public let createdAt: String
    public let data: D

    enum CodingKeys: CodingKey { case version, createdAt, data }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        version = try c.decode(Int.self, forKey: .version)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        data = D(json: try c.decode(JSONValue.self, forKey: .data))
    }

    public var date: Date? { try? Date(createdAt, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }
}

/// Something an agent carries. Equipping only ever changes these lists.
public enum Slot: String, Sendable, CaseIterable {
    case skills, context, tools

    public var noun: String {
        switch self {
        case .skills: "skill"
        case .context: "doc"
        case .tools: "tool"
        }
    }
    public var kind: Kind { Kind(rawValue: rawValue)! }
}

public struct Agent: Draft {
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }

    public var role: String {
        get { json["role"]?.string ?? "" }
        set { json["role"] = .string(newValue) }
    }
    public var mission: String {
        get { json["mission"]?.string ?? "" }
        set { json["mission"] = .string(newValue) }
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
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
    public var members: [Carried] { (json["members"]?.array ?? []).compactMap(Carried.init) }
}

public struct Skill: Draft {
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
}

public struct Tool: Draft {
    public enum Kind: String, Sendable { case mcp, cli, builtin }
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
    public var kind: Kind { json["kind"]?.string.flatMap(Kind.init) ?? .builtin }
}

public struct Model: Draft {
    public var json: JSONValue
    public init(json: JSONValue) { self.json = json }
    public var ref: String { json["ref"]?.string ?? "" }
    public var contextTokens: Int? { json["contextTokens"]?.int }
    public var strengths: [String] { json["strengths"]?.strings ?? [] }

    /// The server's rule for a model ref: `provider:model`.
    public static func isRef(_ text: String) -> Bool { text.wholeMatch(of: /[a-z][a-z0-9-]*:.+/) != nil }
}
