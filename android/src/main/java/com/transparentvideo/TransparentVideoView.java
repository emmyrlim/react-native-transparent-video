package com.transparentvideo;

import android.annotation.SuppressLint;
import android.net.Uri;
import android.util.Log;
import android.view.ViewGroup;
import android.widget.FrameLayout;

import androidx.annotation.Nullable;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableMapKeySetIterator;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.UIManagerHelper;
import com.facebook.react.uimanager.events.EventDispatcher;

import java.io.File;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * The view managed by React Native. It hosts the {@link AlphaMovieView} that plays the video,
 * resolves the `source` prop, follows the lifecycle of the host activity and forwards player
 * events to JavaScript.
 */
@SuppressLint("ViewConstructor")
public class TransparentVideoView extends FrameLayout
    implements LifecycleEventListener, AlphaMovieView.PlayerListener {

  private static final String TAG = "TransparentVideoView";

  private final ThemedReactContext reactContext;
  private final AlphaMovieView movieView;

  @Nullable
  private String currentUri;
  private Map<String, String> currentHeaders = new HashMap<>();
  private boolean isReleased;

  public TransparentVideoView(ThemedReactContext context) {
    super(context);
    this.reactContext = context;

    movieView = new AlphaMovieView(context, null);
    movieView.setPacked(true);
    movieView.setPlayerListener(this);
    addView(movieView, new FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

    context.addLifecycleEventListener(this);
  }

  public AlphaMovieView getMovieView() {
    return movieView;
  }

  // region Props

  public void setSource(@Nullable ReadableMap src) {
    String uri = null;
    Map<String, String> headers = new HashMap<>();
    if (src != null) {
      if (src.hasKey("uri") && src.getType("uri") == ReadableType.String) {
        uri = src.getString("uri");
      }
      if (src.hasKey("headers") && src.getType("headers") == ReadableType.Map) {
        ReadableMap headersMap = src.getMap("headers");
        ReadableMapKeySetIterator iterator = headersMap.keySetIterator();
        while (iterator.hasNextKey()) {
          String key = iterator.nextKey();
          if (headersMap.getType(key) == ReadableType.String) {
            headers.put(key, headersMap.getString(key));
          }
        }
      }
    }
    if (uri != null && uri.isEmpty()) {
      uri = null;
    }
    if (isReleased || (equal(uri, currentUri) && headers.equals(currentHeaders))) {
      return;
    }
    currentUri = uri;
    currentHeaders = headers;

    if (uri == null) {
      movieView.reset();
      return;
    }
    Log.d(TAG, "Loading video: " + uri);

    if (uri.contains("://")) {
      // Remote videos, and local ones referenced with a file://, content:// or
      // android.resource:// uri. Bundled assets are also served this way in development.
      movieView.setVideoFromUri(reactContext, Uri.parse(uri), headers.isEmpty() ? null : headers);
    } else if (uri.startsWith("/")) {
      movieView.setVideoFromUri(reactContext, Uri.fromFile(new File(uri)));
    } else {
      // In release builds, bundled assets are referenced by the name of their raw resource
      int resourceId = Utils.getRawResourceId(reactContext, uri.toLowerCase(Locale.ROOT));
      if (resourceId == 0) {
        movieView.reset();
        onError("Could not find a video resource named \"" + uri + "\"", 0, 0);
        return;
      }
      movieView.setVideoFromResourceId(reactContext, resourceId);
    }
  }

  public void setResizeMode(@Nullable String resizeMode) {
    if ("cover".equals(resizeMode)) {
      movieView.setResizeMode(AlphaMovieView.RESIZE_MODE_COVER);
    } else if ("stretch".equals(resizeMode)) {
      movieView.setResizeMode(AlphaMovieView.RESIZE_MODE_STRETCH);
    } else {
      movieView.setResizeMode(AlphaMovieView.RESIZE_MODE_CONTAIN);
    }
  }

  public void seekTo(double seconds) {
    movieView.seekTo((int) Math.round(seconds * 1000.0));
  }

  // endregion

  // region Lifecycle

  @Override
  public void onHostResume() {
    if (!isReleased) {
      movieView.onResume();
    }
  }

  @Override
  public void onHostPause() {
    if (!isReleased) {
      movieView.onPause();
    }
  }

  @Override
  public void onHostDestroy() {
    // Nothing to do, the view manager releases the view when it is dropped
  }

  /**
   * Releases the player. Called by the view manager when React Native drops the view.
   */
  public void cleanup() {
    if (isReleased) {
      return;
    }
    isReleased = true;
    reactContext.removeLifecycleEventListener(this);
    movieView.setPlayerListener(null);
    movieView.cleanup();
  }

  // endregion

  // region Events

  @Override
  public void onLoad(int durationMs, int videoWidth, int videoHeight) {
    WritableMap naturalSize = Arguments.createMap();
    naturalSize.putInt("width", videoWidth);
    naturalSize.putInt("height", videoHeight);

    WritableMap event = Arguments.createMap();
    event.putDouble("duration", durationMs / 1000.0);
    event.putMap("naturalSize", naturalSize);
    dispatchEvent(TransparentVideoEvent.LOAD, event);
  }

  @Override
  public void onProgress(int currentTimeMs, int durationMs) {
    WritableMap event = Arguments.createMap();
    event.putDouble("currentTime", currentTimeMs / 1000.0);
    event.putDouble("duration", durationMs / 1000.0);
    dispatchEvent(TransparentVideoEvent.PROGRESS, event);
  }

  @Override
  public void onEnd() {
    dispatchEvent(TransparentVideoEvent.END, Arguments.createMap());
  }

  @Override
  public void onError(String message, int what, int extra) {
    WritableMap event = Arguments.createMap();
    event.putString("error", message);
    event.putInt("what", what);
    event.putInt("extra", extra);
    dispatchEvent(TransparentVideoEvent.ERROR, event);
  }

  private void dispatchEvent(String eventName, WritableMap event) {
    EventDispatcher eventDispatcher =
      UIManagerHelper.getEventDispatcherForReactTag(reactContext, getId());
    if (eventDispatcher == null) {
      return;
    }
    eventDispatcher.dispatchEvent(new TransparentVideoEvent(
      UIManagerHelper.getSurfaceId(this), getId(), eventName, event));
  }

  // endregion

  private static boolean equal(@Nullable String a, @Nullable String b) {
    return a == null ? b == null : a.equals(b);
  }
}
