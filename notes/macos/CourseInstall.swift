import AppKit
import CryptoKit
import WebKit

@MainActor
enum CourseInstall {
    static func run(_ arguments: [String], in browser: NotesWebView) async {
        let view = browser.view
        var phase = "проверка файла"
        do {
            guard arguments.count == 2, arguments[1].count == 64, arguments[1].allSatisfy({ $0.isHexDigit }) else {
                throw failure("Нужны файл курса и его контрольная сумма SHA-256.")
            }
            let url = URL(fileURLWithPath: arguments[0])
            let keys = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard url.pathExtension.lowercased() == "polya", keys.isRegularFile == true,
                  let size = keys.fileSize, size > 0, size <= 512 * 1024 * 1024 else {
                throw failure("Выбран неподдерживаемый файл курса.")
            }
            let data = try Data(contentsOf: url, options: .mappedIfSafe)
            let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            guard hash == arguments[1].lowercased() else { throw failure("Контрольная сумма курса не совпала.") }

            phase = "загрузка библиотеки"
            var ready = false
            for _ in 0..<120 {
                if let origin = view.url, NotesOrigin.contains(origin),
                   (try? await view.evaluateJavaScript("typeof window.notesInstallCourse === 'function'")) as? Bool == true {
                    ready = true
                    break
                }
                try await Task.sleep(nanoseconds: 250_000_000)
            }
            guard ready else { throw failure("Библиотека не успела открыться.") }
            phase = "передача выбранного файла"
            browser.courseFile = url
            defer { browser.courseFile = nil }
            _ = try await view.evaluateJavaScript("""
                (() => {
                    const picker = document.createElement('input');
                    picker.type = 'file';
                    picker.accept = '.polya';
                    picker.hidden = true;
                    window.polyaInstallResult = new Promise((resolve, reject) => {
                        picker.addEventListener('change', () => {
                            const [file] = picker.files;
                            picker.remove();
                            if (file) window.notesInstallCourse(file).then(resolve, reject);
                            else reject(new Error('WebKit не принял файл.'));
                        }, { once: true });
                        picker.addEventListener('cancel', () => {
                            picker.remove();
                            reject(new Error('Выбор файла отменён.'));
                        }, { once: true });
                    });
                    window.polyaInstallResult.catch(() => {});
                    document.body.append(picker);
                    picker.click();
                    return true;
                })()
                """)
            for _ in 0..<50 where browser.courseFile != nil {
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            guard browser.courseFile == nil else { throw failure("WebKit не запросил файл курса.") }
            phase = "восстановление курса"
            let result = try await evaluate(view,
                "const result = await window.polyaInstallResult; delete window.polyaInstallResult; return JSON.stringify(result);",
                arguments: [:])
            guard let receipt = result as? String else { throw failure("Нет подтверждения импорта.") }
            print("POLYA_COURSE_INSTALLED " + receipt)
            fflush(stdout)
        } catch {
            let details = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription
            print("POLYA_COURSE_INSTALL_FAILED " + phase + " — " + details)
            fflush(stdout)

        }
    }

    private static func evaluate(_ view: WKWebView, _ script: String, arguments: [String: Any]) async throws -> Any {
        try await withCheckedThrowingContinuation { continuation in
            view.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page,
                                     completionHandler: { continuation.resume(with: $0) })
        }
    }

    private static func failure(_ text: String) -> NSError {
        NSError(domain: "PolyaCourseInstall", code: 1, userInfo: [NSLocalizedDescriptionKey: text])
    }
}
