import SwiftUI

struct HomeView: View {
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var connection = LiveConnection()
    @State private var offered: Pairing?
    @State private var message: String?

    var body: some View {
        NavigationStack {
            Group {
                if connection.pairing == nil {
                    WelcomeView(connect: offer)
                } else {
                    StatusView(connection: connection, openSession: openSession)
                        .navigationTitle("Session Island")
                        .navigationBarTitleDisplayMode(.inline)
                }
            }
            .toolbar {
                NavigationLink { SettingsView(connection: connection) } label: {
                    Label("Settings", systemImage: "gearshape")
                }
            }
        }
        .tint(Color.brand)
        .onChange(of: scenePhase, initial: true) {
            if scenePhase == .active { Task { await connection.refreshIsland() } }
        }
        .onOpenURL { link in
            if link.host() == "pair" { offer(link.absoluteString) } else { openSession() }
        }
        // Any app or web page can open a pairing link, so always ask.
        .alert("Connect to this computer?", isPresented: Binding(
            get: { offered != nil }, set: { if !$0 { offered = nil } }), presenting: offered) { pairing in
            Button("Connect") {
                Task { await connection.pair(with: pairing) }
            }
            Button("Cancel", role: .cancel) {}
        } message: { pairing in
            Text(pairing.places.joined(separator: "\n")
                 + (connection.pairing == nil ? "" : "\n\nThis replaces your current computer."))
        }
        .alert("Session Island", isPresented: Binding(
            get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK") {}
        } message: {
            Text(message ?? "")
        }
    }

    private func offer(_ text: String) {
        let link = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines))
        if let pairing = link.flatMap(Pairing.init(link:)) {
            offered = pairing
        } else {
            message = "That is not a Session Island pairing link."
        }
    }

    private func openSession() {
        // The Lock Screen card outlives its activity by up to four hours.
        guard let state = (IslandController.current ?? IslandController.last)?.content.state else {
            message = "This session is no longer available."
            return
        }
        guard state.url != nil else { return }
        if let url = state.sessionURL {
            openURL(url)
        } else {
            message = "That is not a Claude Code session link."
        }
    }
}
