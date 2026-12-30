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

    /// Models to choose from.
    func catalog() async throws -> ModelCatalog { try await send("GET", "catalog/models") }

    /// Every record of a kind with its draft, archived ones too.
    public func all<D: Contents>(_ kind: Kind) async throws -> [Record<D>] {
        try await send("GET", "records/\(kind.rawValue)", query: [URLQueryItem(name: "all", value: "1"), URLQueryItem(name: "drafts", value: "1")])
    }
    public func get<D: Contents>(_ key: Key) async throws -> Record<D> { try await send("GET", path(key)) }
    public func save<D: Contents>(_ key: Key, _ draft: D) async throws -> Record<D> { try await send("PUT", path(key), body: draft.json) }
    public func versions(_ key: Key) async throws -> [Version] { try await send("GET", "\(path(key))/versions") }
    func latest(_ key: Key) async throws -> JSONValue { try await (send("GET", "\(path(key))/versions/latest") as Published).data }
    public func publish(_ key: Key, note: String? = nil) async throws -> PublishResult {
        try await send("POST", "\(path(key))/publish", body: .object(note.map { ["note": .string($0)] } ?? [:]))
    }
    func setArchived(_ key: Key, _ archived: Bool) async throws {
        let _: JSONValue = try await send("POST", "\(path(key))/\(archived ? "archive" : "unarchive")", body: .object([:]))
    }

    private func path(_ key: Key) -> String { "records/\(key.kind.rawValue)/\(key.id)" }

    private func send<T: Decodable>(_ method: String, _ path: String, query: [URLQueryItem] = [], body: JSONValue? = nil) async throws -> T {
        let url = base.appending(path: "api/\(path)")
        var request = URLRequest(url: query.isEmpty ? url : url.appending(queryItems: query), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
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
            throw ApiError(status: status, message: "That address answered, but not like an agent-pack server. If it is one, it may need updating.")
        }
    }
}
