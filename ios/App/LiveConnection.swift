import Combine
import CryptoKit
import Foundation

/// Follows the paired computer and mirrors its latest session on the island.
@MainActor
final class LiveConnection: ObservableObject {
    enum Phase: Equatable {
        case unpaired, connecting, connected, offline, wrongKey
    }

    @Published private(set) var phase = Phase.unpaired
    @Published private(set) var state: SessionState?
    @Published private(set) var pairing: Pairing?

    @Published var keepAwakeMode: KeepAwake.Mode {
        didSet {
            UserDefaults.standard.set(keepAwakeMode.rawValue, forKey: Self.modeKey)
            if pairing != nil { keepAwake.start(keepAwakeMode) }
        }
    }

    private let keepAwake = KeepAwake()
    private var clockOffset: TimeInterval = 0
    private var failingSince: Date?
    private var loop: Task<Void, Never>?
    private static let storageKey = "pairing"
    private static let modeKey = "keepAwakeMode"
    private static let offlineAfter: TimeInterval = 15
    /// The computer reports at least once a minute while Claude Code is in use.
    private static let silentAfter: TimeInterval = 150

    init() {
        let mode = UserDefaults.standard.string(forKey: Self.modeKey)
        keepAwakeMode = mode.flatMap(KeepAwake.Mode.init(rawValue:)) ?? .location
        if let data = UserDefaults.standard.data(forKey: Self.storageKey),
           let saved = try? JSONDecoder().decode(Pairing.self, from: data) {
            pairing = saved
            start()
        }
    }

    func pair(with new: Pairing) async {
        loop?.cancel()
        await IslandController.hide()
        UserDefaults.standard.set(try? JSONEncoder().encode(new), forKey: Self.storageKey)
        pairing = new
        state = nil
        start()
    }

    func unpair() async {
        loop?.cancel()
        loop = nil
        keepAwake.stop()
        UserDefaults.standard.removeObject(forKey: Self.storageKey)
        pairing = nil
        state = nil
        phase = .unpaired
        await IslandController.hide()
    }

    /// iOS lets an app start a Live Activity only while it is open, and ends
    /// it after 8 hours, so bring it back each time the app is opened.
    func refreshIsland() async {
        guard pairing != nil else { return }
        keepAwake.start(keepAwakeMode)
        guard let state else { return }
        try? await IslandController.show(state)
    }

    private func start() {
        loop?.cancel()
        guard let pairing else { return }
        phase = .connecting
        keepAwake.start(keepAwakeMode)
        loop = Task {
            if let relay = pairing.relay {
                await follow(pairing, through: relay)
            } else {
                await follow(pairing)
            }
        }
    }

    private func follow(_ pairing: Pairing, through relay: URL) async {
        var newest = 0.0
        var wait = 2.0
        failingSince = nil
        while !Task.isCancelled {
            var socket: URLSessionWebSocketTask?
            do {
                let open = try pairing.connect(to: relay)
                socket = open
                while !Task.isCancelled {
                    let (reply, age) = try await pairing.receive(from: open, timeout: Self.silentAfter)
                    guard !Task.isCancelled else { break }
                    failingSince = nil
                    wait = 2
                    // The relay cannot fake an update, but it could repeat an old one.
                    guard reply.now >= newest else { continue }
                    newest = reply.now
                    await apply(reply, age: age)
                    phase = age > Self.silentAfter ? .offline : .connected
                }
            } catch {
                if !Task.isCancelled { await failed(error) }
            }
            socket?.cancel(with: .goingAway, reason: nil)
            // Back off, or a phone with an old code would use up the relay's free plan.
            try? await Task.sleep(for: .seconds(wait))
            wait = min(wait * 2, 60)
        }
    }

    private func follow(_ pairing: Pairing) async {
        var version = ""
        var host = 0
        failingSince = nil
        while !Task.isCancelled {
            do {
                let reply = try await pairing.fetch(from: pairing.hosts[host], after: version)
                guard !Task.isCancelled else { return }
                version = reply.version ?? ""
                failingSince = nil
                phase = .connected
                await apply(reply)
            } catch {
                guard !Task.isCancelled else { return }
                version = ""
                host = (host + 1) % pairing.hosts.count
                await failed(error)
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private func failed(_ error: Error) async {
        let since = failingSince ?? Date()
        failingSince = since
        if error is CryptoKitError {
            if phase != .wrongKey {
                phase = .wrongKey
                await showOffline()
            }
        } else if phase != .wrongKey, phase != .offline,
                  Date().timeIntervalSince(since) > Self.offlineAfter {
            phase = .offline
            await showOffline()
        }
    }

    private func apply(_ reply: Pairing.Reply, age: Double = 0) async {
        var new = reply.state ?? SessionState(status: .idle, project: "No sessions yet")
        // Times come from the computer's clock, which may differ from ours.
        // Only follow big changes, or every reply would look like a new state.
        let offset = Date().timeIntervalSince1970 - age - reply.now
        if abs(offset - clockOffset) > 2 { clockOffset = offset }
        new.startedAt = new.startedAt.map { $0 + clockOffset }
        new.endedAt = new.endedAt.map { $0 + clockOffset }
        if age > Self.silentAfter, Self.isActive(new) { new.status = .offline }
        guard new != state else { return }
        state = new
        // Fails in the background if the activity was swiped away.
        try? await IslandController.show(new)
    }

    /// "Done" stays true when the computer is off. "Working" may not.
    private static func isActive(_ state: SessionState) -> Bool {
        state.status == .working || state.status == .waiting
    }

    private func showOffline() async {
        guard var new = state, Self.isActive(new) else { return }
        new.status = .offline
        state = new
        try? await IslandController.show(new)
    }
}
