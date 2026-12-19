import AVFoundation
import CoreLocation

/// Gives iOS a reason to let the app keep updating the island after you leave
/// it. Apple would likely reject this on the App Store, so it is only for the
/// sideloaded version.
@MainActor
final class KeepAwake {
    enum Mode: String, CaseIterable {
        case audio, location
    }

    private let silence = SilentAudio()
    private let location = LocationUpdates()

    /// Safe to call again: it restarts whatever iOS has stopped.
    func start(_ mode: Mode) {
        switch mode {
        case .audio:
            location.stop()
            try? silence.start()
        case .location:
            silence.stop()
            location.start()
        }
    }

    func stop() {
        silence.stop()
        location.stop()
    }
}

/// Some iOS versions refuse island updates from apps that only play audio.
/// The position itself is ignored.
private final class LocationUpdates: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var isWanted = false

    func start() {
        isWanted = true
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyThreeKilometers
        manager.pausesLocationUpdatesAutomatically = false
        manager.requestWhenInUseAuthorization()
        startIfAllowed()
    }

    func stop() {
        isWanted = false
        manager.stopUpdatingLocation()
    }

    private func startIfAllowed() {
        let status = manager.authorizationStatus
        guard isWanted, status == .authorizedWhenInUse || status == .authorizedAlways else { return }
        manager.allowsBackgroundLocationUpdates = true
        manager.startUpdatingLocation()
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        startIfAllowed()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {}

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
}

@MainActor
private final class SilentAudio {
    private var player: AVAudioPlayer?
    private var observer: NSObjectProtocol?

    func start() throws {
        let session = AVAudioSession.sharedInstance()
        if let existing = self.player {
            // A call or Siri may have stopped it without telling us.
            try session.setActive(true)
            existing.play()
            return
        }
        try session.setCategory(.playback, options: .mixWithOthers)
        try session.setActive(true)
        let player = try AVAudioPlayer(data: Self.silence)
        player.numberOfLoops = -1
        player.play()
        self.player = player
        // A phone call pauses the audio.
        observer = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                try? AVAudioSession.sharedInstance().setActive(true)
                self?.player?.play()
            }
        }
    }

    func stop() {
        player?.stop()
        player = nil
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
    }

    /// One second of silence as a WAV file: 8 kHz, 16-bit, mono.
    private static let silence: Data = {
        let bytes: UInt32 = 16000
        var wav = Data()
        func text(_ s: String) { wav.append(contentsOf: s.utf8) }
        func number<T: FixedWidthInteger>(_ n: T) { withUnsafeBytes(of: n.littleEndian) { wav.append(contentsOf: $0) } }
        text("RIFF"); number(36 + bytes); text("WAVEfmt "); number(UInt32(16))
        number(UInt16(1)); number(UInt16(1)); number(UInt32(8000)); number(UInt32(16000))
        number(UInt16(2)); number(UInt16(16)); text("data"); number(bytes)
        wav.append(Data(count: Int(bytes)))
        return wav
    }()
}
