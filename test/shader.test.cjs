/* The shaders as text: nothing whose result GLSL leaves open. Run: node --test test/shader.test.cjs */
const test = require('node:test'),
  assert = require('node:assert'),
  vm = require('vm'),
  fs = require('fs'),
  path = require('path');
globalThis.window = globalThis;
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'shaders.js'), 'utf8'), {
  filename: 'shaders.js',
});
const list = Object.entries(SMOKE_SHADERS).filter(
  ([, v]) => typeof v === 'string' && v.includes('void main'),
);
/* what stands between the brackets of every call of f */
const calls = (s, f) => {
  const out = [];
  for (const m of s.matchAll(new RegExp('\\b' + f + '\\(', 'g'))) {
    let d = 1,
      i = m.index + m[0].length;
    const args = [''];
    for (; d; i++) {
      const c = s[i];
      if (c === '(') d++;
      if (c === ')') d--;
      if (!d) break;
      if (c === ',' && d === 1) args.push('');
      else args[args.length - 1] += c;
    }
    out.push(args.map((a) => a.trim()));
  }
  return out;
};

test('shaders: precision is declared for everything, in every one', () => {
  assert.ok(list.length > 40, 'found ' + list.length);
  for (const [k, s] of list) {
    assert.ok(s.startsWith('#version 300 es'), k);
    for (const p of ['float', 'int', 'sampler2D', 'sampler2DArray'])
      assert.ok(s.includes('precision highp ' + p + ';'), k + ' ' + p);
  }
});
test('shaders: sst instead of smoothstep, ang instead of atan', () => {
  for (const [k, s] of list) {
    assert.equal(calls(s, 'smoothstep').length, 0, k);
    assert.equal(calls(s, 'atan').length, 1, k);
  }
});
test('shaders: sparks and dust against a bright sky: never a dot of less than a pixel and a half, paler instead, and with a soft edge', () => {
  for (const k of ['VS_SPK', 'VS_GRAIN']) {
    const s = SMOKE_SHADERS[k],
      px = k === 'VS_SPK' ? 'uP.z' : 'uP.y';
    assert.ok(s.includes('rd=max(size,' + px + '*1.4)'), k + ' size');
    assert.ok(s.includes('kd=min(size*1.3/rd,1.)'), k + ' cover');
    assert.ok(/R=mix\(r,rd,uDay\)/.test(s), k + ' day only');
  }
  const f = SMOKE_SHADERS.FS_SPK;
  /* the night stays as it is, and what covers the sky falls off without an edge */
  assert.ok(f.includes('o=mix(o,b,uDay)'));
  assert.ok(f.includes('w=sst(9.,4.5,q)') && f.includes('exp(-q*.62)'));
  /* water or glowing is told by the mark of the drop, not by its colour */
  assert.ok(SMOKE_SHADERS.VS_SPK.includes('water=aQ.w>500.'));
});
test('shaders: smoke and dust agree on when a trail dissolves, and nothing counts as older than the age given to new ground', () => {
  for (const k of ['FS_SMOKE', 'FS_SMOKE3', 'VS_DUST'])
    if (SMOKE_SHADERS[k]) assert.ok(/old\(.*flo\(uNoise/.test(SMOKE_SHADERS[k]), k);
  const [, , to, f] = SMOKE_SHADERS.VS_DUST.match(/sst\((\d+\.\d*),(\d+\.\d*),g\+(\d*\.\d+)\*f\)/),
    cap = Number(SMOKE_SHADERS.FS_YOUNG.match(/vec4\(0\.,(\d+)\./)[1]);
  /* flo() is at most 2.4 either way */
  assert.ok(Number(to) + 2.4 * Number(f) < cap, to + ' ' + f + ' ' + cap);
  const fluid = fs.readFileSync(path.join(__dirname, '..', 'src', 'fluid.js'), 'utf8');
  assert.ok(fluid.includes('p.dust ? ' + cap + ' : 20'));
});
test('shaders: the base of a pow cannot be negative', () => {
  for (const [k, s] of list)
    for (const [base] of calls(s, 'pow'))
      assert.ok(
        /^max\(.*,(0\.|1e-5)\)$/.test(base) ||
          ['f', '1.-min(x/L,1.)', 'fz/.045', '1.-clamp(-dot(d,n),0.,1.)'].includes(base),
        k + ': pow(' + base,
      );
});
