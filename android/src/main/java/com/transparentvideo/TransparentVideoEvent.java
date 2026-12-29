package com.transparentvideo;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.events.Event;

class TransparentVideoEvent extends Event<TransparentVideoEvent> {

  static final String LOAD = "topVideoLoad";
  static final String PROGRESS = "topVideoProgress";
  static final String PLAYBACK_STATE_CHANGE = "topVideoPlaybackStateChange";
  static final String END = "topVideoEnd";
  static final String ERROR = "topVideoError";

  private final String eventName;
  private final WritableMap eventData;

  TransparentVideoEvent(int surfaceId, int viewTag, String eventName, WritableMap eventData) {
    super(surfaceId, viewTag);
    this.eventName = eventName;
    this.eventData = eventData;
  }

  @NonNull
  @Override
  public String getEventName() {
    return eventName;
  }

  @Override
  public boolean canCoalesce() {
    return false;
  }

  @Nullable
  @Override
  protected WritableMap getEventData() {
    return eventData;
  }
}
