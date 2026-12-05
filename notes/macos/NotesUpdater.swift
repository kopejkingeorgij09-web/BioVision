import AppKit
import CryptoKit
import Darwin

struct NotesMacRelease: Decodable {
    let url: URL
    let version: String
    let code: Int
    let sha256: String
    let signature: String

    func validate(current: Int) throws {
        let root = "https://github.com/kopejkingeorgij09-web/BioVision/releases/download/"
        guard code > current, version.range(of: #"^\d{1,5}\.\d{1,5}\.\d{1,5}$"#, options: .regularExpression) != nil,
              url.absoluteString == root + "polya-v\(version)/Polya-macOS-\(version).zip",
              sha256.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil,
              let signed = Data(base64Encoded: signature) else { throw NotesUpdater.failure("Получены неверные данные обновления.") }
        let key = try Curve25519.Signing.PublicKey(rawRepresentation: Data(base64Encoded: "fLmYUbwpQ61E6efTYqOj4a88/oQsV/HpuLXVBIzoy8Q=")!)
        let statement = Data("polya-update-v1\nmacos\n\(version)\n\(code)\n\(sha256)\n".utf8)
        guard key.isValidSignature(signed, for: statement) else { throw NotesUpdater.failure("Подпись обновления не прошла проверку.") }
    }
}

@MainActor
final class NotesUpdater {
    private var running = false

    func install(_ body: Any, status: @escaping (String, String) -> Void, prepare: @escaping () async throws -> Void) {
        guard !running else { return }
        running = true
        status("downloading", "Скачиваю и проверяю обновление…")
        Task {
            var staging: URL?
            do {
                let release = try JSONDecoder().decode(NotesMacRelease.self, from: JSONSerialization.data(withJSONObject: body))
                let installed = Bundle.main.bundleURL.resolvingSymlinksInPath()
                let current = Self.buildNumber(Bundle.main)
                try release.validate(current: current)
                let stage = try Self.createStage(beside: installed)
                staging = stage
                try await Self.downloadAndStage(release, in: stage)
                try await prepare()
                status("installing", "Устанавливаю обновление и перезапускаю «Поля»…")
                guard let executable = Bundle.main.executableURL else { throw Self.failure("Не найдено установленное приложение.") }
                let helper = Process()
                helper.executableURL = executable
                helper.arguments = ["--apply-polya-update", String(getpid()), stage.path, release.version, String(release.code)]
                try helper.run()
                NSApp.terminate(nil)
            } catch {
                if let staging { try? FileManager.default.removeItem(at: staging) }
                running = false
                status("error", "Не удалось обновить «Поля». " + error.localizedDescription)
            }
        }
    }

    nonisolated static func failure(_ text: String) -> NSError {
        NSError(domain: "PolyaUpdate", code: 1, userInfo: [NSLocalizedDescriptionKey: text])
    }

    private nonisolated static func buildNumber(_ bundle: Bundle) -> Int {
        Int(bundle.infoDictionary?["CFBundleVersion"] as? String ?? "") ?? 0
    }

    private nonisolated static func createStage(beside installed: URL) throws -> URL {
        let parent = installed.deletingLastPathComponent()
        guard installed.pathExtension == "app", !installed.path.hasPrefix("/Volumes/"),
              !installed.pathComponents.contains("AppTranslocation"), FileManager.default.isWritableFile(atPath: parent.path) else {
            throw failure("Для обновления перенеси «Поля» в папку «Программы», доступную для записи, и открой оттуда.")
        }
        let stage = parent.appendingPathComponent(".polya-update-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        return stage
    }

    private nonisolated static func downloadAndStage(_ release: NotesMacRelease, in stage: URL) async throws {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 45
        config.timeoutIntervalForResource = 10 * 60
        let session = URLSession(configuration: config)
        defer { session.finishTasksAndInvalidate() }
        let (archive, response) = try await session.download(from: release.url)
        defer { try? FileManager.default.removeItem(at: archive) }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, let url = http.url,
              url.scheme == "https", ["github.com", "release-assets.githubusercontent.com"].contains(url.host ?? "") else {
            throw failure("Не удалось скачать установщик.")
        }
        let size = try archive.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size > 0, size <= 250 * 1024 * 1024 else { throw failure("Размер установщика вне допустимого диапазона.") }
        let file = try FileHandle(forReadingFrom: archive)
        defer { try? file.close() }
        var hash = SHA256()
        while let block = try file.read(upToCount: 1024 * 1024), !block.isEmpty { hash.update(data: block) }
        guard hash.finalize().map({ String(format: "%02x", $0) }).joined() == release.sha256 else {
            throw failure("Контрольная сумма установщика не совпала. Попробуй скачать заново.")
        }
        try run("/usr/bin/ditto", ["-x", "-k", archive.path, stage.path])
        try verifyApp(in: stage, version: release.version, code: release.code)
    }

    private nonisolated static func verifyApp(in stage: URL, version: String, code: Int) throws {
        let candidate = stage.appendingPathComponent("Polya.app", isDirectory: true)
        guard candidate.resolvingSymlinksInPath().path == candidate.path,
              let bundle = Bundle(url: candidate), bundle.bundleIdentifier == "org.biovision.notes", buildNumber(bundle) == code,
              bundle.infoDictionary?["CFBundleShortVersionString"] as? String == version else {
            throw failure("Идентификатор приложения или версия в установщике не совпали.")
        }
        try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", candidate.path])
    }

    static func applyPendingUpdate(_ arguments: [String]) -> Int32? {
        guard arguments.first == "--apply-polya-update" else { return nil }
        guard arguments.count == 5, let pid = Int32(arguments[1]), pid > 1, pid != getpid(), let code = Int(arguments[4]) else { return 64 }
        let installed = Bundle.main.bundleURL.resolvingSymlinksInPath()
        let staging = URL(fileURLWithPath: arguments[2], isDirectory: true).standardizedFileURL
        let stageName = staging.lastPathComponent
        let prefix = ".polya-update-"
        guard staging.deletingLastPathComponent().path == installed.deletingLastPathComponent().path,
              stageName.hasPrefix(prefix), UUID(uuidString: String(stageName.dropFirst(prefix.count))) != nil,
              staging.resolvingSymlinksInPath().path == staging.path, code > buildNumber(Bundle.main) else { return 64 }
        let candidate = staging.appendingPathComponent("Polya.app", isDirectory: true)
        var swapped = false
        var stopped = false
        do {
            try verifyApp(in: staging, version: arguments[3], code: code)
            let deadline = Date().addingTimeInterval(30)
            while kill(pid, 0) == 0 {
                guard Date() < deadline else { throw failure("Предыдущая копия «Полей» ещё работает.") }
                Thread.sleep(forTimeInterval: 0.1)
            }
            stopped = true
            try exchange(installed, candidate)
            swapped = true
            try run("/usr/bin/open", ["-n", "-a", installed.path])
            try? FileManager.default.removeItem(at: staging)
            return 0
        } catch {
            if swapped, (try? exchange(installed, candidate)) == nil { return 1 }
            try? FileManager.default.removeItem(at: staging)
            if stopped { try? run("/usr/bin/open", ["-n", "-a", installed.path]) }
            return 1
        }
    }

    nonisolated static func exchange(_ installed: URL, _ candidate: URL) throws {
        let result = installed.withUnsafeFileSystemRepresentation { a in
            candidate.withUnsafeFileSystemRepresentation { b in
                renameatx_np(AT_FDCWD, a, AT_FDCWD, b, UInt32(RENAME_SWAP))
            }
        }
        if result != 0 { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
    }

    private nonisolated static func run(_ program: String, _ arguments: [String]) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: program)
        process.arguments = arguments
        try process.run()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw failure("Не удалось завершить установку приложения.") }
    }
}
