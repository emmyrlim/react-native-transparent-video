package com.transparentvideo;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.annotations.ReactProp;

import java.util.HashMap;
import java.util.Map;

public class TransparentVideoViewManager extends SimpleViewManager<TransparentVideoView> {

  public static final String REACT_CLASS = "TransparentVideoView";

  private static final String COMMAND_PLAY = "play";
  private static final String COMMAND_PAUSE = "pause";
  private static final String COMMAND_STOP = "stop";
  private static final String COMMAND_SEEK = "seek";

  public TransparentVideoViewManager(ReactApplicationContext reactContext) {
  }

  @Override
  @NonNull
  public String getName() {
    return REACT_CLASS;
  }

  @Override
  @NonNull
  public TransparentVideoView createViewInstance(@NonNull ThemedReactContext reactContext) {
    return new TransparentVideoView(reactContext);
  }

  @Override
  public void onDropViewInstance(@NonNull TransparentVideoView view) {
    super.onDropViewInstance(view);
    view.cleanup();
  }

  @ReactProp(name = "src")
  public void setSrc(TransparentVideoView view, @Nullable ReadableMap src) {
    view.setSource(src);
  }

  @ReactProp(name = "loop", defaultBoolean = true)
  public void setLoop(TransparentVideoView view, boolean loop) {
    view.getMovieView().setLooping(loop);
  }

  @ReactProp(name = "paused", defaultBoolean = false)
  public void setPaused(TransparentVideoView view, boolean paused) {
    view.getMovieView().setPaused(paused);
  }

  @ReactProp(name = "muted", defaultBoolean = false)
  public void setMuted(TransparentVideoView view, boolean muted) {
    view.getMovieView().setMuted(muted);
  }

  @ReactProp(name = "volume", defaultFloat = 1f)
  public void setVolume(TransparentVideoView view, float volume) {
    view.getMovieView().setVolume(volume);
  }

  @ReactProp(name = "rate", defaultFloat = 1f)
  public void setRate(TransparentVideoView view, float rate) {
    view.getMovieView().setRate(rate);
  }

  @ReactProp(name = "resizeMode")
  public void setResizeMode(TransparentVideoView view, @Nullable String resizeMode) {
    view.setResizeMode(resizeMode);
  }

  @ReactProp(name = "progressUpdateInterval", defaultFloat = 250f)
  public void setProgressUpdateInterval(TransparentVideoView view, float intervalMs) {
    view.getMovieView().setProgressUpdateInterval(Math.round(intervalMs));
  }

  @ReactProp(name = "pauseWhenOffscreen", defaultBoolean = false)
  public void setPauseWhenOffscreen(TransparentVideoView view, boolean pauseWhenOffscreen) {
    view.setPauseWhenOffscreen(pauseWhenOffscreen);
  }

  @Override
  public void receiveCommand(
      @NonNull TransparentVideoView view, String commandId, @Nullable ReadableArray args) {
    switch (commandId) {
      case COMMAND_PLAY:
        view.getMovieView().start();
        break;
      case COMMAND_PAUSE:
        view.getMovieView().pause();
        break;
      case COMMAND_STOP:
        view.getMovieView().pause();
        view.seekTo(0);
        break;
      case COMMAND_SEEK:
        if (args != null && args.size() > 0) {
          view.seekTo(args.getDouble(0));
        }
        break;
      default:
        break;
    }
  }

  @Nullable
  @Override
  public Map<String, Object> getExportedCustomDirectEventTypeConstants() {
    Map<String, Object> events = new HashMap<>();
    events.put(TransparentVideoEvent.LOAD, registrationName("onVideoLoad"));
    events.put(TransparentVideoEvent.PROGRESS, registrationName("onVideoProgress"));
    events.put(TransparentVideoEvent.PLAYBACK_STATE_CHANGE,
      registrationName("onVideoPlaybackStateChange"));
    events.put(TransparentVideoEvent.END, registrationName("onVideoEnd"));
    events.put(TransparentVideoEvent.ERROR, registrationName("onVideoError"));
    return events;
  }

  private static Map<String, Object> registrationName(String name) {
    Map<String, Object> map = new HashMap<>();
    map.put("registrationName", name);
    return map;
  }
}
