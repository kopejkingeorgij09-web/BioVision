import AppKit
import WebKit

final class NotesWebView: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    let view: WKWebView
    var navigationFailed: ((Error) -> Void)?
    var courseFile: URL?
    private let updater = NotesUpdater()
    private let clipboard: NSPasteboard
    private var clipboardSelection: (id: String, files: [URL])?
    private let clipboardDirectory = FileManager.default.temporaryDirectory
        .appendingPathComponent("PolyaClipboard-" + UUID().uuidString, isDirectory: true)
    private var loaded = false
    private var waiting: LibraryCommand?

    init(dataStore: WKWebsiteDataStore = .default(), clipboard: NSPasteboard = .general) {
        self.clipboard = clipboard
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = dataStore
        let userScript = WKUserScript(source: "window.NotesMac = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        configuration.userContentController.addUserScript(userScript)
        view = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        view.uiDelegate = self
        view.navigationDelegate = self
        configuration.userContentController.add(self, name: "notesFullscreen")
        configuration.userContentController.add(self, name: "notesInstallUpdate")
        configuration.userContentController.add(self, name: "notesClipboardRead")
        configuration.userContentController.add(self, name: "notesClipboardText")
    }

    func loadLibrary() {
        loaded = false
        view.load(URLRequest(url: NotesOrigin.url, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    func perform(_ command: LibraryCommand) {
        guard loaded else { waiting = command; return }
        let script = "window.dispatchEvent(new CustomEvent('polya:native-command', {detail: command}))"
        view.callAsyncJavaScript(script, arguments: ["command": command.rawValue], in: nil, in: .page) { _ in }
    }

    func setFullscreenState(_ enabled: Bool) {
        view.callAsyncJavaScript("window.notesFullscreenChanged?.(enabled)", arguments: ["enabled": enabled], in: nil, in: .page) { _ in }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        if let command = waiting { waiting = nil; perform(command) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { navigationFailed?(error) }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let source = message.frameInfo.request.url,
              NotesOrigin.contains(source), let window = view.window else { return }
        switch message.name {
        case "notesFullscreen":
            if let enabled = message.body as? Bool, enabled != window.styleMask.contains(.fullScreen) {
                window.toggleFullScreen(nil)
            }
        case "notesInstallUpdate":
            guard window.isKeyWindow, JSONSerialization.isValidJSONObject(message.body) else { return }
            updater.install(message.body, status: { [weak self] phase, text in
                self?.view.callAsyncJavaScript("window.notesUpdateStatus?.(phase, text)", arguments: ["phase": phase, "text": text], in: nil, in: .page) { _ in }
            }, prepare: { [weak self] in
                guard let self else { throw NotesUpdater.failure("Редактор был закрыт.") }
                let result = try await view.callAsyncJavaScript("return await window.notesPrepareUpdate()", arguments: [:], in: nil, contentWorld: .page)
                guard result as? Bool == true else { throw NotesUpdater.failure("Не удалось сохранить заметки перед перезапуском.") }
            })
        case "notesClipboardText":
            guard window.isKeyWindow else { return }
            NSApp.sendAction(#selector(NSText.paste(_:)), to: nil, from: nil)
        case "notesClipboardRead":
            guard let id = message.body as? String, UUID(uuidString: id) != nil else { return }
            guard window.isKeyWindow else { completeClipboard(id, error: "Активируй окно «Полей» для вставки."); return }
            readClipboard(id)
        default:
            break
        }
    }

    private func readClipboard(_ id: String) {
        do {
            guard clipboardSelection == nil else { throw CocoaError(.fileReadUnknown, userInfo: [
                NSLocalizedDescriptionKey: "Дождись завершения предыдущей вставки."
            ]) }
            let files = try ClipboardFiles.read(from: clipboard, temporaryDirectory: clipboardDirectory)
            guard !files.isEmpty else { completeClipboard(id, error: nil); return }
            clipboardSelection = (id, files)
            view.callAsyncJavaScript("window.notesMacClipboardChoose(id); return true;",
                                     arguments: ["id": id], in: nil, in: .page) { [weak self] result in
                if case .failure(let error) = result, self?.clipboardSelection?.id == id {
                    self?.clipboardSelection = nil
                    self?.completeClipboard(id, error: error.localizedDescription)
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                guard let self, self.clipboardSelection?.id == id else { return }
                self.clipboardSelection = nil
                self.completeClipboard(id, error: "Не удалось передать файлы из буфера в редактор.")
            }
        } catch { completeClipboard(id, error: error.localizedDescription) }
    }

    private func completeClipboard(_ id: String, error: String?) {
        view.callAsyncJavaScript("window.notesClipboardResult(id, [], error); return true;",
                                 arguments: ["id": id, "error": error as Any? ?? NSNull()], in: nil, in: .page) { _ in }
    }

    func cleanClipboardFiles() {
        try? FileManager.default.removeItem(at: clipboardDirectory)
    }

    private func courseInteractive(_ url: URL) -> Bool {
        // Only the two original embedded documents are navigable, even after a redirect.
        url.absoluteString == "https://airtucha.github.io/SortVis/" ||
        url.absoluteString == "https://yandex.ru/map-widget/v1/?um=constructor%3Aa05083973771fa7ce711203f7e9b42b6ad2c451e5d5f16cced50c287bb910c2e&source=constructor"
    }

    private func embeddedDocument(_ url: URL) -> Bool {
        if courseInteractive(url) { return true }
        return ["python/frame.html", "python/turtle/frame.html"].contains {
            url == NotesOrigin.url.appendingPathComponent($0)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        let fromLibrary = action.sourceFrame.isMainFrame && action.sourceFrame.request.url.map(NotesOrigin.contains) == true
        if action.targetFrame?.isMainFrame == false {
            let permitted = fromLibrary && embeddedDocument(url)
            decisionHandler(permitted && !action.shouldPerformDownload ? .allow : .cancel)
        } else if !action.sourceFrame.isMainFrame {
            decisionHandler(.cancel)
        } else if action.shouldPerformDownload {
            decisionHandler(.download)
        } else if NotesOrigin.contains(url) {
            decisionHandler(.allow)
        } else {
            if action.navigationType == .linkActivated, ["https", "http"].contains(url.scheme) { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard let url = response.response.url else { decisionHandler(.cancel); return }
        let permitted = response.isForMainFrame ? NotesOrigin.contains(url) : embeddedDocument(url)
        decisionHandler(permitted ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // Keep target="_blank" links out of the WKWebView, including release downloads.
        guard action.targetFrame == nil, action.sourceFrame.isMainFrame,
              action.sourceFrame.request.url.map(NotesOrigin.contains) == true, let url = action.request.url else { return nil }
        if NotesOrigin.contains(url) { webView.load(action.request) }
        else if ["https", "http"].contains(url.scheme) { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        present(panel) { result in completionHandler(result == .OK ? panel.url : nil) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, frame.request.url.map(NotesOrigin.contains) == true else { completionHandler(nil); return }
        if let file = courseFile, !parameters.allowsMultipleSelection, !parameters.allowsDirectories {
            courseFile = nil
            completionHandler([file])
            return
        }
        if let selection = clipboardSelection, parameters.allowsMultipleSelection, !parameters.allowsDirectories {
            clipboardSelection = nil
            completionHandler(selection.files)
            return
        }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        present(panel) { result in completionHandler(result == .OK ? panel.urls : nil) }
    }

    private func present(_ panel: NSSavePanel, completion: @escaping (NSApplication.ModalResponse) -> Void) {
        if let window = view.window { panel.beginSheetModal(for: window, completionHandler: completion) }
        else { panel.begin(completionHandler: completion) }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, frame.request.url.map(NotesOrigin.contains) == true else { completionHandler(false); return }
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "Подтвердить")
        alert.addButton(withTitle: "Отмена")
        if let window = view.window { alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) } }
        else { completionHandler(alert.runModal() == .alertFirstButtonReturn) }
    }
}
