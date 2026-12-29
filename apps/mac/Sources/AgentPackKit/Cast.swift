import Foundation

/// The cast, from packages/cast/src/cast.json. See DESIGN.md, "Drawing sprites".
public struct Cast: Decodable, Sendable {
    public struct Look: Decodable, Equatable, Sendable {
        public let head, body, accent, stage: String
    }

    public let colors: [String: String]
    public let inks: [String: String]
    public let costumes: [String]
    /// Left halves; `head(_:)` mirrors them.
    let heads: [String: [String]]
    let core: [String: Look]
    let spare: [String]
    public let items: [String: [String]]
    public let tail: [String]

    public static let shared: Cast = {
        do { return try JSONDecoder().decode(Cast.self, from: Data(PackageResources.cast_json)) }
        catch { fatalError("cast.json doesn't match Cast.swift: \(error)") }
    }()

    public func head(_ name: String) -> [String] { (heads[name] ?? []).map { $0 + String($0.reversed()) } }

    /// An agent's character: the same rule as `lookOf` in packages/cast/src/index.ts, and tested against the same answers.
    public func look(of id: String) -> Look {
        if let look = core[id] { return look }
        var h: UInt32 = 0x811c_9dc5
        for unit in id.unicodeScalars { h = (h ^ unit.value) &* 0x0100_0193 }
        h = (h ^ (h >> 15)) &* 0x85eb_ca6b
        h = (h ^ (h >> 13)) &* 0xc2b2_ae35
        h ^= h >> 16
        let n = Int(h), body = n / 4 % 4, stage = 1 + n / 16 % 3, accent = 1 + stage % 3
        return Look(head: spare[n % spare.count], body: costumes[body], accent: costumes[(body + accent) % 4], stage: costumes[(body + stage) % 4])
    }
}
