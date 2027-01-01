/* What the tests of the scene share: themes.js and sim.js loaded as the page loads them, and ways to run them */
const vm = require('vm'),
  fs = require('fs'),
  path = require('path');
globalThis.window = globalThis;
for (const f of ['themes.js', 'sim.js'])
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'), {
    filename: f,
  });
const T = SMOKE_THEMES,
  EV = SMOKE_EVENTS,
  { submerged, limiter, FLOOR, H, SPEEDS } = SmokeSim;
const make = (o) => SmokeSim.create(T, { seed: 1, ...o });
const wide = [1.333, 1.05, -0.45],
  tall = [0.68, 2.06, -0.88];

/* the themes that came with events of their own */
const NEW = ['dryice', 'incense', 'leviathan', 'quench', 'rings', 'thunder'];
const run = (id, size, seed, secs, each) => {
  const s = make();
  s.resize(...size);
  s.reset(id, seed);
  for (let i = 0; i < secs * 60; i++) each(s.step(), s, i);
  return s;
};

/* the clock of a theme whose ink comes in sets, with the scene running: tempo at every picture, and when each set started */
const pour = (speed, seed, secs, act, size) => {
  const at = [],
    tempo = [],
    hold = [],
    ink = [];
  let now = 0;
  const s = make({ onEvent: () => at.push(now) });
  if (size) s.resize(...size);
  s.S.speed = speed;
  s.reset('inkfall', seed);
  for (let i = 0; i < 60 * secs; i++) {
    now = i / 60;
    if (act) act(s, now);
    const n = s.advance(1 / 60).steps;
    let fed = 0;
    for (let k = 0; k < n; k++) fed += s.step(k).sources.filter((q) => q.rate > 0).length;
    tempo.push(s.tempo);
    hold.push(s.S.hold);
    ink.push(fed);
  }
  return { s, at, tempo, hold, ink };
};
const slowOnes = (tempo) => {
  const l = [];
  let a = -1;
  tempo.forEach((v, i) => {
    if (v < 0.35 && a < 0) a = i;
    if (v >= 0.35 && a >= 0) {
      l.push([a / 60, i / 60]);
      a = -1;
    }
  });
  return l;
};

/* The Eye, and a run as the engine does it */
const eye = (size, seed, speed, theme) => {
  const s = make({ manual: true });
  s.resize(...(size || wide));
  s.S.speed = speed || 'theme';
  s.reset(theme || 'eye', seed || 3);
  return s;
};
const run2 = (s, secs, f) => {
  for (let i = 0; i < secs * 60; i++) {
    const n = s.advance(1 / 60).steps;
    for (let k = 0; k < n; k++) {
      const o = s.step(k);
      if (f) f(o, i / 60);
    }
    s.frame(0.5);
  }
};
const points = (s) => s.S.em.filter((e) => e.role === 'wisp' && !e.gone);

module.exports = {
  T,
  EV,
  submerged,
  limiter,
  FLOOR,
  H,
  SPEEDS,
  make,
  wide,
  tall,
  NEW,
  run,
  pour,
  slowOnes,
  eye,
  run2,
  points,
};
