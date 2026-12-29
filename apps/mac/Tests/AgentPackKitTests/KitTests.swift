@testable import AgentPackKit
import Foundation
import Testing

private func agent(_ json: String) throws -> Agent { Agent(json: try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))) }

@Test func drawsTheSameCharactersAsTheWebApp() throws {
    let looks = try JSONDecoder().decode([String: Cast.Look].self, from: Data(PackageResources.looks_json))
    #expect(looks.count >= 20)
    for (id, look) in looks { #expect(Cast.shared.look(of: id) == look, "\(id)") }
}

@Test func everySpriteIsWhole() {
    let cast = Cast.shared
    for name in Set(cast.core.values.map(\.head) + cast.spare) {
        #expect(cast.head(name).count == 16)
        #expect(cast.head(name).allSatisfy { $0.count == 16 })
    }
}

@Test func editsKeepFieldsTheAppDoesntKnow() throws {
    var a = try agent(#"{"name":"R","future":{"x":[1,2.5,null,true]},"loadout":{"skills":[{"id":"a","version":3}],"tools":[{"id":"gh","allow":["get_pr"]}],"models":["a:1","b:2"],"params":{"temperature":0.2},"targets":["hum"]}}"#)
    let future = a.json["future"]
    a.equip("b", in: .skills)
    a.equip("b", in: .skills)
    a.equip("files", in: .tools)
    a.effort = "high"
    #expect(a.carried(.skills).map(\.id) == ["a", "b"])
    #expect(a.carried(.skills)[0].version == 3)
    #expect(a.carried(.tools)[0].allow == ["get_pr"])
    #expect(a.json["future"] == future)
    #expect(a.json["loadout"]?["params"]?["temperature"] == .double(0.2))
    #expect(a.json["loadout"]?["targets"]?.strings == ["hum"])
    a.effort = nil
    #expect(a.json["loadout"]?["params"] == .object(["temperature": .double(0.2)]))
    a.unequip("a", from: .skills)
    #expect(a.carried(.skills).map(\.id) == ["b"])
}

@Test func modelsMoveWithinTheLadder() throws {
    var a = try agent(#"{"name":"R","loadout":{"models":["a:1","b:2","c:3"]}}"#)
    a.move(model: "c:3", by: -1)
    #expect(a.models == ["a:1", "c:3", "b:2"])
    a.move(model: "a:1", by: -1)
    a.move(model: "gone:0", by: 1)
    #expect(a.models == ["a:1", "c:3", "b:2"])
}

private func json(_ text: String) throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)) }

@Test func rewordingALineFindsItByWhatItSaid() {
    var words = Words(["a", "b", "c"])
    words.replace("b", with: "B")
    words.replace("gone", with: "x")
    words.add("a")
    words.add("d")
    words.remove("c")
    #expect(words.items == ["a", "B", "d"])
    words.replace("B", with: "")
    words.replace("d", with: "a")
    #expect(words.items == ["a"])
}

@Test func publishingAloneIsNotAChange() throws {
    let published = try json(#"{"name":"R","members":[{"id":"a","version":3}]}"#)
    #expect(Changes.between(published: published, draft: try json(#"{"members":[{"id":"a"}],"name":"R"}"#)).isEmpty)
}

@Test func changesShowTheLineThatChangedInALongText() throws {
    let body = (1 ... 40).map { "line \($0)" }
    var edited = body
    edited[19] = "line twenty"
    let lines = Changes.between(published: .object(["body": .string(body.joined(separator: "\n"))]), draft: .object(["body": .string(edited.joined(separator: "\n"))]))
    #expect(lines.filter { $0.sort == .removed }.map { $0.text.trimmingCharacters(in: .whitespaces) } == ["line 20"])
    #expect(lines.filter { $0.sort == .added }.map { $0.text.trimmingCharacters(in: .whitespaces) } == ["line twenty"])
    #expect(lines.count { $0.sort == .same } == 4)
    #expect(lines.first?.sort == .gap && lines.last?.sort == .gap)
}

@Test func configurationMustBeAnObject() {
    #expect(JSONValue.object(from: " \n") == .object([:]))
    #expect(JSONValue.object(from: #"{"args":["-y"]}"#)?["args"]?.strings == ["-y"])
    #expect(JSONValue.object(from: "[1]") == nil)
    #expect(JSONValue.object(from: "{“a”: 1}") == nil)
}

@Test func numbersIdsAndSecretNamesFollowTheServersRules() {
    #expect(Model.parse("200000", whole: true) == .int(200_000))
    #expect(Model.parse("0", whole: true) == nil)
    #expect(Model.parse("2.5", whole: true) == nil)
    #expect(Model.parse("2.5", whole: false) == .double(2.5))
    #expect(Model.parse("0", whole: false) == .int(0))
    #expect(Model.parse("-1", whole: false) == nil)
    #expect(Model.parse("nan", whole: false) == nil)
    #expect(Kind.isId("ux-designer") && !Kind.isId("UX") && !Kind.isId("-x") && !Kind.isId(""))
    #expect(Tool.isEnvName("LINEAR_API_KEY") && !Tool.isEnvName("sk-123"))
}

@Test func modelRefsMatchTheServersRule() {
    #expect(Model.isRef("ollama:qwen3-coder:30b"))
    #expect(!Model.isRef("claude-sonnet"))
    #expect(!Model.isRef("Anthropic:x"))
    #expect(!Model.isRef("anthropic:"))
}

@Test func keysOnlyTravelOverHttpsOrToThisMac() {
    #expect(Client.address("https://packs.example.com") != nil)
    #expect(Client.address(" http://localhost:8790 ") != nil)
    #expect(Client.address("http://packs.example.com") == nil)
    #expect(Client.address("localhost:8790") == nil)
}

@Test func loginIsSavedForThisUserOnly() throws {
    let file = FileManager.default.temporaryDirectory.appending(path: "agent-pack-\(UUID().uuidString)/config.json")
    defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    for token in ["first", "second"] {
        try Connection(url: "http://localhost:1", token: token).save(to: file)
        #expect(try JSONDecoder().decode(Connection.self, from: Data(contentsOf: file)).token == token)
        #expect(try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? Int == 0o600)
    }
}

@MainActor
@Test func onlyListedProvidersAreChecked() throws {
    let store = RosterStore()
    #expect(store.modelWarning("anthropic:claude-typo") == nil, "nothing is flagged until the list has loaded")
    store.catalog = try JSONDecoder().decode(ModelCatalog.self, from: Data("""
    {"providers":["anthropic"],"models":[
      {"ref":"anthropic:claude-new","name":"Claude New","contextTokens":1000000,"inputPricePerMTok":2,"outputPricePerMTok":10},
      {"ref":"anthropic:claude-old","name":"Claude Old","deprecated":true},
      {"ref":"claude:opus","name":"Claude plan, Opus"}]}
    """.utf8))
    #expect(store.modelWarning("anthropic:claude-new") == nil)
    #expect(store.modelWarning("anthropic:claude-typo") != nil)
    #expect(store.modelWarning("anthropic:claude-old") != nil)
    #expect(store.modelWarning("ollama:qwen3-coder:30b") == nil)
    #expect(store.model("anthropic:claude-new")?.contextTokens == 1_000_000)
    #expect(store.modelChoices(without: ["claude:opus"]).map(\.ref) == ["anthropic:claude-new"])
}

@Test func rostersAreCalledTeams() {
    #expect(Kind.rosters.title == "Teams")
    #expect(Kind.rosters.noun == "team")
    #expect(Kind.rosters.rawValue == "rosters", "the API keeps its name")
}
