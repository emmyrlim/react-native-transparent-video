import CommonCrypto
import Foundation

/// Keeps remote videos on the device, in the caches directory of the app, so that they are only
/// downloaded once. Videos are downloaded entirely before they are played.
///
/// The videos that were not used for the longest time are deleted when they take too much space.
///
/// Must be used from the main thread, except where told otherwise.
final class VideoCache {

  /// The file of a video, which is not deleted to make space as long as this object exists.
  final class Video {
    let url: URL
    private let cache: VideoCache

    fileprivate init(url: URL, cache: VideoCache) {
      self.url = url
      self.cache = cache
      cache.lock.lock()
      cache.filesInUse.add(url.lastPathComponent)
      cache.lock.unlock()
    }

    // This can be called from any thread
    deinit {
      cache.lock.lock()
      cache.filesInUse.remove(url.lastPathComponent)
      cache.lock.unlock()
    }
  }

  /// A video that is being waited for.
  final class Request {
    fileprivate let completion: (Result<Video, Error>) -> Void
    fileprivate weak var download: Download?

    fileprivate init(download: Download, completion: @escaping (Result<Video, Error>) -> Void) {
      self.download = download
      self.completion = completion
    }

    /// Stops waiting. The download is given up if nothing else needs it and nothing was received
    /// yet, for example when scrolling quickly through a list. Otherwise it ends up in the cache.
    func cancel() {
      guard let download = download else {
        return
      }
      download.requests.removeAll { $0 === self }
      if download.requests.isEmpty, download.task?.countOfBytesReceived == 0 {
        download.cancel()
      }
    }
  }

  fileprivate final class Download {
    let file: URL
    var requests: [Request] = []
    var task: URLSessionDownloadTask?
    /// Whether it can be started again after the connection was lost
    var canRetry = true
    private let cache: VideoCache

    init(file: URL, cache: VideoCache) {
      self.file = file
      self.cache = cache
    }

    func cancel() {
      cache.downloads[file.lastPathComponent] = nil
      task?.cancel()
    }
  }

  static let shared = VideoCache()

  private static let maxSize = 100 * 1024 * 1024
  private static let extensions = ["mp4", "m4v", "mov"]

  private let directory: URL
  /// By name of the file. Views that show the same video share its download.
  private var downloads: [String: Download] = [:]
  private let filesInUse = NSCountedSet()
  /// Protects `filesInUse`, and keeps files from being deleted by several threads at once
  private let lock = NSLock()

  private let session: URLSession = {
    let configuration = URLSessionConfiguration.default
    // Videos would otherwise be stored twice
    configuration.urlCache = nil
    configuration.httpMaximumConnectionsPerHost = 4
    configuration.timeoutIntervalForRequest = 30
    return URLSession(configuration: configuration)
  }()

  private init() {
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    directory = caches.appendingPathComponent("react-native-transparent-video", isDirectory: true)
  }

  /// Gives the file of a video, once it is downloaded. If it already is, `completion` is called
  /// right away and there is no request to cancel: `nil` is returned.
  func load(
    _ url: URL, headers: [String: String],
    completion: @escaping (Result<Video, Error>) -> Void
  ) -> Request? {
    let file = directory.appendingPathComponent(VideoCache.fileName(for: url, headers: headers))
    if FileManager.default.fileExists(atPath: file.path) {
      let video = Video(url: file, cache: self)
      // Tells when it was last used
      try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: file.path)
      completion(.success(video))
      return nil
    }

    let download: Download
    if let current = downloads[file.lastPathComponent] {
      download = current
    } else {
      download = Download(file: file, cache: self)
      downloads[file.lastPathComponent] = download
      var request = URLRequest(url: url)
      headers.forEach { request.setValue($0.value, forHTTPHeaderField: $0.key) }
      start(download, request: request)
    }
    let request = Request(download: download, completion: completion)
    download.requests.append(request)
    return request
  }

  /// Deletes a video, for it to be downloaded again the next time.
  func remove(_ video: Video) {
    try? FileManager.default.removeItem(at: video.url)
  }

  private func start(_ download: Download, request: URLRequest) {
    let task = session.downloadTask(with: request) { [weak self] location, response, error in
      guard let self = self else {
        return
      }
      // The file only exists until this function returns
      let result = Result<Video, Error> {
        if let error = error {
          throw error
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard let location = location, (200..<300).contains(status) else {
          throw VideoCacheError.status(status)
        }
        try self.store(location, as: download.file)
        return Video(url: download.file, cache: self)
      }
      if case .success = result {
        self.trim()
      }
      DispatchQueue.main.async {
        self.finish(download, request: request, result: result)
      }
    }
    download.task = task
    task.resume()
  }

  private func finish(_ download: Download, request: URLRequest, result: Result<Video, Error>) {
    let name = download.file.lastPathComponent
    guard downloads[name] === download else {
      // It was cancelled
      return
    }
    if case .failure(let error) = result, download.canRetry,
      (error as? URLError)?.code == .networkConnectionLost
    {
      // Which happens to the downloads in progress when the app is suspended
      download.canRetry = false
      start(download, request: request)
      return
    }
    downloads[name] = nil
    for request in download.requests where download.requests.contains(where: { $0 === request }) {
      request.completion(result)
    }
  }

  /// Called on a background thread.
  private func store(_ location: URL, as file: URL) throws {
    // The system can delete the directory at any time
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    if FileManager.default.fileExists(atPath: file.path) {
      try FileManager.default.removeItem(at: file)
    }
    try FileManager.default.moveItem(at: location, to: file)
    // It has the date it was last modified on the server otherwise
    try FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: file.path)
  }

  /// Deletes the videos that were used the least recently until the others fit, except for the
  /// ones in use. Called on a background thread.
  private func trim() {
    lock.lock()
    defer {
      lock.unlock()
    }
    let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey]
    let urls = try? FileManager.default.contentsOfDirectory(
      at: directory, includingPropertiesForKeys: Array(keys))
    let files = (urls ?? []).map { url -> (url: URL, size: Int, date: Date) in
      let values = try? url.resourceValues(forKeys: keys)
      return (url, values?.fileSize ?? 0, values?.contentModificationDate ?? .distantPast)
    }
    var size = files.reduce(0) { $0 + $1.size }
    for file in files.sorted(by: { $0.date < $1.date }) {
      if size <= VideoCache.maxSize {
        return
      }
      if filesInUse.count(for: file.url.lastPathComponent) == 0,
        (try? FileManager.default.removeItem(at: file.url)) != nil
      {
        size -= file.size
      }
    }
  }

  /// Headers count too, as what a server answers may depend on them: on who is logged in, say.
  private static func fileName(for url: URL, headers: [String: String]) -> String {
    let lines = [url.absoluteString] + headers.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value)" }
    let data = Data(lines.joined(separator: "\n").utf8)
    var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
    data.withUnsafeBytes {
      _ = CC_SHA256($0.baseAddress, CC_LONG(data.count), &digest)
    }
    // The system relies on the extension to tell the format of a file
    let pathExtension = url.pathExtension.lowercased()
    return digest.map { String(format: "%02x", $0) }.joined()
      + "." + (extensions.contains(pathExtension) ? pathExtension : "mp4")
  }
}

private enum VideoCacheError: LocalizedError {
  case status(Int)

  var errorDescription: String? {
    switch self {
    case .status(let status):
      return "The server answered with status \(status)"
    }
  }
}
