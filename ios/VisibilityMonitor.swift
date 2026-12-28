import UIKit

/// Tells views at regular intervals to check whether they are visible.
///
/// UIKit does not tell a view when it moves on the screen, as what moves is one of the views it is
/// in: a scroll view, or anything that is animated. A single timer is shared by all the views, and
/// it only runs when there are some.
///
/// Must be used from the main thread.
final class VisibilityMonitor {

  static let shared = VisibilityMonitor()

  private static let interval: TimeInterval = 0.1

  private let views = NSHashTable<TransparentVideoView>.weakObjects()
  private var timer: Timer?

  private init() {}

  func add(_ view: TransparentVideoView) {
    views.add(view)
    guard timer == nil else {
      return
    }
    let timer = Timer(timeInterval: VisibilityMonitor.interval, repeats: true) { [weak self] _ in
      self?.checkViews()
    }
    timer.tolerance = VisibilityMonitor.interval / 4
    // The default mode is suspended while the user scrolls
    RunLoop.main.add(timer, forMode: .common)
    self.timer = timer
  }

  func remove(_ view: TransparentVideoView) {
    views.remove(view)
    stopIfUnused()
  }

  private func checkViews() {
    views.allObjects.forEach { $0.updateVisibility() }
    // Views that are gone are not in the table anymore
    stopIfUnused()
  }

  private func stopIfUnused() {
    if views.allObjects.isEmpty {
      timer?.invalidate()
      timer = nil
    }
  }
}

extension UIView {

  /// Whether any part of the view is in the visible area of its window and of the views it is in.
  var isOnScreen: Bool {
    guard window != nil else {
      return false
    }
    var area = bounds
    var view: UIView = self
    while !view.isHidden, !area.isEmpty {
      guard let container = view.superview else {
        return true
      }
      area = view.convert(area, to: container)
      if container.clipsToBounds || container is UIWindow {
        area = area.intersection(container.bounds)
      }
      view = container
    }
    return false
  }
}
