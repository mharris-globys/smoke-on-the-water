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
test('shaders: the base of a pow cannot be negative', () => {
  for (const [k, s] of list)
    for (const [base] of calls(s, 'pow'))
      assert.ok(
        /^max\(.*,(0\.|1e-5)\)$/.test(base) ||
          ['f', '1.-min(x/L,1.)', 'fz/.045', '1.-clamp(-dot(d,n),0.,1.)'].includes(base),
        k + ': pow(' + base,
      );
});
