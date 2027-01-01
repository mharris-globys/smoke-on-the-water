/* What the page remembers, with a stand-in for the browser and the engine. Run: node --test test/choices.test.cjs */
const test = require('node:test'),
  assert = require('node:assert'),
  vm = require('vm'),
  fs = require('fs'),
  path = require('path');
const text = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replaceAll('\r\n', '\n');
const html = text('index.html'),
  KEY = 'smoke-on-the-water';

class El {
  constructor() {
    this.options = [];
    this.on = {};
    this.style = {};
    this.dataset = {};
    this.hidden = false;
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  addEventListener(k, f) {
    (this.on[k] ||= []).push(f);
  }
  setAttribute() {}
  prepend() {}
  append(...l) {
    for (const o of l) this.options.push(o);
  }
  getBoundingClientRect() {
    return { top: 0, bottom: 0 };
  }
  get selectedOptions() {
    return this.options.filter((o) => o.value === this.value);
  }
}
/* the page opened once. store: what the browser holds, or a function that throws. Answers with what the engine was told and how the page stands when the loop starts */
const open = (store, { still = false } = {}) => {
  const els = {},
    seen = {};
  for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) els[id] = new El();
  for (const [, id, body] of html.matchAll(/<select id="([^"]+)">([\s\S]*?)<\/select>/g)) {
    for (const [, v, sel] of body.matchAll(/<option value="([^"]+)"( selected)?>/g)) {
      els[id].append({ value: v });
      if (sel || els[id].value == null) els[id].value = v;
    }
  }
  const S = { mode: 'normal', tempo: 1 };
  const engine = {
    sim: { S, events: () => [] },
    light: (v) => (seen.light = v),
    setQuality: (q) => (seen.quality = q),
    still: (v) => (seen.still = v),
    reset: (id) => (seen.theme = id),
    theme() {},
    start() {
      seen.start = { ...S };
    },
  };
  const c = {
    SmokeEngine: {
      create(canvas, o) {
        seen.told = o.reduceFlashing;
        S.reduce = !!o.reduceFlashing;
        S.forced = still;
        return engine;
      },
    },
    document: {
      getElementById: (i) => els[i],
      createElement: () => new El(),
      documentElement: new El(),
      body: new El(),
      addEventListener() {},
      hidden: false,
    },
    matchMedia: (q) => ({ matches: still && q.includes('reduced-motion'), addEventListener() {} }),
    MutationObserver: class {
      observe() {}
    },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval() {},
    addEventListener() {},
  };
  c.window = c;
  Object.defineProperty(c, 'localStorage', {
    get: () => {
      if (typeof store === 'function') store();
      return {
        getItem: (k) => store[k] ?? null,
        setItem: (k, v) => {
          store[k] = v;
        },
      };
    },
  });
  vm.createContext(c);
  for (const f of ['src/themes.js', 'src/page.js']) vm.runInContext(text(f), c, { filename: f });
  const pick = (id, v) => {
    els[id].value = v;
    if (els[id].onchange) els[id].onchange();
    for (const f of els[id].on.change || []) f();
  };
  return { els, seen, pick, S };
};
const kept = (store) => JSON.parse(store[KEY]);

test('reduce flashing is known before the engine is made, and off unless it was picked', () => {
  const store = {},
    first = open(store);
  assert.equal(first.seen.told, undefined, 'nothing kept: the default of the engine');
  assert.equal(first.seen.start.reduce, false);
  assert.deepEqual(store, {}, 'a visit alone writes nothing');
  first.pick('calmer', 'on');
  assert.deepEqual(kept(store), { calmer: 'on' });
  const again = open(store);
  assert.equal(again.seen.told, true);
  assert.equal(again.seen.start.reduce, true);
  assert.equal(again.els.calmer.value, 'on');
  again.pick('calmer', 'off');
  assert.equal(open(store).seen.told, false);
});
test('the other choices come back too, the event and freeze do not', () => {
  const store = {},
    a = open(store),
    want = {
      theme: 'aurora',
      pace: 'slow',
      qual: 'high',
      gnd: 'light',
      spk: 'off',
      lit: 'on',
      wat: '1.6',
    };
  for (const k in want) a.pick(k, want[k]);
  a.els.fr.onclick();
  a.els.tm.onclick();
  assert.deepEqual(kept(store), want);
  const { els, seen } = open(store);
  for (const k in want) assert.equal(els[k].value, want[k], k);
  assert.equal(seen.theme, 'aurora');
  assert.equal(seen.quality, 'high');
  assert.equal(seen.light, true);
  const { speed, sparks, lights, water, freeze, calm } = seen.start;
  assert.deepEqual(
    [speed, sparks, lights, water, !!freeze, !!calm],
    ['slow', 'off', 'on', 1.6, false, false],
  );
});
test('two open pages do not undo each other', () => {
  const store = {},
    a = open(store),
    b = open(store);
  a.pick('calmer', 'on');
  b.pick('qual', 'low');
  assert.deepEqual(kept(store), { calmer: 'on', qual: 'low' });
});
test('blocked storage and nonsense in it: the page opens as on a first visit', () => {
  const blocked = open(() => {
    throw new Error('SecurityError');
  });
  assert.equal(blocked.seen.start.reduce, false);
  blocked.pick('calmer', 'on');
  assert.equal(blocked.S.reduce, true, 'the switch works all the same');
  for (const bad of [
    '',
    '{',
    'null',
    '7',
    '"on"',
    '[]',
    '{"calmer":true,"qual":"best","gnd":null,"theme":"toString","wat":1}',
  ]) {
    const store = { [KEY]: bad },
      { seen, els, pick } = open(store);
    assert.equal(seen.told, undefined, bad);
    assert.deepEqual(
      [els.calmer.value, els.qual.value, els.gnd.value, els.theme.value, els.wat.value],
      ['off', 'auto', 'dark', 'wander', '1'],
      bad,
    );
    pick('calmer', 'on');
    assert.equal(open(store).seen.told, true, bad);
  }
});
test('reduced motion wins over what is kept and is not written back', () => {
  const store = { [KEY]: '{"calmer":"off"}' },
    { seen, els } = open(store, { still: true });
  assert.equal(seen.start.forced, true);
  assert.equal(seen.still, true);
  assert.equal(els.calmer.disabled, true);
  assert.equal(els.warn.hidden, true);
  assert.deepEqual(kept(store), { calmer: 'off' });
  const none = {};
  open(none, { still: true });
  assert.deepEqual(none, {});
});
