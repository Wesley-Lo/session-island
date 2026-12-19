import ActivityKit
import Foundation

@MainActor
enum IslandController {
    static var current: Activity<SessionAttributes>? {
        Activity<SessionAttributes>.activities.first { $0.activityState == .active }
    }

    /// Any activity still on screen, even one iOS has ended.
    static var last: Activity<SessionAttributes>? {
        Activity<SessionAttributes>.activities.first
    }

    /// Updates the running Live Activity, or starts one.
    static func show(_ state: SessionState) async throws {
        let content = ActivityContent(state: state, staleDate: nil)
        // After 8 hours the old card can linger on the Lock Screen.
        for activity in Activity<SessionAttributes>.activities where activity.activityState != .active {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        if let current {
            await current.update(content)
        } else {
            _ = try Activity.request(attributes: SessionAttributes(), content: content)
        }
    }

    static func hide() async {
        for activity in Activity<SessionAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }
}
