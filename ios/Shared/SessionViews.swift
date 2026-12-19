import SwiftUI

typealias SessionState = SessionAttributes.ContentState

extension SessionState {
    var symbol: String {
        switch status {
        case .idle: "moon.fill"
        case .working: "terminal.fill"
        case .waiting: "questionmark.circle.fill"
        case .done: "checkmark.circle.fill"
        case .error, .crashed: "exclamationmark.triangle.fill"
        case .interrupted: "stop.circle.fill"
        case .ended: "power"
        case .offline: "wifi.slash"
        }
    }

    var color: Color {
        switch status {
        case .idle, .interrupted, .ended, .offline: .gray
        case .working: Color(red: 0.66, green: 0.55, blue: 1)
        case .waiting: .yellow
        case .done: .green
        case .error, .crashed: .red
        }
    }

    /// Full wording, for the Lock Screen and expanded island.
    var title: String {
        switch status {
        case .idle: "Ready"
        case .working: "\(activityLabel)…"
        case .waiting: shortLabel ?? "Waiting"
        case .done: "Done"
        case .error: "Failed"
        case .interrupted: "Stopped"
        case .crashed: "Crashed"
        case .ended: "Ended"
        case .offline: "Offline"
        }
    }

    private var activityLabel: String {
        switch activity {
        case "thinking": "Thinking"
        case "reading": "Reading"
        case "searching": "Searching"
        case "editing": "Editing"
        case "running": "Running"
        case "delegating": "Delegating"
        case "compacting": "Compacting"
        default: "Working"
        }
    }

    /// Only running and alert states move. Finished and idle ones stay still.
    var animationFont: String? {
        if stale == true { return nil }
        return switch status {
        case .working: "IslandRunning"
        case .waiting: "IslandQuestion"
        case .error, .crashed: "IslandFailed"
        case .idle, .done, .interrupted, .ended, .offline: nil
        }
    }

    /// Compact island text. Nil means show the time instead.
    var shortLabel: String? {
        switch status {
        case .working: startedAt == nil ? activityLabel : nil
        case .done: startedAt == nil || endedAt == nil ? title : nil
        case .waiting:
            switch waitingFor {
            case "answer": "Answer?"
            case "plan": "Plan?"
            default: "Approve?"
            }
        default: title
        }
    }
}

struct StatusIcon: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let state: SessionState
    var size: CGFloat = 20

    var body: some View {
        Group {
            if let font = state.animationFont, !reduceMotion {
                FrameAnimation(font: font, size: size, start: state.startedAt)
            } else {
                Image(systemName: state.symbol)
                    .font(.system(size: size * 0.85))
            }
        }
        .frame(width: size, height: size)
        .foregroundStyle(state.color)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(state.title)
    }
}

/// iOS stops ordinary animations in Live Activities but keeps timers ticking.
/// These fonts (tools/make_fonts.py) draw digits as frames, so the last digit
/// of a timer plays one frame per second.
struct FrameAnimation: View {
    let font: String
    let size: CGFloat
    let start: Double?

    var body: some View {
        let begin = start.map { Date(timeIntervalSince1970: $0) } ?? .now
        Text(timerInterval: begin...begin.addingTimeInterval(99 * 3600), countsDown: false)
            .font(.custom(font, fixedSize: size))
            .multilineTextAlignment(.trailing)
            .lineLimit(1)
            // Room for "99:00:00". Timer text must not size itself in a widget.
            .frame(width: size * 8, alignment: .trailing)
            .frame(width: size, height: size, alignment: .trailing)
            .clipped()
    }
}

/// iOS counts this up by itself, so it needs no updates while running.
struct ElapsedTime: View {
    let state: SessionState

    var body: some View {
        // When a crash or lost connection happened is unknown, so show no time.
        if let start = state.startedAt, state.status != .crashed, state.status != .offline {
            if let end = state.endedAt {
                let seconds = max(0, end - start)
                Text(Duration.seconds(seconds).formatted(
                    .time(pattern: seconds >= 3600 ? .hourMinuteSecond : .minuteSecond)))
            } else {
                Text(timerInterval: Date(timeIntervalSince1970: start)...Date.distantFuture, countsDown: false)
            }
        }
    }
}

/// Right side of the compact island.
struct CompactStatus: View {
    let state: SessionState

    /// Just enough for "59:59", or "1:23:45" from the first hour on.
    private var timeWidth: CGFloat {
        let end = state.endedAt ?? Date().timeIntervalSince1970
        return end - (state.startedAt ?? end) >= 3600 ? 50 : 37
    }

    var body: some View {
        Group {
            if let label = state.shortLabel {
                Text(label)
            } else {
                // Timer text claims all the width it is offered, so cap it.
                ElapsedTime(state: state)
                    .monospacedDigit()
                    .multilineTextAlignment(.trailing)
                    .frame(width: timeWidth, alignment: .trailing)
            }
        }
        .font(.caption.weight(.semibold))
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .foregroundStyle(state.color)
    }
}

/// Lock Screen card, also used as the expanded island.
struct SessionCard: View {
    let state: SessionState

    var body: some View {
        HStack(spacing: 12) {
            StatusIcon(state: state, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(state.project)
                    .font(.headline)
                    .truncationMode(.middle)
                Text("Claude Code")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .lineLimit(1)
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(state.title)
                    .font(.headline)
                    .foregroundStyle(state.color)
                ElapsedTime(state: state)
                    .font(.subheadline)
                    .monospacedDigit()
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 80, alignment: .trailing)
            }
            .lineLimit(1)
        }
    }
}
