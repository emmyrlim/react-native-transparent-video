#!/usr/bin/env node
/**
 * Converts animated pictures with transparency (GIF, APNG, WebM, MOV, series of PNG) to the videos
 * this library plays, which hold the picture in their top half and its opacity in the bottom one.
 *
 * Requires ffmpeg to be installed.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const USAGE = `Usage: convert-transparent-video <input> [output.mp4] [options]

Converts an animated picture with transparency to a video for react-native-transparent-video.
The input is a GIF, an APNG, a WebM or a MOV, or a series of pictures, such as frames/%03d.png.
The output has the name of the input by default. Sound is left out.

Options:
  --width <pixels>    Width of the video, that of the input by default. The height follows.
  --fps <number>      Frames per second. Those of the input by default, or 30 for a series,
                      repeated as many times as needed to have at least 20.
  --quality <0-51>    Lower is better and heavier, 23 by default.
  --force             Replace the output if it exists.
  --help              Show this message.

Requires ffmpeg: https://ffmpeg.org/download.html`;

const DEFAULT_QUALITY = 23;
const DEFAULT_FPS = 30;
const MAX_FPS = 60;
// Android does not wait for the duration of the last frame before it loops or ends, which would
// be noticeable with less. Repeated frames take next to no space.
const MIN_FPS = 20;
// What the video decoders of most phones can take, on either side
const SAFE_SIZE = 1920;

class UserError extends Error {}

function parseArguments(args) {
  const options = { quality: DEFAULT_QUALITY };
  const files = [];
  const limits = {
    '--width': [2, 8192],
    '--fps': [1, MAX_FPS],
    '--quality': [0, 51],
  };
  for (let i = 0; i < args.length; i++) {
    const [name, inlineValue] = args[i].split(/[=](.*)/s);
    if (limits[name]) {
      const text = inlineValue !== undefined ? inlineValue : args[++i];
      const value = text ? Number(text) : NaN;
      const [min, max] = limits[name];
      if (!(value >= min && value <= max)) {
        throw new UserError(`${name} must be a number from ${min} to ${max}`);
      }
      options[name.slice(2)] = value;
    } else if (name === '--force' || name === '--help') {
      options[name.slice(2)] = true;
    } else if (args[i].startsWith('-')) {
      throw new UserError(`Unknown option: ${args[i]}. See --help for them.`);
    } else {
      files.push(args[i]);
    }
  }
  if (options.help) {
    return options;
  }
  if (files.length === 0 || files.length > 2) {
    throw new UserError(
      'Expected an input, and optionally an output. See --help for more.'
    );
  }
  const [input, output = defaultOutput(input)] = files;
  if (path.resolve(input) === path.resolve(output)) {
    throw new UserError('The output would replace the input, give it a name');
  }
  if (path.extname(output).toLowerCase() !== '.mp4') {
    throw new UserError('The output must be an .mp4 file');
  }
  return { ...options, input, output };
}

const isSeries = (input) => /%0?\d*d/.test(input);

function defaultOutput(input) {
  // The series frames/%03d.png becomes frames.mp4
  const isOnlyNumbers = /^%0?\d*d\.[^.]+$/.test(path.basename(input));
  if (isOnlyNumbers && path.dirname(input) !== '.') {
    return `${path.dirname(input)}.mp4`;
  }
  const name = path.parse(input).name.replace(/[-_ ]*%0?\d*d/, '');
  return path.join(path.dirname(input), `${name || 'video'}.mp4`);
}

const toNumber = (ratio) => {
  const [numerator, denominator = 1] = `${ratio}`.split('/').map(Number);
  return denominator ? numerator / denominator : 0;
};

/**
 * The frame rate to use for a picture. Those with frames of various durations have the rate that
 * suits all of them, up to 100 for a GIF, which would be a waste.
 */
function chooseFps({ r_frame_rate: base, avg_frame_rate: average }) {
  const fps = toNumber(base);
  if (!(fps > 0)) {
    return DEFAULT_FPS;
  }
  const isConstant = Math.abs(toNumber(average) - fps) < 0.01;
  const repeats = Math.ceil(MIN_FPS / fps);
  return Math.min(fps * repeats, isConstant ? MAX_FPS : DEFAULT_FPS);
}

/** Videos can only have even sizes, and so must each half have */
function chooseSize(stream, width = stream.width) {
  const even = (value) => Math.max(2, Math.round(value / 2) * 2);
  return {
    width: even(width),
    height: even((stream.height * width) / stream.width),
  };
}

function buildFilter({ fps, width, height }) {
  return [
    // Colours are multiplied by the opacity while they are mixed with the ones around, for those
    // of the transparent pixels, which can be anything, not to spill over the visible ones.
    // This is done in 16 bits, as dividing by the opacity afterwards amplifies rounding errors.
    `[0:v]fps=${fps},format=gbrap16le,premultiply=inplace=1,` +
      `scale=${width}:${height}:flags=lanczos,format=gbrap16le,` +
      'split=3[exact][around][alpha]',
    '[exact]unpremultiply=inplace=1,format=gbrp16le[exactColor]',
    // Extends the colours beyond the edges: the compression mixes neighbouring pixels too, which
    // makes a fringe around the picture otherwise
    '[around]gblur=sigma=2,unpremultiply=inplace=1,format=gbrp16le[aroundColor]',
    '[alpha]format=gbrap,alphaextract,format=gray,format=gbrp16le,split[mask][opacity]',
    '[aroundColor][exactColor][mask]maskedmerge[color]',
    '[color][opacity]vstack,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[out]',
  ].join(';');
}

function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error && result.error.code === 'ENOENT') {
    throw new UserError(
      `${command} was not found. Install ffmpeg: https://ffmpeg.org/download.html`
    );
  }
  if (result.error || result.status !== 0) {
    const reason = result.error ? result.error.message : result.stderr.trim();
    throw new UserError(`${command} failed:\n${reason}`);
  }
  return result.stdout;
}

function probe(inputArguments) {
  const output = run('ffprobe', [
    ...['-v', 'error', '-select_streams', 'v:0', '-of', 'json'],
    '-show_entries',
    'stream=codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate:stream_tags',
    ...inputArguments,
  ]);
  const stream = (JSON.parse(output).streams || [])[0];
  if (!stream || !stream.width || !stream.height) {
    throw new UserError(
      'There is no picture that ffmpeg can read in this file. ' +
        'Many versions of ffmpeg cannot read animated WebP: convert it to an APNG first.'
    );
  }
  return stream;
}

function convert({ input, output, width, fps, quality, force }) {
  if (!isSeries(input) && !fs.existsSync(input)) {
    throw new UserError(`${input} does not exist`);
  }
  if (fs.existsSync(output) && !force) {
    throw new UserError(`${output} already exists, use --force to replace it`);
  }

  // For names that start with a dash or look like urls not to mean something else to ffmpeg
  const file = (name) => `file:${name}`;
  let inputArguments = isSeries(input)
    ? ['-framerate', `${fps || DEFAULT_FPS}`, '-i', file(input)]
    : ['-i', file(input)];
  const stream = probe(inputArguments);
  const decoder = { vp8: 'libvpx', vp9: 'libvpx-vp9' }[stream.codec_name];
  const tags = stream.tags || {};
  const hasHiddenAlpha =
    !!decoder && (tags.alpha_mode || tags.ALPHA_MODE) === '1';
  if (hasHiddenAlpha) {
    // The default decoders of these formats ignore transparency
    inputArguments = ['-c:v', decoder, ...inputArguments];
  }
  if (
    !hasHiddenAlpha &&
    !/^(yuva|gbrap|rgba|bgra|argb|abgr|ya|pal8)/.test(stream.pix_fmt || '')
  ) {
    console.warn(`Warning: ffmpeg finds no transparency in ${input}`);
  }

  const size = chooseSize(stream, width);
  // For a series, the frame rate that was asked for is the one of the input
  const chosenFps = fps && !isSeries(input) ? fps : chooseFps(stream);
  if (size.width > SAFE_SIZE || size.height * 2 > SAFE_SIZE) {
    const scale = SAFE_SIZE / Math.max(size.width, size.height * 2);
    const safeWidth = Math.floor((size.width * scale) / 2) * 2;
    console.warn(
      `Warning: at ${size.width}x${size.height}, some phones may not be able to play it. ` +
        `Use --width ${safeWidth} or less to be safe.`
    );
  }

  // Written under another name first, not to leave a broken video if it fails
  const temporary = path.join(
    path.dirname(output),
    `.${path.basename(output, path.extname(output))}-${process.pid}.mp4`
  );
  try {
    run('ffmpeg', [
      ...['-v', 'error', '-nostdin', '-y'],
      ...inputArguments,
      ...['-filter_complex', buildFilter({ ...size, fps: chosenFps })],
      ...['-map', '[out]', '-an'],
      ...['-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'main'],
      ...['-crf', `${quality}`],
      // A key frame every 2 seconds, as old versions of Android can only seek to those
      ...['-g', `${Math.max(1, Math.round(chosenFps * 2))}`],
      ...['-colorspace', 'bt709', '-color_primaries', 'bt709'],
      ...['-color_trc', 'bt709', '-color_range', 'tv'],
      ...['-movflags', '+faststart'],
      file(temporary),
    ]);
    fs.renameSync(temporary, output);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  return { ...size, fps: chosenFps };
}

const describeSize = (bytes) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

function main() {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.help) {
      console.log(USAGE);
      return;
    }
    const { width, height, fps } = convert(options);
    const { input, output } = options;
    const from = isSeries(input)
      ? input
      : `${input} (${describeSize(fs.statSync(input).size)})`;
    console.log(
      `Converted ${from} to ${output} (${describeSize(
        fs.statSync(output).size
      )}, ${width}x${height}, ${Number(fps.toFixed(2))} fps)`
    );
  } catch (error) {
    if (!(error instanceof UserError)) {
      throw error;
    }
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}
module.exports = { parseArguments, chooseFps, chooseSize };
