import ActivityKit
import SwiftUI

/// The main screen: the latest session and whether the computer is reachable.
struct StatusView: View {
    @ObservedObject var connection: LiveConnection
    let openSession: () -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                card
                if connection.state?.sessionURL != nil {
                    Button(action: openSession) {
                        Label("Open in Claude", systemImage: "arrow.up.forward.app")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color.brandFill)
                    .controlSize(.large)
                }
                if !ActivityAuthorizationInfo().areActivitiesEnabled {
                    Notice(symbol: "exclamationmark.triangle.fill", color: .red, title: "Live Activities are off",
                           text: "The island stays empty until you turn them on in Settings for Session Island.")
                }
                help
            }
            .padding(20)
        }
        .background(Color(uiColor: .systemGroupedBackground))
    }

    private var card: some View {
        VStack(spacing: 12) {
            HStack(spacing: 6) {
                Circle().fill(isOnline ? Color.green : Color.gray).frame(width: 8, height: 8)
                Text(connectionText).font(.footnote.weight(.medium)).foregroundStyle(.secondary)
            }
            if let state = connection.state {
                StatusIcon(state: state, size: 84)
                    .padding(.top, 12)
                Text(state.title)
                    .font(.title.bold())
                    .foregroundStyle(state.color)
                ElapsedTime(state: state)
                    .font(.system(size: 44, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .multilineTextAlignment(.center)
                    .lineLimit(1)
                Text(state.project)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
            } else {
                ProgressView()
                    .padding(.vertical, 60)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(24)
        .background(Color.black, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
        .environment(\.colorScheme, .dark)
    }

    private var isOnline: Bool { connection.phase == .connected }

    /// The computer goes quiet 10 minutes after Claude Code was last used, which
    /// is not a problem. Losing it in the middle of a task is.
    private var isResting: Bool {
        guard connection.phase == .offline, let state = connection.state else { return false }
        return state.status != .offline
    }

    private var connectionText: String {
        switch connection.phase {
        case .unpaired: "Not connected"
        case .connecting: "Connecting…"
        case .connected: "Connected"
        case .offline: isResting ? "Waiting for Claude Code" : "Connection lost"
        case .wrongKey: "Code expired"
        }
    }

    @ViewBuilder private var help: some View {
        if connection.phase == .wrongKey {
            Notice(symbol: "qrcode", color: .brand, title: "Scan a new code",
                   text: "Your computer made a new key. Run relay.js pair on it and scan the code with the Camera app.")
        } else if isResting {
            Notice(symbol: "moon.fill", color: .gray, title: "Nothing is running",
                   text: "This picks up again by itself with your next prompt.")
        } else if connection.phase == .offline {
            Notice(symbol: "wifi.slash", color: .orange, title: "Can't reach your computer",
                   text: "Is it on and online? The app keeps trying. To check it, run relay.js status on your computer.")
        } else {
            Notice(symbol: "lightbulb.fill", color: .yellow, title: "Keep the app in the background",
                   text: "Closing it from the app switcher stops updates. If the island freezes, choose Location in Settings.")
        }
    }
}
