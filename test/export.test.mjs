/* The exporter: the engine as ES modules behaves like the classic scripts. Run: node --test test/export.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FILES, exportAll, toModule } from '../tools/export-esm.mjs';

const dir = mkdtempSync(join(tmpdir(), 'smoke-on-the-water-'));
const files = exportAll();
for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
const load = (name) => import(pathToFileURL(join(dir, name)).href);
const all = Object.assign({}, ...(await Promise.all(FILES.map((f) => load(f + '.mjs')))));
test.after(() => rmSync(dir, { recursive: true, force: true }));

globalThis.window = globalThis;
const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
for (const f of FILES)
  vm.runInThisContext(readFileSync(join(src, f + '.js'), 'utf8'), { filename: f + '.js' });

test('every global is exported, once', () => {
  const names = [
    'SMOKE_EVENTS',
    'SMOKE_SHADERS',
    'SMOKE_THEMES',
    'SmokeEngine',
    'SmokeFluid',
    'SmokeSim',
  ];
  assert.deepEqual(Object.keys(all).sort(), names);
  for (const n of names) assert.deepEqual(Object.keys(all[n]), Object.keys(globalThis[n]), n);
  assert.deepEqual(all.SMOKE_SHADERS, globalThis.SMOKE_SHADERS);
  assert.deepEqual(all.SMOKE_THEMES, globalThis.SMOKE_THEMES);
});
test('each module imports what it uses, and nothing goes through window', () => {
  const engine = files['engine.mjs'];
  for (const n of ['SMOKE_SHADERS', 'SMOKE_THEMES', 'SmokeFluid', 'SmokeSim'])
    assert.match(engine, new RegExp('^import \\{ ' + n + ' \\} from', 'm'));
  for (const [name, text] of Object.entries(files))
    assert.doesNotMatch(text, /window\.S(MOKE_|moke)/, name);
  const bad = '(function () {\n  const a = window.SMOKE_THEMES;\n})();\n';
  assert.throws(() => toModule('bad', bad, { SMOKE_THEMES: 'themes' }), /reads window/);
});
test('the exported scene is the same scene', () => {
  const run = ({ SmokeSim, SMOKE_THEMES }, id) => {
    const s = SmokeSim.create(SMOKE_THEMES, { seed: 5 }),
      log = [];
    s.reset(id, 5);
    for (let i = 0; i < 600; i++) {
      const { steps, alpha } = s.advance(1 / 60);
      for (let k = 0; k < steps; k++) {
        const o = s.step(k);
        if (i % 20 === 0) log.push(JSON.stringify([o.sources, o.impulses, o.sparks]));
      }
      if (i % 20 === 0) log.push(JSON.stringify(s.frame(alpha).lights));
    }
    return log;
  };
  for (const id of ['ink', 'quench', 'shore'])
    assert.deepEqual(run(all, id), run(globalThis, id), id);
});
test('the exported engine has its entry points', () => {
  assert.equal(typeof all.SmokeEngine.create, 'function');
  assert.equal(all.SmokeEngine.governor(3, 3).tier, 3);
  const canvas = { getContext: () => null };
  assert.equal(all.SmokeEngine.create(canvas, {}), null, 'no WebGL 2, no engine');
});
