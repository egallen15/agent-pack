import Foundation
import Observation

/// Everything both the window and the menu show, and every change they make.
@MainActor
@Observable
public final class RosterStore {
    public enum Phase: Equatable { case signedOut, loading, ready }

    public private(set) var phase = Phase.signedOut
    public private(set) var me: Client.Me?
    public private(set) var rosters: [Record<Roster>] = []
    public private(set) var agents: [Record<Agent>] = []
    public private(set) var skills: [Summary] = []
    public private(set) var docs: [Summary] = []
    public private(set) var tools: [Record<Tool>] = []
    public private(set) var models: [Record<Model>] = []
    /// Skills an agent has been shown with, for their descriptions.
    public private(set) var skillDetails: [String: Skill] = [:]
    /// What each roster runs right now: member id to the version it pinned when it was published.
    public private(set) var running: [String: [String: Int]] = [:]
    public private(set) var publishedOn: [String: Date] = [:]
    public var error: String?

    public var agentId: String?
    public var rosterId: String?

    @ObservationIgnored public private(set) var client: Client?
    /// Edits go out one at a time, in order. While any are waiting, the server's copy is behind what's on screen.
    @ObservationIgnored private var queue: Task<Void, Never>?
    @ObservationIgnored private var waiting: [String: Int] = [:]
    @ObservationIgnored private var generation = 0

    public init() {}

    public var canWrite: Bool { me?.canWrite ?? false }
    public var agent: Record<Agent>? { agents.first { $0.id == agentId } }
    public var roster: Record<Roster>? { rosters.first { $0.id == rosterId } }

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
        rosters = []; agents = []; skills = []; docs = []; tools = []; models = []
        skillDetails = [:]; running = [:]; publishedOn = [:]; waiting = [:]
        agentId = nil; rosterId = nil; error = nil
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
            async let rosters: [Record<Roster>] = client.all(.rosters)
            async let agents: [Record<Agent>] = client.all(.agents)
            async let tools: [Record<Tool>] = client.all(.tools)
            async let models: [Record<Model>] = client.all(.models)
            async let skills = client.list(.skills)
            async let docs = client.list(.context)
            let fresh = try await (me, rosters, agents, tools, models, skills, docs)
            guard generation == self.generation else { return }
            self.me = fresh.0
            self.rosters = fresh.1
            // An agent with edits on their way keeps what's on screen; the save brings its copy up to date.
            self.agents = fresh.2.map { new in waiting[new.id] == nil ? new : self.agents.first { $0.id == new.id } ?? new }
            (self.tools, self.models, self.skills, self.docs) = (fresh.3, fresh.4, fresh.5, fresh.6)
            skillDetails = [:]
            if roster == nil { rosterId = self.rosters.first?.id }
            if agent == nil { agentId = roster?.draft.members.first?.id ?? self.agents.first?.id }
            error = nil
            phase = .ready
            for roster in self.rosters where roster.latestVersion != nil { await loadRunning(roster.id) }
            await loadDetails()
        } catch {
            guard generation == self.generation else { return }
            fail(error)
        }
    }

    private func loadRunning(_ id: String) async {
        guard let published: Published<Roster> = try? await client?.latest(.rosters, id) else { return }
        running[id] = published.data.members.reduce(into: [:]) { $0[$1.id] = $1.version }
    }

    /// The date and skill descriptions for the agent on screen, which the lists don't carry. Missing ones just don't show.
    public func loadDetails() async {
        guard let client, let agent else { return }
        if agent.latestVersion != nil, publishedOn[agent.id] == nil {
            let published: Published<Agent>? = try? await client.latest(.agents, agent.id)
            publishedOn[agent.id] = published?.date
        }
        for skill in agent.draft.carried(.skills) where skillDetails[skill.id] == nil {
            let record: Record<Skill>? = try? await client.get(.skills, skill.id)
            skillDetails[skill.id] = record?.draft
        }
    }

    // MARK: Changing

    /// Shows the change at once, then makes it to the server's latest copy, so an edit made elsewhere to another
    /// field isn't undone. `change` runs more than once.
    public func edit(_ id: String, _ change: @escaping @MainActor (inout Agent) -> Void) {
        guard canWrite, let client, let i = agents.firstIndex(where: { $0.id == id }) else { return }
        let before = agents[i].draft
        change(&agents[i].draft)
        guard agents[i].draft != before else { return }
        agents[i].dirty = true
        waiting[id, default: 0] += 1
        enqueue { store in
            do {
                var record: Record<Agent> = try await client.get(.agents, id)
                change(&record.draft)
                record = try await client.save(.agents, id, record.draft)
                store.settle(id, record)
            } catch {
                store.settle(id, try? await client.get(.agents, id))
                store.fail(error)
            }
            await store.loadDetails()
        }
    }

    private func settle(_ id: String, _ record: Record<Agent>?) {
        let left = (waiting[id] ?? 1) - 1
        waiting[id] = left > 0 ? left : nil
        if left <= 0, let record { replace(record) }
    }

    private func replace(_ record: Record<Agent>) {
        if let i = agents.firstIndex(where: { $0.id == record.id }) { agents[i] = record }
    }

    /// Publishes after any edits still on their way.
    public func publishAgent(_ id: String, note: String? = nil) async {
        guard canWrite, let client else { return }
        error = nil
        await enqueue { store in
            // An edit that didn't save would be missing from the version, so stop and leave its error up.
            guard store.error == nil else { return }
            do {
                _ = try await client.publish(.agents, id, note: note)
                store.publishedOn[id] = nil
                store.replace(try await client.get(.agents, id))
            } catch {
                store.fail(error)
            }
            await store.loadDetails()
        }.value
    }

    /// Republishing a roster is what makes it run its agents' newest versions.
    public func publishRoster(_ id: String) async {
        guard canWrite, let client else { return }
        let note = "Picks up " + stale(in: id).map { "\($0.id) v\($0.latest)" }.joined(separator: ", ")
        error = nil
        await enqueue { store in
            do {
                _ = try await client.publish(.rosters, id, note: note)
                let record: Record<Roster> = try await client.get(.rosters, id)
                if let i = store.rosters.firstIndex(where: { $0.id == id }) { store.rosters[i] = record }
                await store.loadRunning(id)
            } catch { store.fail(error) }
        }.value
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

    public func model(_ ref: String) -> Model? { models.first { $0.draft.ref == ref }?.draft }
    public func tool(_ id: String) -> Tool? { tools.first { $0.id == id }?.draft }
    public func name(_ slot: Slot, _ id: String) -> String {
        let name = switch slot {
        case .skills: skills.first { $0.id == id }?.name
        case .context: docs.first { $0.id == id }?.name
        case .tools: tool(id)?.name
        }
        return name ?? id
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
