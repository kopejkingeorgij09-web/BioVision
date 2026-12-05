import AppKit

enum LibraryCommand: String {
    case home, recent, favorites, newNote, newPython, newFolder, search, sync, backup, settings, undo, redo, pasteObjects, pasteMedia
}

final class LibraryMenu: NSObject {
    let main = NSMenu()
    private let dispatch: (LibraryCommand) -> Void

    init(dispatch: @escaping (LibraryCommand) -> Void) {
        self.dispatch = dispatch
        super.init()
        let app = menu("Поля")
        command(.settings, "Настройки…", key: ",", in: app)
        app.addItem(.separator())
        app.addItem(withTitle: "Скрыть Поля", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Завершить Поля", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let library = menu("Библиотека")
        command(.newNote, "Новая заметка…", key: "n", in: library)
        command(.newPython, "Новый Python-блокнот…", in: library)
        command(.newFolder, "Новая папка…", key: "n", modifiers: [.command, .shift], in: library)
        library.addItem(.separator())
        command(.home, "Моя библиотека", key: "1", in: library)
        command(.recent, "Недавние", key: "2", in: library)
        command(.favorites, "Избранное", key: "3", in: library)
        command(.search, "Поиск по заметкам…", key: "k", in: library)
        library.addItem(.separator())
        command(.sync, "Между устройствами…", in: library)
        command(.backup, "Резервная копия…", in: library)

        let edit = menu("Правка")
        command(.undo, "Отменить", key: "z", in: edit)
        command(.redo, "Повторить", key: "z", modifiers: [.command, .shift], in: edit)
        edit.addItem(.separator())
        for (name, action, key) in [("Вырезать", "cut:", "x"), ("Копировать", "copy:", "c"),
                                    ("Выделить всё", "selectAll:", "a")] {
            edit.addItem(withTitle: name, action: Selector(action), keyEquivalent: key)
        }
        command(.pasteMedia, "Вставить", key: "v", in: edit)
        command(.pasteObjects, "Вставить объекты доски", key: "v", modifiers: [.command, .shift], in: edit)
        let window = menu("Окно")
        window.addItem(withTitle: "Свернуть", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        let full = window.addItem(withTitle: "Полный экран", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        full.keyEquivalentModifierMask = [.command, .control]
        NSApp.windowsMenu = window
    }

    private func menu(_ name: String) -> NSMenu {
        let item = NSMenuItem()
        let child = NSMenu(title: name)
        main.addItem(item)
        item.submenu = child
        return child
    }

    private func command(_ value: LibraryCommand, _ label: String, key: String = "",
                         modifiers: NSEvent.ModifierFlags = [.command], in menu: NSMenu) {
        let item = menu.addItem(withTitle: label, action: #selector(performCommand(_:)), keyEquivalent: key)
        item.target = self
        item.keyEquivalentModifierMask = modifiers
        item.representedObject = value.rawValue
    }

    @objc private func performCommand(_ sender: NSMenuItem) {
        if let value = sender.representedObject as? String, let command = LibraryCommand(rawValue: value) { dispatch(command) }
    }
}
