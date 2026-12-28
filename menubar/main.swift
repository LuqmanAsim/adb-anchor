import AppKit
import Darwin
import Foundation

let apiBase = (ProcessInfo.processInfo.environment["ADB_ANCHOR_URL"] ?? "http://127.0.0.1:47823")
  .trimmingCharacters(in: CharacterSet(charactersIn: "/"))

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

  static let unreachable = Snapshot(reachable: false, adbFound: false, adbServerOk: false, devices: [], logs: [])

  var onlineCount: Int { devices.filter(\.online).count }
  var anyUnauthorized: Bool { devices.contains(where: \.unauthorized) }

  var healthTone: HealthTone {
    if !reachable || !adbFound || !adbServerOk { return .error }
    if anyUnauthorized || onlineCount == 0 { return .warning }
    return .healthy
  }

  var statusLine: String {
    if !reachable { return "ADB Anchor is not running" }
    if !adbFound { return "adb not found" }
    if !adbServerOk { return "ADB not responding" }
    if anyUnauthorized { return "ADB ready · permission needed on phone" }
    if onlineCount == 0 { return "ADB ready · no devices connected" }
    return "ADB ready · \(onlineCount) \(onlineCount == 1 ? "device" : "devices") online"
  }

  var signature: String {
    let devicePart = devices.map {
      "\($0.id)|\($0.name)|\($0.stateText)|\($0.dotTone)|\($0.online)|\($0.wifiIsOn)|\($0.canWireless)|\($0.busy ?? "")|\($0.ip ?? "")"
    }.joined(separator: ";")
    let logPart = logs.suffix(3).map { "\($0.ts)|\($0.level)|\($0.text)" }.joined(separator: ";")
    return "\(reachable)|\(adbFound)|\(adbServerOk)|\(statusLine)|\(devicePart)|\(logPart)"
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
        name: raw["name"] as? String ?? "Android device",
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
    return Snapshot(
      reachable: true,
      adbFound: adb["found"] as? Bool ?? false,
      adbServerOk: adb["serverOk"] as? Bool ?? false,
      devices: devices,
      logs: logs
    )
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
  private var statusItem: NSStatusItem!
  private var pollTimer: Timer?
  private let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.timeoutIntervalForRequest = 2
    return URLSession(configuration: config)
  }()
  private var pollInFlight = false
  private var lastSignature = ""
  private var lastTone: HealthTone?
  private let timeFormatter: DateFormatter = {
    let formatter = DateFormatter()
    formatter.dateStyle = .none
    formatter.timeStyle = .short
    return formatter
  }()

  func applicationDidFinishLaunching(_ notification: Notification) {
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    apply(.unreachable)
    refresh()
    let timer = Timer(timeInterval: 2.0, repeats: true) { [weak self] _ in self?.refresh() }
    RunLoop.main.add(timer, forMode: .common)
    pollTimer = timer
  }

  // MARK: - Polling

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

  @objc private func restartAdbAction(_ sender: NSMenuItem) {
    postAction("restart-adb")
  }

  @objc private func openWindowAction(_ sender: NSMenuItem) {
    if FileManager.default.fileExists(atPath: "/Applications/Google Chrome.app") {
      let process = Process()
      process.executableURL = URL(fileURLWithPath: "/usr/bin/open")
      process.arguments = ["-na", "Google Chrome", "--args", "--app=\(apiBase)", "--window-size=1180,820"]
      do {
        try process.run()
        return
      } catch { /* fall back to the default browser below */ }
    }
    if let url = URL(string: apiBase) {
      NSWorkspace.shared.open(url)
    }
  }

  @objc private func quitAction(_ sender: NSMenuItem) {
    var finished = false
    let finish = {
      if finished { return }
      finished = true
      NSApp.terminate(nil)
    }
    postAction("quit", reportErrors: false) { _, _ in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { finish() }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { finish() }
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

guard acquireSingleInstanceLock() else { exit(0) }

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
