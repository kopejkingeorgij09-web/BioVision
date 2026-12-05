import CryptoKit
import Foundation

let args = Array(CommandLine.arguments.dropFirst())
guard args.count == 4, let code = Int(args[2]), code > 0,
      args[1].range(of: #"^\d{1,5}\.\d{1,5}\.\d{1,5}$"#, options: .regularExpression) != nil else {
    fputs("Usage: swift sign-update.swift PRIVATE_KEY VERSION BUILD ASSET_DIRECTORY\n", stderr)
    exit(64)
}
let version = args[1]
let directory = URL(fileURLWithPath: args[3], isDirectory: true)
let key = try Curve25519.Signing.PrivateKey(rawRepresentation: Data(contentsOf: URL(fileURLWithPath: args[0])))
guard key.publicKey.rawRepresentation.base64EncodedString() == "fLmYUbwpQ61E6efTYqOj4a88/oQsV/HpuLXVBIzoy8Q=" else {
    fputs("Release key does not match the key embedded in the installed updaters.\n", stderr)
    exit(1)
}
let files = [
    "macos": "Polya-macOS-\(version).zip",
    "android": "Polya-Android-\(version)-\(code).apk",
    "studentAndroid": "Polya-Sasha-Android-\(version)-\(code).apk",
    "studentWindows": "Polya-Student-Windows-x64-\(version).exe",
]
var assets = [String: [String: String]]()
for (platform, name) in files {
    let url = directory.appendingPathComponent(name)
    guard FileManager.default.fileExists(atPath: url.path) else { continue }
    let file = try FileHandle(forReadingFrom: url)
    defer { try? file.close() }
    var hash = SHA256()
    while let block = try file.read(upToCount: 1024 * 1024), !block.isEmpty { hash.update(data: block) }
    let digest = hash.finalize().map { String(format: "%02x", $0) }.joined()
    let statement = Data("polya-update-v1\n\(platform)\n\(version)\n\(code)\n\(digest)\n".utf8)
    let signature = try key.signature(for: statement).base64EncodedString()
    assets[platform] = ["sha256": digest, "signature": signature]
}
guard !assets.isEmpty else { fputs("No release packages found.\n", stderr); exit(1) }
let json = try JSONSerialization.data(withJSONObject: ["version": version, "code": code, "assets": assets], options: [.prettyPrinted, .sortedKeys])
FileHandle.standardOutput.write(json)
FileHandle.standardOutput.write(Data("\n".utf8))
