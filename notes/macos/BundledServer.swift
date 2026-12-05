import Foundation
import Network

enum NotesOrigin {
    // IndexedDB, local storage and account sessions are keyed by this origin.
    static let host = "127.0.0.1"
    static let port: UInt16 = 17439
    static let url = URL(string: "http://\(host):\(port)")!

    static func contains(_ url: URL) -> Bool {
        url.scheme == self.url.scheme && url.host == host && url.port == Int(port)
    }
}

final class BundledServer {
    private let directory: URL
    private let listener: NWListener
    private let queue = DispatchQueue(label: "org.biovision.notes.web-assets")
    private static let mime = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "svg": "image/svg+xml", "webmanifest": "application/manifest+json",
        "json": "application/json", "woff": "font/woff", "woff2": "font/woff2",
        "ttf": "font/ttf", "wasm": "application/wasm"
    ]

    init(directory: URL) throws {
        self.directory = directory.resolvingSymlinksInPath()
        let parameters = NWParameters.tcp
        let port = NWEndpoint.Port(rawValue: NotesOrigin.port)!
        parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(NotesOrigin.host), port: port)
        listener = try NWListener(using: parameters)
    }

    func start(onState: @escaping (NWListener.State) -> Void) {
        listener.stateUpdateHandler = onState
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: self.queue)
            self.readHeaders(from: connection)
        }
        listener.start(queue: queue)
    }

    func stop() { listener.cancel() }

    private func readHeaders(from connection: NWConnection, prefix: Data = Data()) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, ended, error in
            guard let self, error == nil, let data else { connection.cancel(); return }
            let bytes = prefix + data
            if bytes.count > 16384 {
                self.send("431 Request Header Fields Too Large", to: connection)
            } else if let end = bytes.range(of: Data("\r\n\r\n".utf8)) {
                self.serve(String(decoding: bytes[..<end.lowerBound], as: UTF8.self), to: connection)
            } else if ended {
                connection.cancel()
            } else {
                self.readHeaders(from: connection, prefix: bytes)
            }
        }
    }

    private func serve(_ headers: String, to connection: NWConnection) {
        let lines = headers.components(separatedBy: "\r\n")
        let request = lines.first?.split(separator: " ") ?? []
        let expectedHost = "host: \(NotesOrigin.host):\(NotesOrigin.port)"
        guard request.count == 3, ["GET", "HEAD"].contains(request[0]),
              lines.dropFirst().contains(where: { $0.lowercased() == expectedHost }),
              let path = URLComponents(string: String(request[1]))?.path, path.hasPrefix("/") else {
            send("400 Bad Request", to: connection); return
        }
        let components = (path == "/" ? "index.html" : String(path.dropFirst())).components(separatedBy: "/")
        guard components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." && !$0.contains("\\") }) else {
            send("404 Not Found", to: connection); return
        }
        let file = components.reduce(directory) { $0.appendingPathComponent($1) }.resolvingSymlinksInPath()
        guard file.path.hasPrefix(directory.path + "/"),
              let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            send("404 Not Found", to: connection); return
        }
        send("200 OK", to: connection, data: data,
             mime: Self.mime[file.pathExtension] ?? "application/octet-stream", head: request[0] == "HEAD")
    }

    private func send(_ status: String, to connection: NWConnection, data: Data = Data(),
                      mime: String = "text/plain", head: Bool = false) {
        let header = [
            "HTTP/1.1 " + status, "Connection: close", "Content-Type: " + mime,
            "Content-Length: \(data.count)", "X-Content-Type-Options: nosniff", "Cache-Control: no-cache", "", ""
        ].joined(separator: "\r\n")
        connection.send(content: Data(header.utf8) + (head ? Data() : data), contentContext: .finalMessage,
                        isComplete: true, completion: .contentProcessed { _ in connection.cancel() })
    }
}
