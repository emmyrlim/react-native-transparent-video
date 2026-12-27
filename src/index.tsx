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
  | { uri: string; headers?: Record<string, string> };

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
  /** How often `onProgress` is called, in milliseconds. Defaults to 250. */
  progressUpdateInterval?: number;
  /** Called when the video is loaded and ready to play. */
  onLoad?: (data: OnLoadData) => void;
  /** Called every `progressUpdateInterval` milliseconds while the video plays. */
  onProgress?: (data: OnProgressData) => void;
  /** Called when the video reaches its end. Not called when it loops. */
  onEnd?: () => void;
  /** Called when the video cannot be loaded or played. */
  onError?: (data: OnErrorData) => void;
  testID?: string;
};

type NativeProps = {
  style?: StyleProp<ViewStyle>;
  src: { uri: string; type: string; headers?: Record<string, string> };
  loop: boolean;
  paused: boolean;
  muted: boolean;
  volume: number;
  rate: number;
  resizeMode: TransparentVideoResizeMode;
  progressUpdateInterval: number;
  onVideoLoad?: (event: NativeSyntheticEvent<OnLoadData>) => void;
  onVideoProgress?: (event: NativeSyntheticEvent<OnProgressData>) => void;
  onVideoEnd?: (event: NativeSyntheticEvent<{}>) => void;
  onVideoError?: (event: NativeSyntheticEvent<OnErrorData>) => void;
  testID?: string;
};

const ComponentName = 'TransparentVideoView';

const TransparentVideoView = requireNativeComponent<NativeProps>(ComponentName);

class TransparentVideo extends React.PureComponent<TransparentVideoProps> {
  private nativeRef = React.createRef<any>();

  /**
   * Seeks to the given position, in seconds. If the video is not loaded yet,
   * the seek is applied as soon as it is. Seeking a video that reached its end
   * resumes playback, unless it is paused.
   */
  seek(seconds: number) {
    const handle = findNodeHandle(this.nativeRef.current);
    if (handle == null) {
      return;
    }
    UIManager.dispatchViewManagerCommand(handle, 'seek' as any, [seconds]);
  }

  private onVideoLoad = (event: NativeSyntheticEvent<OnLoadData>) => {
    this.props.onLoad?.(event.nativeEvent);
  };

  private onVideoProgress = (event: NativeSyntheticEvent<OnProgressData>) => {
    this.props.onProgress?.(event.nativeEvent);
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
      progressUpdateInterval = 250,
      onLoad,
      onProgress,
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
        }}
        loop={loop}
        paused={paused}
        muted={muted}
        volume={volume}
        rate={rate}
        resizeMode={resizeMode}
        // Progress events are only sent over the bridge if someone listens to them
        progressUpdateInterval={onProgress ? progressUpdateInterval : 0}
        onVideoLoad={onLoad ? this.onVideoLoad : undefined}
        onVideoProgress={onProgress ? this.onVideoProgress : undefined}
        onVideoEnd={onEnd ? this.onVideoEnd : undefined}
        onVideoError={onError ? this.onVideoError : undefined}
      />
    );
  }
}

export default TransparentVideo;
