/* The scene without graphics: long runs of every theme, some minutes. Run: npm run test:all */
const test = require('node:test'),
  assert = require('node:assert');
const { T, EV, H, SPEEDS, make, wide, tall, run, pour, slowOnes } = require('./scene.cjs');

test('paths: finite, inside the picture, never slower than their minimum, crossings in range', () => {
  for (const t of T)
    for (const size of [wide, tall]) {
      let cross = 0,
        secs = 0,
        fed = 0,
        all = 0;
      for (let seed = 1; seed <= 14; seed++) {
        const s = make();
        s.resize(...size);
        s.reset(t.id, seed);
        for (let i = 0; i < 3600; i++) {
          const o = s.step(i);
          assert.ok(o.sources.length <= 32);
          for (const q of o.sources)
            assert.ok(
              q.y >= 0 && q.py >= 0,
              t.id + ' gives off smoke or air under water at ' + q.y,
            );
          fed += o.sources.length;
          all++;
          for (const q of o.pops) assert.ok(q.y >= q.r * 0.2, 'pop in the water ' + q.y);
          for (const q of o.sources)
            assert.ok(
              Number.isFinite(
                q.x +
                  q.y +
                  q.px +
                  q.py +
                  q.vx +
                  q.vy +
                  q.r +
                  q.rate +
                  q.heat +
                  q.swirl +
                  q.soft +
                  q.jet[0] +
                  q.jet[1] +
                  q.colour[0] +
                  q.colour[1] +
                  q.colour[2],
              ),
              t.id,
            );
          for (const q of o.impulses)
            assert.ok(Number.isFinite(q.x + q.strength + q.r + q.z) && Math.abs(q.strength) <= 0.4);
          for (const e of s.S.em)
            if (e.f) {
              assert.ok(e.f.v >= e.f.lo * 0.6, t.id + ' speed ' + e.f.v);
              assert.ok(
                Math.abs(e.x) <= size[0] + 0.08 && e.y <= size[1] + 0.05 && e.y >= size[2],
                t.id + ' seed ' + seed + ' at ' + e.x.toFixed(2) + ', ' + e.y.toFixed(2),
              );
            }
          for (const b of s.S.bub)
            assert.ok(
              Math.abs(b.x) + b.r <= size[0] + 0.04 && b.y + b.r <= size[1] + 0.02,
              'bubble outside',
            );
          assert.ok(s.S.bub.length <= 24);
        }
        cross += s.S.crossings;
        secs += 60;
      }
      assert.ok(fed / all <= 20, t.id + ' sources a step ' + (fed / all).toFixed(1));
      if (t.cross && size === wide) {
        const m = (cross * 60) / secs;
        assert.ok(
          m >= t.cross * 0.5 && m <= t.cross * 3.4,
          t.id + ' crossings a minute: ' + m.toFixed(1),
        );
      }
    }
});

test("clock, constant: five minutes at one speed, the theme's own or the one asked for", () => {
  for (const t of T)
    for (const sp of ['theme', 'lethargic', 'slow', 'normal', 'fast', 'zippy'])
      if (sp !== 'theme' || t.clock !== 'set') {
        const s = make();
        s.S.speed = sp;
        s.reset(t.id, 3);
        const v = SPEEDS[sp === 'theme' ? t.speed : sp];
        let n = 0;
        for (let i = 0; i < 60 * 300; i++) {
          n += s.advance(1 / 60).steps;
          assert.ok(Math.abs(s.tempo - v) < 1e-9, t.id + ' ' + sp + ' ' + s.tempo);
        }
        assert.ok(Math.abs(n / 60 - 300 * v) < 0.05);
      }
});

test('vents: long stretches that overlap, ramps of about a second, the lamp follows', () => {
  assert.ok(!make().events('vents').includes('downdraft'));
  /* an order of turning on never cuts short what is on */
  for (const k of ['sweep', 'middle', 'pairs'])
    for (let seed = 1; seed <= 6; seed++) {
      const s = make();
      s.reset('vents', seed);
      for (let i = 0; i < 300 + seed * 60; i++) s.step();
      const on = s.S.em.filter((e) => e.role === 'column').map((e) => [e, e.ttl]);
      s.play(k);
      for (let i = 0; i < 60; i++) s.step();
      for (const [e, ttl] of on) assert.equal(e.ttl, ttl, k);
    }
  for (const size of [wide, tall]) {
    let none = 0,
      some = 0,
      all = 0;
    const lens = [];
    for (let seed = 1; seed <= 10; seed++) {
      const s = make();
      s.resize(...size);
      s.reset('vents', seed);
      let gap = 0;
      const on = new Map();
      for (let i = 0; i < 60 * 120; i++) {
        s.step();
        const c = s.S.em.filter((e) => e.role === 'column');
        if (i > 60) {
          all++;
          if (!c.length) none++;
          if (c.length >= 1 && c.length <= 3) some++;
        }
        assert.ok(c.length <= 5);
        gap = c.length ? 0 : gap + H;
        assert.ok(gap < 1.5, 'none on for ' + gap);
        for (const e of c) {
          const a = on.get(e.id);
          if (a) assert.ok(Math.abs(e.level - a.level) <= H * 1.05, 'ramp');
          on.set(e.id, { level: e.level, n: (a ? a.n : 0) + 1 });
          if (e.age > 4.2 && e.age < e.ttl) assert.ok(e.of.beat > 0.9, 'lamp ' + e.of.beat);
        }
        for (const [k, a] of on)
          if (!c.some((e) => e.id === k)) {
            lens.push(a.n * H);
            on.delete(k);
          }
      }
    }
    lens.sort((a, b) => a - b);
    assert.ok(
      lens[0] >= 5 && lens[Math.floor(lens.length / 2)] > 5 && lens[lens.length - 1] < 13.5,
      'lengths ' + lens[0] + ' ' + lens[lens.length - 1],
    );
    assert.ok(some / all > 0.9, 'one to three on ' + some / all);
    assert.ok(none / all < 0.02, 'none on ' + none / all);
  }
});

test('something always moves: an event is crossing or about to, and emission never pauses for long', () => {
  for (const t of T) {
    const s = make();
    s.reset(t.id, 5);
    let quiet = 0,
      dry = 0,
      worst = 0,
      drought = 0;
    for (let i = 0; i < 60 * 120; i++) {
      const o = s.step(i);
      quiet = s.S.ev.length ? 0 : quiet + H;
      dry = o.threads.count || o.sources.some((q) => q.rate > 0) || s.S.bub.length ? 0 : dry + H;
      worst = Math.max(worst, quiet);
      drought = Math.max(drought, dry);
    }
    assert.ok(
      !['echo', 'comet', 'breath'].includes(t.id) || worst < 3.5,
      t.id + ' without an event for ' + worst.toFixed(1),
    );
    assert.ok(
      drought < (t.id === 'quench' ? 6.5 : 4.5),
      t.id + ' without smoke for ' + drought.toFixed(1),
    );
  }
});

test('themes change without a jump, and old emitters leave', () => {
  for (const a of T)
    for (const b of T)
      if (a !== b) {
        const s = make();
        s.reset(a.id, 4);
        for (let i = 0; i < 200; i++) {
          s.advance(1 / 60);
          s.step();
        }
        s.frame(0);
        s.setTheme(b.id);
        let last = s.params.ext,
          lo = JSON.stringify(s.params);
        for (let i = 0; i < 60 * 8; i++) {
          const n = s.advance(1 / 60).steps;
          for (let k = 0; k < n; k++)
            for (const q of s.step().sources)
              assert.ok(
                q.rate >= 0 && q.r > 0 && (q.rate === 0 || Math.max(...q.colour) > 0),
                'smoke without a colour, ' + a.id + ' to ' + b.id,
              );
          const f = s.frame(0);
          assert.ok(f.lights.length <= 8 && f.bubbles.length <= 24);
          assert.ok(Math.abs(f.params.ext - last) < 0.05);
          last = f.params.ext;
        }
        assert.ok(Math.abs(s.params.ext - b.p.ext) < 1e-9);
        assert.ok(!s.S.em.some((e) => e.leave), a.id + ' to ' + b.id);
      }
});

test('every event plays in every theme', () => {
  for (const t of T)
    for (const k in EV) {
      const s = make();
      s.S.manual = true;
      s.reset(t.id, 6);
      for (let i = 0; i < 240; i++) s.step();
      s.play(k);
      for (let i = 0; i < 400; i++) {
        const o = s.step();
        for (const q of o.sources)
          assert.ok(Number.isFinite(q.x + q.y + q.jet[0] + q.jet[1]), t.id + ' ' + k);
      }
    }
});

test('bubbles: pops low, in the middle and high; what pops is what was seen', () => {
  const at = [];
  for (let seed = 1; seed <= 12; seed++) {
    const s = make();
    s.reset('breath', seed);
    let seen = new Map();
    for (let i = 0; i < 3600; i++) {
      const o = s.step();
      for (const p of o.pops) {
        at.push(p.y / 1.05);
        const q = seen.get(p.id);
        assert.ok(
          q &&
            Math.abs(q.x - p.x) < 0.02 &&
            Math.abs(q.y - p.y) < 0.02 &&
            Math.abs(q.r - p.r) < 0.02 &&
            Math.abs(q.fill - p.dens) < 0.06,
          'jump at the pop',
        );
      }
      seen = new Map(s.frame(0).bubbles.map((b) => [b.id, { ...b }]));
    }
  }
  assert.ok(at.length > 200);
  assert.ok(at.some((y) => y < 0.25));
  assert.ok(at.some((y) => y > 0.75));
  assert.ok(at.some((y) => y > 0.4 && y < 0.6));
});

test('quench: every drop that goes in throws up steam that starts broad and low and climbs', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++) {
      let drops = 0;
      const s = run('quench', size, seed, 90, (o, s) => {
        for (const e of s.S.em)
          if (e.role === 'molten' && e.hit && !e.counted) {
            e.counted = true;
            drops++;
          }
        const first = s.S.em.filter((e) => e.role === 'steam' && e.age > 0.3 && e.age < 0.32);
        for (const e of first) {
          const q = o.sources.find((q) => q.id === e.id * 16 + 1);
          const p = o.sources.find((q) => q.id === e.id * 16 + 3);
          assert.ok(q && p && q.y <= 0.02 && p.x - q.x > 0.16, 'broad');
        }
      });
      assert.ok(drops > 20 && drops < 130, 'drops ' + drops);
    }
});

test('quench: after the first seconds there is always a column that is still being fed', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++) {
      let bare = 0,
        worst = 0;
      run('quench', size, seed, 120, (o, s) => {
        if (s.S.t < 3) return;
        bare = s.S.em.some((e) => e.role === 'steam' && e.age > 0.4 && e.age < e.T) ? 0 : bare + H;
        worst = Math.max(worst, bare);
      });
      assert.ok(worst < 0.3, 'bare for ' + worst.toFixed(2));
    }
});

test('speeds: five constants in order, never more than one extra step a picture at 60 a second, everything on one clock', () => {
  assert.deepEqual(SPEEDS, { lethargic: 0.25, slow: 0.5, normal: 0.8, fast: 1.15, zippy: 1.7 });
  assert.ok(T.every((t) => !['lethargic', 'zippy'].includes(t.speed)));
  /* the same scene at any speed is the same scene: only the time it takes differs. Lightning, falling drops and leaps keep their number a real second instead, or they would flicker at the highest speed */
  for (const t of T) {
    const ends = [];
    for (const sp of ['lethargic', 'zippy']) {
      const s = make();
      s.S.speed = sp;
      s.reset(t.id, 7);
      let steps = 0;
      while (steps < 60 * 25) {
        const n = s.advance(1 / 60).steps;
        assert.ok(n <= 2);
        for (let k = 0; k < n && steps < 60 * 25; k++, steps++) {
          const o = s.step();
          assert.equal(o.h, H);
        }
      }
      ends.push([
        s.S.t,
        s.S.em.length,
        s.S.crossings,
        s.S.ev.map((e) => e.k),
        s.S.em.map((e) => [e.role, +e.x.toFixed(6), +e.y.toFixed(6)]),
      ]);
    }
    if (!['thunder', 'quench', 'leviathan'].includes(t.id))
      assert.deepEqual(ends[0], ends[1], t.id);
  }
});

test('a change of theme: the old smoke is told to go, and next to nothing is left after 5 real seconds at any speed; what the old theme still gives off counts as old', () => {
  for (const t of T)
    for (const speed of ['lethargic', 'theme', 'zippy']) {
      for (const from of ['echo', 'inkfall', 'quench', 'breath', 'flock']) {
        if (from === t.id) continue;
        const s = SmokeSim.create(SMOKE_THEMES, { seed: 5 });
        s.S.speed = speed;
        s.reset(from, 5);
        const run = (secs, f) => {
          for (let i = 0; i < secs * 60; i++) {
            const n = s.advance(1 / 60).steps;
            for (let j = 0; j < n; j++) f(s.step(j), i / 60);
          }
        };
        run(6, (o) => assert.equal(o.wipe, null));
        s.setTheme(t.id);
        let left = 1,
          firsts = 0,
          at3 = 1,
          ends = null;
        run(8, (o, at) => {
          if (o.wipe) {
            if (o.wipe.first) firsts++;
            assert.ok(o.wipe.keep > 0 && o.wipe.keep <= 1);
            if (at < 5) left *= o.wipe.keep;
            if (at < 1) at3 = left;
          } else if (ends == null) ends = at;
          if (at > (speed === 'lethargic' ? 6.5 : 4)) {
            const b = s.S.bub.find((b) => b.old);
            assert.ok(
              !b,
              from +
                ' to ' +
                t.id +
                ', ' +
                speed +
                ': a bubble is left after ' +
                at.toFixed(1) +
                ' s ' +
                (b && [b.state, b.t, b.y, b.r, b.thin]),
            );
          }
          if (at > 5)
            for (const q of o.sources)
              assert.ok(!(q.old && q.rate > 0.05), t.id + ' old source after ' + at);
        });
        assert.equal(firsts, 1, t.id);
        assert.ok(at3 > 0.4, 'not at once ' + at3);
        assert.ok(left < 0.01, t.id + ' ' + speed + ' left ' + left);
        assert.ok(ends != null && ends < 7.5, t.id + ' ends ' + ends);
      }
    }
});

/* The rule: only a tap may put smoke straight into the air. Everything else starts on the water, beyond the edge, or at something one can see.
   Not smoke out of nothing: the thundercloud, the mist that stands on the water (shore), curtains of light (aurora), arms that a shell throws out (shells) */
test('no smoke out of nothing: every source starts on the water, beyond the edge or at something visible', () => {
  const free = ['thunder', 'shore', 'aurora'];
  for (const t of T)
    for (const size of [wide, tall])
      for (let seed = 1; seed <= 4; seed++) {
        const s = make();
        s.resize(...size);
        s.reset(t.id, seed);
        const known = new Map(),
          [w, top] = size;
        let lit = [];
        for (let i = 0; i < 60 * 60; i++) {
          const o = s.step(),
            seen = s.S.em
              .filter((e) => e.visible > 0 || e.figs)
              .map((e) => [e.x, e.y, Math.max(e.r, e.size || 0)])
              .concat(
                t.id === 'flock' ? s.S.birds.map((b) => [b.x, b.y, 0.01]) : [],
                s.S.bub.map((b) => [b.x, b.y, b.r]),
                [...o.pops].map((p) => [p.x, p.y, p.r]),
              ),
            near = (x, y, r) => seen.some((h) => Math.hypot(h[0] - x, h[1] - y) < h[2] + r + 0.15);
          if (!free.includes(t.id))
            for (const q of o.sources)
              if (q.rate > 0) {
                if (!known.has(q.id) || i - known.get(q.id) > 30)
                  assert.ok(
                    Math.min(q.y, q.py) <= 0.07 ||
                      Math.max(q.y, q.py) + q.r > top - 0.02 ||
                      Math.max(Math.abs(q.x), Math.abs(q.px)) >= w - 0.12 ||
                      near(q.x, q.y, q.r),
                    t.id +
                      ' seed ' +
                      seed +
                      ': smoke out of nothing at ' +
                      q.x.toFixed(2) +
                      ', ' +
                      q.y.toFixed(2) +
                      ', ' +
                      s.S.t.toFixed(1) +
                      ' s',
                  );
                known.set(q.id, i);
              }
          lit = lit.concat([...o.sparks].map((p) => [p.x, p.y, i])).filter((p) => i - p[2] < 4);
          const d = o.threads;
          if (d && !free.includes(t.id) && t.id !== 'shells' && i > 4)
            for (let j = i % 9; j < d.count; j += 9)
              if (d.data[j * 9 + 5] > 1) {
                const x = d.data[j * 9],
                  y = d.data[j * 9 + 1];
                assert.ok(
                  near(x, y, 0) || lit.some((p) => Math.hypot(p[0] - x, p[1] - y) < 0.06),
                  t.id + ' line out of nothing at ' + x + ', ' + y,
                );
              }
        }
      }
  for (const t of T) {
    const l = make().events(t.id);
    assert.ok(!l.includes('ring'), t.id);
    assert.ok(l.length >= 3, t.id + ' has only ' + l.length + ' events');
  }
});

test('lightning, with flashing reduced: one or two pulses at least 0.9 s of real time apart, irregular gaps, never in calm, at any speed', () => {
  const first = (s, secs, each) => {
    for (let i = 0; i < 60 * secs; i++) {
      const n = s.advance(1 / 60).steps;
      for (let k = 0; k < n; k++) s.step();
      each(i / 60, s.frame(0));
    }
  };
  for (const speed of ['lethargic', 'theme', 'zippy'])
    for (let seed = 1; seed <= 3; seed++) {
      const s = make({ reduceFlashing: true }),
        at = [];
      s.S.speed = speed;
      s.reset('thunder', seed);
      let id = 0,
        last = 0,
        dir = 0,
        peaks = [],
        born = 0;
      first(s, 150, (t, f) => {
        const b = s.S.em.filter((e) => e.role === 'bolt');
        assert.ok(b.length <= 1);
        if (b[0] && b[0].id !== id) {
          id = b[0].id;
          at.push(t);
          last = 0;
          dir = 0;
          peaks = [];
          born = t;
        }
        if (!b[0]) return;
        const l = f.lights.find((q) => q.id === id),
          p = l ? l.power : 0,
          d = Math.sign(Math.abs(p - last) > 1e-5 ? p - last : 0);
        if (d < 0 && dir > 0) {
          peaks.push(t);
          assert.ok(peaks.length <= 2, 'pulses');
          if (peaks[1]) assert.ok(peaks[1] - peaks[0] > 0.9, 'apart ' + (peaks[1] - peaks[0]));
          else assert.ok(t - born < 0.6, 'quick rise ' + (t - born));
        }
        if (d) dir = d;
        last = p;
      });
      const gaps = at.slice(1).map((t, i) => t - at[i]);
      assert.ok(gaps.length > 2 && Math.min(...gaps) > 2.8, speed + ' ' + gaps);
      if (speed === 'theme') {
        assert.ok(Math.min(...gaps) > 5.9 && Math.max(...gaps) < 15.5, 'gaps ' + gaps);
        assert.ok(Math.max(...gaps) - Math.min(...gaps) > 3, 'no rhythm');
      }
    }
  const s = make();
  s.S.calm = true;
  s.reset('thunder', 2);
  first(s, 90, () => assert.ok(!s.S.em.some((e) => e.role === 'bolt')));
  assert.equal(s.play('bolt'), false);
});

test('ink fall: time slows down while a set enters, and only then', () => {
  for (const size of [wide, tall])
    for (const speed of ['theme', 'vary'])
      for (let seed = 1; seed <= 6; seed++) {
        const { at, tempo, hold } = pour(speed, seed, 180, null, size),
          l = slowOnes(tempo),
          id = speed + ' ' + seed;
        assert.ok(
          at.length >= 4 && Math.abs(at.length - l.length) <= 1,
          id + ' sets ' + at.length + ' slow ' + l.length,
        );
        l.forEach(([a, b], i) => {
          assert.ok(
            a - at[i] > 1 && a - at[i] < 2.3,
            id + ' slow ' + (a - at[i]) + ' s after the set began',
          );
          assert.ok(b - a >= 3 && b - a <= 5.4, id + ' slow for ' + (b - a));
          if (i)
            assert.ok(
              a - l[i - 1][1] >= 20,
              id + ' only ' + (a - l[i - 1][1]) + ' s at the normal speed',
            );
        });
        let most = 0;
        for (let i = 1; i < tempo.length; i++) {
          most = Math.max(most, Math.abs(tempo[i] - tempo[i - 1]));
          assert.ok(tempo[i] >= 0.3 - 1e-6 && tempo[i] <= 0.8 + 1e-6, id + ' overshoots');
          if (tempo[i] < 0.8 - 1e-6) assert.ok(hold[i], 'the theme may not change now');
        }
        assert.ok(most <= (0.5 * 1.5) / 2 / 60 + 1e-5, id + ' step ' + most);
        /* nothing else than a set changes the speed */
        tempo.forEach((v, i) => {
          if (Math.abs(v - 0.8) > 1e-6)
            assert.ok(
              at.some((t) => i / 60 >= t - 0.02 && i / 60 < t + 9),
              id + ' changes at ' + i / 60,
            );
        });
      }
});

test('vents: all smoke comes out at the waterline, whatever is played or touched', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++) {
      const s = make();
      s.resize(...size);
      s.reset('vents', seed);
      let fed = 0;
      const look = (n) => {
        for (let i = 0; i < n; i++)
          for (const q of s.step().sources)
            if (q.rate > 0) {
              fed++;
              assert.ok(q.y <= 0.02 && q.py <= 0.02 && q.r <= 0.03, 'smoke from y ' + q.y);
            }
      };
      look(60 * 90);
      for (const k of s.events('vents')) {
        s.play(k);
        look(60 * 14);
      }
      for (let j = -3; j <= 3; j++) {
        s.tap(j * 0.2, size[1] * 0.5);
        look(60);
        s.tap(j * 0.2, -0.1);
        look(60);
      }
      assert.ok(fed > 1000);
    }
  assert.ok(!make().events('vents').includes('ring'));
});

test('quench: all steam comes off the water itself', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 4; seed++) {
      const s = make();
      s.resize(...size);
      s.reset('quench', seed);
      let fed = 0;
      const look = (n) => {
        for (let i = 0; i < n; i++) {
          const o = s.step(),
            of = new Set(s.S.em.filter((e) => e.role === 'steam').map((e) => e.id));
          for (const q of o.sources)
            if (q.rate > 0 && of.has(Math.floor(q.id / 16))) {
              fed++;
              assert.ok(q.y <= 0.02 && q.py <= 0.02 && q.r <= 0.03, 'steam from y ' + q.y);
            }
        }
      };
      look(60 * 90);
      for (const k of s.events('quench')) {
        s.play(k);
        look(60 * 8);
      }
      for (let j = -3; j <= 3; j++) {
        s.tap(j * 0.2, size[1] * 0.5);
        look(90);
      }
      assert.ok(fed > 1000);
    }
});

test('lights: no theme ever has more than the eight the picture has room for', () => {
  for (const t of T) {
    const s = make();
    s.reset(t.id, 5);
    let most = 0;
    const look = (n) => {
      for (let i = 0; i < n; i++) {
        s.step();
        if (i % 10 === 0) most = Math.max(most, s.frame(0).lights.length);
      }
    };
    look(60 * 40);
    for (const k of s.events(t.id)) {
      s.play(k);
      look(60 * 6);
    }
    assert.ok(most <= 8, t.id + ' ' + most);
  }
});

test('lamps do not tremble: the angle of a beam and the place of every lamp go on evenly from picture to picture', () => {
  for (const t of SMOKE_THEMES)
    for (const [hz, speed, seed] of [
      [60, 'slow', 1],
      [120, 'slow', 2],
      [60, 'theme', 3],
    ]) {
      const s = make({ manual: true });
      s.resize(...(seed === 3 ? tall : wide));
      s.S.speed = speed;
      s.reset(t.id, seed);
      const seen = new Map();
      let worst = 0,
        place = 0,
        who = '',
        cones = 0;
      for (let i = 0; i < hz * 20; i++) {
        const m = s.advance(1 / hz);
        for (let k = 0; k < m.steps; k++) s.step(k);
        for (const l of s.frame(m.alpha).lights) {
          const o = seen.get(l.id),
            n = { i, x: l.x, y: l.y, d: l.cone ? l.dir : 0, v: null };
          if (o && o.i === i - 1) {
            const w = Math.atan2(Math.sin(n.d - o.d), Math.cos(n.d - o.d));
            n.v = [n.x - o.x, n.y - o.y, w];
            if (l.cone) cones++;
            if (o.v) {
              const a = Math.abs(n.v[2] - o.v[2]) * 57.3,
                b = Math.hypot(n.v[0] - o.v[0], n.v[1] - o.v[1]);
              /* a real jump is no trembling: it comes back at once when it is */ const back =
                o.w && (n.v[0] - o.v[0]) * o.w[0] + (n.v[1] - o.v[1]) * o.w[1] < 0;
              if (i > 2 && a > worst) worst = a;
              n.w = [n.v[0] - o.v[0], n.v[1] - o.v[1]];
              if (back && Math.min(b, Math.hypot(...o.w)) > place) {
                place = Math.min(b, Math.hypot(...o.w));
                who = l.id + ' at ' + (i / hz).toFixed(2);
              }
            }
          }
          seen.set(l.id, n);
        }
      }
      if (process.env.SHOW)
        console.log(
          t.id,
          hz,
          speed,
          'angle',
          worst.toFixed(4),
          'place',
          place.toFixed(5),
          who,
          cones,
        );
      assert.ok(worst < 0.1, t.id + ' angle ' + worst);
      assert.ok(place < 0.003, t.id + ' place ' + place + ' ' + who);
      if (t.id === 'beam') assert.ok(cones > 100);
    }
});

test('far shore: stars high up only, a shooting star every half to one and a half minutes, by hand and by a tap, and no other theme has any', () => {
  for (const size of [wide, tall])
    for (let seed = 1; seed <= 3; seed++) {
      const s = make();
      s.S.reduce = false;
      s.resize(...size);
      s.reset('shore', seed);
      const at = [];
      let on = 0;
      for (let i = 0; i < 300 * 60; i++) {
        const n = s.advance(1 / 60).steps;
        for (let k = 0; k < n; k++) s.step(k);
        const f = s.frame(0);
        assert.ok(f.stars && f.stars.n >= 250 && f.stars.n <= 330);
        const m = f.stars.n - s.S.starN;
        if (m > on) at.push(i / 60);
        on = m;
        for (let k = s.S.starN; k < f.stars.n; k++) {
          const o = k * 8;
          assert.ok(
            f.stars.d[o + 1] > size[1] * 0.45 && f.stars.d[o + 3] > 0,
            'a shooting star in the mist',
          );
        }
        if (i === 0)
          for (let k = 0; k < f.stars.n; k++)
            assert.ok(f.stars.d[k * 8 + 1] >= 0.42, 'a star too low');
      }
      for (let i = 1; i < at.length; i++)
        assert.ok(at[i] - at[i - 1] > 28 && at[i] - at[i - 1] < 95, 'pause ' + (at[i] - at[i - 1]));
      assert.ok(at.length >= 3, 'only ' + at.length);
    }
  const s = make();
  s.reset('shore', 2);
  const n = () => s.frame(0).stars.n - s.S.starN,
    free = () => {
      for (let i = 0; i < 200; i++) s.step(i);
    };
  assert.ok(s.events('shore').includes('meteor'));
  s.play('meteor');
  s.step(0);
  assert.equal(n(), 1);
  free();
  assert.equal(n(), 0);
  s.tap(0.3, 0.9);
  s.step(0);
  assert.equal(n(), 1);
  free();
  s.tap(0.3, 0.3);
  s.step(0);
  assert.equal(n(), 0);
  for (const t of T)
    if (t.id !== 'shore') {
      s.reset(t.id, 1);
      for (let i = 0; i < 60; i++) s.step(i);
      assert.equal(s.frame(0).stars, null, t.id);
    }
});
