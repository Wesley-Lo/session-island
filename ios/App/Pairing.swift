import CryptoKit
import Foundation

/// How to reach one computer, from the QR code it shows:
/// sessionisland://pair?k=<key, base64url>&r=<relay address>, or for the same
/// Wi-Fi without a relay: &p=<port>&h=<host>&h=<host>
struct Pairing: Codable, Equatable {
    let hosts: [String]
    let port: Int
    let key: Data
    let relay: URL?

    /// Where it connects to, to show before connecting.
    var places: [String] { relay?.host().map { [$0] } ?? hosts }

    init?(link: URL) {
        guard link.scheme == "sessionisland", link.host() == "pair",
              let items = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        func values(_ name: String) -> [String] { items.filter { $0.name == name }.compactMap(\.value) }
        var base64 = (values("k").first ?? "")
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
        guard let key = Data(base64Encoded: base64), key.count == 32 else { return nil }
        self.key = key
        if let address = values("r").first {
            guard let relay = URL(string: address), relay.scheme == "https", relay.host() != nil else { return nil }
            self.relay = relay
            self.hosts = []
            self.port = 0
            return
        }
        guard let port = values("p").first.flatMap(Int.init), (1...65535).contains(port),
              (1...8).contains(values("h").count) else { return nil }
        self.hosts = values("h")
        self.port = port
        self.relay = nil
    }

    struct Reply: Decodable {
        let version: String? // only without a relay
        let now: Double
        let state: SessionState?
    }

    /// An empty version is answered at once, otherwise when something changes.
    func fetch(from host: String, after version: String) async throws -> Reply {
        let nonce = UUID().uuidString
        var parts = URLComponents()
        parts.scheme = "http"
        parts.host = host
        parts.port = port
        parts.path = "/status"
        parts.queryItems = [URLQueryItem(name: "v", value: version), URLQueryItem(name: "n", value: nonce)]
        guard let url = parts.url else { throw URLError(.badURL) }
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: version.isEmpty ? 4 : 30)
        let (body, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        // The nonce is authenticated, so an old answer cannot be replayed.
        return try open(body, context: nonce)
    }

    private func open(_ body: Data, context: String) throws -> Reply {
        let box = try AES.GCM.SealedBox(combined: body)
        let json = try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: Data(context.utf8))
        return try JSONDecoder().decode(Reply.self, from: json)
    }

    // MARK: Relay

    /// The relay adds how many seconds ago the computer sent the update.
    struct RelayMessage: Decodable {
        let age: Double
        let data: Data
    }

    func connect(to relay: URL) throws -> URLSessionWebSocketTask {
        // Derived from the key, like the computer does.
        let code = HMAC<SHA256>.authenticationCode(for: Data("room".utf8), using: SymmetricKey(data: key))
        let room = Data(code).prefix(16).map { String(format: "%02x", $0) }.joined()
        var parts = URLComponents()
        parts.scheme = "wss"
        parts.host = relay.host()
        parts.port = relay.port
        parts.path = "/room/\(room)"
        guard let url = parts.url else { throw URLError(.badURL) }
        let socket = URLSession.shared.webSocketTask(with: url)
        socket.resume()
        return socket
    }

    func receive(from socket: URLSessionWebSocketTask, timeout: TimeInterval) async throws -> (reply: Reply, age: Double) {
        // A lost connection can stay silent, so give up after a while.
        let watchdog = Task {
            try await Task.sleep(for: .seconds(timeout))
            socket.cancel(with: .goingAway, reason: nil)
        }
        defer { watchdog.cancel() }
        let message = try await socket.receive()
        guard case .string(let text) = message else { throw URLError(.cannotParseResponse) }
        let wrapped = try JSONDecoder().decode(RelayMessage.self, from: Data(text.utf8))
        return (try open(wrapped.data, context: "relay"), wrapped.age)
    }
}
