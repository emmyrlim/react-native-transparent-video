import AVFoundation
import CoreImage
import UIKit
import os.log

@objc(TransparentVideoViewManager)
class TransparentVideoViewManager: RCTViewManager {

  override func view() -> (TransparentVideoView) {
    return TransparentVideoView()
  }

  @objc override static func requiresMainQueueSetup() -> Bool {
    return false
  }

  // The commands of the views, called with the tag of the view

  @objc(play:)
  func play(_ reactTag: NSNumber) {
    withView(reactTag) { $0.play() }
  }

  @objc(pause:)
  func pause(_ reactTag: NSNumber) {
    withView(reactTag) { $0.pause() }
  }

  @objc(stop:)
  func stop(_ reactTag: NSNumber) {
    withView(reactTag) { $0.stop() }
  }

  /// Seeks to `time`, in seconds.
  @objc(seek:time:)
  func seek(_ reactTag: NSNumber, time: NSNumber) {
    let seconds = time.doubleValue
    withView(reactTag) { $0.seek(toSeconds: seconds) }
  }

  private func withView(_ reactTag: NSNumber, _ action: @escaping (TransparentVideoView) -> Void) {
    let bridge: RCTBridge? = self.bridge
    guard let uiManager: RCTUIManager = bridge?.uiManager else {
      return
    }
    uiManager.addUIBlock { blockUIManager, _ in
      let manager: RCTUIManager? = blockUIManager
      guard let view = manager?.view(forReactTag: reactTag) as? TransparentVideoView else {
        return
      }
      action(view)
    }
  }
}

class TransparentVideoView: UIView {

  private let playerView = AVPlayerView(frame: .zero)

  private var player: AVPlayer?
  private var playerItem: AVPlayerItem?
  private var duration: Double = 0

  /// Incremented every time a source is loaded, to ignore the results of previous loads
  private var loadToken = 0
  /// `true` once the current player item is ready to play
  private var isReady = false
  /// `true` once the video played to its end without looping, until it is seeked or reloaded
  private var hasEnded = false
  /// A seek requested before the video was ready
  private var pendingSeek: Double?
  /// What was last sent with `onVideoPlaybackStateChange`
  private var isPlaying = false
  /// `true` when the video must be paused because nobody can see it
  private var isOffscreen = false

  /// The download of the current video, until it is there
  private var download: VideoCache.Request?
  /// The file of the current video, if it comes from the cache
  private var cachedVideo: VideoCache.Video?

  private var statusObservation: NSKeyValueObservation?
  private var didPlayToEndObserver: NSObjectProtocol?
  private var failedToPlayToEndObserver: NSObjectProtocol?
  private var timeObserver: Any?

  // MARK: - React props

  @objc var src: NSDictionary? {
    didSet {
      loadSource()
    }
  }

  @objc var loop: Bool = true {
    didSet {
      guard loop, hasEnded else {
        return
      }
      // The video already played to its end: enabling looping starts it over
      hasEnded = false
      player?.seek(to: CMTime.zero) { [weak self] _ in
        DispatchQueue.main.async {
          self?.applyPlaybackState()
        }
      }
    }
  }

  @objc var paused: Bool = false {
    didSet {
      applyPlaybackState()
    }
  }

  @objc var muted: Bool = false {
    didSet {
      player?.isMuted = muted
    }
  }

  @objc var volume: Float = 1.0 {
    didSet {
      player?.volume = clampedVolume
    }
  }

  @objc var rate: Float = 1.0 {
    didSet {
      applyPlaybackState()
    }
  }

  @objc var resizeMode: String? {
    didSet {
      playerView.playerLayer.videoGravity = videoGravity
    }
  }

  /// How often `onVideoProgress` is sent while playing, in milliseconds. 0 disables it.
  @objc var progressUpdateInterval: Double = 250 {
    didSet {
      updateTimeObserver()
    }
  }

  @objc var pauseWhenOffscreen: Bool = false {
    didSet {
      updateVisibilityTracking()
    }
  }

  @objc var onVideoLoad: RCTDirectEventBlock?
  @objc var onVideoProgress: RCTDirectEventBlock?
  @objc var onVideoPlaybackStateChange: RCTDirectEventBlock?
  @objc var onVideoEnd: RCTDirectEventBlock?
  @objc var onVideoError: RCTDirectEventBlock?

  // MARK: - Setup

  override init(frame: CGRect) {
    super.init(frame: frame)
    setUp()
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    setUp()
  }

  private func setUp() {
    playerView.frame = bounds
    playerView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(playerView)

    // Setup our playerLayer to hold a pixel buffer format with "alpha"
    let playerLayer: AVPlayerLayer = playerView.playerLayer
    playerLayer.pixelBufferAttributes = [
      (kCVPixelBufferPixelFormatTypeKey as String): kCVPixelFormatType_32BGRA]
    playerLayer.videoGravity = videoGravity

    NotificationCenter.default.addObserver(self, selector: #selector(appEnteredBackgound), name: UIApplication.didEnterBackgroundNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(appEnteredForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    download?.cancel()
    tearDownPlayer()
  }

  // MARK: - Loading

  private func loadSource() {
    loadToken += 1
    let token = loadToken
    download?.cancel()
    download = nil
    tearDownPlayer()
    reportPlaying(false)

    let source = VideoSource(src)
    guard source.uri != nil else {
      // No source: nothing to play
      return
    }
    guard let url = source.url else {
      // Props are set in no particular order, onVideoError may not be set yet
      DispatchQueue.main.async { [weak self] in
        guard let strongSelf = self, strongSelf.loadToken == token else {
          return
        }
        strongSelf.sendError("Invalid video uri: \(source.uri ?? "")")
      }
      return
    }

    if source.isCached {
      download = VideoCache.shared.load(url, headers: source.requestHeaders) { [weak self] result in
        guard let strongSelf = self, strongSelf.loadToken == token else {
          return
        }
        strongSelf.download = nil
        switch result {
        case .success(let video):
          strongSelf.cachedVideo = video
          strongSelf.load(AVURLAsset(url: video.url), token: token)
        case .failure(let error):
          strongSelf.sendError("Could not download the video: \(error.localizedDescription)")
        }
      }
      return
    }

    var options: [String: Any] = [:]
    if !source.requestHeaders.isEmpty {
      options["AVURLAssetHTTPHeaderFieldsKey"] = source.requestHeaders
    }
    load(AVURLAsset(url: url, options: options), token: token)
  }

  private func load(_ asset: AVURLAsset, token: Int) {
    let keys = ["tracks", "duration"]
    asset.loadValuesAsynchronously(forKeys: keys) { [weak self] in
      DispatchQueue.main.async {
        guard let strongSelf = self, strongSelf.loadToken == token else {
          // The view is gone or another source was set in the meantime
          return
        }
        for key in keys {
          var error: NSError? = nil
          let status = asset.statusOfValue(forKey: key, error: &error)
          if status != .loaded {
            let reason = error?.localizedDescription ?? "could not load \(key)"
            strongSelf.sendError("Could not load the video: \(reason)")
            return
          }
        }
        strongSelf.setUpPlayer(with: asset)
      }
    }
  }

  private func setUpPlayer(with asset: AVAsset) {
    let videoSize = asset.videoSize
    guard videoSize.width > 0, videoSize.height > 0 else {
      sendError("Could not load the video: it has no video track")
      return
    }

    let playerItem = AVPlayerItem(asset: asset)
    playerItem.seekingWaitsForVideoCompositionRendering = true
    // Apply a video composition (which applies our custom filter)
    playerItem.videoComposition = createVideoComposition(for: asset, videoSize: videoSize)

    let player = AVPlayer(playerItem: playerItem)
    player.isMuted = muted
    player.volume = clampedVolume

    self.player = player
    self.playerItem = playerItem
    self.duration = asset.duration.isNumeric ? asset.duration.seconds : 0
    playerView.player = player

    didPlayToEndObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime, object: playerItem, queue: .main
    ) { [weak self] _ in
      self?.playerItemDidPlayToEnd()
    }
    failedToPlayToEndObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemFailedToPlayToEndTime, object: playerItem, queue: .main
    ) { [weak self] notification in
      let error = notification.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? Error
      self?.reportPlaying(false)
      self?.sendError("Could not play the video: \(error?.localizedDescription ?? "unknown error")")
    }
    statusObservation = playerItem.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
      DispatchQueue.main.async {
        self?.playerItemStatusDidChange(item)
      }
    }
    updateTimeObserver()
  }

  private func tearDownPlayer() {
    statusObservation?.invalidate()
    statusObservation = nil
    if let observer = didPlayToEndObserver {
      NotificationCenter.default.removeObserver(observer)
      didPlayToEndObserver = nil
    }
    if let observer = failedToPlayToEndObserver {
      NotificationCenter.default.removeObserver(observer)
      failedToPlayToEndObserver = nil
    }
    if let observer = timeObserver {
      player?.removeTimeObserver(observer)
      timeObserver = nil
    }
    player?.pause()
    player?.replaceCurrentItem(with: nil)
    playerView.player = nil
    player = nil
    playerItem = nil
    cachedVideo = nil
    duration = 0
    isReady = false
    hasEnded = false
    pendingSeek = nil
  }

  private func playerItemStatusDidChange(_ item: AVPlayerItem) {
    guard item === playerItem else {
      // This item was replaced in the meantime
      return
    }
    switch item.status {
    case .readyToPlay:
      guard !isReady else {
        return
      }
      isReady = true
      if item.duration.isNumeric {
        duration = item.duration.seconds
      }
      let displaySize = item.videoComposition?.renderSize ?? item.presentationSize
      onVideoLoad?([
        "duration": duration,
        "naturalSize": [
          "width": Double(displaySize.width),
          "height": Double(displaySize.height),
        ],
      ])
      if let seconds = pendingSeek {
        pendingSeek = nil
        seek(toSeconds: seconds)
      } else {
        applyPlaybackState()
      }
    case .failed:
      isReady = false
      reportPlaying(false)
      sendError("Could not load the video: \(item.error?.localizedDescription ?? "unknown error")")
    default:
      break
    }
  }

  private func createVideoComposition(for asset: AVAsset, videoSize: CGSize) -> AVVideoComposition {
    let filter = AlphaFrameFilter(renderingMode: .builtInFilter)
    let composition = AVMutableVideoComposition(asset: asset, applyingCIFiltersWithHandler: { request in
      do {
        let sourceImage = request.sourceImage
        let (inputImage, maskImage) = sourceImage.verticalSplit()
        // Core Image makes the values of the images linear, as it takes them for colours. This is
        // right for the picture, but the mask holds opacities, that must be used as they are:
        // what is half transparent would end up being only 26% opaque.
        let colorSpace = sourceImage.colorSpace ?? CGColorSpace(name: CGColorSpace.itur_709)
        let opacityImage = colorSpace.flatMap { maskImage.matchedFromWorkingSpace(to: $0) }
        let outputImage = try filter.process(inputImage, mask: opacityImage ?? maskImage)
        return request.finish(with: outputImage, context: nil)
      } catch {
        os_log("Video composition error: %{public}@", String(describing: error))
        return request.finish(with: error)
      }
    })

    // The video contains the colour data in its top half and the alpha mask in its bottom half
    composition.renderSize = videoSize.applying(CGAffineTransform(scaleX: 1.0, y: 0.5))
    return composition
  }

  // MARK: - Playback

  private var clampedVolume: Float {
    return max(0, min(1, volume))
  }

  private var videoGravity: AVLayerVideoGravity {
    switch resizeMode ?? "contain" {
    case "cover":
      return .resizeAspectFill
    case "stretch":
      return .resize
    default:
      return .resizeAspect
    }
  }

  /// Plays or pauses the player, according to the props and to the state of the video
  private func applyPlaybackState() {
    guard let player = player, isReady else {
      return
    }
    let shouldPlay = !paused && !hasEnded && !isOffscreen
    if shouldPlay {
      // Setting a rate other than 0 starts playback at that rate
      player.rate = rate > 0 ? rate : 1.0
    } else {
      player.pause()
    }
    reportPlaying(shouldPlay)
  }

  /// Starts or resumes the video. If it played to its end, it starts over.
  func play() {
    paused = false
    if hasEnded {
      seek(toSeconds: 0)
    }
  }

  func pause() {
    paused = true
  }

  /// Pauses the video, and goes back to its first frame.
  func stop() {
    paused = true
    seek(toSeconds: 0)
  }

  private func playerItemDidPlayToEnd() {
    guard let player = player else {
      return
    }
    if loop {
      player.seek(to: CMTime.zero) { [weak self] _ in
        DispatchQueue.main.async {
          self?.applyPlaybackState()
        }
      }
    } else {
      hasEnded = true
      sendProgress(time: player.currentTime())
      reportPlaying(false)
      onVideoEnd?([:])
    }
  }

  /// Seeks to the given position. If the video is not ready yet, the seek is applied as soon as it is.
  /// Seeking a video that already played to its end resumes playback, unless it is paused.
  func seek(toSeconds seconds: Double) {
    guard seconds.isFinite else {
      return
    }
    guard let player = player, isReady else {
      if src != nil {
        pendingSeek = seconds
      }
      return
    }
    hasEnded = false
    let time = CMTime(seconds: max(0, seconds), preferredTimescale: 600)
    player.seek(to: time, toleranceBefore: CMTime.zero, toleranceAfter: CMTime.zero) { [weak self] _ in
      DispatchQueue.main.async {
        self?.applyPlaybackState()
      }
    }
    applyPlaybackState()
  }

  // MARK: - Events

  private func updateTimeObserver() {
    if let observer = timeObserver {
      player?.removeTimeObserver(observer)
      timeObserver = nil
    }
    // Anything under a millisecond (or not a number) is not a usable interval, and would make
    // the player throw
    guard let player = player, progressUpdateInterval.isFinite, progressUpdateInterval >= 1 else {
      return
    }
    let interval = CMTime(seconds: progressUpdateInterval / 1000.0, preferredTimescale: CMTimeScale(NSEC_PER_SEC))
    timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
      self?.sendProgress(time: time)
    }
  }

  /// Must be called whenever the video starts or stops playing.
  private func reportPlaying(_ isPlaying: Bool) {
    guard isPlaying != self.isPlaying else {
      return
    }
    self.isPlaying = isPlaying
    onVideoPlaybackStateChange?(["isPlaying": isPlaying])
  }

  private func sendProgress(time: CMTime) {
    guard isReady, time.isNumeric else {
      return
    }
    onVideoProgress?([
      "currentTime": time.seconds,
      "duration": duration,
    ])
  }

  private func sendError(_ message: String) {
    os_log("TransparentVideo error: %{public}@", message)
    if let video = cachedVideo {
      // It may not be a video at all, but a page of an access point for example: tries again to
      // download it the next time
      VideoCache.shared.remove(video)
      cachedVideo = nil
    }
    onVideoError?(["error": message])
  }

  // MARK: - Visibility

  override func didMoveToWindow() {
    super.didMoveToWindow()
    updateVisibilityTracking()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updateVisibility()
  }

  private func updateVisibilityTracking() {
    if pauseWhenOffscreen && window != nil {
      VisibilityMonitor.shared.add(self)
    } else {
      VisibilityMonitor.shared.remove(self)
    }
    updateVisibility()
  }

  /// Called at regular intervals by the monitor.
  func updateVisibility() {
    let isOffscreen = pauseWhenOffscreen && !isOnScreen
    guard isOffscreen != self.isOffscreen else {
      return
    }
    self.isOffscreen = isOffscreen
    applyPlaybackState()
  }

  // MARK: - Lifecycle callbacks

  // The video tracks are disabled while the app is in the background, otherwise the system
  // pauses the player and the video would not resume when coming back to the foreground.

  @objc func appEnteredBackgound() {
    setVideoTracksEnabled(false)
  }

  @objc func appEnteredForeground() {
    setVideoTracksEnabled(true)
    applyPlaybackState()
  }

  private func setVideoTracksEnabled(_ enabled: Bool) {
    guard let tracks = player?.currentItem?.tracks else {
      return
    }
    for track in tracks {
      if track.assetTrack?.hasMediaCharacteristic(.visual) == true {
        track.isEnabled = enabled
      }
    }
  }
}
