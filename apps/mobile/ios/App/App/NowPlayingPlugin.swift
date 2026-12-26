import Foundation
import Capacitor
import AVFoundation
import MediaPlayer

/**
 * Native now-playing bridge.
 *
 * The web player calls `NowPlaying.update(...)` on every track/state change, which
 * populates the lock screen / Control Center card (title, era, artwork, elapsed time).
 * Remote commands from the lock screen, headphone buttons and CarPlay are forwarded
 * back into the web app as `cartifm:remote` DOM events, so the WebAudio graph keeps
 * owning playback: no second audio engine, no fake state.
 */
@objc(NowPlayingPlugin)
public class NowPlayingPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NowPlayingPlugin"
    public let jsName = "NowPlaying"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        configureAudioSession()
        configureRemoteCommands()
    }

    private func configureAudioSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [.allowBluetoothA2DP, .allowAirPlay])
            try session.setActive(true)
        } catch {
            CAPLog.print("⚡️ NowPlaying: audio session error \(error.localizedDescription)")
        }
    }

    private func configureRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.isEnabled = true
        center.pauseCommand.isEnabled = true
        center.togglePlayPauseCommand.isEnabled = true
        center.nextTrackCommand.isEnabled = true
        center.previousTrackCommand.isEnabled = true
        center.changePlaybackPositionCommand.isEnabled = true

        center.playCommand.addTarget { [weak self] _ in
            self?.forward("play")
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            self?.forward("pause")
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.forward("toggle")
            return .success
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.forward("next")
            return .success
        }
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.forward("prev")
            return .success
        }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let event = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            self?.forward("seek:\(event.positionTime)")
            return .success
        }
    }

    private func forward(_ action: String) {
        let escaped = action.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        let js = "window.dispatchEvent(new CustomEvent('cartifm:remote',{detail:'\(escaped)'}));"
        DispatchQueue.main.async {
            self.bridge?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? ""
        let artist = call.getString("artist") ?? "CartiFM"
        let duration = call.getDouble("duration") ?? 0
        let position = call.getDouble("position") ?? 0
        let playing = call.getBool("playing") ?? false
        let artworkUrl = call.getString("artworkUrl")

        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: artist,
            MPMediaItemPropertyAlbumTitle: artist,
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0
        ]

        if let urlString = artworkUrl, let url = URL(string: urlString) {
            URLSession.shared.dataTask(with: url) { data, _, _ in
                guard let data = data, let image = UIImage(data: data) else { return }
                info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                DispatchQueue.main.async {
                    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
                }
            }.resume()
        }

        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        call.resolve()
    }
}
