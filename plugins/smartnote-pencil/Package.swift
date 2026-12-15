// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "SmartnotePencil",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "SmartnotePencil",
            targets: ["SmartNotePencilPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios")
    ],
    targets: [
        .target(
            name: "SmartNotePencilPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios")
            ],
            path: "ios/Sources/SmartNotePencilPlugin")
    ]
)
