import ActivityKit
import SwiftUI

/// Shows sample states on the Dynamic Island.
struct PreviewView: View {
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("sessionURL") private var sessionURL = ""
    @State private var shown: SessionState?
    @State private var message: String?
    @State private var busy = false

    private struct Sample: Identifiable {
        let name: String
        let status: SessionState.Status
        var waitingFor: String?
        var activity: String?
        var id: String { name }
    }

    private let samples = [
        Sample(name: "Thinking", status: .working, activity: "thinking"),
        Sample(name: "Reading", status: .working, activity: "reading"),
        Sample(name: "Searching", status: .working, activity: "searching"),
        Sample(name: "Editing code", status: .working, activity: "editing"),
        Sample(name: "Running a command", status: .working, activity: "running"),
        Sample(name: "Delegating to an agent", status: .working, activity: "delegating"),
        Sample(name: "Compacting", status: .working, activity: "compacting"),
        Sample(name: "Needs approval", status: .waiting, waitingFor: "approval"),
        Sample(name: "Asking a question", status: .waiting, waitingFor: "answer"),
        Sample(name: "Plan ready", status: .waiting, waitingFor: "plan"),
        Sample(name: "Done", status: .done),
        Sample(name: "Stopped", status: .interrupted),
        Sample(name: "Ready", status: .idle),
        Sample(name: "Failed", status: .error),
        Sample(name: "Crashed", status: .crashed),
    ]

    var body: some View {
        Form {
            if let shown {
                Section("Now showing") {
                    SessionCard(state: shown)
                        .environment(\.colorScheme, .dark)
                        .listRowBackground(Color.black)
                }
            }
            Section {
                ForEach(samples) { sample in
                    Button(sample.name) { show(sample) }
                }
                .disabled(busy)
            } header: {
                Text("Preview a state")
            } footer: {
                Text("Tap one, then go to the Home Screen to see the island. Touch and hold the island to expand it.")
            }
            Section {
                TextField("https://claude.ai/code/session_…", text: $sessionURL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            } header: {
                Text("Session link")
            } footer: {
                Text("Paste the url from island.js status --json, then preview a state. Tapping the island should open that session in Claude.")
            }
            Button("Remove from island", role: .destructive) {
                busy = true
                Task {
                    await IslandController.hide()
                    shown = nil
                    busy = false
                }
            }
            .disabled(busy)
        }
        .navigationTitle("Preview")
        .onChange(of: scenePhase, initial: true) {
            // It may have been swiped away while the app was in the background.
            if scenePhase == .active { shown = IslandController.current?.content.state }
        }
        .alert("Session Island", isPresented: Binding(
            get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK") {}
        } message: {
            Text(message ?? "")
        }
    }

    private func show(_ sample: Sample) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            message = "Live Activities are off. Turn them on in Settings for Session Island."
            return
        }
        let now = Date().timeIntervalSince1970
        let active = sample.status == .working || sample.status == .waiting
        let link = sessionURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let state = SessionState(
            status: sample.status,
            waitingFor: sample.waitingFor,
            activity: sample.activity,
            project: "my-project",
            // 9:50, so the timer soon gains a digit, which is where it could break.
            startedAt: sample.status == .idle ? nil : now - 590,
            endedAt: active || sample.status == .idle ? nil : now,
            url: link.isEmpty ? nil : link)
        Task {
            do {
                try await IslandController.show(state)
                shown = state
            } catch {
                message = error.localizedDescription
            }
        }
    }
}
