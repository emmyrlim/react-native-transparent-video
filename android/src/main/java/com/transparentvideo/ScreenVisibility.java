package com.transparentvideo;

import android.graphics.RectF;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.widget.HorizontalScrollView;
import android.widget.ScrollView;

import com.facebook.react.uimanager.ReactOverflowView;

/**
 * Tells whether any part of a view is in the visible area of its window and of the views it is in.
 *
 * <p>{@link View#getGlobalVisibleRect} cannot be used for this: it relies on the clipping flags of
 * the platform, which React Native disables as its views clip their content on their own.
 */
final class ScreenVisibility {

  private ScreenVisibility() {
  }

  static boolean isOnScreen(View view) {
    if (view.getWindowToken() == null || view.getWindowVisibility() != View.VISIBLE) {
      return false;
    }
    // The visible area of the view, in the coordinates of `current`
    RectF area = new RectF(0, 0, view.getWidth(), view.getHeight());
    View current = view;
    while (current != null) {
      if (area.isEmpty() || current.getVisibility() != View.VISIBLE) {
        return false;
      }
      ViewParent parent = current.getParent();
      View container = parent instanceof View ? (View) parent : null;
      if (container != null) {
        current.getMatrix().mapRect(area);
        area.offset(
          current.getLeft() - container.getScrollX(), current.getTop() - container.getScrollY());
        if (clipsContent(container)
            && !area.intersect(0, 0, container.getWidth(), container.getHeight())) {
          return false;
        }
      }
      current = container;
    }
    return true;
  }

  private static boolean clipsContent(View view) {
    if (view instanceof ScrollView || view instanceof HorizontalScrollView) {
      return true;
    }
    if (view instanceof ReactOverflowView
        && "hidden".equals(((ReactOverflowView) view).getOverflow())) {
      return true;
    }
    ViewParent parent = view.getParent();
    // The root of the window, or a view that is clipped by the platform
    return !(parent instanceof ViewGroup) || ((ViewGroup) parent).getClipChildren();
  }
}
