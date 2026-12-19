import SwiftUI

struct SettingsView: View {
    @ObservedObject var connection: LiveConnection
    @State private var isDisconnecting = false

    var body: some View {
        Form {
            if let pairing = connection.pairing {
                Section("Computer") {
                    LabeledContent(pairing.relay == nil ? "Address" : "Relay", value: pairing.places.first ?? "")
                        .lineLimit(1)
                    Button("Disconnect", role: .destructive) { isDisconnecting = true }
                }
            }
            Section {
                Picker("Stay awake using", selection: $connection.keepAwakeMode) {
                    Text("Location").tag(KeepAwake.Mode.location)
                    Text("Silent audio").tag(KeepAwake.Mode.audio)
                }
            } footer: {
                Text("iOS pauses apps in the background unless they have a reason to run. Location is the most reliable. Your position is never stored or sent. Both use some battery.")
            }
            Section {
                NavigationLink("Preview the animations") {
                    PreviewView()
                        .onDisappear { Task { await connection.refreshIsland() } }
                }
            }
            Section {
            } footer: {
                Text("Session Island is unofficial. It is not made, endorsed or supported by Anthropic.")
            }
        }
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Disconnect this computer?", isPresented: $isDisconnecting, titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) { Task { await connection.unpair() } }
        } message: {
            Text("To connect again, scan the code on your computer.")
        }
    }
}
