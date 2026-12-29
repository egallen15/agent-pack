import Foundation

public struct ApiError: LocalizedError, Equatable, Sendable {
    public let status: Int
    public let message: String
    public var errorDescription: String? { message }
}

/// Where the server is and the key for it. Shared with the CLI: `~/.agent-pack/config.json`, so signing in to
/// one signs in the other. Only this user can read the file.
public struct Connection: Codable, Equatable, Sendable {
    public var url: String
    public var token: String

    public init(url: String, token: String) {
        self.url = url
        self.token = token
    }

    public static var file: URL {
        if let path = ProcessInfo.processInfo.environment["AGENT_PACK_CONFIG"] { return URL(filePath: path) }
        return FileManager.default.homeDirectoryForCurrentUser.appending(path: ".agent-pack/config.json")
    }

    /// AGENT_PACK_URL with AGENT_PACK_TOKEN wins over the saved login, as in the CLI.
    public static func load() -> Connection? {
        let env = ProcessInfo.processInfo.environment
        if let url = env["AGENT_PACK_URL"], let token = env["AGENT_PACK_TOKEN"] { return Connection(url: url, token: token) }
        return (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Connection.self, from: $0) }
    }

    public func save(to file: URL = Connection.file) throws {
        let folder = file.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .withoutEscapingSlashes]
        // Written private from the start, then swapped in.
        let draft = folder.appending(path: ".config-\(UUID().uuidString)")
        guard FileManager.default.createFile(atPath: draft.path, contents: try encoder.encode(self), attributes: [.posixPermissions: 0o600]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        _ = try FileManager.default.replaceItemAt(file, withItemAt: draft, options: .usingNewMetadataOnly)
    }

    public static func clear() { try? FileManager.default.removeItem(at: file) }
}

/// The roster API (apps/server/src/app.ts). Every request carries the key in a header.
public struct Client: Sendable {
    public let base: URL
    let token: String

    public struct Me: Decodable, Sendable {
        public let name: String
        public let scope: String
        public var canWrite: Bool { scope == "write" }
    }

    public struct PublishResult: Decodable, Sendable {
        public let version: Int
        public let created: Bool
    }

    public init?(_ connection: Connection) {
        guard let url = Self.address(connection.url), !connection.token.isEmpty else { return nil }
        base = url
        token = connection.token
    }

    /// The server's address, or nil when it isn't usable. Plain http is only for this Mac: the key rides along.
    public static func address(_ text: String) -> URL? {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)), let host = url.host(), !host.isEmpty else { return nil }
        if url.scheme == "https" { return url }
        return url.scheme == "http" && ["127.0.0.1", "localhost", "::1"].contains(host) ? url : nil
    }

    public func me() async throws -> Me { try await send("GET", "me") }
    public func list(_ kind: Kind) async throws -> [Summary] { try await send("GET", "records/\(kind.rawValue)") }
    public func get<D: Draft>(_ kind: Kind, _ id: String) async throws -> Record<D> { try await send("GET", "records/\(kind.rawValue)/\(id)") }
    public func save<D: Draft>(_ kind: Kind, _ id: String, _ draft: D) async throws -> Record<D> {
        try await send("PUT", "records/\(kind.rawValue)/\(id)", body: draft.json)
    }
    public func latest<D: Draft>(_ kind: Kind, _ id: String) async throws -> Published<D> {
        try await send("GET", "records/\(kind.rawValue)/\(id)/versions/latest")
    }
    public func publish(_ kind: Kind, _ id: String, note: String? = nil) async throws -> PublishResult {
        try await send("POST", "records/\(kind.rawValue)/\(id)/publish", body: .object(note.map { ["note": .string($0)] } ?? [:]))
    }

    /// Every record of a kind with its draft, in the list's order.
    public func all<D: Draft>(_ kind: Kind) async throws -> [Record<D>] {
        let list = try await list(kind)
        return try await withThrowingTaskGroup(of: (Int, Record<D>).self) { group in
            for (i, item) in list.enumerated() { group.addTask { (i, try await get(kind, item.id)) } }
            var found: [(Int, Record<D>)] = []
            for try await one in group { found.append(one) }
            return found.sorted { $0.0 < $1.0 }.map(\.1)
        }
    }

    private func send<T: Decodable>(_ method: String, _ path: String, body: JSONValue? = nil) async throws -> T {
        var request = URLRequest(url: base.appending(path: "api/\(path)"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(status) else {
            let message = (try? JSONDecoder().decode(JSONValue.self, from: data))?["error"]?.string
            throw ApiError(status: status, message: message ?? "The server answered with an error (\(status)).")
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw ApiError(status: status, message: "That address answered, but not like an agent-pack server.")
        }
    }
}
