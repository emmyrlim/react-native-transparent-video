/**
 * Runs the end-to-end tests: launches the app, which must be installed on the booted emulator or
 * simulator, serves it the remote videos, and checks what is on the screen when it asks to.
 *
 * Usage: node e2e/server.js <android|ios> [directory of the screenshots]
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { PNG } = require('pngjs');

const PORT = 8099;
const INACTIVITY_TIMEOUT = 120 * 1000;
const COLOR_TOLERANCE = 30;
const CHECK_TIMEOUT = 6000;

const platform = process.argv[2];
const outputDir = path.resolve(process.argv[3] || 'e2e-output');
fs.mkdirSync(outputDir, { recursive: true });

const run = (command, ...args) =>
  execFileSync(command, args, {
    maxBuffer: 100 * 1024 * 1024,
    timeout: 60000,
    // Keeps what the commands print out of the results. It is part of the error if they fail.
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ANDROID_APP = 'com.transparentvideoexample';
const IOS_APP = 'org.reactjs.native.example.TransparentVideoExample';

const devices = {
  android: {
    launch: () =>
      run('adb', 'shell', 'am', 'start', '-n', `${ANDROID_APP}/.MainActivity`),
    leave: () => run('adb', 'shell', 'input', 'keyevent', 'KEYCODE_HOME'),
    screenshot: () => run('adb', 'exec-out', 'screencap', '-p'),
    isRunning: () => {
      // `pidof` may be missing on old versions, where `ps` lists all the processes
      const pattern = `[c]${ANDROID_APP.slice(1)}`;
      const command = `pidof ${ANDROID_APP} || ps | grep '${pattern}' || true`;
      return run('adb', 'shell', command).toString().trim().length > 0;
    },
    // Tells which scenario the messages of the device's log are about
    log: (message) => run('adb', 'shell', `log -t E2E '${message}'`),
  },
  ios: {
    launch: () => run('xcrun', 'simctl', 'launch', 'booted', IOS_APP),
    leave: () =>
      run('xcrun', 'simctl', 'launch', 'booted', 'com.apple.Preferences'),
    screenshot: () => {
      const file = path.join(outputDir, '.screenshot.png');
      run('xcrun', 'simctl', 'io', 'booted', 'screenshot', '--type=png', file);
      return fs.readFileSync(file);
    },
    isRunning: () =>
      // The first column is the identifier of the process, or a dash
      run('xcrun', 'simctl', 'spawn', 'booted', 'launchctl', 'list')
        .toString()
        .split('\n')
        .some((line) => line.includes(IOS_APP) && /^\d/.test(line)),
  },
};
const device = devices[platform];
if (!device) {
  console.error('Usage: node e2e/server.js <android|ios> [output directory]');
  process.exit(2);
}

let shots = 0;
function save(name, data) {
  const number = String(++shots).padStart(2, '0');
  const file = `${number} ${name}`.replace(/[^a-z0-9.]+/gi, '-') + '.png';
  fs.writeFileSync(path.join(outputDir, file), data);
}

/** Average colour of the pixels around a point */
function colorAt(png, x, y) {
  const sum = [0, 0, 0];
  let n = 0;
  for (let j = Math.round(y) - 2; j <= Math.round(y) + 2; j++) {
    for (let i = Math.round(x) - 2; i <= Math.round(x) + 2; i++) {
      const offset = (j * png.width + i) * 4;
      sum.forEach((_, c) => (sum[c] += png.data[offset + c]));
      n++;
    }
  }
  return sum.map((value) => Math.round(value / n));
}

/** Top left corner of the cyan marker, or null if it is not on the screen */
function findMarker(png, scale) {
  const isCyan = (x, y) => {
    const o = (y * png.width + x) * 4;
    return png.data[o] < 150 && png.data[o + 1] > 230 && png.data[o + 2] > 230;
  };
  const size = Math.floor(10 * scale);
  for (let y = 0; y < png.height - size; y++) {
    for (let x = 0; x < Math.min(png.width, 40 * scale); x++) {
      if (isCyan(x, y) && isCyan(x + size, y) && isCyan(x, y + size)) {
        return { x, y };
      }
    }
  }
  return null;
}

function comparePixels(data, { scale, stage, swatches, points }) {
  const png = PNG.sync.read(data);
  const marker = findMarker(png, scale);
  if (!marker) {
    return ['the marker is not on the screen'];
  }
  const at = (x, y) => colorAt(png, marker.x + x * scale, marker.y + y * scale);
  const expected = { background: at(stage.x + 100, stage.y - 20) };
  swatches.forEach(({ name, x, y }) => (expected[name] = at(x, y)));
  return points
    .map(({ x, y, is }) => {
      const color = at(stage.x + x, stage.y + y);
      const difference = Math.max(
        ...color.map((value, c) => Math.abs(value - expected[is][c]))
      );
      return difference <= COLOR_TOLERANCE
        ? null
        : `(${x}, ${y}) is rgb(${color}) instead of ${is}, rgb(${expected[is]})`;
    })
    .filter(Boolean);
}

async function checkPixels(request) {
  const start = Date.now();
  let problems;
  let data;
  do {
    data = device.screenshot();
    problems = comparePixels(data, request);
    if (problems.length === 0) {
      break;
    }
    await sleep(300);
  } while (Date.now() - start < CHECK_TIMEOUT);
  save(problems.length ? `FAILED ${request.name}` : request.name, data);
  return problems.length === 0
    ? { ok: true }
    : { ok: false, message: `${request.name}: ${problems.join('; ')}` };
}

/**
 * Checks that the layers of the example app are displayed, and that they move. They cover about
 * half of the screen, most of which is the fourth one: the first three only cover 3%.
 */
async function checkExample() {
  const first = device.screenshot();
  save('example app', first);
  await sleep(1000);
  const second = device.screenshot();
  save('example app, later', second);
  const a = PNG.sync.read(first);
  const b = PNG.sync.read(second);
  let total = 0;
  let covered = 0;
  let changed = 0;
  // Leaves out the status bar, and the controls at the bottom
  for (let y = Math.round(a.height * 0.1); y < a.height * 0.7; y += 4) {
    for (let x = 0; x < a.width; x += 4) {
      const o = (y * a.width + x) * 4;
      const differs = (values, reference) =>
        [0, 1, 2].some((c) => Math.abs(values[o + c] - reference(c)) > 16);
      const darkBlue = [0, 0, 139];
      total++;
      covered += differs(a.data, (c) => darkBlue[c]) ? 1 : 0;
      changed += differs(a.data, (c) => b.data[o + c]) ? 1 : 0;
    }
  }
  if (!device.isRunning()) {
    return { ok: false, message: 'the app is not running anymore' };
  }
  const summary =
    `videos cover ${Math.round((covered / total) * 100)}% of the screen, ` +
    `${Math.round((changed / total) * 100)}% changed in a second`;
  console.log(`      ${summary}`);
  return {
    ok: covered / total > 0.3 && changed / total > 0.005,
    message: summary,
  };
}

let expected = [];
const results = [];
let headers = [];
const requests = {};
let timer;

function finish(problem) {
  const skipped = results.filter(({ isSkipped }) => isSkipped);
  const failed = results.filter(({ error, isSkipped }) => error && !isSkipped);
  const missing = expected.filter(
    (name) => !results.some((result) => result.name === name)
  );
  if (problem) {
    console.log(`\n${problem}`);
    try {
      save('when it stopped', device.screenshot());
    } catch (e) {
      console.log(`Could not take a screenshot: ${e.message}`);
    }
  }
  console.log(
    `\n${platform}: ${
      results.length - failed.length - skipped.length
    } passed, ` +
      `${failed.length} failed, ${skipped.length} skipped, ` +
      `${missing.length} not run`
  );
  missing.forEach((name) => console.log(`  not run: ${name}`));
  const ok =
    !problem && results.length > 0 && !failed.length && !missing.length;
  process.exit(ok ? 0 : 1);
}

/** Notices right away that the app crashed, instead of waiting for the timeout */
function watchApp() {
  let misses = 0;
  setInterval(() => {
    if (!expected.length) {
      return;
    }
    try {
      misses = device.isRunning() ? 0 : misses + 1;
    } catch (e) {
      console.log(`Could not tell whether the app is running: ${e.message}`);
    }
    if (misses >= 2) {
      finish('The app is not running anymore, it must have crashed');
    }
  }, 3000);
}

function keepAlive() {
  clearTimeout(timer);
  timer = setTimeout(
    () => finish('The app stopped responding, it may have crashed'),
    INACTIVITY_TIMEOUT
  );
}

const handlers = {
  '/start': ({ scenarios }) => {
    if (expected.length) {
      setImmediate(() => finish('The app was restarted, it must have crashed'));
    }
    expected = scenarios;
  },
  '/scenario': ({ name }) => device.log?.(name),
  '/result': (result) => {
    results.push(result);
    if (result.isSkipped) {
      console.log(`skip  ${result.name}\n      ${result.error}`);
      return;
    }
    console.log(`${result.error ? 'FAIL' : 'pass'}  ${result.name}`);
    if (result.error) {
      console.log(`      ${result.error}`);
      console.log(`      last events: ${result.events.join(', ')}`);
    }
  },
  '/pixels': checkPixels,
  '/example': checkExample,
  '/background': () => {
    // Once the response is sent
    setTimeout(async () => {
      device.leave();
      await sleep(3000);
      device.launch();
    }, 300);
  },
  '/headers': () => ({ headers }),
  '/requests': ({ path: url }) => ({ count: requests[url] || 0 }),
  '/crash': ({ message }) => setImmediate(() => finish(message)),
  '/done': () => setImmediate(() => finish()),
};

/** Videos that are slow to come. Some are not there, or not videos, the first time. */
function serveCached({ url }, response) {
  const isFirst = requests[url] === 1;
  setTimeout(() => {
    if (isFirst && url.includes('/missing-')) {
      response.writeHead(404).end();
    } else if (isFirst && url.includes('/broken-')) {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<html><body>Log in to use this network</body></html>');
    } else {
      const video = fs.readFileSync(path.join(__dirname, 'videos/pattern.mp4'));
      response.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': video.length,
      });
      response.end(video);
    }
  }, 700);
}

const server = http.createServer((request, response) => {
  if (request.method === 'GET' || request.method === 'HEAD') {
    console.log(
      `      ${request.method} ${request.url} ${request.headers.range || ''}`
    );
    requests[request.url] = (requests[request.url] || 0) + 1;
    if (request.url.startsWith('/cached/')) {
      serveCached(request, response);
      return;
    }
    if (request.url !== '/Pattern.mp4') {
      response.writeHead(404).end();
      return;
    }
    if (request.headers['x-test']) {
      headers.push(request.headers['x-test']);
    }
    const video = fs.readFileSync(path.join(__dirname, 'videos/pattern.mp4'));
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    const end = Math.min(
      range && range[2] ? Number(range[2]) : Infinity,
      video.length - 1
    );
    response.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      ...(range && {
        'Content-Range': `bytes ${start}-${end}/${video.length}`,
      }),
    });
    response.end(
      request.method === 'HEAD' ? undefined : video.slice(start, end + 1)
    );
    return;
  }
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', async () => {
    keepAlive();
    let result;
    try {
      result = await handlers[request.url](JSON.parse(body || '{}'));
    } catch (e) {
      console.log(`Could not handle ${request.url}: ${e.stack}`);
      result = { ok: false, message: e.message };
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(result || {}));
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    keepAlive();
    device.launch();
    watchApp();
  });
}
module.exports = { comparePixels };
