/* The page as text: no browser. Run: node --test test/page.test.cjs */
const test = require('node:test'),
  assert = require('node:assert'),
  vm = require('vm'),
  fs = require('fs'),
  path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replaceAll('\r\n', '\n');
globalThis.window = globalThis;
vm.runInThisContext(read('src/themes.js'), { filename: 'themes.js' });
const T = SMOKE_THEMES,
  page = read('src/page.js'),
  html = read('index.html');

test('all, in random order: any theme can start, every round has all of them, none comes twice running', () => {
  const next = page.match(/^ {2}const next = \(\) => \{\n[\s\S]*?^ {2}\};$/m)[0];
  assert.match(html, /<option value="wander">All, in random order<\/option>/);
  assert.match(page, /order = \[\];\s+go\(next\(\)\);/, 'choosing it goes to a random theme');
  assert.match(
    page,
    /Math\.floor\(Math\.random\(\) \* T\.length\)/,
    'a page that opens with it starts anywhere',
  );
  const make = new Function(
      'T',
      'at',
      'let order=[];' + next + ';return{step(){at=next();return at;}};',
    ),
    firsts = new Set();
  for (let k = 0; k < 400; k++) {
    const from = k % T.length,
      m = make(T, from);
    let last = from;
    const seen = new Set();
    for (let i = 0; i < T.length * 4; i++) {
      const n = m.step();
      assert.notEqual(n, last);
      assert.ok(n >= 0 && n < T.length);
      if (!i) firsts.add(n);
      seen.add(n);
      last = n;
    }
    assert.equal(seen.size, T.length);
  }
  assert.equal(firsts.size, T.length);
});
test('everything the script looks for is on the page', () => {
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  for (const [, id] of page.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.has(id), id);
});
test('nothing is fetched from elsewhere', () => {
  for (const f of [
    'index.html',
    'page.css',
    'src/page.js',
    'src/engine.js',
    'src/fluid.js',
    'src/sim.js',
    'src/themes.js',
    'src/shaders.js',
  ])
    assert.doesNotMatch(read(f), /https?:|@import|fetch\(|XMLHttpRequest|url\(['"]?\/\//, f);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'fonts', 'outfit.woff2')));
});
