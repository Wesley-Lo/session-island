import ActivityKit
import SwiftUI
import WidgetKit

@main
struct SessionIslandWidget: Widget {
    /// A tap opens our app, which forwards to the Claude session.
    private let openURL = URL(string: "sessionisland://open")

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: SessionAttributes.self) { context in
            SessionCard(state: context.state)
                .padding()
                // Always black like the island: the colors are unreadable on white.
                .environment(\.colorScheme, .dark)
                .activityBackgroundTint(.black)
                .activitySystemActionForegroundColor(.white)
                .widgetURL(openURL)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    SessionCard(state: context.state)
                        .padding(.horizontal, 4)
                }
            } compactLeading: {
                StatusIcon(state: context.state, size: 24)
            } compactTrailing: {
                CompactStatus(state: context.state)
            } minimal: {
                StatusIcon(state: context.state)
            }
            .widgetURL(openURL)
            .keylineTint(context.state.color)
        }
    }
}
