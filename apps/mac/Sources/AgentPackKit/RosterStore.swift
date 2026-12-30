import Foundation
import Observation

/// Everything the window and the menu show, and every change they make.
@MainActor
@Observable
public final class RosterStore {
    public enum Phase: Equatable { case signedOut, loading, ready }

    public private(set) var phase = Phase.signedOut
    public private(set) var me: Client.Me?
    /// Every record, archived ones too.
    private var all: [Kind: [Record<AnyContents>]] = [:]
    /// What each roster runs right now: member id to the version it pinned when it was published.
    public private(set) var running: [String: [String: Int]] = [:]
    /// History and published contents of records someone has opened.
    public private(set) var versions: [Key: [Version]] = [:]
    public private(set) var published: [Key: JSONValue] = [:]
    /// Models to choose from. Empty until it loads, or when the server is too old to have it.
    public internal(set) var catalog = ModelCatalog()
    public var error: String?
    /// Something worth saying once, such as a publish that changed nothing.
    public var notice: String?

    /// Who and which team the menu strip shows.
    public var agentId: String?
    public var rosterId: String?

    @ObservationIgnored public private(set) var client: Client?
    /// Changes go out one at a time, in order. While any are waiting, the server's copy is behind what's on screen.
    @ObservationIgnored private var queue: Task<Void, Never>?
    @ObservationIgnored private var waiting: [Key: Int] = [:]
    @ObservationIgnored private var generation = 0

    public init() {}

    public var canWrite: Bool { me?.canWrite ?? false }

    // MARK: Reading

    public func list<D: Draft>(_: D.Type = D.self, archived: Bool = false) -> [Record<D>] {
        (all[D.kind] ?? []).filter { $0.archived == archived }.map(Record.init)
    }
    /// Archived records are found too, so whatever still points at one can name it.
    public func find<D: Draft>(_ id: String?, _: D.Type = D.self) -> Record<D>? {
        (all[D.kind] ?? []).first { $0.id == id }.map(Record.init)
    }
    public func has(_ key: Key) -> Bool { all[key.kind]?.contains { $0.id == key.id } ?? false }
    public func count(_ kind: Kind) -> Int { (all[kind] ?? []).count { !$0.archived } }
    public func name(_ key: Key) -> String { all[key.kind]?.first { $0.id == key.id }?.draft.name ?? key.id }

    public var rosters: [Record<Roster>] { list() }
    public var agents: [Record<Agent>] { list() }
    public var roster: Record<Roster>? { find(rosterId) }
    public var agent: Record<Agent>? { find(agentId) }

    /// Drafts that point at this record.
    public func users(of key: Key) -> [Key] {
        switch key.kind {
        case .agents: rosters.filter { $0.draft.members.contains { $0.id == key.id } }.map(\.key)
        case .skills, .context, .tools: agents.filter { $0.draft.carried(Slot(rawValue: key.kind.rawValue)!).contains { $0.id == key.id } }.map(\.key)
        case .models:
            agents.filter { agent in find(key.id, Model.self).map { agent.draft.models.contains($0.draft.ref) } ?? false }.map(\.key)
        case .rosters: []
        }
    }

    public struct Stale: Equatable, Identifiable, Sendable {
        public let id, name: String
        public let running, latest: Int
    }

    /// Members the published roster still runs an older version of.
    public func stale(in rosterId: String) -> [Stale] {
        let pins = running[rosterId] ?? [:]
        return agents.compactMap { agent in
            guard let pin = pins[agent.id], let latest = agent.latestVersion, latest > pin else { return nil }
            return Stale(id: agent.id, name: agent.draft.name, running: pin, latest: latest)
        }
    }

    // MARK: Connecting

    public func start() async {
        guard let connection = Connection.load() else { return }
        await connect(connection)
    }

    /// Checks the key before keeping it. Throws what to tell the person.
    public func signIn(_ connection: Connection) async throws {
        guard let client = Client(connection) else {
            throw ApiError(status: 0, message: "Use an https address, or http://localhost for a server on this Mac, and paste a key.")
        }
        _ = try await client.me()
        try connection.save()
        await connect(connection)
    }

    public func signOut() {
        Connection.clear()
        reset()
    }

    private func reset() {
        generation += 1
        client = nil; me = nil; phase = .signedOut
        all = [:]; running = [:]; versions = [:]; published = [:]; waiting = [:]
        agentId = nil; rosterId = nil; error = nil; notice = nil
    }

    private func connect(_ connection: Connection) async {
        reset()
        guard let client = Client(connection) else { return }
        self.client = client
        phase = .loading
        await reload()
    }

    public func reload() async {
        guard let client else { return }
        let generation = generation
        do {
            async let me = client.me()
            let fresh = try await withThrowingTaskGroup(of: (Kind, [Record<AnyContents>]).self) { group in
                for kind in Kind.allCases { group.addTask { (kind, try await client.all(kind)) } }
                var found: [Kind: [Record<AnyContents>]] = [:]
                for try await (kind, records) in group { found[kind] = records }
                return found
            }
            let who = try await me
            guard generation == self.generation else { return }
            self.me = who
            for (kind, records) in fresh {
                // A record with edits on their way keeps what's on screen; the save brings its copy up to date.
                let merged = records.map { new in waiting[Key(kind, new.id)] == nil ? new : all[kind]?.first { $0.id == new.id } ?? new }
                // Open pages reload their history when a version appears.
                for new in merged where all[kind]?.first(where: { $0.id == new.id })?.latestVersion != new.latestVersion { versions[Key(kind, new.id)] = nil }
                if all[kind] != merged { all[kind] = merged }
            }
            if roster == nil { rosterId = rosters.first?.id }
            if agent == nil { agentId = roster?.draft.members.first?.id ?? agents.first?.id }
            error = nil
            phase = .ready
            if catalog.models.isEmpty { Task { if let found = try? await client.catalog() { catalog = found } } }
            for roster in rosters where roster.latestVersion != nil { await loadRunning(roster.id) }
        } catch {
            guard generation == self.generation else { return }
            fail(error)
        }
    }

    private func loadRunning(_ id: String) async {
        guard let data = try? await client?.latest(Key(.rosters, id)) else { return }
        running[id] = Roster(json: data).members.reduce(into: [:]) { $0[$1.id] = $1.version }
    }

    /// History and the published contents, for a record someone opened. Without them those parts just don't show.
    public func loadVersions(_ key: Key) async {
        guard let client, let record = all[key.kind]?.first(where: { $0.id == key.id }), record.latestVersion != nil else { return }
        guard versions[key]?.first?.version != record.latestVersion else { return }
        async let list = client.versions(key)
        async let data = client.latest(key)
        guard let found = try? await (list, data) else { return }
        (versions[key], published[key]) = found
    }

    // MARK: Changing

    /// Shows the change at once, then makes it to the server's latest copy, so an edit made elsewhere to another
    /// field isn't undone. `change` runs more than once.
    public func edit<D: Draft>(_ record: Record<D>, _ change: @escaping @MainActor (inout D) -> Void) { edit(record.id, change) }

    public func edit<D: Draft>(_ id: String, _ change: @escaping @MainActor (inout D) -> Void) {
        let key = Key(D.kind, id)
        guard canWrite, let client, var shown: Record<D> = find(id) else { return }
        let before = shown.draft
        change(&shown.draft)
        guard shown.draft != before else { return }
        shown.dirty = true
        replace(key, Record(shown))
        waiting[key, default: 0] += 1
        enqueue { store in
            do {
                var record: Record<D> = try await client.get(key)
                change(&record.draft)
                store.settle(key, Record(try await client.save(key, record.draft)))
            } catch {
                store.settle(key, try? await client.get(key))
                store.fail(error)
            }
        }
    }

    private func settle(_ key: Key, _ record: Record<AnyContents>?) {
        let left = (waiting[key] ?? 1) - 1
        waiting[key] = left > 0 ? left : nil
        if left <= 0, let record { replace(key, record) }
    }

    private func replace(_ key: Key, _ record: Record<AnyContents>) {
        if let i = all[key.kind]?.firstIndex(where: { $0.id == key.id }) { all[key.kind]?[i] = record }
    }

    /// Starts a draft. Throws what to tell the person.
    public func create(_ key: Key) async throws {
        guard canWrite, let client else { return }
        guard Kind.isId(key.id) else { throw ApiError(status: 0, message: "Use lowercase letters, numbers and dashes, up to 64.") }
        do {
            let taken: Record<AnyContents> = try await client.get(key)
            throw ApiError(status: 0, message: "There's already \(taken.archived ? "an archived" : "a") \(key.kind.noun) called \(key.id).")
        } catch let error as ApiError where error.status == 404 {}
        let record = try await client.save(key, AnyContents(json: key.kind.blank(key.id)))
        all[key.kind] = ((all[key.kind] ?? []).filter { $0.id != key.id } + [record]).sorted { $0.id < $1.id }
    }

    /// Publishes after any edits still on their way.
    public func publish(_ key: Key, note: String? = nil) async {
        guard canWrite, let client else { return }
        error = nil
        await enqueue { store in
            // An edit that didn't save would be missing from the version, so stop and leave its error up.
            guard store.error == nil else { return }
            do {
                let result = try await client.publish(key, note: note)
                if !result.created { store.notice = "Nothing has changed since v\(result.version)." }
                store.replace(key, try await client.get(key))
                await store.loadVersions(key)
                if key.kind == .rosters { await store.loadRunning(key.id) }
            } catch { store.fail(error) }
        }.value
    }

    /// Republishing a roster is what makes it run its agents' newest versions.
    public func publishStale(_ rosterId: String) async {
        await publish(Key(.rosters, rosterId), note: "Picks up " + stale(in: rosterId).map { "\($0.id) v\($0.latest)" }.joined(separator: ", "))
    }

    public func setArchived(_ key: Key, _ archived: Bool) async {
        guard canWrite, let client else { return }
        error = nil
        await enqueue { store in
            do {
                try await client.setArchived(key, archived)
                store.replace(key, try await client.get(key))
                store.notice = "\(archived ? "Archived" : "Restored") \(store.name(key))."
                if store.roster?.archived != false { store.rosterId = store.rosters.first?.id }
                if store.agent?.archived != false { store.agentId = store.agents.first?.id }
            } catch { store.fail(error) }
        }.value
    }

    @discardableResult
    private func enqueue(_ work: @escaping @MainActor (RosterStore) async -> Void) -> Task<Void, Never> {
        let last = queue, generation = generation
        let task = Task { [weak self] in
            await last?.value
            guard let self, generation == self.generation else { return }
            await work(self)
        }
        queue = task
        return task
    }

    /// Waits for every edit made so far.
    public func finishSaving() async { await queue?.value }

    private func fail(_ error: Error) {
        if (error as? ApiError)?.status == 401 {
            // The saved login stays: the server may be a different one for now, and the CLI uses it too.
            reset()
            self.error = "The server didn't accept the saved key. Sign in with a new one."
        } else if error is URLError {
            self.error = "Can't reach \(client?.base.absoluteString ?? "the server"). Check that it's running, then reload."
        } else {
            self.error = error.localizedDescription
        }
    }
}
