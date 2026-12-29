import React from 'react';
import { UIManager } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import TransparentVideo from '../index';

const NATIVE_NAME = 'TransparentVideoView';

function render(element: React.ReactElement) {
  let tree: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(element);
  });
  return tree!;
}

function nativeProps(tree: renderer.ReactTestRenderer) {
  return tree.root.findByType(NATIVE_NAME as any).props;
}

describe('TransparentVideo', () => {
  it('applies the default props', () => {
    const tree = render(
      <TransparentVideo source={{ uri: 'https://x/y.mp4' }} />
    );

    expect(nativeProps(tree)).toMatchObject({
      src: { uri: 'https://x/y.mp4', type: '', cache: false },
      loop: true,
      paused: false,
      muted: false,
      volume: 1,
      rate: 1,
      resizeMode: 'contain',
      pauseWhenOffscreen: false,
    });
  });

  it('forwards playback props to the native view', () => {
    const tree = render(
      <TransparentVideo
        source={{
          uri: 'https://x/y.mp4',
          headers: { Authorization: 'abc' },
          cache: true,
        }}
        loop={false}
        paused
        muted
        volume={0.5}
        rate={2}
        resizeMode="cover"
        pauseWhenOffscreen
        testID="video"
      />
    );

    expect(nativeProps(tree)).toMatchObject({
      src: {
        uri: 'https://x/y.mp4',
        type: '',
        headers: { Authorization: 'abc' },
        cache: true,
      },
      loop: false,
      paused: true,
      muted: true,
      volume: 0.5,
      rate: 2,
      resizeMode: 'cover',
      pauseWhenOffscreen: true,
      testID: 'video',
    });
  });

  it('ignores the cache policies of images', () => {
    const tree = render(
      <TransparentVideo
        source={{ uri: 'https://x/y.mp4', cache: 'force-cache' }}
      />
    );

    expect(nativeProps(tree).src.cache).toBe(false);
  });

  it('turns absolute paths into file uris', () => {
    const tree = render(
      <TransparentVideo source={{ uri: '/data/video.mp4' }} />
    );

    expect(nativeProps(tree).src.uri).toBe('file:///data/video.mp4');
  });

  it('sends an empty uri when there is no source', () => {
    const tree = render(<TransparentVideo />);

    expect(nativeProps(tree).src).toMatchObject({ uri: '', type: '' });
  });

  it('only asks for native events that have a listener', () => {
    const tree = render(
      <TransparentVideo source={{ uri: 'https://x/y.mp4' }} />
    );

    const props = nativeProps(tree);
    expect(props.onVideoLoad).toBeUndefined();
    expect(props.onVideoProgress).toBeUndefined();
    expect(props.onVideoPlaybackStateChange).toBeUndefined();
    expect(props.onVideoEnd).toBeUndefined();
    expect(props.onVideoError).toBeUndefined();
    expect(props.progressUpdateInterval).toBe(0);
  });

  it('unwraps native events before calling the listeners', () => {
    const onLoad = jest.fn();
    const onProgress = jest.fn();
    const onPlaybackStateChange = jest.fn();
    const onEnd = jest.fn();
    const onError = jest.fn();
    const tree = render(
      <TransparentVideo
        source={{ uri: 'https://x/y.mp4' }}
        progressUpdateInterval={100}
        onLoad={onLoad}
        onProgress={onProgress}
        onPlaybackStateChange={onPlaybackStateChange}
        onEnd={onEnd}
        onError={onError}
      />
    );
    const props = nativeProps(tree);
    expect(props.progressUpdateInterval).toBe(100);

    const loadData = { duration: 3, naturalSize: { width: 720, height: 1280 } };
    props.onVideoLoad({ nativeEvent: loadData });
    expect(onLoad).toHaveBeenCalledWith(loadData);

    const progressData = { currentTime: 1.5, duration: 3 };
    props.onVideoProgress({ nativeEvent: progressData });
    expect(onProgress).toHaveBeenCalledWith(progressData);

    props.onVideoPlaybackStateChange({ nativeEvent: { isPlaying: true } });
    expect(onPlaybackStateChange).toHaveBeenCalledWith({ isPlaying: true });

    props.onVideoEnd({ nativeEvent: {} });
    expect(onEnd).toHaveBeenCalledWith();

    props.onVideoError({ nativeEvent: { error: 'nope' } });
    expect(onError).toHaveBeenCalledWith({ error: 'nope' });
  });

  describe('methods', () => {
    // The renderer `findNodeHandle` comes from, which `react-native` requires lazily
    const ReactNativeRenderer = require('react-native/Libraries/Renderer/shims/ReactNative');
    let dispatch: jest.SpyInstance;
    let findNodeHandle: jest.SpyInstance;

    beforeEach(() => {
      dispatch = jest
        .spyOn(UIManager, 'dispatchViewManagerCommand')
        .mockImplementation(() => {});
      findNodeHandle = jest.spyOn(ReactNativeRenderer, 'findNodeHandle');
    });

    afterEach(() => {
      dispatch.mockRestore();
      findNodeHandle.mockRestore();
    });

    it('dispatch commands to the native view', () => {
      findNodeHandle.mockReturnValue(42);
      const ref = React.createRef<TransparentVideo>();
      render(
        <TransparentVideo ref={ref} source={{ uri: 'https://x/y.mp4' }} />
      );

      ref.current!.play();
      ref.current!.pause();
      ref.current!.stop();
      ref.current!.seek(1.25);

      expect(dispatch.mock.calls).toEqual([
        [42, 'play', []],
        [42, 'pause', []],
        [42, 'stop', []],
        [42, 'seek', [1.25]],
      ]);
    });

    it('do nothing when the native view is not mounted', () => {
      findNodeHandle.mockReturnValue(null);
      const ref = React.createRef<TransparentVideo>();
      render(
        <TransparentVideo ref={ref} source={{ uri: 'https://x/y.mp4' }} />
      );

      ref.current!.play();
      ref.current!.seek(1);

      expect(dispatch).not.toHaveBeenCalled();
    });
  });
});
