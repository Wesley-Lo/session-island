import SwiftUI

extension Color {
    /// Behind white text, in light and dark mode.
    static let brandFill = Color(red: 0.42, green: 0.25, blue: 0.87)

    /// The app's purple, lighter in dark mode so it stays readable.
    static let brand = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0.66, green: 0.55, blue: 1, alpha: 1)
            : UIColor(red: 0.42, green: 0.25, blue: 0.87, alpha: 1)
    })
}

/// The app icon, with its cursor moving.
struct AnimatedLogo: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date().timeIntervalSince1970
    var size: CGFloat = 96

    var body: some View {
        Group {
            if reduceMotion {
                Image(systemName: "terminal.fill").font(.system(size: size * 0.5))
            } else {
                FrameAnimation(font: "IslandRunning", size: size * 0.78, start: start)
            }
        }
        .foregroundStyle(.white)
        .frame(width: size, height: size)
        .background(
            LinearGradient(colors: [Color(red: 0.23, green: 0.18, blue: 0.82), Color(red: 0.54, green: 0.29, blue: 0.94)],
                           startPoint: .top, endPoint: .bottom),
            in: RoundedRectangle(cornerRadius: size * 0.225, style: .continuous))
        .accessibilityHidden(true)
    }
}

/// A rounded box with a symbol, for tips and problems.
struct Notice: View {
    let symbol: String
    let color: Color
    let title: String
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.title3)
                .foregroundStyle(color)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(text).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding()
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
