![](https://github.com/status-im/react-native-transparent-video/assets/18485527/92a5b88f-b152-404e-a4ff-5d7552842cd8)

# react-native-transparent-video

React Native video player with alpha channel (alpha-packing) support. It works on iOS and Android.

Example of a mp4 video with alpha-packing:

https://github.com/status-im/react-native-transparent-video/assets/18485527/69ea988e-0c7d-4123-84a1-1ca46b61994e

### Recommendations

To achieve best compatibility across different Android devices and versions, please check the [video encoding recommendations](https://developer.android.com/guide/topics/media/media-formats#video-encoding) from the Android documentation portal.

## Installation

```sh
npm install @status-im/react-native-transparent-video
```

or

```sh
yarn add @status-im/react-native-transparent-video
```

## Usage

```js
import TransparentVideo from '@status-im/react-native-transparent-video';

const video = require('../assets/video.mp4');

function App() {
  return (
    <View>
      <TransparentVideo source={video} style={styles.transparentVideo} />
    </View>
  );
}

const styles = StyleSheet.create({
  transparentVideo: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
});
```

### Controlling playback

Videos play as soon as they are loaded, and loop. This can be changed with props, and the component reports what the player is doing through callbacks:

```js
import { useRef, useState } from 'react';
import TransparentVideo from '@status-im/react-native-transparent-video';

function App() {
  const video = useRef(null);
  const [paused, setPaused] = useState(false);

  return (
    <View>
      <TransparentVideo
        ref={video}
        source={{ uri: 'https://example.com/video.mp4' }}
        style={styles.transparentVideo}
        paused={paused}
        loop={false}
        muted
        resizeMode="cover"
        onLoad={({ duration, naturalSize }) => console.log(duration, naturalSize)}
        onProgress={({ currentTime }) => console.log(currentTime)}
        onEnd={() => console.log('ended')}
        onError={({ error }) => console.warn(error)}
      />
      <Button title="Play / pause" onPress={() => setPaused(!paused)} />
      <Button title="Restart" onPress={() => video.current?.seek(0)} />
    </View>
  );
}
```

The component has no controls of its own. `onPlaybackStateChange`, `onProgress` and the methods are what you need to draw them the way you like:

```js
function Player({ source }) {
  const video = useRef(null);
  const [isPlaying, setPlaying] = useState(false);
  const [{ currentTime, duration }, setProgress] = useState({ currentTime: 0, duration: 0 });

  return (
    <View>
      <TransparentVideo
        ref={video}
        source={source}
        style={styles.transparentVideo}
        onLoad={({ duration }) => setProgress({ currentTime: 0, duration })}
        onProgress={setProgress}
        onPlaybackStateChange={({ isPlaying }) => setPlaying(isPlaying)}
      />
      <Button
        title={isPlaying ? 'Pause' : 'Play'}
        onPress={() => (isPlaying ? video.current?.pause() : video.current?.play())}
      />
      <Button title="Stop" onPress={() => video.current?.stop()} />
      <Slider
        value={currentTime}
        maximumValue={duration}
        onSlidingComplete={(seconds) => video.current?.seek(seconds)}
      />
    </View>
  );
}
```

`Slider` is the one of [@react-native-community/slider](https://github.com/callstack/react-native-slider).

### Animated pictures

Videos can replace animated GIF, WebP and PNG pictures. They are often several times smaller, and unlike GIF they can be partly transparent:

```js
<TransparentVideo
  source={{ uri: 'https://example.com/sticker.mp4', cache: true }}
  style={styles.sticker}
  muted
  pauseWhenOffscreen
/>
```

- `cache` keeps a remote video on the device, for it to be downloaded only once.
- `pauseWhenOffscreen` pauses it while it is scrolled out of view, or on a screen that is not displayed.

Each view has its own video player, and devices can only decode a limited number of videos at the same time. This suits a few animations at once better than a grid of them.

#### Converting them

The library comes with a command that converts GIF and APNG pictures, WebM and MOV videos with transparency, and series of PNG pictures. It requires [ffmpeg](https://ffmpeg.org/download.html). In the folder of an app that has the library installed:

```sh
yarn convert-transparent-video sticker.gif
```

or

```sh
npx --no-install convert-transparent-video sticker.gif
```

This creates `sticker.mp4`. Use `--width` to make it as small as it is displayed, which is what saves the most space, and `--help` for the other options.

## API

### Props

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `source` | `number \| { uri: string, headers?: object, cache?: boolean }` | | The video to play: either a video required from the bundle, or the uri of a local or remote video. `headers` are sent with the requests of remote videos. `cache` keeps a remote video on the device, see [below](#behaviour-worth-knowing). |
| `style` | `ViewStyle` | | Style of the view. |
| `loop` | `boolean` | `true` | Whether the video starts over when it reaches its end. |
| `paused` | `boolean` | `false` | Whether the video is paused. |
| `muted` | `boolean` | `false` | Whether the audio is muted. |
| `volume` | `number` | `1` | Volume of the audio, from `0` to `1`. |
| `rate` | `number` | `1` | Playback speed, `1` being the normal speed. On Android it requires Android 6.0 or above, and is ignored on older versions. |
| `resizeMode` | `'contain' \| 'cover' \| 'stretch'` | `'contain'` | How the video is fitted into the view when their aspect ratios differ. `contain` shows the whole video and leaves the remaining space transparent, `cover` fills the view and crops the edges of the video, `stretch` fills the view without preserving the aspect ratio. |
| `pauseWhenOffscreen` | `boolean` | `false` | Whether the video is paused while no part of it is visible: when it is scrolled out of view, or on a screen that is not displayed. It resumes from where it was. |
| `progressUpdateInterval` | `number` | `250` | How often `onProgress` is called while the video plays, in milliseconds. |

### Callbacks

| Prop | Argument | Description |
| --- | --- | --- |
| `onLoad` | `{ duration, naturalSize: { width, height } }` | The video is loaded and ready to play. `duration` is in seconds, `naturalSize` is the size of the video as it is displayed, i.e. without its alpha mask. |
| `onProgress` | `{ currentTime, duration }` | Called every `progressUpdateInterval` milliseconds while the video plays. Both values are in seconds. |
| `onPlaybackStateChange` | `{ isPlaying }` | The video started or stopped playing, whatever the reason: a prop, a method, its end, or because it went off-screen. |
| `onEnd` | | The video reached its end. It is not called when the video loops. |
| `onError` | `{ error }` | The video could not be loaded or played. `error` describes what went wrong. |

### Methods

| Method | Description |
| --- | --- |
| `play()` | Starts or resumes the video. If it reached its end, it starts over. |
| `pause()` | Pauses the video. |
| `stop()` | Pauses the video, and goes back to its first frame. |
| `seek(seconds)` | Moves to the given position. If the video is not loaded yet, the seek is applied as soon as it is. Seeking a video that reached its end resumes playback, unless it is `paused`. |

### Behaviour worth knowing

- A video that reached its end (with `loop` disabled) stays on its last frame. To play it again, call `play()` or enable `loop`.
- `play()` and `pause()` do the same as changing the `paused` prop, and the last one to be used wins. The prop only has an effect when its value changes, so use either the prop or the methods for a given video.
- Videos with `cache` are downloaded entirely before they play, which makes it a better fit for short ones. They stay in the cache directory of the app, where the system can delete them when it needs space. The ones that were not used for the longest time are deleted beyond 100 MB.
- A cached video is never downloaded again as long as it is there: give another url to a new version of a video. Those requested with other `headers` are stored separately.
- On Android, videos are paused while the app is in the background and resume when it comes back to the foreground.
- On Android 7.1 and older, videos can only be sought to a key frame, the closest one before the given position. This also applies to the last frame of a video that ended, when its view is detached and attached back. Encode videos with frequent key frames if this matters.

## Contributing

See the [contributing guide](CONTRIBUTING.md) to learn how to contribute to the repository and the development workflow.

## Recognition

Special thanks to:
- Quentin Fasquel for this [Medium article](https://medium.com/@quentinfasquel/ios-transparent-video-with-coreimage-52cfb2544d54)
- Tristan Ferré for this [Medium article](https://medium.com/go-electra/unlock-transparency-in-videos-on-android-5dc43776cc72)
- [@pavelsemak](https://www.github.com/pavelsemak) for creating [this repository](https://github.com/pavelsemak/alpha-movie) and [@nopol10](https://www.github.com/nopol10) for [this fork](https://github.com/nopol10/alpha-movie) which implements the alpha-packing approach that was used to build this React Native library 

## License

MIT
