import AppKit

enum ClipboardFiles {
    private static let types: [(String, String)] = [
        ("public.png", "png"), ("public.jpeg", "jpg"), ("org.webmproject.webp", "webp"),
        ("public.heic", "heic"), ("public.heif", "heif"), ("com.compuserve.gif", "gif"),
        ("public.avif", "avif"), ("public.tiff", "tiff"), ("com.microsoft.bmp", "bmp"),
        ("public.mpeg-4", "mp4"), ("com.apple.quicktime-movie", "mov"), ("org.webmproject.webm", "webm"),
        ("com.adobe.pdf", "pdf"),
        ("org.openxmlformats.wordprocessingml.document", "docx"),
        ("org.openxmlformats.presentationml.presentation", "pptx")
    ]

    static func read(from pasteboard: NSPasteboard, temporaryDirectory: URL) throws -> [URL] {
        let objects = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) ?? []
        let originals = objects.compactMap { object -> URL? in
            guard let url = object as? URL, url.isFileURL,
                  (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { return nil }
            return url
        }
        if !originals.isEmpty { return originals }

        let embedded = (pasteboard.pasteboardItems ?? []).compactMap { item -> (Data, String)? in
            for (identifier, ext) in types {
                if let data = item.data(forType: .init(identifier)), !data.isEmpty { return (data, ext) }
            }
            return nil
        }
        if embedded.isEmpty { return [] }
        try FileManager.default.createDirectory(at: temporaryDirectory, withIntermediateDirectories: true)
        let batch = temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: batch, withIntermediateDirectories: false)
        return try embedded.enumerated().map { index, item in
            let (data, ext) = item
            guard data.count <= 50 * 1024 * 1024 else { throw CocoaError(.fileWriteOutOfSpace, userInfo: [
                NSLocalizedDescriptionKey: "Вложение из буфера больше 50 МиБ."
            ]) }
            let url = batch.appendingPathComponent("Вставка-\(index + 1).\(ext)")
            try data.write(to: url, options: .atomic)
            return url
        }
    }
}
