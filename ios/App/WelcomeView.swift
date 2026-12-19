import SwiftUI

/// Shown until a computer is connected.
struct WelcomeView: View {
    let connect: (String) -> Void
    @State private var link = ""
    @State private var isPasting = false

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                VStack(spacing: 14) {
                    AnimatedLogo()
                    Text("Session Island")
                        .font(.largeTitle.bold())
                    Text("See what Claude Code is doing, right on your Dynamic Island.")
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .padding(.top, 32)

                VStack(alignment: .leading, spacing: 20) {
                    step(1, "Set up your computer", "Follow the README to install the plugin and your relay.")
                    step(2, "Scan the code", "Point the Camera app at the code your computer shows.")
                    step(3, "Use Claude Code", "The island appears here and follows along.")
                }
                .padding(20)
                .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))

                DisclosureGroup("Paste a link instead", isExpanded: $isPasting) {
                    VStack(spacing: 12) {
                        TextField("sessionisland://pair…", text: $link)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .textFieldStyle(.roundedBorder)
                        Button { connect(link) } label: {
                            Text("Connect").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color.brandFill)
                        .controlSize(.large)
                        .disabled(link.isEmpty)
                    }
                    .padding(.top, 12)
                }
                .font(.subheadline)

                NavigationLink("Preview the animations") { PreviewView() }
                    .font(.subheadline)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
        }
        .background(Color(uiColor: .systemGroupedBackground))
    }

    private func step(_ number: Int, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Text("\(number)")
                .font(.headline)
                .foregroundStyle(.white)
                .frame(width: 30, height: 30)
                .background(Color.brandFill, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(text).font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
