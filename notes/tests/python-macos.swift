// Compile with macos/{BundledServer,LibraryMenu,NotesWebView}.swift.
import AppKit
import Network
import WebKit

@main
@MainActor
enum PythonMacSmoke {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        Task {
            do { try await run(); print("PASS Python inside the native macOS WKWebView") }
            catch { fputs("FAIL \(error.localizedDescription)\n", stderr); exit(1) }
            exit(0)
        }
        app.run()
    }

    static func run() async throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[1])
        let server = try BundledServer(directory: directory)
        try await withCheckedThrowingContinuation { (ready: CheckedContinuation<Void, Error>) in
            var pending: CheckedContinuation<Void, Error>? = ready
            server.start { state in
                switch state {
                case .ready: pending?.resume(); pending = nil
                case .failed(let error): pending?.resume(throwing: error); pending = nil
                default: break
                }
            }
        }
        defer { server.stop() }
        let browser = NotesWebView(dataStore: .nonPersistent())
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 990, height: 700),
                              styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        window.contentView = browser.view
        window.makeKeyAndOrderFront(nil)
        browser.loadLibrary()

        func js(_ script: String) async throws -> Any? { try await browser.view.evaluateJavaScript(script) }
        func wait(_ expression: String) async throws {
            for _ in 0..<900 {
                if let ok = try? await js(expression) as? Bool, ok { return }
                if let failed = try? await js("window.testResult?.error || (window.testResult?.ok === false && JSON.stringify(window.testResult.outputs))") as? String {
                    let trace = try? await js("document.body.innerText.slice(-2000)")
                    throw NSError(domain: "PythonSmoke", code: 2, userInfo: [NSLocalizedDescriptionKey: failed + "\n" + (trace as? String ?? "")])
                }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            let detail = try? await js("JSON.stringify(window.testResult) + '\\n' + document.body.innerText.slice(-2200)")
            throw NSError(domain: "PythonSmoke", code: 1, userInfo: [NSLocalizedDescriptionKey: "Timed out: \(expression)\n\(detail ?? "—")"])
        }
        try await wait("document.documentElement.dataset.bundled === 'true'")
        if ProcessInfo.processInfo.environment["POLYA_KERNEL_ONLY"] == "1" {
            _ = try await js("""
                window.testResult = null;
                (async () => {
                  const {createPythonKernel} = await import('./js/python-kernel.js');
                  const kernel = createPythonKernel();
                  const result = await kernel.run('import numpy as np\\nprint(np.arange(7).sum())');
                  window.testResult = result;
                  kernel.dispose();
                })().catch(err => window.testResult = {error: String(err)});
                void(0)
                """)
            try await wait("window.testResult?.outputs?.some(o => o.text === '21\\n')")
            return
        }
        try await wait("!!document.querySelector('.library-view')")
        _ = try await js("document.querySelector('#new-item').click()")
        _ = try await js("""
          const select = document.querySelector('dialog select'); select.value = 'python'; select.dispatchEvent(new Event('change'));
          document.querySelector('dialog input').value = 'Наука на Mac'; document.querySelector('dialog form').requestSubmit();
          """)
        try await wait("!!document.querySelector('.py-cell textarea')")
        _ = try await js("""
          const field = document.querySelector('.py-cell textarea');
          field.value = 'import numpy as np, matplotlib.pyplot as plt\\nprint(np.arange(7).sum())\\nplt.plot([1,4,9]); plt.show()';
          field.dispatchEvent(new Event('input', {bubbles:true}));
          document.querySelector('[aria-label="Выполнить ячейку"]').click();
          """)
        try await wait("!!document.querySelector('.py-cell img[src^=\"data:image/png\"]') && [...document.querySelectorAll('.py-cell pre')].some(p => p.textContent.trim() === '21')")
    }
}
