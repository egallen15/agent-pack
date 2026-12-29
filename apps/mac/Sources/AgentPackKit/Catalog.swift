import Foundation

/// The public list of models to choose from. Agents store a plain ref, so any other ref still works.
public struct ModelCatalog: Decodable, Equatable, Sendable {
    public struct Entry: Decodable, Equatable, Sendable {
        public let ref, name: String
        public let contextTokens: Int?
        public let inputPricePerMTok, outputPricePerMTok: Double?
        public let deprecated: Bool?
    }

    public var models: [Entry] = []
    /// Providers whose whole list is known, so a ref missing from it is probably a typo.
    public var providers: [String] = []

    public init() {}

    public func find(_ ref: String) -> Entry? { models.first { $0.ref == ref } }
    public func checks(_ ref: String) -> Bool { providers.contains(Self.provider(ref)) }
    public static func provider(_ ref: String) -> String { String(ref.prefix { $0 != ":" }) }
}

/// What's known about a model, from the Models page or the public list.
public struct ModelFacts: Equatable, Sendable {
    public let ref, name: String
    public let contextTokens: Int?
    public let inputPrice, outputPrice: Double?
    public let strengths: [String]

    init(_ model: Model) {
        ref = model.ref; name = model.name; contextTokens = model.contextTokens; strengths = model.strengths
        inputPrice = Double(model.number("inputPricePerMTok")); outputPrice = Double(model.number("outputPricePerMTok"))
    }

    init(_ entry: ModelCatalog.Entry) {
        ref = entry.ref; name = entry.name; contextTokens = entry.contextTokens; strengths = []
        inputPrice = entry.inputPricePerMTok; outputPrice = entry.outputPricePerMTok
    }
}

public extension RosterStore {
    /// The Models page wins over the public list.
    func model(_ ref: String) -> ModelFacts? {
        list(Model.self).first { $0.draft.ref == ref }.map { ModelFacts($0.draft) } ?? catalog.find(ref).map(ModelFacts.init)
    }

    /// Your own models first, then the public list, without the taken ones or those being retired.
    func modelChoices(without taken: [String]) -> [ModelFacts] {
        let own = list(Model.self).map { ModelFacts($0.draft) }
        let listed = Set(own.map(\.ref) + taken)
        return own.filter { !taken.contains($0.ref) } + catalog.models.filter { $0.deprecated != true && !listed.contains($0.ref) }.map(ModelFacts.init)
    }

    /// Something to look at before trusting a ref, or nil. Only providers whose whole list is known can be checked.
    func modelWarning(_ ref: String) -> String? {
        if catalog.find(ref)?.deprecated == true { return "Being retired by its maker" }
        return model(ref) != nil || !catalog.checks(ref) ? nil : "Not in the model list. Check the spelling."
    }

    /// What to say under a ref someone typed instead of choosing.
    func typedModelNote(_ ref: String) -> String {
        modelWarning(ref) ?? (catalog.checks(ref) ? "Use this model" : "Use this ref as typed. \(ModelCatalog.provider(ref)) models can't be checked here.")
    }
}
