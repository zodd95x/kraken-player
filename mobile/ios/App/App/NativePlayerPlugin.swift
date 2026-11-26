import Foundation
import Capacitor
import AVFoundation
import MediaPlayer
import UIKit

/// Lecteur audio natif (AVPlayer) pour Kraken Player.
///
/// Pourquoi un lecteur natif ?
/// Le `<audio>` d'une WKWebView est suspendu par iOS dès que l'écran se
/// verrouille : la musique s'arrête. AVPlayer est le chemin officiel d'Apple
/// pour la lecture en arrière-plan (écran verrouillé) et fournit aussi les
/// commandes de l'écran verrouillé (play/pause/suivant/précédent).
///
/// Le moteur JS (`NativeAudioPlayer`) pilote ce plugin et reçoit les
/// événements (`canplay`, `timeupdate`, `ended`, ...).
@objc(NativePlayerPlugin)
public class NativePlayerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativePlayerPlugin"
    public let jsName = "NativePlayer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "load", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVolume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateMetadata", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setProgress", returnType: CAPPluginReturnPromise)
    ]

    private var player: AVPlayer?
    private var currentItem: AVPlayerItem?
    private var timeObserverToken: Any?
    private var endObserver: NSObjectProtocol?
    private var statusObservation: NSKeyValueObservation?
    private var timeControlObservation: NSKeyValueObservation?
    private var durationSeconds: Double = 0
    private var isSeeking = false
    private var configuredRate: Float = 1.0
    private var currentVolume: Float = 1.0

    // MARK: - Cycle de vie

    public override func load() {
        configureAudioSession()
        setupRemoteCommands()
    }

    deinit {
        detachItem()
    }

    /// La session `.playback` est indispensable : sans elle iOS coupe l'audio
    /// quand l'app passe en arrière-plan ou que l'écran s'éteint.
    private func configureAudioSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [])
            try session.setActive(true)
        } catch {
            CAPLog.print("NativePlayer: AVAudioSession error \(error)")
        }
    }

    // MARK: - Commandes

    @objc public func load(_ call: CAPPluginCall) {
        guard let urlString = call.getString("url"), let url = URL(string: urlString) else {
            call.reject("NativePlayer: url manquante")
            return
        }
        configureAudioSession()
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.detachItem()
            let item = AVPlayerItem(url: url)
            if let player = self.player {
                player.replaceCurrentItem(with: item)
            } else {
                self.player = AVPlayer(playerItem: item)
            }
            self.player?.volume = self.currentVolume
            self.currentItem = item
            self.durationSeconds = 0
            self.attachObservers(for: item)
            self.startTimeObserver()
            call.resolve()
        }
    }

    @objc public func play(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.configureAudioSession()
            self.player?.playImmediately(atRate: self.configuredRate)
            call.resolve()
        }
    }

    @objc public func pause(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            self?.player?.pause()
            call.resolve()
        }
    }

    @objc public func seek(_ call: CAPPluginCall) {
        let time = call.getDouble("time") ?? 0
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.isSeeking = true
            let target = CMTime(seconds: max(0, time), preferredTimescale: 600)
            self.player?.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
                self?.isSeeking = false
                self?.notifyListeners("seeked", data: nil)
            }
            call.resolve()
        }
    }

    @objc public func setVolume(_ call: CAPPluginCall) {
        let volume = Float(call.getDouble("volume") ?? 1.0)
        currentVolume = max(0, min(1, volume))
        DispatchQueue.main.async { [weak self] in
            self?.player?.volume = self?.currentVolume ?? 1.0
            call.resolve()
        }
    }

    @objc public func setRate(_ call: CAPPluginCall) {
        let rate = Float(call.getDouble("rate") ?? 1.0)
        configuredRate = rate
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if self.player?.timeControlStatus == .playing {
                self.player?.rate = rate
            }
            call.resolve()
        }
    }

    @objc public func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.detachItem()
            self.player?.replaceCurrentItem(with: nil)
            self.player = nil
            self.durationSeconds = 0
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            call.resolve()
        }
    }

    @objc public func getStatus(_ call: CAPPluginCall) {
        let time = player?.currentTime().seconds ?? 0
        let paused = !(player?.timeControlStatus == .playing)
        let result: [String: Any] = [
            "currentTime": (time.isFinite ? time : 0),
            "duration": (durationSeconds.isFinite ? durationSeconds : 0),
            "paused": paused,
            "errorCode": 0
        ]
        call.resolve(result)
    }

    @objc public func updateMetadata(_ call: CAPPluginCall) {
        var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
        if let title = call.getString("title") { info[MPMediaItemPropertyTitle] = title }
        if let artist = call.getString("artist") { info[MPMediaItemPropertyArtist] = artist }
        if let album = call.getString("album") { info[MPMediaItemPropertyAlbumTitle] = album }
        if let duration = call.getDouble("duration"), duration > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = duration / 1000.0
        }
        let elapsed = player?.currentTime().seconds ?? 0
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = (elapsed.isFinite ? elapsed : 0)
        let playbackRate: Double = (player?.timeControlStatus == .playing) ? Double(configuredRate) : 0.0
        info[MPNowPlayingInfoPropertyPlaybackRate] = playbackRate
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info

        if let artworkUrlString = call.getString("artwork"),
           let artworkUrl = URL(string: artworkUrlString) {
            DispatchQueue.global(qos: .utility).async {
                if let data = try? Data(contentsOf: artworkUrl), let image = UIImage(data: data) {
                    let artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
                    DispatchQueue.main.async {
                        var updated = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                        updated[MPMediaItemPropertyArtwork] = artwork
                        MPNowPlayingInfoCenter.default().nowPlayingInfo = updated
                    }
                }
            }
        }
        call.resolve()
    }

    @objc public func setProgress(_ call: CAPPluginCall) {
        var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
        if let duration = call.getDouble("duration"), duration > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = duration / 1000.0
        }
        if let current = call.getDouble("currentTime") {
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = current / 1000.0
        }
        if let rate = call.getDouble("rate") {
            info[MPNowPlayingInfoPropertyPlaybackRate] = rate
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        call.resolve()
    }

    // MARK: - Observateurs

    private func attachObservers(for item: AVPlayerItem) {
        statusObservation = item.observe(\.status, options: [.new, .initial]) { [weak self] item, _ in
            guard let self = self else { return }
            switch item.status {
            case .readyToPlay:
                let d = item.duration.seconds
                self.durationSeconds = (d.isFinite && d > 0) ? d : 0
                self.notifyListeners("canplay", data: ["duration": self.durationSeconds])
            case .failed:
                let message = item.error?.localizedDescription ?? "lecture impossible"
                self.notifyListeners("error", data: ["message": message])
            default:
                break
            }
        }

        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            self?.notifyListeners("ended", data: nil)
        }

        if let player = player {
            timeControlObservation = player.observe(\.timeControlStatus, options: [.new, .initial]) { [weak self] p, _ in
                guard let self = self else { return }
                switch p.timeControlStatus {
                case .playing:
                    self.notifyListeners("playing", data: nil)
                case .waitingToPlayAtSpecifiedRate:
                    self.notifyListeners("waiting", data: nil)
                case .paused:
                    self.notifyListeners("pause", data: nil)
                @unknown default:
                    break
                }
            }
        }
    }

    private func startTimeObserver() {
        guard let player = player, timeObserverToken == nil else { return }
        let interval = CMTime(seconds: 0.25, preferredTimescale: 600)
        timeObserverToken = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            guard let self = self, !self.isSeeking else { return }
            let t = time.seconds
            self.notifyListeners("timeupdate", data: ["currentTime": (t.isFinite ? t : 0)])
        }
    }

    private func detachItem() {
        if let token = timeObserverToken, let player = player {
            player.removeTimeObserver(token)
        }
        timeObserverToken = nil
        if let end = endObserver {
            NotificationCenter.default.removeObserver(end)
        }
        endObserver = nil
        statusObservation?.invalidate()
        statusObservation = nil
        timeControlObservation?.invalidate()
        timeControlObservation = nil
        currentItem = nil
    }

    // MARK: - Commandes de l'écran verrouillé

    private func setupRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.removeTarget(nil)
        center.pauseCommand.removeTarget(nil)
        center.togglePlayPauseCommand.removeTarget(nil)
        center.nextTrackCommand.removeTarget(nil)
        center.previousTrackCommand.removeTarget(nil)
        center.changePlaybackPositionCommand.removeTarget(nil)

        center.playCommand.isEnabled = true
        center.pauseCommand.isEnabled = true
        center.togglePlayPauseCommand.isEnabled = true
        center.nextTrackCommand.isEnabled = true
        center.previousTrackCommand.isEnabled = true
        center.changePlaybackPositionCommand.isEnabled = true

        center.playCommand.addTarget { [weak self] _ in
            self?.notifyListeners("remoteCommand", data: ["command": "play"])
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            self?.notifyListeners("remoteCommand", data: ["command": "pause"])
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.notifyListeners("remoteCommand", data: ["command": "toggle"])
            return .success
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.notifyListeners("remoteCommand", data: ["command": "next"])
            return .success
        }
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.notifyListeners("remoteCommand", data: ["command": "previous"])
            return .success
        }
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let e = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            self?.notifyListeners("remoteCommand", data: ["command": "seek", "position": e.positionTime])
            return .success
        }
    }
}
