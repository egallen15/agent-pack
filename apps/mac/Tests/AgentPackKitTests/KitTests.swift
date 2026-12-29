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
