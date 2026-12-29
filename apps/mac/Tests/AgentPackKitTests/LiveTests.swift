import AgentPackKit
import Foundation
import Testing

/// Runs against a real server when AGENT_PACK_TEST_URL and AGENT_PACK_TEST_TOKEN are set. It edits and publishes
/// the reviewer and the core roster, and adds records of its own, so point it at a copy of the database.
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
    let before = try #require(store.find("reviewer", Agent.self))
    let client = try #require(Client(live!))

    // Someone else changes another field while this app has the old copy.
    var theirs: Record<Agent> = try await client.get(Key(.agents, "reviewer"))
    let role = "Role \(UUID().uuidString.prefix(6))"
    theirs.draft.role = role
    _ = try await client.save(Key(.agents, "reviewer"), theirs.draft)

    let model = "ollama:test-\(UUID().uuidString.prefix(6).lowercased())"
    store.edit("reviewer") { (a: inout Agent) in a.models.append(model) }
    store.edit("reviewer") { (a: inout Agent) in a.move(model: model, by: -1) }
    store.edit("reviewer") { (a: inout Agent) in a.mission = "Is this safe to merge?" }
    #expect(store.find("reviewer", Agent.self)?.dirty == true)
    await store.publish(Key(.agents, "reviewer"), note: "Mac app test")

    #expect(store.error == nil)
    let after = try #require(store.find("reviewer", Agent.self))
    #expect(after.latestVersion == before.nextVersion)
    #expect(!after.dirty)
    #expect(after.draft.role == role)
    #expect(after.draft.mission == "Is this safe to merge?")
    #expect(after.draft.models.contains(model))

    #expect(store.stale(in: "core").contains { $0.id == "reviewer" })
    await store.publishStale("core")
    #expect(store.stale(in: "core").isEmpty)

    // A bad edit is refused, explained, and put back.
    store.edit("reviewer") { (a: inout Agent) in a.models = ["not a ref"] }
    await store.finishSaving()
    #expect(store.error != nil)
    #expect(store.find("reviewer", Agent.self)?.draft.models == after.draft.models)
}

@MainActor
@Test(.enabled(if: live != nil)) func createsArchivesAndKeepsHistory() async throws {
    let store = RosterStore()
    let file = FileManager.default.temporaryDirectory.appending(path: "agent-pack-live-\(UUID().uuidString).json")
    setenv("AGENT_PACK_CONFIG", file.path, 1)
    defer { try? FileManager.default.removeItem(at: file) }
    try await store.signIn(live!)
    let suffix = UUID().uuidString.prefix(6).lowercased()

    for kind in Kind.allCases {
        let key = Key(kind, "test-\(suffix)")
        try await store.create(key)
        #expect(store.has(key), "\(kind)")
        await #expect(throws: ApiError.self) { try await store.create(key) }
    }
    await #expect(throws: ApiError.self) { try await store.create(Key(.skills, "Not An Id")) }

    let id = "test-\(suffix)", skill = Key(.skills, id), agent = Key(.agents, id)
    store.edit(id) { (s: inout Skill) in s.body = "one\ntwo\n" }
    store.edit(id) { (a: inout Agent) in a.equip(id, in: .skills); a[words: "owns"].add("Testing") }
    #expect(store.users(of: skill) == [agent])

    // The agent can't go out before its skill does.
    await store.publish(agent)
    #expect(store.error?.contains(id) == true)
    await store.publish(skill, note: "First")
    await store.publish(agent)
    #expect(store.error == nil)
    #expect(store.versions[skill]?.map(\.note) == ["First"])
    #expect(store.versions[skill]?.first?.date != nil)

    store.edit(id) { (s: inout Skill) in s.body = "one\nthree\n" }
    await store.finishSaving()
    let draft = try #require(store.find(id, Skill.self))
    let lines = Changes.between(published: try #require(store.published[skill]), draft: draft.draft.json)
    #expect(lines.filter { $0.sort == .added }.map { $0.text.trimmingCharacters(in: .whitespaces) } == ["three"])
    await store.publish(skill, note: "Second")
    #expect(store.versions[skill]?.map(\.version) == [2, 1])

    store.edit(id) { (t: inout Tool) in t.config = .object(["command": .string("npx"), "args": .array([.string("-y")])]); t[words: "env"].add("API_KEY") }
    store.edit(id) { (m: inout Model) in m.ref = "ollama:\(id)"; m.json["contextTokens"] = .int(32000); m.json["inputPricePerMTok"] = .double(0.25) }
    store.edit(id) { (r: inout Roster) in r.add(id) }
    await store.finishSaving()
    #expect(store.error == nil)
    #expect(store.model("ollama:\(id)")?.contextTokens == 32000)

    for kind in Kind.allCases {
        let key = Key(kind, id), before = store.count(kind)
        await store.setArchived(key, true)
        #expect(store.count(kind) == before - 1)
        #expect(store.has(key))
    }
    await store.setArchived(skill, false)
    #expect(store.find(id, Skill.self)?.archived == false)
    await store.setArchived(skill, true)
    #expect(store.error == nil)
}
