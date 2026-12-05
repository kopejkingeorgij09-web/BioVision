import AppKit
import Network

final class NotesApp: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let browser = NotesWebView()
    private lazy var menus = LibraryMenu { [weak self] in self?.browser.perform($0) }
    private var server: BundledServer?
    private var courseInstall = CommandLine.arguments.dropFirst().first == "--install-course"
        ? Array(CommandLine.arguments.dropFirst(2)) : nil
    private lazy var window: NSWindow = {
        let rect = NSRect(x: 0, y: 0, width: 1100, height: 800)
        let window = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.title = "Поля"
        window.delegate = self
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.contentMinSize = NSSize(width: 360, height: 360)
        window.contentView = browser.view
        window.center()
        window.setFrameAutosaveName("PolyaLibraryWindow")
        return window
    }()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menus.main
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(browser.view)
        NSApp.activate(ignoringOtherApps: true)
        browser.navigationFailed = { [weak self] error in self?.show(error) }
        startServer()
    }

    private func startServer() {
        do {
            guard let root = Bundle.main.resourceURL?.appendingPathComponent("Web") else { throw CocoaError(.fileNoSuchFile) }
            let next = try BundledServer(directory: root)
            server = next
            next.start { [weak self, weak next] state in
                DispatchQueue.main.async {
                    guard let self, let next, self.server === next else { return }
                    switch state {
                    case .ready:
                        self.browser.loadLibrary()
                        if let install = self.courseInstall {
                            self.courseInstall = nil
                            Task { @MainActor in await CourseInstall.run(install, in: self.browser) }
                        }
                    case .failed(let error):
                        self.server = nil
                        next.stop()
                        self.show(error)
                    default: break
                    }
                }
            }
        } catch { show(error) }
    }

    private func show(_ error: Error) {
        let alert = NSAlert()
        if let failure = error as? NWError, case .posix(.EADDRINUSE) = failure {
            alert.messageText = "Локальный порт «Поля» уже занят"
            alert.informativeText = "Заверши другую копию приложения через ⌘Q, затем нажми «Повторить»."
        } else {
            alert.messageText = "Не удалось открыть Поля"
            alert.informativeText = error.localizedDescription
        }
        alert.addButton(withTitle: "Повторить")
        alert.addButton(withTitle: "Закрыть")
        alert.beginSheetModal(for: window) { [weak self] response in
            guard let self else { return }
            if response == .alertFirstButtonReturn {
                if self.server == nil { self.startServer() } else { self.browser.loadLibrary() }
            } else { NSApp.terminate(nil) }
        }
    }

    func windowDidEnterFullScreen(_ notification: Notification) { browser.setFullscreenState(true) }
    func windowDidExitFullScreen(_ notification: Notification) { browser.setFullscreenState(false) }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { browser.cleanClipboardFiles(); server?.stop() }
}

@main
enum Polya {
    static func main() {
        if let result = NotesUpdater.applyPendingUpdate(Array(CommandLine.arguments.dropFirst())) { exit(result) }
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let delegate = NotesApp()
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
