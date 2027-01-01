/* The scene without graphics: what is quick to check. The long runs are in scene.long.test.cjs */
const test = require('node:test'),
  assert = require('node:assert');
const {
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
} = require('./scene.cjs');

test('themes: every one has every field, in range, and a name of its own', () => {
  const keys = Object.keys(T[0].p).sort(),
    range = {
      lift: [-0.6, 0.6],
      weight: [-1.5, 1.5],
      confine: [0, 0.45],
      noise: [0, 0.1],
      drag: [0.8, 10],
      life: [0.5, 18],
      fray: [0, 6],
      veil: [0, 1],
      tear: [0, 0.2],
      detail: [0, 1],
      ext: [1, 6],
      contact: [0.2, 0.5],
      bloom: [0, 0.3],
      mirror: [0, 1],
      see: [0.05, 0.7],
    };
  assert.equal(new Set(T.map((t) => t.id)).size, T.length);
  assert.equal(new Set(T.map((t) => t.name)).size, T.length);
  for (const t of T) {
    assert.deepEqual(Object.keys(t.p).sort(), keys, t.id);
    for (const k in t.p)
      for (const v of [t.p[k]].flat()) assert.ok(Number.isFinite(v), t.id + '.' + k);
    for (const k in range)
      assert.ok(t.p[k] >= range[k][0] && t.p[k] <= range[k][1], t.id + '.' + k + ' ' + t.p[k]);
    assert.equal(t.p.matrix.length, 9);
    for (const d of t.p.delay) assert.ok(d >= 0 && d <= 0.5);
    assert.ok(t.slow >= FLOOR && t.peak > t.slow);
    assert.ok(t.name && t.note && t.key && t.cast);
    assert.ok(SPEEDS[t.speed] || t.speed === 'vary', t.id + ' speed');
    const can = make().events(t.id);
    for (const k in t.w) assert.ok(EV[k] && can.includes(k), t.id + ' event ' + k);
  }
});

test('fifteen seconds of every theme: finite, nothing given off under water, at most 32 sources and 8 lights', () => {
  for (const t of T) {
    const s = make();
    s.reset(t.id, 11);
    let fed = 0;
    for (let i = 0; i < 900; i++) {
      const o = s.step();
      assert.ok(o.sources.length <= 32, t.id);
      for (const q of o.sources) {
        assert.ok(
          [q.x, q.y, q.px, q.py, q.vx, q.vy, q.r, q.rate, q.heat].every(Number.isFinite),
          t.id,
        );
        if (q.rate > 0) {
          assert.ok(q.y >= 0, t.id);
          fed++;
        }
      }
      fed += o.threads.count + o.pops.length;
      if (i % 10 === 0) {
        const f = s.frame(0.5);
        assert.ok(f.lights.length <= 8, t.id);
        for (const l of f.lights) assert.ok([l.x, l.y, l.z, l.power].every(Number.isFinite), t.id);
      }
    }
    assert.ok(fed > 0, t.id + ' gave off no smoke');
  }
});

test('clock, varying: never under the floor, rare and gentle changes, steps add up to simulated time', () => {
  for (const t of T)
    if (t.clock !== 'set') {
      const s = make();
      s.S.speed = 'vary';
      s.reset(t.id, 3);
      let steps = 0,
        want = 0,
        last = s.tempo,
        most = 0,
        turns = [],
        dir = 0;
      for (let i = 0; i < 60 * 180; i++) {
        const a = s.advance(1 / 60);
        steps += a.steps;
        want += s.tempo / 60;
        assert.ok(a.steps <= 2 && a.alpha >= 0 && a.alpha <= 1);
        assert.ok(s.tempo >= FLOOR - 1e-9);
        const d = s.tempo - last;
        most = Math.max(most, Math.abs(d) * 60);
        if (Math.abs(d) > 1e-5 && Math.sign(d) !== dir) {
          dir = Math.sign(d);
          turns.push(i / 60);
        }
        last = s.tempo;
      }
      assert.ok(Math.abs(steps / 60 - want) < 0.03, 'time ' + steps / 60 + ' ' + want);
      assert.ok(turns.length / 3 <= 7.01, 'changes a minute ' + turns.length / 3);
      assert.ok(turns.length >= 8, 'it does vary');
      assert.ok(most <= ((t.peak - FLOOR) * 1.5) / 3 + 0.02, 'fastest change ' + most);
    }
});

/* tempo every ten seconds, as the first version of the clock gave it at its normal pace */
const FIRST = {
  ink: [0.8, 0.3705, 0.8, 0.3918, 0.8, 0.8, 0.4352, 0.8, 0.3433, 0.8, 0.4211, 0.8],
  echo: [1, 0.3175, 1, 0.3358, 1, 1, 0.4028, 1, 0.2942, 1, 0.3671, 1],
  comet: [1.1, 0.3175, 1.1, 0.3358, 1.1, 1.1, 0.4123, 1.1, 0.2942, 1.1, 0.3691, 1.1],
  vents: [1, 0.3387, 1, 0.3582, 1, 1, 0.4234, 1, 0.3138, 1, 0.3903, 1],
  breath: [1, 0.3599, 1, 0.3806, 1, 1, 0.4439, 1, 0.3335, 1, 0.4135, 1],
};
test('clock, varying: the same as the first version', () => {
  for (const id in FIRST) {
    const s = make();
    s.S.speed = 'vary';
    s.reset(id, 3);
    const l = [];
    for (let i = 0; i < 60 * 120; i++) {
      s.advance(1 / 60);
      if (i % 600 === 599) l.push(+s.tempo.toFixed(4));
    }
    assert.deepEqual(l, FIRST[id], id);
  }
});

test('clock: another speed, or a theme with another speed, takes about three seconds and is eased', () => {
  const ease = (s, act, to) => {
    for (let i = 0; i < 120; i++) s.advance(1 / 60);
    const from = s.tempo;
    act();
    let last = from,
      most = 0,
      len = 0;
    for (let i = 0; i < 60 * 6; i++) {
      s.advance(1 / 60);
      const d = Math.abs(s.tempo - last);
      if (d > 1e-6) len = (i + 1) / 60;
      most = Math.max(most, d * 60);
      if (i === 0) assert.ok(d < 0.002, 'starts gently');
      last = s.tempo;
    }
    assert.ok(Math.abs(s.tempo - to) < 1e-6, 'ends at ' + s.tempo);
    assert.ok(len > 2.5 && len < 3.5, 'takes ' + len);
    assert.ok(most <= (Math.abs(to - from) * 1.5) / 3 + 0.01);
  };
  const s = make();
  s.reset('ink', 1);
  ease(
    s,
    () => {
      s.S.speed = 'fast';
    },
    SPEEDS.fast,
  );
  ease(
    s,
    () => {
      s.S.speed = 'slow';
    },
    SPEEDS.slow,
  );
  ease(
    s,
    () => {
      s.S.speed = 'theme';
      s.setTheme('comet');
    },
    SPEEDS.fast,
  );
  ease(s, () => s.setTheme('vents'), SPEEDS.normal);
  s.S.speed = 'something old';
  s.advance(1 / 60);
  assert.equal(s.S.mode, 'normal');
  s.S.speed = 'fast';
  for (let i = 0; i < 600; i++) {
    const n = s.advance(1 / 60).steps;
    for (let k = 0; k < n; k++) s.step();
  }
  assert.ok(Math.abs(s.params.waveScale - 1 / SPEEDS.fast) < 1e-6, 'ripples follow the speed');
});

test('ink rise: no outside force. Everything that moves the air is ink coming out of the surface', () => {
  const can = make().events('ink');
  for (const k of ['gust', 'updraft', 'downdraft', 'vortex', 'ring', 'pass'])
    assert.ok(!can.includes(k), k);
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 8; seed++) {
      const s = make();
      s.resize(...size);
      s.reset('ink', seed);
      let swell = 0,
        longest = 0,
        most = 0;
      const age = new Map();
      for (let i = 0; i < 60 * 90; i++) {
        if (i % 1500 === 1499)
          s.play(['gust', 'sweep', 'middle', 'pairs'][Math.floor(i / 1500) % 4]);
        const o = s.step();
        most = Math.max(most, s.S.em.filter((e) => e.role === 'well').length);
        for (const q of o.sources) {
          assert.ok(
            q.rate > 0 && q.r <= 0.12 && q.y < 0.06 && q.swirl === 0,
            'force from outside: ' + JSON.stringify(q),
          );
          assert.ok(Math.abs(q.jet[0]) <= 0.13 * q.jet[1] + 1e-6 && q.jet[1] < 1.1, 'mostly up');
          age.set(q.id, (age.get(q.id) || 0) + H);
        }
        swell += o.impulses.length;
      }
      assert.ok(most <= 3, 'plumes at once ' + most);
      longest = Math.max(...age.values());
      assert.ok(longest > 4 && longest < 13.5, 'longest release ' + longest);
      assert.ok(
        [...age.values()].some((a) => a < 0.7),
        'single drops',
      );
      assert.ok(swell > 60, 'it swells the water');
    }
  const s = make();
  s.reset('ink', 1);
  for (let i = 0; i < 60; i++) s.step();
  s.stir(0.2, 0.5, 1, 0);
  assert.ok(
    s.step().sources.some((q) => q.rate === 0 && q.vx === 1),
    'a viewer may stir',
  );
});

test('comet and echo: nothing given off under water, and it fades out and in', () => {
  for (const id of ['comet', 'echo']) {
    let dives = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const s = make();
      s.S.manual = true;
      s.reset(id, seed);
      const last = new Map();
      let was = false;
      for (let i = 0; i < 3600; i++) {
        if (i % 900 === 300) s.play('dive');
        const o = s.step(),
          e = s.S.em.find((q) => q.role === 'lead' || (q.role === 'comet' && !q.small));
        if (e && e.y < -e.r && !was) dives++;
        was = !!e && e.y < -e.r;
        const now = new Map(
          o.sources
            .filter((q) => s.S.em.some((e) => e.id === q.id && e.dry != null))
            .map((q) => [q.id, q.rate]),
        );
        if (i > 60)
          for (const k of new Set([...now.keys(), ...last.keys()]))
            assert.ok(Math.abs((now.get(k) || 0) - (last.get(k) || 0)) < 14, id + ' jump in smoke');
        for (const q of o.sources) {
          const e = s.S.em.find((e) => e.id === q.id && e.dry != null);
          if (e && q.y < e.r * 0.2)
            assert.ok(q.rate < 4, id + ' still smoking at the surface ' + q.rate);
        }
        last.clear();
        for (const [k, v] of now) last.set(k, v);
      }
    }
    assert.ok(dives > 6, id + ' dives ' + dives);
  }
});

test('clock: the same scene at 30, 60, 120 frames a second and at uneven ones', () => {
  const run = (gaps) => {
    const s = make();
    s.maxSteps = 4;
    s.reset('breath', 9);
    let t = 0,
      i = 0,
      n = 0,
      h = 0;
    while (t < 40) {
      const d = gaps[i++ % gaps.length];
      t += d;
      const a = s.advance(d);
      for (let k = 0; k < a.steps; k++) {
        const o = s.step();
        n++;
        if (n <= 1400)
          for (const q of o.sources)
            h = (h * 31 + Math.round(q.x * 1e5) + Math.round(q.y * 1e5)) | 0;
      }
    }
    return [n, h];
  };
  const a = run([1 / 60]);
  for (const g of [[1 / 30], [1 / 120], [0.011, 0.029, 0.017, 0.04]]) {
    const b = run(g);
    assert.ok(Math.abs(a[0] - b[0]) <= 4, 'steps ' + a[0] + ' ' + b[0]);
    assert.equal(a[1], b[1]);
  }
});

test('freeze stops, and lets go again', () => {
  const s = make();
  s.S.freeze = true;
  for (let i = 0; i < 120; i++) s.advance(1 / 60);
  assert.equal(s.tempo, 0);
  let n = 0;
  for (let i = 0; i < 60; i++) n += s.advance(1 / 60).steps;
  assert.equal(n, 0);
  s.S.freeze = false;
  for (let i = 0; i < 120; i++) s.advance(1 / 60);
  assert.ok(s.tempo >= FLOOR);
});

test('submerged volume: in and out again adds up to nothing', () => {
  let sum = 0,
    last = submerged(0.05, 0.3);
  for (let i = 1; i <= 400; i++) {
    const v = submerged(0.05, 0.3 * Math.cos((i / 400) * Math.PI * 2));
    sum += v - last;
    last = v;
  }
  assert.ok(Math.abs(sum) < 1e-15);
  assert.equal(submerged(0.05, 0.2), 0);
  assert.ok(Math.abs(submerged(0.05, -0.2) - (4 / 3) * Math.PI * 0.05 ** 3) < 1e-12);
});

test('a dive leaves a dent going in and a lift coming out', () => {
  let down = null;
  const s = make({
    onCross(e, d) {
      if (e.role === 'comet' && !e.small) down = d;
    },
  });
  s.reset('comet', 2);
  s.play('dive');
  let was = null,
    seen = { in: 0, out: 0 },
    near = 0;
  for (let i = 0; i < 60 * 40; i++) {
    const o = s.step(i);
    if (down !== null) {
      was = down;
      down = null;
      near = 9;
    }
    if (near-- > 0)
      for (const q of o.impulses)
        if (!q.z && Math.abs(q.strength) > 0.01) seen[was ? 'in' : 'out'] += q.strength;
  }
  assert.ok(seen.in > 0.02, 'in ' + seen.in);
  assert.ok(seen.out < -0.02, 'out ' + seen.out);
});

test('light limiter: at most one turn per 0.42 s whatever comes in', () => {
  for (const kind of ['noise', 'square', 'fast sine']) {
    const L = limiter(0.42);
    let last = 0,
      dir = 0,
      turns = [],
      top = 0;
    for (let i = 0; i < 60 * 60; i++) {
      const t = i / 60,
        v =
          kind === 'noise'
            ? Math.random() * 2
            : kind === 'square'
              ? Math.floor(t * 8) % 2
                ? 2
                : 0
              : 1 + Math.sin(t * 40),
        o = L.to(v, 1 / 60);
      top = Math.max(top, o);
      if (Math.abs(o - last) > 1e-6 && Math.sign(o - last) !== dir) {
        dir = Math.sign(o - last);
        turns.push(t);
      }
      last = o;
    }
    for (let i = 0; i < turns.length; i++)
      assert.ok(turns.filter((t) => t >= turns[i] && t < turns[i] + 1).length <= 3, kind);
    assert.ok(top > 0.3);
  }
});

test('flash guard: dims a flickering picture, leaves a calm one alone', () => {
  const s = make({ reduceFlashing: true }),
    c = new Float32Array(144);
  let g = 1;
  for (let i = 0; i < 300; i++) {
    c.fill(0.2);
    c[70] = Math.floor(i / 5) % 2 ? 0.6 : 0.1;
    s.flash(c, i / 60);
    s.advance(1 / 60);
    g = s.frame(0).gain;
  }
  assert.ok(g < 0.6, 'gain ' + g);
  s.reset('ink', 1);
  for (let i = 0; i < 300; i++) {
    c.fill(0.3 + 0.2 * Math.sin(i / 40));
    s.flash(c, i / 60);
    s.advance(1 / 60);
    g = s.frame(0).gain;
  }
  assert.equal(g, 1);
});

test('touch: every place answers, and a bubble under the finger pops', () => {
  for (const t of T) {
    const s = make();
    s.reset(t.id, 8);
    for (let i = 0; i < 200; i++) s.step();
    for (const p of [
      [0, 0.6],
      [0.4, 0.3],
      [0.1, -0.2],
      [-0.5, -0.4],
    ])
      assert.ok(s.tap(...p), t.id);
    s.stir(0.2, 0.5, 1, 0.2);
    s.stir(0.2, -0.2, 1, 0.2);
    s.flick(0.2, -0.2, 2.5);
    s.flick(0, 0.5, -2.5);
    for (let i = 0; i < 200; i++) s.step();
  }
  const s = make();
  s.reset('breath', 8);
  for (let i = 0; i < 300; i++) s.step();
  const b = s.S.bub.find((q) => q.state === 'free'),
    n = s.S.pops;
  assert.equal(s.tap(b.x, b.y), 'pop');
  for (let i = 0; i < 30; i++) s.step();
  assert.ok(s.S.pops > n);
});

test('new themes: only events of their own and those of the water', () => {
  for (const id of NEW)
    for (const k of make().events(id))
      assert.ok(!['gust', 'updraft', 'downdraft', 'vortex', 'ring'].includes(k), id + ' ' + k);
});

test('dry ice: smoke starts high or at the sides, and nothing ever pushes it up', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++)
      run('dryice', size, seed, 90, (o) => {
        for (const q of o.sources) {
          assert.ok(q.jet[1] <= 0, 'pushes up');
          if (q.rate > 0)
            assert.ok(
              q.py > size[1] || Math.abs(q.x) > size[0],
              'smoke from nowhere at ' + q.x + ', ' + q.y,
            );
        }
      });
});

test('incense: threads are straight up to a height that wanders and stays in the picture', () => {
  for (const size of [wide, tall]) {
    const s = make();
    s.resize(...size);
    s.reset('incense', 3);
    let lo = 9,
      hi = 0;
    for (let i = 0; i < 60 * 90; i++) {
      {
        const o = s.step(),
          d = o.threads.data;
        assert.ok(o.sources.every((q) => !q.rate) && o.threads.count <= 12);
        if (i > 300) assert.equal(o.threads.count, 2 * s.S.vents.length);
        for (let k = 0; k < o.threads.count; k++)
          assert.ok(
            d[9 * k + 4] < 0.003 && d[9 * k + 1] < 0.1 && Math.abs(d[9 * k] - d[9 * k + 2]) < 0.002,
            'a fine thread that does not jump',
          );
      }
      if (i > 300)
        for (const e of s.S.vents) {
          lo = Math.min(lo, e.b);
          hi = Math.max(hi, e.b);
          assert.ok(e.b > 0.05 && e.b < size[1] * 0.9);
        }
    }
    assert.ok(hi - lo > size[1] * 0.25, 'wanders ' + (hi - lo));
  }
});

test('leviathan: arcs stay in the picture, smoke only in the air, every body leaps', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++) {
      const seen = new Map();
      run('leviathan', size, seed, 90, (o, s) => {
        for (const e of s.S.vents) {
          assert.ok(
            Math.abs(e.x) < size[0] + 0.02 && e.y < size[1] && e.y > size[2],
            'at ' + e.x + ', ' + e.y,
          );
          if (e.y < 0) assert.ok(!o.sources.some((q) => q.id === e.id));
          if (e.y > 0.2) seen.set(e.id, 1);
        }
      });
      assert.equal(seen.size, size === wide ? 3 : 2);
    }
});

test('smoke rings: cores move themselves, stay above the water, and pass through each other', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++)
      run('rings', size, seed, 90, (o, s) => {
        assert.ok(s.S.cores.length <= 12);
        for (const c of s.S.cores)
          assert.ok(c.y >= 0.03 && Math.hypot(c.vx, c.vy) < 1.4, 'speed ' + Math.hypot(c.vx, c.vy));
      });
  /* the second of two goes through the first */
  let through = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = make();
    s.S.manual = true;
    s.reset('rings', seed);
    s.S.cores.length = 0;
    s.S.jobs.length = 0;
    s.play('follow');
    let was = 0;
    for (let i = 0; i < 60 * 9; i++) {
      s.step();
      const l = s.S.cores;
      if (l.length === 4) {
        const d = Math.sign((l[0].x + l[1].x - l[2].x - l[3].x) * l[0].cx);
        if (was && d !== was) through++;
        was = d;
      }
    }
  }
  assert.ok(through >= 6, 'went through ' + through);
});

test('thunderhead: one glow at a time, slow at every speed on offer, and no smoke near the water', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++) {
      let glows = 0;
      run('thunder', size, seed, 120, (o, s) => {
        const l = s.S.em.filter((e) => e.role === 'glow');
        assert.ok(l.length <= 1, 'two glows');
        for (const q of o.sources) if (q.rate > 0) assert.ok(q.y > size[1] * 0.4);
        if (l[0] && !l[0].counted) {
          l[0].counted = true;
          glows++;
        }
      });
      assert.ok(glows > 12, 'glows ' + glows);
    }
  for (const speed of ['fast', 'zippy']) {
    const s = make();
    s.S.speed = speed;
    s.reset('thunder', 2);
    let e = null,
      up = 0,
      down = 0,
      last = 0;
    for (let i = 0; i < 60 * 60; i++) {
      const n = s.advance(1 / 60).steps;
      for (let k = 0; k < n; k++) s.step();
      const g = s.S.em.find((e) => e.role === 'glow');
      if (g !== e) {
        if (e && up) {
          assert.ok(up >= 1.2 && down >= 2, 'glow ' + up + ' ' + down);
        }
        e = g;
        up = down = last = 0;
      }
      if (g) {
        const p = g.light.power;
        if (p > last) up += 1 / 60;
        else down += 1 / 60;
        last = p;
      }
    }
  }
});

test('smoke rings: a core whose partner is gone does not linger', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++)
      run('rings', size, seed, 90, (o, s) => {
        const l = s.S.cores;
        for (const c of l) {
          c.alone = l.some((o) => o.G * c.G < 0 && Math.hypot(o.x - c.x, o.y - c.y) < 0.42)
            ? 0
            : (c.alone || 0) + H;
          assert.ok(c.alone < 1.2, 'alone for ' + c.alone);
        }
      });
});

test('vents: the water stirs before the smoke, for as long as it lasts, and settles in under two seconds', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 3; seed++) {
      const s = make();
      s.resize(...size);
      s.reset('vents', seed);
      const log = new Map();
      for (let i = 0; i < 60 * 90; i++) {
        const o = s.step();
        for (const e of s.S.em) {
          if (e.role !== 'boil') continue;
          const v =
            log.get(e.id) || log.set(e.id, { from: s.S.t, x: e.x, r: e.r, c: e.of }).get(e.id);
          const q = o.sources.find((q) => q.id === e.of.id && q.rate > 0.5),
            bumps = o.impulses.filter((d) => !d.hold && Math.abs(d.x - e.x) < e.r * 1.05).length;
          if (bumps) {
            v.n = (v.n || 0) + bumps;
            v.first = v.first || s.S.t;
            v.last = s.S.t;
          }
          if (q) {
            v.smoke = v.smoke || s.S.t;
            v.end = s.S.t;
            assert.ok(q.y <= 0.02);
          }
        }
      }
      let seen = 0;
      for (const v of log.values())
        if (v.end < s.S.t - 4) {
          seen++;
          assert.ok(v.first < v.smoke, 'water first');
          assert.ok(v.last - v.end < 2, 'settles after ' + (v.last - v.end));
          assert.ok(v.n / (v.last - v.first) > 6, 'bumps a second ' + v.n / (v.last - v.first));
        }
      assert.ok(seen > 3);
    }
});

/* engine.js draws a light further than 2.4 from the middle as a sun, without falloff, and a nearer one with it. A key that sways across that border goes on and off */
test('key light: none sways across the border between near light and sun', () => {
  for (const t of T) {
    const k = t.key,
      d = [];
    for (const x of [-1, 0, 1])
      for (const y of [-1, 0, 1])
        d.push(Math.hypot(k.x + x * k.sway[0], k.y + y * k.sway[1] - 0.4));
    assert.ok(
      Math.min(...d) > 2.4 || Math.max(...d) < 2.4,
      t.id + ': ' + Math.min(...d).toFixed(2) + ' to ' + Math.max(...d).toFixed(2),
    );
  }
});

test('quench: the water boils under every steam, from the hit until the steam is done, and nowhere else', () => {
  for (const [size, seed] of [
    [wide, 5],
    [tall, 12],
  ]) {
    const s = make();
    s.resize(...size);
    s.reset('quench', seed);
    const done = new Map(),
      first = new Map();
    let most = 0,
      calm = 0;
    for (let i = 0; i < 24 * 60; i++) {
      s.step();
      const f = s.frame(0),
        steam = s.S.em.filter((e) => e.role === 'steam');
      most = Math.max(most, f.heave.n);
      assert.ok(f.heave.n <= 128 && f.heave.pots.length <= 6);
      for (const e of steam) {
        const own = s.S.heave.filter((o) => o.pot === e.pot);
        if (own.length && !first.has(e.id)) {
          first.set(e.id, e.age);
          assert.ok(e.age < 0.5, 'starts late: ' + e.age);
        }
        if (e.age > 0.6 && e.age < e.T - 0.6)
          assert.ok(
            own.length >= 3,
            'no boil at ' + e.age.toFixed(2) + ' of ' + e.T.toFixed(2) + ', lumps ' + own.length,
          );
        if (e.age > e.T + 2.4) {
          assert.equal(
            own.length,
            0,
            'still boils ' + (e.age - e.T).toFixed(2) + ' s after the steam',
          );
          calm++;
        }
        for (const o of own)
          assert.ok(
            Math.abs(o.x - e.x) < e.pot.w + 0.2 && o.z > -0.17 && o.z < 0.23 && o.h < 0.125,
            'lump out of place ' + [o.x - e.x, o.z, o.h],
          );
      }
      for (const o of s.S.heave)
        if (!done.has(o)) {
          done.set(o, 1);
        }
    }
    assert.ok(first.size > 4 && most > 40 && calm > 0, [first.size, most, calm].join());
    /* always in different places */
    const l = [...done.keys()];
    let near = 0;
    for (let i = 1; i < l.length; i++)
      if (l[i].pot === l[i - 1].pot && Math.hypot(l[i].x - l[i - 1].x, l[i].z - l[i - 1].z) < 0.02)
        near++;
    assert.ok(near < l.length * 0.1, near + ' of ' + l.length);
  }
  for (const t of T)
    if (t.id !== 'quench') {
      const s = make();
      s.reset(t.id, 3);
      for (let i = 0; i < 300; i++) s.step();
      assert.equal(s.frame(0).heave.n, 0, t.id);
    }
});

test('big splashes: a wide bowl and a crown of drops; molten drops throw sparks all the way down', () => {
  for (const id of ['leviathan', 'quench'])
    for (const size of [wide, tall]) {
      const s = make({
          onCross: (e, d) => {
            if (d && (e.big || e.role === 'molten')) hits.push(s.S.n);
          },
        }),
        hits = [],
        bowl = new Map(),
        drops = new Map(),
        thirds = [0, 0, 0];
      s.resize(...size);
      s.reset(id, 3);
      for (let i = 0; i < 60 * 60; i++) {
        const o = s.step();
        for (const q of o.impulses) {
          assert.ok(Math.abs(q.strength) <= 0.4);
          if (q.hold && q.r >= 0.12) bowl.set(s.S.n, q.r);
        }
        for (const q of o.sparks)
          if (q.colour[2] > 0.6) drops.set(s.S.n, (drops.get(s.S.n) || 0) + 1);
          else if (id === 'quench' && q.y > 0.03)
            thirds[Math.min(2, Math.floor((q.y / size[1]) * 3))]++;
      }
      assert.ok(hits.length > 8);
      for (const n of hits.slice(0, -1)) {
        let c = 0,
          w = 0;
        for (let k = n; k < n + 36; k++) {
          c += drops.get(k) || 0;
          w += bowl.has(k) ? 1 : 0;
        }
        assert.ok(c >= 25, id + ' drops ' + c);
        assert.ok(w >= 20, id + ' bowl ' + w);
      }
      if (id === 'quench')
        assert.ok(Math.min(...thirds) > 25 * hits.length * 0.5, 'sparks by height ' + thirds);
    }
});

test('sparks hidden by smoke: only the thunderhead and the far shore ask for it, and it fades in and out with the theme', () => {
  for (const t of T) assert.equal(t.p.hide > 0, ['thunder', 'shore'].includes(t.id), t.id);
  const s = make();
  s.reset('comet', 1);
  assert.equal(s.params.hide, 0);
  s.setTheme('thunder');
  let last = 0;
  for (let i = 0; i < 300; i++) {
    s.advance(1 / 60);
    s.frame(0);
    assert.ok(s.params.hide >= last && s.params.hide - last < 0.05);
    last = s.params.hide;
  }
  assert.equal(last, T.find((t) => t.id === 'thunder').p.hide);
});

test('ink fall: the ink comes in when time has slowed, and a pour by hand counts as a set', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const { at, tempo, ink } = pour('theme', seed, 60);
    const i = ink.findIndex((n) => n > 0);
    assert.ok(
      i / 60 - at[0] > 0.35 && i / 60 - at[0] < 1.8 && tempo[i] < 0.78,
      'first ink after ' + (i / 60 - at[0]) + ' at ' + tempo[i],
    );
  }
  let done = 0;
  const a = pour('theme', 3, 60, (s, t) => {
    if (!done && t >= 20) {
      done = 1;
      s.play('row');
    }
  });
  let l = slowOnes(a.tempo);
  assert.ok(
    l.some((q) => q[0] > 20.9 && q[0] < 22.3),
    'by hand ' + JSON.stringify(l),
  );
  assert.ok(!a.at.some((t) => t > 20.1 && t < 45), 'the next set waits again');
  done = 0;
  const b = pour('theme', 3, 20, (s, t) => {
    if (!done && t >= 3.5) {
      done = 1;
      s.play('row');
    }
  });
  l = slowOnes(b.tempo);
  assert.equal(l.length, 1);
  assert.ok(l[0][1] - l[0][0] <= 5.4, 'not made longer');
});

test('ink fall: a speed that was asked for stays constant', () => {
  for (const sp of ['lethargic', 'slow', 'normal', 'fast', 'zippy']) {
    const { tempo, at } = pour(sp, 2, 90);
    assert.ok(at.length > 0);
    for (const v of tempo) assert.ok(Math.abs(v - SPEEDS[sp]) < 1e-9, sp + ' ' + v);
  }
});

test('vents: a lamp follows the smoke, not the switch: up in about three seconds, down in about five, and it lights upwards only', () => {
  const s = make();
  s.reset('vents', 5);
  const last = new Map();
  let most = 0,
    top = 0;
  for (let i = 0; i < 60 * 120; i++) {
    s.step();
    for (const v of s.S.vents) {
      if (last.has(v.id)) most = Math.max(most, Math.abs(v.beat - last.get(v.id)) * 60);
      last.set(v.id, v.beat);
      top = Math.max(top, v.beat);
      assert.ok(v.light.cone > 0 && Math.abs(v.light.dir - Math.PI / 2) < 1e-9);
    }
  }
  assert.ok(most <= 0.51 && top > 0.99, 'fastest change a second ' + most);
});

test('flash guard: eases the waves first, and leaves the picture alone if that is enough', () => {
  const go = (cures) => {
    const s = make({ reduceFlashing: true }),
      c = new Float32Array(144);
    let g = 1,
      lo = 1,
      v = 0;
    for (let i = 0; i < 900; i++) {
      const f = s.frame(0);
      g = Math.min(g, f.gain);
      lo = Math.min(lo, f.slope);
      const k = cures ? 0.13 * f.slope + 0.01 : 0.2;
      if (i % 13 === 0) v = 1 - v;
      c.fill(0.2);
      c[70] = 0.2 + k * (v ? 1 : -0.5);
      s.flash(c, i / 60);
      s.advance(1 / 60);
    }
    return [g, lo];
  };
  const a = go(true),
    b = go(false);
  assert.ok(a[1] < 0.6 && a[0] === 1, 'waves ' + a[1] + ' picture ' + a[0]);
  assert.ok(b[0] < 0.7, 'still flickering: ' + b[0]);
});

test('flare gun: fired from beyond one side, at most two alight, the next as the last one dies, a steady light, smoke only from the flare', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 5; seed++) {
      let dark = 0,
        worst = 0,
        most = 0,
        jump = 0,
        shots = 0;
      const seen = new Set(),
        power = new Map();
      run('flare', size, seed, 150, (o, s) => {
        const l = s.S.em.filter((e) => e.role === 'flare' && !e.out),
          up = s.S.em.filter((e) => e.role === 'shot' && !e.done);
        most = Math.max(most, l.length + up.length);
        dark = l.length || up.length ? 0 : dark + H;
        worst = Math.max(worst, dark);
        for (const e of up)
          if (!seen.has(e.id)) {
            seen.add(e.id);
            shots++;
            assert.ok(Math.abs(e.x) >= s.half[0] - 0.12 && e.y < 0.25, 'from ' + e.x);
          }
        for (const e of l) {
          const p = e.light.power;
          if (power.has(e.id) && e.age > 0.6 && !e.leave)
            jump = Math.max(jump, Math.abs(p / power.get(e.id) - 1));
          power.set(e.id, p);
        }
        for (const q of o.sources)
          if (q.rate > 0)
            assert.ok(
              s.S.em.some(
                (e) =>
                  ['flare', 'shot'].includes(e.role) && Math.hypot(e.x - q.x, e.y - q.y) < 0.05,
              ) ||
                q.y <= 0.02 ||
                s.S.ev.some((e) => q.id >= e.id && q.id < e.id + 8),
              'smoke from nothing at y ' + q.y,
            );
      });
      assert.ok(
        most <= 2 && worst < 1.5 && shots >= 6 && shots < 40 && jump < 0.01,
        JSON.stringify({ most, worst, shots, jump }),
      );
    }
});

test('reduce flashing: off is the full look with no guard, on is the calm one, it works at once, and reduced motion always switches it on', () => {
  assert.equal(SmokeSim.REDUCE_FLASHING, false);
  assert.equal(make().S.reduce, false);
  assert.equal(make({ reduceFlashing: true }).S.reduce, true);
  const flicker = (s, from, secs) => {
    const c = new Float32Array(144);
    let f = null;
    for (let i = 0; i < secs * 60; i++) {
      c.fill(0.2);
      c[70] = Math.floor(i / 5) % 2 ? 0.6 : 0.1;
      s.flash(c, from + i / 60);
      s.advance(1 / 60);
      f = s.frame(0);
    }
    return f;
  };
  const s = make();
  let f = flicker(s, 0, 4);
  assert.equal(f.gain, 1);
  assert.equal(f.slope, 1);
  assert.equal(s.S.easy, 0);
  s.S.reduce = true;
  f = flicker(s, 4, 4);
  assert.ok(f.gain < 0.7 && s.S.easy === 1);
  s.S.reduce = false;
  f = flicker(s, 8, 1);
  assert.equal(f.gain, 1);
  assert.equal(f.slope, 1);
  assert.equal(s.S.easy, 0);
  s.S.calm = true;
  f = flicker(s, 9, 4);
  assert.ok(f.gain < 0.7);
  s.S.calm = false;
  s.S.forced = true;
  f = flicker(s, 13, 4);
  assert.ok(f.gain < 0.7);
});

test('reduce flashing: the same scene either way; only quench, leviathan, canon and the lightning keep another time', () => {
  for (const t of T) {
    const ends = [];
    for (const reduceFlashing of [false, true]) {
      const s = make({ reduceFlashing });
      s.S.speed = 'zippy';
      s.reset(t.id, 7);
      for (let i = 0; i < 60 * 25; i++) s.step();
      ends.push(s.S.em.map((e) => [e.role, +e.x.toFixed(6), +e.y.toFixed(6)]));
    }
    if (!['thunder', 'quench', 'leviathan', 'canon'].includes(t.id))
      assert.deepEqual(ends[0], ends[1], t.id);
  }
});

test('quench: with the full look the drops of a salvo fall a quarter to half a real second apart, at any speed; calm ones at least 0.8', () => {
  for (const reduceFlashing of [false, true])
    for (const speed of ['theme', 'zippy'])
      for (let seed = 1; seed <= 6; seed++) {
        const s = make({ reduceFlashing });
        s.S.speed = speed;
        s.reset('quench', seed);
        const at = new Map();
        const go = (secs) => {
          for (let i = 0; i < secs * 60; i++) {
            const n = s.advance(1 / 60).steps;
            for (let k = 0; k < n; k++) s.step();
            s.frame(0);
            for (const e of s.S.em) if (e.role === 'molten' && !at.has(e.id)) at.set(e.id, i / 60);
          }
        };
        go(6);
        at.clear();
        for (const e of s.S.em) at.set(e.id, -9);
        s.S.fall = 9;
        s.S.nextEvent = 1e9;
        s.S.jobs.length = 0;
        s.play('triple');
        go(4);
        const l = [...at.values()].filter((t) => t >= 0).slice(0, 3),
          gaps = l.slice(1).map((t, i) => t - l[i]);
        for (const g of gaps)
          assert.ok(
            reduceFlashing ? g > 0.75 : g > 0.2 && g < 0.55,
            (reduceFlashing ? 'calm ' : 'full ') + speed + ' ' + gaps,
          );
      }
});

test('eye: a tap on a point puts it out, for good, within reach of a finger; the nearest wins, and the eye wins inside its disc', () => {
  for (const size of [wide, tall]) {
    const s = eye(size);
    run2(s, 4);
    const reach = 0.09,
      a = points(s)[2];
    assert.equal(points(s).length, 8);
    assert.equal(
      s.press(a.nx + reach * 0.6, a.ny, reach),
      null,
      'a point does not take the gesture',
    );
    let near = points(s).sort(
      (p, q) =>
        Math.hypot(p.nx - a.nx - reach * 0.6, p.ny - a.ny) -
        Math.hypot(q.nx - a.nx - reach * 0.6, q.ny - a.ny),
    )[0];
    assert.equal(s.tap(a.nx + reach * 0.6, a.ny, reach), 'out');
    assert.ok(near.gone, 'not the nearest');
    run2(s, 0.2, (o) =>
      assert.ok(
        !o.sources.some((q) => q.id >= near.id * 16 && q.id < near.id * 16 + 16 && q.rate > 0),
        'still smokes',
      ),
    );
    run2(s, 1);
    assert.ok(!s.S.em.includes(near));
    run2(s, 60);
    assert.equal(points(s).length, 7);
    const b = points(s)[0];
    b.nx = s.S.eye.x + 0.05;
    b.ny = s.S.eye.y;
    assert.equal(s.press(b.nx, b.ny, reach), 'push');
    s.release();
    assert.equal(points(s).length, 7);
  }
});

test('eye: a tap on empty air lights a new point exactly there, in a colour of the pair, without a jump, and the oldest makes room', () => {
  for (const size of [wide, tall]) {
    const s = eye(size, 5);
    run2(s, 3);
    const old = points(s)[0];
    let spots = 0;
    for (let i = 0; i < 14; i++) {
      const x = (-0.8 + 1.6 * ((i * 0.618) % 1)) * size[0],
        y = 0.12 + (size[1] - 0.3) * ((i * 0.38) % 1);
      if (s.hover(x, y, 0.05)) continue;
      spots++;
      assert.equal(s.tap(x, y, 0.05), 'new');
      const e = points(s).at(-1);
      assert.ok(
        Math.hypot(e.x - x, e.y - y) < 1e-9 && Math.hypot(e.nx - x, e.ny - y) < 0.01,
        'not there',
      );
      let px = e.nx,
        py = e.ny;
      run2(s, 1, (o) => {
        assert.ok(o.sources.length <= 32);
        assert.ok(
          Math.hypot(e.nx - px, e.ny - py) < 0.012,
          'jumps ' + Math.hypot(e.nx - px, e.ny - py),
        );
        px = e.nx;
        py = e.ny;
      });
      assert.ok(points(s).length <= 12);
    }
    assert.ok(spots > 6 && old.gone, 'the oldest stays');
    assert.equal(s.tap(0, size[2] * 0.6, 0.05), 'drop');
  }
});

test('eye: all tapped away stays empty for half a minute, then new ones come in from beyond the edge', () => {
  const s = eye(wide, 2);
  run2(s, 2);
  while (points(s).length) {
    const e = points(s)[0];
    e.gone = true;
    e.ttl = 0;
  }
  s.tap(0.9, -0.3, 0.05);
  run2(s, 28);
  assert.equal(points(s).length, 0);
  let first = null;
  run2(s, 30, () => {
    if (!first && points(s)[0]) {
      first = points(s)[0];
      assert.ok(Math.abs(first.x) > wide[0], 'from ' + first.x);
    }
  });
  assert.ok(first && points(s).length >= 3 && points(s).length <= 8);
  run2(s, 20);
  assert.ok(points(s).every((e) => Math.abs(e.nx) < wide[0]));
});

test('eye: a press turns the pull into a push at once, for a second or as long as it is held, and it comes back; twenty seconds at zippy blow nothing up', () => {
  for (const speed of ['theme', 'zippy', 'lethargic']) {
    const s = eye(wide, 4, speed),
      q = s.S.eye;
    run2(s, 4);
    assert.equal(q.force, 1);
    assert.equal(s.press(q.x + 0.03, q.y, 0.05), 'push');
    let ring = 0;
    run2(s, 0.15, (o) => {
      for (const d of o.impulses) if (!d.hold && d.strength > 0.2) ring++;
    });
    assert.ok(q.force < -0.6, speed + ' ' + q.force);
    assert.equal(ring, 1);
    s.release();
    run2(s, 0.5);
    assert.ok(q.force < -0.5, 'too short');
    run2(s, 4);
    assert.ok(q.force > 0.95, speed + ' back ' + q.force);
    s.press(q.x, q.y, 0.05);
    run2(s, 20, (o, t) => {
      if (t > 0.3) assert.ok(q.force < -0.6 && q.force >= -1.25);
      assert.ok(o.sources.length <= 32);
      for (const u of o.sources)
        assert.ok(
          Number.isFinite(u.x + u.y + u.rate + u.soft) &&
            Math.abs(u.sink || 0) < 1.3 &&
            Math.hypot(u.jet[0], u.jet[1]) < 1.5,
          'wild',
        );
    });
    s.release();
    run2(s, 4);
    assert.ok(q.force > 0.95);
  }
});

test('eye: a drag carries it, all of it stays in the picture and clear of the water, the points follow late, and it rests where it was left', () => {
  for (const size of [wide, tall])
    for (const speed of ['theme', 'lethargic']) {
      const s = eye(size, 6, speed),
        q = s.S.eye;
      run2(s, 3);
      s.press(q.x, q.y, 0.05);
      const before = points(s).map((e) => [e.nx, e.ny]),
        start = q.x;
      s.move(q.x + 0.01, q.y);
      s.move(size[0] * 0.6, size[1] * 0.6);
      run2(s, 0.15);
      assert.ok(Math.hypot(q.x - size[0] * 0.6, q.y - size[1] * 0.6) < 0.05, 'lags');
      assert.ok(
        points(s).every((e, i) => Math.hypot(e.nx - before[i][0], e.ny - before[i][1]) < 0.12),
        'dragged along',
      );
      run2(s, 0.5);
      assert.ok(q.force > -0.6);
      for (const [x, y] of [
        [9, 9],
        [-9, -9],
        [9, -9],
        [-9, 9],
      ]) {
        s.move(x, y);
        run2(s, 0.4, () =>
          assert.ok(
            Math.abs(q.x) <= size[0] - 0.165 && q.y >= 0.185 && q.y <= size[1] - 0.165,
            'out of the picture ' + [q.x, q.y],
          ),
        );
      }
      s.move(-size[0] * 0.4, size[1] * 0.4);
      run2(s, 0.5);
      s.release();
      const at = [q.x, q.y];
      run2(s, 15);
      assert.ok(Math.hypot(q.x - at[0], q.y - at[1]) < 0.03, 'wanders at once');
      s.S.nextEvent = 1e9;
      run2(s, 60);
      assert.ok(Math.hypot(q.x - at[0], q.y - at[1]) > 0.02, 'never again');
      assert.ok(points(s).every((e) => Math.abs(e.nx) <= size[0] && e.ny > 0.04));
    }
});

test('fingers: cancel, a theme change, a new scene and freezing let go; themes without gestures take none', () => {
  const s = eye(),
    q = () => s.S.eye,
    grab = () => {
      assert.equal(s.press(q().x, q().y, 0.05), 'push');
      s.move(0.1, 0.5);
      assert.ok(q().held);
    };
  grab();
  assert.equal(s.cancel(), true);
  assert.ok(!q().held && !q().on);
  assert.equal(s.move(0, 0.5), false);
  grab();
  const e = q();
  s.setTheme('brush');
  assert.ok(!e.held && !e.on);
  assert.equal(s.move(0, 0.5), false);
  run2(s, 8);
  s.reset('eye', 3);
  grab();
  const f = q();
  s.reset('eye', 4);
  assert.ok(!f.held);
  grab();
  s.S.freeze = true;
  s.advance(1 / 60);
  assert.ok(!q().held);
  assert.equal(s.press(q().x, q().y, 0.05), null);
  s.S.freeze = false;
  s.S.calm = true;
  assert.equal(s.press(q().x, q().y, 0.05), null);
  for (const t of T)
    if (t.id !== 'eye') {
      const o = eye(wide, 3, 'theme', t.id);
      run2(o, 2);
      for (const [x, y] of [
        [0, 0.5],
        [0.5, 0.2],
        [0, -0.2],
      ]) {
        assert.equal(o.press(x, y, 0.05), null, t.id);
        assert.ok(['', 'pointer'].includes(o.hover(x, y, 0.05)));
        assert.ok(o.tap(x, y, 0.05));
      }
    }
});

test('crackle: a short small flash, a dark flight, then sparks that blink at the tips and only then light', () => {
  for (const reduceFlashing of [false, true])
    for (const size of [wide, tall])
      for (const speed of ['theme', 'zippy']) {
        const s = make({ manual: true, reduceFlashing });
        s.resize(...size);
        s.S.speed = speed;
        s.reset('shells', 3);
        run2(s, 0.1);
        s.S.shell = 99;
        s.S.openAt = -9;
        for (const e of s.S.em) e.ttl = 0;
        s.S.jobs.length = 0;
        s.S.arms.length = 0;
        run2(s, 0.5);
        assert.equal(s.play('crackle'), true);
        s.S.shell = 99;
        let open = null,
          first = null,
          last = null,
          n = 0,
          most = 0,
          glow = 0,
          step = 0;
        for (let i = 0; i < 60 * 12; i++) {
          const m = s.advance(1 / 60).steps;
          for (let k = 0; k < m; k++) {
            const o = s.step(k),
              b = o.sparks.filter((q) => q.size < 0);
            assert.ok(o.sparks.length <= 61);
            n += b.length;
            if (s.S.arms.length && open == null) open = s.S.t;
            if (b.length) {
              if (first == null) first = s.S.t;
              last = s.S.t;
              for (const q of b)
                assert.ok(q.life > 0.3 && q.swirl > 1 && (!reduceFlashing || q.swirl < 9));
            }
          }
          const f = s.frame(0),
            lamps = f.lights
              .filter((l) =>
                s.S.em.some((e) => e.id === l.id && ['flare', 'gleam'].includes(e.role)),
              )
              .reduce((a, l) => a + l.power, 0);
          if (open != null && first == null && s.S.t > open + 0.7 * Math.max(1, s.S.tempo))
            assert.ok(lamps < 0.05, 'light in the dark flight ' + lamps);
          if (first != null) glow = Math.max(glow, lamps);
          assert.ok(f.lights.length <= 8);
        }
        assert.ok(
          first - open > 1 && last - first < 0.5,
          'crackles ' + [first - open, last - first],
        );
        assert.ok(n > 150 && n < 360, 'sparks ' + n);
        assert.ok(glow > 2, 'glow ' + glow);
      }
});

test('drops of water are marked as water, glowing sparks are not', () => {
  const seen = { quench: [0, 0], leviathan: [0, 0], flare: [0, 0], shells: [0, 0] };
  for (const id in seen) {
    const s = make({ manual: true });
    s.resize(...wide);
    s.reset(id, 2);
    for (let i = 0; i < 60 * 25; i++) {
      const m = s.advance(1 / 60).steps;
      for (let k = 0; k < m; k++)
        for (const q of s.step(k).sparks) {
          seen[id][q.water ? 0 : 1]++;
          /* what is hot is never water, what falls back as spray always is */ if (q.water)
            assert.ok(q.colour[2] > 0.3, id + ' ' + q.colour);
          else
            assert.ok(q.size < 0 || Math.max(...q.colour) >= 0.79, id + ' dull spark ' + q.colour);
        }
    }
  }
  for (const id in seen) assert.ok(seen[id][0] > 10 || id === 'shells', id + ' ' + seen[id]);
  assert.equal(seen.leviathan[1], 0);
  assert.ok(seen.quench[1] > 50 && seen.shells[1] > 50);
});

test('far shore: the hills go on across the whole picture, also where the scene has only a part of it', () => {
  const ends = (span) => {
    const s = make();
    s.resize(...wide);
    if (span) s.span(...span);
    s.reset('shore', 4);
    let l = 9,
      r = -9;
    for (let i = 0; i < 240; i++) {
      const { data, count } = s.step().threads;
      for (let k = 0; k < count; k++) {
        l = Math.min(l, data[9 * k]);
        r = Math.max(r, data[9 * k]);
      }
    }
    return [l, r];
  };
  const [l0, r0] = ends();
  assert.ok(l0 < -wide[0] && r0 > wide[0]);
  assert.deepEqual(ends([-wide[0], wide[0]]), [l0, r0]);
  const [l, r] = ends([-wide[0], 3.1]);
  assert.ok(Math.abs(l - l0) < 0.03, String(l));
  assert.ok(r > 3.1 && r < 3.3, String(r));
});

test('far shore: the stars twinkle, a little less with flashing reduced, and stand still in a picture that stands', () => {
  const s = make();
  s.reset('shore', 1);
  const tw = () => {
    for (let i = 0; i < 60; i++) s.advance(1 / 60);
    return s.frame(0).stars.twinkle;
  };
  s.S.reduce = false;
  assert.ok(tw() > 0.99);
  s.S.reduce = true;
  const k = tw();
  assert.ok(k > 0.5 && k < 0.7, 'reduced ' + k);
  s.S.calm = true;
  assert.equal(tw(), 0);
});

test('firebird: only its trail turns to dust, and not when sparks are off; less twinkling with flashing reduced and when the picture stands', () => {
  for (const t of T) assert.equal(t.p.dust, t.id === 'firebird' ? 1 : 0, t.id);
  const s = make();
  s.reset('firebird', 1);
  assert.equal(s.step(0).params.dust, 1);
  s.S.sparks = 'off';
  assert.equal(s.step(0).params.dust, 0);
  s.S.sparks = 'theme';
  const tw = () => {
    for (let i = 0; i < 60; i++) s.advance(1 / 60);
    return s.frame(0).twinkle;
  };
  s.S.reduce = false;
  assert.ok(tw() > 0.99);
  s.S.reduce = true;
  assert.ok(tw() < 0.31);
  s.S.calm = true;
  assert.ok(tw() < 0.5);
});
