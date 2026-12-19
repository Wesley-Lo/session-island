import ActivityKit
import Foundation

struct SessionAttributes: ActivityAttributes {
    /// Same fields as `island.js status --json`. Times are Unix seconds.
    struct ContentState: Codable, Hashable {
        enum Status: String, Codable {
            case idle, working, waiting, done, error, interrupted, crashed, ended
            case offline // set by the app when it cannot reach the computer

            /// A status this version does not know must not lose the whole update.
            init(from decoder: Decoder) throws {
                let value = try decoder.singleValueContainer().decode(String.self)
                self = Status(rawValue: value) ?? .idle
            }
        }

        var status: Status
        var waitingFor: String?
        var activity: String?
        var project: String
        var startedAt: Double?
        var endedAt: Double?
        var url: String?
        var stale: Bool?
    }
}

extension SessionAttributes.ContentState {
    /// Only links to Claude Code sessions may be opened.
    var sessionURL: URL? {
        let pattern = #"^https://claude\.ai/code/session_[A-Za-z0-9_]+\z"#
        guard let url, url.range(of: pattern, options: .regularExpression) != nil else { return nil }
        return URL(string: url)
    }
}
