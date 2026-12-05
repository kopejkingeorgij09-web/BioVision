// Compile with macos/{BundledServer,LibraryMenu,NotesWebView}.swift.
// Pass a bundled Web directory and optionally a .polya fixture with one root text note.
// Tests use an ephemeral WKWebsiteDataStore.
import AppKit
import Network
import WebKit

struct TestFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
    init(_ message: String) { self.message = message }
}

// Supply a real file URL to WebKit exactly where the native picker returns it.
@MainActor
final class FixturePicker: NSObject, WKUIDelegate {
    let file: URL
    init(_ file: URL) { self.file = file }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        completionHandler([file])
    }
}

@main
@MainActor
enum MacSmoke {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        Task {
            do { try await run(); print("PASS native WKWebView, menus, text undo/redo, search, sync, backup import/export and PDF panels, origin") }
            catch { fputs("FAIL \(error.localizedDescription)\n", stderr); exit(1) }
            exit(0)
        }
        app.run()
    }

    static func run() async throws {
        guard (2...3).contains(CommandLine.arguments.count) else { throw TestFailure("Pass the bundled Web directory") }
        let directory = URL(fileURLWithPath: CommandLine.arguments[1])
        let server: BundledServer?
        if ProcessInfo.processInfo.environment["POLYA_SMOKE_RUNNING"] == "1" {
            // Use the running app's static server with a separate, ephemeral data
            // store. The generated worker identifies every file in this release.
            let (worker, _) = try await URLSession.shared.data(from: NotesOrigin.url.appendingPathComponent("sw.js"))
            guard worker == (try Data(contentsOf: directory.appendingPathComponent("sw.js"))) else {
                throw TestFailure("Running app has a different web bundle")
            }
            server = nil
        } else {
            let local = try BundledServer(directory: directory)
            server = local
            try await withCheckedThrowingContinuation { (ready: CheckedContinuation<Void, Error>) in
                var pending: CheckedContinuation<Void, Error>? = ready
                local.start { state in
                    switch state {
                    case .ready: pending?.resume(); pending = nil
                    case .failed(let error): pending?.resume(throwing: error); pending = nil
                    default: break
                    }
                }
            }
        }
        defer { server?.stop() }
        let browser = NotesWebView(dataStore: .nonPersistent())
        let menu = LibraryMenu(dispatch: browser.perform)
        NSApp.mainMenu = menu.main
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1024, height: 700),
                              styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        window.contentView = browser.view
        window.makeKeyAndOrderFront(nil)
        browser.loadLibrary()

        func js(_ script: String) async throws -> Any? { try await browser.view.evaluateJavaScript(script) }
        func wait(_ expression: String) async throws {
            for _ in 0..<100 {
                if let ready = try? await js(expression) as? Bool, ready { return }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            let detail = try? await js("document.body?.innerText.slice(0,800)")
            throw TestFailure("Timed out: \(expression)\n\(detail ?? "")")
        }
        func clickMenu(_ title: String) throws {
            for item in menu.main.items {
                guard let submenu = item.submenu else { continue }
                let index = submenu.indexOfItem(withTitle: title)
                if index != -1 { submenu.performActionForItem(at: index); return }
            }
            throw TestFailure("Missing menu item: " + title)
        }
        func dismissDialog() async throws { _ = try await js("document.getElementById('dialog').close()") }
        try await wait("location.origin === 'http://127.0.0.1:17439' && document.querySelector('.library-view h1')?.textContent === 'Моя библиотека'")
        for (command, title) in [("Избранное", "Избранное"), ("Недавние", "Недавние"), ("Моя библиотека", "Моя библиотека")] {
            try clickMenu(command)
            try await wait("document.querySelector('h1')?.textContent === '\(title)'")
        }
        try clickMenu("Новая папка…")
        try await wait("document.querySelector('dialog[open] select')?.value === 'folder'")
        _ = try await js("document.querySelector('dialog input').value = 'Проверка Mac'; document.querySelector('dialog form').requestSubmit()")
        try await wait("document.querySelector('h1')?.textContent === 'Проверка Mac'")
        for (command, title) in [("Поиск по заметкам…", "Поиск по заметкам"), ("Между устройствами…", "Между устройствами"),
                                 ("Настройки…", "Настройки"), ("Резервная копия…", "Резервная копия")] {
            try clickMenu(command)
            try await wait("document.querySelector('dialog[open] h2')?.textContent === '\(title)'")
            if command != "Резервная копия…" { try await dismissDialog() }
        }
        func cancelPanel(_ label: String) async throws {
            for _ in 0..<100 where window.sheets.isEmpty { try await Task.sleep(nanoseconds: 100_000_000) }
            guard let sheet = window.sheets.first else { throw TestFailure("Expected a native " + label + " panel") }
            if let panel = sheet as? NSSavePanel { panel.cancel(nil) }
            else { window.endSheet(sheet, returnCode: .cancel) }
            for _ in 0..<50 where !window.sheets.isEmpty { try await Task.sleep(nanoseconds: 100_000_000) }
        }
        _ = try await js("document.querySelector('dialog .primary').click()")
        try await cancelPanel("backup save")
        _ = try await js("[...document.querySelectorAll('dialog button')].find(b => b.textContent === 'Восстановить из файла').click()")
        try await cancelPanel("backup open")
        try await dismissDialog()
        if let path = CommandLine.arguments.dropFirst(2).first {
            let file = URL(fileURLWithPath: path)
            let bytes = try Data(contentsOf: file)
            guard bytes.count >= 19,
                  let size = Int(String(decoding: bytes[7..<19], as: UTF8.self)),
                  size > 0, size <= bytes.count - 19,
                  let manifest = try JSONSerialization.jsonObject(with: bytes.subdata(in: 19..<(19 + size))) as? [String: Any],
                  let item = (manifest["items"] as? [[String: Any]])?.first,
                  let data = item["data"] as? [String: Any],
                  let title = data["title"] as? String, let body = data["body"] as? String else {
                throw TestFailure("Fixture should contain a text note")
            }
            try clickMenu("Резервная копия…")
            try await wait("document.querySelector('dialog[open] h2')?.textContent === 'Резервная копия'")
            let picker = FixturePicker(file)
            browser.view.uiDelegate = picker
            _ = try await js("[...document.querySelectorAll('dialog button')].find(b => b.textContent === 'Восстановить из файла').click()")
            try await wait("document.querySelector('dialog[open] h2')?.textContent === 'Восстановить копию?'")
            browser.view.uiDelegate = browser
            withExtendedLifetime(picker) {}
            _ = try await js("document.querySelector('dialog .primary').click()")
            try await wait("!document.querySelector('dialog').open")
            try clickMenu("Моя библиотека")
            try await wait("document.querySelector('h1')?.textContent === 'Моя библиотека'")
            browser.view.callAsyncJavaScript(
                "document.querySelectorAll('.library-card-open').forEach(b => { if (b.getAttribute('aria-label') === title) b.click() });",
                arguments: ["title": title], in: nil, in: .page) { _ in }
            try await wait("!!document.querySelector('.text-note textarea')")
            guard (try await js("document.querySelector('.text-note textarea').value") as? String) == body else {
                throw TestFailure("Restored text differs from .polya fixture")
            }
            print("PASS real .polya file imported through native WebKit and reopened with its original text")
        }
        try clickMenu("Новая заметка…")
        try await wait("document.querySelector('dialog[open] select')?.value === 'pages'")
        _ = try await js("""
        const kind = document.querySelector('dialog select'); kind.value = 'text'; kind.dispatchEvent(new Event('change'));
        document.querySelector('dialog input').value = 'Черновик'; document.querySelector('dialog form').requestSubmit()
        """)
        try await wait("document.querySelector('#title')?.value === 'Черновик' && !!document.querySelector('.text-note textarea')")
        _ = try await js("""
        const text = document.querySelector('.text-note textarea'); text.focus(); text.value = 'Строка';
        text.dispatchEvent(new Event('input', {bubbles:true}))
        """)
        try await wait("!document.getElementById('undo').disabled")
        try clickMenu("Отменить")
        try await wait("document.querySelector('.text-note textarea')?.value === ''")
        try clickMenu("Повторить")
        try await wait("document.querySelector('.text-note textarea')?.value === 'Строка'")
        _ = try await js("[...document.querySelectorAll('#tools button')].find(b => b.textContent === 'PDF').click()")
        try await cancelPanel("PDF save")
        _ = try await js("location.href = 'https://example.invalid/polya-test'")
        try await Task.sleep(nanoseconds: 250_000_000)
        try await wait("location.origin === 'http://127.0.0.1:17439'")
    }
}
