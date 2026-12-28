import React from 'react';
import {
  findNodeHandle,
  requireNativeComponent,
  UIManager,
} from 'react-native';
import type {
  ImageSourcePropType,
  NativeSyntheticEvent,
  StyleProp,
  ViewStyle,
} from 'react-native';
// @ts-ignore
import resolveAssetSource from 'react-native/Libraries/Image/resolveAssetSource';

export type TransparentVideoSource =
  | number
  | {
      uri: string;
      /** Sent with the requests of remote videos. */
      headers?: Record<string, string>;
      /**
       * Whether to keep a remote video on the device, for it to be downloaded only once. It is
       * downloaded entirely before it plays. Defaults to `false`.
       */
      cache?: boolean;
    };

/**
 * How the video is fitted into the view when their aspect ratios differ:
 * - `contain`: the whole video is visible, the remaining space is transparent
 * - `cover`: the video fills the view, its overflowing edges are cropped
 * - `stretch`: the video fills the view, without preserving its aspect ratio
 */
export type TransparentVideoResizeMode = 'contain' | 'cover' | 'stretch';

export type OnLoadData = {
  /** Duration of the video, in seconds. */
  duration: number;
  /** Size of the video as it is displayed, i.e. without its alpha mask. */
  naturalSize: { width: number; height: number };
};

export type OnProgressData = {
  /** Current position, in seconds. */
  currentTime: number;
  /** Duration of the video, in seconds. */
  duration: number;
};

export type OnPlaybackStateChangeData = {
  isPlaying: boolean;
};

export type OnErrorData = {
  /** Description of what went wrong. */
  error: string;
};

export type TransparentVideoProps = {
  style?: StyleProp<ViewStyle>;
  /** A video required from the bundle, or the uri of a local or remote one. */
  source?: TransparentVideoSource | ImageSourcePropType;
  /** Whether the video starts over when it reaches its end. Defaults to `true`. */
  loop?: boolean;
  /** Whether the video is paused. Defaults to `false`: videos play as soon as loaded. */
  paused?: boolean;
  /** Whether the audio is muted. Defaults to `false`. */
  muted?: boolean;
  /** Volume of the audio, from 0 to 1. Defaults to 1. */
  volume?: number;
  /** Playback speed, 1 being the normal speed. Requires Android 6 or above. */
  rate?: number;
  /** How the video is fitted into the view. Defaults to `contain`. */
  resizeMode?: TransparentVideoResizeMode;
  /**
   * Whether the video is paused while no part of it is visible, for example when it is scrolled
   * out of a list. It resumes from where it was. Defaults to `false`.
   */
  pauseWhenOffscreen?: boolean;
  /** How often `onProgress` is called, in milliseconds. Defaults to 250. */
  progressUpdateInterval?: number;
  /** Called when the video is loaded and ready to play. */
  onLoad?: (data: OnLoadData) => void;
  /** Called every `progressUpdateInterval` milliseconds while the video plays. */
  onProgress?: (data: OnProgressData) => void;
  /** Called when the video starts or stops playing, whatever the reason. */
  onPlaybackStateChange?: (data: OnPlaybackStateChangeData) => void;
  /** Called when the video reaches its end. Not called when it loops. */
  onEnd?: () => void;
  /** Called when the video cannot be loaded or played. */
  onError?: (data: OnErrorData) => void;
  testID?: string;
};

type NativeProps = {
  style?: StyleProp<ViewStyle>;
  src: {
    uri: string;
    type: string;
    headers?: Record<string, string>;
    cache: boolean;
  };
  loop: boolean;
  paused: boolean;
  muted: boolean;
  volume: number;
  rate: number;
  resizeMode: TransparentVideoResizeMode;
  pauseWhenOffscreen: boolean;
  progressUpdateInterval: number;
  onVideoLoad?: (event: NativeSyntheticEvent<OnLoadData>) => void;
  onVideoProgress?: (event: NativeSyntheticEvent<OnProgressData>) => void;
  onVideoPlaybackStateChange?: (
    event: NativeSyntheticEvent<OnPlaybackStateChangeData>
  ) => void;
  onVideoEnd?: (event: NativeSyntheticEvent<{}>) => void;
  onVideoError?: (event: NativeSyntheticEvent<OnErrorData>) => void;
  testID?: string;
};

const ComponentName = 'TransparentVideoView';

const TransparentVideoView = requireNativeComponent<NativeProps>(ComponentName);

class TransparentVideo extends React.PureComponent<TransparentVideoProps> {
  private nativeRef = React.createRef<any>();

  // The methods and the `paused` prop control the same thing: the last one that is used wins.

  /** Starts or resumes the video. If it reached its end, it starts over. */
  play() {
    this.dispatchCommand('play');
  }

  /** Pauses the video. */
  pause() {
    this.dispatchCommand('pause');
  }

  /** Pauses the video, and goes back to its first frame. */
  stop() {
    this.dispatchCommand('stop');
  }

  /**
   * Seeks to the given position, in seconds. If the video is not loaded yet,
   * the seek is applied as soon as it is. Seeking a video that reached its end
   * resumes playback, unless it is paused.
   */
  seek(seconds: number) {
    this.dispatchCommand('seek', [seconds]);
  }

  private dispatchCommand(command: string, args: number[] = []) {
    const handle = findNodeHandle(this.nativeRef.current);
    if (handle == null) {
      return;
    }
    UIManager.dispatchViewManagerCommand(handle, command as any, args);
  }

  private onVideoLoad = (event: NativeSyntheticEvent<OnLoadData>) => {
    this.props.onLoad?.(event.nativeEvent);
  };

  private onVideoProgress = (event: NativeSyntheticEvent<OnProgressData>) => {
    this.props.onProgress?.(event.nativeEvent);
  };

  private onVideoPlaybackStateChange = ({
    nativeEvent: { isPlaying },
  }: NativeSyntheticEvent<OnPlaybackStateChangeData>) => {
    this.props.onPlaybackStateChange?.({ isPlaying });
  };

  private onVideoEnd = () => {
    this.props.onEnd?.();
  };

  private onVideoError = (event: NativeSyntheticEvent<OnErrorData>) => {
    this.props.onError?.(event.nativeEvent);
  };

  render() {
    const {
      source: sourceProp,
      loop = true,
      paused = false,
      muted = false,
      volume = 1,
      rate = 1,
      resizeMode = 'contain',
      pauseWhenOffscreen = false,
      progressUpdateInterval = 250,
      onLoad,
      onProgress,
      onPlaybackStateChange,
      onEnd,
      onError,
      ...rest
    } = this.props;

    const source = (sourceProp && resolveAssetSource(sourceProp)) || {};
    let uri: string = source.uri || '';
    if (uri && uri.match(/^\//)) {
      uri = `file://${uri}`;
    }

    return (
      <TransparentVideoView
        {...rest}
        ref={this.nativeRef}
        src={{
          uri,
          type: source.type || '',
          headers: source.headers,
          // Images have a prop of the same name, which is a string
          cache: source.cache === true,
        }}
        loop={loop}
        paused={paused}
        muted={muted}
        volume={volume}
        rate={rate}
        resizeMode={resizeMode}
        pauseWhenOffscreen={pauseWhenOffscreen}
        // Progress events are only sent over the bridge if someone listens to them
        progressUpdateInterval={onProgress ? progressUpdateInterval : 0}
        onVideoLoad={onLoad ? this.onVideoLoad : undefined}
        onVideoProgress={onProgress ? this.onVideoProgress : undefined}
        onVideoPlaybackStateChange={
          onPlaybackStateChange ? this.onVideoPlaybackStateChange : undefined
        }
        onVideoEnd={onEnd ? this.onVideoEnd : undefined}
        onVideoError={onError ? this.onVideoError : undefined}
      />
    );
  }
}

export default TransparentVideo;
