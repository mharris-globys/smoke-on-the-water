/* The governor with made-up machines: cost(tier, frame) is what the GPU needs in ms, the display shows at the next multiple of 16.7 */
const test = require('node:test'),
  assert = require('node:assert'),
  fs = require('fs'),
  vm = require('vm'),
  path = require('path');
globalThis.window = globalThis;
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'engine.js'), 'utf8'), {
  filename: 'engine.js',
});
const run = (G, n, cost, timer, slot = 16.7) => {
  const log = [];
  let gpu = null;
  for (let i = 0; i < n; i++) {
    const c = cost(G.tier, i);
    gpu = gpu == null ? c : gpu * 0.9 + c * 0.1;
    G.feed(Math.max(slot, Math.ceil(c / slot - 1e-6) * slot), timer ? gpu : null);
    log.push(G.tier);
  }
  return log;
};
const turns = (l) => l.filter((t, i) => i && t !== l[i - 1]).length,
  fine = (t) => 8.5 + t * 1.2;
for (const timer of [true, false]) {
  const how = timer ? ' (GPU timer)' : ' (no timer)',
    G4 = () => SmokeEngine.governor(3, 3);
  test('shaders being built after the start or a new theme do not lower the picture' + how, () => {
    const G = G4(),
      build = (t, i) => (i < 150 && i % 4 === 0 ? 60 : fine(t));
    G.settle();
    assert.ok(run(G, 900, build, timer).every((t) => t === 3));
    G.settle(true);
    assert.ok(run(G, 900, build, timer).every((t) => t === 3));
  });
  test('after a disturbance it climbs back by itself, one step at a time' + how, () => {
    const G = G4();
    run(G, 600, fine, timer);
    const a = run(G, 700, (t, i) => fine(t) + (i % 3 ? 10 : 26), timer);
    assert.ok(a[a.length - 1] <= 1);
    const b = run(G, 60 * 45, fine, timer);
    assert.equal(b[b.length - 1], 3);
    for (let i = 1; i < b.length; i++) assert.ok(b[i] - b[i - 1] <= 1);
    assert.equal(turns(b), 3 - a[a.length - 1]);
  });
  test('a new theme brings it back sooner' + how, () => {
    const G = G4();
    run(G, 600, fine, timer);
    run(G, 700, (t) => fine(t) + 14, timer);
    G.settle(true);
    const b = run(G, 60 * 14, fine, timer);
    assert.equal(b[b.length - 1], 3);
  });
  test('a machine that is too slow finds its tier and does not pump' + how, () => {
    const G = G4(),
      l = run(G, 60 * 600, (t) => [9, 11, 13, 22][t], timer);
    assert.equal(l[l.length - 1], 2);
    assert.ok(turns(l.slice(3600)) <= 12, 'turns ' + turns(l.slice(3600)));
  });
  test('a display held at 30 keeps the picture' + how, () => {
    const G = G4(),
      l = run(G, 60 * 60, fine, timer, 33.35);
    assert.equal(l[l.length - 1], 3);
    assert.ok(G.held);
  });
}
test('above the tier it began with only with plenty of room', () => {
  const G = SmokeEngine.governor(3, 5);
  assert.ok(run(G, 6000, () => 11.5, true).every((t) => t === 3));
  const H = SmokeEngine.governor(3, 5);
  assert.equal(run(H, 6000, () => 5, true).pop(), 5);
});
