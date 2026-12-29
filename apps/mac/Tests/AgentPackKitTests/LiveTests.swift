import AgentPackKit
import Foundation
import Testing

/// Runs against a real server when AGENT_PACK_TEST_URL and AGENT_PACK_TEST_TOKEN are set. It edits and publishes
/// the reviewer and the core roster, so point it at a copy of the database.
private let live: Connection? = {
    let env = ProcessInfo.processInfo.environment
    guard let url = env["AGENT_PACK_TEST_URL"], let token = env["AGENT_PACK_TEST_TOKEN"] else { return nil }
    return Connection(url: url, token: token)
}()

@MainActor
@Test(.enabled(if: live != nil)) func editsPublishAndReachTheRoster() async throws {
    let file = FileManager.default.temporaryDirectory.appending(path: "agent-pack-live-\(UUID().uuidString).json")
    setenv("AGENT_PACK_CONFIG", file.path, 1)
    defer { try? FileManager.default.removeItem(at: file) }

    let store = RosterStore()
    try await store.signIn(live!)
    #expect(store.phase == .ready)
    #expect(store.canWrite)
    let before = try #require(store.agents.first { $0.id == "reviewer" })
    let client = try #require(Client(live!))

    // Someone else changes another field while this app has the old copy.
    var theirs: Record<Agent> = try await client.get(.agents, "reviewer")
    let role = "Role \(UUID().uuidString.prefix(6))"
    theirs.draft.role = role
    _ = try await client.save(.agents, "reviewer", theirs.draft)

    let model = "ollama:test-\(UUID().uuidString.prefix(6).lowercased())"
    store.edit("reviewer") { $0.models.append(model) }
    store.edit("reviewer") { $0.move(model: model, by: -1) }
    store.edit("reviewer") { $0.mission = "Is this safe to merge?" }
    #expect(store.agents.first { $0.id == "reviewer" }?.dirty == true)
    await store.publishAgent("reviewer", note: "Mac app test")

    #expect(store.error == nil)
    let after = try #require(store.agents.first { $0.id == "reviewer" })
    #expect(after.latestVersion == before.nextVersion)
    #expect(!after.dirty)
    #expect(after.draft.role == role)
    #expect(after.draft.mission == "Is this safe to merge?")
    #expect(after.draft.models.contains(model))

    #expect(store.stale(in: "core").contains { $0.id == "reviewer" })
    await store.publishRoster("core")
    #expect(store.stale(in: "core").isEmpty)

    // A bad edit is refused, explained, and put back.
    store.edit("reviewer") { $0.models = ["not a ref"] }
    await store.finishSaving()
    #expect(store.error != nil)
    #expect(store.agents.first { $0.id == "reviewer" }?.draft.models == after.draft.models)
}
