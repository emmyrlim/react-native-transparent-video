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

## API

### Props

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `source` | `number \| { uri: string, headers?: object }` | | The video to play: either a video required from the bundle, or the uri of a local or remote video. `headers` are sent with the requests of remote videos. |
| `style` | `ViewStyle` | | Style of the view. |
| `loop` | `boolean` | `true` | Whether the video starts over when it reaches its end. |
| `paused` | `boolean` | `false` | Whether the video is paused. |
| `muted` | `boolean` | `false` | Whether the audio is muted. |
| `volume` | `number` | `1` | Volume of the audio, from `0` to `1`. |
| `rate` | `number` | `1` | Playback speed, `1` being the normal speed. On Android it requires Android 6.0 or above, and is ignored on older versions. |
| `resizeMode` | `'contain' \| 'cover' \| 'stretch'` | `'contain'` | How the video is fitted into the view when their aspect ratios differ. `contain` shows the whole video and leaves the remaining space transparent, `cover` fills the view and crops the edges of the video, `stretch` fills the view without preserving the aspect ratio. |
| `progressUpdateInterval` | `number` | `250` | How often `onProgress` is called while the video plays, in milliseconds. |

### Callbacks

| Prop | Argument | Description |
| --- | --- | --- |
| `onLoad` | `{ duration, naturalSize: { width, height } }` | The video is loaded and ready to play. `duration` is in seconds, `naturalSize` is the size of the video as it is displayed, i.e. without its alpha mask. |
| `onProgress` | `{ currentTime, duration }` | Called every `progressUpdateInterval` milliseconds while the video plays. Both values are in seconds. |
| `onEnd` | | The video reached its end. It is not called when the video loops. |
| `onError` | `{ error }` | The video could not be loaded or played. `error` describes what went wrong. |

### Methods

| Method | Description |
| --- | --- |
| `seek(seconds)` | Moves to the given position. If the video is not loaded yet, the seek is applied as soon as it is. Seeking a video that reached its end resumes playback, unless it is `paused`. |

### Behaviour worth knowing

- A video that reached its end (with `loop` disabled) stays on its last frame. To play it again, call `seek(0)` or enable `loop`.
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
