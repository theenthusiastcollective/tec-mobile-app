import CoreLocation
import MapKit
import UIKit
import UniformTypeIdentifiers
import UserNotifications
import WebKit

private let clubOrigin = "https://teccarclub.com"
private let memberHome = URL(string: "tec-member://app/index.html")!

// The web UI is bundled. HTTPS requests and HttpOnly cookies stay in URLSession.
private final class ClubConnection: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private lazy var session: URLSession = {
        let settings = URLSessionConfiguration.default
        settings.httpCookieAcceptPolicy = .onlyFromMainDocumentDomain
        settings.urlCache = nil
        settings.timeoutIntervalForRequest = 18
        settings.timeoutIntervalForResource = 32
        return URLSession(configuration: settings, delegate: self, delegateQueue: nil)
    }()

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }

    func send(_ path: String, method: String = "GET", body: Data? = nil, contentType: String? = nil)
        async throws -> (Data, HTTPURLResponse) {
        guard let components = URLComponents(string: path),
              components.scheme == nil, components.host == nil, components.fragment == nil,
              components.path.hasPrefix("/"), !components.path.hasPrefix("//"),
              !components.path.split(separator: "/").contains(".."),
              !components.path.contains("\\"), let url = URL(string: clubOrigin + path),
              url.scheme == "https", url.host == "teccarclub.com", url.port == nil else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.mainDocumentURL = URL(string: clubOrigin)
        request.httpMethod = method
        request.httpBody = body
        if method != "GET" {
            request.setValue(clubOrigin, forHTTPHeaderField: "Origin")
            request.setValue("1", forHTTPHeaderField: "X-TEC-Request")
        }
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, response)
    }

    func json(_ path: String, method: String, body: Data?, contentType: String?)
        async throws -> (Int, Any) {
        let (data, response) = try await send(path, method: method, body: body, contentType: contentType)
        let value = (try? JSONSerialization.jsonObject(with: data)) ?? NSNull()
        return (response.statusCode, value)
    }
}

@MainActor
final class TecPushNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = TecPushNotifications()
    private let center = UNUserNotificationCenter.current()
    private let defaults = UserDefaults.standard
    private let ownerKey = "tec.push.member"
    private let channelsKey = "tec.push.channels"
    private var token: String?
    private var failed = false
    private var pending: [String: String]?
    var onNotificationTap: (() -> Void)?

    private lazy var installationId: String = {
        let key = "tec.push.installation"
        if let value = defaults.string(forKey: key) { return value }
        let value = "ios-" + UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
        defaults.set(value, forKey: key)
        return value
    }()

    func install() {
        center.delegate = self
    }

    func registered(_ data: Data) {
        token = data.map { String(format: "%02x", $0) }.joined()
    }

    func registrationFailed() {
        failed = true
    }

    private func channels(for owner: String) -> Set<String> {
        guard defaults.string(forKey: ownerKey) == owner else { return [] }
        return Set(defaults.stringArray(forKey: channelsKey) ?? [])
    }

    private func save(_ channels: Set<String>, for owner: String) {
        defaults.set(owner, forKey: ownerKey)
        defaults.set(channels.sorted(), forKey: channelsKey)
    }

    private func allowed() async -> Bool {
        let state = await center.notificationSettings().authorizationStatus
        return state == .authorized || state == .provisional || state == .ephemeral
    }

    private func remoteToken() async -> String? {
        if let token, UIApplication.shared.isRegisteredForRemoteNotifications { return token }
        failed = false
        UIApplication.shared.registerForRemoteNotifications()
        for _ in 0..<36 {
            if let token { return token }
            if failed { return nil }
            try? await Task.sleep(for: .milliseconds(250))
        }
        return nil
    }

    func handle(_ input: [String: Any]) async -> [String: Any] {
        guard let action = input["action"] as? String,
              let owner = input["memberId"] as? String, owner.count <= 90 else { return [:] }
        if action == "takeNotification" {
            let notification = pending
            pending = nil
            return notification?["memberId"] == owner ? notification ?? [:] : [:]
        }
        if action == "signedOut" {
            if defaults.string(forKey: ownerKey) == owner {
                defaults.removeObject(forKey: ownerKey)
                defaults.removeObject(forKey: channelsKey)
            }
            pending = nil
            center.removeAllDeliveredNotifications()
            return [:]
        }
        let channel = input["channel"] as? String ?? ""
        guard ["announcements", "direct-messages"].contains(channel) else { return [:] }
        var enabled = channels(for: owner)
        switch action {
        case "state":
            return ["allowed": await allowed(), "enabled": enabled.contains(channel), "installationId": installationId]
        case "enable", "sync":
            if action == "enable", await center.notificationSettings().authorizationStatus == .notDetermined {
                _ = try? await center.requestAuthorization(options: [.alert, .badge, .sound])
            }
            guard await allowed() else {
                return ["transportError": "In iPhone Settings, open Notifications → The Enthusiast Collective and turn on Allow Notifications."]
            }
            guard let token = await remoteToken() else {
                return ["transportError": "TEC couldn't register with Apple Push Notifications. Try again on your iPhone."]
            }
            return ["installationId": installationId, "token": token]
        case "activate":
            enabled.insert(channel)
            save(enabled, for: owner)
        case "clear":
            enabled.remove(channel)
            save(enabled, for: owner)
        default: break
        }
        return ["installationId": installationId]
    }

    private func notificationInfo(_ notification: UNNotification) -> [String: String] {
        let payload = notification.request.content.userInfo
        let data = payload["body"] as? [String: Any] ?? payload["data"] as? [String: Any] ?? [:]
        var info: [String: String] = [:]
        for key in ["memberId", "announcementId", "directMessagePeer"] {
            info[key] = data[key] as? String ?? payload[key] as? String
        }
        return info
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification)
        async -> UNNotificationPresentationOptions {
        let info = notificationInfo(notification)
        guard let owner = info["memberId"] else { return [] }
        let channel = info["directMessagePeer"] == nil ? "announcements" : "direct-messages"
        return channels(for: owner).contains(channel) ? [.banner, .list, .sound] : []
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = notificationInfo(response.notification)
        if info["memberId"] != nil {
            pending = info
            onNotificationTap?()
        }
    }
}

@MainActor
private final class MemberAssets: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.resourceURL?.appendingPathComponent("TecMemberAssets", isDirectory: true)
    private let club: ClubConnection
    private var requests: [ObjectIdentifier: Task<Void, Never>] = [:]

    init(club: ClubConnection) { self.club = club }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.scheme == memberHome.scheme, url.host == memberHome.host,
              task.request.httpMethod == "GET",
              !url.path.split(separator: "/").contains(".."), !url.path.contains("\\") else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let path = url.path
        if let root, path == "/index.html" || path.hasPrefix("/assets/") ||
            ["/styles.css", "/shared.js", "/direct-messages.js", "/live-map.js", "/conditions.js", "/member.js", "/garage-sale.js", "/gallery-comments.js"].contains(path) {
            let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
            if file.path.hasPrefix(root.standardizedFileURL.path + "/"),
               let data = try? Data(contentsOf: file) {
                let types = ["html": "text/html", "js": "text/javascript", "css": "text/css",
                             "woff": "font/woff", "otf": "font/otf", "webp": "image/webp"]
                let mimeType = types[file.pathExtension] ?? UTType(filenameExtension: file.pathExtension)?.preferredMIMEType
                respond(task, url: url, data: data, mimeType: mimeType)
                return
            }
        }
        guard path.range(of: #"^/(assets/[a-zA-Z0-9_./%-]+|api/media/[a-zA-Z0-9_-]+|api/app-assets/(landing|custom)-[0-9a-f]{16})$"#,
                         options: .regularExpression) != nil else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let id = ObjectIdentifier(task as AnyObject)
        let requestPath = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? path
        requests[id] = Task {
            defer { requests[id] = nil }
            do {
                let (data, response) = try await club.send(requestPath)
                guard !Task.isCancelled else { return }
                guard response.statusCode == 200, let mime = response.mimeType, mime.hasPrefix("image/") else {
                    throw URLError(.badServerResponse)
                }
                respond(task, url: url, data: data, mimeType: mime)
            } catch {
                if !Task.isCancelled { task.didFailWithError(error) }
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task as AnyObject)
        requests.removeValue(forKey: id)?.cancel()
    }

    private func respond(_ task: WKURLSchemeTask, url: URL, data: Data, mimeType: String?) {
        task.didReceive(URLResponse(url: url, mimeType: mimeType, expectedContentLength: data.count,
                                    textEncodingName: mimeType?.hasPrefix("text/") == true ? "utf-8" : nil))
        task.didReceive(data)
        task.didFinish()
    }
}

@MainActor
final class TecMemberController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let club = ClubConnection()
    private lazy var weatherLocation = TecWeatherLocation()
    private var returningFromWeatherSettings = false
    private lazy var locationSharing = TecLocationSharing(club: club)
    private var browser: WKWebView!
    private var lastViewportSize = CGSize.zero
    private lazy var appleMap = TecAppleMap { [weak self] event in
        guard let self, self.isMemberPage(self.browser.url) else { return }
        self.browser.callAsyncJavaScript("window.TecAppleMap.emit(event)", arguments: ["event": event],
                                         in: nil, in: .page, completionHandler: nil)
    }
    private let preferencesKey = "tec.member.preferences"

    private var appVersion: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        return "Version \(version) (\(build))"
    }

    private var preferences: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: preferencesKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: preferencesKey) }
    }

    @objc private func resumeWeatherAfterSettings() {
        guard returningFromWeatherSettings else { return }
        returningFromWeatherSettings = false
        guard isMemberPage(browser.url) else { return }
        browser.evaluateJavaScript("window.dispatchEvent(new Event('tec-weather-resume'))", completionHandler: nil)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        NotificationCenter.default.addObserver(self, selector: #selector(resumeWeatherAfterSettings),
            name: UIApplication.didBecomeActiveNotification, object: nil)
        view.backgroundColor = UIColor(red: 0.04, green: 0.045, blue: 0.055, alpha: 1)
        let configuration = WKWebViewConfiguration()
        configuration.applicationNameForUserAgent = "TECMemberApp (https://teccarclub.com)"
        configuration.setURLSchemeHandler(MemberAssets(club: club), forURLScheme: memberHome.scheme!)
        guard let scriptURL = Bundle.main.url(forResource: "ios-bridge", withExtension: "js",
                                              subdirectory: "TecMemberAssets"),
              let script = try? String(contentsOf: scriptURL, encoding: .utf8) else {
            let notice = UILabel(frame: view.bounds)
            notice.text = "TEC could not load the member app."
            notice.textColor = .white
            notice.textAlignment = .center
            notice.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(notice)
            return
        }
        let defaults: [String: Any] = ["preferences": preferences, "version": appVersion]
        let defaultsJSON = (try? JSONSerialization.data(withJSONObject: defaults))
            .map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        let source = "window.__tecIOSDefaults = " + defaultsJSON + ";\n" + script
        configuration.userContentController.addUserScript(
            WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        configuration.userContentController.add(MemberBridge(controller: self), name: "tecMember")
        browser = WKWebView(frame: .zero, configuration: configuration)
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.isOpaque = false
        browser.backgroundColor = view.backgroundColor
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.allowsLinkPreview = false
        browser.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(browser)
        NSLayoutConstraint.activate([
            browser.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            browser.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            browser.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            browser.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        TecPushNotifications.shared.onNotificationTap = { [weak self] in
            guard let self, self.isMemberPage(self.browser.url) else { return }
            self.browser.evaluateJavaScript("window.tecReadIOSPush?.()", completionHandler: nil)
        }
        browser.load(URLRequest(url: memberHome))
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        syncMemberViewport()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard isMemberPage(webView.url) else { return }
        webView.scrollView.setZoomScale(1, animated: false)
        syncMemberViewport(force: true)
    }

    private func syncMemberViewport(force: Bool = false) {
        guard let browser, isMemberPage(browser.url) else { return }
        let size = browser.bounds.size
        guard size.width > 0, size.height > 0, force || size != lastViewportSize else { return }
        lastViewportSize = size
        browser.callAsyncJavaScript("""
            const style = document.documentElement.style;
            style.setProperty('--tec-viewport-width', width + 'px');
            style.setProperty('--tec-viewport-height', height + 'px');
            window.dispatchEvent(new Event('resize'));
            """, arguments: ["width": Int(size.width), "height": Int(size.height)],
            in: nil, in: .page, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame == nil {
            decisionHandler(.allow)
        } else if action.targetFrame?.isMainFrame == true && isMemberPage(action.request.url) {
            decisionHandler(.allow)
        } else {
            if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame {
                openExternal(action.request.url)
            }
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame {
            openExternal(action.request.url)
        }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        locationSharing.stop()
        appleMap.hide()
        webView.load(URLRequest(url: memberHome))
    }

    private final class ServicePages: UIPrintPageRenderer {
        override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 612, height: 792) }
        override var printableRect: CGRect { paperRect.insetBy(dx: 36, dy: 34) }
    }

    private func printGarage(_ input: [String: Any]) -> Bool {
        guard let html = input["html"] as? String, html.hasPrefix("<!doctype html>"),
              html.utf8.count <= 5_000_000, presentedViewController == nil,
              UIApplication.shared.applicationState == .active else { return false }
        let pages = ServicePages()
        pages.addPrintFormatter(UIMarkupTextPrintFormatter(markupText: html), startingAtPageAt: 0)
        let count = pages.numberOfPages
        guard count > 0 else { return false }
        pages.prepare(forDrawingPages: NSRange(location: 0, length: count))
        let pdf = UIGraphicsPDFRenderer(bounds: pages.paperRect).pdfData { context in
            for index in 0..<count {
                context.beginPage()
                pages.drawPage(at: index, in: pages.paperRect)
            }
        }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let file = folder.appendingPathComponent("TEC Maintenance Log.pdf")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try pdf.write(to: file, options: [.atomic, .completeFileProtection])
        } catch {
            try? FileManager.default.removeItem(at: folder)
            return false
        }
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: folder) }
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        present(share, animated: true)
        return true
    }

    private func openExternal(_ url: URL?) {
        if let mail = url, mail.scheme == "mailto", mail.query == nil, mail.fragment == nil,
           let address = String(mail.absoluteString.dropFirst(7)).removingPercentEncoding,
           address.range(of: #"^[^\s@?#]+@[^\s@?#]+[.][^\s@?#]+$"#, options: .regularExpression) != nil {
            UIApplication.shared.open(mail)
            return
        }
        if let phone = url, phone.absoluteString.range(of: #"^tel:[+]?[0-9]{3,15}$"#, options: .regularExpression) != nil {
            UIApplication.shared.open(phone)
            return
        }
        guard let url, url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else { return }
        UIApplication.shared.open(url)
    }

    private func isMemberPage(_ url: URL?) -> Bool {
        url?.scheme == memberHome.scheme && url?.host == memberHome.host && url?.path == memberHome.path
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "tecMember", message.frameInfo.isMainFrame,
              isMemberPage(message.frameInfo.request.url),
              let envelope = message.body as? [String: Any], let id = envelope["id"] as? Int,
              let page = envelope["page"] as? String, page.count <= 48,
              let input = envelope["input"] as? [String: Any], let type = envelope["type"] as? String else { return }
        Task {
            let result: [String: Any]
            do {
                switch type {
                case "api": result = try await api(input)
                case "weatherStations":
                    // The fixed public feed has no request parameters or member cookies.
                    let source = URL(string: "https://aviationweather.gov/data/cache/metars.cache.xml.gz")!
                    var request = URLRequest(url: source, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
                    request.httpShouldHandleCookies = false
                    request.setValue("TEC-Conditions/1.0 (+https://teccarclub.com)", forHTTPHeaderField: "User-Agent")
                    let (data, response) = try await URLSession.shared.data(for: request)
                    guard (response as? HTTPURLResponse)?.statusCode == 200, data.count <= 16_000_000,
                          response.url?.host == source.host else { throw URLError(.badServerResponse) }
                    result = ["snapshot": data.base64EncodedString()]
                case "printGarage":
                    result = ["opened": printGarage(input)]
                case "openWeatherSettings":
                    guard !returningFromWeatherSettings, UIApplication.shared.applicationState == .active,
                          let url = URL(string: UIApplication.openSettingsURLString) else {
                        result = ["opened": false]
                        break
                    }
                    returningFromWeatherSettings = true
                    let opened = await UIApplication.shared.open(url, options: [:])
                    if !opened { returningFromWeatherSettings = false }
                    result = ["opened": opened]
                case "weatherLocation": result = await weatherLocation.read(ask: input["ask"] as? Bool == true)
                case "live": result = await locationSharing.handle(input)
                case "push": result = await TecPushNotifications.shared.handle(input)
                case "map":
                    appleMap.handle(input, browser: browser)
                    result = [:]
                case "preference":
                    savePreference(input)
                    result = [:]
                default: return
                }
            } catch {
                result = ["transportError": "TEC could not complete the request. Please try again."]
            }
            guard isMemberPage(browser.url) else { return }
            browser.callAsyncJavaScript("window.TecIOS.complete(page, id, result)",
                                        arguments: ["page": page, "id": id, "result": result],
                                        in: nil, in: .page, completionHandler: nil)
        }
    }

    private func savePreference(_ input: [String: Any]) {
        guard let key = input["key"] as? String,
              key.range(of: #"^tec-[a-z0-9-]+(?::[A-Za-z0-9_-]+)?$"#, options: .regularExpression) != nil,
              key.count <= 120 else { return }
        if let value = input["value"] as? String {
            guard value.utf8.count <= 24 * 1024, preferences.count < 150 || preferences[key] != nil else { return }
            preferences[key] = value
        } else {
            preferences.removeValue(forKey: key)
        }
    }

    private func api(_ input: [String: Any]) async throws -> [String: Any] {
        guard let path = input["path"] as? String, let method = input["method"] as? String,
              path.range(of: #"^/api/[A-Za-z0-9_/-]+(?:\?[^#]*)?$"#, options: .regularExpression) != nil,
              !path.hasPrefix("/api/android/"), ["GET", "POST", "PUT", "PATCH", "DELETE"].contains(method) else {
            throw URLError(.badURL)
        }
        var body = (input["body"] as? String)?.data(using: .utf8)
        var contentType = body == nil ? nil : "application/json"
        if let upload = input["upload"] as? [String: Any] {
            guard path == "/api/uploads", method == "POST",
                  let mime = upload["mime"] as? String,
                  mime.range(of: #"^image/[A-Za-z0-9.+-]+$"#, options: .regularExpression) != nil,
                  let base64 = upload["data"] as? String, base64.utf8.count <= 28 * 1024 * 1024,
                  let file = Data(base64Encoded: base64), file.count <= 20 * 1024 * 1024,
                  let kind = upload["kind"] as? String,
                  kind.range(of: #"^[A-Za-z0-9_-]{1,32}$"#, options: .regularExpression) != nil else {
                throw URLError(.cannotDecodeContentData)
            }
            let boundary = "TEC-" + UUID().uuidString
            let original = (upload["name"] as? String) ?? "photo"
            let name = String(original.prefix(100)).replacingOccurrences(of: #"[^A-Za-z0-9_.-]"#, with: "_",
                                                                         options: .regularExpression)
            var multipart = Data()
            func appendField(_ name: String, _ value: String) {
                multipart.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
            }
            appendField("kind", kind)
            if kind == "gallery" {
                if let eventId = upload["eventId"] as? String, !eventId.isEmpty {
                    guard eventId.range(of: #"^[A-Za-z0-9_-]{1,128}$"#, options: .regularExpression) != nil else {
                        throw URLError(.cannotDecodeContentData)
                    }
                    appendField("eventId", eventId)
                }
                if let caption = upload["caption"] as? String, !caption.isEmpty {
                    guard caption.utf16.count <= 240 else { throw URLError(.cannotDecodeContentData) }
                    appendField("caption", caption)
                }
            }
            multipart.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: \(mime)\r\n\r\n".utf8))
            multipart.append(file)
            multipart.append(Data("\r\n--\(boundary)--\r\n".utf8))
            body = multipart
            contentType = "multipart/form-data; boundary=\(boundary)"
        }
        if path == "/api/auth/signout" { await locationSharing.stopAndWait() }
        let (status, data) = try await club.json(path, method: method, body: body, contentType: contentType)
        if status == 401, path != "/api/auth/password-signin" { locationSharing.stop() }
        return ["status": status, "data": data]
    }
}

@MainActor
private final class MemberBridge: NSObject, WKScriptMessageHandler {
    weak var controller: TecMemberController?

    init(controller: TecMemberController) { self.controller = controller }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        controller?.userContentController(userContentController, didReceive: message)
    }
}


// Kept separate from TecLocationSharing: one foreground fix, no cruise session.
@MainActor
private final class TecWeatherLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var pending: CheckedContinuation<[String: any Sendable], Never>?
    private var deadline: Task<Void, Never>?
    private var locating = false

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
        manager.allowsBackgroundLocationUpdates = false
        manager.delegate = self
        NotificationCenter.default.addObserver(self, selector: #selector(cancelWeather),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    @objc private func cancelWeather() {
        if pending != nil { finish(["error": "location"]) }
    }

    func read(ask: Bool) async -> [String: any Sendable] {
        guard pending == nil, UIApplication.shared.applicationState == .active else {
            return ["error": "location"]
        }
        return await withCheckedContinuation { continuation in
            pending = continuation
            deadline = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 28_000_000_000)
                if !Task.isCancelled { self?.finish(["error": "location"]) }
            }
            if manager.authorizationStatus == .notDetermined {
                if ask { manager.requestWhenInUseAuthorization() }
                else { finish(["error": "denied"]) }
            } else {
                locationManagerDidChangeAuthorization(manager)
            }
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard pending != nil else { return }
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            if !locating {
                locating = true
                manager.requestLocation()
            }
        case .notDetermined: break
        default: finish(["error": "denied"])
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let fix = locations.last, (0...10000).contains(fix.horizontalAccuracy),
              abs(fix.timestamp.timeIntervalSinceNow) < 120,
              UIApplication.shared.applicationState != .background else {
            finish(["error": "location"])
            return
        }
        finish(["lat": (fix.coordinate.latitude * 100).rounded() / 100,
                "lon": (fix.coordinate.longitude * 100).rounded() / 100])
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        finish(["error": "location"])
    }

    private func finish(_ result: [String: any Sendable]) {
        deadline?.cancel()
        deadline = nil
        manager.stopUpdatingLocation()
        locating = false
        let reply = pending
        pending = nil
        reply?.resume(returning: result)
    }
}

@MainActor
private final class TecLocationSharing: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let club: ClubConnection
    private let manager = CLLocationManager()
    private var permissionReply: CheckedContinuation<Bool, Never>?
    private var owner: String?
    private var session: String?
    private var eligibleAt: Date?
    private var canSkipCountdown = false
    private var locationReportTask: Task<Void, Never>?
    private var lastLocationRefresh: Date?
    private var lastReply: Date?
    private var lastAttempt: Date?
    private var nearby: [[String: Any]] = []
    private var mode = "off"
    private var sending = false

    init(club: ClubConnection) {
        self.club = club
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        manager.activityType = .automotiveNavigation
        manager.pausesLocationUpdatesAutomatically = false
    }

    func handle(_ input: [String: Any]) async -> [String: Any] {
        guard let caller = input["memberId"] as? String,
              caller.range(of: #"^[A-Za-z0-9_-]{1,80}$"#, options: .regularExpression) != nil else {
            return ["error": "Invalid TEC member."]
        }
        switch input["action"] as? String {
        case "state":
            if let owner, owner != caller { stop() }
        case "stop":
            if owner == caller { stop() }
        case "skip":
            guard owner == caller, let id = session, mode == "countdown", canSkipCountdown,
                  let eligibleAt, eligibleAt.timeIntervalSinceNow > 0 else { return state() }
            let tappedAt = Date()
            let (status, reply) = await relay("skip", owner: caller, session: id)
            guard session == id else { return state() }
            guard status == 200, reply["ok"] as? Bool == true else {
                return ["error": "Go Live Now couldn’t connect. You can wait for the countdown or try again."]
            }
            canSkipCountdown = false
            if mode == "countdown" {
                self.eligibleAt = tappedAt
                scheduleLocationReports(for: id)
            }
        case "start":
            if owner == caller { return state() }
            if owner != nil { await stopAndWait() }
            let id = UUID().uuidString.lowercased()
            owner = caller
            session = id
            mode = "starting"
            guard await requestPermission(), session == id else {
                if session == id { stop() }
                return ["error": "Allow location access in iPhone Settings to go live."]
            }
            let (status, reply) = await relay("start", owner: caller, session: id)
            guard session == id else {
                if status == 200 { _ = await relay("stop", owner: caller, session: id) }
                return state()
            }
            guard status == 200 else {
                stop()
                return ["error": "Live Map could not connect. Try again shortly."]
            }
            eligibleAt = Date().addingTimeInterval(max(30, (reply["waitMs"] as? Double ?? 0) / 1000))
            canSkipCountdown = reply["canSkipCountdown"] as? Bool == true
            mode = "countdown"
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
            manager.startUpdatingLocation()
            scheduleLocationReports(for: id)
        default: return ["error": "Unknown Live Map action."]
        }
        return state()
    }

    func stop() {
        guard let previous = clearState() else { return }
        Task { _ = await relay("stop", owner: previous.owner, session: previous.session) }
    }

    func stopAndWait() async {
        guard let previous = clearState() else { return }
        _ = await relay("stop", owner: previous.owner, session: previous.session)
    }

    private func clearState() -> (owner: String, session: String)? {
        guard let owner, let session else { return nil }
        self.owner = nil
        self.session = nil
        mode = "off"
        eligibleAt = nil
        canSkipCountdown = false
        locationReportTask?.cancel()
        locationReportTask = nil
        lastLocationRefresh = nil
        lastReply = nil
        lastAttempt = nil
        nearby = []
        sending = false
        manager.stopUpdatingLocation()
        let pending = permissionReply
        permissionReply = nil
        pending?.resume(returning: false)
        return (owner, session)
    }

    private func scheduleLocationReports(for id: String) {
        locationReportTask?.cancel()
        guard let eligibleAt else { return }
        let delay = max(0, eligibleAt.timeIntervalSinceNow)
        locationReportTask = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(delay))
                while !Task.isCancelled, self?.session == id {
                    self?.reportCurrentLocation()
                    try await Task.sleep(for: .seconds(6))
                }
            } catch {
                return
            }
        }
    }

    private func reportCurrentLocation() {
        guard let eligibleAt, Date() >= eligibleAt, !sending else { return }
        if let fix = manager.location, isFresh(fix, since: eligibleAt) {
            // Keep the live session current when Core Location has no movement to report.
            locationManager(manager, didUpdateLocations: [fix])
        } else if UIApplication.shared.applicationState == .active,
                  (lastLocationRefresh?.timeIntervalSinceNow ?? -100) <= -12 {
            lastLocationRefresh = Date()
            manager.stopUpdatingLocation()
            manager.startUpdatingLocation()
        }
    }

    private func isFresh(_ fix: CLLocation, since eligibleAt: Date) -> Bool {
        fix.timestamp >= eligibleAt && fix.timestamp.timeIntervalSinceNow > -19 && fix.horizontalAccuracy >= 0
    }

    private func state() -> [String: Any] {
        let seconds = eligibleAt.map { max(0, Int(ceil($0.timeIntervalSinceNow))) } ?? 0
        let live = mode == "live" && (lastReply?.timeIntervalSinceNow ?? -100) > -19
        let visibleMode = live ? "live" : mode == "live" ? "reconnecting" :
            mode == "countdown" && seconds == 0 ? "locating" : mode
        return ["mode": visibleMode, "seconds": seconds, "members": live ? nearby : [],
                "canSkipCountdown": canSkipCountdown && visibleMode == "countdown"]
    }

    private func requestPermission() async -> Bool {
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: return true
        case .notDetermined:
            return await withCheckedContinuation { continuation in
                permissionReply = continuation
                manager.requestWhenInUseAuthorization()
            }
        default: return false
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        guard status != .notDetermined else { return }
        let allowed = status == .authorizedAlways || status == .authorizedWhenInUse
        let pending = permissionReply
        permissionReply = nil
        pending?.resume(returning: allowed)
        if !allowed { stop() }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let owner, let session, let eligibleAt, let fix = locations.last, !sending,
              Date() >= eligibleAt, isFresh(fix, since: eligibleAt),
              (lastAttempt?.timeIntervalSinceNow ?? -100) < -4.5 else { return }
        lastAttempt = Date()
        sending = true
        Task {
            let (status, reply) = await relay("position", owner: owner, session: session, fix: fix)
            guard self.session == session else { return }
            sending = false
            if [401, 403, 409].contains(status) {
                stop()
            } else if status == 200, let members = reply["members"] as? [[String: Any]], !members.isEmpty {
                nearby = members
                lastReply = Date()
                mode = "live"
            }
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied { stop() }
    }

    private func relay(_ action: String, owner: String, session: String, fix: CLLocation? = nil)
        async -> (Int, [String: Any]) {
        var payload: [String: Any] = ["action": action, "owner": owner, "sessionId": session]
        if let fix {
            payload["lat"] = fix.coordinate.latitude
            payload["lng"] = fix.coordinate.longitude
        }
        guard let body = try? JSONSerialization.data(withJSONObject: payload),
              let (status, reply) = try? await club.json("/api/live-map", method: "POST", body: body,
                                                        contentType: "application/json") else {
            return (0, [:])
        }
        return (status, reply as? [String: Any] ?? [:])
    }
}


private final class TecMapAnnotation: MKPointAnnotation {
    var icon: String?
    var opensMaps = false
}

private final class TecRadarOverlay: MKTileOverlay {
    private let frame: Int
    init(frame: Int) {
        self.frame = frame
        super.init(urlTemplate: nil)
        canReplaceMapContent = false
    }

    override func url(forTilePath path: MKTileOverlayPath) -> URL {
        let half = 20037508.342789244
        let step = 2 * half / pow(2, Double(path.z))
        let bounds = [-half + Double(path.x) * step, half - Double(path.y + 1) * step,
                      -half + Double(path.x + 1) * step, half - Double(path.y) * step]
        let box = bounds.map { String($0) }.joined(separator: ",")
        // All interpolated values are numeric and the host is fixed.
        return URL(string: "https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer/export?bbox=\(box)&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image&frame=\(frame)")!
    }
}

@MainActor
private final class TecAppleMap: NSObject, @preconcurrency MKMapViewDelegate, @preconcurrency UIGestureRecognizerDelegate {
    private let map = MKMapView()
    private let viewport = UIView()
    private let onEvent: (String) -> Void
    private lazy var controls = TecAppleMapControls(host: viewport) { [weak self] action in
        self?.onEvent("control:" + action)
    }
    private var annotations: [String: TecMapAnnotation] = [:]
    private var markerImages: [String: UIImage] = [:]
    private var pendingIconImages = Set<String>()
    private var cameraVersion: Int?
    private var followsOwnLocation = true
    private var needsBackup = false
    private var radar: TecRadarOverlay?
    private var radarFrame = 0

    func mapView(_ mapView: MKMapView, rendererFor overlay: any MKOverlay) -> MKOverlayRenderer {
        guard let tiles = overlay as? TecRadarOverlay else { return MKOverlayRenderer(overlay: overlay) }
        let renderer = MKTileOverlayRenderer(tileOverlay: tiles)
        renderer.alpha = 0.5
        return renderer
    }

    private func setRadarFrame(_ frame: Int) {
        guard frame != radarFrame else { return }
        radarFrame = frame
        if let radar { map.removeOverlay(radar) }
        radar = frame > 0 ? TecRadarOverlay(frame: frame) : nil
        if let radar { map.addOverlay(radar, level: .aboveRoads) }
    }

    init(onEvent: @escaping (String) -> Void) {
        self.onEvent = onEvent
        super.init()
        viewport.clipsToBounds = true
        viewport.isHidden = true
        viewport.addSubview(map)
        map.delegate = self
        map.isRotateEnabled = false
        map.isPitchEnabled = false
        observeManualCameraGestures()
    }

    private func observeManualCameraGestures() {
        let pan = UIPanGestureRecognizer(target: self, action: #selector(pauseFollowing(_:)))
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pauseFollowing(_:)))
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(pauseFollowing(_:)))
        doubleTap.numberOfTapsRequired = 2
        let twoFingerTap = UITapGestureRecognizer(target: self, action: #selector(pauseFollowing(_:)))
        twoFingerTap.numberOfTouchesRequired = 2
        let gestures: [UIGestureRecognizer] = [pan, pinch, doubleTap, twoFingerTap]
        for gesture in gestures {
            gesture.delegate = self
            gesture.cancelsTouchesInView = false
            gesture.delaysTouchesEnded = false
            map.addGestureRecognizer(gesture)
        }
    }

    @objc private func pauseFollowing(_ gesture: UIGestureRecognizer) {
        if gesture.state == .began || gesture.state == .ended {
            followsOwnLocation = false
        }
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }

    func hide() {
        viewport.isHidden = true
    }

    func handle(_ input: [String: Any], browser: WKWebView) {
        switch input["action"] as? String {
        case "hide":
            hide()
        case "zoom":
            guard !viewport.isHidden, let delta = input["delta"] as? Int, [-1, 1].contains(delta) else { return }
            followsOwnLocation = false
            let factor = delta > 0 ? 0.5 : 2.0
            let region = map.region
            setRegion(center: region.center, latitude: region.span.latitudeDelta * factor,
                      longitude: region.span.longitudeDelta * factor, animated: true)
        case "update":
            update(input, browser: browser)
        default:
            break
        }
    }

    func mapViewDidFinishRenderingMap(_ mapView: MKMapView, fullyRendered: Bool) {
        if fullyRendered && needsBackup {
            needsBackup = false
            onEvent("tiles-loaded")
        }
    }

    func mapViewDidFailLoadingMap(_ mapView: MKMapView, withError error: Error) {
        guard !needsBackup else { return }
        needsBackup = true
        onEvent("tiles-pending")
    }

    private func update(_ input: [String: Any], browser: WKWebView) {
        guard let parent = browser.superview,
              let area = rectangle(input["area"]), let clip = rectangle(input["clip"]),
              let width = input["viewportWidth"] as? Double, width > 0, width < 10_000 else {
            hide()
            return
        }
        let scale = browser.bounds.width / CGFloat(width)
        let anchor = browser.convert(CGPoint.zero, to: parent)
        let full = area.applying(CGAffineTransform(scaleX: scale, y: scale)).offsetBy(dx: anchor.x, dy: anchor.y)
        let mask = clip.applying(CGAffineTransform(scaleX: scale, y: scale)).offsetBy(dx: anchor.x, dy: anchor.y)
        let visible = full.intersection(mask).intersection(browser.frame)
        guard !visible.isNull, !visible.isEmpty else {
            hide()
            return
        }
        if viewport.superview !== parent {
            parent.addSubview(viewport)
        }
        viewport.frame = visible
        map.frame = full.offsetBy(dx: -visible.minX, dy: -visible.minY)
        let expandedControls = input["controls"] as? [String: Any]
        controls.update(expandedControls, satellite: input["satellite"] as? Bool == true,
                        daylight: input["daylight"] as? Bool == true)
        map.layoutMargins.bottom = expandedControls == nil ? 8 : 116
        viewport.isHidden = false

        let mapType: MKMapType = input["satellite"] as? Bool == true ? .satellite : .standard
        let appearance: UIUserInterfaceStyle = input["daylight"] as? Bool == true ? .light : .dark
        if map.mapType != mapType { map.mapType = mapType }
        if map.overrideUserInterfaceStyle != appearance { map.overrideUserInterfaceStyle = appearance }
        setRadarFrame(input["radarFrame"] as? Int ?? 0)
        let ownLocation = updatePins(input["pins"] as? [[String: Any]] ?? [])
        if let requested = input["cameraVersion"] as? Int, requested != cameraVersion,
           let center = coordinate(input["center"] as? [String: Any] ?? [:]) {
            let previouslySet = cameraVersion != nil
            cameraVersion = requested
            followsOwnLocation = input["followOwn"] as? Bool != false
            if previouslySet && input["keepZoom"] as? Bool == true {
                map.setCenter(center, animated: true)
            } else {
                let zoom = max(5, min(18, input["zoom"] as? Int ?? 11))
                let longitude = 360 * Double(full.width) / (256 * pow(2.0, Double(zoom)))
                let latitude = longitude * Double(full.height / full.width) * cos(center.latitude * .pi / 180)
                setRegion(center: center, latitude: latitude, longitude: longitude, animated: previouslySet)
            }
        } else if followsOwnLocation, input["followOwn"] as? Bool != false, let ownLocation {
            let pin = map.convert(ownLocation, toPointTo: viewport)
            let safe = viewport.bounds.insetBy(dx: viewport.bounds.width * 0.15, dy: viewport.bounds.height * 0.15)
            if !safe.contains(pin) {
                map.setCenter(ownLocation, animated: true)
            }
        }
    }

    private func setRegion(center: CLLocationCoordinate2D, latitude: Double, longitude: Double, animated: Bool) {
        let span = MKCoordinateSpan(latitudeDelta: max(0.001, min(90, latitude)),
                                    longitudeDelta: max(0.001, min(180, longitude)))
        map.setRegion(MKCoordinateRegion(center: center, span: span), animated: animated)
    }

    private func updatePins(_ pins: [[String: Any]]) -> CLLocationCoordinate2D? {
        var visible = Set<String>()
        var location: CLLocationCoordinate2D?
        for pin in pins {
            guard let id = pin["id"] as? String, let point = coordinate(pin) else { continue }
            visible.insert(id)
            let icon = pin["icon"] as? String
            let label = pin["label"] as? String
            let opensMaps = pin["opensMaps"] as? Bool == true || icon == "e85-station"
            let annotation = annotations[id] ?? TecMapAnnotation()
            if annotations[id] != nil, annotation.icon != icon || annotation.opensMaps != opensMaps || (icon != nil && annotation.title != label) {
                map.removeAnnotation(annotation)
                annotations.removeValue(forKey: id)
            }
            annotation.coordinate = point
            annotation.title = label
            let detail = opensMaps ? pin[icon == "e85-station" ? "address" : "note"] as? String : nil
            if annotation.subtitle != detail { annotation.subtitle = detail }
            annotation.opensMaps = opensMaps
            annotation.icon = icon
            if annotations[id] == nil {
                annotations[id] = annotation
                map.addAnnotation(annotation)
            }
            if pin["own"] as? Bool == true {
                location = point
            }
        }
        for id in Array(annotations.keys) where !visible.contains(id) {
            if let annotation = annotations.removeValue(forKey: id) {
                map.removeAnnotation(annotation)
            }
        }
        return location
    }

    func mapView(_ mapView: MKMapView, viewFor annotation: any MKAnnotation) -> MKAnnotationView? {
        guard let marker = annotation as? TecMapAnnotation else { return nil }
        guard let icon = marker.icon, let image = markerImage(icon) else {
            let identifier = "default-member-marker"
            let view = mapView.dequeueReusableAnnotationView(withIdentifier: identifier) as? MKMarkerAnnotationView
                ?? MKMarkerAnnotationView(annotation: marker, reuseIdentifier: identifier)
            view.annotation = marker
            view.titleVisibility = .visible
            view.canShowCallout = true
            view.rightCalloutAccessoryView = marker.opensMaps ? stationMapsButton() : nil
            return view
        }
        let identifier = "vehicle-icon"
        let view = mapView.dequeueReusableAnnotationView(withIdentifier: identifier)
            ?? MKAnnotationView(annotation: marker, reuseIdentifier: identifier)
        view.annotation = marker
        let font = UIFont.systemFont(ofSize: 10, weight: .semibold)
        let label = (marker.title ?? "TEC member") as NSString
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        paragraph.lineBreakMode = .byTruncatingTail
        let attributes: [NSAttributedString.Key: Any] = [
            .font: font, .foregroundColor: UIColor.white, .paragraphStyle: paragraph
        ]
        let width = min(110, max(56, ceil(label.size(withAttributes: attributes).width) + 10))
        let nameHeight = ceil(font.lineHeight) + 4
        let size = CGSize(width: width, height: image.size.height + nameHeight)
        view.image = UIGraphicsImageRenderer(size: size).image { _ in
            image.draw(at: CGPoint(x: (width - image.size.width) / 2, y: 0))
            let badge = CGRect(x: 0, y: image.size.height, width: width, height: nameHeight)
            UIColor.black.withAlphaComponent(0.82).setFill()
            UIBezierPath(roundedRect: badge, cornerRadius: 5).fill()
            label.draw(with: badge.insetBy(dx: 4, dy: 2), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine],
                       attributes: attributes, context: nil)
        }
        view.centerOffset = CGPoint(x: 0, y: -size.height / 2)
        view.canShowCallout = true
        view.rightCalloutAccessoryView = marker.opensMaps ? stationMapsButton() : nil
        return view
    }

    private func stationMapsButton() -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle("Maps", for: .normal)
        button.accessibilityLabel = "Open in Maps"
        button.frame = CGRect(x: 0, y: 0, width: 48, height: 44)
        return button
    }

    func mapView(_ mapView: MKMapView, annotationView view: MKAnnotationView,
                 calloutAccessoryControlTapped control: UIControl) {
        guard let marker = view.annotation as? TecMapAnnotation, marker.opensMaps else { return }
        let item = MKMapItem(placemark: MKPlacemark(coordinate: marker.coordinate))
        item.name = marker.title
        item.openInMaps()
    }

    private func markerImage(_ icon: String) -> UIImage? {
        if let image = markerImages[icon] { return image }
        if icon.range(of: #"^custom-[0-9a-f]{16}$"#, options: .regularExpression) != nil {
            loadCustomIcon(icon)
            return nil
        }
        guard icon.range(of: #"^[a-z0-9-]{1,24}$"#, options: .regularExpression) != nil,
              let url = Bundle.main.url(forResource: icon, withExtension: "png",
                                        subdirectory: "TecMemberAssets/assets/map-icons"),
              let source = UIImage(contentsOfFile: url.path) else { return nil }
        let size = CGSize(width: 56, height: 56 * source.size.height / source.size.width)
        let image = UIGraphicsImageRenderer(size: size).image { _ in
            source.draw(in: CGRect(origin: .zero, size: size))
        }
        markerImages[icon] = image
        return image
    }

    private func loadCustomIcon(_ icon: String) {
        guard pendingIconImages.insert(icon).inserted else { return }
        Task { [weak self] in
            let request = URLRequest(url: URL(string: clubOrigin + "/api/app-assets/" + icon)!, timeoutInterval: 8)
            guard let (data, reply) = try? await URLSession.shared.data(for: request),
                  (reply as? HTTPURLResponse)?.statusCode == 200, reply.mimeType == "image/png",
                  let source = UIImage(data: data), source.size.width > 0, source.size.height > 0 else {
                try? await Task.sleep(for: .seconds(30))
                self?.pendingIconImages.remove(icon)
                return
            }
            guard let self else { return }
            self.pendingIconImages.remove(icon)
            let ratio = min(56 / source.size.width, 42 / source.size.height)
            let size = CGSize(width: max(1, source.size.width * ratio), height: max(1, source.size.height * ratio))
            self.markerImages[icon] = UIGraphicsImageRenderer(size: size).image { _ in
                source.draw(in: CGRect(origin: .zero, size: size))
            }
            let markers = self.annotations.values.filter { $0.icon == icon }
            self.map.removeAnnotations(markers)
            self.map.addAnnotations(markers)
        }
    }

    private func coordinate(_ input: [String: Any]) -> CLLocationCoordinate2D? {
        guard let lat = input["lat"] as? Double, let lng = input["lng"] as? Double else { return nil }
        let coordinate = CLLocationCoordinate2D(latitude: lat, longitude: lng)
        return CLLocationCoordinate2DIsValid(coordinate) ? coordinate : nil
    }

    private func rectangle(_ value: Any?) -> CGRect? {
        guard let rect = value as? [String: Any],
              let x = rect["x"] as? Double, let y = rect["y"] as? Double,
              let width = rect["width"] as? Double, let height = rect["height"] as? Double,
              x.isFinite, y.isFinite, width > 0, height > 0, width < 10_000, height < 10_000 else { return nil }
        return CGRect(x: CGFloat(x), y: CGFloat(y), width: CGFloat(width), height: CGFloat(height))
    }
}

@MainActor
private final class TecAppleMapControls {
    private let header = UIStackView()
    private let tools = UIStackView()
    private let toolRail = UIScrollView()
    private let actions = UIStackView()
    private let status = UILabel()
    private let countdown = UILabel()
    private let action: (String) -> Void
    private lazy var sharing = button("Go Live", command: "share", red: true)
    private lazy var skipCountdown = button("Go Live Now", command: "skip", red: true)
    private lazy var backup = button("Use backup map", command: "backup")
    private lazy var satellite = button("Satellite", command: "satellite")
    private lazy var theme = button("☀", command: "theme")
    private lazy var e85 = button("E85", command: "e85")
    private lazy var radar = button("Radar", command: "radar")

    init(host: UIView, action: @escaping (String) -> Void) {
        self.action = action
        for stack in [header, tools, actions] {
            stack.axis = .vertical
            stack.spacing = 4
            stack.translatesAutoresizingMaskIntoConstraints = false
            stack.isHidden = true
            host.addSubview(stack)
        }
        toolRail.translatesAutoresizingMaskIntoConstraints = false
        toolRail.isHidden = true
        host.addSubview(toolRail)
        toolRail.addSubview(tools)
        let preferredHeight = toolRail.heightAnchor.constraint(equalTo: tools.heightAnchor)
        preferredHeight.priority = UILayoutPriority(249)
        preferredHeight.isActive = true
        let title = UILabel()
        style(title, size: 18, weight: .bold)
        title.text = "Live Map"
        style(status, size: 14, weight: .regular, green: true)
        style(countdown, size: 26, weight: .bold, green: true)
        for item in [title, status, countdown] { header.addArrangedSubview(item) }
        skipCountdown.isHidden = true
        header.addArrangedSubview(skipCountdown)
        let returnButton = button("RETURN", command: "toggle-size")
        returnButton.accessibilityLabel = "Return to normal map view"
        let recenter = button("◎", command: "recenter")
        recenter.accessibilityLabel = "Recenter and follow your location"
        let alertButton = button("", command: "alert")
        alertButton.setImage(UIImage(systemName: "exclamationmark.triangle.fill",
                                     withConfiguration: UIImage.SymbolConfiguration(pointSize: 24)), for: .normal)
        alertButton.accessibilityLabel = "Alerts"
        alertButton.tintColor = UIColor(red: 0.81, green: 0.07, blue: 0.13, alpha: 1)
        alertButton.backgroundColor = .systemYellow
        alertButton.layer.borderColor = UIColor.systemYellow.cgColor
        for item in [returnButton, button("+", command: "zoom-in"), button("−", command: "zoom-out"),
                     recenter, satellite, theme, e85, radar, alertButton] { tools.addArrangedSubview(item) }
        tools.arrangedSubviews[1].accessibilityLabel = "Zoom in"
        tools.arrangedSubviews[2].accessibilityLabel = "Zoom out"
        for item in [backup, button("Who’s Live", command: "member-list"), sharing] { actions.addArrangedSubview(item) }
        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: host.topAnchor, constant: 8),
            header.leadingAnchor.constraint(equalTo: host.leadingAnchor, constant: 12),
            header.trailingAnchor.constraint(equalTo: host.trailingAnchor, constant: -12),
            toolRail.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 8),
            toolRail.bottomAnchor.constraint(lessThanOrEqualTo: actions.topAnchor, constant: -8),
            toolRail.trailingAnchor.constraint(equalTo: host.trailingAnchor, constant: -10),
            toolRail.widthAnchor.constraint(equalToConstant: 88),
            tools.leadingAnchor.constraint(equalTo: toolRail.contentLayoutGuide.leadingAnchor),
            tools.trailingAnchor.constraint(equalTo: toolRail.contentLayoutGuide.trailingAnchor),
            tools.topAnchor.constraint(equalTo: toolRail.contentLayoutGuide.topAnchor),
            tools.bottomAnchor.constraint(equalTo: toolRail.contentLayoutGuide.bottomAnchor),
            tools.widthAnchor.constraint(equalTo: toolRail.frameLayoutGuide.widthAnchor),
            actions.leadingAnchor.constraint(equalTo: host.leadingAnchor, constant: 12),
            actions.trailingAnchor.constraint(equalTo: host.trailingAnchor, constant: -12),
            actions.bottomAnchor.constraint(equalTo: host.bottomAnchor, constant: -12)
        ])
    }

    func update(_ controls: [String: Any]?, satellite useSatellite: Bool, daylight: Bool) {
        toolRail.isHidden = controls == nil
        for stack in [header, tools, actions] { stack.isHidden = controls == nil }
        guard let controls else { return }
        status.text = controls["status"] as? String
        countdown.text = controls["seconds"] as? String
        countdown.isHidden = countdown.text?.isEmpty != false
        skipCountdown.isHidden = controls["skip"] as? Bool != true
        skipCountdown.isEnabled = controls["skipEnabled"] as? Bool == true
        skipCountdown.alpha = skipCountdown.isEnabled ? 1 : 0.55
        let shareTitle = controls["action"] as? String ?? "Go Live"
        sharing.setTitle(shareTitle, for: .normal)
        sharing.accessibilityLabel = shareTitle
        sharing.isEnabled = controls["enabled"] as? Bool == true
        sharing.alpha = sharing.isEnabled ? 1 : 0.55
        backup.isHidden = controls["backup"] as? Bool != true
        satellite.setTitle(useSatellite ? "Streets" : "Satellite", for: .normal)
        satellite.accessibilityLabel = useSatellite ? "Switch to Streets" : "Switch to Satellite"
        theme.setTitle(daylight ? "☾" : "☀", for: .normal)
        theme.accessibilityLabel = daylight ? "Switch to Night" : "Switch to Daylight"
        theme.isHidden = useSatellite
        e85.tintColor = .black
        e85.backgroundColor = controls["e85"] as? Bool == true ? .systemOrange : .systemYellow
        e85.accessibilityValue = controls["e85"] as? Bool == true ? "On" : "Off"
        radar.backgroundColor = controls["radar"] as? Bool == true
            ? UIColor(red: 0.1, green: 0.33, blue: 0.23, alpha: 1)
            : UIColor(white: 0.1, alpha: 0.92)
        radar.accessibilityValue = controls["radar"] as? Bool == true ? "On" : "Off"
    }

    private func button(_ title: String, command: String, red: Bool = false) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.tintColor = .white
        button.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
        button.accessibilityLabel = title
        panel(button, fill: red ? UIColor(red: 0.66, green: 0.10, blue: 0.15, alpha: 1) : UIColor(white: 0.10, alpha: 0.92))
        let height = button.heightAnchor.constraint(equalToConstant: red ? 48 : 44)
        height.priority = .defaultHigh
        height.isActive = true
        button.addAction(UIAction { [weak self] _ in self?.action(command) }, for: .touchUpInside)
        return button
    }

    private func style(_ label: UILabel, size: CGFloat, weight: UIFont.Weight, green: Bool = false) {
        label.font = .systemFont(ofSize: size, weight: weight)
        label.textColor = .white
        label.numberOfLines = 0
        label.textAlignment = .center
        let height = label.heightAnchor.constraint(greaterThanOrEqualToConstant: 35)
        height.priority = .defaultHigh
        height.isActive = true
        panel(label, fill: green ? UIColor(red: 0.09, green: 0.20, blue: 0.16, alpha: 0.92) : UIColor(white: 0.10, alpha: 0.92))
    }

    private func panel(_ view: UIView, fill: UIColor) {
        view.backgroundColor = fill
        view.layer.cornerRadius = 7
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor(white: 0.7, alpha: 0.40).cgColor
        view.clipsToBounds = true
    }

}
