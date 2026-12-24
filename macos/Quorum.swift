import AppKit
import WebKit

@main
@MainActor
final class Quorum: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    static func main() {
        let app = NSApplication.shared
        let delegate = Quorum()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    private let environment = ProcessInfo.processInfo.environment
    private lazy var port = UInt16(environment["QUORUM_PORT"] ?? "") ?? 4381
    private lazy var origin = URL(string: "http://127.0.0.1:\(port)/")!
    private let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 840),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable],
                                  backing: .buffered, defer: false)
    private let web = WKWebView()
    private let spinner = NSProgressIndicator()
    private var backend: Process?
    private var connecting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named: .aqua)
        installMenus()
        window.title = "Quorum"
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 650, height: 540)
        window.center()
        window.setFrameAutosaveName("QuorumWorkspace")
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        window.contentView = web
        spinner.style = .spinning
        spinner.isDisplayedWhenStopped = false
        spinner.translatesAutoresizingMaskIntoConstraints = false
        web.addSubview(spinner)
        NSLayoutConstraint.activate([
            spinner.centerXAnchor.constraint(equalTo: web.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: web.centerYAnchor)
        ])
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        connect()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    private func installMenus() {
        let bar = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let submenu = NSMenu(title: title)
            bar.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = submenu
            return submenu
        }
        let app = menu("Quorum")
        app.addItem(withTitle: "About Quorum", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(withTitle: "Settings...", action: #selector(settings), keyEquivalent: ",")
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Quorum", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Quit Quorum", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = menu("File")
        file.addItem(withTitle: "New Debate", action: #selector(newDebate), keyEquivalent: "n")
        file.addItem(withTitle: "Open in Browser", action: #selector(browser), keyEquivalent: "")
        file.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = menu("Edit")
        for (name, action, key) in [("Undo","undo:","z"),("Redo","redo:","Z"),("Cut","cut:","x"),
                                    ("Copy","copy:","c"),("Paste","paste:","v"),("Select All","selectAll:","a")] {
            edit.addItem(withTitle: name, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let view = menu("View")
        view.addItem(withTitle: "Search Chats", action: #selector(search), keyEquivalent: "k")
        view.addItem(withTitle: "Reconnect", action: #selector(connect), keyEquivalent: "r")
        view.addItem(withTitle: "Minimise", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        NSApp.mainMenu = bar
    }

    private func click(_ selector: String) {
        window.makeKeyAndOrderFront(nil)
        web.evaluateJavaScript("if (!document.querySelector('dialog[open]')) document.querySelector('\(selector)')?.click()")
    }
    @objc private func newDebate() { click(".new-debate") }
    @objc private func settings() { click(".connections") }
    @objc private func search() { click("[title=\"Search chats\"]") }
    @objc private func browser() { NSWorkspace.shared.open(web.url ?? origin) }

    private func startBackend() throws {
        let child = Process()
        let resources = Bundle.main.resourceURL!
        child.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node")
        child.arguments = [resources.appendingPathComponent("server.mjs").path, "--desktop"]
        child.currentDirectoryURL = resources
        var env = environment
        env["QUORUM_PORT"] = String(port)
        env["PATH"] = [child.executableURL!.deletingLastPathComponent().path, "/opt/homebrew/bin",
                       "/usr/local/bin", environment["PATH"] ?? "/usr/bin:/bin"].joined(separator: ":")
        child.environment = env
        child.standardInput = Pipe()
        child.standardOutput = FileHandle.nullDevice
        try child.run()
        backend = child
    }

    // Reuse a running council rather than opening a second writer on ~/.quorum.
    private func ready() async throws -> Bool {
        var request = URLRequest(url: origin.appendingPathComponent("api/config"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 2)
        request.setValue("local", forHTTPHeaderField: "X-Quorum")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard response.url == request.url, (response as? HTTPURLResponse)?.statusCode == 200,
                  let config = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  config["models"] is [Any], config["mcp"] != nil, config["modes"] != nil else {
                throw NSError(domain: "Quorum", code: 1, userInfo: [
                    NSLocalizedDescriptionKey: "Port \(port) is in use by another service. Quit it and retry."
                ])
            }
            return true
        } catch let error as URLError where error.code == .cannotConnectToHost {
            return false
        }
    }

    @objc private func connect() {
        guard !connecting else { return }
        connecting = true
        spinner.startAnimation(nil)
        Task {
            defer { connecting = false; spinner.stopAnimation(nil) }
            do {
                if try await !ready() {
                    if backend?.isRunning != true { try startBackend() }
                    let deadline = Date().addingTimeInterval(45)
                    while try await !ready() {
                        if backend?.isRunning != true || Date() > deadline {
                            throw NSError(domain: "Quorum", code: 2, userInfo: [
                                NSLocalizedDescriptionKey: "The local service did not start. Check the installation and access to ~/.quorum."
                            ])
                        }
                        try await Task.sleep(nanoseconds: 250_000_000)
                    }
                }
                web.load(URLRequest(url: web.url ?? origin))
            } catch {
                let alert = NSAlert()
                alert.messageText = "Could not open Quorum"
                alert.informativeText = error.localizedDescription
                alert.addButton(withTitle: "Retry")
                alert.addButton(withTitle: "Quit")
                alert.beginSheetModal(for: window) { response in
                    if response == .alertFirstButtonReturn { self.connect() } else { NSApp.terminate(nil) }
                }
            }
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard backend?.isRunning == true else { return .terminateNow }
        Task {
            var request = URLRequest(url: origin.appendingPathComponent("api/debates"), timeoutInterval: 2)
            request.setValue("local", forHTTPHeaderField: "X-Quorum")
            if let (data, _) = try? await URLSession.shared.data(for: request),
               let sessions = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
               sessions.contains(where: { ["running","synthesizing","paused"].contains($0["status"] as? String ?? "") }) {
                window.makeKeyAndOrderFront(nil)
                let alert = NSAlert()
                alert.messageText = "A council session is still active."
                alert.informativeText = "Finish or stop the session before quitting. You can close the window and let Quorum keep running."
                alert.runModal()
                sender.reply(toApplicationShouldTerminate: false)
            } else {
                sender.reply(toApplicationShouldTerminate: true)
            }
        }
        return .terminateLater
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.shouldPerformDownload && url.absoluteString.hasPrefix("blob:\(origin.absoluteString)") {
            decisionHandler(.download)
        } else if url.scheme == "http" && url.host == "127.0.0.1" && url.port == Int(port) && url.path == "/" {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated && ["http","https"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let save = NSSavePanel()
        save.nameFieldStringValue = suggestedFilename
        save.beginSheetModal(for: window) { result in completionHandler(result == .OK ? save.url : nil) }
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { result in completionHandler(result == .OK ? panel.urls : nil) }
    }
}
