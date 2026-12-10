import AppKit
import WebKit
import Network
import CryptoKit
import UserNotifications
import UniformTypeIdentifiers

let releaseRoot = "https://kopejkingeorgij09-web.github.io/BioVision/releases/zov-lesa/"
let bundleID = "org.biovision.zovlesa.mac"
let appName = "не хуйня"

private let pdfHeader = Data("%PDF-".utf8)

private func localPDFURL(_ value: String) -> URL? {
    guard value.utf8.count <= 8192, value.prefix(8).lowercased() == "file:///",
          let components = URLComponents(string: "file" + value.dropFirst(4)),
          components.host?.isEmpty != false, components.query == nil, components.fragment == nil,
          let url = components.url, url.isFileURL, url.pathExtension.lowercased() == "pdf",
          url.path.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
    return url
}

private func checkedLocalPDF(_ selected: URL) -> URL? {
    let candidate = selected.standardizedFileURL.resolvingSymlinksInPath()
    guard candidate.isFileURL, candidate.pathExtension.lowercased() == "pdf",
          (try? candidate.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true,
          let handle = try? FileHandle(forReadingFrom: candidate) else { return nil }
    defer { try? handle.close() }
    guard (try? handle.read(upToCount: pdfHeader.count)) == pdfHeader else { return nil }
    return candidate
}

private func testLocalPDFValidation() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("zov-pdf-test-"+UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }
    let file = directory.appendingPathComponent("Проверка доступа.pdf")
    var page = CGRect(x: 0, y: 0, width: 120, height: 160)
    let failure = NSError(domain: "ZovPDFTest", code: 1)
    guard let pdf = CGContext(file as CFURL, mediaBox: &page, nil) else { throw failure }
    pdf.beginPDFPage(nil)
    pdf.endPDFPage()
    pdf.closePDF()
    let renamed = directory.appendingPathComponent("Проверка доступа.txt")
    try FileManager.default.copyItem(at: file, to: renamed)
    let invalid = directory.appendingPathComponent("Не PDF.pdf")
    try Data("plain text".utf8).write(to: invalid)
    let missing = directory.appendingPathComponent("Нет файла.pdf")
    guard localPDFURL(file.absoluteString) == file,
          checkedLocalPDF(file)?.path == file.resolvingSymlinksInPath().path,
          localPDFURL(renamed.absoluteString) == nil,
          checkedLocalPDF(invalid) == nil, checkedLocalPDF(missing) == nil,
          localPDFURL("file://remote.invalid/document.pdf") == nil,
          localPDFURL("https://example.com/document.pdf") == nil else { throw failure }
}

final class LocalWebServer {
    private var listener: NWListener?
    private let root: URL
    private let preferredPort: UInt16
    private(set) var port: UInt16
    init(root: URL, port: UInt16 = 49191) {
        self.root = root.standardizedFileURL
        self.preferredPort = port
        self.port = port
    }
    func start(_ completion: @escaping (Result<URL, Error>) -> Void) throws {
        let parameters = NWParameters.tcp
        let endpointPort: NWEndpoint.Port = preferredPort == 0 ? .any : NWEndpoint.Port(rawValue: preferredPort)!
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: endpointPort)
        let listener = try NWListener(using: parameters)
        self.listener = listener
        var settled = false
        listener.stateUpdateHandler = { [weak self] state in
            guard let self = self, !settled else { return }
            switch state {
            case .ready:
                settled = true
                let actual = listener.port?.rawValue ?? self.preferredPort
                self.port = actual
                DispatchQueue.main.async { completion(.success(URL(string: "http://127.0.0.1:\(actual)/bamboo/index.html")!)) }
            case .failed(let error):
                settled = true
                DispatchQueue.main.async { completion(.failure(error)) }
            default:
                break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            connection.start(queue: .global(qos: .userInitiated))
            connection.receive(minimumIncompleteLength: 1, maximumLength: 16384) { data, _, _, _ in
                guard let self = self, let data = data, let request = String(data: data, encoding: .utf8) else { connection.cancel(); return }
                let first = request.components(separatedBy: "\r\n").first?.components(separatedBy: " ") ?? []
                guard first.count >= 2, first[0] == "GET" || first[0] == "HEAD" else { connection.cancel(); return }
                let path = first[1].components(separatedBy: "?")[0].removingPercentEncoding ?? ""
                let file = self.root.appendingPathComponent(path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))).standardizedFileURL.resolvingSymlinksInPath()
                guard file.path.hasPrefix(self.root.path + "/"), let bytes = try? Data(contentsOf: file) else {
                    connection.send(content: Data("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8), completion: .contentProcessed { _ in connection.cancel() }); return
                }
                let mime = ["html":"text/html; charset=utf-8","js":"application/javascript; charset=utf-8","css":"text/css; charset=utf-8","json":"application/json","svg":"image/svg+xml","png":"image/png","jpg":"image/jpeg","webp":"image/webp","m4a":"audio/mp4","webmanifest":"application/manifest+json"][file.pathExtension] ?? "application/octet-stream"
                var response = Data("HTTP/1.1 200 OK\r\nContent-Type: \(mime)\r\nContent-Length: \(bytes.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n".utf8)
                if first[0] == "GET" { response.append(bytes) }
                connection.send(content: response, completion: .contentProcessed { _ in connection.cancel() })
            }
        }
        listener.start(queue: .global(qos: .userInitiated))
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: WKWebView!
    var server: LocalWebServer!
    var update: [String:Any]?
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool{
        window?.makeKeyAndOrderFront(nil)
        return true
    }
    var busy = false
    func applicationDidFinishLaunching(_ notification: Notification) {
        let selfTest = ProcessInfo.processInfo.arguments.contains("--self-test")
        if !selfTest {
            let others = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).filter { $0 != NSRunningApplication.current }
            if let existing = others.first {
                existing.activate(options: .activateIgnoringOtherApps)
                NSApp.terminate(nil)
                return
            }
            cleanupOldUpdates()
            let notifications = UNUserNotificationCenter.current()
            notifications.removePendingNotificationRequests(withIdentifiers:["zov.focus"])
            notifications.removeDeliveredNotifications(withIdentifiers:["zov.focus"])
        }
        let configuration = WKWebViewConfiguration()
        if selfTest { configuration.websiteDataStore = .nonPersistent() }
        configuration.userContentController.add(self, name: "nativeUpdate")
        configuration.userContentController.addUserScript(WKUserScript(source: "window.ZOV_BUNDLED=true;window.ZovDesktop={postMessage:function(x){window.webkit.messageHandlers.nativeUpdate.postMessage(x)}};", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self;web.uiDelegate=self
        let workspaceEvents = NSWorkspace.shared.notificationCenter
        workspaceEvents.addObserver(self, selector:#selector(clockDidWake(_:)), name:NSWorkspace.didWakeNotification, object:nil)
        window = NSWindow(contentRect: NSRect(x:0,y:0,width:1180,height:820), styleMask:[.titled,.closable,.miniaturizable,.resizable], backing:.buffered,defer:false)
        window.isReleasedWhenClosed=false
        applyTheme(selfTest ? "light" : UserDefaults.standard.string(forKey:"webTheme") ?? "light", persist:false)
        window.title = appName; window.minSize = NSSize(width:420,height:600); window.contentView = web; window.center(); window.makeKeyAndOrderFront(nil)
        let menu=NSMenu(),app=NSMenu(title:appName),item=NSMenuItem(title:appName,action:nil,keyEquivalent:"");item.submenu=app;menu.addItem(item)
        app.addItem(withTitle:"Настройки…",action:#selector(settings),keyEquivalent:",").target=self
        app.addItem(withTitle:"Проверить обновления…",action:#selector(checkUpdate),keyEquivalent:"").target=self
        app.addItem(.separator());app.addItem(withTitle:"Завершить \(appName)",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let edit=NSMenu(title:"Правка"),editItem=NSMenuItem(title:"Правка",action:nil,keyEquivalent:"");editItem.submenu=edit;menu.addItem(editItem)
        edit.addItem(withTitle:"Отменить",action:#selector(editHistory(_:)),keyEquivalent:"z").target=self
        let redo=edit.addItem(withTitle:"Повторить",action:#selector(editHistory(_:)),keyEquivalent:"z")
        redo.keyEquivalentModifierMask=[.command,.shift]; redo.target=self
        for (title,action,key) in [("Вырезать","cut:","x"),("Копировать","copy:","c"),("Вставить","paste:","v"),("Выбрать всё","selectAll:","a")] { edit.addItem(withTitle:title,action:Selector(action),keyEquivalent:key) }
        NSApp.mainMenu=menu;NSApp.activate(ignoringOtherApps:true)
        if selfTest {
            guard Bundle.main.object(forInfoDictionaryKey:"CFBundleDisplayName") as? String == appName,
                  window.title == appName,
                  NSApp.mainMenu?.items.first?.submenu?.items.last?.title == "Завершить \(appName)" else {
                fputs("FAIL: bundle, window or menu name\n",stderr)
                exit(1)
            }
            print("PASS: bundle, window and menu name")
        }
        server=LocalWebServer(root:Bundle.main.resourceURL!.appendingPathComponent("Web"), port: selfTest ? 0 : 49191)
        do {
            try server.start { [weak self] result in
                switch result {
                case .success(let url): self?.web.load(URLRequest(url: url))
                case .failure(let error): self?.status("error", "Не удалось запустить локальный интерфейс: \(error.localizedDescription)")
                }
            }
        }
        catch { status("error","Не удалось запустить локальный интерфейс: \(error.localizedDescription)") }
    }
    private func cleanupOldUpdates() {
        let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent(bundleID)
        guard let entries = try? FileManager.default.contentsOfDirectory(at: cache, includingPropertiesForKeys: nil) else { return }
        for url in entries where url.lastPathComponent.hasPrefix("update-") {
            try? FileManager.default.removeItem(at: url)
        }
    }
    @objc private func editHistory(_ item:NSMenuItem) {
        let redo=item.keyEquivalentModifierMask.contains(.shift)
        web.evaluateJavaScript("window.B?.handleHistory(\(redo)) ?? false") { value, _ in
            if value as? Bool != true {
                NSApp.sendAction(Selector(redo ? "redo:" : "undo:"),to:nil,from:item)
            }
        }
    }
    private func refreshClock() {
        web?.evaluateJavaScript("window.dispatchEvent(new Event('zov-clock-resume'));true",completionHandler:nil)
    }
    @objc func clockDidWake(_ notification:Notification){ refreshClock() }
    func applicationDidBecomeActive(_ notification:Notification){refreshClock()}
    private var attempts=0
    private let selfTestUIHelpers = #"""
    async function openRoute(hash) {
      if (location.hash === hash) return;
      const changed = new Promise(resolve => addEventListener('hashchange', resolve, {once:true}));
      location.hash = hash;
      await changed;
    }
    async function closeSheet() {
      B.closeSheet();
      for (let i=0; i<100 && B.sheetOpen(); i++) await new Promise(resolve => setTimeout(resolve,20));
      if (B.sheetOpen()) throw Error('Sheet still open');
    }
    """#
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){
        if ProcessInfo.processInfo.arguments.contains("--self-test"){self.testUI()}
    }
    func testUI(){
        attempts+=1
        web.evaluateJavaScript("!!window.B?.alberts?.book && !!B.get('h_read') && !!B.views.today"){value,error in
            if value as? Bool != true {if self.attempts<80{DispatchQueue.main.asyncAfter(deadline:.now()+0.25){self.testUI()}}else{fputs("FAIL: bundled Mac UI did not load\n",stderr);exit(1)};return}
            let check = self.selfTestUIHelpers + "\n" + #"""
              // A background WKWebView can suspend animation frames, which normally deliver this event.
              B.emit('change');
              B.put('study_alberts',AlbertsPlan.log(B.alberts.book,B.alberts.state(),35,B.today()));
              await openRoute('#/tasks/alberts');
              const history = B.alberts.pagesOn(B.today())===18 && B.habitDone(B.get('h_read'),B.today())
                && !!B.exportAll().docs.study_alberts && !B.views.habits && !B.views.read
                && location.hash==='#/today' && !B.$('.alberts-hero');
              const day = B.add(B.today(), -1);
              B.saveDay(day,{notebook:'Прежняя личная запись'});
              B.saveTask(B.newTask({id:'nativetoday',title:'Дело дня',due:B.today()}));
              await openRoute('#/today');
              const today = !!B.$('.day-agenda') && !B.$('[data-act=focusStartCard]');
              const tabs = B.$('#app-tabs');
              const nav = tabs.firstElementChild.textContent===B.todayDateLabel()
                && [...tabs.children].slice(1).map(a=>a.textContent).join('·')==='Заметки·Календарь·Доска·ШАД'
                && !!B.$('#app-navigation a[href="#/search"]') && !!B.$('#app-navigation a[href="#/settings"]')
                && !B.$('#side') && !B.$('#bottom');
              B.acts.dayNotes({dataset:{act:'dayNotes',d:day}});
              const note = B.$('.day-notes-editor .note-editor-input')?.textContent==='Прежняя личная запись';
              await closeSheet();
              B.put('t_nativetoday',null,true);
              if (!(history && today && note && nav && B.nativeUpdates))
                throw Error(JSON.stringify({history,today,note,nav,updates:!!B.nativeUpdates}));
              return true;
            """#
            self.web.callAsyncJavaScript(check, arguments:[:], in:nil, in:.page){result in
                guard case .success(let value) = result, value as? Bool == true else {
                    fputs("FAIL: Mac legacy history/navigation/update bridge \(result)\n",stderr);exit(1)
                }
                self.testTheme("dark", appearance:.darkAqua, shade:8) {
                    self.testTheme("gray", appearance:.darkAqua, shade:24) {
                        self.testTheme("light", appearance:.aqua, shade:255) {
                            print("PASS: black, gray and light WebView themes reach the native window")
                            self.testCalendarLayout()
                        }
                    }
                }
            }
        }
    }
    private func testTheme(_ theme:String, appearance:NSAppearance.Name, shade:Int, finish:@escaping ()->Void) {
        web.evaluateJavaScript("window.ZovTheme.set('\(theme)');window.ZovTheme.current()") { result,error in
            guard result as? String == theme else {
                fputs("FAIL: applying theme \(theme) in WebView \(String(describing:error))\n",stderr)
                exit(1)
            }
            self.waitForTheme(appearance,shade:shade,remaining:30,finish:finish)
        }
    }
    private func waitForTheme(_ appearance:NSAppearance.Name, shade:Int, remaining:Int, finish:@escaping ()->Void) {
        if window.appearance?.name == appearance,
           let color = window.backgroundColor.usingColorSpace(.sRGB),
           [color.redComponent,color.greenComponent,color.blueComponent].allSatisfy({abs($0*255-CGFloat(shade))<1}) {
            finish();return
        }
        guard remaining > 0 else {
            fputs("FAIL: native window did not change appearance\n",stderr)
            exit(1)
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+0.1) {
            self.waitForTheme(appearance,shade:shade,remaining:remaining-1,finish:finish)
        }
    }
    private func testCalendarLayout() {
        let checks = selfTestUIHelpers + "\n" + #"""
          const $ = s => document.querySelector(s);
          const check = (ok, why) => { if (!ok) throw Error(why); };
          const date=B.today();
          B.calendarView.selectDate(date);
          B.put('e_meetingtest',{id:'meetingtest',type:'event',title:'Сборы',start:date,end:B.add(date,1)});
          B.put('e_caltasktest',{id:'caltasktest',type:'task',title:'Проверка календаря',start:date,end:B.add(date,1)});
          await openRoute('#/tasks/week');
          check(location.hash==='#/calendar/week' && !B.views.tasks,'legacy Tasks link redirects to Calendar');
          check(B.views.notes && $('#app-tabs a[href="#/notes"]') && !$('#app-tabs a[href="#/tasks"]'),
            'Notes replaces Tasks in navigation');
          const cell = () => $('[data-all="'+date+'"]');
          const line=$('.ac-col[data-col="'+date+'"] .ac-now');
          if(!document.hidden && date===B.ymd(new Date())){
            check(!!line,'current-day clock');
            const now=new Date(), seconds=now.getHours()*3600+now.getMinutes()*60+now.getSeconds();
            line.style.top='0%';
            window.dispatchEvent(new Event('zov-clock-resume'));
            check(Math.abs(parseFloat(line.style.top)*864-seconds)<2,'clock after wake');
          }
          const count = +cell().querySelector('.ac-day-count').textContent;
          check(count>=1 && !cell().querySelector('.ac-item'),'compact count');
          $('.ac-axis-label').click();
          check(cell().querySelectorAll('.ac-item').length===count,'expanded items');
          check(cell().querySelector('.ac-item[data-id="meetingtest"]') && cell().querySelector('.ac-item[data-id="caltasktest"]'),'calendar shows event and task');
          $('.ac-axis-label').click();
          check(+cell().querySelector('.ac-day-count').textContent===count,'collapse');
          check($('.ac-heading h1').textContent.includes('–'),'week dates');
          check($('.ac-toolbar [data-act="acSearch"]') && $('.ac-toolbar [data-act="plFull"]'),'calendar controls');
          $('.ac-toolbar [data-act="plFull"]').click(); check(B.plWide,'hide menu');
          $('.ac-toolbar [data-act="plFull"]').click();
          B.put('e_keytest',{id:'keytest',type:'task',title:'Проверка Delete',start:date+'T10:00',end:date+'T11:00'});
          B.render(true);
          const card=$('.ac-item[data-id="keytest"] .ac-open');
          check(!!card,'keyboard test card');
          card.focus();
          check(document.activeElement===card,'keyboard test card focus');
          const removeKey = new KeyboardEvent('keydown',{key:'Backspace',bubbles:true,cancelable:true});
          card.dispatchEvent(removeKey);
          check(removeKey.defaultPrevented && !B.get('e_keytest') && location.hash==='#/calendar/week','Backspace on focused card');
          return true;
        """#
        web.callAsyncJavaScript(checks, arguments:[:], in:nil, in:.page) { result in
            guard case .success(let value) = result, value as? Bool == true else {
                fputs("FAIL: calendar layout \(result)\n",stderr);exit(1)
            }
            print("PASS: WKWebView navigation, legacy calendar link, all-day counts, expand and collapse, and sidebar")
            self.testCalendarUndo()
        }
    }
    private func testCalendarUndo() {
        let commandZ=NSEvent.keyEvent(with:.keyDown,location:.zero,modifierFlags:.command,timestamp:0,
            windowNumber:window.windowNumber,context:nil,characters:"z",charactersIgnoringModifiers:"z",isARepeat:false,keyCode:6)
        guard let event=commandZ, NSApp.mainMenu?.performKeyEquivalent(with:event) == true else {
            fputs("FAIL: Command-Z menu shortcut\n",stderr);exit(1)
        }
        web.evaluateJavaScript("B.get('e_keytest')?.title === 'Проверка Delete'") { value, error in
            guard value as? Bool == true else {fputs("FAIL: calendar Command-Z \(String(describing:error))\n",stderr);exit(1)}
            print("PASS: Calendar Backspace and Command-Z through the macOS Edit menu")
            let search = self.selfTestUIHelpers + "\n" + #"""
            B.$('.ac-toolbar [data-act=acSearch]').click();
            if (!B.sheetOpen()) throw Error('Calendar search sheet did not open');
            await closeSheet();
            return true;
            """#
            self.web.callAsyncJavaScript(search, arguments:[:], in:nil, in:.page) { result in
                guard case .success(let value) = result, value as? Bool == true else {
                    fputs("FAIL: calendar search \(result)\n",stderr);exit(1)
                }
                self.testBoard()
            }
        }
    }
    private func testBoard() {
        let checks = #"""
        (() => {
          const saved = B.get('e_keytest');
          B.$('.ac-item[data-id=keytest] .ac-card-menu').click();
          B.$('[data-act=acBoardCopy]').click();
          B.$('[data-board-choice=active]').click();
          location.hash='#/board'; B.render(true);
          const card = B.$('[data-board-lane=active] .bd-card-title');
          return card?.textContent === saved.title && getComputedStyle(B.$('.bd-grid')).display === 'grid' &&
            B.boardData.get(card.dataset.id)?.ref === saved.id && B.get('e_keytest') === saved;
        })()
        """#
        web.evaluateJavaScript(checks){value,error in
            guard value as? Bool == true else {fputs("FAIL: linked board \(String(describing:error))\n",stderr);exit(1)}
            DispatchQueue.main.asyncAfter(deadline:.now()+0.5){self.web.takeSnapshot(with:nil){image,error in
                if let image=image,let tiff=image.tiffRepresentation,let bitmap=NSBitmapImageRep(data:tiff),let png=bitmap.representation(using:.png,properties:[:]){try? png.write(to:URL(fileURLWithPath:NSTemporaryDirectory()+"Zov-Lesa-macOS-preview.png"))}
                print("PASS: native macOS WKWebView, linked board, calendar search, bundled assets, retired tracker history, study navigation, update bridge")
                self.testEntryEditor()
            }}
        }
    }
    private func testEntryEditor() {
        let checks = #"""
        const $ = s => document.querySelector(s);
        const wait = () => new Promise(resolve => setTimeout(resolve, 220));
        const day = B.today();
        location.hash = '#/calendar';
        await wait();
        B.calendarView.selectDate(day);
        B.acts.acMode({dataset:{v:'day'}});
        if ($('[data-act=acDayFullscreen]')) throw Error('Android-only calendar control appeared on macOS');
        B.calendarView.selectDate('2028-02-29');
        B.acts.acMode({dataset:{v:'year'}});
        if (document.querySelectorAll('.ac-year-month').length !== 12 || !$('.ac-year-month[aria-label="Февраль, 29 дней"] [data-d="2028-02-29"]')) throw Error('Calendar year overview');
        $('.ac-year-month [data-act="acMonth"][data-d="2028-02-01"]').click();
        if (!$('.ac[data-cal-mode="month"] [data-d="2028-02-29"]')) throw Error('Year to month navigation');
        B.calendarView.selectDate(day);
        B.acts.acMode({dataset:{v:'day'}});
        const col = $('[data-col="'+day+'"]');
        col.closest('.ac-scroll').scrollTop = col.offsetHeight * 8/24;
        const grid = col.getBoundingClientRect();
        col.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,clientY:grid.top + grid.height * (10 + 59/60) / 24}));
        const slot = $('#acEditor');
        if (slot.elements.startAt.value !== day+'T10:00' || slot.elements.endAt.value !== day+'T11:00') throw Error('Hour slot');
        const card = $('.ac-draft').getBoundingClientRect(), panel = $('#sheet').getBoundingClientRect();
        if (!$('#scrim').dataset.acSide || (panel.left < card.right && panel.right > card.left)) throw Error('Calendar editor overlaps card');
        B.closeSheet();
        await wait();
        const refreshedCol = $('[data-col="'+day+'"]'), bounds = refreshedCol.getBoundingClientRect();
        refreshedCol.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true,clientY:bounds.top+bounds.height*(11+59/60)/24}));
        $('.ac-create-menu [data-kind=task]').click();
        const task = $('#acEditor');
        if (task.elements.startAt.value !== day+'T11:00' || task.elements.endAt.value !== day+'T12:00' ||
            !task.querySelector('[data-v=task][aria-pressed=true]') || !$('#scrim').dataset.acSide) throw Error('Task context slot');
        B.closeSheet();
        await wait();
        const cell = $('[data-all="'+day+'"]');
        cell.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
        $('.ac-create-menu [data-kind=task]').click();
        const form = $('form.entry-editor');
        form.elements.title.value = 'Тест общей карточки';
        form.elements.place.value = 'Библиотека';
        form.querySelector('[type=submit]').click();
        await wait();
        const record = B.calData.events().find(e => e.title === 'Тест общей карточки');
        if (!record || record.start !== day) throw Error('Incorrect calendar day');
        location.hash = '#/today';
        await wait();
        $('.day-agenda [data-act=acOpen][data-id="'+record.id+'"]').click();
        const reopened = $('form.entry-editor');
        if (reopened.elements.title.value !== record.title) throw Error('Different record in Today');
        reopened.elements.notes.value = 'Изменено из Сегодня';
        reopened.querySelector('[type=submit]').click();
        await wait();
        if (B.get('e_'+record.id)?.notes !== 'Изменено из Сегодня') throw Error('Lost Today edit');
        return true;
        """#
        web.callAsyncJavaScript(checks, arguments:[:], in:nil, in:.page) { result in
            guard case .success(let value) = result, value as? Bool == true else {
                fputs("FAIL: macOS shared calendar editor \(result)\n", stderr);exit(1)
            }
            print("PASS: WKWebView calendar context menu, create calendar task and edit from Today")
            exit(0)
        }
    }
    private var quitting=false
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply{
        guard web != nil else {return .terminateNow}
        if quitting{return .terminateLater};quitting=true
        var replied=false
        let reply={if !replied{replied=true;sender.reply(toApplicationShouldTerminate:true)}}
        web.evaluateJavaScript("window.dispatchEvent(new Event('pagehide'));true"){_,_ in reply()}
        DispatchQueue.main.asyncAfter(deadline:.now()+1){reply()}
        return .terminateLater
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    @objc func settings(){web.evaluateJavaScript("location.hash='#/settings'",completionHandler:nil)}
    private var pdfPromptOpen = false

    private func showPDFError() {
        let alert = NSAlert()
        alert.messageText = "PDF не удалось открыть"
        alert.informativeText = "Выбери доступный PDF на этом Mac или прикрепи файл к событию, чтобы открыть его на других устройствах."
        alert.addButton(withTitle: "Выбрать PDF…")
        alert.addButton(withTitle: "Отмена")
        alert.beginSheetModal(for: window) { response in
            if response == .alertFirstButtonReturn { self.chooseLocalPDF() }
            else { self.pdfPromptOpen = false }
        }
    }

    private func displayPDF(_ url: URL) {
        guard let file = checkedLocalPDF(url), NSWorkspace.shared.open(file) else {
            showPDFError()
            return
        }
        pdfPromptOpen = false
    }

    private func chooseLocalPDF() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.pdf]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.beginSheetModal(for: window) { result in
            if result == .OK, let url = panel.url { self.displayPDF(url) }
            else { self.pdfPromptOpen = false }
        }
    }

    private func openLocalPDF(_ value: String) {
        guard !pdfPromptOpen, let url = localPDFURL(value) else { return }
        pdfPromptOpen = true
        let alert = NSAlert()
        alert.messageText = "Открыть PDF на этом Mac?"
        alert.informativeText = url.path
        alert.addButton(withTitle: "Открыть")
        alert.addButton(withTitle: "Выбрать PDF…")
        alert.addButton(withTitle: "Отмена")
        alert.beginSheetModal(for: window) { response in
            if response == .alertFirstButtonReturn { self.displayPDF(url) }
            else if response == .alertSecondButtonReturn { self.chooseLocalPDF() }
            else { self.pdfPromptOpen = false }
        }
    }

    private func openPDFAttachment(_ encoded: String, name: String) {
        guard !pdfPromptOpen else { return }
        pdfPromptOpen = true
        guard encoded.utf8.count <= 1_000_000, let data = Data(base64Encoded: encoded),
              data.starts(with: pdfHeader) else { showPDFError(); return }
        let scalars = URL(fileURLWithPath: name).lastPathComponent.unicodeScalars
            .filter { !CharacterSet.controlCharacters.contains($0) }.prefix(120)
        let filename = String(String.UnicodeScalarView(scalars))
        let fallback = "Вложение.pdf"
        let safeName = filename.lowercased().hasSuffix(".pdf") ? filename : fallback
        let alert = NSAlert()
        alert.messageText = "Открыть вложение PDF?"
        alert.informativeText = safeName
        alert.addButton(withTitle: "Открыть")
        alert.addButton(withTitle: "Отмена")
        alert.beginSheetModal(for: window) { response in
            guard response == .alertFirstButtonReturn else { self.pdfPromptOpen = false; return }
            do {
                let directory = FileManager.default.temporaryDirectory.appendingPathComponent("zov-preview-"+UUID().uuidString)
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                                        attributes: [.posixPermissions: 0o700])
                let file = directory.appendingPathComponent(safeName)
                try data.write(to: file, options: .atomic)
                self.displayPDF(file)
            } catch { self.showPDFError() }
        }
    }

    private func applyTheme(_ theme:String, persist:Bool) {
        let shade:CGFloat
        switch theme {
        case "light": shade = 1
        case "dark": shade = 8.0 / 255.0
        case "gray": shade = 24.0 / 255.0
        default: return
        }
        let dark = theme != "light"
        let color = NSColor(srgbRed:shade,green:shade,blue:shade,alpha:1)
        window.appearance = NSAppearance(named:dark ? .darkAqua : .aqua)
        window.backgroundColor = color
        web.underPageBackgroundColor = color
        if persist && !ProcessInfo.processInfo.arguments.contains("--self-test") {
            UserDefaults.standard.set(theme,forKey:"webTheme")
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin=message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.host=="127.0.0.1", origin.port == Int(server.port),
              let raw=message.body as? String, raw.utf8.count<=1_005_000 else {return}
        guard let bytes=raw.data(using:.utf8),let data=(try? JSONSerialization.jsonObject(with:bytes)) as? [String:Any] else {return}
        switch data["op"] as? String {
        case "theme":
            if let theme=data["theme"] as? String {applyTheme(theme,persist:true)}
        case "openLocalPDF":
            if let url=data["url"] as? String {openLocalPDF(url)}
        case "openPDFAttachment":
            if let payload=data["base64"] as? String, let name=data["name"] as? String {
                openPDFAttachment(payload,name:name)
            }
        case "updateCheck":checkUpdate()
        case "updateInstall":installUpdate()
        case "updateStatus":status("idle","Проверь наличие новой версии приложения")
        default:break
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url=navigationAction.request.url else {decisionHandler(.cancel);return}
        if url.scheme=="http" && url.host=="127.0.0.1" && url.port == Int(server.port) {decisionHandler(.allow)}
        else {if ["https","http"].contains(url.scheme ?? ""){NSWorkspace.shared.open(url)};decisionHandler(.cancel)}
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {if let url=navigationAction.request.url, url.scheme=="https"{NSWorkspace.shared.open(url)};return nil}
    func status(_ state:String,_ message:String){
        DispatchQueue.main.async {
            let object:[String:Any] = ["status":state,"message":message,"current":Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"]
            if let data=try? JSONSerialization.data(withJSONObject:object),let json=String(data:data,encoding:.utf8){self.web.evaluateJavaScript("window.zovUpdateStatus?.(\(json))",completionHandler:nil)}
        }
    }
    @objc func checkUpdate(){
        guard !busy else{return};busy=true;settings();status("busy","Проверяю новую версию…")
        var request=URLRequest(url:URL(string:releaseRoot+"manifest.json")!);request.cachePolicy = .reloadIgnoringLocalCacheData;request.timeoutInterval=25
        URLSession.shared.dataTask(with:request){data,response,error in
            guard let data=data,let http=response as? HTTPURLResponse,http.statusCode==200,
                let feed=(try? JSONSerialization.jsonObject(with:data)) as? [String:Any],let release=feed["macos"] as? [String:Any],let build=release["build"] as? Int,
                let url=release["url"] as? String,url.hasPrefix(releaseRoot),!url.contains(".."),let hash=release["sha256"] as? String,hash.range(of:"^[a-f0-9]{64}$",options:.regularExpression) != nil else {
                DispatchQueue.main.async{self.busy=false;self.status("error","Не удалось проверить обновления. Попробуй позже.")}
                return
            }
            let current=Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1") ?? 1
            DispatchQueue.main.async {
                self.busy=false
                if build>current {self.update=release;self.status("available","Доступна версия \(release["version"] ?? "")")}
                else {self.update=nil;self.status("current","Установлена актуальная версия")}
            }
        }.resume()
    }
    func installUpdate(){
        guard !busy,let release=update,let string=release["url"] as? String,let url=URL(string:string),let expected=release["sha256"] as? String,let build=release["build"] as? Int else{return}
        let app=Bundle.main.bundleURL
        guard !app.path.hasPrefix("/Volumes/"),FileManager.default.isWritableFile(atPath:app.deletingLastPathComponent().path) else {status("error","Перемести приложение в свою папку «Программы», затем повтори обновление");return}
        busy=true;status("busy","Скачиваю и проверяю обновление…")
        URLSession.shared.downloadTask(with:url){temp,response,error in
            do{
                guard let temp=temp,let response=response as? HTTPURLResponse,response.statusCode==200 else{throw NSError(domain:"Update",code:1)}
                let fresh=try self.unpackArchive(temp,expected:expected,build:build)
                let dir=fresh.deletingLastPathComponent()
                let script=dir.appendingPathComponent("apply.sh")
                let source="""
                #!/bin/sh
                while kill -0 "$1" 2>/dev/null; do sleep 1; done
                backup="$4"
                if [ -e "$backup" ]; then exit 1; fi
                mv "$2" "$backup" || exit 1
                if mv "$3" "$2"; then
                    /usr/bin/open "$2"
                else
                    mv "$backup" "$2"
                fi
                """
                try source.write(to:script,atomically:true,encoding:.utf8)
                let process=Process();process.executableURL=URL(fileURLWithPath:"/bin/sh");process.arguments=[script.path,String(ProcessInfo.processInfo.processIdentifier),app.path,fresh.path,dir.appendingPathComponent("previous.app").path];try process.run()
                DispatchQueue.main.async{self.busy=false;NSApp.terminate(nil)}
            }catch {DispatchQueue.main.async{self.busy=false;self.status("error","Не удалось установить обновление. Текущая версия сохранена.")}}
        }.resume()
    }
    func unpackArchive(_ archiveURL:URL,expected:String,build:Int)throws->URL{
        let bytes=try Data(contentsOf:archiveURL)
        guard bytes.count<40_000_000,SHA256.hash(data:bytes).map({String(format:"%02x",$0)}).joined()==expected else{throw NSError(domain:"Checksum",code:1)}
        let dir=FileManager.default.urls(for:.cachesDirectory,in:.userDomainMask)[0].appendingPathComponent(bundleID+"/update-"+UUID().uuidString)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
        let archive=dir.appendingPathComponent("update.zip");try bytes.write(to:archive)
        try run("/usr/bin/ditto",["-x","-k",archive.path,dir.path])
        let packages = [appName + ".app", "Зов леса.app"]
            .map { dir.appendingPathComponent($0) }
            .filter { FileManager.default.fileExists(atPath: $0.path) }
        guard packages.count == 1, let fresh = packages.first else { throw NSError(domain:"Package",code:1) }
        guard let bundle=Bundle(url:fresh),bundle.bundleIdentifier==bundleID,Int(bundle.infoDictionary?["CFBundleVersion"] as? String ?? "0")==build else{throw NSError(domain:"Package",code:1)}
        try run("/usr/bin/codesign",["--verify","--deep","--strict",fresh.path]);return fresh
    }
    func run(_ executable:String,_ arguments:[String])throws{let task=Process();task.executableURL=URL(fileURLWithPath:executable);task.arguments=arguments;try task.run();task.waitUntilExit();if task.terminationStatus != 0{throw NSError(domain:"Process",code:Int(task.terminationStatus))}}
}
let args=ProcessInfo.processInfo.arguments
if args.contains("--self-test") {
    do { try testLocalPDFValidation(); print("PASS: synthetic PDF and missing, invalid or remote paths") }
    catch { fputs("FAIL: local PDF validation \(error)\n",stderr);exit(1) }
}
if args.count==5 && args[1]=="--verify-archive" {
    do{_ = try AppDelegate().unpackArchive(URL(fileURLWithPath:args[2]),expected:args[3],build:Int(args[4]) ?? 0);print("PASS: archive hash, app identity, version and code signature");exit(0)}catch{fputs("REJECTED: \(error)\n",stderr);exit(1)}
}
let app=NSApplication.shared
let delegate=AppDelegate()
app.delegate=delegate
app.run()
