// swift-tools-version:6.0
import PackageDescription

// scripts/build-app.sh wraps the binary in agent-pack.app and adds the fonts.
let package = Package(
    name: "agent-pack-mac",
    platforms: [.macOS(.v14)],
    targets: [
        // Everything that isn't drawing: the API client, records, edits, and who looks like what. Tested.
        // cast.json is a link to packages/cast, so the web app and this one draw the same characters.
        .target(name: "AgentPackKit", resources: [.embedInCode("cast.json")]),
        .executableTarget(name: "AgentPackMac", dependencies: ["AgentPackKit"]),
        .testTarget(name: "AgentPackKitTests", dependencies: ["AgentPackKit"], resources: [.embedInCode("looks.json")]),
    ]
)
