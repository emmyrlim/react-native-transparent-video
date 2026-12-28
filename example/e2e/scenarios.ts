import { AppState, Platform } from 'react-native';
import type { TransparentVideoProps } from 'react-native-transparent-video';

const SERVER = 'http://localhost:8099';

// 3 seconds, 240x160, no sound. Red, then green, then blue, for a second each, with a dark band in
// the bottom quarter. The left third is opaque, the middle one half transparent, the right one
// transparent. It has a key frame at the start of each colour.
const pattern = require('./videos/pattern.mp4');
// The same, but its first frame is its only key frame
const patternWithOneKeyFrame = require('./videos/one-key-frame.mp4');
// 2 seconds, 160x160, opaque magenta. Its sound track is longer than its picture.
const magenta = require('./videos/magenta.mp4');
// A video of the example app, 1100x2190, and the same one at half its size, without sound
const example = require('../assets/videos/1.mp4');
const exampleAtHalfSize = require('./videos/example-half-size.mp4');

export type StageEvent = {
  type: 'load' | 'progress' | 'end' | 'error';
  time: number;
  currentTime?: number;
  duration?: number;
  naturalSize?: { width: number; height: number };
  error?: string;
};

type Point = { x: number; y: number; is: string };

export type Stage = {
  events: StageEvent[];
  mount: (
    props: TransparentVideoProps,
    size?: { width: number; height: number }
  ) => void;
  update: (props: Partial<TransparentVideoProps>) => void;
  unmount: () => void;
  seek: (seconds: number) => void;
  scrollAway: () => void;
  scrollBack: () => void;
  showExample: () => void;
  checkPixels: (name: string, points: Point[]) => Promise<void>;
};

export async function post(path: string, body: object): Promise<any> {
  const response = await fetch(SERVER + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return response.json();
}

/** Thrown by the scenarios that the device cannot run */
export class Skipped extends Error {
  isSkipped = true;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(() => resolve(), ms));

function check(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

async function until(
  what: string,
  condition: () => boolean,
  timeout = 15000
): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    check(Date.now() - start < timeout, `Timed out waiting for ${what}`);
    await sleep(30);
  }
}

const count = (stage: Stage, type: StageEvent['type']) =>
  stage.events.filter((event) => event.type === type).length;

const progress = (stage: Stage) =>
  stage.events.filter((event) => event.type === 'progress');

const position = (stage: Stage) => {
  const all = progress(stage);
  return all.length ? all[all.length - 1]!.currentTime! : -1;
};

const clear = (stage: Stage) => {
  stage.events.length = 0;
};

const loaded = (stage: Stage) =>
  until('onLoad', () => {
    const error = stage.events.find((event) => event.type === 'error');
    check(!error, `Unexpected onError: ${error?.error}`);
    return count(stage, 'load') > 0;
  });

/** The pixels of the pattern video, when it is displayed at its natural size */
const patternIn = (color: 'red' | 'green' | 'blue'): Point[] => [
  { x: 40, y: 60, is: color },
  { x: 120, y: 60, is: `half ${color}` },
  { x: 200, y: 60, is: 'background' },
  { x: 40, y: 145, is: 'band' },
  { x: 120, y: 145, is: 'half band' },
  { x: 200, y: 145, is: 'background' },
];

const nothing: Point[] = [40, 120, 200].map((x) => ({
  x,
  y: 60,
  is: 'background',
}));

/** Mounts the pattern video, for each scenario not to depend on the previous one */
async function open(stage: Stage, props: Partial<TransparentVideoProps> = {}) {
  stage.mount({ source: pattern, ...props });
  await loaded(stage);
}

async function openEnded(stage: Stage) {
  await open(stage, { loop: false, rate: 2 });
  await until('onEnd', () => count(stage, 'end') === 1);
  stage.update({ rate: 1 });
}

async function openPausedAt(stage: Stage, seconds: number) {
  await open(stage, { paused: true });
  stage.seek(seconds);
}

async function detachAndAttach(stage: Stage) {
  stage.scrollAway();
  await sleep(800);
  stage.scrollBack();
  await sleep(300);
}

async function sendToBackground() {
  let wasInBackground = false;
  let isBack = false;
  const subscription: any = AppState.addEventListener('change', (state) => {
    if (state === 'background') {
      wasInBackground = true;
    } else if (state === 'active' && wasInBackground) {
      isBack = true;
    }
  });
  await post('/background', {});
  await until('the app to come back', () => isBack, 60000);
  subscription?.remove?.();
}

let canPlayExample = true;

export const scenarios: {
  name: string;
  test: (stage: Stage) => Promise<void>;
}[] = [
  {
    name: 'shows the first frame of a video that is loaded paused',
    test: async (stage) => {
      await open(stage, { paused: true });
      const { duration, naturalSize } = stage.events.find(
        (event) => event.type === 'load'
      )!;
      check(Math.abs(duration! - 3) < 0.1, `duration is ${duration}`);
      check(
        naturalSize!.width === 240 && naturalSize!.height === 160,
        `naturalSize is ${JSON.stringify(naturalSize)}`
      );
      await stage.checkPixels('first frame', patternIn('red'));
      check(position(stage) < 0.1, `it plays, at ${position(stage)}`);
    },
  },
  {
    name: 'plays at normal speed, then pauses',
    test: async (stage) => {
      await open(stage);
      await until('progress', () => position(stage) > 2);
      const all = progress(stage).filter((event) => event.currentTime! > 0.3);
      const first = all[0]!;
      const last = all[all.length - 1]!;
      const speed =
        (last.currentTime! - first.currentTime!) /
        ((last.time - first.time) / 1000);
      check(speed > 0.7 && speed < 1.3, `speed is ${speed.toFixed(2)}`);

      stage.update({ paused: true });
      await sleep(500);
      const before = position(stage);
      clear(stage);
      await sleep(1000);
      const after = position(stage);
      check(
        after === -1 || Math.abs(after - before) < 0.1,
        `it went from ${before} to ${after}`
      );
    },
  },
  {
    name: 'seeks while paused',
    test: async (stage) => {
      await openPausedAt(stage, 1.5);
      await stage.checkPixels('seek to 1.5', patternIn('green'));
      stage.seek(2.5);
      await stage.checkPixels('seek to 2.5', patternIn('blue'));
      stage.seek(0.2);
      await stage.checkPixels('seek to 0.2', patternIn('red'));
    },
  },
  {
    name: 'seeks between key frames, where the platform can',
    test: async (stage) => {
      await open(stage, { source: patternWithOneKeyFrame, paused: true });
      stage.seek(1.5);
      const isExact = Platform.OS === 'ios' || Platform.Version >= 26;
      await stage.checkPixels(
        'between key frames',
        patternIn(isExact ? 'green' : 'red')
      );
    },
  },
  {
    name: 'loops without ending, at double speed',
    test: async (stage) => {
      await open(stage, { rate: 2 });
      const wraps = () =>
        progress(stage).filter(
          (event, index, all) =>
            index > 0 && event.currentTime! < all[index - 1]!.currentTime! - 1
        ).length;
      await until('two loops', () => wraps() >= 2);
      check(count(stage, 'end') === 0, 'onEnd was called');

      // Measured on the last uninterrupted stretch that is long enough
      const stretches: StageEvent[][] = [[]];
      for (const event of progress(stage)) {
        const current = stretches[stretches.length - 1]!;
        const previous = current[current.length - 1];
        if (previous && event.currentTime! < previous.currentTime!) {
          stretches.push([event]);
        } else {
          current.push(event);
        }
      }
      const speeds = stretches
        .map((all) => ({ first: all[1], last: all[all.length - 1] }))
        .filter(
          ({ first, last }) =>
            first && last && last.currentTime! - first.currentTime! > 1.5
        )
        .map(
          ({ first, last }) =>
            (last!.currentTime! - first!.currentTime!) /
            ((last!.time - first!.time) / 1000)
        );
      const speed = speeds[speeds.length - 1] ?? 0;
      check(speed > 1.5 && speed < 2.5, `speed is ${speed.toFixed(2)}`);
    },
  },
  {
    name: 'ends once and stays on its last frame',
    test: async (stage) => {
      await openEnded(stage);
      await stage.checkPixels('ended', patternIn('blue'));
      await sleep(1000);
      check(count(stage, 'end') === 1, `onEnd: ${count(stage, 'end')} times`);
    },
  },
  {
    name: 'shows its last frame again when it is attached back',
    test: async (stage) => {
      await openEnded(stage);
      clear(stage);
      await detachAndAttach(stage);
      await stage.checkPixels('ended, attached back', patternIn('blue'));
      await sleep(800);
      check(count(stage, 'end') === 0, 'onEnd was called again');
    },
  },
  {
    name: 'starts over when it is sought after it ended',
    test: async (stage) => {
      await openEnded(stage);
      clear(stage);
      stage.seek(0);
      await until('progress', () =>
        progress(stage).some(
          ({ currentTime }) => currentTime! > 0.2 && currentTime! < 1.5
        )
      );
      await until('onEnd', () => count(stage, 'end') === 1);
    },
  },
  {
    name: 'shows its current frame again when it is attached back paused',
    test: async (stage) => {
      await openPausedAt(stage, 1.5);
      await stage.checkPixels('paused', patternIn('green'));
      await detachAndAttach(stage);
      await stage.checkPixels('paused, attached back', patternIn('green'));

      clear(stage);
      stage.update({ paused: false });
      await until('progress', () => position(stage) > 0);
      // From the key frame before it, on old versions of Android
      const first = progress(stage)[0]!.currentTime!;
      check(first > 0.9, `it resumed from ${first}`);
    },
  },
  {
    name: 'starts over when loop is enabled after it ended',
    test: async (stage) => {
      await openEnded(stage);
      clear(stage);
      stage.update({ loop: true });
      await until('progress', () =>
        progress(stage).some(
          ({ currentTime }) => currentTime! > 0.2 && currentTime! < 1.5
        )
      );
    },
  },
  {
    name: 'starts over when loop is enabled while paused, once resumed',
    test: async (stage) => {
      await openEnded(stage);
      stage.update({ paused: true });
      await sleep(200);
      stage.update({ loop: true });
      await sleep(300);
      clear(stage);
      stage.update({ paused: false });
      await until('progress', () =>
        progress(stage).some(
          ({ currentTime }) => currentTime! > 0.2 && currentTime! < 1.5
        )
      );
    },
  },
  {
    name: 'keeps playing after it is detached and attached back',
    test: async (stage) => {
      await open(stage);
      await detachAndAttach(stage);
      clear(stage);
      await until('progress', () => progress(stage).length > 5);
      stage.update({ paused: true });
      stage.seek(1.5);
      await stage.checkPixels('attached back playing', patternIn('green'));
    },
  },
  {
    name: 'comes back from the background paused',
    test: async (stage) => {
      await openPausedAt(stage, 1.5);
      await stage.checkPixels('before the background', patternIn('green'));
      await sendToBackground();
      clear(stage);
      await stage.checkPixels('back, paused', patternIn('green'));
      await sleep(500);
      const times = progress(stage).map(({ currentTime }) => currentTime!);
      check(
        times.length === 0 || Math.max(...times) - Math.min(...times) < 0.1,
        `it plays, at ${position(stage)}`
      );
    },
  },
  {
    name: 'comes back from the background playing',
    test: async (stage) => {
      await open(stage);
      await sleep(500);
      await sendToBackground();
      clear(stage);
      await until('progress', () => progress(stage).length > 5);
      stage.update({ paused: true });
      stage.seek(2.5);
      await stage.checkPixels('back, playing', patternIn('blue'));
    },
  },
  {
    name: 'clears the view when its source is removed',
    test: async (stage) => {
      await open(stage, { paused: true });
      await stage.checkPixels('before it is removed', patternIn('red'));
      stage.update({ source: undefined });
      await stage.checkPixels('no source', nothing);
    },
  },
  {
    name: 'loads another source, of another size, with sound',
    test: async (stage) => {
      await open(stage, { paused: true });
      clear(stage);
      stage.update({ source: magenta, loop: false, muted: true });
      await loaded(stage);
      const { naturalSize } = stage.events.find(
        (event) => event.type === 'load'
      )!;
      check(
        naturalSize!.width === 160 && naturalSize!.height === 160,
        `naturalSize is ${JSON.stringify(naturalSize)}`
      );
      // A square, centered in the view
      const square: Point[] = [
        { x: 20, y: 80, is: 'background' },
        { x: 60, y: 80, is: 'magenta' },
        { x: 180, y: 80, is: 'magenta' },
        { x: 220, y: 80, is: 'background' },
      ];
      await stage.checkPixels('magenta', square);

      stage.update({ paused: false, muted: false, volume: 0.5 });
      await until('onEnd', () => count(stage, 'end') === 1);
      await stage.checkPixels('magenta, ended', square);
      await detachAndAttach(stage);
      await stage.checkPixels('magenta, ended, attached back', square);
    },
  },
  {
    name: 'reports a video that does not exist, then recovers',
    test: async (stage) => {
      stage.mount({ source: { uri: `${SERVER}/missing.mp4` } });
      // Old versions of Android try again several times
      await until('onError', () => count(stage, 'error') > 0, 90000);
      const { error } = stage.events.find((event) => event.type === 'error')!;
      check(!!error, 'the error has no description');
      await sleep(1000);
      check(count(stage, 'error') === 1, 'onError was called several times');
      check(count(stage, 'load') === 0, 'onLoad was called');

      clear(stage);
      stage.update({ source: pattern, paused: true });
      await loaded(stage);
      await stage.checkPixels('recovered', patternIn('red'));
    },
  },
  {
    name: 'plays a remote video, with headers',
    test: async (stage) => {
      stage.mount({
        source: {
          uri: `${SERVER}/Pattern.mp4`,
          headers: { 'X-Test': 'transparent' },
        },
        paused: true,
      });
      stage.seek(1.5);
      await loaded(stage);
      await stage.checkPixels('remote, sought early', patternIn('green'));
      const { headers } = await post('/headers', {});
      check(
        headers.includes('transparent'),
        `the header was not received, got ${JSON.stringify(headers)}`
      );
    },
  },
  {
    name: 'fits the video into the view',
    test: async (stage) => {
      const size = { width: 200, height: 200 };
      stage.mount({ source: pattern, paused: true }, size);
      await loaded(stage);
      // The video is 200x133
      await stage.checkPixels('contain', [
        { x: 58, y: 100, is: 'red' },
        { x: 100, y: 100, is: 'half red' },
        { x: 58, y: 12, is: 'background' },
        { x: 58, y: 150, is: 'band' },
        { x: 58, y: 188, is: 'background' },
      ]);
      // The video is 300x200, 50 are cropped on each side
      stage.update({ resizeMode: 'cover' });
      await stage.checkPixels('cover', [
        { x: 40, y: 12, is: 'red' },
        { x: 58, y: 12, is: 'half red' },
        { x: 142, y: 100, is: 'half red' },
        { x: 160, y: 100, is: 'background' },
        { x: 40, y: 188, is: 'band' },
      ]);
      stage.update({ resizeMode: 'stretch' });
      await stage.checkPixels('stretch', [
        { x: 58, y: 12, is: 'red' },
        { x: 100, y: 12, is: 'half red' },
        { x: 142, y: 100, is: 'background' },
        { x: 58, y: 188, is: 'band' },
      ]);
    },
  },
  {
    name: 'survives being mounted and unmounted quickly',
    test: async (stage) => {
      for (let i = 0; i < 12; i++) {
        stage.mount({ source: i % 2 ? pattern : magenta });
        await sleep(i * 25);
        stage.unmount();
        await sleep(20);
      }
      stage.mount({ source: pattern, paused: true });
      await loaded(stage);
      await stage.checkPixels('mounted again', patternIn('red'));
      stage.unmount();
      await stage.checkPixels('unmounted', nothing);
    },
  },
  {
    name: 'plays a video of the example app at half its size',
    test: async (stage) => {
      await open(stage, { source: exampleAtHalfSize });
      await until('progress', () => position(stage) > 0.5);
      check(count(stage, 'error') === 0, 'onError was called');
    },
  },
  {
    name: 'plays a video of the example app, or reports that it cannot',
    test: async (stage) => {
      stage.mount({ source: example });
      await until(
        'progress or onError',
        () => position(stage) > 0.5 || count(stage, 'error') > 0
      );
      const error = stage.events.find((event) => event.type === 'error')?.error;
      if (error) {
        canPlayExample = false;
        await sleep(1000);
        check(count(stage, 'error') === 1, 'onError was called several times');
        throw new Skipped(`the device cannot decode it, ${error}`);
      }
    },
  },
  {
    name: 'runs the example app',
    test: async (stage) => {
      if (!canPlayExample) {
        throw new Skipped('the device cannot decode its videos');
      }
      stage.showExample();
      // Emulators take a while to decode six large videos: the layers appear one after the other
      const start = Date.now();
      let first;
      do {
        await sleep(3000);
        first = await post('/example', {});
      } while (!first.ok && Date.now() - start < 90000);
      check(first.ok, first.message);
      // Leaves it the time to run out of something, it once crashed after 5 seconds
      await sleep(12000);
      const second = await post('/example', {});
      check(second.ok, `later, ${second.message}`);
    },
  },
];
