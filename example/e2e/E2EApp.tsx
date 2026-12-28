/**
 * Plays the test videos in the scenarios of `scenarios.ts`, on a device or a simulator, and has
 * the pixels that end up on the screen checked by `server.js`, which runs on the computer.
 *
 * The server finds the cyan marker in its screenshots, to know where things are, and compares
 * the video with the swatches, so that it does not depend on the colour profile of the screen.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  PixelRatio,
  ScrollView,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import TransparentVideo from 'react-native-transparent-video';
import type { TransparentVideoProps } from 'react-native-transparent-video';

import App from '../src/App';
import { post, scenarios } from './scenarios';
import type { Stage, StageEvent } from './scenarios';

export const COLORS = {
  red: '#DC2828',
  green: '#28B43C',
  blue: '#2850DC',
  band: '#141414',
  magenta: '#C828C8',
};

const MARKER = { x: 10, y: 120 };
const STAGE = { x: 20, y: 200 };

const swatches = Object.entries(COLORS).reduce(
  (all, [name, color]) => [
    ...all,
    { name, color, opacity: 1 },
    { name: `half ${name}`, color, opacity: 0.5 },
  ],
  [] as { name: string; color: string; opacity: number }[]
);

type State = {
  id: number;
  props: TransparentVideoProps | null;
  size: { width: number; height: number };
  /** Whether views are removed from the window when they are scrolled away, as when navigating */
  removesHiddenViews: boolean;
  /** Whether there is a second video, with the same props */
  hasTwin: boolean;
};

const hidden: State = {
  id: 0,
  props: null,
  size: { width: 240, height: 160 },
  removesHiddenViews: true,
  hasTwin: false,
};

export default function E2EApp() {
  const [state, setState] = useState<State>(hidden);
  const [showsExample, setShowsExample] = useState(false);
  const video = useRef<TransparentVideo>(null);
  const scroll = useRef<ScrollView>(null);
  const events = useRef<StageEvent[]>([]);

  useEffect(() => {
    const record = (type: StageEvent['type']) => (data?: any) => {
      events.current.push({ type, time: Date.now(), ...data });
    };
    const listeners = {
      onLoad: record('load'),
      onProgress: record('progress'),
      onPlaybackStateChange: record('state'),
      onEnd: record('end'),
      onError: record('error'),
      progressUpdateInterval: 100,
    };

    const stage: Stage = {
      events: events.current,
      mount: (props, options) => {
        events.current.length = 0;
        setState(({ id }) => ({
          ...hidden,
          ...options,
          id: id + 1,
          props: { ...listeners, ...props },
        }));
      },
      update: (props) =>
        setState((s) => ({ ...s, props: { ...s.props, ...props } })),
      unmount: () => setState((s) => ({ ...s, props: null })),
      play: () => video.current?.play(),
      pause: () => video.current?.pause(),
      stop: () => video.current?.stop(),
      seek: (seconds) => video.current?.seek(seconds),
      scrollAway: (distance = 1000) =>
        scroll.current?.scrollTo({ y: distance, animated: false }),
      scrollBack: () => scroll.current?.scrollTo({ y: 0, animated: false }),
      showExample: () => setShowsExample(true),
      checkPixels: async (name, points) => {
        const result = await post('/pixels', {
          name,
          scale: PixelRatio.get(),
          stage: { x: STAGE.x - MARKER.x, y: STAGE.y - MARKER.y },
          swatches: swatches.map(({ name: swatch }, index) => ({
            name: swatch,
            x: 30 + index * 20,
            y: 8,
          })),
          points,
        });
        if (!result.ok) {
          throw new Error(result.message);
        }
      },
    };

    const run = async () => {
      await post('/start', { scenarios: scenarios.map(({ name }) => name) });
      for (const { name, test } of scenarios) {
        let error: string | null = null;
        let isSkipped = false;
        await post('/scenario', { name });
        try {
          await test(stage);
        } catch (e: any) {
          error = `${e?.message ?? e}`;
          isSkipped = !!e?.isSkipped;
        }
        const recent = events.current
          .slice(-12)
          .map(
            (e) =>
              `${e.type}${
                e.currentTime != null ? ` ${e.currentTime.toFixed(2)}` : ''
              }`
          );
        await post('/result', { name, error, isSkipped, events: recent });
      }
      await post('/done', {});
    };
    run().catch((e) => post('/crash', { message: `${e?.stack ?? e}` }));
  }, []);

  if (showsExample) {
    return <App />;
  }
  return (
    <View style={styles.container}>
      <StatusBar hidden />
      <View style={styles.marker} />
      {swatches.map(({ name, color, opacity }, index) => (
        <View
          key={name}
          style={[
            styles.swatch,
            {
              left: MARKER.x + 22 + index * 20,
              backgroundColor: color,
              opacity,
            },
          ]}
        />
      ))}
      <ScrollView
        ref={scroll}
        style={styles.stage}
        removeClippedSubviews={state.removesHiddenViews}
      >
        <View style={styles.slot} collapsable={false}>
          {state.props && state.hasTwin && (
            <TransparentVideo
              key={`twin ${state.id}`}
              {...state.props}
              style={[styles.twin, state.size]}
            />
          )}
          {state.props && (
            <TransparentVideo
              key={state.id}
              ref={video}
              {...state.props}
              style={state.size}
            />
          )}
        </View>
        <View style={styles.filler} collapsable={false} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'white',
  },
  marker: {
    position: 'absolute',
    left: MARKER.x,
    top: MARKER.y,
    width: 16,
    height: 16,
    backgroundColor: '#00FFFF',
  },
  swatch: {
    position: 'absolute',
    top: MARKER.y,
    width: 16,
    height: 16,
  },
  stage: {
    position: 'absolute',
    left: STAGE.x,
    top: STAGE.y,
    width: 240,
    height: 240,
  },
  slot: {
    width: 240,
    height: 240,
  },
  twin: {
    position: 'absolute',
  },
  filler: {
    height: 2000,
  },
});
