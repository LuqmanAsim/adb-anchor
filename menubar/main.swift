import AppKit
import Darwin
import Foundation
import LocalAuthentication
import UserNotifications
import WebKit

let apiBase = (ProcessInfo.processInfo.environment["ADB_ANCHOR_URL"] ?? "http://127.0.0.1:47823")
  .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
let localHost = URL(string: apiBase)?.host ?? "127.0.0.1"
let menuBarOnlyDefaultsKey = "menuBarOnly"
let logPath = NSHomeDirectory() + "/Library/Logs/ADBAnchor.log"

enum HealthTone: Equatable {
  case healthy
  case warning
  case error

  var color: NSColor {
    switch self {
    case .healthy: return .systemGreen
    case .warning: return .systemOrange
    case .error: return .systemRed
    }
  }
}

enum DotTone {
  case online
  case warn
  case busy
  case idle

  var color: NSColor {
    switch self {
    case .online: return .systemGreen
    case .warn: return .systemOrange
    case .busy: return .systemOrange
    case .idle: return .secondaryLabelColor
    }
  }
}

struct Device {
  let id: String
  let kind: String
  let name: String
  let ip: String?
  let online: Bool
  let status: String
  let busy: String?
  let wiredState: String?
  let endpointState: String?
  let endpointEnabled: Bool
  let networkStates: [String]
  let canWireless: Bool
  let wirelessOn: Bool
  let saved: Bool

  var wiredOk: Bool { wiredState == "device" }
  var netConnected: Bool { endpointState == "device" || networkStates.contains("device") }
  var unauthorized: Bool {
    wiredState == "unauthorized" || networkStates.contains("unauthorized") || (status == "unauthorized" && !online)
  }
  var wifiIsOn: Bool { wirelessOn || endpointEnabled }

  var dotTone: DotTone {
    if online { return .online }
    if unauthorized { return .warn }
    if busy != nil || endpointEnabled || status == "searching" { return .busy }
    return .idle
  }

  var stateText: String {
    if let busy, !busy.isEmpty { return busy }
    if unauthorized { return "Needs permission" }
    if kind == "emulator" {
      if wiredOk { return "USB" }
      if wiredState == "offline" { return "Offline" }
      return "Emulator"
    }
    if wiredOk && netConnected { return "USB + Wi-Fi" }
    if netConnected {
      if let ip, !ip.isEmpty { return "Wi-Fi · \(ip)" }
      return "Wi-Fi"
    }
    if wiredOk { return "USB" }
    if endpointEnabled || wirelessOn { return "Looking over Wi-Fi…" }
    if wiredState == "offline" || endpointState == "offline" { return "Offline" }
    return "Not connected"
  }
}

struct AlertItem {
  let id: Int
  let kind: String
  let title: String
  let body: String
  let actions: [String]
  let deviceIp: String?
  let entityId: String?
  let muted: Bool
  let appLabel: String?
  let packageName: String?
  let code: String?
  let notificationKey: String?
  let hasReply: Bool
  let replyIndex: Int?
  let replyLabel: String?
  let conversation: String?
}

struct ClipItem {
  let id: String
  let kind: String
  let source: String
  let text: String
  let file: String?
  let width: Int
  let height: Int
  let at: TimeInterval
}

struct LogRow {
  let ts: TimeInterval
  let level: String
  let text: String
}

struct Snapshot {
  let reachable: Bool
  let adbFound: Bool
  let adbServerOk: Bool
  let devices: [Device]
  let logs: [LogRow]
  let paused: Bool
  let pausedUntil: TimeInterval
  let notificationsMuted: Bool
  let notificationsMutedUntil: TimeInterval
  let alerts: [AlertItem]
  let updateAvailable: Bool
  let updateLatest: String
  let updateReady: Bool
  let clipboardEnabled: Bool
  let clip: ClipItem?
  let allowRemoteUnlock: Bool

  static let unreachable = Snapshot(
    reachable: false, adbFound: false, adbServerOk: false, devices: [], logs: [],
    paused: false, pausedUntil: 0, notificationsMuted: false, notificationsMutedUntil: 0,
    alerts: [], updateAvailable: false, updateLatest: "", updateReady: false,
    clipboardEnabled: false, clip: nil, allowRemoteUnlock: false
  )

  var onlineCount: Int { devices.filter(\.online).count }
  var anyUnauthorized: Bool { devices.contains(where: \.unauthorized) }

  var healthTone: HealthTone {
    if !reachable || !adbFound || !adbServerOk { return .error }
    if paused { return .warning }
    if anyUnauthorized || onlineCount == 0 { return .warning }
    return .healthy
  }

  var statusLine: String {
    if !reachable { return "ADB Anchor is not running" }
    if !adbFound { return "adb not found" }
    if !adbServerOk { return "ADB not responding" }
    if paused { return "Watching paused · \(onlineCount) online" }
    if anyUnauthorized { return "ADB ready · permission needed on phone" }
    if onlineCount == 0 { return "ADB ready · no devices connected" }
    return "ADB ready · \(onlineCount) \(onlineCount == 1 ? "device" : "devices") online"
  }

  var mutedLine: String? {
    guard notificationsMuted else { return nil }
    let mins = max(1, Int(ceil((notificationsMutedUntil - Date().timeIntervalSince1970 * 1000) / 60000)))
    return "Notifications muted for \(mins) min"
  }

  var signature: String {
    let devicePart = devices.map {
      "\($0.id)|\($0.name)|\($0.stateText)|\($0.dotTone)|\($0.online)|\($0.wifiIsOn)|\($0.canWireless)|\($0.busy ?? "")|\($0.ip ?? "")"
    }.joined(separator: ";")
    let logPart = logs.suffix(3).map { "\($0.ts)|\($0.level)|\($0.text)" }.joined(separator: ";")
    return "\(reachable)|\(adbFound)|\(adbServerOk)|\(paused)|\(notificationsMuted)|\(updateReady)|\(allowRemoteUnlock)|\(statusLine)|\(devicePart)|\(logPart)"
  }

  static func parse(_ data: Data) -> Snapshot? {
    guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    let adb = root["adb"] as? [String: Any] ?? [:]
    let rawDevices = root["entities"] as? [[String: Any]] ?? []
    let devices = rawDevices.map { raw -> Device in
      let wired = raw["wired"] as? [String: Any]
      let endpoint = raw["endpoint"] as? [String: Any]
      let network = raw["network"] as? [[String: Any]] ?? []
      let rawBusy = raw["busy"] as? String
      return Device(
        id: raw["id"] as? String ?? "",
        kind: raw["kind"] as? String ?? "phone",
        name: (raw["nickname"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? (raw["name"] as? String ?? "Android device"),
        ip: raw["ip"] as? String,
        online: raw["online"] as? Bool ?? false,
        status: raw["status"] as? String ?? "offline",
        busy: (rawBusy?.isEmpty == false) ? rawBusy : nil,
        wiredState: wired?["state"] as? String,
        endpointState: endpoint?["state"] as? String,
        endpointEnabled: endpoint?["enabled"] as? Bool ?? false,
        networkStates: network.compactMap { $0["state"] as? String },
        canWireless: raw["canWireless"] as? Bool ?? false,
        wirelessOn: raw["wirelessOn"] as? Bool ?? false,
        saved: raw["saved"] as? Bool ?? false
      )
    }
    let logs = (root["logs"] as? [[String: Any]] ?? []).compactMap { raw -> LogRow? in
      guard let text = raw["text"] as? String else { return nil }
      let ts = (raw["t"] as? NSNumber)?.doubleValue ?? 0
      return LogRow(ts: ts, level: raw["level"] as? String ?? "info", text: text)
    }
    let alerts = (root["notifications"] as? [[String: Any]] ?? []).compactMap { raw -> AlertItem? in
      guard let id = (raw["id"] as? NSNumber)?.intValue else { return nil }
      let rawActions = raw["actions"] as? [String] ?? []
      let rawAppLabel = raw["appLabel"] as? String
      let rawPackage = raw["package"] as? String
      let rawCode = raw["code"] as? String
      let rawNotifKey = raw["notificationKey"] as? String
      return AlertItem(
        id: id,
        kind: raw["kind"] as? String ?? "info",
        title: raw["title"] as? String ?? "ADB Anchor",
        body: raw["body"] as? String ?? "",
        actions: rawActions,
        deviceIp: raw["deviceIp"] as? String,
        entityId: raw["entityId"] as? String,
        muted: raw["muted"] as? Bool ?? false,
        appLabel: rawAppLabel?.isEmpty == false ? rawAppLabel : nil,
        packageName: rawPackage?.isEmpty == false ? rawPackage : nil,
        code: rawCode?.isEmpty == false ? rawCode : nil,
        notificationKey: rawNotifKey?.isEmpty == false ? rawNotifKey : nil,
        hasReply: raw["hasReply"] as? Bool ?? false,
        replyIndex: (raw["replyIndex"] as? NSNumber)?.intValue,
        replyLabel: (raw["replyLabel"] as? String)?.isEmpty == false ? raw["replyLabel"] as? String : nil,
        conversation: (raw["conversation"] as? String)?.isEmpty == false ? raw["conversation"] as? String : nil
      )
    }
    let update = root["update"] as? [String: Any] ?? [:]
    let download = update["download"] as? [String: Any] ?? [:]
    let clipboardRaw = root["clipboard"] as? [String: Any] ?? [:]
    let clipItem: ClipItem? = (clipboardRaw["current"] as? [String: Any]).flatMap { raw -> ClipItem? in
      guard let id = raw["id"] as? String, !id.isEmpty else { return nil }
      return ClipItem(
        id: id,
        kind: raw["kind"] as? String ?? "text",
        source: raw["source"] as? String ?? "mac",
        text: raw["text"] as? String ?? "",
        file: raw["file"] as? String,
        width: (raw["w"] as? NSNumber)?.intValue ?? 0,
        height: (raw["h"] as? NSNumber)?.intValue ?? 0,
        at: (raw["at"] as? NSNumber)?.doubleValue ?? 0
      )
    }
    return Snapshot(
      reachable: true,
      adbFound: adb["found"] as? Bool ?? false,
      adbServerOk: adb["serverOk"] as? Bool ?? false,
      devices: devices,
      logs: logs,
      paused: root["paused"] as? Bool ?? false,
      pausedUntil: (root["pausedUntil"] as? NSNumber)?.doubleValue ?? 0,
      notificationsMuted: root["notificationsMuted"] as? Bool ?? false,
      notificationsMutedUntil: (root["notificationsMutedUntil"] as? NSNumber)?.doubleValue ?? 0,
      alerts: alerts,
      updateAvailable: update["available"] as? Bool ?? false,
      updateLatest: update["latest"] as? String ?? "",
      updateReady: (download["state"] as? String) == "ready",
      clipboardEnabled: clipboardRaw["enabled"] as? Bool ?? false,
      clip: clipItem,
      allowRemoteUnlock: (root["settings"] as? [String: Any])?["allowRemoteUnlock"] as? Bool ?? false
    )
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler {
  private var statusItem: NSStatusItem!
  private var pollTimer: Timer?
  private var mainWindow: NSWindow?
  private var webView: WKWebView?
  private var webViewLoaded = false
  private var webLoadFailed = false
  private var serverProcess: Process?
  private var serverStartInFlight = false
  private var lastServerStartAttempt = Date.distantPast
  private var isShuttingDown = false
  private var terminateReplied = false
  var launchInBackground = false
  private let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.timeoutIntervalForRequest = 2
    return URLSession(configuration: config)
  }()
  private var pollInFlight = false
  private var lastSignature = ""
  private var lastTone: HealthTone?
  private var lastPrimaryIPv4: String?
  private var networkTimer: Timer?
  private var presenceTimer: Timer?
  private var clipboardTimer: Timer?
  private var lastPasteboardChangeCount: Int = -1
  private var lastPasteboardText: String = ""
  private var lastAppliedClipId: String = ""
  private var clipboardSnapshotPrimed = false
  private var lastAlertId: Int = 0
  private var alertBaselineSet = false
  private var currentSnapshot: Snapshot = .unreachable
  private let timeFormatter: DateFormatter = {
    let formatter = DateFormatter()
    formatter.dateStyle = .none
    formatter.timeStyle = .short
    return formatter
  }()

  func applicationDidFinishLaunching(_ notification: Notification) {
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    apply(.unreachable)
    setupMainMenu()
    setupMainWindow()

    DistributedNotificationCenter.default().addObserver(
      self,
      selector: #selector(handleShowWindowNotification(_:)),
      name: NSNotification.Name("local.adbanchor.showWindow"),
      object: nil
    )

    NSWorkspace.shared.notificationCenter.addObserver(
      self,
      selector: #selector(systemDidWake(_:)),
      name: NSWorkspace.didWakeNotification,
      object: nil
    )
    lastPrimaryIPv4 = currentPrimaryIPv4()
    let netTimer = Timer(timeInterval: 5.0, repeats: true) { [weak self] _ in
      self?.checkNetworkChange()
    }
    RunLoop.main.add(netTimer, forMode: .common)
    networkTimer = netTimer

    setupNotifications()
    sendPresence()
    let presence = Timer(timeInterval: 10.0, repeats: true) { [weak self] _ in
      self?.sendPresence()
    }
    RunLoop.main.add(presence, forMode: .common)
    presenceTimer = presence

    ensureServerRunning(reportFailure: true) { [weak self] ok in
      guard let self, ok else { return }
      self.loadWebUI()
      if !self.launchInBackground {
        self.showMainWindow()
      }
    }

    refresh()
    let timer = Timer(timeInterval: 2.0, repeats: true) { [weak self] _ in self?.refresh() }
    RunLoop.main.add(timer, forMode: .common)
    pollTimer = timer

    let pasteboard = NSPasteboard.general
    lastPasteboardChangeCount = pasteboard.changeCount
    lastPasteboardText = pasteboard.string(forType: .string) ?? ""
    let clipboard = Timer(timeInterval: 0.7, repeats: true) { [weak self] _ in self?.pollPasteboard() }
    RunLoop.main.add(clipboard, forMode: .common)
    clipboardTimer = clipboard
  }

  // MARK: - Server lifecycle

  private static func healthCheck() -> Bool {
    guard let url = URL(string: "\(apiBase)/api/health") else { return false }
    let config = URLSessionConfiguration.ephemeral
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.timeoutIntervalForRequest = 0.8
    config.timeoutIntervalForResource = 0.9
    let session = URLSession(configuration: config)
    defer { session.finishTasksAndInvalidate() }
    var request = URLRequest(url: url)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    let semaphore = DispatchSemaphore(value: 0)
    var healthy = false
    session.dataTask(with: request) { data, response, error in
      if error == nil,
         let data,
         let http = response as? HTTPURLResponse,
         http.statusCode == 200,
         let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         (object["app"] as? String) == "adb-anchor" {
        healthy = true
      }
      semaphore.signal()
    }.resume()
    _ = semaphore.wait(timeout: .now() + 1.2)
    return healthy
  }

  private static func resolveRuntime() -> (directory: String, serverFile: String)? {
    let fm = FileManager.default
    let executable = Bundle.main.executableURL
      ?? URL(fileURLWithPath: ProcessInfo.processInfo.arguments[0]).standardizedFileURL
    let macOSDir = executable.deletingLastPathComponent()
    let resources = macOSDir.deletingLastPathComponent().appendingPathComponent("Resources")
    let bundledServer = resources.appendingPathComponent("server.mjs")
    if fm.fileExists(atPath: bundledServer.path) {
      return (resources.path, bundledServer.path)
    }
    let repoRoot = macOSDir
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
    let repoServer = repoRoot.appendingPathComponent("server.mjs")
    if fm.fileExists(atPath: repoServer.path) {
      return (repoRoot.path, repoServer.path)
    }
    return nil
  }

  private static func findNode() -> String? {
    let fm = FileManager.default
    var dirs = (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init)
    dirs.append(contentsOf: [
      "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin",
      NSHomeDirectory() + "/.local/bin",
    ])
    for dir in dirs {
      let candidate = dir.hasSuffix("/") ? dir + "node" : dir + "/node"
      if fm.isExecutableFile(atPath: candidate) { return candidate }
    }
    return nil
  }

  private static func openLogHandle() -> FileHandle {
    let fm = FileManager.default
    let url = URL(fileURLWithPath: logPath)
    try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    if !fm.fileExists(atPath: url.path) {
      fm.createFile(atPath: url.path, contents: nil)
    }
    guard let handle = try? FileHandle(forWritingTo: url) else { return FileHandle.nullDevice }
    _ = try? handle.seekToEnd()
    return handle
  }

  private func ensureServerRunning(reportFailure: Bool, completion: @escaping (Bool) -> Void) {
    if serverStartInFlight { return }
    serverStartInFlight = true
    lastServerStartAttempt = Date()
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      if AppDelegate.healthCheck() {
        DispatchQueue.main.async {
          self?.serverStartInFlight = false
          completion(true)
        }
        return
      }
      guard let runtime = AppDelegate.resolveRuntime(), let node = AppDelegate.findNode() else {
        DispatchQueue.main.async {
          self?.serverStartInFlight = false
          if reportFailure {
            self?.failStartup(
              "Node.js is required (brew install node). If you downloaded the zip, keep the app and its runtime together. See ~/Library/Logs/ADBAnchor.log for details."
            )
          }
          completion(false)
        }
        return
      }
      let process = Process()
      process.executableURL = URL(fileURLWithPath: node)
      process.arguments = [runtime.serverFile]
      process.currentDirectoryURL = URL(fileURLWithPath: runtime.directory)
      var env = ProcessInfo.processInfo.environment
      let defaults = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:"
        + NSHomeDirectory() + "/Library/Android/sdk/platform-tools:" + NSHomeDirectory() + "/.local/bin"
      env["PATH"] = defaults + (env["PATH"].map { ":" + $0 } ?? "")
      env["HOME"] = NSHomeDirectory()
      process.environment = env
      let logHandle = AppDelegate.openLogHandle()
      process.standardOutput = logHandle
      process.standardError = logHandle
      process.standardInput = FileHandle.nullDevice
      let stamp = ISO8601DateFormatter().string(from: Date())
      if let data = "[\(stamp)] Starting ADB Anchor server: \(node) \(runtime.serverFile)\n".data(using: .utf8) {
        _ = try? logHandle.write(contentsOf: data)
      }
      do {
        try process.run()
      } catch {
        DispatchQueue.main.async {
          self?.serverStartInFlight = false
          if reportFailure {
            self?.failStartup("Could not start the ADB Anchor helper: \(error.localizedDescription). See ~/Library/Logs/ADBAnchor.log for details.")
          }
          completion(false)
        }
        return
      }
      DispatchQueue.main.async { [weak self] in
        self?.serverProcess = process
      }
      var up = false
      for _ in 0..<100 {
        if AppDelegate.healthCheck() { up = true; break }
        Thread.sleep(forTimeInterval: 0.2)
      }
      DispatchQueue.main.async {
        self?.serverStartInFlight = false
        if up {
          completion(true)
        } else {
          if reportFailure {
            self?.failStartup("Open Terminal and run: node server.mjs from the project folder. See ~/Library/Logs/ADBAnchor.log for details.")
          }
          completion(false)
        }
      }
    }
  }

  private func failStartup(_ detail: String) {
    isShuttingDown = true
    let alert = NSAlert()
    alert.alertStyle = .critical
    alert.messageText = "ADB Anchor could not start"
    alert.informativeText = detail
    alert.addButton(withTitle: "OK")
    alert.runModal()
    NSApp.terminate(nil)
  }

  // MARK: - Native window and web view

  private func setupMainWindow() {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.userContentController.add(self, name: "adbAnchor")
    let menuBarOnly = UserDefaults.standard.bool(forKey: menuBarOnlyDefaultsKey)
    let bridge = """
    window.__adbAnchorMenuBarOnly = \(menuBarOnly ? "true" : "false");
    window.adbAnchor = {
      native: true,
      isNative: true,
      get menuBarOnly() { return window.__adbAnchorMenuBarOnly === true; },
      setMenuBarOnly: function(value) {
        var enabled = !!value;
        window.__adbAnchorMenuBarOnly = enabled;
        try { window.webkit.messageHandlers.adbAnchor.postMessage({ type: "setMenuBarOnly", value: enabled }); } catch (e) {}
        return enabled;
      },
      openURL: function(url) {
        try { window.webkit.messageHandlers.adbAnchor.postMessage({ type: "openURL", url: String(url) }); } catch (e) {}
      }
    };
    """
    config.userContentController.addUserScript(WKUserScript(
      source: bridge,
      injectionTime: .atDocumentStart,
      forMainFrameOnly: false
    ))

    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1180, height: 820),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered,
      defer: false
    )
    window.title = "ADB Anchor"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.minSize = NSSize(width: 960, height: 640)
    window.tabbingMode = .disallowed
    window.isReleasedWhenClosed = false
    window.delegate = self
    if window.setFrameUsingName("ADBAnchorMainWindow", force: false) {
      window.setFrameAutosaveName("ADBAnchorMainWindow")
    } else {
      window.center()
      window.setFrameAutosaveName("ADBAnchorMainWindow")
    }

    let webView = WKWebView(frame: window.contentView?.bounds ?? .zero, configuration: config)
    webView.autoresizingMask = [.width, .height]
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = false
    webView.setValue(false, forKey: "drawsBackground")
    window.contentView = webView
    mainWindow = window
    self.webView = webView
  }

  private func loadWebUI() {
    guard let webView, let url = URL(string: apiBase) else { return }
    webLoadFailed = false
    webView.load(URLRequest(url: url))
  }

  private func showMainWindow() {
    if !webViewLoaded && !webLoadFailed {
      loadWebUI()
    }
    guard let window = mainWindow else { return }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  @objc private func handleShowWindowNotification(_ notification: Notification) {
    showMainWindow()
  }

  private func setMenuBarOnly(_ enabled: Bool) {
    UserDefaults.standard.set(enabled, forKey: menuBarOnlyDefaultsKey)
    NSApp.setActivationPolicy(enabled ? .accessory : .regular)
    if let window = mainWindow, window.isVisible {
      if enabled {
        window.makeKeyAndOrderFront(nil)
      } else {
        NSApp.activate(ignoringOtherApps: true)
      }
    }
    let js = "window.__adbAnchorMenuBarOnly = \(enabled ? "true" : "false"); window.dispatchEvent(new CustomEvent('adbanchor:menubar', { detail: { menuBarOnly: \(enabled ? "true" : "false") } }));"
    webView?.evaluateJavaScript(js, completionHandler: nil)
  }

  // MARK: - Main menu

  private func setupMainMenu() {
    let mainMenu = NSMenu()
    let appMenuItem = NSMenuItem()
    mainMenu.addItem(appMenuItem)
    let appMenu = NSMenu(title: "ADB Anchor")
    appMenuItem.submenu = appMenu

    let about = NSMenuItem(title: "About ADB Anchor", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    about.target = NSApp
    appMenu.addItem(about)
    appMenu.addItem(.separator())
    let settings = NSMenuItem(title: "Settings…", action: #selector(openSettingsAction(_:)), keyEquivalent: ",")
    settings.keyEquivalentModifierMask = [.command]
    settings.target = self
    appMenu.addItem(settings)
    appMenu.addItem(.separator())
    let hide = NSMenuItem(title: "Hide ADB Anchor", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    hide.target = NSApp
    appMenu.addItem(hide)
    let hideOthers = NSMenuItem(title: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
    hideOthers.keyEquivalentModifierMask = [.command, .option]
    hideOthers.target = NSApp
    appMenu.addItem(hideOthers)
    let showAll = NSMenuItem(title: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    showAll.target = NSApp
    appMenu.addItem(showAll)
    appMenu.addItem(.separator())
    let quit = NSMenuItem(title: "Quit ADB Anchor", action: #selector(quitAction(_:)), keyEquivalent: "q")
    quit.keyEquivalentModifierMask = [.command]
    quit.target = self
    appMenu.addItem(quit)

    let editMenuItem = NSMenuItem()
    mainMenu.addItem(editMenuItem)
    let editMenu = NSMenu(title: "Edit")
    editMenuItem.submenu = editMenu
    func editItem(_ title: String, _ action: Selector, _ key: String, _ mods: NSEvent.ModifierFlags = [.command]) {
      let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = mods
      editMenu.addItem(item)
    }
    editItem("Undo", Selector(("undo:")), "z")
    editItem("Redo", Selector(("redo:")), "z", [.command, .shift])
    editMenu.addItem(.separator())
    editItem("Cut", #selector(NSText.cut(_:)), "x")
    editItem("Copy", #selector(NSText.copy(_:)), "c")
    editItem("Paste", #selector(NSText.paste(_:)), "v")
    editItem("Select All", #selector(NSText.selectAll(_:)), "a")

    let viewMenuItem = NSMenuItem()
    mainMenu.addItem(viewMenuItem)
    let viewMenu = NSMenu(title: "View")
    viewMenuItem.submenu = viewMenu
    let reload = NSMenuItem(title: "Reload", action: #selector(reloadAction(_:)), keyEquivalent: "r")
    reload.keyEquivalentModifierMask = [.command]
    reload.target = self
    viewMenu.addItem(reload)
    let forceReload = NSMenuItem(title: "Reload From Origin", action: #selector(forceReloadAction(_:)), keyEquivalent: "r")
    forceReload.keyEquivalentModifierMask = [.command, .option]
    forceReload.target = self
    viewMenu.addItem(forceReload)
    viewMenu.addItem(.separator())
    let zoomIn = NSMenuItem(title: "Zoom In", action: #selector(zoomInAction(_:)), keyEquivalent: "+")
    zoomIn.keyEquivalentModifierMask = [.command]
    zoomIn.target = self
    viewMenu.addItem(zoomIn)
    let zoomOut = NSMenuItem(title: "Zoom Out", action: #selector(zoomOutAction(_:)), keyEquivalent: "-")
    zoomOut.keyEquivalentModifierMask = [.command]
    zoomOut.target = self
    viewMenu.addItem(zoomOut)
    let actualSize = NSMenuItem(title: "Actual Size", action: #selector(actualSizeAction(_:)), keyEquivalent: "0")
    actualSize.keyEquivalentModifierMask = [.command]
    actualSize.target = self
    viewMenu.addItem(actualSize)
    viewMenu.addItem(.separator())
    let fullScreen = NSMenuItem(title: "Enter Full Screen", action: #selector(toggleFullScreenAction(_:)), keyEquivalent: "f")
    fullScreen.keyEquivalentModifierMask = [.command, .control]
    fullScreen.target = self
    viewMenu.addItem(fullScreen)

    let windowMenuItem = NSMenuItem()
    mainMenu.addItem(windowMenuItem)
    let windowMenu = NSMenu(title: "Window")
    windowMenuItem.submenu = windowMenu
    let openWindow = NSMenuItem(title: "Open Window", action: #selector(openWindowAction(_:)), keyEquivalent: "o")
    openWindow.keyEquivalentModifierMask = [.command]
    openWindow.target = self
    windowMenu.addItem(openWindow)
    windowMenu.addItem(.separator())
    let minimize = NSMenuItem(title: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    minimize.target = nil
    windowMenu.addItem(minimize)
    let zoom = NSMenuItem(title: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    zoom.target = nil
    windowMenu.addItem(zoom)
    windowMenu.addItem(.separator())
    let bringAll = NSMenuItem(title: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
    bringAll.target = NSApp
    windowMenu.addItem(bringAll)
    NSApp.windowsMenu = windowMenu

    let helpMenuItem = NSMenuItem()
    mainMenu.addItem(helpMenuItem)
    let helpMenu = NSMenu(title: "Help")
    helpMenuItem.submenu = helpMenu
    let help = NSMenuItem(title: "ADB Anchor Help", action: #selector(openHelpAction(_:)), keyEquivalent: "")
    help.target = self
    helpMenu.addItem(help)
    NSApp.helpMenu = helpMenu
    NSApp.mainMenu = mainMenu
  }

  func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
    let menu = NSMenu()
    let openWindow = NSMenuItem(title: "Open window", action: #selector(openWindowAction(_:)), keyEquivalent: "")
    openWindow.target = self
    menu.addItem(openWindow)
    let reconnect = NSMenuItem(title: "Reconnect all", action: #selector(reconnectAllAction(_:)), keyEquivalent: "")
    reconnect.target = self
    reconnect.isEnabled = currentSnapshot.reachable
    menu.addItem(reconnect)
    menu.addItem(.separator())
    let quit = NSMenuItem(title: "Quit", action: #selector(quitAction(_:)), keyEquivalent: "")
    quit.target = self
    menu.addItem(quit)
    return menu
  }

  // MARK: - Shared clipboard (Mac side)

  private func clipImagesDir() -> URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
    return base.appendingPathComponent("ADB Anchor", isDirectory: true).appendingPathComponent("clips", isDirectory: true)
  }

  private func pasteboardImage(_ pasteboard: NSPasteboard) -> NSImage? {
    let types = pasteboard.types ?? []
    guard types.contains(.png) || types.contains(.tiff) else { return nil }
    if let images = pasteboard.readObjects(forClasses: [NSImage.self], options: nil) as? [NSImage],
       let first = images.first, first.size.width > 0, first.size.height > 0 {
      return first
    }
    if let data = pasteboard.data(forType: .png), let image = NSImage(data: data), image.size.width > 0 { return image }
    if let data = pasteboard.data(forType: .tiff), let image = NSImage(data: data), image.size.width > 0 { return image }
    return nil
  }

  /// Encode the image as PNG, shrinking it until it fits under 5 MB. Returns nil if it never fits.
  private func pngData(from image: NSImage, maxBytes: Int = 5 * 1024 * 1024) -> (Data, Int, Int)? {
    let rep = image.representations.first
    var pixelW = max(1, rep?.pixelsWide ?? Int(image.size.width))
    var pixelH = max(1, rep?.pixelsHigh ?? Int(image.size.height))
    for _ in 0..<7 {
      guard let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixelW,
        pixelsHigh: pixelH,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
      ) else { break }
      NSGraphicsContext.saveGraphicsState()
      NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
      NSGraphicsContext.current?.imageInterpolation = .high
      image.draw(in: NSRect(x: 0, y: 0, width: pixelW, height: pixelH), from: .zero, operation: .copy, fraction: 1.0)
      NSGraphicsContext.restoreGraphicsState()
      if let data = bitmap.representation(using: .png, properties: [:]), data.count <= maxBytes {
        return (data, pixelW, pixelH)
      }
      pixelW = max(1, Int(Double(pixelW) * 0.75))
      pixelH = max(1, Int(Double(pixelH) * 0.75))
    }
    return nil
  }

  private func postPasteboardImage(_ image: NSImage) {
    guard let (data, width, height) = pngData(from: image) else {
      reportActionError("That image is too large to sync (over 5 MB even after resizing).")
      return
    }
    let dir = clipImagesDir()
    do {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    } catch { return }
    let name = "clip-\(Int(Date().timeIntervalSince1970 * 1000))-\(Int.random(in: 1000...9999)).png"
    let url = dir.appendingPathComponent(name)
    do {
      try data.write(to: url, options: .atomic)
    } catch { return }
    postAction(
      "clipboard-set",
      extra: ["source": "mac", "kind": "image", "file": name, "w": width, "h": height],
      reportErrors: false
    )
  }

  private func pollPasteboard() {
    let pasteboard = NSPasteboard.general
    let change = pasteboard.changeCount
    if change == lastPasteboardChangeCount { return }
    lastPasteboardChangeCount = change
    guard currentSnapshot.reachable, currentSnapshot.clipboardEnabled else {
      lastPasteboardText = pasteboard.string(forType: .string) ?? ""
      return
    }
    if let image = pasteboardImage(pasteboard) {
      lastPasteboardText = ""
      postPasteboardImage(image)
      return
    }
    let text = pasteboard.string(forType: .string) ?? ""
    defer { lastPasteboardText = text }
    guard !text.isEmpty else { return }
    if text == lastPasteboardText { return }
    if let current = currentSnapshot.clip, current.source == "phone", current.kind == "text", current.text == text { return }
    postAction("clipboard-set", extra: ["source": "mac", "kind": "text", "text": text], reportErrors: false)
  }

  private func applyPhoneClipboard(_ snapshot: Snapshot) {
    guard snapshot.reachable else { return }
    if !clipboardSnapshotPrimed {
      clipboardSnapshotPrimed = true
      lastAppliedClipId = snapshot.clip?.id ?? ""
      return
    }
    guard snapshot.clipboardEnabled, let clip = snapshot.clip else { return }
    guard clip.source == "phone", clip.id != lastAppliedClipId else { return }
    lastAppliedClipId = clip.id
    let pasteboard = NSPasteboard.general
    if clip.kind == "image" {
      guard let file = clip.file, !file.isEmpty else { return }
      let url = clipImagesDir().appendingPathComponent(file)
      guard let image = NSImage(contentsOf: url), image.size.width > 0, image.size.height > 0 else { return }
      pasteboard.clearContents()
      pasteboard.writeObjects([image])
      lastPasteboardText = ""
      lastPasteboardChangeCount = pasteboard.changeCount
      return
    }
    guard clip.kind == "text" else { return }
    pasteboard.clearContents()
    pasteboard.setString(clip.text, forType: .string)
    lastPasteboardText = clip.text
    lastPasteboardChangeCount = pasteboard.changeCount
  }

  // MARK: - Wake, network changes and helper presence

  @objc private func systemDidWake(_ notification: Notification) {
    postAction("system-event", extra: ["event": "wake"], reportErrors: false)
  }

  private func currentPrimaryIPv4() -> String? {
    var ifaddr: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
    defer { freeifaddrs(ifaddr) }
    var candidates: [(name: String, address: String)] = []
    var ptr: UnsafeMutablePointer<ifaddrs>? = first
    while let current = ptr {
      defer { ptr = current.pointee.ifa_next }
      let flags = current.pointee.ifa_flags
      guard (flags & UInt32(IFF_UP)) != 0, (flags & UInt32(IFF_LOOPBACK)) == 0 else { continue }
      guard current.pointee.ifa_addr.pointee.sa_family == UInt8(AF_INET) else { continue }
      let name = String(cString: current.pointee.ifa_name)
      if name.hasPrefix("lo") || name.hasPrefix("utun") || name.hasPrefix("awdl") || name.hasPrefix("llw") || name.hasPrefix("bridge") || name.hasPrefix("anpi") { continue }
      var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      if getnameinfo(current.pointee.ifa_addr, socklen_t(current.pointee.ifa_addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
        let address = String(cString: host)
        if !address.isEmpty { candidates.append((name, address)) }
      }
    }
    let preferred = candidates.first { $0.name.hasPrefix("en") }
    return (preferred ?? candidates.first)?.address
  }

  private func checkNetworkChange() {
    let nowIPv4 = currentPrimaryIPv4()
    if let previous = lastPrimaryIPv4, let nowIPv4, previous != nowIPv4 {
      postAction("system-event", extra: ["event": "network-change"], reportErrors: false)
    }
    lastPrimaryIPv4 = nowIPv4
  }

  private func sendPresence() {
    guard let url = URL(string: "\(apiBase)/api/helper-presence") else { return }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = Data("{}".utf8)
    request.timeoutInterval = 2
    session.dataTask(with: request).resume()
  }

  // MARK: - User notifications

  private func setupNotifications() {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    let reconnect = UNNotificationAction(identifier: "RECONNECT_ACTION", title: "Reconnect", options: [])
    let copyIP = UNNotificationAction(identifier: "COPY_IP_ACTION", title: "Copy IP", options: [])
    let mute = UNNotificationAction(identifier: "MUTE_ACTION", title: "Mute 1 hour", options: [])
    let keepPairing = UNNotificationAction(identifier: "KEEP_PAIRING_ACTION", title: "Keep pairing", options: [])
    let install = UNNotificationAction(identifier: "INSTALL_UPDATE_ACTION", title: "Install update", options: [])
    let category = UNNotificationCategory(
      identifier: "ANCHOR_ALERT",
      actions: [reconnect, copyIP, mute, keepPairing, install],
      intentIdentifiers: [],
      options: []
    )
    let copyCode = UNNotificationAction(identifier: "COPY_CODE_ACTION", title: "Copy code", options: [])
    let phoneCategory = UNNotificationCategory(
      identifier: "ANCHOR_PHONE_NOTIF",
      actions: [copyCode],
      intentIdentifiers: [],
      options: []
    )
    let reply = UNTextInputNotificationAction(
      identifier: "REPLY_ACTION",
      title: "Reply",
      options: [],
      textInputButtonTitle: "Send",
      textInputPlaceholder: "Type a reply"
    )
    let replyCategory = UNNotificationCategory(
      identifier: "ANCHOR_REPLY",
      actions: [reply, copyCode],
      intentIdentifiers: [],
      options: []
    )
    center.setNotificationCategories([category, phoneCategory, replyCategory])
    center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
  }

  private func postNewAlerts(_ snapshot: Snapshot) {
    guard snapshot.reachable else { return }
    if !alertBaselineSet {
      alertBaselineSet = true
      lastAlertId = snapshot.alerts.map(\.id).max() ?? 0
      return
    }
    let fresh = snapshot.alerts.filter { $0.id > lastAlertId && !$0.muted }
    guard !fresh.isEmpty else { return }
    lastAlertId = max(lastAlertId, snapshot.alerts.map(\.id).max() ?? 0)
    if snapshot.notificationsMuted { return }
    for alert in fresh {
      let content = UNMutableNotificationContent()
      content.title = alert.title
      content.body = alert.body
      content.sound = .default
      let isPhoneNotification = alert.kind == "phone-notification"
      if isPhoneNotification {
        content.subtitle = alert.appLabel ?? ""
        content.categoryIdentifier = alert.hasReply ? "ANCHOR_REPLY" : "ANCHOR_PHONE_NOTIF"
        content.threadIdentifier = "phone-notif-\(alert.packageName ?? alert.kind)"
      } else {
        content.categoryIdentifier = "ANCHOR_ALERT"
        content.threadIdentifier = alert.kind
      }
      var info: [String: Any] = ["kind": alert.kind, "alertId": alert.id]
      if let ip = alert.deviceIp { info["deviceIp"] = ip }
      if let entityId = alert.entityId { info["entityId"] = entityId }
      if let appLabel = alert.appLabel { info["appLabel"] = appLabel }
      if let packageName = alert.packageName { info["package"] = packageName }
      if let code = alert.code { info["code"] = code }
      if let notificationKey = alert.notificationKey { info["notificationKey"] = notificationKey }
      if let replyIndex = alert.replyIndex { info["replyIndex"] = replyIndex }
      if let replyLabel = alert.replyLabel { info["replyLabel"] = replyLabel }
      if let conversation = alert.conversation { info["conversation"] = conversation }
      info["hasReply"] = alert.hasReply
      info["actions"] = alert.actions
      content.userInfo = info
      let identifier: String
      if isPhoneNotification {
        identifier = "adbanchor-phone-\(alert.notificationKey ?? String(alert.id))"
      } else {
        identifier = "adbanchor-\(alert.kind)"
      }
      UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [identifier])
      let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
      UNUserNotificationCenter.current().add(request)
    }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .sound, .list])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let info = response.notification.request.content.userInfo
    let ip = info["deviceIp"] as? String ?? ""
    let entityId = info["entityId"] as? String
    DispatchQueue.main.async { [weak self] in
      guard let self else { completionHandler(); return }
      switch response.actionIdentifier {
      case "RECONNECT_ACTION":
        var extra: [String: Any] = [:]
        if let entityId, !entityId.isEmpty { extra["entityId"] = entityId }
        self.postAction("reconnect", extra: extra)
      case "COPY_IP_ACTION":
        if !ip.isEmpty {
          NSPasteboard.general.clearContents()
          NSPasteboard.general.setString(ip, forType: .string)
        }
      case "COPY_CODE_ACTION":
        if let code = info["code"] as? String, !code.isEmpty {
          self.copyCodeToPasteboard(code)
        }
      case "REPLY_ACTION":
        let replyText = (response as? UNTextInputNotificationResponse)?.userText ?? ""
        if !replyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           let notificationKey = info["notificationKey"] as? String, !notificationKey.isEmpty {
          var extra: [String: Any] = [
            "key": notificationKey,
            "index": (info["replyIndex"] as? NSNumber)?.intValue ?? 0,
            "text": replyText,
          ]
          if let appLabel = info["appLabel"] as? String, !appLabel.isEmpty { extra["appLabel"] = appLabel }
          self.postAction("notify-reply", extra: extra)
        }
      case "MUTE_ACTION":
        self.postAction("notify-mute", extra: ["minutes": 60])
      case "KEEP_PAIRING_ACTION":
        self.postAction("keep-pairing")
      case "INSTALL_UPDATE_ACTION":
        self.postAction("update-install")
      case UNNotificationDefaultActionIdentifier:
        self.openWindowAction(NSMenuItem())
      default:
        break
      }
      completionHandler()
    }
  }

  // MARK: - Polling

  private func copyCodeToPasteboard(_ code: String) {
    let pasteboard = NSPasteboard.general
    pasteboard.clearContents()
    pasteboard.setString(code, forType: .string)
    lastPasteboardChangeCount = pasteboard.changeCount
    lastPasteboardText = code
    postAction("clipboard-set", extra: ["source": "mac", "kind": "text", "text": code], reportErrors: false)
  }

  private func refresh() {
    if pollInFlight { return }
    guard let url = URL(string: "\(apiBase)/api/snapshot") else {
      apply(.unreachable)
      return
    }
    pollInFlight = true
    var request = URLRequest(url: url)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.timeoutInterval = 1.5
    session.dataTask(with: request) { [weak self] data, response, error in
      var snapshot = Snapshot.unreachable
      if error == nil,
         let data,
         let http = response as? HTTPURLResponse,
         http.statusCode == 200,
         let parsed = Snapshot.parse(data) {
        snapshot = parsed
      }
      DispatchQueue.main.async {
        guard let self else { return }
        self.pollInFlight = false
        self.apply(snapshot)
      }
    }.resume()
  }

  private func apply(_ snapshot: Snapshot) {
    currentSnapshot = snapshot
    applyPhoneClipboard(snapshot)
    postNewAlerts(snapshot)
    if lastTone != snapshot.healthTone {
      let image = makeStatusIcon(color: snapshot.healthTone.color)
      statusItem.button?.image = image
      statusItem.button?.imagePosition = .imageOnly
      lastTone = snapshot.healthTone
    }
    statusItem.button?.toolTip = snapshot.statusLine
    statusItem.button?.setAccessibilityLabel("ADB Anchor. \(snapshot.statusLine)")

    if snapshot.signature != lastSignature {
      lastSignature = snapshot.signature
      statusItem.menu = buildMenu(for: snapshot)
    }
  }

  // MARK: - Menu

  private func buildMenu(for snapshot: Snapshot) -> NSMenu {
    let menu = NSMenu()
    menu.autoenablesItems = false

    let status = NSMenuItem(title: snapshot.statusLine, action: nil, keyEquivalent: "")
    status.isEnabled = false
    menu.addItem(status)
    if snapshot.paused {
      let mins = max(1, Int(ceil((snapshot.pausedUntil - Date().timeIntervalSince1970 * 1000) / 60000)))
      let paused = NSMenuItem(title: "Watching paused · \(mins) min left", action: nil, keyEquivalent: "")
      paused.isEnabled = false
      menu.addItem(paused)
    }
    if let mutedLine = snapshot.mutedLine {
      let muted = NSMenuItem(title: mutedLine, action: nil, keyEquivalent: "")
      muted.isEnabled = false
      menu.addItem(muted)
    }
    menu.addItem(.separator())

    if snapshot.devices.isEmpty {
      let empty = NSMenuItem(title: snapshot.reachable ? "No devices connected" : "Waiting for ADB Anchor…", action: nil, keyEquivalent: "")
      empty.isEnabled = false
      menu.addItem(empty)
    } else {
      for device in snapshot.devices {
        menu.addItem(deviceMenuItem(device, reachable: snapshot.reachable))
      }
    }

    menu.addItem(.separator())
    let recent = Array(snapshot.logs.suffix(3))
    if recent.isEmpty {
      let empty = NSMenuItem(title: "No activity yet", action: nil, keyEquivalent: "")
      empty.isEnabled = false
      menu.addItem(empty)
    } else {
      for log in recent {
        let item = NSMenuItem(title: log.text, action: nil, keyEquivalent: "")
        item.attributedTitle = activityTitle(log)
        item.toolTip = log.text
        item.isEnabled = false
        menu.addItem(item)
      }
    }

    menu.addItem(.separator())

    if snapshot.allowRemoteUnlock {
      let unlock = NSMenuItem(title: "Unlock phone", action: #selector(unlockPhoneAction(_:)), keyEquivalent: "")
      unlock.target = self
      unlock.isEnabled = snapshot.reachable && snapshot.onlineCount > 0
      unlock.toolTip = "Verify with Touch ID or your Mac password, then unlock your phone."
      menu.addItem(unlock)
    }

    if snapshot.updateAvailable && snapshot.updateReady {
      let updateItem = NSMenuItem(
        title: "Restart & update to v\(snapshot.updateLatest)",
        action: #selector(installUpdateAction(_:)),
        keyEquivalent: ""
      )
      updateItem.target = self
      updateItem.isEnabled = snapshot.reachable
      menu.addItem(updateItem)
    }

    let restart = NSMenuItem(title: "Restart ADB", action: #selector(restartAdbAction(_:)), keyEquivalent: "")
    restart.target = self
    restart.isEnabled = snapshot.reachable
    menu.addItem(restart)

    let openWindow = NSMenuItem(title: "Open window", action: #selector(openWindowAction(_:)), keyEquivalent: "o")
    openWindow.keyEquivalentModifierMask = [.command]
    openWindow.target = self
    menu.addItem(openWindow)

    let quit = NSMenuItem(title: "Quit", action: #selector(quitAction(_:)), keyEquivalent: "q")
    quit.keyEquivalentModifierMask = [.command]
    quit.target = self
    menu.addItem(quit)

    return menu
  }

  private func deviceMenuItem(_ device: Device, reachable: Bool) -> NSMenuItem {
    let row = NSMenuItem(title: device.name, action: nil, keyEquivalent: "")
    row.attributedTitle = deviceTitle(device)
    row.toolTip = "\(device.name) — \(device.stateText)"

    let actions = NSMenu(title: device.name)
    actions.autoenablesItems = false

    let wifi: NSMenuItem
    if device.canWireless {
      let targetOn = !device.wifiIsOn
      wifi = NSMenuItem(
        title: targetOn ? "Turn Wi-Fi On" : "Turn Wi-Fi Off",
        action: #selector(wifiAction(_:)),
        keyEquivalent: ""
      )
      wifi.target = self
      wifi.representedObject = device.id
      wifi.tag = targetOn ? 1 : 0
      wifi.isEnabled = reachable && device.busy == nil
    } else {
      wifi = NSMenuItem(
        title: device.kind == "emulator" ? "Wi-Fi unavailable (emulator)" : "Wi-Fi unavailable",
        action: nil,
        keyEquivalent: ""
      )
      wifi.isEnabled = false
    }
    actions.addItem(wifi)

    let reconnect = NSMenuItem(title: "Reconnect", action: #selector(reconnectAction(_:)), keyEquivalent: "")
    reconnect.target = self
    reconnect.representedObject = device.id
    reconnect.isEnabled = reachable && device.busy == nil
    actions.addItem(reconnect)

    let copyIP = NSMenuItem(title: "Copy IP", action: #selector(copyIPAction(_:)), keyEquivalent: "")
    copyIP.target = self
    copyIP.representedObject = device.ip
    copyIP.isEnabled = reachable && !(device.ip?.isEmpty ?? true)
    actions.addItem(copyIP)

    row.submenu = actions
    return row
  }

  private func deviceTitle(_ device: Device) -> NSAttributedString {
    let title = NSMutableAttributedString()
    title.append(NSAttributedString(
      string: "●  ",
      attributes: [
        .foregroundColor: device.dotTone.color,
        .font: NSFont.systemFont(ofSize: 10),
      ]
    ))
    title.append(NSAttributedString(
      string: device.name,
      attributes: [
        .foregroundColor: NSColor.labelColor,
        .font: NSFont.systemFont(ofSize: 13, weight: .medium),
      ]
    ))
    title.append(NSAttributedString(
      string: "  ·  \(device.stateText)",
      attributes: [
        .foregroundColor: NSColor.secondaryLabelColor,
        .font: NSFont.systemFont(ofSize: 13),
      ]
    ))
    return title
  }

  private func activityTitle(_ log: LogRow) -> NSAttributedString {
    let title = NSMutableAttributedString()
    let dotColor: NSColor
    let textColor: NSColor
    switch log.level {
    case "ok":
      dotColor = .systemGreen
      textColor = .labelColor
    case "warn":
      dotColor = .systemOrange
      textColor = .systemOrange
    case "error":
      dotColor = .systemRed
      textColor = .systemRed
    default:
      dotColor = .secondaryLabelColor
      textColor = .labelColor
    }
    title.append(NSAttributedString(
      string: "●  ",
      attributes: [
        .foregroundColor: dotColor,
        .font: NSFont.systemFont(ofSize: 10),
      ]
    ))
    let time = log.ts > 0 ? timeFormatter.string(from: Date(timeIntervalSince1970: log.ts / 1000)) : ""
    if !time.isEmpty {
      title.append(NSAttributedString(
        string: "\(time)  ",
        attributes: [
          .foregroundColor: NSColor.secondaryLabelColor,
          .font: NSFont.systemFont(ofSize: 12),
        ]
      ))
    }
    let short = log.text.count > 84 ? String(log.text.prefix(83)) + "…" : log.text
    title.append(NSAttributedString(
      string: short,
      attributes: [
        .foregroundColor: textColor,
        .font: NSFont.systemFont(ofSize: 13),
      ]
    ))
    return title
  }

  private func makeStatusIcon(color: NSColor) -> NSImage {
    let image = NSImage(size: NSSize(width: 18, height: 18))
    image.lockFocus()
    defer { image.unlockFocus() }

    color.setFill()
    NSBezierPath(ovalIn: NSRect(x: 1.5, y: 1.5, width: 15, height: 15)).fill()

    NSColor.white.withAlphaComponent(0.96).setStroke()
    let anchor = NSBezierPath()
    anchor.lineWidth = 1.25
    anchor.lineCapStyle = .round
    anchor.lineJoinStyle = .round
    anchor.appendOval(in: NSRect(x: 7.8, y: 12.1, width: 2.4, height: 2.4))
    anchor.move(to: NSPoint(x: 9, y: 12.0))
    anchor.line(to: NSPoint(x: 9, y: 4.7))
    anchor.move(to: NSPoint(x: 6.4, y: 10.1))
    anchor.line(to: NSPoint(x: 11.6, y: 10.1))
    anchor.move(to: NSPoint(x: 4.9, y: 8.0))
    anchor.curve(to: NSPoint(x: 9.0, y: 4.3), controlPoint1: NSPoint(x: 5.0, y: 5.3), controlPoint2: NSPoint(x: 6.8, y: 4.3))
    anchor.curve(to: NSPoint(x: 13.1, y: 8.0), controlPoint1: NSPoint(x: 11.2, y: 4.3), controlPoint2: NSPoint(x: 13.0, y: 5.3))
    anchor.stroke()

    image.isTemplate = false
    return image
  }

  // MARK: - Actions

  private func postAction(
    _ type: String,
    extra: [String: Any] = [:],
    reportErrors: Bool = true,
    completion: ((Bool, String?) -> Void)? = nil
  ) {
    guard let url = URL(string: "\(apiBase)/api/action") else {
      if reportErrors { reportActionError("Invalid ADB Anchor URL.") }
      completion?(false, "Invalid ADB Anchor URL.")
      return
    }
    var payload = extra
    payload["type"] = type
    guard let body = try? JSONSerialization.data(withJSONObject: payload) else {
      if reportErrors { reportActionError("Could not build the action request.") }
      completion?(false, "Could not build the action request.")
      return
    }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    request.timeoutInterval = 20
    session.dataTask(with: request) { [weak self] data, response, error in
      var ok = false
      var message: String?
      if let error {
        message = error.localizedDescription
      } else if let http = response as? HTTPURLResponse, http.statusCode >= 400 {
        message = "HTTP \(http.statusCode)"
      }
      if let data, let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        ok = object["ok"] as? Bool ?? false
        if let errorText = object["error"] as? String, !errorText.isEmpty {
          message = errorText
        }
      }
      if !ok && message == nil { message = "Action failed." }
      DispatchQueue.main.async {
        guard let self else { return }
        if !ok && reportErrors { self.reportActionError(message ?? "Action failed.") }
        completion?(ok, message)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
          self?.refresh()
        }
      }
    }.resume()
  }

  private func reportActionError(_ message: String) {
    if let data = "ADB Anchor menu action failed: \(message)\n".data(using: .utf8) {
      FileHandle.standardError.write(data)
    }
    NSSound.beep()
  }

  @objc private func unlockPhoneAction(_ sender: NSMenuItem) {
    let context = LAContext()
    var authError: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &authError) else {
      reportActionError("Touch ID or your Mac password isn’t available on this Mac.")
      return
    }
    context.evaluatePolicy(
      .deviceOwnerAuthentication,
      localizedReason: "Unlock your phone from ADB Anchor."
    ) { success, error in
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        if success {
          self.postAction("unlock-phone")
          return
        }
        if let laError = error as? LAError,
           laError.code == .userCancel || laError.code == .appCancel || laError.code == .systemCancel {
          return
        }
        self.reportActionError("Couldn’t verify it’s you on this Mac.")
      }
    }
  }

  @objc private func wifiAction(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    postAction("wireless", extra: ["entityId": id, "on": sender.tag == 1])
  }

  @objc private func reconnectAction(_ sender: NSMenuItem) {
    guard let id = sender.representedObject as? String else { return }
    postAction("reconnect", extra: ["entityId": id])
  }

  @objc private func copyIPAction(_ sender: NSMenuItem) {
    guard let ip = sender.representedObject as? String, !ip.isEmpty else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(ip, forType: .string)
  }

  @objc private func installUpdateAction(_ sender: NSMenuItem) {
    let version = currentSnapshot.updateLatest
    let alert = NSAlert()
    alert.messageText = "Restart ADB Anchor and update to v\(version)?"
    alert.informativeText = "ADB Anchor will quit, replace the app, and reopen automatically."
    alert.addButton(withTitle: "Restart & Update")
    alert.addButton(withTitle: "Cancel")
    if alert.runModal() == .alertFirstButtonReturn {
      postAction("update-install")
    }
  }

  @objc private func restartAdbAction(_ sender: NSMenuItem) {
    postAction("restart-adb")
  }

  @objc private func openWindowAction(_ sender: Any?) {
    showMainWindow()
  }

  @objc private func reconnectAllAction(_ sender: Any?) {
    postAction("reconnect-all")
  }

  @objc private func openSettingsAction(_ sender: Any?) {
    showMainWindow()
    webView?.evaluateJavaScript("window.location.hash = '#settings';", completionHandler: nil)
  }

  @objc private func openHelpAction(_ sender: Any?) {
    if let url = URL(string: "https://github.com/LuqmanAsim/adb-anchor#readme") {
      NSWorkspace.shared.open(url)
    }
  }

  @objc private func reloadAction(_ sender: Any?) {
    if webViewLoaded {
      webView?.reload()
    } else {
      loadWebUI()
    }
  }

  @objc private func forceReloadAction(_ sender: Any?) {
    if webViewLoaded {
      webView?.reloadFromOrigin()
    } else {
      loadWebUI()
    }
  }

  @objc private func zoomInAction(_ sender: Any?) {
    guard let webView else { return }
    webView.pageZoom = min(2.5, webView.pageZoom + 0.1)
  }

  @objc private func zoomOutAction(_ sender: Any?) {
    guard let webView else { return }
    webView.pageZoom = max(0.5, webView.pageZoom - 0.1)
  }

  @objc private func actualSizeAction(_ sender: Any?) {
    webView?.pageZoom = 1.0
  }

  @objc private func toggleFullScreenAction(_ sender: Any?) {
    mainWindow?.toggleFullScreen(nil)
  }

  @objc private func quitAction(_ sender: Any?) {
    NSApp.terminate(nil)
  }

  // MARK: - App lifecycle

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    false
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag { showMainWindow() }
    return true
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if isShuttingDown { return .terminateNow }
    isShuttingDown = true
    let finish = { [weak self] in
      guard let self else { return }
      if self.terminateReplied { return }
      self.terminateReplied = true
      NSApp.reply(toApplicationShouldTerminate: true)
    }
    postAction("quit", reportErrors: false) { _, _ in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { finish() }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { finish() }
    return .terminateLater
  }

  func applicationWillTerminate(_ notification: Notification) {
    pollTimer?.invalidate()
    networkTimer?.invalidate()
    presenceTimer?.invalidate()
    clipboardTimer?.invalidate()
    if let process = serverProcess, process.isRunning {
      process.terminate()
    }
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    sender.orderOut(nil)
    return false
  }

  // MARK: - Web view delegates

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    webViewLoaded = true
    webLoadFailed = false
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    webViewLoaded = false
    webLoadFailed = true
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    webViewLoaded = false
    webLoadFailed = true
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    webView.reload()
  }

  private func isLocalURL(_ url: URL) -> Bool {
    guard let host = url.host?.lowercased() else { return false }
    return host == localHost.lowercased() || host == "127.0.0.1" || host == "localhost"
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    let scheme = url.scheme?.lowercased() ?? ""
    if scheme == "about" || scheme == "blob" || scheme == "data" {
      decisionHandler(.allow)
      return
    }
    if scheme == "http" || scheme == "https" || scheme == "mailto" {
      if isLocalURL(url) && scheme != "mailto" {
        if navigationAction.shouldPerformDownload {
          decisionHandler(.download)
        } else {
          decisionHandler(.allow)
        }
        return
      }
      NSWorkspace.shared.open(url)
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    if !navigationResponse.canShowMIMEType {
      decisionHandler(.download)
      return
    }
    if let http = navigationResponse.response as? HTTPURLResponse,
       let disposition = http.value(forHTTPHeaderField: "Content-Disposition")?.lowercased(),
       disposition.contains("attachment") {
      decisionHandler(.download)
      return
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = self
  }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedFilename.isEmpty ? "download" : suggestedFilename
    panel.canCreateDirectories = true
    if let window = mainWindow, window.isVisible {
      panel.beginSheetModal(for: window) { result in
        completionHandler(result == .OK ? panel.url : nil)
      }
    } else {
      let result = panel.runModal()
      completionHandler(result == .OK ? panel.url : nil)
    }
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    reportActionError("Download failed: \(error.localizedDescription)")
  }

  private func presentAlert(_ alert: NSAlert, completion: @escaping (NSApplication.ModalResponse) -> Void) {
    if let window = mainWindow, window.isVisible {
      alert.beginSheetModal(for: window, completionHandler: completion)
    } else {
      let response = alert.runModal()
      completion(response)
    }
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let alert = NSAlert()
    alert.messageText = "ADB Anchor"
    alert.informativeText = message
    alert.addButton(withTitle: "OK")
    presentAlert(alert) { _ in completionHandler() }
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    presentAlert(alert) { response in
      completionHandler(response == .alertFirstButtonReturn)
    }
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    let alert = NSAlert()
    alert.messageText = prompt
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
    field.stringValue = defaultText ?? ""
    alert.accessoryView = field
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.window.initialFirstResponder = field
    presentAlert(alert) { response in
      completionHandler(response == .alertFirstButtonReturn ? field.stringValue : nil)
    }
  }

  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.canChooseFiles = true
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    if let window = mainWindow, window.isVisible {
      panel.beginSheetModal(for: window) { result in
        completionHandler(result == .OK ? panel.urls : nil)
      }
    } else {
      let result = panel.runModal()
      completionHandler(result == .OK ? panel.urls : nil)
    }
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = navigationAction.request.url {
      if url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto" {
        NSWorkspace.shared.open(url)
      }
    }
    return nil
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.name == "adbAnchor",
          let body = message.body as? [String: Any],
          let type = body["type"] as? String else { return }
    switch type {
    case "setMenuBarOnly":
      setMenuBarOnly(body["value"] as? Bool ?? false)
    case "openURL":
      if let raw = body["url"] as? String, let url = URL(string: raw) {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "http" || scheme == "https" || scheme == "mailto" {
          NSWorkspace.shared.open(url)
        }
      }
    default:
      break
    }
  }
}

private func acquireSingleInstanceLock() -> Bool {
  let fileManager = FileManager.default
  guard let appSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
    return true
  }
  let directory = appSupport.appendingPathComponent("ADB Anchor", isDirectory: true)
  try? fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
  let path = directory.appendingPathComponent("menubar.lock").path
  let fd = open(path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
  guard fd >= 0 else { return true }
  if flock(fd, LOCK_EX | LOCK_NB) != 0 {
    close(fd)
    return false
  }
  return true
}

guard acquireSingleInstanceLock() else {
  DistributedNotificationCenter.default().postNotificationName(
    NSNotification.Name("local.adbanchor.showWindow"),
    object: nil,
    userInfo: nil,
    deliverImmediately: true
  )
  exit(0)
}

let launchInBackground = CommandLine.arguments.contains("--background")
let app = NSApplication.shared
let launchMenuBarOnly = UserDefaults.standard.bool(forKey: menuBarOnlyDefaultsKey)
app.setActivationPolicy(launchMenuBarOnly ? .accessory : .regular)
let delegate = AppDelegate()
delegate.launchInBackground = launchInBackground
app.delegate = delegate
app.run()
