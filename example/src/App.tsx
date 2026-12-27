import React, { useCallback, useRef, useState } from 'react';

import {
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type TransparentVideo from 'react-native-transparent-video';
import type {
  OnLoadData,
  OnProgressData,
  TransparentVideoResizeMode,
} from 'react-native-transparent-video';
import Parallax from './components/Parallax';

const video1 = require('../assets/videos/1.mp4');
const video2 = require('../assets/videos/2.mp4');
const video3 = require('../assets/videos/3.mp4');
const video4 = require('../assets/videos/4.mp4');
const video5 = require('../assets/videos/5.mp4');
const video6 = require('../assets/videos/6.mp4');

const layers = [video1, video2, video3, video4, video5, video6];

const RESIZE_MODES: TransparentVideoResizeMode[] = [
  'contain',
  'cover',
  'stretch',
];
const RATES = [1, 2, 0.5];

const Button = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <TouchableOpacity style={styles.button} onPress={onPress}>
    <Text style={styles.buttonLabel}>{label}</Text>
  </TouchableOpacity>
);

export default () => {
  const videos = useRef<(TransparentVideo | null)[]>([]);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState(true);
  const [resizeMode, setResizeMode] = useState(0);
  const [rate, setRate] = useState(0);
  const [status, setStatus] = useState('Loading…');

  const onLoad = useCallback(({ duration, naturalSize }: OnLoadData) => {
    setStatus(
      `Loaded: ${duration.toFixed(1)}s, ${naturalSize.width}x${
        naturalSize.height
      }`
    );
  }, []);
  const onProgress = useCallback(
    ({ currentTime, duration }: OnProgressData) => {
      setStatus(`${currentTime.toFixed(1)}s / ${duration.toFixed(1)}s`);
    },
    []
  );
  const onEnd = useCallback(() => setStatus('Ended'), []);
  const onError = useCallback(
    ({ error }: { error: string }) => setStatus(`Error: ${error}`),
    []
  );

  const restart = () => videos.current.forEach((video) => video?.seek(0));

  return (
    <View style={styles.container}>
      <Parallax
        layers={layers}
        videos={videos}
        videoProps={{
          paused,
          muted,
          loop,
          resizeMode: RESIZE_MODES[resizeMode],
          rate: RATES[rate],
        }}
        // Only the first layer reports its state, they all play the same way
        firstVideoProps={{ onLoad, onProgress, onEnd, onError }}
      />
      <SafeAreaView style={styles.controls}>
        <Text style={styles.status}>{status}</Text>
        <View style={styles.buttons}>
          <Button
            label={paused ? 'Play' : 'Pause'}
            onPress={() => setPaused(!paused)}
          />
          <Button
            label={muted ? 'Unmute' : 'Mute'}
            onPress={() => setMuted(!muted)}
          />
          <Button
            label={loop ? 'Loop: on' : 'Loop: off'}
            onPress={() => setLoop(!loop)}
          />
          <Button
            label={`Fit: ${RESIZE_MODES[resizeMode]}`}
            onPress={() =>
              setResizeMode((resizeMode + 1) % RESIZE_MODES.length)
            }
          />
          <Button
            label={`Speed: ${RATES[rate]}x`}
            onPress={() => setRate((rate + 1) % RATES.length)}
          />
          <Button label="Restart" onPress={restart} />
        </View>
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: 'darkblue',
  },
  controls: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
  },
  status: {
    color: 'white',
    marginBottom: 8,
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginBottom: 16,
  },
  button: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    margin: 4,
  },
  buttonLabel: {
    color: 'white',
  },
});
