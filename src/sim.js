/* The scene: clock, paths, emitters, events, crossings, sparks, lights and the flash limiter. No drawing here and no GL; runs under Node.

   Two clocks. Real time drives the tempo, the theme change and the flash limiter (advance, frame). Simulated time drives everything
   that moves (step), always in steps of 1/60 s, so what happens does not depend on the frame rate.
   Paths are kept one step ahead, so that a picture between two steps shows emitters where they really are. */
(function () {
  const TAU = Math.PI * 2,
    H = 1 / 60,
    SLICE = 1 / 240,
    FLOOR = 0.2,
    MAXSRC = 32,
    TURN = 4.6;
  /* the constant speeds, as shares of real time */
  const SPEEDS = { lethargic: 0.25, slow: 0.5, normal: 0.8, fast: 1.15, zippy: 1.7 };
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x)),
    mix = (a, b, t) => a + (b - a) * t;
  const sm = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const wrap = (a) => a - TAU * Math.round(a / TAU);
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /* volume of a ball of radius r below the surface, its centre at height y */
  function submerged(r, y) {
    const d = clamp(r - y, 0, 2 * r);
    return (Math.PI * d * d * (3 * r - d)) / 3;
  }
  /* a list whose objects are used again, so that a step makes no garbage */
  function pool(make) {
    const all = [],
      live = [];
    return {
      live,
      clear() {
        live.length = 0;
      },
      take() {
        const i = live.length;
        if (!all[i]) all[i] = make();
        live.push(all[i]);
        return all[i];
      },
    };
  }

  /* brightness that may turn round (brighter to darker or back) at most once per gap seconds of real time */
  function limiter(gap) {
    const L = { out: 0, val: 0, dir: 0, since: 9, pace: 3.5, gap };
    L.to = (want, dt) => {
      L.since += dt;
      const d = want - L.val,
        s = Math.sign(d);
      if (s && s !== L.dir) {
        if (L.since >= L.gap || !L.dir) {
          L.dir = s;
          L.since = 0;
        } else return (L.out += (L.val - L.out) * (1 - Math.exp(-dt * 14)));
      }
      L.val += clamp(d, -dt * L.pace * Math.max(1, L.val), dt * L.pace * Math.max(1, L.val));
      return (L.out += (L.val - L.out) * (1 - Math.exp(-dt * Math.max(14, L.pace * 1.2))));
    };
    return L;
  }

  /* The setting "Reduce flashing". Off: the full effect of every theme. On: no patch of the picture reaches three flashes a second (WCAG 2.3.1).
     This is what it starts with; opts.reduceFlashing overrules it, S.reduce changes it at any time, reduced motion always switches it on.
     All it does hangs on S.easy, which goes from 0 (full) to 1 (calm): haste(), ripple and dawn waves in blend(), afterwaves and spray in plash(),
     lightning, the salvos of quench, the opening of shells, how fast lamps may turn, and the guard in flash(). */
  const REDUCE_FLASHING = false;

  function create(themes, opts) {
    opts = opts || {};
    const byId = (id) => themes.find((t) => t.id === id) || themes[0];
    let R = rng(opts.seed || 1),
      RC = rng((opts.seed || 1) ^ 0x5bd1e995),
      RB = rng((opts.seed || 1) ^ 0x2f6b1d3d),
      RS = rng((opts.seed || 1) ^ 0x71c3a9e5),
      th = themes[0],
      hw = 1.333,
      top = 1.05,
      bottom = -0.45,
      span =
        null /* left and right end of the whole picture, where the scene has only a part of it */,
      nid = 1;
    const U = (a, b) => a + (b - a) * R(),
      pick = (l) => l[Math.floor(R() * l.length)],
      sign = () => (R() < 0.5 ? -1 : 1);
    const weigh = (o, last) => {
      const l = Object.entries(o).map(([k, v]) => [k, k === last ? v * 0.35 : v]);
      let s = 0;
      for (const x of l) s += x[1];
      s *= R();
      for (const x of l) if ((s -= x[1]) <= 0) return x[0];
      return l[0][0];
    };
    const S = {
      reduce: opts.reduceFlashing == null ? REDUCE_FLASHING : !!opts.reduceFlashing,
      forced: false,
      easy: 0,
      t: 0,
      n: 0,
      tempo: 0.3,
      phase: 'fast',
      left: 8,
      speed: 'theme',
      mode: 'normal',
      freeze: false,
      calm: false,
      day: false,
      dawn: 0,
      sparks: 'theme',
      lights: 'theme',
      water: 1,
      manual: !!opts.manual,
      changes: 0,
      em: [],
      bub: [],
      heave: [],
      ev: [],
      jobs: [],
      keys: [],
      push: null,
      last: '',
      lastEvent: '',
      wiped: null,
      wipeSeen: false,
      oldId: 0,
      byOld: false,
      nextEvent: 0,
      crossings: 0,
      crossLog: [],
      gain: 1,
      count: 0,
    };

    const guarded = () => S.reduce || S.forced || S.calm;

    /* ---- parameters and their cross-fade, in real time ---- */
    const copy = (p) => {
      if (Array.isArray(p)) return p.map(copy);
      if (typeof p !== 'object') return p;
      const o = {};
      for (const k in p) o[k] = copy(p[k]);
      return o;
    };
    const ease = (o, a, b, u) => {
      for (const k in b)
        if (typeof b[k] === 'object') ease(o[k], a[k], b[k], u);
        else o[k] = mix(a[k], b[k], u);
    };
    const params = copy(themes[0].p);
    let from = copy(themes[0].p),
      to = themes[0].p,
      fade = 1;
    const FADE = 3.6;
    /* after a change of theme the smoke of the old one goes in GONE real seconds, slowly at first, whatever the life the new one gives its own. This is the share of it that is left after w seconds */
    const GONE = 4.5,
      left = (w) => Math.exp(-(0.3 * w + 0.3 * w * w)),
      wipe = { first: false, keep: 1, back: 1 };
    const blend = () => {
      ease(params, from, to, sm(0, 1, fade));
      if (cast().tune) cast().tune(params, sm(0, 1, fade));
      /* the echo's delays drift a little, at most 0.05 s per second, so that a layer never runs backwards */
      const e = S.t;
      if (params.delay[2] > 0) {
        const m = params.delay[2] / 0.22;
        params.delay[2] += 0.035 * m * Math.sin(e * 0.61 + 1);
        params.delay[1] = Math.min(
          0.5,
          params.delay[1] + (0.02 * Math.sin(e * 0.43) + 0.045 * S.spread) * m,
        );
      }
      /* tall waves between a bright sky and dark water would be hard stripes: at dawn such a theme has its own ripple and a brighter mirror */
      if (S.dawn > 0 && th.dawn) {
        params.ripple = mix(params.ripple, th.dawn[0], S.dawn * fade * mix(0.5, 1, S.easy));
        params.mirror = mix(params.mirror, th.dawn[1], S.dawn * fade);
      }
      /* atDawn: what of its smoke a theme draws differently against the bright sky */
      if (S.dawn > 0 && th.atDawn) ease(params, params, th.atDawn, S.dawn * sm(0, 1, fade));
      if (th.hush)
        params.ripple /=
          Math.max(1, S.tempo / SPEEDS.normal) **
          (th.hush * (1 + S.dawn) * sm(0, 1, fade) * S.easy);
      if (th.plash)
        params.ripple /=
          Math.max(1, S.tempo / SPEEDS.normal) ** ((1.3 + 1.3 * S.dawn) * sm(0, 1, fade) * S.easy);
      params.swell *= S.water;
      params.ripple *= S.water;
      params.waveScale = Math.min(params.reach, 1 / Math.max(0.05, S.tempo));
      if (S.sparks === 'off') params.smokeSparks = params.dust = 0;
      else if (S.sparks === 'on') params.smokeSparks = Math.max(params.smokeSparks, 90);
    };
    S.spread = 0;

    /* ---- clock ----
       Time runs at a constant speed, the theme's own or the one that was asked for, and only another choice or another theme changes it.
       With 'vary' fast and slow stretches alternate and take no notice of what the smoke is doing: under seven changes a minute. Every
       change takes about three seconds and is eased at both ends. */
    const ramp = { a: 0.3, m: 0, b: 0.3, T: 1, t: 1 };
    let acc = 0,
      slack = 0,
      base = 0.3,
      stop = 1;
    const go = (b, T) => {
      const k = clamp(ramp.t / ramp.T, 0, 1),
        m = k < 1 ? slope(k) / ramp.T : 0;
      ramp.a = value(k);
      ramp.m = m * T;
      ramp.b = b;
      ramp.T = T;
      ramp.t = 0;
    };
    const value = (k) => {
      const q = 1 - k;
      return (1 + 2 * k) * q * q * ramp.a + k * q * q * ramp.m + k * k * (3 - 2 * k) * ramp.b;
    };
    const slope = (k) => 6 * k * (k - 1) * (ramp.a - ramp.b) + (1 - 4 * k + 3 * k * k) * ramp.m;
    const wanted = () => {
      const m = S.speed === 'theme' ? th.speed : S.speed;
      return th.clock === 'set' && (S.speed === 'theme' || m === 'vary')
        ? 'set'
        : m === 'vary' || SPEEDS[m]
          ? m
          : 'normal';
    };
    /* 'set': a constant speed, but time slows down while a new set enters. The set itself says when (slowdown), no timer beside it. Eased over two
       real seconds each way, slow for 3.2 to 4.6 in between. S.hold: slow, or a set is still coming in, so no moment to change the theme */
    const slowdown = () => {
      /* a picture that stands still is prepared at the usual speed */
      if (S.calm) return;
      if (S.mode !== 'set' || S.phase === 'slow') return;
      S.phase = 'slow';
      S.changes++;
      S.left = 2 + 3.2 + 1.4 * RC();
      go(goal(), 2);
    };
    const goal = () =>
      S.mode === 'set'
        ? S.phase === 'slow'
          ? th.slow
          : SPEEDS[th.speed]
        : S.mode !== 'vary'
          ? SPEEDS[S.mode]
          : S.phase === 'slow'
            ? S.slow
            : th.peak;
    const turn = (phase) => {
      S.phase = phase;
      S.changes++;
      if (phase === 'slow') {
        S.slow = clamp(th.slow * (0.95 + 0.4 * RC()), FLOOR, 0.6);
        S.left = 6 + 3 * RC();
      } else S.left = 12.5 + 6 * RC();
      go(goal(), 3);
    };
    function tick(dt) {
      if (S.freeze) letGo();
      if (cast().always) cast().always(dt);
      S.easy = clamp(S.easy + (guarded() ? dt : -dt) / 0.25, 0, 1);
      if (S.mode !== wanted()) {
        S.mode = wanted();
        S.phase = 'fast';
        S.left = 12.5 + 6 * RC();
        go(goal(), 3);
      }
      ramp.t += dt;
      base = ramp.t >= ramp.T ? ramp.b : value(ramp.t / ramp.T);
      stop += clamp((S.freeze ? 0 : 1) - stop, -dt / 0.6, dt / 0.8);
      S.tempo = Math.max(FLOOR, base) * sm(0, 1, stop);
      if (S.mode === 'vary' && !S.freeze && !S.manual) {
        S.left -= dt;
        if (S.left <= 0) turn(S.phase === 'slow' ? 'fast' : 'slow');
      }
      if (S.mode === 'set' && S.phase === 'slow' && !S.freeze) {
        S.left -= dt;
        if (S.left <= 0) {
          S.phase = 'fast';
          S.changes++;
          go(goal(), 2);
        }
      }
      S.hold = (S.mode === 'set' && (S.phase === 'slow' || ramp.t < ramp.T)) || S.t < S.pouring;
      if (fade < 1) fade = Math.min(1, fade + dt / FADE);
      S.dawn = clamp(S.dawn + (S.day ? dt : -dt) / 1.5, 0, 1);
      acc += dt * S.tempo;
    }
    const adv = { steps: 0, alpha: 0 };
    function advance(dt) {
      dt = clamp(dt, 0, 0.1);
      real += dt;
      slack += dt;
      while (slack >= SLICE - 1e-9) {
        slack -= SLICE;
        tick(SLICE);
      }
      let n = Math.floor(acc / H + 1e-9);
      acc -= n * H;
      n = Math.min(n, api.maxSteps);
      adv.steps = n;
      adv.alpha = clamp(acc / H, 0, 1);
      return adv;
    }
    /* real time that has passed since the last picture */
    let real = 5;

    /* ---- emitters ----
       x, y: now. px, py: a step ago. nx, ny: a step ahead, where the path already is. age, ttl: simulated seconds */
    const emitter = (o) => {
      const e = {
        id: nid++,
        kind: 0,
        x: 0,
        y: 0,
        nx: 0,
        ny: 0,
        px: 0,
        py: 0,
        vx: 0,
        vy: 0,
        r: 0.04,
        rate: 0,
        heat: 0,
        swirl: 0,
        jet: [0, 0],
        push: 1,
        colour: [1, 1, 1],
        layer: -1,
        on: true,
        level: 0,
        leave: false,
        rise: 0.8,
        age: 0,
        ttl: 1e9,
        visible: 1,
        glow: 1,
        body: [1, 1, 1],
        light: null,
        sparks: 0,
        owed: 0,
        solid: true,
        sub: null,
        below: false,
        move: null,
        trail: null,
        head: 0,
        th,
        seed: U(0, 99),
        ...o,
      };
      e.px = e.nx = e.x;
      e.py = e.ny = e.y;
      e.sub = seen(e, e.y);
      e.below = e.y < 0;
      if (e.move) e.move(e, H);
      S.em.push(e);
      return e;
    };
    /* volume that dents the surface: all of the submerged part near it, less and less as the body sinks away and the water closes */
    const seen = (e, y) =>
      submerged(e.r, y) * Math.exp(-Math.max(0, -y - e.r) / (1.6 * e.r + 0.03));

    /* free flight. The heading chases a point with a spring that is not damped enough, so it overshoots and corrects; that is what
       makes it look drunk. Speed is traded for height. o: lo, hi speeds, g the exchange, k and c spring and damping, tipsy */
    function fly(e, h) {
      const f = e.f,
        small = clamp(hw / 1.1, 0.62, 1),
        wet = e.ny < 0;
      f.left -= h;
      const gap = Math.hypot(f.ax - e.nx, f.ay - e.ny);
      if (gap < f.near || f.left <= 0) f.aim(e, f);
      let v2 = f.mid * f.mid + 2 * f.g * (top * 0.5 - e.ny);
      let want = clamp(Math.sqrt(Math.max(v2, 0)), f.lo, f.hi) * small;
      if (wet) want = clamp(want, f.lo, f.wet);
      f.v += (want - f.v) * (1 - Math.exp(-h * (wet && f.v > want ? 7 : 3.2)));
      f.v = Math.max(f.v, f.lo * 0.62);
      const tm = S.t,
        wob =
          f.tipsy *
          (Math.sin(tm * 2.3 + e.seed) * 0.6 +
            Math.sin(tm * 3.7 + e.seed * 2.1) * 0.35 +
            Math.sin(tm * 0.9 + e.seed * 3.3) * 0.5);
      let acc;
      if (f.loop > 0) {
        acc = (f.dir * clamp(f.v / f.rad, 2, TURN * 0.94) - f.w) * 9;
        f.loop -= Math.abs(f.w) * h;
      } else acc = f.k * wrap(Math.atan2(f.ay - e.ny, f.ax - e.nx) + wob - f.a) - f.c * f.w;
      /* near an edge, turn hard towards the inside. The distance needed is that of the tightest turn */
      const R0 = f.v / f.max,
        cs = Math.cos(f.a),
        sn = Math.sin(f.a),
        mx = hw - e.r - 0.02,
        hi = top - e.r - 0.05,
        lo = f.under ? bottom * f.deep : 0.05;
      let need = false;
      const wall = (gap, out) => {
        if (gap < 0 && out > -0.35) need = true;
        else if (
          out > 0 &&
          gap < R0 * (1 - Math.sqrt(Math.max(0, 1 - out * out))) * 1.25 + f.v * 0.33 * out + 0.015
        )
          need = true;
      };
      wall(mx - e.nx, cs);
      wall(mx + e.nx, -cs);
      wall(hi - e.ny, sn);
      wall(e.ny - lo, -sn);
      /* which way round is decided once and kept until the way is clear, or two edges in a corner would argue */
      if (need) {
        if (!f.veer) f.veer = Math.sign(wrap(Math.atan2(top * 0.45 - e.ny, -e.nx) - f.a)) || 1;
        acc = (f.veer * f.max - f.w) * 26;
        f.loop = 0;
      } else f.veer = 0;
      f.w = clamp(f.w + acc * h, -f.max, f.max);
      f.a += f.w * h;
      e.nx += Math.cos(f.a) * f.v * h;
      e.ny += Math.sin(f.a) * f.v * h;
    }
    const pilot = (o) => ({
      ax: 0,
      ay: 0.5,
      near: 0.16,
      left: 0,
      a: U(0, TAU),
      w: 0,
      v: 0.4,
      lo: 0.3,
      hi: 1.6,
      mid: 0.8,
      wet: 0.5,
      g: 0.8,
      k: 15,
      c: 3,
      max: TURN,
      tipsy: 0.6,
      deep: 0.62,
      loop: 0,
      dir: 1,
      rad: 0.2,
      dives: 0,
      since: 0,
      up: true,
      ...o,
    });
    const aimAt = (f, x, y, secs) => {
      f.ax = clamp(x, -hw * 0.82, hw * 0.82);
      f.ay = y;
      f.left = secs;
    };
    /* is this emitter behind on its crossings? */
    const due = (e) => (e.age * e.th.cross) / 60 - e.cross > 0.8;

    function cometAim(e, f) {
      const side =
        e.nx > hw * 0.35
          ? -1
          : e.nx < -hw * 0.35
            ? 1
            : R() < 0.7
              ? Math.sign(Math.cos(f.a)) || 1
              : -Math.sign(Math.cos(f.a));
      if (e.ny < 0) f.wasIn = true;
      else if (f.wasIn && e.ny > 0.03) {
        f.wasIn = f.under = false;
      }
      if (e.ny < 0.02) {
        aimAt(f, e.nx + side * U(0.25, 0.7), top * U(0.55, 0.88), 1.5);
        f.up = true;
        return;
      }
      if (f.up) {
        f.up = false;
        f.dives++;
        f.since++;
        if (e.dive || due(e)) {
          e.dive = false;
          f.under = true;
          f.since = 0;
          aimAt(f, e.nx + side * U(0.25, 0.6), bottom * U(0.34, 0.5), 2.6);
        } else aimAt(f, e.nx + side * U(0.5, 1.3), top * U(0.1, 0.34), 1.9);
      } else {
        f.up = true;
        aimAt(f, e.nx + side * U(0.2, 0.9), top * U(0.62, 0.9), 2);
        if (R() < 0.2 && f.v > 0.8) loop(f);
      }
    }
    const loop = (f) => {
      f.loop = TAU * U(0.95, 1.1);
      f.dir = Math.abs(f.w) > 0.6 ? Math.sign(f.w) : sign();
      f.rad = U(0.17, 0.24);
    };
    function wanderAim(e, f) {
      if (e.ny > 0) f.under = false;
      if (e.ny > 0 && (e.dive || due(e))) {
        e.dive = false;
        f.under = true;
        aimAt(f, e.nx + U(-0.35, 0.35), -0.1, 4.5);
        return;
      }
      for (let i = 0; i < 6; i++) {
        aimAt(f, U(-0.7, 0.7) * hw, top * U(0.07, 0.4), U(2.4, 4));
        const d = Math.hypot(f.ax - e.nx, f.ay - e.ny);
        if (d > 0.4 && Math.abs(f.ax - e.nx) > 0.25) break;
      }
    }

    /* ---- casts ---- */
    const later = (secs, fn) => S.jobs.push([S.t + secs, fn]);
    const scale = () => clamp(hw / 1.333, 0.45, 1.5);
    /* a place in the row of lamps under the water, one colour each */
    const row = (n, share, step, depth, o) => {
      const h0 = R(),
        dir = sign();
      S.vents = [];
      for (let i = 0; i < n; i++) {
        const c = hsv(h0 + dir * i * U(step[0], step[1]), o.pure),
          x = (((i + 0.5) / n) * 2 - 1) * hw * share + U(-0.05, 0.05);
        S.vents.push(
          emitter({
            y: -th.depth * U(depth[0], depth[1]),
            solid: false,
            colour: c,
            body: c.map((v) => mix(v, 1, 0.12)),
            beat: 0,
            role: 'lamp',
            ...o.lamp,
            x,
            home: x,
            light: { ...o.light, colour: c.map((v) => mix(v, 1, o.light.tint || 0.08)) },
          }),
        );
      }
    };
    const order = (n, d) => Array.from({ length: n }, (_, i) => (d > 0 ? i : n - 1 - i));

    /* Everything that belongs to one cast is here and only here: enter (set-up), habits (what it does by itself, each step), smoke (colour
       of smoke that belongs to no emitter), layer (its colour channel), events (its own, by name), and its answers to a touch: touch(e) for
       one of its emitters, air(x, y) for an empty place, wet(x) for the water. still: no outside force ever moves the air, so of the events
       common to all only those of the water apply. without: common events that do not suit it. common: the only common ones
       that do. air and tap work without them. rest: pause between its events, s */
    const WATER = ['skip', 'fish'];
    const CAST = {
      /* ink wells up out of the surface into a medium at rest. Long releases that begin with a head and leave a stem, and single drops
         between them; the unevenness of the source is all the turbulence there is */
      ink: {
        still: true,
        rest: [5, 11],
        /* above the normal speed the strands rush past: the cloud between them fills up, so that no place flickers */
        tune(p, f) {
          const g = clamp((haste() - 1) / 1.1, 0, 1) * f;
          p.veil = mix(p.veil, 1, g);
          p.fray *= 1 - 0.45 * g;
          p.face *= 1 - 0.4 * g;
        },
        enter() {
          const c = th.pigments.slice(),
            a = c.splice(Math.floor(R() * c.length), 1)[0],
            far = c.filter((x) => {
              const s = (p) => Math.max(...p),
                d = x.reduce((q, v, i) => q + Math.abs(v / s(x) - a[i] / s(a)), 0);
              return d > 0.7;
            });
          S.inks = [a, pick(far.length ? far : c)];
          S.well = U(1, 2);
          S.drop = U(0.4, 1);
          S.lastX = 9;
          for (const c of S.inks) well(CAST.ink.place(), c, { T: U(6, 11), size: U(1, 1.4) });
        },
        /* somewhere along the line that is not where ink is already rising */
        place() {
          let best = 0,
            bs = -9;
          for (let i = 0; i < 9; i++) {
            const x = U(-0.84, 0.84) * hw;
            let g = Math.min(0.9, Math.abs(x - S.lastX));
            for (const e of S.em) if (e.role === 'well') g = Math.min(g, Math.abs(x - e.x));
            g += U(0, 0.25);
            if (g > bs) {
              bs = g;
              best = x;
            }
          }
          return (S.lastX = best);
        },
        habits(h) {
          let on = 0,
            left = 0;
          for (const e of S.em)
            if (e.role === 'well' && !e.leave) {
              on++;
              left = Math.max(left, e.ttl - e.age);
            }
          const most = scale() > 0.8 ? 3 : 2;
          S.well -= h;
          if (
            (S.well <= 0 && on < most) ||
            (!on && S.well > 0.6) ||
            (on === 1 && left < 0.8 && S.well > 0.8)
          ) {
            S.well = U(1.7, 4.4);
            well(CAST.ink.place(), R() < 0.62 ? S.inks[0] : S.inks[1], { T: U(4, 12) });
          }
          S.drop -= h;
          if (S.drop <= 0) {
            S.drop = U(1.6, 4.5) / Math.sqrt(scale());
            drop(CAST.ink.place(), pick(S.inks));
          }
        },
        smoke: () => pick(S.inks),
        events: {
          sweep() {
            const d = sign(),
              n = Math.round(4 * scale()) + 1,
              c = pick(S.inks);
            for (const [k, i] of order(n, d).entries())
              later(k * 1.3, () =>
                well((((i + 0.5) / n) * 2 - 1) * hw * 0.84 + U(-0.04, 0.04), c, {
                  T: U(2.6, 4),
                  size: 0.85,
                }),
              );
            S.well = n * 1.3 + 2;
            return event('sweep', () => {}, n * 1.3);
          },
          middle() {
            const n = scale() > 0.8 ? 5 : 3,
              m = (n - 1) / 2;
            for (let i = 0; i < n; i++)
              later(Math.abs(i - m) * 2.2, () =>
                well(((i - m) / (m + 0.5)) * hw * 0.8, S.inks[Math.abs(i - m) % 2], {
                  T: U(3.4, 5),
                  size: i === m ? 1.25 : 0.9,
                }),
              );
            S.well = m * 2.2 + 3;
            return event('middle', () => {}, m * 2.2 + 1);
          },
          pairs() {
            const x = U(-0.45, 0.45) * hw,
              g = U(0.06, 0.1),
              T = U(5, 8);
            for (const s of [-1, 1]) well(x + s * g, S.inks[s < 0 ? 0 : 1], { T });
            S.well = T * 0.6;
            return event('pairs', () => {}, 3);
          },
          cluster() {
            const x = U(-0.55, 0.55) * hw,
              w = Math.min(0.42, hw * 0.4),
              c = pick(S.inks),
              d = sign();
            for (let i = 0; i < 14; i++)
              later(i * 0.17 + U(0, 0.14), () =>
                drop(
                  x + d * (i / 6.5 - 1) * w + U(-0.05, 0.05),
                  i % 5 === 3 ? pick(S.inks) : c,
                  U(0.5, 0.85),
                ),
              );
            return event('cluster', () => {}, 2.6);
          },
          bloom() {
            well(CAST.ink.place() * 0.6, pick(S.inks), { T: U(7, 11), size: 1.75 });
            S.well = Math.max(S.well, 4);
            return event('bloom', () => {}, 5);
          },
        },
        air(x, y) {
          emitter({
            role: 'drop',
            x,
            y: Math.max(0.02, y),
            r: 0.04,
            visible: 0,
            solid: false,
            rate: 18,
            heat: 1,
            jet: [0, 0.2],
            colour: pick(S.inks),
            rise: 0.08,
            fall: 0.14,
            ttl: 0.2,
          });
          return 'puff';
        },
        wet(x) {
          drop(x, pick(S.inks), 1);
        },
      },

      echo: {
        layer: 0,
        smoke: () => [1, 0, 0],
        enter() {
          const lead = emitter({
            x: U(-0.4, 0.4) * hw,
            y: top * 0.22,
            r: U(th.r[0], th.r[1]) * 1.15,
            rate: 19,
            heat: 1,
            jet: [0, 0.3],
            colour: [1, 0, 0],
            layer: 0,
            body: [1, 0.2, 0.12],
            glow: 0.55,
            dry: 1,
            f: pilot({
              lo: th.fly[0],
              hi: th.fly[1],
              mid: 0.27,
              wet: 0.24,
              g: 0.02,
              k: 5,
              c: 2.4,
              max: 1.9,
              tipsy: 0.5,
              deep: 0.3,
              near: 0.12,
              aim: wanderAim,
            }),
            move: fly,
            cross: 0,
            old: new Float32Array(256),
            role: 'lead',
          });
          /* the copies follow the leader's own track, late, a little beside it */
          for (const ch of [2, 1])
            emitter({
              x: lead.x,
              y: lead.y,
              r: lead.r * 1.04,
              rate: 19,
              colour: ch === 2 ? [0, 0, 1] : [0, 1, 0],
              layer: ch,
              push: 0,
              body: ch === 2 ? [0.15, 0.3, 1] : [0.12, 1, 0.3],
              glow: 0.4,
              dry: 1,
              of: lead,
              role: 'copy',
              swim: U(0, 99),
              move(e) {
                const l = e.of,
                  back = params.delay[ch] / H || 0,
                  i = Math.floor(back),
                  u = back - i,
                  a = (((l.head - 1 - i) % 128) + 128) % 128,
                  b = (a + 127) % 128,
                  own =
                    (0.018 + 0.016 * (ch === 1 ? 1 : 0)) * (1 + 1.6 * S.spread) * sm(0, 1.5, e.age);
                if (S.n - l.born <= back + 1) {
                  e.nx = l.x;
                  e.ny = l.y;
                  return;
                }
                e.nx = mix(l.old[a * 2], l.old[b * 2], u) + own * Math.sin(S.t * 0.7 + e.swim);
                e.ny =
                  mix(l.old[a * 2 + 1], l.old[b * 2 + 1], u) +
                  own * 0.8 * Math.sin(S.t * 0.53 + e.swim * 2);
              },
            });
        },
        events: {
          dive: () => dive(),
          spread() {
            S.spreadTo = 1;
            later(U(6, 9), () => {
              S.spreadTo = 0;
            });
            return E.vortex();
          },
          sweep: () => puffs(),
        },
        touch() {
          fire('dive');
          return 'dive';
        },
      },

      comet: {
        smoke: () => th.smoke,
        enter() {
          comet(0);
        },
        /* zippy: the light of the comet runs over smoke that whirls past just as fast. Softer contrast, so that no spot flickers */
        tune(p, f) {
          const g = clamp((haste() - 1.44) / 0.68, 0, 1) * f;
          p.detail *= 1 - 0.5 * g;
          p.ext *= 1 - 0.22 * g;
          p.rim *= 1 - 0.4 * g;
          p.bloom *= 1 - 0.3 * g;
        },
        events: {
          dive: () => dive(),
          burst: () => burst(lead()),
          sweep: () => puffs(),
          loop() {
            const e = lead();
            if (!e) return E.vortex();
            if (e.ny < 0.16) {
              later(0.5, () => CAST.comet.events.loop());
              return true;
            }
            loop(e.f);
            e.f.v = Math.max(e.f.v, 0.85);
            return true;
          },
          companion() {
            if (S.em.filter((e) => e.role === 'comet' && !e.leave).length > 1)
              return CAST.comet.events.loop();
            comet(1);
            return true;
          },
        },
        touch(e) {
          burst(e);
          return 'burst';
        },
        air(x, y) {
          E.ring(x, y);
          if (S.sparks !== 'off')
            later(0.05, () => {
              for (let i = 0; i < 12; i++) {
                const a = U(0, TAU),
                  v = U(0.1, 0.5);
                spark(
                  x,
                  y,
                  Math.cos(a) * v,
                  Math.sin(a) * v,
                  U(0.5, 1.1),
                  0.003,
                  [1, 0.62, 0.22],
                  sign() * 2,
                );
              }
            });
          return 'puff';
        },
      },

      /* columns of smoke that turn on, breathe for a good while and turn off again. The smoke begins at the surface, above its lamp */
      vents: {
        rest: [7, 14],
        without: ['downdraft', 'ring'],
        smoke: () => pick(S.vents).colour,
        enter() {
          row(
            clamp(Math.round(U(th.count[0], th.count[1] + 0.49) * scale()), 3, 7),
            0.86,
            [0.1, 0.17],
            [0.8, 1.15],
            {
              pure: th.pure,
              lamp: { r: 0.042, visible: 0.85, glow: 0.5, dim: 0.35, full: 1.5, move: lampMove },
              light: {
                power: 0.8,
                z: 0.02,
                r: 0.1,
                base: 0.06,
                tint: 0.75,
                dir: Math.PI / 2,
                cone: 0.8,
                soft: 0.6,
                shadow: 0.3,
              },
            },
          );
          for (const v of S.vents) v.slow = true;
          S.vent = U(2, 3.5);
          S.lastVent = -1;
          column(pick(S.vents), U(8, 11));
        },
        habits(h) {
          const l = S.vents,
            on = l.filter((v) => v.col),
            most = Math.min(3, l.length - 1),
            left = on.reduce((m, v) => Math.max(m, v.col.ttl - v.col.age), 0);
          S.vent -= h;
          if ((S.vent > 0 && (on.length > 1 || left > 0.9)) || on.length >= most) return;
          /* away from those already on, so that each has room to stand */
          let v = null,
            bs = -9;
          for (const q of l)
            if (!q.col && !q.leave) {
              let g = Math.min(0.8, ...on.map((o) => Math.abs(o.x - q.x))) + U(0, 0.3);
              if (S.t - (q.off || -9) < 2 || l.indexOf(q) === S.lastVent) g -= 0.5;
              if (g > bs) {
                bs = g;
                v = q;
              }
            }
          if (!v) return;
          S.lastVent = l.indexOf(v);
          column(v, U(th.on[0], th.on[1]));
          S.vent = U(3.6, 7.6);
        },
        /* how long until no more than one of those now on is left. An order waits for that: it never cuts a column short */
        wait() {
          const l = S.vents
            .filter((v) => v.col)
            .map((v) => v.col.ttl - v.col.age + 0.5)
            .sort((a, b) => b - a);
          return Math.max(0.3, l[1] || 0);
        },
        /* orders of turning on: groups of vents, one group every gap seconds */
        turns(name, groups, gap) {
          const w = CAST.vents.wait();
          groups.forEach((g, k) => {
            for (const i of g) later(w + k * gap, () => column(S.vents[i], 6));
          });
          S.vent = w + groups.length * gap;
          return event(name, () => {}, S.vent / 0.62);
        },
        events: {
          sweep: () =>
            CAST.vents.turns(
              'sweep',
              order(S.vents.length, sign()).map((i) => [i]),
              2.6,
            ),
          middle() {
            const n = S.vents.length,
              m = (n - 1) / 2,
              g = [];
            for (let i = 0; i < n; i++)
              (g[Math.floor(Math.abs(i - m))] = g[Math.floor(Math.abs(i - m))] || []).push(i);
            return CAST.vents.turns('middle', g, 5.4);
          },
          pairs() {
            const n = S.vents.length,
              g = [];
            for (let i = 0; i < Math.ceil(n / 2); i++) g.push([...new Set([i, n - 1 - i])]);
            return CAST.vents.turns('pairs', g, 5.4);
          },
        },
        touch(v) {
          if (v.role !== 'lamp') return null;
          if (v.col) v.col.ttl = Math.min(v.col.ttl, v.col.age);
          else column(v, U(5, 8));
          return 'vent';
        },
        /* a push of air from the finger outwards. It brings no smoke of its own */
        air(x, y) {
          return (
            event(
              'push',
              (e, t) => {
                const k = sm(0, 0.08, t) * sm(0.6, 0.2, t);
                source({ id: e.id, x, y, r: 0.1, sink: -0.55 * k, soft: 0 });
              },
              0.6,
            ) && 'push'
          );
        },
        wet(x) {
          let v = null;
          for (const q of S.vents) if (!v || Math.abs(q.x - x) < Math.abs(v.x - x)) v = q;
          if (v && Math.abs(v.x - x) < 0.12) CAST.vents.touch(v);
        },
      },

      breath: {
        smoke: () => pick(S.vents).colour,
        enter() {
          const n = clamp(Math.round(U(th.count[0], th.count[1] + 0.49) * scale()), 2, 6);
          row(n, 0.84, [0.11, 0.18], [0.85, 1.15], {
            pure: 0.93,
            lamp: { r: 0.026, visible: 0.7, glow: 0.6, move: lampMove, fades: 1.6 },
            light: { power: 1.1, z: 0.12, r: 0.08, base: 0.5 },
          });
          S.vent = 0.3;
          if (S.bub.length < 3)
            for (let i = 0, m = Math.round(6 * scale()) + 1; i < m; i++) {
              const v = S.vents[i % n],
                b = bubble(v.x + U(-0.1, 0.1), { colour: v.colour, high: U(0.6, 0.95) });
              if (b) {
                b.state = 'free';
                b.t = 2;
                b.dome = 0;
                b.shut = true;
                b.r = b.R;
                b.y = mix(b.r * 1.3, b.pop * 0.8, (i + R()) / m);
                b.vy = b.rise;
              }
            }
        },
        habits(h) {
          S.vent -= h;
          if (S.vent <= 0) {
            const n = S.bub.length,
              few = n < th.live[0] * scale(),
              many = n >= th.live[1] * scale() + 1;
            if (!many) site(pick(S.vents));
            S.vent = (U(th.every[0], th.every[1]) * (few ? 0.55 : 1)) / Math.max(0.6, scale());
          }
        },
        events: {
          sweep() {
            const d = sign(),
              n = S.vents.length,
              len = n * 0.5;
            order(n, d).forEach((i, k) => later(k * 0.5, () => site(S.vents[i], { grow: 0.9 })));
            return event(
              'sweep',
              (e, t) =>
                source({
                  id: e.id,
                  x: d * hw * (-1 + (2 * t) / len),
                  y: top * 0.3,
                  r: 0.22,
                  jx: d * 0.45,
                  soft: 0.08,
                }),
              len,
            );
          },
          string() {
            const v = pick(S.vents),
              z0 = U(0, TAU),
              n = Math.round(U(6, 8));
            for (let i = 0; i < n; i++)
              later(i * 0.36, () =>
                site(v, {
                  R: U(0.024, 0.036),
                  grow: 0.3,
                  high: clamp(0.3 + i * 0.08 + U(-0.05, 0.05), 0.2, 0.95),
                  zig: z0 - i * 0.5,
                  skin: 0.8,
                }),
              );
            return event('string', () => {}, n * 0.36);
          },
          giant() {
            site(pick(S.vents), {
              R: Math.min(0.19, hw * 0.2),
              grow: 3,
              high: U(0.6, 0.85),
              skin: 2,
            });
            return event('giant', () => {}, 4);
          },
          join() {
            let best = null,
              bd = 0.6;
            for (const a of S.bub)
              for (const b of S.bub)
                if (a.id < b.id && a.state === 'free' && b.state === 'free') {
                  const d = Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;
                  if (d < bd) {
                    bd = d;
                    best = [a, b];
                  }
                }
            if (!best) {
              const v = pick(S.vents),
                x = clamp(v.x, -hw + 0.3, hw - 0.3),
                w = [-1, 1].map((s) =>
                  bubble(x + s * 0.085, {
                    R: U(0.06, 0.08),
                    high: 0.8,
                    grow: 1.3,
                    colour: (s < 0 ? v : pick(S.vents)).colour,
                  }),
                );
              if (!w[0] || !w[1]) return false;
              best = w;
            }
            const [a, b] = best;
            a.pull = b;
            b.pull = a;
            for (const q of best) {
              q.pop = Math.max(q.pop, Math.min(top - q.R - 0.05, q.y + 0.5));
              q.thin = 0;
            }
            later(5, () => {
              a.pull = b.pull = null;
            });
            return event('join', () => {}, 2.5);
          },
          chain() {
            const l = S.bub.filter((b) => b.state === 'free' && b.y > b.r);
            if (l.length < 3) {
              for (let i = 0; i < 3; i++) site(pick(S.vents));
              later(3.4, () => {
                S.chain = S.t + 4;
                for (const b of S.bub)
                  if (b.state === 'free') {
                    drain(b, 0.6);
                    break;
                  }
              });
              return event('chain', () => {}, 4);
            }
            const d = sign();
            S.chain = S.t + 5;
            l.sort((a, b) => (a.x - b.x) * d);
            l.forEach((b, i) => {
              if (i < 7) drain(b, 0.4 + i * 0.36);
            });
            return event('chain', () => {}, 2.6);
          },
        },
        touch(v) {
          site(v, { grow: 0.8 });
          return 'burst';
        },
        air(x, y) {
          const v = pick(S.vents),
            b = bubble(x, { R: U(0.05, 0.08), colour: v.colour, high: 0.9 });
          if (!b) return E.ring(x, y) && 'puff';
          b.state = 'free';
          b.t = 0.9;
          b.dome = 0;
          b.shut = true;
          b.y = Math.max(y, b.R * 1.1);
          b.r = 0.012;
          b.pop = Math.min(top - b.R - 0.04, b.y + U(0.25, 0.5));
          knock(b, 1.5, 0.08);
          return 'bubble';
        },
      },
    };
    Object.assign(CAST, {
      /* cold fog that is heavier than air: it pours from a hovering spout, falls, meets the water and rolls out flat. A second bank slides in
         over the water from one side */
      dryice: {
        common: ['fish'],
        rest: [3, 7],
        smoke: () => th.smoke,
        /* above the normal speed its folds would pass as flicker: more of the soft body is drawn, less of the fine contrast */
        tune(p, f) {
          const g = clamp((haste() - 1) / 1.1, 0, 1) * f;
          p.veil = mix(p.veil, 1, g);
          p.detail *= 1 - 0.6 * g;
          p.ext *= 1 - 0.3 * g;
          p.tear *= 1 - 0.4 * g;
          p.weight *= 1 - 0.4 * g;
        },
        enter() {
          S.bank = null;
          S.bankIn = U(0.5, 2);
          const side = sign();
          S.vents = [
            emitter({
              role: 'spout',
              x: side * hw * U(0.2, 0.45),
              y: top + 0.03,
              r: 0.04,
              visible: 0,
              solid: false,
              more: 0,
              goto: side * hw * 0.3,
              move(e, h) {
                /* it falls from beyond the upper edge of the picture and wanders slowly from place to place */
                if (Math.abs(e.goto - e.nx) < 0.04)
                  e.goto = -Math.sign(e.nx || 1) * hw * U(0.12, 0.62);
                e.vgo = mix(e.vgo || 0, Math.sign(e.goto - e.nx) * (e.fast || 0.045), h * 0.8);
                e.nx += e.vgo * h;
                e.more += ((e.spill > S.t ? 1 : 0) - e.more) * h * 1.4;
                const L = e.level,
                  t = S.t,
                  half = 0.085 + 0.06 * e.more;
                if (L <= 0) return;
                /* three strands of uneven strength side by side, each going its own way: a torn curtain, not a pipe */
                for (let i = 0; i < 3; i++) {
                  const s = e.seed + i * 2.4,
                    w =
                      0.5 +
                      0.32 * Math.sin(t * (0.7 + 0.23 * i) + s) +
                      0.18 * Math.sin(t * 1.9 + s * 2),
                    x = e.nx + (i - 1) * half * (1 + 0.3 * Math.sin(t * 0.43 + s));
                  source({
                    id: e.id * 16 + 1 + i,
                    x,
                    y: top - 0.02,
                    px: x,
                    py: top + 0.05,
                    r: 0.055 + 0.03 * w,
                    rate: (4 + 12 * w) * L * (1 + 0.3 * e.more),
                    soft: 0,
                    colour: e.th.smoke,
                  });
                }
                /* a draught all the way down keeps the fall broad instead of a string */
                const lean = 0.06 * Math.sin(t * 0.4 + e.seed);
                source({
                  id: e.id * 16 + 5,
                  x: e.nx + lean,
                  y: 0.2,
                  px: e.nx,
                  py: top + 0.05,
                  r: 0.13 + half * 0.6,
                  jy: -0.36 - 0.12 * e.more,
                  soft: 0.45 * L,
                });
                /* what has rolled out may leave through the sides, and still, sinking air keeps the blanket low */
                for (const s of [-1, 1]) {
                  if (!(S.bank && Math.sign(S.bank.x) === s))
                    source({
                      id: e.id * 16 + 7 + s,
                      x: s * (hw + 0.05),
                      y: 0.3,
                      px: s * (hw + 0.05),
                      py: 0.04,
                      r: 0.09,
                      jx: s * 0.34,
                      soft: 0.45 * L,
                    });
                  const x0 = e.nx + s * 0.34,
                    x1 = s * (hw + 0.05);
                  if ((x1 - x0) * s > 0.12)
                    source({
                      id: e.id * 16 + 11 + s,
                      x: x0,
                      y: 0.36,
                      px: x1,
                      py: 0.28,
                      r: 0.1,
                      jy: -0.12,
                      soft: 0.22 * L,
                    });
                }
              },
            }),
          ];
        },
        bank(side, T) {
          const s0 = U(0, 9);
          return emitter({
            role: 'bank',
            x: side * (hw + 0.04),
            y: 0.1,
            r: 0.075,
            visible: 0,
            solid: false,
            rise: 2,
            fall: 3,
            ttl: T,
            move(e) {
              const w = 0.6 * Math.sin(S.t * 0.7 + s0) + 0.4 * Math.sin(S.t * 1.9 + s0);
              source({
                id: e.id * 16 + 1,
                x: e.x,
                y: 0.12 + 0.03 * w,
                px: e.x,
                py: 0.03,
                r: 0.075,
                rate: 3 * e.level * (1 + 0.25 * w),
                jx: -side * (0.2 + 0.05 * w),
                soft: 0.6 * e.level,
                colour: e.th.smoke,
              });
            },
          });
        },
        habits(h) {
          if (S.bank && S.em.indexOf(S.bank) < 0) S.bank = null;
          if (!S.bank) {
            S.bankIn -= h;
            if (S.bankIn <= 0) {
              S.bankIn = U(2, 6);
              S.bank = CAST.dryice.bank(-Math.sign(S.vents[0].nx) || 1, U(9, 16));
            }
          }
        },
        events: {
          /* wind that comes down and parts the blanket along a line, so that the water shows */
          lane(x0) {
            const d = x0 == null ? sign() : 0,
              len = 4.5,
              x1 = x0 == null ? -d * hw * U(0.1, 0.7) : x0;
            return event(
              'lane',
              (e, t) => {
                const k = sm(0, 1, t) * sm(len, len - 1.2, t),
                  x = x1 + d * 0.16 * t;
                source({
                  id: e.id,
                  x,
                  y: 0.28,
                  px: x,
                  py: 0.16,
                  r: 0.09,
                  jy: -0.55 * k,
                  soft: 0.5 * k,
                });
                for (const s of [-1, 1])
                  source({
                    id: e.id + 2 + s,
                    x: x + s * 0.17,
                    y: 0.06,
                    r: 0.09,
                    jx: s * 0.6 * k,
                    soft: 0.5 * k,
                  });
                if (S.n % 14 === 0)
                  dent(x + U(-0.18, 0.18), 0.03 * k * U(-1, 1), 0.05, U(-0.12, 0.2));
              },
              len,
            );
          },
          spill() {
            S.vents[0].spill = S.t + U(4, 6);
            return event('spill', () => {}, 5);
          },
          glide() {
            const e = S.vents[0];
            e.goto = -Math.sign(e.nx || 1) * hw * 0.68;
            e.fast = 0.11;
            later(8, () => {
              e.fast = 0.05;
            });
            return event('glide', () => {}, 8);
          },
        },
        air(x, y) {
          if (y >= 0.3 && Math.abs(x - S.vents[0].x) < 0.2) {
            fire('spill');
            return 'spill';
          }
          if (y < 0.3) CAST.dryice.events.lane(x);
          else
            for (let i = 0; i < 24; i++)
              later(i * H, () =>
                source({
                  id: 71,
                  x,
                  y,
                  r: 0.06,
                  rate: 18 * Math.sin(((i + 0.5) / 24) * Math.PI),
                  jy: -0.1,
                  soft: 0.3,
                  colour: th.smoke,
                }),
              );
          return 'puff';
        },
      },

      /* paper lanterns on the water, each with one straight thin thread that breaks into tight curls at a height that wanders */
      incense: {
        common: WATER,
        rest: [6, 12],
        smoke: () => th.smoke,
        enter() {
          const n = clamp(Math.round(U(4.2, 5.8) * scale()), 3, 6);
          S.hush = 0;
          S.dip = null;
          S.vents = Array.from({ length: n }, (_, i) => {
            const x = (((i + 0.5) / n) * 2 - 1) * hw * 0.84 + U(-0.06, 0.06),
              warm = U(0.5, 0.68);
            return emitter({
              role: 'lantern',
              x,
              home: x,
              y: 0.03,
              r: U(0.011, 0.013),
              solid: false,
              visible: 0.85,
              glow: 0.55,
              body: [1, warm * 0.6, 0.14],
              low: 1,
              a0: 0,
              b0: 0,
              at: U(0.42, 0.62),
              w: [U(0.1, 0.16), U(0.23, 0.33)],
              beat: U(0.9, 1.25),
              light: { colour: [1, 0.62, 0.34], power: 0.22, z: 0.12, r: 0.05, flicker: 0.05 },
              move(e, h) {
                const t = S.t;
                e.nx =
                  e.home +
                  0.07 * Math.sin(t * 0.09 + e.seed) +
                  0.02 * Math.sin(t * 0.31 + e.seed * 2);
                e.ny = 0.03 + 0.004 * Math.sin(t * 1.25 + e.seed);
                if (e.level > 0.3) press(e.id, e.nx, 0.03, 0.035);
                if (S.n % 96 === e.id % 96) dent(e.nx, 0.02, 0.04);
                /* the height at which the thread breaks: it wanders, sinks when a breath passes and climbs in a hush */
                let dip = 0;
                if (S.dip) {
                  const u = (t - S.dip.t) * 0.42 - (S.dip.d * e.home + hw) * 0.5;
                  dip = sm(0, 0.35, u) * sm(1.5, 0.6, u);
                }
                e.low += ((e.poke > t ? 0.35 : 1) - e.low) * h * 2;
                const b =
                  top *
                  clamp(
                    e.at +
                      0.13 * Math.sin(t * e.w[0] * TAU * 0.5 + e.seed) +
                      0.06 * Math.sin(t * e.w[1] * TAU * 0.5 + e.seed * 3) +
                      0.24 * S.hush -
                      0.34 * dip,
                    0.16,
                    0.86,
                  ) *
                  e.low;
                e.b = e.b == null ? b : e.b + clamp(b - e.b, -0.3 * h, 0.22 * h);
                const head = Math.min(e.b, 0.1 + 0.3 * e.age),
                  y0 = 0.05,
                  L = e.level;
                if (L <= 0) return;
                /* two fine threads from one ember, wound loosely round each other: a silk ribbon that turns */
                for (let i = 0; i < 2; i++) {
                  const o = e.nx + 0.003 * Math.sin(t * 0.9 + e.seed + i * 2.6),
                    k = i ? 'b0' : 'a0';
                  thread(o, y0, e[k] || o, y0, 0.0024, (i ? 5.5 : 11) * L, e.th.smoke);
                  e[k] = o;
                }
                /* still, rising air round the thread, which lets go of it some way below the place where it curls */
                source({
                  id: e.id * 16 + 2,
                  x: e.nx,
                  y: Math.max(y0 + 0.02, head * 0.86),
                  px: e.nx,
                  py: 0,
                  r: 0.055,
                  jy: 0.29,
                  soft: 0.8 * L,
                });
                if (head >= e.b - 0.01) {
                  const w =
                    Math.sin(t * TAU * 0.5 * e.beat + e.seed) +
                    0.5 * Math.sin(t * TAU * 0.83 * e.beat + e.seed * 2);
                  source({
                    id: e.id * 16 + 3,
                    x: e.nx,
                    y: e.b,
                    r: 0.05,
                    swirl: 0.32 * w,
                    jx: 0.05 * w,
                    jy: 0.2,
                    soft: 0.4 * L,
                  });
                  source({
                    id: e.id * 16 + 4,
                    x: e.nx - 0.03 * w,
                    y: e.b + 0.16,
                    r: 0.07,
                    swirl: -0.24 * w,
                    jy: 0.12,
                    soft: 0.2 * L,
                  });
                }
              },
            });
          });
        },
        habits(h) {
          S.hush += ((S.hushTo > S.t ? 1 : 0) - S.hush) * h * 0.5;
          if (S.dip && S.t - S.dip.t > 9) S.dip = null;
        },
        events: {
          hush() {
            S.hushTo = S.t + U(5, 8);
            return event('hush', () => {}, 6);
          },
          passing() {
            if (S.dip) return false;
            S.dip = { t: S.t, d: sign() };
            return event(
              'passing',
              (e, t) => {
                if (S.n % 22 === 0)
                  dent(S.dip ? S.dip.d * (-hw + 0.42 * t * 2) : 0, 0.016, 0.04, U(-0.1, 0.25));
              },
              6,
            );
          },
        },
        touch(e) {
          if (e.role !== 'lantern') return null;
          e.poke = S.t + 2.5;
          dent(e.x, 0.08, 0.05);
          return 'poke';
        },
        air(x, y) {
          let e = null;
          for (const q of S.vents) if (!e || Math.abs(q.x - x) < Math.abs(e.x - x)) e = q;
          if (e) e.poke = S.t + 2.5;
          for (let i = 0; i < 12; i++)
            later(i * H, () => source({ id: 71, x, y, r: 0.07, swirl: 1.2, soft: 0.5 }));
          return 'puff';
        },
      },

      /* two or three great bodies that porpoise. Under water a moving glow; in the air each leaves a thick cord along its arc */
      leviathan: {
        common: WATER,
        rest: [5, 10],
        smoke: () => th.smoke,
        enter() {
          const n = hw > 1 ? 3 : 2;
          S.vents = [];
          for (let i = 0; i < n; i++) S.vents.push(CAST.leviathan.body(i, n));
          S.leap = 0.3;
          S.nextLeap = 0;
        },
        body(i, n) {
          const x = (n === 1 ? 0 : (i / (n - 1)) * 2 - 1) * hw * 0.62,
            k = i % 2 ? -1 : 1;
          return emitter({
            role: 'body',
            big: true,
            dry: 1,
            x,
            y: -0.17,
            r: U(0.056, 0.064),
            rate: 34,
            heat: 0.4,
            push: 0.1,
            swirl: 0.5 * k,
            colour: th.smokes[i % th.smokes.length],
            body: th.bodies[i % th.bodies.length],
            visible: 0.55,
            glow: 0.55,
            dir: x > 0 ? -1 : 1,
            vh: 0,
            v: 0,
            dep: 0.17,
            mode: 'swim',
            wait: 9,
            light: { colour: th.bodies[i % th.bodies.length], power: 0.85, z: 0.2, r: 0.09 },
            move(e, h) {
              const s = clamp(hw / 1.2, 0.6, 1),
                pace = 0.62 * s,
                G0 = 1.5;
              e.wait -= h;
              if (e.mode === 'swim') {
                /* it turns round well before the edge */
                if (e.nx * e.dir > hw * 0.72) e.dir = -e.dir;
                e.vh += (e.dir * pace * 0.62 - e.vh) * h * 2.4;
                e.v += ((-e.dep - e.ny) * 26 - e.v * 10) * h;
                if (e.wait <= 0) {
                  e.mode = 'rise';
                  e.up = e.wish || Math.sqrt(2 * G0 * top * U(0.4, 0.56));
                  e.wish = 0;
                }
              } else if (e.mode === 'rise') {
                e.v += ((e.up * e.up) / (2 * e.dep)) * 1.15 * h;
                e.v = Math.min(e.v, e.up);
                e.vh += (e.dir * s * Math.min(0.62, (0.95 * G0) / (2 * e.up)) - e.vh) * h * 5;
                if (e.ny > 0) {
                  e.mode = 'fly';
                  e.v = e.up;
                  e.out = S.t;
                }
              } else {
                e.v -= G0 * h;
                if (S.t - e.out < 0.7)
                  for (let i = 0, R = RS, U = (a, b) => a + (b - a) * RS(); i < 2; i++)
                    if (R() * haste() ** 1.6 * (1 + 0.6 * S.dawn) < 0.95 - 1.2 * (S.t - e.out))
                      spark(
                        e.nx + U(-0.8, 0.8) * e.r,
                        Math.max(0.01, e.ny - U(0.2, 1) * e.r),
                        e.vh * U(0.3, 0.8) + U(-0.08, 0.08),
                        e.v * U(0.2, 0.6),
                        U(1.8, 2.6),
                        0.0012 + 0.003 * R() ** 2,
                        [0.4, 0.51, 0.61],
                        0,
                        -2.2,
                        true,
                      );
                if (e.ny < 0) {
                  e.mode = 'swim';
                  e.wait = 60;
                  e.dep = U(0.14, 0.2);
                }
              }
              e.nx += e.vh * h;
              e.ny += e.v * h;
            },
          });
        },
        /* is there room for a whole arc in front of it? */
        ready: (e) =>
          e.mode === 'swim' &&
          !e.leave &&
          e.wait > 1 &&
          Math.abs(e.ny + e.dep) < 0.03 &&
          Math.abs(e.nx + e.dir * clamp(hw / 1.2, 0.6, 1) * 1.08) < hw * 0.84,
        go(e, high) {
          e.wait = 0;
          if (high) e.wish = Math.sqrt(2 * 1.5 * top * high);
        },
        habits(h) {
          S.leap -= h / haste();
          if (S.leap > 0) return;
          const l = S.vents.filter(CAST.leviathan.ready);
          if (!l.length) return;
          l.sort((a, b) => (a.last || 0) - (b.last || 0));
          l[0].last = S.t;
          CAST.leviathan.go(l[0]);
          S.leap = S.vents.some((e) => e.mode === 'fly') ? U(1.2, 2.2) : U(0.5, 1.2);
        },
        events: {
          together() {
            S.leap = 3;
            const a = S.t;
            const f = () => {
              let n = 0;
              for (const e of S.vents)
                if (CAST.leviathan.ready(e)) {
                  CAST.leviathan.go(e);
                  n++;
                }
              if (S.t - a < 2.5) later(0.1, f);
            };
            f();
            return event('together', () => {}, 4);
          },
          high() {
            const a = S.t,
              f = () => {
                const e = S.vents.find(CAST.leviathan.ready);
                if (e) CAST.leviathan.go(e, 0.8);
                else if (S.t - a < 4) later(0.1, f);
              };
            f();
            return event('high', () => {}, 4);
          },
        },
        touch(e) {
          if (e.role !== 'body') return null;
          if (CAST.leviathan.ready(e)) CAST.leviathan.go(e, 0.7);
          return 'leap';
        },
        wet(x) {
          let e = null;
          for (const q of S.vents)
            if (q.mode === 'swim' && (!e || Math.abs(q.x - x) < Math.abs(e.x - x))) e = q;
          if (e) e.dir = Math.sign(x - e.x) || e.dir;
        },
      },

      /* molten drops fall into the water. White steam bursts out broad and low, then climbs as a column while the drop sinks, glows and cools */
      quench: {
        common: ['fish'],
        rest: [6, 12],
        smoke: () => th.smoke,
        enter() {
          S.vents = [];
          S.fall = 0.1;
          S.salvo = -9;
          S.lastX = 9;
          S.few = 1;
        },
        place() {
          let best = 0,
            bs = -9;
          for (let i = 0; i < 8; i++) {
            const x = U(-0.76, 0.76) * hw;
            let g = Math.min(0.8, Math.abs(x - S.lastX));
            for (const e of S.em) if (e.role === 'steam') g = Math.min(g, Math.abs(x - e.x));
            g += U(0, 0.2);
            if (g > bs) {
              bs = g;
              best = x;
            }
          }
          return (S.lastX = best);
        },
        habits(h) {
          /* as many drops a real second at any speed, or their rings and lamps would flicker */
          S.fall -= h / haste();
          const q = CAST.quench;
          /* a fresh column at every moment: the next drop is let go in time, before the youngest one has done with steaming */
          if (S.fall > 0) {
            let left = 0;
            for (const e of S.em)
              left = Math.max(
                left,
                e.role === 'molten' && !e.hit ? 9 : e.role === 'steam' ? e.T - e.age : 0,
              );
            if (left > (hw > 1 ? 2.7 : 3.3) || S.jobs.length > 1 || S.t < S.salvo) return;
          }
          if (S.few > 0) S.few--;
          else S.few = R() < 0.3 ? (R() < 0.4 ? 2 : 1) : 0;
          q.molten(
            S.few > 0 ? clamp(S.lastX + sign() * U(0.16, 0.34), -hw * 0.82, hw * 0.82) : q.place(),
          );
          const next = CAST.quench.gap(U(0.8, 1.1));
          S.fall = S.few > 0 ? next / haste() : U(1.1, 2.6) / Math.sqrt(scale());
        },
        /* sim time between two drops of a salvo: a quarter to half a real second, with flashing reduced as many real seconds as asked for */
        gap(calm) {
          return mix(U(0.25, 0.5) * S.tempo, calm * haste(), S.easy);
        },
        molten(x, size) {
          let live = 0;
          for (const e of S.em) if (e.role === 'steam' && !e.leave && e.T - e.age > 1.6) live++;
          if (live > (S.easy > 0.5 ? 3 : 5) || th.cast !== 'quench') return null;
          const r = size || 0.016 + 0.022 * R() ** 1.3,
            hot = [1, 0.7, 0.24],
            mid = [1, 0.3, 0.05],
            cold = [0.34, 0.03, 0.01],
            cool = 2.6 + 80 * r;
          return emitter({
            role: 'molten',
            x,
            y: top + 0.06,
            r,
            visible: 1,
            glow: 2,
            dry: 1,
            body: hot.slice(),
            spark: [1, 0.55, 0.16],
            sparks: 30,
            shed: 0,
            rise: 0.05,
            fall: 1.2,
            v: -0.55,
            light: { colour: [1, 0.5, 0.16], own: true, power: 0.8 + 22 * r, z: 0.1, r: 0.06 },
            move(e, h) {
              if (e.ny > 0) {
                e.v = Math.max(-1.7, e.v - 1.7 * h);
                const y0 = e.ny;
                e.ny += e.v * h;
                /* all the way down it throws sparks out sideways. They stay behind, rise a little against its fall, arc over, cool and go out */
                e.shed += (110 + 2600 * r) * h;
                const R = RS,
                  U = (a, b) => a + (b - a) * RS();
                while (e.shed > 1) {
                  e.shed--;
                  if (S.sparks === 'off') continue;
                  const s = sign(),
                    v = U(0.1, 0.62),
                    big = R() < 0.18;
                  spark(
                    e.nx + s * r * U(0.3, 0.9),
                    mix(y0, e.ny, R()) + r * U(-0.2, 0.9),
                    s * v,
                    e.v * U(0.05, 0.3) + U(0, 0.42),
                    U(0.45, big ? 1.5 : 1),
                    big ? U(0.0034, 0.0046) : U(0.0018, 0.0032),
                    [1, U(0.5, 0.72), U(0.12, 0.3)],
                    0,
                    -1.3,
                  );
                }
                if (e.ny <= 0) {
                  e.hit = S.t;
                  e.ttl = e.age + cool;
                  CAST.quench.steam(e, r);
                  plash(e.nx, r, clamp(e.th.plash * (0.25 + 22 * r), 0.45, 1.3), true, 0);
                  if (S.sparks !== 'off')
                    for (let i = 0; i < 10 + 400 * r; i++) {
                      const a = U(0.2, Math.PI - 0.2),
                        v = U(0.4, 1.2);
                      spark(
                        e.nx,
                        0.02,
                        Math.cos(a) * v,
                        Math.sin(a) * v,
                        U(0.5, 1.2),
                        U(0.002, 0.004),
                        [1, 0.62, 0.2],
                        0,
                        -1.6,
                      );
                    }
                }
                return;
              }
              /* it slows down at once, sinks, and cools from yellow through orange to a dark red */
              e.v += (-0.045 - 0.9 * r - e.v) * h * 5;
              e.ny += e.v * h;
              e.nx += 0.02 * Math.sin(S.t * 1.7 + e.seed) * h;
              const k = clamp((S.t - e.hit) / cool, 0, 1);
              for (let i = 0; i < 3; i++)
                e.body[i] =
                  k < 0.4 ? mix(hot[i], mid[i], k / 0.4) : mix(mid[i], cold[i], (k - 0.4) / 0.6);
              e.glow = mix(2, 0.35, Math.sqrt(k));
              {
                const s = S.t - e.hit;
                e.light.power = mix(0.8 + 22 * r, 1.4 + 28 * r, sm(0, 0.8, s)) * (1 - k) ** 1.6;
              }
              e.light.colour = e.light.hue || (e.light.hue = [1, 0.42, 0.12]);
            },
          });
        },
        /* the water under the steam boils for as long as it comes: lumps heave up and collapse, always somewhere else, bubbles break, drops fly.
           Heights of their own, not strikes on the ripples, which would only send out rings. Lumps live as many real seconds at any speed above
           the normal one, and draw from the boil's own chance, so nothing else in the scene depends on them */
        boil(e, d, k, h) {
          const t = e.age,
            q =
              sm(0, 0.35, t) *
              mix(0.55, 1, sm(2.6, 0.5, t)) *
              sm(e.T + 0.7, e.T - 0.6, t) *
              e.level,
            U = (a, b) => a + (b - a) * RB(),
            slow = swift(),
            big = 0.8 + 0.35 * k,
            pot = e.pot || (e.pot = { x: e.x, w: 0.05, q: 0, owe: 0, glow: [0, 0, 0], drop: d });
          pot.x = e.x;
          pot.w += ((e.foot || 0.05) + 0.03 - pot.w) * Math.min(1, h * 5);
          pot.q = q;
          const deep = clamp(pot.w * 0.7, 0.05, 0.13);
          pot.owe +=
            (h / slow) * 46 * clamp(pot.w / 0.18, 0.5, 1.5) * (0.3 + 0.7 * q) * (q > 0.02 ? 1 : 0);
          while (pot.owe > 1) {
            pot.owe--;
            if (S.heave.length >= 128) break;
            const fine = RB() < 0.38,
              r0 = fine ? 0.01 + 0.02 * RB() ** 1.5 : (0.046 + 0.054 * RB() ** 1.4) * big;
            let bx = 0,
              bz = 0,
              bs = -9;
            for (let i = 0; i < 4; i++) {
              const a = U(0, TAU),
                m = Math.sqrt(RB()),
                x = pot.x + Math.cos(a) * m * (pot.w + (fine ? -0.02 : 0.02)),
                z = 0.02 + Math.sin(a) * m * deep;
              let g = 1;
              for (const o of S.heave) g = Math.min(g, Math.hypot(o.x - x, o.z - z) + o.t * 0.05);
              if (g > bs) {
                bs = g;
                bx = x;
                bz = z;
              }
            }
            /* towards the edge the domes get lower and smaller, so the boil runs out into the rings */
            const m = Math.min(1, Math.hypot((bx - pot.x) / pot.w, (bz - 0.02) / deep)),
              out = sm(1.05, 0.5, m),
              r = r0 * mix(0.7, 1, out);
            S.heave.push({
              x: bx,
              z: bz,
              r,
              h: fine
                ? r * U(0.75, 0.95)
                : r *
                  U(0.48, 0.72) *
                  mix(1, 0.6, sm(0.055, 0.11, r)) *
                  mix(0.68, 1, q) *
                  mix(0.15, 1, out),
              t: 0,
              T: (fine ? U(0.4, 0.75) : U(0.75, 1.2)) * slow,
              vx: ((bx - pot.x) * 0.12) / slow,
              seed: RB(),
              fine,
              up: false,
              pot,
            });
          }
          for (let i = 0; i < 3; i++)
            pot.glow[i] = d.gone
              ? 0
              : d.light.colour[i] * d.light.power * d.level * Math.exp(Math.min(0, d.y) * 3);
        },
        lumps(h) {
          const U = (a, b) => a + (b - a) * RB();
          for (let i = 0; i < S.heave.length; i++) {
            const o = S.heave[i];
            o.t += h;
            o.x += o.vx * h;
            const u = o.t / o.T;
            /* a big one throws drops from its top, a small one when it breaks */
            if (!o.up && u > (o.fine ? 0.88 : 0.42)) {
              o.up = true;
              if (S.sparks !== 'off' && RB() < 0.6) {
                const g = o.pot.glow,
                  hot = clamp(g[0] * 0.35, 0, 0.6),
                  c = [mix(0.6, 1, hot), mix(0.68, 0.6, hot), mix(0.78, 0.35, hot)];
                for (let j = o.fine ? 1 : 3; j > 0; j--)
                  spark(
                    o.x + U(-0.5, 0.5) * o.r,
                    o.h * 0.8,
                    U(-0.13, 0.13),
                    U(0.22, 0.5),
                    U(0.3, 0.6),
                    U(0.0016, 0.003),
                    c,
                    0,
                    -1.7,
                    true,
                  );
              }
            }
            if (u >= 1) S.heave.splice(i--, 1);
          }
        },
        steam(d, r) {
          const k = r / 0.038,
            x = d.nx,
            T = 2.4 + 2.6 * k,
            up = (0.34 + 0.12 * k) * tallness(),
            high = top * clamp(0.34 + 0.55 * k, 0, 0.95),
            s0 = U(0, 9),
            lean = U(-0.12, 0.12),
            gone = high / (up * 0.55);
          emitter({
            role: 'steam',
            th: d.th,
            T,
            x,
            y: 0.03,
            r: 0.05,
            visible: 0,
            solid: false,
            rise: 0.05,
            fall: 0.5,
            ttl: T + 0.6 + gone,
            move(e, h) {
              CAST.quench.boil(e, d, k, h);
              const t = e.age,
                burst = sm(0.9, 0.15, t),
                L = e.level,
                on = sm(T, T - 0.35, t),
                wide = (0.05 + 0.13 * k) * sm(0, 0.3, t) * mix(0.62, 1, sm(1.6, 0.4, t)),
                w = Math.sin(S.t * 3.1 + s0) * 0.5 + Math.sin(S.t * 5.3 + s0) * 0.5;
              if (L <= 0) return;
              /* all the steam comes off the water itself, along a flat stroke: very broad in the burst, then as wide as the column. It swells as it
               leaves, which fills the column from below, so that it neither runs together into a string nor needs topping up higher */
              const reach = wide + 0.11 * burst;
              e.foot = reach + 0.028;
              if (on > 0.01) {
                for (const s of [-1, 1])
                  source({
                    id: e.id * 16 + 2 + s,
                    x: x + s * reach,
                    px: x + s * reach * 0.08,
                    y: 0.012,
                    py: 0.012,
                    r: 0.028,
                    rate:
                      (4.2 + 4 * burst) *
                      (0.25 + 0.75 * sm(0, 0.6, t)) *
                      on *
                      L *
                      (1 + 0.15 * w + 0.35 * Math.sin(S.t * (3.4 + 0.5 * s) + s0 * (2 + s))),
                    heat: 1.5,
                    soft: 0,
                    colour: e.th.smoke,
                  });
              }
              /* the gas goes on for a moment after the steam, so that a column lifts off broad and leaves no string behind */
              {
                const g = sm(T + 1.5, T + 0.3, t) * L,
                  late = sm(T - 0.7, T - 0.1, t);
                if (g > 0.02)
                  source({
                    id: e.id * 16 + 9,
                    x,
                    y: 0.03,
                    r: Math.max(0.06, wide) * (1 + 0.1 * late),
                    sink: -(0.15 + 0.16 * burst + 0.08 * late * (1.3 - k)) * g,
                    soft: 0,
                  });
              }
              /* the burst rolls out along the water */
              if (burst > 0.02)
                for (const s of [-1, 1])
                  source({
                    id: e.id * 16 + 5 + s,
                    x: x + s * (wide + 0.05),
                    y: 0.045,
                    r: 0.05,
                    jx: s * (0.35 + 0.35 * k) * burst,
                    jy: 0.08,
                    soft: 0.6 * burst,
                  });
              /* the draught that carries the column, from its foot to its head */
              const head = Math.min(high, 0.1 + up * 0.9 * Math.max(0, t - 0.25)),
                foot = 0.07 + up * 0.8 * Math.max(0, t - T + 0.5);
              if (foot < head - 0.03)
                source({
                  id: e.id * 16 + 8,
                  x: x + lean * head,
                  y: head,
                  px: x + lean * foot,
                  py: foot,
                  r: 0.17 + 0.07 * k,
                  jx: up * lean,
                  jy: up,
                  soft: 0.5 * sm(0.2, 0.7, t) * sm(T + 1.5, T - 0.4, t) * L,
                });
            },
          });
        },
        events: {
          triple() {
            const q = CAST.quench,
              x = q.place();
            let at = 0;
            [-1, 1, 0].forEach((s, i) =>
              later((at += i ? CAST.quench.gap(1.05) : 0), () =>
                q.molten(clamp(x + s * U(0.12, 0.2), -hw * 0.92, hw * 0.92), U(0.014, 0.024)),
              ),
            );
            S.salvo = S.t + at + 0.5 * haste();
            S.fall = 3;
            return event('triple', () => {}, 3);
          },
          heavy() {
            CAST.quench.molten(CAST.quench.place() * 0.7, 0.043);
            S.fall = 2.4;
            return event('heavy', () => {}, 3);
          },
          row() {
            const n = Math.max(3, Math.round(4 * scale())),
              d = sign();
            let at = 0;
            order(n, d).forEach((i, k) =>
              later((at += k ? CAST.quench.gap(0.85) : 0), () =>
                CAST.quench.molten((((i + 0.5) / n) * 2 - 1) * hw * 0.8, U(0.016, 0.024)),
              ),
            );
            S.salvo = S.t + at + 0.5 * haste();
            S.fall = n * 0.85 + 1.5;
            return event('row', () => {}, n * 0.75 + 1);
          },
        },
        air(x) {
          CAST.quench.molten(clamp(x, -hw * 0.92, hw * 0.92), U(0.02, 0.032));
          return 'drop';
        },
        wet(x) {
          CAST.quench.molten(x, U(0.02, 0.03));
        },
      },

      /* hidden cannons at the sides push out rings, seen cut through: two dense cores that turn against each other and carry themselves along.
         The cores are followed as points that move each other, and their mirror images below the water make the wall. Passing through,
         meeting and parting come from that alone */
      rings: {
        common: WATER,
        rest: [0.5, 1.6],
        smoke: () => pick(th.smokes),
        enter() {
          S.cores = [];
          S.vents = [];
          const l = CAST.rings.events;
          l[pick(['follow', 'meet'])]();
          later(1.6, () => l.lone());
        },
        shoot(side, y, o) {
          o = o || {};
          if (S.cores.length > 10) return false;
          const g = o.gap || U(0.12, 0.15),
            a = o.angle || 0,
            cx = -side * Math.cos(a),
            cy = Math.sin(a),
            x = side * (hw - 0.03),
            v = o.v || 0.3,
            G0 = v * 2 * TAU * g,
            c = o.colour || pick(th.smokes),
            id = nid++ * 16;
          for (const s of [-1, 1])
            S.cores.push({
              id: id + 1 + s,
              x: x - cy * g * s,
              y: y + cx * g * s,
              G: s * G0,
              on: 0,
              t: 0,
              life: U(10, 13),
              lane: S.lane,
              party: S.party,
              meet: !!o.meet,
              side,
              colour: c,
              vx: 0,
              vy: 0,
              cx,
              cy,
              mx: x,
              my: y,
              g,
              lead: s > 0,
              r: clamp(g * 0.45, 0.045, 0.07),
            });
          return true;
        },
        /* rings keep to lanes, one party to a lane at a time, so that each can be read: a height, or 0 when all are taken */
        lane(low, empty) {
          const n = Math.max(2, Math.round(top / 0.5)),
            l = [];
          for (let i = 0; i < (low ? n - 1 : n); i++)
            if (!S.cores.some((c) => c.lane === i && (empty || c.meet || c.t < 4.5))) l.push(i);
          if (!l.length || S.cores.length > 6) return 0;
          const i = pick(l),
            c = S.cores.find((o) => o.lane === i);
          /* a lane still in use keeps its direction: only 'meet' sends two against each other */
          S.lane = i;
          S.side = c ? c.side : sign();
          S.party = (S.party || 0) + 1;
          return 0.43 + (i * (top - 0.63)) / (n - 1) + U(-0.02, 0.02);
        },
        habits(h) {
          /* the wall is felt only close to it, so that a ring higher up keeps its line */
          const l = S.cores,
            wall = (y) => sm(0.3, 0.14, y);
          for (const c of l) {
            let u = 0,
              v = 0;
            for (const o of l)
              for (let m = 0; m < 2; m++) {
                if (!m && o === c) continue;
                const dx = c.x - o.x,
                  dy = c.y - (m ? -o.y : o.y),
                  k =
                    ((m ? -1 * wall(c.y) * wall(o.y) : 1) *
                      (o.party === c.party ? 1 : 0.2) *
                      o.G *
                      o.on) /
                    (TAU * (dx * dx + dy * dy + 0.0016));
                u -= dy * k;
                v += dx * k;
              }
            c.ux = u;
            c.uy = v;
          }
          for (let i = 0; i < l.length; i++) {
            const c = l[i];
            c.t += h;
            const end = sm(c.life, c.life - (c.end || 2.5), c.t);
            c.on = sm(0, 0.5, c.t) * end;
            {
              const q = Math.min(1, 0.9 / Math.max(1e-6, Math.hypot(c.ux, c.uy)));
              c.vx = c.ux * q;
              c.vy = c.uy * q;
            }
            c.x += c.vx * h;
            c.y = Math.max(0.03, c.y + c.vy * h);
            /* a core left alone is no ring any more: it fades */
            if (c.t > 1 && c.life > c.t + 0.9) {
              let near = false;
              for (const o of l)
                if (o.G * c.G < 0 && Math.hypot(o.x - c.x, o.y - c.y) < 0.42) near = true;
              if (!near) {
                c.life = c.t + 0.9;
                c.end = 0.9;
              }
            }
            if (c.t > c.life || Math.abs(c.x) > hw + 0.14 || c.y > top + 0.06) {
              l.splice(i--, 1);
              for (const o of l) if (o.id >> 4 === c.id >> 4) o.life = Math.min(o.life, o.t + 2);
              continue;
            }
            source({
              id: c.id,
              x: c.x,
              y: c.y,
              r: c.r * mix(0.72, 1, sm(0.8, 0.3, c.t)),
              rate: mix(5, 22, sm(0.55, 0.3, c.t)) * end,
              jx: c.vx,
              jy: c.vy,
              swirl: (c.G * c.on) / (TAU * c.r),
              soft: 0.75,
              colour: c.colour,
            });
            /* a sheet of smoke between the two while they form. Paint only: a push here would throw a second pair ahead of the first */
            if (c.lead && c.t < 0.75) {
              const k = sm(0, 0.15, c.t) * sm(0.75, 0.45, c.t),
                d = 0.16 * c.t;
              source({
                id: c.id + 5,
                x: c.mx + c.cx * d - c.cy * c.g * 0.7,
                y: Math.max(0.02, c.my + c.cy * d + c.cx * c.g * 0.7),
                px: c.mx + c.cx * d + c.cy * c.g * 0.7,
                py: Math.max(0.02, c.my + c.cy * d - c.cx * c.g * 0.7),
                r: c.g * 0.42,
                rate: 5 * k,
                soft: 0,
                colour: c.colour,
              });
            }
            /* what the two carry along between them: the body of the ring */
            const m = c.lead ? l.find((o) => o.id === c.id - 2) : null;
            if (m) {
              const gap = Math.hypot(c.x - m.x, c.y - m.y);
              if (gap < c.g * 3.4)
                source({
                  id: c.id + 6,
                  x: mix(c.x, m.x, 0.2),
                  y: mix(c.y, m.y, 0.2),
                  px: mix(c.x, m.x, 0.8),
                  py: mix(c.y, m.y, 0.8),
                  r: c.g * 0.34,
                  rate: 3 * end * sm(0.1, 0.8, c.t),
                  jx: (c.vx + m.vx) * 0.9,
                  jy: (c.vy + m.vy) * 0.9,
                  soft: 0.25,
                  colour: c.colour,
                });
            }
            /* near the water it ruffles it */
            if (c.y < 0.16 && S.n % 16 === c.id % 16) dent(c.x, 0.03 * end, 0.05);
          }
        },
        events: {
          /* two from one cannon: the second is faster and slips through the first */
          follow() {
            const y = CAST.rings.lane();
            if (!y) return false;
            const s = S.side,
              k = R() < 0.5 ? 0 : 1,
              f = CAST.rings.shoot,
              was = [S.lane, S.party];
            f(s, y, { gap: 0.13, v: 0.25, colour: th.smokes[k] });
            later(1.2, () => {
              const now = [S.lane, S.party];
              [S.lane, S.party] = was;
              f(s, y, { gap: 0.092, v: 0.37, colour: th.smokes[1 - k] });
              [S.lane, S.party] = now;
            });
            return event('follow', () => {}, 3);
          },
          meet() {
            const y = CAST.rings.lane(true, true);
            if (!y) return false;
            const g = U(0.105, 0.125),
              f = CAST.rings.shoot;
            f(-1, y, { gap: g, v: 0.31, colour: th.smokes[0], meet: true });
            f(1, y, { gap: g, v: 0.31, colour: th.smokes[1], meet: true });
            return event('meet', () => {}, 4);
          },
          floor() {
            const y = CAST.rings.lane(true);
            if (!y) return false;
            CAST.rings.shoot(S.side, y, { gap: 0.11, v: 0.33, angle: -U(0.35, 0.5) });
            return event('floor', () => {}, 2.6);
          },
          lone() {
            const y = CAST.rings.lane();
            if (!y) return false;
            CAST.rings.shoot(S.side, y, { gap: U(0.11, 0.14), angle: U(-0.03, 0.03) });
            return event('lone', () => {}, 2);
          },
        },
        air(x, y) {
          S.party = (S.party || 0) + 1;
          S.lane = -1;
          CAST.rings.shoot(x > 0 ? 1 : -1, clamp(y, 0.2, top * 0.85), { gap: 0.1, v: 0.36 });
          return 'ring';
        },
      },

      /* ink poured in from above the picture, several colours side by side. Each pour is a slow broad column whose head swells into lobes; on the
         water it spreads into a thick layer that leaves at the sides. Everything comes in sets, and the clock slows while a set enters */
      inkfall: {
        common: [],
        rest: [24, 31],
        smoke: () => th.inks[S.inkRow || 0][0],
        enter() {
          S.inkRow = Math.floor(R() * th.inks.length);
          S.inkAt = 0;
          S.inkX = 9;
        },
        /* one set. l: places from -1 to 1, each with a size; colours are neighbours in the row, so where two touch they mix to a colour between them and not to brown */
        pour(l, gap) {
          const row = th.inks[S.inkRow],
            n = l.length,
            d = sign(),
            at = S.inkAt,
            keep = Math.floor(R() * n);
          for (const e of S.em) if (e.role === 'pour' && e.ttl > 99) e.ttl = e.age;
          S.inkAt += n;
          let last = 0;
          /* the first ink shows about when time has slowed down */
          for (const [k, i] of order(n, d).entries()) {
            const q = l[i],
              T = U(7, 11) * q.size,
              wait = 0.3 + k * gap * U(0.8, 1.2),
              c = row[(at + i) % row.length];
            last = Math.max(last, wait);
            later(wait, () =>
              CAST.inkfall.stream(clamp(q.x, -0.9, 0.9) * hw, c, q.size, i === keep ? 1e9 : T),
            );
          }
          S.pouring = S.t + last + 2.5;
          S.nextEvent = S.t + U(24, 31);
          slowdown();
          return last;
        },
        stream(x, colour, size, T) {
          /* one of each set runs on, thinner after a while, until just before the next set */
          const k0 = clamp(tallness(), 1, 1.15),
            r = clamp(0.12 * size, 0.08, 0.18) * k0,
            rest = U(0.17, 0.3) * k0,
            way = top + 0.03 - rest,
            fall = way / 0.27,
            stay = U(2.5, 4) * size,
            lean = U(-0.09, 0.09);
          return emitter({
            role: 'pour',
            x,
            y: top + 0.03,
            r,
            visible: 0,
            solid: false,
            rise: 0.25,
            fall: 2.2,
            ttl: T,
            colour,
            move(e) {
              const t = e.age,
                k =
                  e.level *
                  (0.8 + 0.2 * Math.sin(t * 0.9 + e.seed)) *
                  (T > 99 ? mix(1, 0.6, sm(6, 11, t)) : 1);
              if (e.ttl > 99 && S.nextEvent - S.t < 2.2) e.ttl = t;
              /* it swings a little and swells and thins, so no column is a straight pipe */
              e.nx =
                x + 0.035 * Math.sin(t * 0.5 + e.seed) + 0.015 * Math.sin(t * 1.3 + e.seed * 2);
              if (k <= 0) return;
              source({
                id: e.id * 16 + 1,
                x: e.nx,
                y: top + 0.03,
                r: r * (0.8 + 0.2 * k),
                rate: 6 * k,
                jy: -0.2,
                soft: 0.5 * k,
                colour: e.colour,
              });
              /* the head: it sinks, slower and slower, and swells from within all the way, then blooms for a while above the water */
              const u = clamp(t / fall, 0, 1),
                go = 1 - (1 - u) ** 1.5,
                end = sm(fall + stay, fall + stay * 0.5, t);
              if (end <= 0) return;
              const y = top + 0.03 - way * go,
                hx = x + lean * go + 0.05 * go * Math.sin(t * 0.8 + e.seed * 3);
              source({
                id: e.id * 16 + 2,
                x: hx,
                y,
                px: e.hx == null ? hx : e.hx,
                py: e.hy == null ? y : e.hy,
                r: r * (0.85 + 0.75 * go),
                rate: 5.5 * k * end,
                jy: u < 1 ? -0.27 * (1 - u) ** 0.5 : 0,
                soft: 0.35 * end,
                sink: -0.05 * end * k,
                colour: e.colour,
              });
              e.hx = hx;
              e.hy = y;
              e.hr = r * (0.85 + 0.75 * go);
              /* lobes: each swells in one place on the rim for a moment and stops, and the next one comes somewhere else. That makes the outline bulge
               out in rounded heads instead of a smooth bag */
              const rr = r * (0.85 + 0.75 * go);
              for (let j = 0; j < 2; j++) {
                const q = t / 1.5 + j * 0.5,
                  n = Math.floor(q),
                  f = Math.sin(Math.PI * (q - n)),
                  a = (n * 2.39996 + j * 2.1 + e.seed) % TAU,
                  lx = hx + rr * (0.7 + 0.25 * go) * Math.cos(a),
                  ly = Math.max(0.05, y + rr * (0.55 + 0.2 * go) * Math.sin(a));
                /* none swells inside a neighbour of another colour: they meet at a border and do not blend */
                let free = 1;
                for (const o of S.em)
                  if (o !== e && o.role === 'pour' && o.hx != null && o.colour !== e.colour)
                    free = Math.min(
                      free,
                      sm(
                        1.15,
                        1.6,
                        Math.hypot(lx - o.hx, ly - o.hy) / Math.max(0.05, o.hr || 0.05),
                      ),
                    );
                source({
                  id: e.id * 16 + 3 + j,
                  x: lx,
                  y: ly,
                  r: rr * 0.42,
                  rate: 7 * k * end * f * mix(0.03, 1, free),
                  soft: 0,
                  sink: -0.1 * end * k * f,
                  colour: e.colour,
                });
              }
            },
          });
        },
        habits() {},
        events: {
          /* side by side, one after another from one side */
          row() {
            const n = hw > 1 ? 4 : 3;
            const last = CAST.inkfall.pour(
              Array.from({ length: n }, (_, i) => ({
                x: (((i + 0.5) / n) * 2 - 1) * 0.94 + U(-0.05, 0.05),
                size: U(0.85, 1.15),
              })),
              0.55,
            );
            return event('row', () => {}, last + 2);
          },
          /* one great pour with two lesser ones beside it */
          crown() {
            const x = U(-0.3, 0.3);
            const last = CAST.inkfall.pour(
              [
                { x: x - U(0.42, 0.52), size: 0.85 },
                { x, size: 1.45 },
                { x: x + U(0.42, 0.52), size: 0.85 },
              ],
              0.8,
            );
            return event('crown', () => {}, last + 2);
          },
          /* two pairs that touch, with open air between them */
          pairs() {
            const g = hw > 1 ? 0.13 : 0.24,
              x = U(0.42, 0.56);
            const last = CAST.inkfall.pour(
              [-x - g, -x + g, x - g, x + g]
                .slice(0, hw > 1 ? 4 : 3)
                .map((x) => ({ x, size: U(0.85, 1.05) })),
              0.45,
            );
            return event('pairs', () => {}, last + 2);
          },
        },
        air(x) {
          CAST.inkfall.stream(clamp(x, -hw * 0.92, hw * 0.92), pick(th.inks[S.inkRow]), 0.8, 2.6);
          return 'pour';
        },
        wet(x) {
          CAST.inkfall.stream(clamp(x, -hw * 0.92, hw * 0.92), pick(th.inks[S.inkRow]), 0.7, 2);
        },
      },

      /* one huge mass above the water that turns over slowly, with slow glows inside it, one at a time */
      thunder: {
        common: ['fish'],
        rest: [6, 12],
        smoke: () => th.smoke,
        enter() {
          S.vents = [];
          S.born = S.t;
          S.glowIn = 1;
          S.glowX = 0;
          S.bolt = U(4.7, 6.5);
          S.boltX = 9;
          S.puffIn = 0;
          S.heapX = 9;
          /* three or four heaps that drift slowly to and fro and are fed from within, so the cloud gathers round them and they grow together */
          const n = hw > 1 ? 4 : 2,
            high = Math.floor(R() * n);
          for (let i = 0; i < n; i++) {
            const x = (((i + 0.5) / n) * 2 - 1) * hw * 0.92 + U(-0.1, 0.1);
            S.vents.push(
              emitter({
                role: 'heap',
                x,
                y: top * 0.62,
                r: 0.15,
                visible: 0,
                solid: false,
                size: i === high || (n > 2 && i === (high + 2) % n) ? U(1.15, 1.35) : U(0.85, 1.05),
                lean: U(-0.05, 0.05),
                d: i % 2 ? -1 : 1,
                move(e) {
                  const t = S.t;
                  e.nx =
                    x + 0.13 * Math.sin(t * 0.05 + e.seed) + 0.05 * Math.sin(t * 0.13 + e.seed * 2);
                  e.ny = top * (0.6 + 0.02 * Math.sin(t * 0.09 + e.seed));
                  e.full = 0.75 + 0.25 * Math.sin(t * 0.11 + e.seed * 3);
                  /* its body: broad and flat below, and a core that stands on it and feeds the tower from within, so that towers do not hollow out or come
                 loose. A new scene opens on a cloud that already stands: for its first two seconds it is filled fast. Then it swells and thins slowly */
                  const k = e.level,
                    w = 0.32 * e.size * clamp(hw, 0.75, 1.1),
                    new01 = sm(2.4, 0.8, t - S.born),
                    quick = 1 + 4.5 * new01,
                    foot = top * 0.555,
                    tall =
                      0.315 *
                      tallness() *
                      (e.size - 0.25) *
                      (0.8 + 0.2 * Math.sin(t * 0.07 + e.seed * 5));
                  if (k <= 0) return;
                  source({
                    id: e.id * 16 + 5,
                    x: e.nx + w,
                    y: foot,
                    px: e.nx - w,
                    py: foot + 0.02 * Math.sin(t * 0.21 + e.seed),
                    r: 0.115 * (0.6 + 0.5 * e.full) * (1 + 0.55 * new01) * tallness(),
                    rate: e.th.fill * 1.35 * e.full * quick * k,
                    soft: 0,
                    colour: e.th.smoke,
                  });
                  /* the core turns the heap over, very slowly: up in its middle, down at its sides */
                  source({
                    id: e.id * 16 + 1,
                    x: e.nx + e.lean + 0.05 * Math.sin(t * 0.17 + e.seed * 2),
                    y: foot + tall,
                    px: e.nx,
                    py: foot + 0.04,
                    r: 0.115 * e.size * tallness(),
                    rate: e.th.fill * 1.1 * e.full * (1 + 1.6 * new01) * k,
                    swirl: -e.d * 0.05,
                    soft: 0.1 * k,
                    colour: e.th.smoke,
                  });
                },
              }),
            );
          }
          /* the flat base: air that rises gently along the whole width and lets nothing sink out of the cloud */
          emitter({
            role: 'base',
            x: 0,
            y: top * 0.42,
            r: 0.1,
            visible: 0,
            solid: false,
            move(e) {
              const y = top * (0.41 + 0.012 * Math.sin(S.t * 0.13));
              for (const s of [-1, 1])
                source({
                  id: e.id * 16 + 1 + s,
                  x: s * (hw + 0.1),
                  y: y + 0.012 * s * Math.sin(S.t * 0.09),
                  px: 0,
                  py: y,
                  r: 0.12,
                  jy: 0.05,
                  soft: 0.45 * e.level,
                });
              /* and air that comes down as gently keeps the crowns inside the picture */
              source({
                id: e.id * 16 + 5,
                x: hw + 0.1,
                y: top * 0.99,
                px: -hw - 0.1,
                py: top * 0.99,
                r: 0.11,
                jy: -0.045,
                soft: 0.4 * e.level,
              });
            },
          });
        },
        /* one puff: it swells from within, slowly, and pushes what is round it apart. Heaps are made of nothing else */
        puff(p) {
          /* wide at the foot, narrower and made of smaller puffs towards the crown */
          const v = R() ** 0.8,
            w = (0.4 - 0.27 * v) * p.size,
            x = U(-1, 1) * w * clamp(hw, 0.8, 1.2),
            y =
              top * 0.55 +
              v * 0.3465 * tallness() * (p.size - 0.12) * (1 - (0.35 * Math.abs(x)) / w),
            T = U(2.4, 4),
            size = mix(0.12, 0.08, v) * U(0.75, 1.35) * tallness();
          emitter({
            role: 'puff',
            x: p.x + x,
            y: Math.min(y, top * 0.93),
            r: 0.05,
            visible: 0,
            solid: false,
            rise: 0.5,
            fall: 0.7,
            ttl: T,
            move(e) {
              const u = clamp(e.age / T, 0, 1),
                k = e.level;
              e.nx = e.x + (p.x - p.px) * 0.8;
              e.ny = e.y + 0.02 * H;
              source({
                id: e.id * 16 + 3,
                x: e.x,
                y: e.y,
                r: size * (0.7 + 0.5 * sm(0, 1, u)),
                rate: e.th.fill * (2.1 + 4 * sm(2.4, 1.2, S.t - S.born)) * k,
                soft: 0,
                sink: -0.018 * k,
                colour: e.th.smoke,
              });
            },
          });
        },
        /* light inside the mass: at least 1.2 s of real time up and 2 s down at any speed on offer, never two at once */
        glow(x, y, o) {
          o = o || {};
          if (S.lit && S.em.includes(S.lit)) return false;
          const k = Math.max(1, S.tempo / SPEEDS.fast),
            up = (o.up || U(1.5, 2.2)) * k,
            down = (o.down || U(2.6, 4)) * k,
            hue = pick(th.glows),
            p = (o.power || 1) * U(0.75, 1.1) * (hue[2] < hue[0] ? 0.6 : 1),
            go = o.go || 0;
          S.lit = emitter({
            role: 'glow',
            x,
            y,
            r: 0.05,
            visible: 0,
            solid: false,
            rise: 0.02,
            fall: 0.02,
            ttl: up + down,
            light: { colour: hue, power: 0, z: 0.2, r: 0.14 },
            move(e, h) {
              e.nx += go * h;
              const t = e.age;
              e.light.power = p * e.th.glow * (t < up ? sm(0, up, t) : sm(up + down, up, t));
            },
          });
          return true;
        },
        /* lightning inside one part of the mass: it strikes three to five times within half a second and glows on for one, all in real
           seconds at any speed on offer. With flashing reduced: up in a tenth of a second, down over two, now and then with one weaker pulse a second later. One at a time. Sparks burst out round it and fall from the underside */
        flash(x, y) {
          if (S.calm || th.cast !== 'thunder' || S.em.some((e) => e.role === 'bolt')) return false;
          let bx = x,
            bs = -9;
          if (x == null)
            for (const l of S.vents)
              if (Math.abs(l.x) < hw * 0.86) {
                const g = Math.min(0.8, Math.abs(l.x - S.boltX)) + U(0, 0.4);
                if (g > bs) {
                  bs = g;
                  bx = l.x + U(-0.08, 0.08);
                }
              }
          S.boltX = bx;
          const by = y == null ? top * U(0.49, 0.6) : y,
            again = R() < 0.3 ? U(0.95, 1.2) : 0,
            p = U(1.8, 2.3),
            far = Math.sqrt(tallness()),
            hits = [[0, 1]];
          let owe = 0;
          S.bolt = U(3, 7.5);
          for (let i = 2 + Math.floor(RS() * 3), t = 0; i > 0; i--)
            hits.push([(t += 0.07 + 0.1 * RS()), 0.45 + 0.65 * RS()]);
          emitter({
            role: 'bolt',
            x: bx,
            y: by,
            r: 0.03,
            visible: 0,
            solid: false,
            rise: 0.01,
            fall: 0.02,
            ttl: 99,
            real: 0,
            light: { colour: [0.72, 0.8, 1], own: true, power: 0, pace: 30, z: 0.15, r: 0.05 },
            move(e, h) {
              const a = (e.real += h / Math.max(0.05, S.tempo)),
                one = sm(0, 0.12, a) * Math.exp(-Math.max(0, a - 0.12) / 0.5),
                two = again
                  ? 0.5 *
                    sm(again, again + 0.12, a) *
                    Math.exp(-Math.max(0, a - again - 0.12) / 0.45)
                  : 0;
              let full = 0.4 * one;
              for (const [t, k] of hits)
                if (a >= t)
                  full = Math.max(
                    full,
                    2.6 * k * sm(0, 0.02, a - t) * Math.exp(-Math.max(0, a - t - 0.02) / 0.07),
                  );
              e.light.z = mix(0.3, 0.15, S.easy);
              e.light.power = S.calm
                ? 0
                : p * mix(full, Math.max(one, two), S.easy) * sm(3, 2.2, a);
              if (a > 3) e.ttl = 0;
              /* the shower: most of it at once, the rest trickles after it */
              if (S.sparks === 'off' || S.calm) return;
              owe += (e.age < 0.2 ? 780 : 110 * sm(1.1, 0.2, e.age)) * h;
              while (owe > 1) {
                owe--;
                const g = U(0, TAU),
                  v = U(0.05, 0.62),
                  hot = R() < 0.25;
                spark(
                  e.x + U(-0.07, 0.07),
                  e.y + U(-0.05, 0.05),
                  Math.cos(g) * v,
                  Math.sin(g) * v * 0.7 - 0.08,
                  U(1.3, 2.5) * far,
                  U(0.0019, 0.004),
                  hot ? [0.8, 0.86, 1] : [1, U(0.6, 0.8), U(0.26, 0.45)],
                  0,
                  -U(1.02, 1.3),
                );
              }
            },
          });
          return true;
        },
        habits(h) {
          S.bolt -= h;
          if (S.bolt <= 0) CAST.thunder.flash();
          S.puffIn -= h;
          if (S.puffIn <= 0) {
            let n = 0;
            for (const e of S.em) if (e.role === 'puff') n++;
            const l = S.vents.filter((e) => e.role === 'heap');
            if (n < (S.t - S.born < 2 ? 14 : 7) && l.length) {
              l.sort((p, q) => (p.fed || 0) - (q.fed || 0));
              const p = l[0];
              p.fed = (p.fed || 0) + 1 / Math.max(0.3, p.full || 1);
              CAST.thunder.puff(p);
            }
            S.puffIn = S.t - S.born < 2 ? 0.05 : S.t - S.born < 4 ? U(0.12, 0.24) : U(0.24, 0.4);
          }
          if (S.lit && S.em.includes(S.lit)) return;
          S.glowIn -= h;
          if (S.glowIn > 0) return;
          S.glowIn = U(0.15, 1);
          let x = 0;
          for (let i = 0; i < 5; i++) {
            x = U(-0.86, 0.86) * hw;
            if (Math.abs(x - S.glowX) > 0.45) break;
          }
          S.glowX = x;
          CAST.thunder.glow(x, top * U(0.52, 0.84));
        },
        events: {
          bolt() {
            return CAST.thunder.flash() && event('bolt', () => {}, 2);
          },
          squall(x0) {
            const x = x0 == null ? U(-0.6, 0.6) * hw : x0,
              d = sign() * 0.1;
            return event(
              'squall',
              (e, t) => {
                const k = sm(0, 1.2, t) * sm(6, 4, t);
                if (S.n % 7 === 0)
                  dent(
                    x + d * t + U(-0.3, 0.3),
                    U(-1, 1) * 0.035 * k,
                    U(0.03, 0.05),
                    U(-0.15, 0.3),
                  );
              },
              6,
            );
          },
          travel() {
            const d = sign();
            if (
              !CAST.thunder.glow(-d * hw * 0.55, top * U(0.6, 0.75), {
                up: 2.2,
                down: 4.6,
                go: d * 0.17,
                power: 1.15,
              })
            )
              return false;
            return event('travel', () => {}, 6);
          },
        },
        air(x, y) {
          if (CAST.thunder.flash(x, clamp(y, top * 0.47, top * 0.75))) return 'bolt';
          if (S.lit) S.lit.ttl = Math.min(S.lit.ttl, S.lit.age + 9);
          if (CAST.thunder.glow(x, clamp(y, top * 0.45, top * 0.9))) return 'glow';
          CAST.thunder.events.squall(x);
          return 'squall';
        },
        wet(x) {
          CAST.thunder.events.squall(x);
        },
      },
    });
    Object.assign(CAST, {
      /* a signal flare, fired from beyond one side: a point climbs on a thin crooked trail, tips over, lights, and sinks for a long time under a
         parachute one does not see. It is the only light there is. One at a time, the next as the last one dies */
      flare: {
        common: ['fish'],
        rest: [10, 18],
        smoke: () => th.smoke,
        enter() {
          S.vents = [];
          S.shot = 0.4;
          S.flank = sign();
          S.wind = -S.flank;
          S.tone = null;
          S.nextEvent = Math.max(S.nextEvent, U(16, 26));
          emitter({
            role: 'wind',
            x: 0,
            y: top * 0.5,
            r: 0.1,
            visible: 0,
            solid: false,
            move(e) {
              for (let i = 0; i < 2; i++)
                source({
                  id: e.id * 16 + i,
                  x: hw + 0.1,
                  y: top * (0.3 + 0.5 * i),
                  px: -hw - 0.1,
                  py: top * (0.3 + 0.5 * i),
                  r: 0.24 * tallness(),
                  jx: S.wind * (0.05 + 0.035 * i + 0.02 * Math.sin(S.t * 0.07 + e.seed + i)),
                  soft: 0.16 * e.level,
                });
            },
          });
        },
        live() {
          let n = 0;
          for (const e of S.em)
            if ((e.role === 'shot' && !e.done) || (e.role === 'flare' && !e.out)) n++;
          return n;
        },
        habits(h) {
          S.shot -= h;
          if (S.shot > 0 || CAST.flare.live()) return;
          CAST.flare.fire();
          S.shot = 1;
        },
        fire(o) {
          o = o || {};
          if (CAST.flare.live() > 1 || th.cast !== 'flare') return null;
          const d =
              o.x == null
                ? (S.flank = o.side || (R() < 0.7 ? -S.wind : S.wind))
                : (S.flank = o.x < 0 ? -1 : 1),
            x0 = d * (hw + 0.05),
            y0 = U(0.05, 0.13),
            tx = o.x == null ? d * (hw - U(0.6, 1.3) * Math.min(1, hw)) : o.x,
            ty = o.y == null ? top * U(0.7, 0.84) : o.y,
            T = U(1.3, 1.6) * tallness() * Math.sqrt(ty / top);
          const tone = o.tone || S.tone || (R() < 0.86 ? th.tones[0] : pick(th.tones.slice(1)));
          S.tone = null;
          return emitter({
            role: 'shot',
            x: x0,
            y: y0,
            r: 0.011,
            visible: 1,
            glow: 2,
            dry: 1,
            body: [1, 0.78, 0.5],
            rise: 0.05,
            fall: 0.15,
            light: { colour: [1, 0.55, 0.28], own: true, power: 0.5, z: 0.08, r: 0.04 },
            move(e) {
              /* fast at first, then slower and slower, until it tips over */
              const u = e.age / T,
                w =
                  sm(0, 0.3, u) *
                  (0.011 * Math.sin(e.age * 6.1 + e.seed) +
                    0.005 * Math.sin(e.age * 13.7 + e.seed * 2));
              e.nx = x0 + (tx - x0) * (1 - Math.max(0, 1 - u / 1.12) ** 1.5) + w;
              e.ny = y0 + (ty - y0) * (1 - (1 - u) ** 2);
              if (e.level > 0)
                source({
                  id: e.id * 16,
                  x: e.nx,
                  y: e.ny,
                  px: e.px,
                  py: e.py,
                  r: 0.012,
                  rate: 30 * (1 - 0.35 * u) * e.level,
                  heat: 0.05,
                  soft: 0,
                  colour: e.th.smoke,
                });
              if (u >= 1.12 && !e.done) {
                e.done = true;
                e.ttl = e.age;
                if (!e.leave) CAST.flare.burn(e.nx, e.ny, tone);
              }
            },
          });
        },
        burn(x, y, tone) {
          const T = U(10, 15),
            lands = R() < 0.55,
            v = lands ? y / T : (y * U(0.7, 0.86)) / T,
            s0 = U(0, 9),
            bright = tone[0] * 0.3 + tone[1] * 0.6 + tone[2] * 0.1,
            full = th.power / Math.max(0.3, bright) ** 0.6,
            skin = tone.map((c) => 0.35 + 0.65 * c);
          let cx = x;
          return emitter({
            role: 'flare',
            T,
            x,
            y,
            r: 0.019,
            visible: 1,
            glow: 0,
            dry: 1,
            body: skin.slice(),
            rise: 0.02,
            fall: 0.8,
            shed: 0,
            light: { colour: tone, own: true, power: 0, z: 0.07, r: 0.05 },
            move(e, h) {
              const t = e.age;
              let on = sm(0, 0.35, t);
              if (!e.wet) {
                cx += S.wind * 0.022 * h;
                const a = 0.03 * sm(0, 2.5, t),
                  p = t * 1.75 + s0;
                e.nx = cx + a * (Math.sin(p) - Math.sin(s0) * sm(2.5, 0, t));
                e.ny = y - v * t - 0.006 * sm(0, 2.5, t) * Math.cos(2 * p) + 0.006 * sm(0, 2.5, t);
                /* burnt out in the air: two slow sinkings of the flame, then nothing */
                if (!lands && t > T) {
                  e.out = true;
                  const q = (t - T) / 2.6;
                  on *= sm(1, 0.1, q) * (0.76 + 0.24 * Math.cos(q * TAU * 1.5));
                  if (q >= 1) e.ttl = 0;
                }
                if (on * e.level > 0.02)
                  source({
                    id: e.id * 16,
                    x: e.nx,
                    y: e.ny + 0.012,
                    px: e.px,
                    py: e.py + 0.012,
                    r: 0.037,
                    rate: 46 * on * e.level,
                    heat: 1.5,
                    soft: 0.25,
                    jy: 0.07,
                    colour: e.th.smoke,
                  });
                /* drops of slag fall off, cool and go out. Some last as far as the water */
                if (S.sparks !== 'off') {
                  e.shed += 6.5 * on * h;
                  while (e.shed > 1) {
                    e.shed--;
                    spark(
                      e.nx + U(-0.008, 0.008),
                      e.ny - 0.015,
                      U(-0.06, 0.06),
                      U(-0.12, 0.03),
                      U(0.6, 2),
                      U(0.0017, 0.0033),
                      [1, U(0.32, 0.55), 0.12],
                      0,
                      -U(0.5, 0.9),
                    );
                  }
                }
                if (lands && e.ny <= 0) {
                  e.wet = S.t;
                  e.out = true;
                  plash(e.nx, 0.019, 0.5, true, 0);
                  CAST.flare.hiss(e.nx);
                }
              } else {
                /* under water it glows on for a moment and is gone */
                const k = (S.t - e.wet) / 2.2;
                e.ny = e.y1 = (e.y1 == null ? -0.004 : e.y1) - 0.05 * h;
                on = 0.8 * (1 - clamp(k, 0, 1)) ** 1.5;
                if (k >= 1) e.ttl = 0;
              }
              e.glow = 2.6 * on;
              for (let i = 0; i < 3; i++) e.body[i] = skin[i] * (0.25 + 0.75 * on);
              e.light.power = full * on * (1 + 0.03 * Math.sin(t * 2.3 + s0));
            },
          });
        },
        /* white steam where it went in, off the water itself */
        hiss(x) {
          emitter({
            role: 'steam',
            x,
            y: 0.01,
            r: 0.03,
            visible: 0,
            solid: false,
            rise: 0.03,
            fall: 0.5,
            ttl: 1.1,
            move(e) {
              const k = e.level * sm(1.6, 0.5, e.age),
                w = 0.03 + 0.05 * sm(0, 0.5, e.age);
              if (k <= 0.01) return;
              source({
                id: e.id * 16,
                x: x + w,
                y: 0.012,
                px: x - w,
                py: 0.012,
                r: 0.024,
                rate: 9 * k,
                heat: 1.6,
                soft: 0,
                colour: [0.95, 0.96, 1],
              });
              source({ id: e.id * 16 + 1, x, y: 0.03, r: 0.07, sink: -0.2 * k, soft: 0 });
            },
          });
        },
        events: {
          second() {
            const f = CAST.flare,
              n = f.live();
            if (n > 1) return false;
            if (!n) f.fire();
            later(n ? 0 : 4.5, () => f.fire({ side: -S.flank }));
            return event('second', () => {}, 5);
          },
          other() {
            const f = CAST.flare;
            S.tone = pick(th.tones.slice(1));
            if (!f.live()) f.fire();
            return event('other', () => {}, 3);
          },
        },
        touch(e) {
          if (e.role !== 'flare' || S.sparks === 'off') return null;
          for (let i = 0; i < 26; i++) {
            const a = U(0, TAU),
              v = U(0.05, 0.4);
            spark(
              e.nx,
              e.ny,
              Math.cos(a) * v,
              Math.sin(a) * v,
              U(0.6, 1.6),
              U(0.0018, 0.0034),
              [1, U(0.35, 0.6), 0.14],
              0,
              -0.8,
            );
          }
          return 'burst';
        },
        /* a tap in the air: the next flare lights just there */
        air(x, y) {
          if (
            CAST.flare.fire({
              x: clamp(x, -hw * 0.9, hw * 0.9),
              y: clamp(y, top * 0.4, top * 0.93),
            })
          )
            return 'flare';
          return CAST.vents.air(x, y);
        },
      },
      /* birds that keep apart, line up, stay together and follow a lead that wanders. Each draws one hair of smoke, so the flock is a sheet
         of fine lines that folds. They fly in depth too; what one sees is the sheet from the side */
      flock: {
        common: ['fish'],
        rest: [4, 8],
        smoke: () => th.smoke,
        enter() {
          /* it always comes in from beyond the edge */
          const n = Math.round(clamp(132 * Math.sqrt((hw * top) / 1.4), 110, 150)),
            x0 = -sign() * (hw + 0.5),
            d = -Math.sign(x0);
          S.vents = [];
          S.hawk = null;
          S.skim = U(6, 10);
          S.low = -9;
          S.lead = { x: x0 + d * 0.9, y: top * 0.5, z: 0, a: U(0, 99), side: 0 };
          S.birds = Array.from({ length: n }, (_, i) => {
            const x = x0 + U(-0.4, 0.4),
              y = top * 0.5 + U(-0.2, 0.2);
            return {
              x,
              y,
              z: U(-0.16, 0.16),
              px: x,
              py: y,
              vx: d * U(0.45, 0.6),
              vy: U(-0.1, 0.1),
              vz: 0,
              ax: 0,
              ay: 0,
              az: 0,
              wet: -9,
              group: i % 2,
              c: i % 13 === 5 ? th.tones[2] : th.tones[R() < 0.55 ? 0 : 1],
              w: U(0.75, 1.15),
              f: U(0, TAU),
              df: 0,
              big: i % 14 === 3 ? U(1.55, 2) : U(0.8, 1.15),
              a: 0,
            };
          });
          for (const b of S.birds) b.lit = b.c.map((v) => 0.45 + 0.55 * v);
          const B = S.birds;
          emitter({
            role: 'flock',
            x: x0,
            y: top * 0.5,
            r: 0.02,
            visible: 0,
            solid: false,
            rise: 0.05,
            fall: 1.2,
            move(e, h) {
              if (e.leave)
                for (const b of B) {
                  b.px = b.x;
                  b.py = b.y;
                  b.x += b.vx * h;
                  b.y = Math.max(0.01, b.y + b.vy * h);
                  b.f += b.df;
                }
            },
            figs(a, put) {
              for (const b of B) {
                const v = Math.hypot(b.vx, b.vy) + 1e-3;
                put(
                  mix(b.px, b.x, a),
                  Math.max(0.006, mix(b.py, b.y, a)),
                  0.0195 * b.big * clamp(1 + b.z * 2.2, 0.68, 1.4),
                  Math.atan2(b.vy, b.vx),
                  b.lit,
                  this.level,
                  0,
                  b.f + b.df * a,
                  1,
                  clamp(b.vz * 0.8 + (0.25 * b.vy) / v, -0.4, 0.4),
                );
              }
            },
          });
        },
        habits(h) {
          const B = S.birds,
            L = S.lead,
            t = S.t,
            n = B.length,
            part = S.part > t;
          /* the lead runs round the picture in loops that never repeat; now and then it goes down to the water */
          S.skim -= h;
          if (S.skim <= 0) {
            S.skim = U(10, 20);
            S.low = t + 2.2;
          }
          const low = S.low > t;
          const gx =
              hw * 0.66 * Math.sin(t * 0.47 + L.a) * Math.cos(t * 0.113 + L.a * 2) +
              hw * 0.24 * Math.sin(t * 0.91 + L.a * 3) +
              (L.side && L.until > t ? L.side * hw * 0.8 : 0),
            gy = low
              ? 0.015
              : top *
                (hw < 1
                  ? 0.5 + 0.34 * Math.sin(t * 0.5 + L.a * 1.7) + 0.1 * Math.sin(t * 1.1 + L.a)
                  : 0.55 + 0.24 * Math.sin(t * 0.61 + L.a * 1.7) + 0.13 * Math.sin(t * 1.27 + L.a));
          L.x += (clamp(gx, -hw * 0.68, hw * 0.68) - L.x) * h * 1.6;
          L.y += (gy - L.y) * h * (low ? 2.6 : 1.6);
          L.z = 0.14 * Math.sin(t * 0.8 + L.a);
          for (let i = 0; i < n; i++) {
            const b = B[i];
            /* a third of them look round in each step */
            if ((i + S.n) % 3 === 0) {
              let sx = 0,
                sy = 0,
                sz = 0,
                mx = 0,
                my = 0,
                mz = 0,
                vx = 0,
                vy = 0,
                vz = 0,
                k = 0;
              for (let j = 0; j < n; j++) {
                if (j === i) continue;
                const q = B[j],
                  dx = q.x - b.x,
                  dy = q.y - b.y,
                  dz = q.z - b.z,
                  d2 = dx * dx + dy * dy + dz * dz;
                if (d2 > 0.05 || (part && q.group !== b.group)) continue;
                const d = Math.sqrt(d2) + 1e-4;
                k++;
                mx += dx;
                my += dy;
                mz += dz;
                vx += q.vx;
                vy += q.vy;
                vz += q.vz;
                if (d < 0.095) {
                  const f = (0.095 - d) / 0.095 / d;
                  sx -= dx * f;
                  sy -= dy * f;
                  sz -= dz * f;
                }
              }
              const g = part ? (b.group ? 1 : -1) * 0.45 : 0,
                lx = L.x + g * hw - b.x,
                ly = Math.min(top * 0.85, L.y + (part ? (b.group ? 0.16 : -0.1) : 0)) - b.y,
                lz = L.z - b.z,
                ld = Math.hypot(lx, ly, lz) + 0.12;
              b.ax = sx * 2.6 + (lx / ld) * 1.05;
              b.ay = sy * 2.6 + (ly / ld) * 1.05;
              b.az = sz * 2.6 + (lz / ld) * 0.7 - b.z * 0.8;
              if (k) {
                b.ax += (vx / k - b.vx) * 2.3 + (mx / k) * 2.2;
                b.ay += (vy / k - b.vy) * 2.3 + (my / k) * 2.2;
                b.az += (vz / k - b.vz) * 2.3 + (mz / k) * 2.2;
              }
              if (S.hawk) {
                const dx = b.x - S.hawk.x,
                  dy = b.y - S.hawk.y,
                  d = Math.hypot(dx, dy) + 1e-3,
                  f = 7 * sm(0.34, 0.05, d);
                b.ax += (dx / d) * f;
                b.ay += (dy / d) * f;
              }
              /* away from the edges, the harder the nearer */
              const ex = Math.abs(b.x) - (hw - Math.min(0.34, hw * 0.3));
              if (ex > 0) b.ax -= Math.sign(b.x) * ex * 26;
              const eu = b.y - (top - 0.24);
              if (eu > 0) b.ay -= eu * 26;
              const el = (low ? 0.02 : 0.16) - b.y;
              if (el > 0) b.ay += el * 16;
              const a = Math.hypot(b.ax, b.ay, b.az),
                m = 3.4;
              if (a > m) {
                b.ax *= m / a;
                b.ay *= m / a;
                b.az *= m / a;
              }
            }
            b.vx += b.ax * h;
            b.vy += b.ay * h;
            b.vz += b.az * h;
            const v = Math.hypot(b.vx, b.vy, b.vz) + 1e-6,
              w = clamp(v, 0.42, 0.72) / v;
            b.vx *= w;
            b.vy *= w;
            b.vz *= w;
            b.px = b.x;
            b.py = b.y;
            b.x += b.vx * h;
            b.y += b.vy * h;
            b.z += b.vz * h;
            if (b.y < 0.006) {
              b.y = 0.006;
              b.vy = Math.abs(b.vy) * 0.6 + 0.05;
              if (t - b.wet > 0.5) {
                b.wet = t;
                dent(b.x, 0.06, 0.013, clamp(b.z, -0.1, 0.16));
                S.crossings++;
              }
            }
            const near = clamp(
              0.85 + b.z * 1.6,
              0.5,
              1.2,
            ); /* many faint, broad trails that run together into one veil */
            thread(
              b.x,
              b.y,
              b.px,
              b.py,
              0.0115 * near,
              1.9 * b.w * near,
              b.c,
            ); /* it beats its wings when it climbs or turns, and glides when it sinks */
            b.df = (17 + 9 * b.w) * (0.25 + 0.75 * sm(-0.3, 0.05, b.vy)) * h;
            b.f += b.df;
          }
          if (S.hawk) {
            const q = S.hawk;
            q.x += q.vx * h;
            q.y += q.vy * h;
            if (t > q.end) S.hawk = null;
          }
        },
        events: {
          /* all turn round at once: the turn runs through the flock as a fold */
          about() {
            S.lead.side = -Math.sign(S.lead.x || 1);
            S.lead.until = S.t + 3;
            return event('about', () => {}, 3.5);
          },
          part() {
            S.part = S.t + U(4, 6);
            return event('part', () => {}, 6);
          },
          skim() {
            S.skim = U(10, 20);
            S.low = S.t + 2.6;
            return event('skim', () => {}, 4);
          },
          hawk() {
            const d = sign(),
              b = S.birds[0];
            S.hawk = {
              x: b.x - d * 0.5,
              y: Math.min(top, b.y + 0.35),
              vx: d * 0.75,
              vy: -0.42,
              end: S.t + 1.7,
            };
            return event('hawk', () => {}, 3);
          },
        },
        air(x, y) {
          S.hawk = { x, y, vx: 0, vy: 0, end: S.t + 0.9 };
          return 'hawk';
        },
        wet(x) {
          S.lead.x = x;
          S.low = S.t + 2;
        },
      },

      /* shells that leave the water, climb and open. Sparks draw the arms in smoke; the arms hang, sag and drift */
      shells: {
        common: WATER,
        rest: [7, 13],
        smoke: () => th.smoke,
        enter() {
          S.vents = [];
          S.arms = [];
          S.openAt = -9;
          S.shell = 0.2;
          S.lastX = 0;
          S.kind = '';
        },
        habits(h) {
          S.shell -= h;
          if (S.shell <= 0) {
            CAST.shells.launch();
            S.shell = U(3.2, 4.8);
          }
          const t = S.t;
          for (let i = 0; i < S.arms.length; i++) {
            const a = S.arms[i];
            a.t += h;
            if (a.t > a.T) {
              S.arms.splice(i--, 1);
              continue;
            }
            const k = Math.exp(-a.drag * h),
              c = Math.cos(a.bend * h),
              s = Math.sin(a.bend * h),
              vx = (a.vx * c - a.vy * s) * k,
              vy = (a.vx * s + a.vy * c) * k - a.g * h;
            a.vx = vx;
            a.vy = vy;
            a.px = a.x;
            a.py = a.y;
            a.x += vx * h;
            a.y += vy * h;
            if (a.y < 0.004) {
              dent(a.x, 0.05, 0.012);
              a.t = a.T;
              continue;
            }
            const v = Math.hypot(vx, vy),
              f = sm(a.T, a.T * 0.45, a.t) * sm(0, 0.1, a.t);
            thread(a.x, a.y, a.px, a.py, a.r, a.rate * f * clamp(v / (106 * a.r), 0.12, 1), a.c);
            /* crackle: the tip bursts into a little cluster of sparks that blink, each for itself, and only now is there light */
            if (a.crack && a.t >= a.crack) {
              a.crack = 0;
              CAST.shells.crack(a);
            }
            a.owe += h * a.glit * f;
            if (a.owe > 1 && S.sparks !== 'off') {
              a.owe -= 1;
              spark(a.x, a.y, vx * 0.5, vy * 0.5, U(0.3, 0.55), U(0.0016, 0.0026), a.hot, 0, -0.12);
            }
          }
        },
        /* how the next one opens: x and height are chosen away from the last one */
        launch(x, y, kind) {
          /* never two openings within 2.75 s, 1.6 s of real time at the highest speed: one that comes too early waits under water */
          const g = 0.55,
            H1 =
              y == null ? top * (hw < 1 ? U(0.36, 0.8) : U(0.56, 0.76)) : clamp(y, 0.2, top * 0.86),
            up = Math.sqrt((2 * (H1 + 0.05)) / g),
            early = (S.openAt || -9) + 2.75 - S.t - up;
          S.openAt = S.t + up + Math.max(0, early);
          if (early > 0) {
            later(early, () => CAST.shells.rise(x, H1, kind));
            return null;
          }
          return CAST.shells.rise(x, H1, kind);
        },
        rise(x, H1, kind) {
          if (!S.arms || th.cast !== 'shells') return null;
          const g = 0.55;
          let best = x,
            bs = -9;
          if (x == null)
            for (let i = 0; i < 6; i++) {
              const q = U(-0.68, 0.68) * hw,
                g = Math.min(0.9, Math.abs(q - S.lastX)) + U(0, 0.25);
              if (g > bs) {
                bs = g;
                best = q;
              }
            }
          S.lastX = best;
          const c = pick(th.fires),
            wob = U(0, 9),
            drift = U(-0.05, 0.05),
            x0 = best - drift * 1.5,
            kinds = { round: 3, willow: 2, halo: 1.6, double: 1.6, crackle: 2 },
            kd = kind || weigh(kinds, S.kind);
          S.kind = kd;
          return emitter({
            role: 'shell',
            x: x0,
            y: -0.05,
            r: 0.011,
            visible: 1,
            glow: 1.5,
            big: true,
            rise: 0.05,
            fall: 0.12,
            body: [1, 0.72, 0.4],
            ttl: 9,
            v: Math.sqrt(2 * g * (H1 + 0.05)),
            light: { colour: [1, 0.68, 0.36], own: true, power: 0.35, z: 0.1, r: 0.05 },
            sparks: 10,
            spark: [1, 0.6, 0.25],
            move(e, h) {
              if (e.open) return;
              e.v -= g * h;
              const ox = e.nx,
                oy = e.ny;
              e.ny += e.v * h;
              e.nx +=
                (drift +
                  0.035 * Math.sin(e.age * 9 + wob) +
                  0.02 * Math.sin(e.age * 17 + wob * 2)) *
                h;
              if (e.ny > 0.01)
                for (let i = 0; i < 2; i++)
                  thread(
                    e.nx + i * 0.004,
                    e.ny,
                    ox + i * 0.004,
                    Math.max(0.004, oy),
                    0.0068,
                    (i ? 3 : 7) * clamp(e.v / 0.34, 0.3, 1),
                    e.th.smoke,
                  );
              if (e.v < 0.05) {
                e.open = true;
                e.ttl = e.age;
                CAST.shells.open(e.nx, e.ny, kd, c, e.th);
              }
            },
          });
        },
        open(x, y, kind, c, own) {
          if (th !== own) return;
          const room = Math.sqrt(tallness()),
            size = U(0.85, 1.15) * Math.min(room, 1.25) * clamp(hw / 0.85, 0.72, 1),
            turn = U(0, TAU),
            tilt = U(0.35, 0.8),
            lean = U(-0.5, 0.5);
          const arm = (dx, dy, o) =>
            S.arms.push({
              x,
              y,
              px: x,
              py: y,
              vx: dx,
              vy: dy,
              t: 0,
              T: 1.8,
              drag: 1.9,
              g: 0.07,
              bend: U(-0.9, 0.9),
              r: 0.0085,
              rate: 10,
              c: own.smoke.map((v, i) => mix(v, c[i], 0.4)),
              hot: c,
              glit: 9,
              owe: R(),
              ...o,
            });
          /* directions spread evenly over a ball and seen from the front, so that some arms come towards us and look short */
          const ball = (n, v, o) => {
            for (let i = 0; i < n; i++) {
              const z1 = 1 - (2 * (i + 0.5)) / n,
                q = Math.sqrt(1 - z1 * z1),
                a = turn + i * 2.39996 + U(-0.12, 0.12),
                s = v * size * U(0.92, 1.08);
              arm(Math.cos(a) * q * s, z1 * s, typeof o === 'function' ? o(i) : o);
            }
          };
          if (kind === 'willow')
            ball(20, 0.72, () => ({
              T: U(2.8, 3.8),
              drag: 1.5,
              g: 0.26,
              bend: U(-0.15, 0.15),
              glit: 6,
            }));
          else if (kind === 'halo') {
            const n = 26,
              w = 0.95 * size;
            for (let i = 0; i < n; i++) {
              const a = (i / n) * TAU,
                u = Math.cos(a) * w,
                v = Math.sin(a) * w * tilt;
              arm(
                u * Math.cos(lean) - v * Math.sin(lean),
                u * Math.sin(lean) + v * Math.cos(lean),
                { bend: 0.35, T: 1.3 },
              );
            }
            ball(5, 0.16, { T: 1 });
          } else if (kind === 'double') {
            const d = pick(own.fires.filter((q) => q !== c));
            ball(20, 1.0, {});
            ball(12, 0.46, { c: own.smoke.map((v, i) => mix(v, d[i], 0.45)), hot: d, T: 1.3 });
          } else if (kind === 'crackle') {
            /* no light from here on: two or three lamps wait, spread over the ball, until the sparks in their part appear */
            const n = Math.round(U(20, 25)),
              m = 3,
              spots = [];
            for (let i = 0; i < m; i++) spots.push({ x, y, n: 0, all: 0, hits: [], z: U(0, 9) });
            ball(n, 0.98, (i) => ({
              T: 1.95,
              glit: 0,
              c: own.smoke.map((v, i) => mix(v, c[i], 0.4) * 0.5),
              crack: 1.34 + U(-0.2, 0.2),
              spots,
              sum: 14 * n,
            }));
            for (const s of spots) CAST.shells.gleam(s, c, n);
          } else ball(Math.round(U(22, 30)), 0.98, {});
          /* the light of the opening: up at once (calm: in a third of a second), down in two and more, of real time at any speed */
          emitter({
            role: 'flare',
            small: kind === 'crackle',
            x,
            y,
            r: 0.02,
            visible: 0,
            solid: false,
            rise: 0.02,
            ttl: 5.5,
            beat: 0,
            light: { colour: c.map((v) => mix(v, 1, 0.3)), own: true, power: 0, z: 0.16, r: 0.1 },
            move(e) {
              const k = Math.max(0.6, S.tempo),
                a = e.age / k;
              e.light.power = e.small
                ? 0.7 * sm(0, mix(0.04, 0.1, S.easy), a) * (1 - sm(0.08, 0.32, a))
                : 1.9 *
                  sm(0, mix(0.06, 0.36, S.easy), a) *
                  (1 - sm(mix(0.06, 0.36, S.easy), 2.6, a));
              /* the burst itself leaves a small cloud, where the arms begin */
              if (e.age < 0.6)
                source({
                  id: e.id * 16 + 1,
                  x,
                  y,
                  r: 0.07 * size,
                  rate: 6 * sm(0.6, 0.1, e.age),
                  soft: 0,
                  sink: -0.1 * sm(0.6, 0.1, e.age),
                  colour: own.smoke.map((v, i) => mix(v, c[i], 0.25) * (e.small ? 0.4 : 1)),
                });
            },
          });
        },
        /* the end of one arm of a crackle: 8 to 14 sparks in short hops. A size below zero makes a spark blink, its swirl is then how often a second */
        crack(a) {
          const n = 8 + Math.floor(R() * 7),
            k = clamp(S.tempo, 0.5, 1.7),
            rate = mix(15, 3.2, S.easy) / k;
          let best = a.spots[0],
            bd = 9;
          const turn = Math.atan2(a.y - a.spots[0].oy, a.x - a.spots[0].ox);
          best = a.spots[Math.floor(((turn / TAU + 1) % 1) * a.spots.length) % a.spots.length];
          best.x = (best.x * best.n + a.x * n) / (best.n + n);
          best.y = (best.y * best.n + a.y * n) / (best.n + n);
          best.n += n;
          best.hits.push([S.t, n]);
          const gold = [1, 0.76, 0.36].map((v, i) => mix(v, a.hot[i], 0.22));
          for (let i = 0; i < n; i++) {
            const g = RS() * TAU,
              v = 0.12 + 0.42 * RS(),
              L = (0.8 + 0.7 * RS()) * k;
            if (S.sparks !== 'off')
              spark(
                a.x,
                a.y,
                a.vx * 0.5 + Math.cos(g) * v,
                a.vy * 0.5 + Math.sin(g) * v,
                L,
                -(0.0019 + 0.0028 * RS() ** 2),
                gold,
                rate * (0.7 + 0.6 * RS()),
                -0.16,
              );
          }
        },
        /* the light of one part of the glitter: as strong as the sparks that are still alive there */
        gleam(s, c, arms) {
          s.ox = s.x;
          s.oy = s.y;
          const gold = [1, 0.76, 0.36].map((v, i) => mix(v, c[i], 0.22));
          emitter({
            role: 'gleam',
            x: s.x,
            y: s.y,
            r: 0.02,
            visible: 0,
            solid: false,
            rise: 0.02,
            ttl: 4.2,
            light: { colour: gold, own: true, power: 0, z: 0.13, r: 0.08, pace: 8 },
            move(e, h) {
              const k = clamp(S.tempo, 0.5, 1.7);
              let p = 0;
              for (const [t, n] of s.hits) {
                const u = (S.t - t) / k;
                p += n * sm(0, mix(0.05, 0.3, S.easy), u) * sm(1.5, 0.5, u);
              }
              if (s.n) {
                /* the middle of the glitter shifts with every burst, the lamp follows it gently */
                const q = s.lit ? 1 - Math.exp(-h * 5) : 1;
                s.lit = true;
                e.nx += (s.x - e.nx) * q;
                e.ny += (s.y - e.ny) * q;
              }
              const w =
                1 +
                (1 - S.easy) *
                  0.3 *
                  (0.5 * Math.sin((S.t / k) * 47 + s.z) + 0.5 * Math.sin((S.t / k) * 71 + s.z * 3));
              e.light.power =
                S.sparks === 'off'
                  ? 0
                  : mix(2.1, 1.4, S.easy) * Math.min(1.3, p / ((arms * 11) / 3)) * w;
            },
          });
        },
        events: {
          crackle() {
            S.shell = 3.4;
            CAST.shells.launch(null, null, 'crackle');
            return event('crackle', () => {}, 4);
          },
          willow() {
            S.shell = 3.4;
            CAST.shells.launch(null, null, 'willow');
            return event('willow', () => {}, 4);
          },
          halo() {
            S.shell = 3.4;
            CAST.shells.launch(null, null, 'halo');
            return event('halo', () => {}, 4);
          },
          /* one after the other across the picture, never two at once */
          salvo() {
            const n = hw > 1 ? 4 : 3,
              d = sign(),
              dark = R() < 0.5 ? Math.floor(R() * n) : -1;
            order(n, d).forEach((i, k) =>
              later(k * 2.9, () =>
                CAST.shells.launch(
                  (((i + 0.5) / n) * 2 - 1) * hw * 0.7,
                  top * (0.55 + 0.08 * (i % 2)),
                  k === dark ? 'crackle' : pick(['round', 'double']),
                ),
              ),
            );
            S.shell = n * 2.9 + 0.4;
            return event('salvo', () => {}, n * 2.9);
          },
        },
        air(x, y) {
          if (S.shell < 1.6) S.shell = 2.9;
          CAST.shells.launch(clamp(x, -hw * 0.85, hw * 0.85), y);
          return 'shell';
        },
        wet(x) {
          if (S.shell < 1.6) S.shell = 2.9;
          CAST.shells.launch(clamp(x, -hw * 0.85, hw * 0.85));
        },
      },

      /* an unseen brush writes long strokes on still air. A stroke holds, then loosens from its first end */
      brush: {
        common: WATER,
        rest: [9, 16],
        smoke: () => S.ink,
        enter() {
          S.vents = [];
          S.strokes = [];
          S.pen = null;
          S.plan = null;
          S.dip = 0;
          S.wait = 0;
          S.palette = th.inks
            .slice()
            .sort(() => R() - 0.5)
            .slice(0, 3);
          S.phrase = 0;
          S.ink = S.palette[0];
          S.lastX = 9;
          S.kind = '';
          /* the brush: it comes in from beyond the edge with ink on it, goes from stroke to stroke and dips into the water for a new colour */
          const s = sign(),
            b = (S.tool = {
              x: s * (hw + 0.25),
              y: top * U(0.55, 0.8),
              px: 0,
              py: 0,
              vx: -s * 0.4,
              vy: 0,
              a: 1.2,
              pa: 1.2,
              press: 0,
              bend: 0,
              cut: 0,
              ax: 0,
              ay: 0,
              w: 0.03,
              c: S.ink.slice(),
              t: 0,
            });
          b.px = b.x;
          b.py = b.y;
          emitter({
            role: 'tip',
            kind: 3,
            x: b.x,
            y: b.y,
            r: 0.013,
            visible: 1,
            glow: 0,
            solid: false,
            body: b.c,
            rise: 0.05,
            fall: 1,
            light: { colour: b.c, power: 0, z: 0.07, r: 0.05 },
            move(e, h) {
              if (e.leave) {
                b.px = b.x;
                b.py = b.y;
                b.pa = b.a;
                b.press *= 1 - 4 * h;
                b.vy += 1.2 * h;
                b.x += b.vx * h;
                b.y += b.vy * h;
              }
              e.nx = b.x;
              e.ny = b.y;
              e.light.power = 0.22 * b.press;
            },
            figs(a, put) {
              put(
                mix(b.px, b.x, a) + b.ax,
                mix(b.py, b.y, a) + b.ay,
                0.5,
                mix(b.pa, b.a, a),
                b.c,
                this.level,
                1 + 0.4 * b.cut,
                b.w / 0.5,
                b.press,
                b.bend,
              );
            },
          });
        },
        /* it flies like something held by a hand: softly towards a place, never faster than an arm */
        carry(x, y, h, k) {
          const b = S.tool,
            w = k || 3.4;
          let ax = (x - b.x) * w * w - b.vx * 2 * w,
            ay = (y - b.y) * w * w - b.vy * 2 * w;
          const m = Math.hypot(ax, ay),
            l = 9;
          if (m > l) {
            ax *= l / m;
            ay *= l / m;
          }
          b.vx += ax * h;
          b.vy += ay * h;
          const v = Math.hypot(b.vx, b.vy);
          if (v > 1.9) {
            b.vx *= 1.9 / v;
            b.vy *= 1.9 / v;
          }
          b.x += b.vx * h;
          b.y += b.vy * h;
          return Math.hypot(x - b.x, y - b.y);
        },
        /* a path as places a hundredth of a unit apart, inside the picture */
        path(kind, cx, cy) {
          const p = [],
            high = hw < 1,
            big = clamp(Math.min(hw, top) * 0.36, 0.22, 0.36) * U(0.85, 1.1) * (high ? 1.45 : 1),
            d = sign(),
            a0 = U(0, TAU),
            up = U(-0.35, 0.35),
            n = 400;
          let f;
          if (kind === 'spiral') {
            const turns = U(1.7, 2.3);
            f = (u) => {
              const r = big * (0.14 + 0.86 * (d > 0 ? u : 1 - u)),
                a = a0 + turns * TAU * u;
              return [r * Math.cos(a), r * Math.sin(a) * 0.92];
            };
          } else if (kind === 'wave') {
            const w = hw * U(0.62, 0.8),
              k = U(1.2, 1.8);
            f = (u) => [
              d * w * (2 * u - 1),
              big * 0.62 * Math.sin(u * TAU * k + a0) * (1 - 0.35 * u) + up * 0.4 * (2 * u - 1),
            ];
          } else if (kind === 'knot') {
            const w = Math.min(hw * 0.72, big * 2.3);
            f = (u) => {
              const s = 2 * u - 1;
              return [
                d * (w * s - 0.34 * w * Math.sin(u * TAU)),
                big * (0.95 * Math.cos(s * Math.PI * 0.92) * -1 + 0.2 * s),
              ];
            };
          } else {
            const sweep = U(2.2, 3.6),
              w = big * U(1.05, 1.5),
              h = big * U(0.8, 1.05);
            f = (u) => {
              const a = a0 + d * sweep * (u - 0.5);
              return [w * Math.cos(a) + d * 0.2 * w * u, h * Math.sin(a)];
            };
          }
          let x0 = 9,
            x1 = -9,
            y0 = 9,
            y1 = -9;
          const q = [];
          const lean = high && kind !== 'spiral' ? sign() * U(0.9, 1.25) : 0,
            lc = Math.cos(lean),
            ls = Math.sin(lean),
            long = high && kind === 'wave' ? 1.5 : 1;
          for (let i = 0; i <= n; i++) {
            let v = f(i / n);
            if (high) v = [v[0] * long * lc - v[1] * ls, v[0] * long * ls + v[1] * lc];
            q.push(v);
            x0 = Math.min(x0, v[0]);
            x1 = Math.max(x1, v[0]);
            y0 = Math.min(y0, v[1]);
            y1 = Math.max(y1, v[1]);
          }
          const m = 0.08,
            fit = Math.min(1, (2 * (hw - m)) / (x1 - x0), (top - 0.1 - m) / (y1 - y0)),
            ox = clamp(cx - ((x0 + x1) / 2) * fit, -hw + m - x0 * fit, hw - m - x1 * fit),
            oy = clamp(cy - ((y0 + y1) / 2) * fit, 0.1 - y0 * fit, top - m - y1 * fit);
          let lx = q[0][0] * fit + ox,
            ly = q[0][1] * fit + oy;
          p.push(lx, ly);
          for (let i = 1; i <= n; i++) {
            const x = q[i][0] * fit + ox,
              y = q[i][1] * fit + oy;
            let l = Math.hypot(x - lx, y - ly);
            while (l >= 0.01) {
              const k = 0.01 / l;
              lx += (x - lx) * k;
              ly += (y - ly) * k;
              p.push(lx, ly);
              l = Math.hypot(x - lx, y - ly);
            }
          }
          return p;
        },
        stroke(kind, x, y) {
          let bx = x,
            bs = -9;
          if (x == null)
            for (let i = 0; i < 6; i++) {
              const q = U(-0.6, 0.6) * hw,
                d = Math.abs(q - S.lastX),
                g = (S.first ? Math.min(1, d) : -Math.abs(d - 0.38)) + U(0, 0.2);
              if (g > bs) {
                bs = g;
                bx = q;
              }
            }
          S.lastX = bx;
          S.first = false;
          const k = kind || weigh({ arc: 3, spiral: 1.6, wave: 1.6, knot: 1.8 }, S.kind);
          S.kind = k;
          const pts = CAST.brush.path(
            k,
            bx,
            y == null ? top * (hw < 1 ? U(0.28, 0.66) : U(0.42, 0.62)) : y,
          );
          S.plan = {
            pts,
            n: pts.length / 2,
            s: 0,
            v: 0.15,
            seed: U(0, 99),
            wide: U(0.034, 0.056) * clamp(Math.min(hw, top) / 0.9, 0.85, 1.2),
            fast: U(1.3, 1.9),
            c: S.ink,
            old: null,
            hairs: Array.from({ length: 34 }, () => [
              R() < 0.16 ? U(0, 0.2) : U(0.3, 1.25),
              U(0.35, 1),
              U(0, 9),
            ]),
          };
          S.plan.x = pts[0];
          S.plan.y = pts[1];
          S.plan.t = 0;
          return S.plan;
        },
        habits(h) {
          const t = S.t,
            p = S.pen,
            b = S.tool,
            ox0 = b.x,
            oy0 = b.y;
          b.pa = b.a;
          let press = 0;
          if (p) {
            /* it sets off slowly, runs, and slows down before it lifts. Fast is thin and dry, slow is broad and wet */
            const u = p.s / (p.n - 1),
              want =
                p.fast *
                (0.28 + 0.72 * sm(0, 0.22, u) * sm(1, 0.72, u)) *
                (1 + 0.22 * Math.sin(u * 9 + p.seed));
            p.v += (want - p.v) * h * 6;
            p.s = Math.min(p.n - 1.001, p.s + (p.v * h) / 0.01);
            const i = Math.floor(p.s),
              f = p.s - i,
              a = Math.max(0, i - 2),
              b = Math.min(p.n - 1, i + 3),
              tx = p.pts[b * 2] - p.pts[a * 2],
              ty = p.pts[b * 2 + 1] - p.pts[a * 2 + 1],
              l = Math.hypot(tx, ty) || 1,
              nx = -ty / l,
              ny = tx / l,
              x = mix(p.pts[i * 2], p.pts[i * 2 + 2], f),
              y = mix(p.pts[i * 2 + 1], p.pts[i * 2 + 3], f);
            const press1 = sm(0, 0.07, u) * sm(1, 0.86, u),
              w = p.wide * (1.4 - 0.95 * sm(0.3, 1.7, p.v)) * (0.04 + 0.96 * Math.sqrt(press1)),
              dry = Math.min(1, 0.35 * sm(0.6, 1.5, p.v) + 0.85 * sm(0.3, 0.95, u)),
              now = [];
            p.x = x;
            p.y = y;
            const m = p.hairs.length;
            for (let j = 0; j < m; j++) {
              const q = p.hairs[j],
                o = ((j + 0.5) / m) * 2 - 1,
                ox = x + nx * o * w,
                oy = Math.max(0.004, y + ny * o * w);
              now.push(ox, oy);
              if (!p.old) continue;
              /* a hair that runs dry breaks off and takes hold again */
              const ink =
                  q[0] *
                  mix(
                    1,
                    sm(q[1] * 0.9, q[1] * 0.9 - 0.5, 0.5 + 0.5 * Math.sin(p.s * 0.05 + q[2]) - 0.2),
                    dry,
                  ),
                v = Math.hypot(ox - p.old[j * 2], oy - p.old[j * 2 + 1]) / h;
              thread(
                ox,
                oy,
                p.old[j * 2],
                p.old[j * 2 + 1],
                0.0036,
                17 * ink * clamp(v / 0.38, 0.05, 1) * (0.3 + 0.7 * press1),
                p.c,
              );
            }
            p.old = now;
            {
              const g = S.tool,
                y1 = Math.max(0.004, y);
              g.vx = (x - g.x) / h;
              g.vy = (y1 - g.y) / h;
              g.x = x;
              g.y = y1;
              g.w = p.wide * 1.1;
            }
            press = clamp(w / (p.wide * 1.1), 0.1, 1);
            if (p.s >= p.n - 1.01) {
              S.pen = null;
              S.phrase--;
              S.wait = S.phrase > 0 ? U(0.1, 0.3) : U(0.5, 1);
              if (S.phrase <= 0 && !S.plan) {
                S.dip = 1;
                S.dipX = clamp(S.tool.x * 0.8 + U(-0.15, 0.15), -hw * 0.8, hw * 0.8);
              }
            }
          } else if (S.plan) {
            /* to where the stroke begins, tip first; it settles there for a moment and then draws */
            const q = S.plan;
            q.t += h;
            const d = CAST.brush.carry(q.x, q.y, h, 4.2 + q.t * 2);
            if ((d < 0.012 && Math.hypot(b.vx, b.vy) < 0.22) || q.t > 3) {
              b.x = q.x;
              b.y = q.y;
              S.pen = q;
              S.plan = null;
              S.strokes.push({
                pts: q.pts,
                n: q.n,
                t: S.t,
                at: 0,
                hold: U(6.5, 8.5),
                seed: U(0, 99),
              });
            }
          } else if (S.dip === 1) {
            /* down into the water. What is left of the old colour stays there */
            CAST.brush.carry(S.dipX, -0.13, h, 3.6);
            if (b.y < -0.085) {
              S.dip = 2;
              S.ink = pick(S.palette.filter((c) => c !== S.ink));
              S.fresh = true;
              for (let i = 0; i < 3; i++) b.c[i] = S.ink[i];
              b.drip = 1.1;
            }
          } else if (S.dip === 2) {
            if (CAST.brush.carry(S.dipX, 0.34, h, 3) < 0.12) {
              S.dip = 0;
              S.wait = Math.min(S.wait, 0.15);
            }
          } else if (
            (CAST.brush.carry(b.x + 0.05 * Math.sin(t * 0.9), Math.max(b.y, 0.3), h, 2),
            (S.wait -= h) <= 0)
          ) {
            if (S.phrase <= 0) {
              S.first = true;
              S.phrase = Math.round(U(2, 3.4));
            }
            CAST.brush.stroke(S.next);
            S.next = null;
          }
          /* how it is held: upright, leaning into the way it goes; the bristles trail behind. Rings where it goes in and out, and drops while it is wet */
          b.px = ox0;
          b.py = oy0;
          b.press += (press - b.press) * Math.min(1, h * 14);
          {
            const lean = 1.18 - 0.2 * clamp(b.vx, -1.2, 1.2) + 0.05 * Math.sin(t * 0.8);
            b.a += (lean - b.a) * h * 3;
            const side = -Math.sin(b.a) * b.vx + Math.cos(b.a) * b.vy;
            {
              const v = Math.hypot(b.vx, b.vy),
                q = Math.atan2(b.vy, b.vx) - b.a,
                to =
                  S.pen && v > 0.02
                    ? clamp(
                        (-Math.sin(q) / (Math.abs(Math.cos(q)) + 0.25)) *
                          Math.sign(Math.cos(q) || 1),
                        -1,
                        1,
                      ) * b.press
                    : 0;
              b.cut += (to - b.cut) * Math.min(1, h * 10);
              /* and as far ahead as it takes to cover the corner that is left */
              const gap =
                  S.pen && v > 0.02
                    ? b.w *
                        b.press *
                        clamp(
                          Math.abs(Math.sin(q)) / (Math.abs(Math.cos(q)) + 0.3) - Math.abs(b.cut),
                          0,
                          1.1,
                        ) +
                      0.004
                    : 0,
                k = Math.min(1, h * 10);
              b.ax += ((b.vx / (v || 1)) * gap - b.ax) * k;
              b.ay += ((b.vy / (v || 1)) * gap - b.ay) * k;
            }
            b.bend +=
              (clamp(side * 0.09, -0.11, 0.11) * (0.35 + 0.65 * b.press) - b.bend) *
              Math.min(1, h * 8);
          }
          if (oy0 > 0 !== b.y > 0) {
            dent(b.x, b.y > 0 ? 0.09 : -0.11, 0.03, 0.02);
            S.crossings++;
          }
          if (b.drip > 0 && b.y > 0.03) {
            b.drip -= h;
            b.owe = (b.owe || 0) + h * 34 * b.drip;
            while (b.owe > 1) {
              b.owe--;
              if (S.sparks !== 'off')
                spark(
                  b.x + U(-0.012, 0.012),
                  b.y,
                  b.vx * 0.2 + U(-0.02, 0.02),
                  U(-0.1, 0),
                  0.7,
                  U(0.002, 0.0034),
                  b.c.map((v) => 0.25 + 0.75 * v),
                  0,
                  -1.6,
                  true,
                );
            }
          }
          /* what has stood long enough is loosened by a breath that runs along it from its first end */
          for (let i = 0; i < S.strokes.length; i++) {
            const s = S.strokes[i];
            if (t - s.t < s.hold) continue;
            s.at += (0.24 * h) / 0.01;
            if (s.at >= s.n + 30) {
              S.strokes.splice(i--, 1);
              continue;
            }
            for (let k = 0; k < 3; k++) {
              const j = Math.floor(s.at) - k * 14;
              if (j < 0 || j >= s.n) continue;
              const q = Math.sin(j * 0.11 + s.seed),
                g = Math.sin(j * 0.047 + s.seed * 2);
              source({
                id: 200 + i * 4 + k,
                x: s.pts[j * 2] + 0.03 * g,
                y: Math.max(0.03, s.pts[j * 2 + 1] + 0.03 * q),
                r: 0.065,
                swirl: 0.5 * q,
                jx: 0.1 * g,
                jy: 0.05 + 0.08 * q,
                soft: 0.16,
              });
            }
          }
        },
        events: {
          spiral: () => CAST.brush.ask('spiral'),
          wave: () => CAST.brush.ask('wave'),
          knot: () => CAST.brush.ask('knot'),
        },
        ask(k) {
          S.next = k;
          if (S.phrase <= 0) S.phrase = 1;
          if (!S.pen && !S.plan) S.wait = Math.min(S.wait, 0.2);
          return event(k, () => {}, 4);
        },
        air(x, y) {
          if (!S.pen && !S.plan) {
            S.dip = 0;
            if (S.phrase <= 0) S.phrase = 1;
            CAST.brush.stroke(null, x, y);
            return 'stroke';
          }
          S.next = null;
          E.vortex(x, y);
          return 'puff';
        },
      },
      /* two sheets slide over each other and roll up along their seam. The wind feeds them in from the sides, so it never ends */
      winds: {
        common: WATER,
        rest: [12, 20],
        smoke: () => S.pair[0],
        enter() {
          S.vents = [];
          S.pair = pick(th.pairs);
          S.side = sign();
          S.born = S.t;
          /* the sheets hurry in at the start, and the first eddies turn as fast. Against the bright sky that would flicker, so there they come in more gently */
          S.haul = S.day && !S.calm && (S.reduce || S.forced) ? [1.4, 4.4, 3.2] : [3, 2.8, 1.8];
          S.hard = 0;
          S.hardTo = 0;
          S.windSeed = U(0, 99);
          for (const s of [1, -1])
            S.vents.push(
              emitter({
                role: 'sheet',
                x: -s * S.side * (hw + 0.03),
                y: 0.3,
                r: 0.03,
                visible: 0,
                solid: false,
                s,
                colour: S.pair[s > 0 ? 0 : 1],
                move(e) {
                  const w = CAST.winds.seam(),
                    t = S.t,
                    d = s * S.side,
                    x = -d * (hw + 0.03),
                    k = e.level,
                    n = 3,
                    c = e.colour;
                  e.nx = x;
                  e.ny = s > 0 ? w.y + 0.15 : w.y * 0.5;
                  if (k <= 0) return;
                  const lo = s > 0 ? w.y : 0.02,
                    hi = s > 0 ? Math.min(top * 0.9, w.y + 0.3 * tallness()) : w.y,
                    rush = CAST.winds.rush();
                  /* bands of a lighter and a deeper tone in each sheet: they show how the billows are wound up */
                  for (let i = 0; i < n; i++) {
                    const a = mix(lo, hi, i / n),
                      b = mix(lo, hi, (i + 1) / n),
                      q = 0.8 + 0.2 * Math.sin(t * (0.31 + 0.07 * i) + e.seed + i * 2),
                      o = i % 2 ? e.th.bands[s > 0 ? 0 : 1] : 0;
                    for (let j = 0; j < 3; j++)
                      bandC[j] = o ? mix(c[j], 1, o) : i ? c[j] * 0.5 : c[j];
                    /* with flashing reduced, dark bands are lifted at dawn: what winds up in the eddies then differs less from the sky between */
                    if (S.dawn * S.easy > 0) {
                      const l = 0.21 * bandC[0] + 0.72 * bandC[1] + 0.07 * bandC[2],
                        u = clamp((0.5 - l) / (1 - l), 0, 1) * 0.75 * S.dawn * S.easy;
                      for (let j = 0; j < 3; j++) bandC[j] = mix(bandC[j], 1, u);
                    }
                    /* while the sheets rush in at the start one dab a step would leave a notched edge: then three, a third of a step's way apart, all with one id and so one shape */
                    const slim = s > 0 && i === n - 1 ? 0.6 : 1,
                      dabs = rush > 1.3 ? 3 : 1;
                    for (let j = 0; j < dabs; j++) {
                      const x1 = x + (d * (s > 0 ? w.up : w.down) * rush * H * j) / dabs;
                      source({
                        id: e.id * 16 + i,
                        x: x1,
                        y: a + 0.006,
                        px: x1,
                        py: b - 0.006,
                        r: 0.028,
                        rate: (30 * q * slim * k * rush) / dabs,
                        soft: 0,
                        colour: bandC,
                      });
                    }
                  }
                },
              }),
            );
        },
        /* height, thickness and speed of the seam drift slowly, each in its own time */
        rush: () => (S.haul ? 1 + S.haul[0] * sm(S.haul[1], S.haul[2], S.t - S.born) : 1),
        seam() {
          const t = S.t,
            z = S.windSeed || 0;
          return {
            y: top * (0.42 + 0.045 * Math.sin(t * 0.061 + z)),
            half: 0.024 + 0.006 * Math.sin(t * 0.083 + z * 2),
            up: 0.33 + 0.05 * Math.sin(t * 0.071 + z * 3) + 0.08 * S.hard,
            down: 0.29 + 0.04 * Math.sin(t * 0.053 + z * 4) + 0.06 * S.hard,
          };
        },
        tune(p, f) {
          const w = CAST.winds.seam();
          p.wind[0] = mix(p.wind[0], w.y, f);
          p.wind[1] = mix(p.wind[1], w.half, f);
          const rush = CAST.winds.rush();
          p.wind[2] = S.side * w.up * f * rush;
          p.wind[3] = -S.side * w.down * f * rush;
          p.wind[4] *= 1 + 9 * sm(2.8, 1.8, S.t - S.born);
        },
        habits(h) {
          S.hard += (S.hardTo - S.hard) * h * 0.6;
        },
        events: {
          harder: () => {
            S.hardTo = 1;
            return event(
              'harder',
              (e, t) => {
                if (t > 8) S.hardTo = 0;
              },
              9,
            );
          },
          /* a second, weaker seam on the upper edge of the high sheet */
          upper: () => {
            const n = Math.round(U(4, 6)),
              a = U(0.2, 0.28),
              z = U(0, 9);
            return event(
              'upper',
              (e, t) => {
                const w = CAST.winds.seam(),
                  k = sm(0, 1.5, t) * sm(8, 6, t),
                  y = Math.min(top * 0.9, w.y + 0.3 * tallness());
                for (let i = 0; i < n; i++) {
                  const x =
                    (((i + 0.5) / n) * 2 - 1) * hw * 1.1 +
                    S.side * 0.17 * (t - 4) +
                    0.04 * Math.sin(z + i * 2);
                  source({
                    id: e.id + i,
                    x,
                    y: y + 0.012 * Math.sin(z * 3 + i),
                    r: 0.1,
                    jx: S.side * 0.17,
                    swirl: S.side * a * k,
                    soft: 0.1 * k,
                  });
                }
              },
              8,
            );
          },
          billow: () => {
            const x = -S.side * hw * U(0.1, 0.5);
            return event(
              'billow',
              (e, t) => {
                const w = CAST.winds.seam(),
                  k = sm(0, 1, t) * sm(5, 3.5, t);
                source({
                  id: e.id,
                  x: x + S.side * 0.02 * t,
                  y: w.y,
                  r: 0.2,
                  swirl: -S.side * 0.34 * k,
                  soft: 0.12 * k,
                });
              },
              5,
            );
          },
        },
        air(x, y) {
          E.vortex(x, y);
          return 'puff';
        },
      },

      /* wisps come in from every side, wind up into arms and vanish at a dark point that wanders */
      eye: {
        common: WATER,
        rest: [10, 18],
        smoke: () => S.pair[0],
        most: 12,
        enter() {
          const z = U(0, 99),
            n = 8,
            E0 = (S.eye = {
              x: 0,
              y: 0,
              hx: U(-0.25, 0.25) * hw,
              hy: top * 0.5,
              go: 0,
              held: false,
              tx: 0,
              ty: 0,
              roam: 1,
              rest: 0,
              force: 1,
              on: false,
              soft: false,
              t: 9,
              off: 9,
              flare: 0,
              ring: false,
              idle: 0,
              late: 0,
            });
          S.vents = [];
          S.pair = pick(th.pairs);
          S.turn = sign();
          S.deep = 0;
          S.deepTo = 0;
          E0.x = E0.hx;
          E0.y = E0.hy;
          S.hub = emitter({
            role: 'eye',
            x: E0.x,
            y: E0.y,
            r: 0.08,
            visible: 0,
            solid: false,
            eye: E0,
            light: { colour: th.hot, power: 1.1, z: 0.1, r: 0.06 },
            /* a black disc, with a thin ring of light round it that is brighter on the side that turns towards us. While it is dragged it is drawn where the finger has it, not where the last step had it */
            figs(a, put) {
              const q = E0.flare,
                c = th.hot || [1, 0.8, 0.5];
              if (this.level > 0)
                put(
                  E0.held ? E0.x : mix(this.x, this.nx, a),
                  E0.held ? E0.y : mix(this.y, this.ny, a),
                  0.17 * (1 + 0.3 * clamp(S.deep, -0.6, 1) + 0.12 * q),
                  0.5 + 0.3 * Math.sin(S.t * 0.11 + z),
                  [c[0] * (1 + 0.8 * q), c[1] * (1 + 0.8 * q), c[2] * (1 + 0.8 * q)],
                  this.level,
                  2,
                  S.turn,
                  S.deep,
                  0,
                );
            },
            move(e, h) {
              const t = S.t,
                q = E0,
                real = h / Math.max(0.25, S.tempo);
              q.go -= q.go * h * 0.05;
              if (q.held) {
                e.nx = q.x;
                e.ny = q.y;
              } else {
                const far = Math.max(hw * 0.6, Math.abs(q.hx)),
                  wx = q.hx + (q.go + hw * 0.13 * Math.sin(t * 0.083 + z)) * q.roam,
                  wy = q.hy + top * 0.07 * Math.sin(t * 0.107 + z * 2) * q.roam,
                  p = CAST.eye.keep(clamp(wx, -far, far), wy);
                e.nx += (p[0] - e.nx) * h * 0.5;
                e.ny += (p[1] - e.ny) * h * 0.5;
                q.x = e.nx;
                q.y = e.ny;
              }
              /* pushed: the pull turns round at once, for a second or for as long as it is held, and then comes back smoothly. Held for long it eases off a little */
              q.t += real;
              const out = !q.soft && (q.on || q.t < 1);
              if (out) {
                q.off = 0;
                q.force += (-(0.7 + 0.5 * Math.exp(-q.t / 1.5)) - q.force) * Math.min(1, real * 30);
              } else {
                q.off += real;
                q.force += (1 - q.force) * Math.min(1, real * 3 * sm(0, 0.9, q.off));
              }
              q.flare = clamp(-q.force, 0, 1.2);
              e.light.power = 1.1 * (1 + 1.4 * q.flare);
              const f = q.force,
                pull = Math.max(f, 0),
                blow = Math.max(-f, 0),
                k = e.level * (0.85 + 0.15 * Math.sin(t * 0.19 + z * 3)) * (1 + 0.4 * S.deep);
              e.pull = k * f;
              if (k <= 0) return;
              source({
                id: e.id * 16 + 1,
                x: e.nx,
                y: e.ny,
                r: blow > 0 ? 0.1 : 0.085,
                sink: k * (0.46 * pull - 0.75 * blow),
                soft: 0,
              });
              const spin = 1 - 0.75 * Math.min(1, blow);
              source({
                id: e.id * 16 + 2,
                x: e.nx,
                y: e.ny,
                r: 0.3,
                swirl: S.turn * 0.62 * k * spin,
                sink: -0.55 * blow * k,
                soft: 0.14 * spin,
              });
              source({
                id: e.id * 16 + 3,
                x: e.nx,
                y: e.ny,
                r: 0.7,
                swirl: S.turn * 0.56 * k * spin,
                soft: 0.09 * spin,
              });
              /* the water below is drawn down into a dish, or pushed out of the way, and rings run out from it */
              press(e.id, e.nx, clamp(-0.29 * k * f, -0.35, 0.3), 0.2, 0.05);
              if (q.ring) {
                q.ring = false;
                dent(e.nx, 0.24, 0.09, 0.05);
                later(0.3, () => dent(e.nx, -0.14, 0.09, 0.05));
              }
              if (S.n % 84 === 0) dent(e.nx, -0.03 * k, 0.05, 0.05);
            },
          });
          for (let i = 0; i < n; i++) S.vents.push(CAST.eye.wisp((i / n) * TAU + U(-0.2, 0.2), i));
        },
        /* where the middle of the disc may be: all of it in the picture, and clear of the water */
        keep: (x, y) => [clamp(x, 0.17 - hw, hw - 0.17), clamp(y, 0.19, top - 0.17)],
        /* one of the points that go round and feed the eye. a: where on the way round, q: how far out, 1 = the edge of the picture. at: a place to start from */
        wisp(a, i, at) {
          const own = S.eye,
            hub = S.hub,
            two = at ? (R() < 0.5 ? 1 : 0) : i % 3 === 1 ? 1 : 0,
            shade = at ? pick([0, 1, 2]) : i % 3 ? (i * 5) % 3 : 0,
            c = S.pair[two];
          const w = { ox: hub.nx * 0.85, oy: mix(top * 0.5, hub.ny, 0.85), wx: 0, wy: 0 };
          /* half as wide on the side where the eye is near the edge, so that the way round always stays inside the picture */
          const span = (cx, cy) => [
            cx > 0
              ? clamp(hw * 0.96 - w.ox, 0.22, 0.95 * top)
              : clamp(hw * 0.96 + w.ox, 0.22, 0.95 * top),
            cy > 0
              ? clamp(top * 0.96 - w.oy, 0.2, 0.62 * top)
              : clamp(w.oy - 0.05, 0.16, 0.62 * top),
          ];
          let far = null;
          if (at) {
            const dx = at[0] - w.ox,
              dy = at[1] - w.oy,
              s = span(dx, dy);
            a = Math.atan2(dy / s[1], dx / s[0]);
            far = Math.hypot(dx / s[0], dy / s[1]);
          }
          return emitter({
            role: 'wisp',
            x: at ? at[0] : 0,
            y: at ? at[1] : top * 0.5,
            r: 0.014,
            visible: 1,
            glow: 0.8,
            solid: false,
            rise: at ? 0.25 : 0.8,
            fall: 0.3,
            colour: c.map((v, j) => clamp(v * [1, 0.72, 1.12][shade] + 0.02 * j, 0, 1)),
            body: c.map((v) => 0.3 + 0.7 * v),
            a,
            glint: at ? 1 : 0,
            move(e, h) {
              /* each goes slowly round the picture near its edge and is carried in from there. The middle of its way follows the eye late and in its own time */
              const t = S.t,
                pace = 0.55 + 0.35 * Math.abs(Math.sin(e.seed * 7)),
                gx = hub.nx * 0.85,
                gy = mix(top * 0.5, hub.ny, 0.85);
              w.wx += (pace * pace * (gx - w.ox) - 2 * pace * w.wx) * h;
              w.wy += (pace * pace * (gy - w.oy) - 2 * pace * w.wy) * h;
              w.ox += w.wx * h;
              w.oy += w.wy * h;
              e.a += S.turn * h * (0.085 + 0.02 * Math.sin(t * 0.13 + e.seed));
              const want = 0.8 + 0.1 * Math.sin(t * 0.17 + e.seed * 2);
              if (far == null) far = want;
              else far += (want - far) * h * 0.22;
              const cx = Math.cos(e.a),
                cy = Math.sin(e.a),
                s = span(cx, cy);
              e.nx = clamp(w.ox + s[0] * far * cx, -hw - 0.12, hw + 0.12);
              e.ny = clamp(w.oy + s[1] * far * cy, 0.05, top);
              /* it lights up as it comes, and once more as it goes out */
              e.glint *= Math.exp(-h * 4);
              e.glow = 0.8 + 1.4 * e.glint;
              if (e.gone) return;
              const dx = hub.nx - e.nx,
                dy = hub.ny - e.ny,
                l = Math.hypot(dx, dy) || 1,
                f = own.force,
                tx = (-dy / l) * -S.turn,
                ty = (dx / l) * -S.turn,
                v = 0.3 * (0.8 + 0.4 * S.deep) * (f < 0 ? 1 - 0.5 * f : 1),
                in1 = f < 0 ? 0.9 * f : 0.4 * f,
                round = 0.92 * (f < 0 ? 1 + 0.4 * f : 1),
                jx = ((in1 * dx) / l + round * tx) * v,
                jy = ((in1 * dy) / l + round * ty) * v,
                k = e.level * (0.75 + 0.25 * Math.sin(t * 0.43 + e.seed * 3));
              source({
                id: e.id * 16 + 1,
                x: e.nx,
                y: e.ny,
                r: 0.036 + 0.014 * Math.sin(e.seed * 5),
                rate: 21 * k,
                jx,
                jy,
                soft: 0.6,
                colour: e.colour,
              });
              source({
                id: e.id * 16 + 2,
                x: e.nx + jx * 0.4,
                y: Math.max(0.03, e.ny + jy * 0.4),
                r: 0.12,
                jx,
                jy,
                soft: 0.16 * k,
              });
            },
          });
        },
        live: () => S.em.filter((e) => e.role === 'wisp' && !e.leave && !e.gone),
        out(e) {
          e.gone = true;
          e.glint = 1;
          e.ttl = Math.min(e.ttl, e.age);
        },
        add(x, y) {
          const l = CAST.eye.live();
          for (let i = 0; i <= l.length - CAST.eye.most; i++) CAST.eye.out(l[i]);
          const e = CAST.eye.wisp(0, 0, [x, y]);
          S.vents.push(e);
          return e;
        },
        /* what lies under the finger. The eye wins inside its disc, then the nearest point, then the eye's rim */
        hit(x, y, reach) {
          const q = S.eye,
            d = Math.hypot(q.x - x, q.y - y),
            disc = 0.105 * (1 + 0.3 * clamp(S.deep, -0.6, 1));
          if (d <= disc) return S.hub;
          let best = null,
            bd = Math.max(reach || 0, 0.03);
          for (const e of CAST.eye.live()) {
            const l = Math.hypot(e.nx - x, e.ny - y);
            if (l <= bd) {
              bd = l;
              best = e;
            }
          }
          return best || (d <= Math.max(disc, reach || 0) ? S.hub : null);
        },
        hover: (x, y, reach) => {
          const e = CAST.eye.hit(x, y, reach);
          return !e ? '' : e === S.hub ? 'grab' : 'pointer';
        },
        /* a press on the eye turns its pull into a push, a drag from there carries it along */
        take(x, y, reach) {
          const q = S.eye;
          if (CAST.eye.hit(x, y, reach) !== S.hub) return null;
          let dx = 0,
            dy = 0;
          q.on = true;
          q.soft = false;
          q.t = 0;
          q.ring = true;
          q.idle = 0;
          return {
            name: 'push',
            move(x, y) {
              if (!q.held) {
                q.held = true;
                q.on = false;
                q.soft = true;
                q.off = 0.3;
                dx = q.x - x;
                dy = q.y - y;
                q.go = 0;
                q.roam = 0;
              }
              const p = CAST.eye.keep(x + dx, y + dy);
              q.tx = p[0];
              q.ty = p[1];
            },
            end() {
              q.on = false;
              q.idle = 0;
              if (q.held) {
                q.held = false;
                q.hx = q.x;
                q.hy = q.y;
                q.roam = 0;
                q.rest = 20;
              }
            },
          };
        },
        /* real time: the eye keeps up with the finger at any speed of the scene */
        always(dt) {
          const q = S.eye;
          if (q.held) {
            const p = CAST.eye.keep(q.tx, q.ty),
              k = 1 - Math.exp(-dt * 30);
            q.x += (p[0] - q.x) * k;
            q.y += (p[1] - q.y) * k;
          } else if (q.rest > 0) q.rest -= dt;
          else if (q.roam < 1) q.roam = Math.min(1, q.roam + dt / 12);
          /* everything tapped away: it stays empty for half a minute without a touch, then new ones drift in from beyond the edge */
          q.idle += dt;
          if (q.idle > 30 && !S.freeze) {
            const l = CAST.eye.live();
            if (!l.length) q.late = 5;
            if (q.late > 0 && (q.next = (q.next || 0) - dt) <= 0) {
              q.next = 4;
              q.late--;
              const s = sign();
              CAST.eye.add(s * (hw + 0.1), top * U(0.3, 0.8));
            }
          } else {
            q.late = 0;
            q.next = 0;
          }
        },
        fit(k, kt) {
          const q = S.eye;
          q.x *= k;
          q.hx *= k;
          q.y *= kt;
          q.hy *= kt;
        },
        habits(h) {
          S.deep += (S.deepTo - S.deep) * h * 0.7;
        },
        events: {
          deepen: () => {
            S.deepTo = 1;
            return event(
              'deepen',
              (e, t) => {
                if (t > 7) S.deepTo = 0;
              },
              8,
            );
          },
          release: () => {
            S.deepTo = -1.4;
            return event(
              'release',
              (e, t) => {
                if (t > 3.5) S.deepTo = 0.6;
                if (t > 7) S.deepTo = 0;
              },
              8,
            );
          },
          stray: () => {
            const q = S.eye;
            if (q.held || (q.rest > 0 && !S.asked)) return false;
            q.rest = 0;
            q.roam = Math.max(q.roam, 0.3);
            q.go = (-Math.sign(q.x || 1) * hw * 0.35) / q.roam;
            return event('stray', () => {}, 5);
          },
        },
        /* a tap on a point puts it out, a tap on empty air lights a new one there */
        air(x, y, reach) {
          S.eye.idle = 0;
          const e = CAST.eye.hit(x, y, reach);
          if (e && e !== S.hub) {
            CAST.eye.out(e);
            return 'out';
          }
          const p = [clamp(x, 0.02 - hw, hw - 0.02), clamp(y, 0.05, top - 0.02)];
          CAST.eye.add(p[0], p[1]);
          return 'new';
        },
      },

      /* fog that is nearly black, and beams that sweep through it from lamps beyond the edges */
      beam: {
        common: WATER,
        rest: [12, 20],
        smoke: () => th.smoke,
        enter() {
          S.vents = [];
          S.wind = sign();
          S.born = S.t;
          S.bank = 0;
          const z = U(0, 99);
          /* a lamp beyond each edge. Its beam swings slowly up and down over the fog, never the same way twice, and never leaves the picture */
          for (const s of [-1, 1])
            CAST.beam.spill(
              CAST.beam.lamp(
                s * (hw + 0.12),
                top * (s < 0 ? 0.62 : 0.5),
                0,
                s,
                th.lamps[s < 0 ? 0 : 1],
                1e9,
              ),
            );
          /* the fog: a low bank that drifts, fed along the water, and denser clumps in it */
          for (let i = 0; i < 4; i++) {
            const home = (((i + 0.5) / 4) * 2 - 1) * hw * 1.05;
            S.vents.push(
              emitter({
                role: 'fog',
                x: home,
                y: 0.06,
                r: 0.1,
                visible: 0,
                solid: false,
                home,
                move(e) {
                  const t = S.t,
                    quick = 1 + 5 * sm(2.2, 1, t - S.born),
                    k = e.level * (0.7 + 0.3 * Math.sin(t * 0.13 + e.seed)) * (1 + 0.9 * S.bank);
                  e.nx = home + 0.2 * Math.sin(t * 0.071 + e.seed);
                  e.ny = 0.045 + 0.02 * Math.sin(t * 0.11 + e.seed * 2);
                  if (k <= 0) return;
                  source({
                    id: e.id * 16 + 1,
                    x: e.nx + 0.28 * hw,
                    y: e.ny,
                    px: e.nx - 0.28 * hw,
                    py: e.ny,
                    r: 0.085,
                    rate: 0.85 * quick * k,
                    jx: S.wind * 0.06,
                    soft: 0.05,
                    colour: e.th.smoke,
                  });
                },
              }),
            );
          }
          for (let i = 0; i < 4; i++)
            CAST.beam.clump(((i + 0.5) / 2 - 1) * hw * 0.9 + U(-0.1, 0.1), U(0.18, 0.56) * top, 1);
          S.clumpIn = U(4, 6);
        },
        lamp(x, y, a0, w, colour, ttl) {
          return emitter({
            role: 'beam',
            x,
            y,
            r: 0.05,
            visible: 0,
            solid: false,
            rise: 1.6,
            fall: 2.4,
            ttl,
            light: {
              colour,
              power: 4.6,
              z: 0.02,
              r: 0.05,
              dir: a0,
              turn: w,
              cone: 0.13,
              soft: 0.22,
              own: 1,
            },
            move(e, h) {
              if (ttl < 1e8) e.light.dir = wrap(e.light.dir + w * h);
              else {
                const t = S.t,
                  d = clamp(
                    -0.2 +
                      0.4 * Math.sin(t * 0.23 + e.seed) +
                      0.13 * Math.sin(t * 0.37 + e.seed * 2),
                    -0.62,
                    0.24,
                  );
                const to = w < 0 ? d : Math.PI - d;
                /* frame() draws between two steps with turn: it has to be the speed the beam really has, or the light trembles */
                e.light.turn = e.age > 0 ? (to - e.light.dir) / h : 0;
                e.light.dir = to;
              }
            },
          });
        },
        /* what a beam scatters on its way through the fog: a faint broad glow that goes along with it, so that the bank below is not black */
        spill(l) {
          const far = hw * 0.85,
            at = (e) => {
              e.nx = l.x + Math.cos(l.light.dir) * far;
              e.ny = Math.max(0.24, l.y + Math.sin(l.light.dir) * far);
            };
          return emitter({
            role: 'spill',
            x: l.x - Math.sign(l.x) * far,
            y: l.y,
            r: 0.05,
            visible: 0,
            solid: false,
            rise: 1.6,
            fall: 2.4,
            light: { colour: l.light.colour, power: 0.13, z: 0.5, r: 0.3, own: 1, shadow: 0.25 },
            move: at,
          });
        },
        /* it comes up out of the bank on the water. Only a tap puts one straight into the air */
        clump(x, y, quick, tap) {
          return emitter({
            role: 'clump',
            x,
            y: tap ? y : 0.03,
            r: 0.08,
            visible: 0,
            solid: false,
            rise: quick ? 0.4 : 2.5,
            fall: 4,
            ttl: U(13, 19),
            size: U(0.08, 0.13),
            move(e, h) {
              e.nx += S.wind * (0.05 + 0.015 * Math.sin(S.t * 0.2 + e.seed)) * h;
              e.ny = mix(
                tap ? y : 0.03,
                y + 0.03 * Math.sin(S.t * 0.13 + e.seed),
                sm(0, quick ? 2.5 : 8, e.age),
              );
              const k = e.level * (quick && e.age < 2 ? 3 : 1);
              source({
                id: e.id * 16 + 1,
                x: e.nx + e.size,
                y: e.ny,
                px: e.nx - e.size,
                py: e.ny + 0.02 * Math.sin(e.seed),
                r: e.size,
                rate: 2.2 * k,
                jx: S.wind * 0.05,
                swirl: 0.05 * Math.sin(e.seed * 7),
                soft: 0.1,
                colour: e.th.smoke,
              });
            },
          });
        },
        habits(h) {
          S.bank *= Math.exp(-h / 6);
          if ((S.clumpIn -= h) <= 0) {
            S.clumpIn = U(4.5, 7);
            CAST.beam.clump(-S.wind * hw * U(0.3, 1.05), U(0.18, 0.46) * top, 0);
          }
        },
        events: {
          third: () => {
            if (S.em.filter((e) => e.role === 'beam' && e.th === th).length > 4) return false;
            const d = sign(),
              x = U(-0.5, 0.5) * hw,
              T = 15;
            const e = CAST.beam.lamp(
              x,
              top + 0.14,
              d > 0 ? Math.PI + 0.1 : -0.1,
              d * 0.21,
              th.lamps[2],
              T,
            );
            e.light.power = 2;
            return true;
          },
          bank: () => {
            S.bank = 1;
            return true;
          },
          clump: () => {
            CAST.beam.clump(U(-0.5, 0.5) * hw, U(0.2, 0.5) * top, 0);
            return true;
          },
        },
        air(x, y) {
          CAST.beam.clump(x, y, 1, true);
          return 'puff';
        },
      },
      /* three curtains of light, each a ribbon that hangs in folds over the far water. Each is painted anew all the time, in hundreds of fine upright strands
         whose places are interleaved from one step to the next, so it stands sharp and smooth and the air cannot smear it. What is near hangs high and tall, what is
         far low and small, so a fold reads as a fold. The second and the third say again what the first did, later and further back */
      aurora: {
        common: WATER,
        rest: [12, 20],
        layer: 0,
        smoke: () => [0.2, 1, 0.5],
        enter() {
          S.vents = [];
          S.sky = U(0, 99);
          S.run = -9;
          S.closed = 0;
          S.closeTo = 0;
          S.line = 0;
          S.lineTo = 0;
          S.runs = 0;
          S.from = 0;
          for (const c of [0, 1, 2])
            S.vents.push(
              emitter({
                role: 'curtain',
                x: 0,
                y: top * 0.5,
                r: 0.1,
                visible: 0,
                solid: false,
                c,
                rise: 2.5,
                move(e) {
                  if (S.n % 3 === c && e.level > 0) CAST.aurora.hang(c, e.level);
                },
              }),
            );
        },
        hang(c, k) {
          const N = 190,
            K = (S.n / 3) | 0,
            z = S.sky,
            late = (1 - 0.94 * S.line) * [0, 5, 11][c],
            t = S.t - late,
            ph = (((S.n / 3) | 0) * 0.618034) % 1,
            far = [0, 0.8, 2][c] * (1 - 0.35 * S.line),
            fold = (0.125 + 0.035 * Math.sin(t * 0.09 + z)) * (1 + 0.75 * S.closed),
            w = hw * 1.5;
          const LOW = [
              [0.16, 1, 0.34],
              [0.08, 0.9, 0.55],
              [0.14, 0.74, 0.8],
            ][c],
            MID = [
              [0.1, 0.72, 0.5],
              [0.12, 0.5, 0.85],
              [0.5, 0.26, 0.95],
            ][c],
            HIGH = [
              [0.42, 0.2, 0.85],
              [0.55, 0.2, 0.8],
              [0.85, 0.2, 0.62],
            ][c];
          let before = NaN;
          for (let i = 0; i < N; i++) {
            const s = ((i + ph) / N) * 2 - 1,
              a =
                (s * 10.4 + 1.5 * Math.sin(s * 2.3 + z * 1.7 + t * 0.031)) * (hw > 1 ? 1 : 0.6) +
                t * 0.13 +
                z +
                c * 0.6,
              b = s * 13.1 - t * 0.19 + z * 2,
              Z = far + 0.8 + 0.8 * Math.sin(a) + 0.25 * Math.sin(b),
              q = 1 / (1 + 0.62 * Math.max(0, Z)),
              x =
                (s * w + hw * (fold * 1.5 * Math.cos(a) + 0.05 * Math.cos(b))) *
                (0.62 + (0.38 * q) / 0.8);
            const gap = Math.abs(x - before) || 0,
              back = x < before ? 0.5 : 1;
            before = x;
            if (Math.abs(x) > hw * 1.12) continue;
            /* rays: narrow ones that wander to one side through broad ones that wander to the other */
            const v = s * 13 + 0.7 * Math.sin(s * 5 + t * 0.16),
              ray =
                0.5 +
                0.24 * Math.sin(v * 2.3 - t * 0.45 + z) +
                0.16 * Math.sin(v * 5.1 + t * 0.7 + c * 2 + 1.8 * Math.sin(v * 1.1 + z)) +
                0.13 * Math.sin(v * 3.7 - t * 0.9 + 2 * Math.sin(v * 0.83 + z)),
              run = Math.exp(-((((s - S.from) * S.runs - ((t - S.run) * 0.34 - 0.1)) / 0.16) ** 2)),
              l =
                Math.max(0.04, ray) * (0.7 + 0.3 * Math.sin(s * 2.7 + t * 0.21 + z * 4)) +
                0.9 * run;
            const y =
                top * (0.05 + 0.47 * q) +
                0.05 * q * Math.sin(s * 5.3 + t * 0.11 + z * 3 + c) +
                0.018 * Math.sin(v * 1.1 + t * 0.3),
              tall = top * q * (0.24 + 0.34 * Math.max(0, ray) + 0.2 * run),
              /* even light along the picture: where the curtain turns round many strands stand in one place and each gives less, or the fold would be a dark box. Its far side is fainter */
              g =
                k *
                [1, 0.8, 0.6][c] *
                back *
                clamp((gap * N) / (w * 1.9), 0.06, 1.7) *
                sm(1, 0.86, Math.abs(s)) *
                (0.45 + 0.75 * q * q) *
                l,
              r0 = 0.0085 * (0.6 + 0.5 * q),
              /* where the curtain is drawn out the strands get as wide as the gaps between them, or each could be told from the next */
              r = clamp(0.5 * gap, r0, 2.4 * r0),
              /* the lengths must not hang together with the places (ph), or the same place always gets the same length: a comb */
              j = (i * 0.7548777 + K * 0.324718) % 1,
              h = (i * 0.5698403 + K * 0.2451223) % 1;
            /* a sharp bright hem, the body over it, and the tips that fade out. Where a stroke ends changes from strand to strand, so no line shows */
            /* a longer stroke gives off more, or it would be paler than its neighbour: again a comb */
            thread(
              x,
              y + tall * (0.05 + 0.1 * j),
              x,
              y,
              r,
              /* where it runs back behind itself the hem is hardly seen, or the two would close to a ring */
              (back < 1 ? 0.4 : 1) * [8.5, 5.8, 4.2][c] * g * (r0 / r) * (0.5 + j),
              LOW,
            );
            thread(
              x,
              y + tall * (0.3 + 0.32 * j),
              x,
              y + tall * 0.08 * h,
              r * 1.15,
              (2.8 * g * (r0 / r) * (0.3 + 0.32 * j - 0.08 * h)) / 0.42,
              MID,
            );
            thread(
              x,
              y + tall * (0.62 + 0.55 * j),
              x,
              y + tall * (0.2 + 0.3 * h),
              r * 1.4,
              (1.3 * g * (r0 / r) * (0.42 + 0.55 * j - 0.3 * h)) / 0.55,
              HIGH,
            );
          }
        },
        habits(h) {
          S.closed += (S.closeTo - S.closed) * h * 0.4;
          S.line += (S.lineTo - S.line) * h * 0.35;
        },
        events: {
          run: () => {
            S.run = S.t;
            S.runs = sign();
            S.from = -S.runs;
            return event('run', () => {}, 8);
          },
          fold: () => {
            S.closeTo = 1;
            return event(
              'fold',
              (e, t) => {
                if (t > 6) S.closeTo = 0;
              },
              9,
            );
          },
          align: () => {
            S.lineTo = 1;
            return event(
              'align',
              (e, t) => {
                if (t > 7) S.lineTo = 0;
              },
              10,
            );
          },
        },
        /* a tap: the light runs out from there */
        air(x) {
          S.run = S.t;
          S.runs = x > 0 ? -1 : 1;
          S.from = clamp(x / (hw * 1.3), -1, 1);
          return 'puff';
        },
      },

      /* one winged thing in large clean arcs. Every feather of its wings draws a fine line of its own, gold at the body, crimson further out, violet
         at the tips, so each wing leaves one broad silky band that keeps the beat and the shape of the flight */
      firebird: {
        rest: [9, 15],
        smoke: () => [1, 0.66, 0.2],
        enter() {
          const e = emitter({
            role: 'comet',
            x: U(-0.5, 0.5) * hw,
            y: top * 0.6,
            r: 0.02,
            rate: 6,
            heat: 0.6,
            push: 0.25,
            colour: [1, 0.66, 0.2],
            visible: 0,
            body: [1, 0.86, 0.55],
            glow: 1,
            dry: 1,
            sparks: 5,
            spark: [2.4, 1.2, 0.35],
            light: { colour: [1, 0.62, 0.3], power: 1.15, z: 0.12, r: 0.08 },
            beat01: 0,
            amp: 1,
            size: 0.17 * clamp(hw / 1.1, 0.72, 1),
            spread: 0.6,
            f: pilot({
              lo: 0.32,
              hi: 1.25,
              mid: 0.72,
              wet: 0.5,
              g: 0.55,
              k: 9,
              c: 4.2,
              max: 3.4,
              tipsy: 0,
              aim: CAST.firebird.aim,
              up: false,
              a: U(-0.4, 0.4),
            }),
            cross: 0,
            figs(a, put) {
              put(
                mix(this.x, this.nx, a),
                mix(this.y, this.ny, a),
                this.size,
                this.f.a,
                [1, 1, 1],
                this.level * sm(-0.01, 0.03, this.ny),
                3,
                this.spread,
                clamp(this.f.w * 0.05, -0.2, 0.2),
                this.beat01,
              );
            },
            move(q, h) {
              fly(q, h);
              q.nx = clamp(q.nx, -hw - 0.05, hw + 0.05);
              if (q.ny < 0 && q.dive) {
                q.dive = false;
                q.f.left = 0.35;
              }
              CAST.firebird.wings(q, h);
            },
          });
          S.vents = [];
          S.bird = e;
          S.glide = 0;
        },
        /* long legs from side to side: a climb, a glide, a swoop that skims the water */
        aim(e, f) {
          if (e.ny < 0) {
            e.dive = false;
            aimAt(f, e.nx + Math.sign(Math.cos(f.a) || 1) * 0.5, top * 0.8, 1.6);
            return;
          }
          f.under = false;
          if (e.dive || due(e)) {
            e.dive = f.under = true;
            f.loop = 0;
            /* deep enough that the point counts as reached only under water */
            aimAt(
              f,
              e.nx +
                (Math.abs(e.nx) > hw * 0.45 ? -Math.sign(e.nx) : Math.sign(Math.cos(f.a) || 1)) *
                  0.35,
              -f.near - 0.1,
              3,
            );
            return;
          }
          f.leg = ((f.leg || 0) + 1) % 3;
          const side = e.nx > 0 ? -1 : 1,
            y = f.leg === 1 ? 0.1 / top : f.leg === 2 ? U(0.72, 0.84) : U(0.45, 0.7);
          aimAt(f, side * hw * U(0.45, 0.78), top * y, 3.4);
          if (f.leg === 0) S.glide = U(1, 1.8);
        },
        wings(e, h) {
          if (e.ny <= 0.01 || e.age < 0.1) {
            e.feet = null;
            return;
          }
          S.glide = Math.max(0, S.glide - h);
          e.amp += ((S.glide > 0 ? 0.1 : 1) - e.amp) * h * 3;
          e.beat01 += h * (1.05 + 0.35 * clamp(Math.sin(e.f.a), -0.6, 1));
          const b = Math.sin(e.beat01 * TAU),
            s = (e.spread = 0.66 + 0.06 * (1 - e.amp) + 0.3 * e.amp * b),
            z = e.size,
            c = Math.cos(e.f.a),
            q0 = Math.sin(e.f.a),
            N = 15,
            L = e.level * sm(0, 0.05, e.ny),
            v = Math.hypot(e.vx, e.vy),
            now = e.now || new Float32Array((2 * N + 3) * 2),
            old = e.feet,
            turn = Math.abs(e.f.w);
          let n = 0;
          const feather = (lx, ly, w, r, col) => {
            const x = e.nx + z * (lx * c - ly * q0),
              y = Math.max(0.004, e.ny + z * (lx * q0 + ly * c));
            if (old)
              thread(x, y, old[n], old[n + 1], r, 13 * w * L * clamp(v / (106 * r), 0.12, 1), col);
            now[n++] = x;
            now[n++] = y;
          };
          const G = [1, 0.6, 0.14],
            C = [1, 0.1, 0.1],
            V = [0.46, 0.16, 1],
            at = (q) =>
              q < 0.5
                ? [0, 1, 2].map((i) => mix(G[i], C[i], sm(0.08, 0.5, q)))
                : [0, 1, 2].map((i) => mix(C[i], V[i], sm(0.5, 0.92, q)));
          /* the hind edge of each wing. The feathers are of uneven strength, and that changes slowly, as the folds of a silk scarf do */
          for (const d of [-1, 1])
            for (let j = 0; j < N; j++) {
              const q = (j + 0.6) / N;
              feather(
                0.22 - 0.1 * q - 0.5 * q * q - 0.36 * Math.sqrt(1 - q),
                d * q * s,
                (0.42 + 0.58 * (0.5 + 0.5 * Math.sin(j * 1.9 + S.t * 0.8 + d)) ** 1.5) *
                  (j === N - 1 ? 1.3 : 1),
                0.0085,
                at(q),
              );
            }
          for (const d of [-1, 0, 1])
            feather(-0.92 + 0.12 * Math.abs(d), d * 0.13, 0.4, 0.0045, d ? C : G);
          e.now = old || new Float32Array((2 * N + 3) * 2);
          e.feet = now;
          /* sparks on hard turns and at the top of a climb, never with the beat */
          const shed = clamp((turn - 1.2) * 26, 0, 40);
          e.owed2 = (e.owed2 || 0) + shed * h;
          while (e.owed2 > 1) {
            e.owed2--;
            const k = U(-1, 1) * s * z;
            if (S.sparks !== 'off')
              spark(
                e.nx - q0 * k,
                e.ny + c * k,
                e.vx * 0.35 + U(-0.12, 0.12),
                e.vy * 0.35 + U(-0.12, 0.12),
                U(0.6, 1.2),
                U(0.0018, 0.0034),
                e.spark,
                sign() * U(0.5, 1.5),
              );
          }
          /* skimming: a long wake, and spray */
          if (e.ny < 0.15 && S.n % 7 === 0) {
            dent(e.nx, -0.035 * (1 - e.ny / 0.15), 0.03, U(-0.02, 0.08));
            if (S.sparks !== 'off' && e.ny < 0.12)
              spark(
                e.nx + U(-0.03, 0.03),
                0.008,
                e.vx * 0.3 + U(-0.1, 0.1),
                U(0.25, 0.55),
                U(0.35, 0.6),
                0.002,
                [0.45, 0.55, 0.7],
                0,
                -2.2,
                true,
              );
          }
        },
        events: {
          dive: () => {
            S.bird.dive = true;
            S.bird.f.left = 0;
            return true;
          },
          loop: () => {
            const e = S.bird;
            if (e.dive) return false;
            if (e.ny < 0.35) {
              e.f.leg = 1;
              e.f.left = 0;
              return true;
            }
            loop(e.f);
            /* wide enough that the band of its wings leaves the middle open */
            e.f.rad = e.size * U(1.6, 1.95);
            e.f.dir = Math.sign(wrap(Math.atan2(top * 0.45 - e.ny, -e.nx) - e.f.a)) || 1;
            return true;
          },
          soar: () => {
            if (S.bird.dive) return false;
            S.glide = 3;
            S.bird.f.leg = 1;
            S.bird.f.left = 0;
            return event('soar', () => {}, 3);
          },
        },
        touch(e) {
          burst(e);
          return 'burst';
        },
        air(x, y) {
          aimAt(S.bird.f, x, Math.max(0.08, y), 3);
          return 'puff';
        },
      },

      /* a round for three voices: one line, said three times, each voice beside the one before */
      canon: {
        common: WATER,
        rest: [14, 22],
        smoke: () => th.lights3[S.lead % 3],
        enter() {
          S.vents = [];
          S.wait = 0.2;
          S.lead = Math.floor(R() * 3);
          S.kind = '';
          S.special = null;
          S.gap = 1.7;
        },
        habits(h) {
          if ((S.wait -= h) <= 0) CAST.canon.figure();
        },
        curve() {
          const k = weigh({ rose: 1.3, liss: 1.6, knot: 1.4 }, S.kind),
            a = U(0, TAU),
            d = sign();
          S.kind = k;
          if (k === 'rose') {
            const m = pick([3, 4, 5]),
              q = U(0.34, 0.5);
            return (u) => {
              const r = q + (1 - q) * Math.cos(m * u * TAU),
                p = a + d * u * TAU;
              return [r * Math.cos(p), r * Math.sin(p)];
            };
          }
          if (k === 'liss') {
            const [m, n] = pick([
                [1, 2],
                [2, 3],
                [3, 2],
                [3, 4],
              ]),
              p = U(0.3, 1.2);
            return (u) => [Math.sin(m * u * TAU + a), Math.sin(n * u * TAU + a * 0.7 + p)];
          }
          const [m, n] = pick([
            [2, 3],
            [2, 5],
            [3, 4],
          ]);
          return (u) => {
            const r = 0.62 + 0.38 * Math.cos(n * u * TAU + a),
              p = d * m * u * TAU;
            return [r * Math.cos(p), r * Math.sin(p)];
          };
        },
        figure() {
          /* with the limit on flashing a quick tempo makes neither the pen nor the distance between the voices quicker */
          const q0 = haste();
          S.gap = 1.7 * q0;
          const f = CAST.canon.curve(),
            T = U(9, 11.5) * q0,
            how = S.special,
            wet = R() < 0.4,
            h = top * 0.4,
            w = Math.min(hw * 0.74, h * U(1.35, 1.8)),
            cx = U(-0.12, 0.12) * hw,
            cy = top * 0.5;
          let low = 9,
            high = -9;
          for (let i = 0; i < 200; i++) {
            const y = f(i / 200)[1];
            low = Math.min(low, y);
            high = Math.max(high, y);
          }
          /* the lowest point of some figures is on the water: three touches in the same place, one after the other */
          const y0 = wet ? 0 : 0.09,
            y1 = cy + h,
            fit = (y) => y0 + ((y - low) / (high - low)) * (y1 - y0);
          const lean0 = U(0, TAU);
          S.special = null;
          S.lead++;
          S.busy = S.t + T + 2 * S.gap;
          S.wait = T + 2 * S.gap + U(3, 4);
          const len = [0];
          {
            let a = f(0);
            for (let i = 1; i <= 300; i++) {
              const b = f(i / 300);
              len.push(
                len[i - 1] +
                  Math.hypot((b[0] - a[0]) * w, ((b[1] - a[1]) / (high - low)) * (y1 - y0)),
              );
              a = b;
            }
          }
          const even = (v) => {
            const L = clamp(v, 0, 1) * len[300];
            let a = 0,
              b = 300;
            while (b - a > 1) {
              const m = (a + b) >> 1;
              if (len[m] > L) b = m;
              else a = m;
            }
            return (a + (L - len[a]) / Math.max(1e-6, len[b] - len[a])) / 300;
          };
          for (let v = 0; v < 3; v++) {
            const layer1 = (S.lead + v) % 3,
              off = (v - 1) * 0.06,
              big = 1 - 0.09 * v,
              flip = how === 'mirror' && v === 1;
            const place = (v0) => {
              const u = even(v0),
                q = f(u),
                swap = how === 'swap' ? Math.cos(u * TAU) : 1,
                end = how === 'meet' ? sm(0.86, 1, u) : 0,
                x = (flip ? -1 : 1) * q[0] * w * big + off * swap,
                y = fit(q[1]) + (wet ? 0 : 0.6 * off * swap);
              return [mix(cx + x, cx, end), Math.max(0.002, mix(y, cy, end))];
            };
            later(v * S.gap, () => {
              if (th.cast !== 'canon') return;
              const p = place(0);
              emitter({
                role: 'voice',
                x: p[0],
                y: p[1],
                r: 0.012,
                rate: 0,
                push: 0,
                solid: false,
                colour: th.lights3[layer1],
                body: th.lights3[layer1],
                glow: 0.9,
                nib: null,
                lean: lean0,
                rise: 0.3,
                fall: 0.4,
                ttl: T - 0.4,
                u: 0,
                light: { colour: th.lights3[layer1], power: 0.35, z: 0.08, r: 0.05 },
                move(e, dt) {
                  e.u = Math.min(1, e.u + dt / T);
                  const q = place(e.u);
                  e.nx = clamp(q[0], -hw * 0.98, hw * 0.98);
                  e.ny = q[1];
                  /* a flat pen of eleven hairs that slowly turns as it goes: the line is a ribbon, which shows its breadth, then its edge, and its hairs cross there */
                  const n = 11,
                    now = new Float32Array(2 * n),
                    g = e.lean + e.u * TAU * 1.5,
                    w = 0.036 * clamp(hw, 0.75, 1),
                    sp = Math.hypot(e.nx - e.x, e.ny - e.y) / dt;
                  for (let j = 0; j < n; j++) {
                    const k = (j / (n - 1)) * 2 - 1,
                      x = e.nx + k * w * Math.cos(g),
                      y = Math.max(0.003, e.ny + k * w * 0.9 * Math.sin(g)),
                      m = 0.5 + 0.5 * (j / (n - 1)),
                      c0 = e.colour;
                    if (e.nib)
                      thread(
                        x,
                        y,
                        e.nib[2 * j],
                        e.nib[2 * j + 1],
                        0.0033,
                        12 * e.level * (Math.abs(k) > 0.95 ? 1.4 : 0.75) * clamp(sp / 0.35, 0.1, 1),
                        [
                          mix(c0[0] * 0.75, 1, m * 0.3),
                          c0[1] * (0.7 + 0.3 * m),
                          c0[2] * (0.75 + 0.25 * m),
                        ],
                      );
                    now[2 * j] = x;
                    now[2 * j + 1] = y;
                  }
                  e.nib = now;
                  const wetNow = e.ny < 0.022;
                  if (wetNow && !e.touching) dent(e.nx, 0.07, 0.035);
                  e.touching = wetNow;
                },
              });
            });
          }
        },
        events: {
          mirror: () => CAST.canon.ask('mirror'),
          swap: () => CAST.canon.ask('swap'),
          meet: () => CAST.canon.ask('meet'),
        },
        ask(k) {
          S.special = k;
          S.wait = Math.min(S.wait, Math.max(0.3, S.busy - S.t - 1));
          return event(k, () => {}, 4);
        },
        air(x, y) {
          E.vortex(x, y);
          return 'puff';
        },
      },

      /* three banks of mist at three depths, and one low light that goes from one gap between them to the next */
      shore: {
        common: WATER,
        rest: [16, 26],
        layer: 0,
        smoke: () => [1, 0, 0],
        enter() {
          S.vents = [];
          S.born = S.t;
          S.at = pick([1, 2]);
          S.atTo = S.at;
          S.goIn = U(9, 13);
          S.gapX = 9;
          const way = sign(),
            z = U(0, 99);
          CAST.shore.night();
          for (const c of [0, 1, 2])
            S.vents.push(
              emitter({
                role: 'mist',
                x: 0,
                y: 0.05,
                r: 0.1,
                visible: 0,
                solid: false,
                c,
                move(e) {
                  if (S.n % 3 === c && e.level > 0) CAST.shore.bank(c, e.level, z + c * 31.7, way);
                },
              }),
            );
          S.moon = emitter({
            role: 'lantern',
            x: U(-0.4, 0.4) * hw,
            y: top * 0.36,
            r: 0.034,
            visible: 1,
            solid: false,
            glow: 1.5,
            body: th.moon,
            rise: 2,
            light: { colour: th.moon, power: 0.75, z: 0.2, r: 0.1, own: true },
            way,
            goX: 0,
            move(e, h) {
              const t = S.t;
              if (e.goX == null || Math.abs(e.goX - e.nx) < 0.04)
                e.goX = clamp(e.nx - Math.sign(e.nx || 1) * U(0.4, 0.9) * hw, -hw * 0.7, hw * 0.7);
              e.v =
                (e.v || 0) + (clamp((e.goX - e.nx) * 0.2, -0.035, 0.035) - (e.v || 0)) * h * 0.4;
              e.nx += e.v * h;
              e.ny = top * (0.35 + 0.09 * Math.sin(t * 0.047 + z) + 0.05 * (S.at - 1.5));
              /* behind a bank its disc is lost, only its glow is left */
              let d = 1;
              for (const c of [0, 1, 2])
                if (S.at > c + 0.3)
                  d *=
                    1 -
                    0.85 *
                      sm(-0.02, 0.05, CAST.shore.crest(c, e.nx * way, t, z + c * 31.7) - e.ny) *
                      sm(0.3, 0.9, S.at - c);
              e.visible += (d - e.visible) * h * 4;
            },
          });
        },
        /* one bank: a line of hills whose crest stands clear and whose foot is lost in the mist. It is painted in upright strokes at places that change from one
           step to the next, and goes by at a pace of its own, the near one fastest; the hills slowly change their shape as they pass */
        crest(c, x, t, z) {
          const u = (x + [0.03, 0.017, 0.008][c] * t) * [1.5, 1.25, 1][c] + z,
            n =
              Math.sin(u * 2.1) +
              0.55 * Math.sin(u * 4.7 + 1.3 + 0.03 * t) +
              0.3 * Math.sin(u * 9.1 + z - 0.04 * t) +
              0.13 * Math.sin(u * 19.3 + 2 * z),
            p = 0.5 + n / 3.2;
          return (
            top *
            ([0.05, 0.15, 0.28][c] + [0.14, 0.21, 0.28][c] * p * (0.6 + 0.4 * p)) *
            (c === 0 ? 1 - 0.8 * Math.exp(-(((x - S.gapX) / 0.36) ** 2)) : 1)
          );
        },
        bank(c, k, z, way) {
          /* across the whole picture, not only the scene's part of it: a hill does not end beside what stands in front of it */
          const [x0, x1] = span || [-hw, hw],
            N = 195,
            ph = (((S.n / 3) | 0) * 0.618034) % 1,
            W = (x1 - x0) / 2 + 0.12,
            mid = (x0 + x1) / 2,
            quick = 1 + 2.5 * sm(2, 0.6, S.t - S.born),
            r = (W / N) * 1.25,
            col = UNIT[c];
          for (let i = 0; i < N; i++) {
            const x = mid + (((i + ph) / N) * 2 - 1) * W,
              y = Math.max(0.03, CAST.shore.crest(c, x * way, S.t, z)),
              j = (i * 0.7548777 + ((S.n / 3) | 0) * 0.324718) % 1,
              q = k * quick;
            thread(x, y - r, x, y * (0.78 - 0.12 * j), r, 2.6 * q, col);
            thread(x, y * (0.84 - 0.2 * j), x, y * (0.45 - 0.2 * j), r * 1.2, 1.5 * q, col);
            thread(x, y * (0.55 - 0.25 * j), x, 0.004, r * 1.3, 0.65 * q, col);
          }
        },
        /* the stars: high up, fewer and fewer towards the mist, most of them faint. Places as shares of the scene: across -1..1, up 0..1 */
        night() {
          const d = S.sky8 || (S.sky8 = new Float32Array(330 * 8));
          let n = 0;
          const U = (a, b) => a + (b - a) * RS();
          S.meteorIn = U(10, 30);
          S.meteors = [];
          while (n < 300) {
            const y = U(0.42, 1.02);
            if (RS() > 0.12 + 0.88 * sm(0.42, 0.95, y)) continue;
            const m = RS() ** 9,
              warm = RS(),
              o = n++ * 8;
            d[o] = U(-1.02, 1.02);
            d[o + 1] = y;
            d[o + 2] = 0.9 + 0.9 * m;
            d[o + 3] = 0.08 + 0.2 * RS() ** 2 + 1.9 * m;
            d[o + 4] = warm < 0.3 ? 1 : 0.8;
            d[o + 5] = warm < 0.3 ? 0.84 : 0.9;
            d[o + 6] = warm < 0.3 ? 0.66 : 1;
            d[o + 7] = RS();
          }
          S.starN = n;
        },
        /* a shooting star: a short bright stroke that is over before the mist */
        meteor(x, y) {
          if (S.meteors.length > 1) return false;
          const s = x == null ? sign() : x > 0 ? -1 : 1,
            q = {
              t: 0,
              T: 0.42 * haste(),
              x: x == null ? -s * hw * U(0.05, 0.85) : x,
              y: y == null ? top * U(0.82, 0.98) : y,
              a: 0,
              l: 0,
            };
          const fall = U(0.25, 0.7);
          q.a = s > 0 ? -fall : Math.PI + fall;
          q.l = Math.min(U(0.5, 0.85), (q.y - top * 0.5) / Math.sin(fall));
          if (q.l < 0.15) return false;
          S.meteors.push(q);
          return true;
        },
        habits(h) {
          if ((S.meteorIn -= h) <= 0) {
            S.meteorIn = U(17, 45);
            CAST.shore.meteor();
          }
          for (const q of S.meteors) q.t += h;
          if (S.meteors.length && S.meteors[0].t > S.meteors[0].T) S.meteors.shift();
          S.at += clamp(S.atTo - S.at, -h / 3.5, h / 3.5);
          if ((S.goIn -= h) <= 0) {
            S.goIn = U(11, 17);
            S.atTo = S.atTo === 1 ? 2 : S.atTo === 3 ? 2 : pick([1, 1, 3]);
          }
        },
        /* what lies in front of the light is dark, what lies behind it glows */
        tune(p, f) {
          for (let c = 0; c < 3; c++) {
            const g = mix(1, mix(0.42, 1.15, sm(S.at - 1.05, S.at - 0.05, c)), f);
            const day = [
              [0.46, 0.52, 0.62],
              [0.66, 0.72, 0.8],
              [0.84, 0.87, 0.92],
            ][c];
            for (let i = 0; i < 3; i++)
              p.matrix[c * 3 + i] = mix(
                p.matrix[c * 3 + i] * g,
                mix(p.matrix[c * 3 + i], day[i] * (0.9 + 0.1 * g), f),
                S.dawn,
              );
          }
        },
        events: {
          passage: () => {
            S.goIn = U(10, 15);
            S.atTo = S.atTo === 1 ? 2 : S.atTo === 3 ? 2 : pick([1, 3]);
            return event('passage', () => {}, 4);
          },
          meteor: () => CAST.shore.meteor(),
          gap: () => {
            S.gapX = S.moon.nx;
            return event(
              'gap',
              (e, t) => {
                S.gapX = t > 9 ? 9 : S.moon.nx;
              },
              9.5,
            );
          },
        },
        air(x, y) {
          S.moon.goX = clamp(x, -hw * 0.7, hw * 0.7);
          if (y > top * 0.66) CAST.shore.meteor(clamp(x, -hw, hw), y);
          return 'puff';
        },
      },
    });
    const cast = () => CAST[th.cast];
    /* the events a theme can play: its own, and those common to all, which are left to the water where the air is to stay still */
    const plays = (c, k) =>
        !!E[k] &&
        k !== 'ring' /* smoke out of nothing: only a tap makes that */ &&
        (c.common ? c.common.includes(k) : !c.still || WATER.includes(k)) &&
        !(c.without || []).includes(k),
      names = (t) => {
        const c = CAST[t.cast],
          own = Object.keys(c.events);
        return Object.keys(E)
          .filter((k) => !own.includes(k) && plays(c, k))
          .concat(own);
      };

    /* a lamp stays where it is and is as bright as what it feeds */
    function lampMove(e, h) {
      e.nx = e.home + 0.03 * Math.sin(S.t * 0.12 + e.seed);
      e.ny = e.y;
      const c = e.col;
      if (c && S.em.indexOf(c) < 0) {
        e.col = null;
        e.off = S.t;
      }
      /* the light of a vent goes by the smoke that stands over it: up in three seconds as the column grows, down as it thins and drifts off */
      if (e.slow) {
        e.full01 = clamp(
          (e.full01 || 0) + (c && c.level > 0.3 && c.age < c.ttl ? h / 3 : -h / 5),
          0,
          1,
        );
        e.beat = sm(0, 1, e.full01);
      } else if (e.col) e.beat = c.level;
      else e.beat *= Math.exp(-h / (e.fades || 0.6));
    }
    /* a tall picture has further to climb */
    const tallness = () => clamp(Math.sqrt(top / 1.05), 1, 1.4);
    /* one stretch of a vent: a broad steady source on the water, and a gentle draught that stands over it and keeps the smoke upright. The
       draught climbs with the head of the column; when the vent is off it lets go from the water upwards, and the column lifts off.
       All columns lean on the same slow drift, which travels up them, so they sway together */
    const swayAt = (y, t) => {
      const k = y / top;
      return (
        0.13 *
        k *
        Math.sqrt(k) *
        (Math.sin(t * 0.42 - k * 1.1) + 0.45 * Math.sin(t * 0.23 + 1.3 - k * 0.7))
      );
    };
    function column(v, T) {
      if (!v || v.leave || v.col) return null;
      const s0 = U(0, 9),
        r = U(0.085, 0.1),
        up = U(0.42, 0.47) * tallness(),
        own = U(-0.03, 0.03),
        ttl = Math.max(5, T - 1),
        n = 4,
        tail = (top * 0.95) / up;
      const c = (v.col = emitter({
        role: 'column',
        of: v,
        x: v.x,
        y: 0,
        r,
        visible: 0,
        solid: false,
        rate: 0,
        heat: 1,
        jet: [0, 0],
        push: 0.8,
        colour: v.colour,
        rise: 1,
        fall: 1,
        ttl: ttl + 0.6,
        move(e) {
          const w =
            Math.sin(S.t * 1.7 + s0) * 0.6 +
            Math.sin(S.t * 3.1 + s0 * 2) * 0.4; /* The water stirs first, the smoke follows */
          const go = sm(0.35, 1, e.age),
            k = go * e.level;
          e.nx = v.nx;
          e.ny = 0;
          if (k <= 0) return;
          const wide = r * (0.8 + 0.2 * e.level + 0.03 * w);
          /* all the smoke comes out at the waterline, along a flat stroke as wide as the patch. The gas swells as it leaves the water: that fills the
           column from below, so no air is drawn in from the sides that would squeeze its foot into a string */
          /* two halves that breathe each in its own time, so that the column has strands and not one even body */
          for (const s of [-1, 1])
            source({
              id: s < 0 ? e.id : e.id * 16 + 10,
              x: e.nx + s * wide * 0.92,
              px: e.nx + s * wide * 0.1,
              y: 0.012,
              py: 0.012,
              r: 0.028,
              rate:
                15 * (1 + 0.1 * w + 0.4 * Math.sin(S.t * (s < 0 ? 2.3 : 2.9) + s0 * (2 + s))) * k,
              heat: 1.6 * k,
              soft: 0,
              colour: v.colour,
            });
        },
      }));
      boil(v, c, r);
      emitter({
        role: 'draught',
        x: v.x,
        y: 0.1,
        r: 0.1,
        visible: 0,
        solid: false,
        rise: 0.1,
        fall: 0.3,
        ttl: ttl + 2.1 + tail * 1.4,
        off: 0,
        move(e, h) {
          /* the head and the foot of the draught */
          const head = 0.12 + up * 0.95 * Math.max(0, e.age - 0.6);
          if (c.age > c.ttl || c.leave) e.off += h;
          const foot = up * 0.75 * Math.max(0, e.off - 0.4);
          /* the gas goes on for a moment after the smoke, so the foot lifts off broad */
          {
            const k = sm(0.35, 1, e.age) * sm(2.8, 0.8, e.off);
            if (k > 0.02)
              source({ id: e.id * 16 + 9, x: v.nx, y: 0.03, r, sink: -0.24 * k, soft: 0 });
          }
          for (let i = 0; i < n; i++) {
            const f = (i + 0.35) / n,
              y = f * top * 0.92,
              k =
                sm(y - 0.16, y + 0.04, head) *
                (e.off ? sm(foot - 0.02, foot + 0.18, y) : 1) *
                e.level;
            if (k < 0.02) continue;
            const x = v.x + swayAt(y, S.t) + own * f,
              lean = (swayAt(y + 0.05, S.t) - swayAt(y - 0.05, S.t)) / 0.1 + own / top;
            source({
              id: e.id * 16 + i,
              x,
              y,
              r: 0.15 + 0.09 * f,
              jx: up * lean,
              jy: up * (1 - 0.3 * f),
              soft: (0.95 - 0.6 * f) * k,
            });
          }
        },
      });
      return c;
    }
    /* the water over a jet that is at work: a patch as wide as its foot, slightly raised, with small quick bumps at random places, a ring now and
       then that travels outward, and specks of foam. It settles within 1.5 s after the jet has stopped */
    function boil(v, c, r) {
      /* chance of its own: how often it strikes depends on the speed, and nothing else in the scene may change with that */
      const pale = v.colour.map((q) => mix(q, 0.9, 0.55) * 0.9),
        U = (a, b) => a + (b - a) * RB();
      return emitter({
        role: 'boil',
        of: c,
        x: v.x,
        y: 0,
        r,
        visible: 0,
        solid: false,
        rise: 0.45,
        fall: 1.5,
        move(e, h) {
          if (!e.done && (c.leave || c.age > c.ttl)) {
            e.done = true;
            e.ttl = e.age;
          }
          e.nx = v.nx;
          const L = e.level;
          if (L <= 0.03) return;
          /* the lamps glitter on these bumps: above the normal speed there are no more of them a real second, and they are lower */
          const k = Math.max(1, S.tempo / SPEEDS.normal);
          press(e.id, e.x, -0.03 * L, r * 0.8, 0.02);
          /* choppy: up and down in turn, each somewhere else in the patch */
          e.bump = (e.bump || 0) + (13 / k) * h * (0.4 + 0.6 * L);
          while (e.bump > 1) {
            e.bump--;
            const a = U(0, TAU),
              q = Math.sqrt(RB()) * r * 1.04,
              up = (e.flip = !e.flip) ? -1 : 1;
            dent(
              e.x + Math.cos(a) * q,
              (up * L * U(0.15, 0.27)) / k,
              U(0.021, 0.034),
              0.05 + Math.sin(a) * q * 1.2,
            );
          }
          e.ring = (e.ring == null ? 0.1 : e.ring) - h;
          if (e.ring < 0) {
            e.ring = U(0.5, 1.1);
            dent(e.x + U(-0.4, 0.4) * r, (-L * U(0.06, 0.1)) / k, U(0.03, 0.045), U(0, 0.08));
          }
          e.foam = (e.foam || 0) + 20 * h * L;
          while (e.foam > 1) {
            e.foam--;
            spark(
              e.x + U(-0.95, 0.95) * r,
              0.004,
              U(-0.06, 0.06),
              U(0.1, 0.26),
              U(0.2, 0.4),
              U(0.0012, 0.0021),
              pale,
              0,
              -1.6,
              true,
            );
          }
        },
      });
    }
    /* ink rising out of the surface: a head, then a stem, never quite even */
    function well(x, colour, o) {
      /* three at a time and no more: a fourth waits its turn, and is let go if that takes too long */
      let on = 0;
      for (const e of S.em) if (e.role === 'well' && !e.leave) on++;
      if (on >= 3) {
        const n = (o.tries || 0) + 1;
        if (n < 14) later(0.25, () => well(x, colour, { ...o, tries: n }));
        return null;
      }
      const size = (o.size || 1) * U(0.8, 1.25) * tallness(),
        r = clamp(0.054 * size, 0.036, 0.092),
        up = U(0.25, 0.33) * Math.min(1.3, Math.sqrt(size * tallness())),
        f = [U(0.3, 0.7), U(0.9, 1.6), U(2, 3.4)],
        s0 = U(0, 99),
        lean = U(-0.025, 0.025),
        drift = U(-0.012, 0.012);
      return emitter({
        role: 'well',
        x: clamp(x, -hw * 0.92, hw * 0.92),
        y: 0,
        r,
        visible: 0,
        solid: false,
        rate: 14,
        heat: 1,
        jet: [0, up],
        colour,
        rise: 0.6,
        fall: 1.3,
        ttl: Math.max(1.2, o.T - 1.4),
        move(e, h) {
          const t = S.t,
            n0 = Math.sin(t * f[0] * TAU + s0),
            n1 = Math.sin(t * f[1] * TAU + s0 * 1.7),
            n2 = Math.sin(t * f[2] * TAU + s0 * 2.9),
            head = 1 - sm(0.35, 1.1, e.age);
          e.nx += drift * h;
          e.ny = 0;
          e.r = r * (0.85 + 0.25 * head + 0.07 * n0 + 0.04 * n1);
          e.rate = 8.5 * (1 + 0.3 * head + 0.12 * n0 + 0.08 * n1);
          e.jet[1] = up * (1 + 0.25 * head + 0.03 * n1 + 0.02 * n2);
          e.jet[0] = up * (lean + 0.025 * n0 + 0.015 * n1 + 0.01 * n2);
          if (S.n % 14 === e.id % 14)
            dent(
              e.x + U(-0.03, 0.03),
              -(0.022 + 0.03 * head) * e.level * Math.sqrt(size) * U(0.5, 1),
              r * 1.5,
            );
        },
      });
    }
    /* a single drop of ink pushed up through the surface: it rolls into a ring by itself */
    function drop(x, colour, k) {
      const size = (k || 1) * U(0.7, 1.35),
        r = clamp(0.034 * size, 0.014, 0.05),
        up = U(0.34, 0.55),
        lean = U(-0.12, 0.12);
      dent(x, -0.05 * size, r * 1.8);
      return emitter({
        role: 'drop',
        x: clamp(x, -hw * 0.94, hw * 0.94),
        y: 0,
        r,
        visible: 0,
        solid: false,
        rate: 24,
        heat: 1,
        jet: [up * lean, up],
        colour,
        rise: 0.08,
        fall: 0.14,
        ttl: U(0.14, 0.3),
      });
    }
    /* saturated colour with hues evened out for the eye */
    function hsv(h, s) {
      h = (h - Math.floor(h)) * 6;
      const f = (n) => {
        const k = (n + h) % 6;
        return 1 - s * clamp(Math.min(k, 4 - k), 0, 1);
      };
      const c = [f(5), f(3), f(1)].map((v) => v ** 1.9),
        y = 0.35 * c[0] + 0.55 * c[1] + 0.2 * c[2],
        g = clamp(0.42 / Math.max(y, 0.1), 0.7, 1.5);
      return c.map((v) => Math.min(1.25, v * g));
    }

    function dive() {
      const e = lead();
      if (!e) return E.downdraft();
      e.dive = true;
      e.f.up = true;
      e.f.loop = 0;
      e.f.left = 0;
      return true;
    }
    /* puffs from the surface in order across the scene */
    function puffs() {
      const d = sign(),
        n = 7,
        c = smokeColour(),
        len = n * 0.32;
      order(n, d).forEach((i, k) =>
        later(k * 0.32, () =>
          emitter({
            role: 'puff',
            x: (((i + 0.5) / n) * 2 - 1) * hw * 0.85,
            y: 0.01,
            r: 0.035,
            rate: 14,
            heat: 1,
            jet: [0, 0.45],
            colour: c,
            layer: layer(),
            visible: 0,
            solid: false,
            rise: 0.15,
            fall: 0.3,
            ttl: 0.45,
          }),
        ),
      );
      return event(
        'sweep',
        (e, t) =>
          source({
            id: e.id,
            x: d * hw * (-1 + (2 * t) / len),
            y: top * 0.3,
            r: 0.2,
            jx: d * 0.45,
            soft: 0.08,
          }),
        len,
      );
    }
    function burst(e) {
      if (!e) return E.vortex();
      return event(
        'burst',
        (ev, t) => {
          const k = sm(0, 0.15, t) * sm(1.2, 0.5, t);
          if (e.y > 0 && S.sparks !== 'off')
            for (let i = 0; i < 3; i++)
              if (R() < k) {
                const a = U(0, TAU),
                  v = U(0.2, 0.75);
                spark(
                  e.x,
                  e.y,
                  e.vx * 0.4 + Math.cos(a) * v,
                  e.vy * 0.4 + Math.sin(a) * v,
                  U(0.7, 1.4),
                  U(0.0022, 0.004),
                  e.spark || e.body,
                  U(-2, 2),
                );
              }
          source({
            id: ev.id,
            x: e.x,
            y: e.y,
            r: 0.08,
            rate: 7 * k * sm(0, 0.06, e.y),
            heat: 1.4,
            swirl: 0.5,
            soft: 0.5 * k,
            colour: e.colour,
            layer: e.layer,
          });
        },
        1.2,
      );
    }
    /* air that a hot body gives off under water. It rises, wobbles and rings the surface */
    function airBubble(e) {
      let n = 0;
      for (const q of S.em) if (q.role === 'air') n++;
      if (n > 9) return;
      const r = U(0.004, 0.011);
      emitter({
        role: 'air',
        kind: 1,
        x: e.x + U(-1, 1) * e.r,
        y: Math.min(e.y, -r * 1.2),
        r,
        glow: 0.3,
        visible: 0.55,
        body: e.body.map((v) => mix(v, 0.8, 0.5)),
        solid: false,
        rise: 0.12,
        fall: 0.06,
        ttl: 6,
        v: 0.05,
        move(q, h) {
          if (q.up) return;
          q.v += (U(0.16, 0.34) - q.v) * h * 5;
          q.ny += q.v * h;
          q.nx += 0.05 * Math.sin(S.t * 9 + q.seed) * h;
          if (q.ny > -r * 0.3) {
            q.up = true;
            q.ny = -r * 0.3;
            q.ttl = q.age;
            dent(q.nx, -0.05, 0.03);
            if (R() < 0.4)
              spark(
                q.nx,
                0.006,
                U(-0.08, 0.08),
                U(0.2, 0.4),
                0.4,
                0.0014,
                [0.4, 0.55, 0.7],
                0,
                -2.2,
                true,
              );
          }
        },
      });
    }

    function comet(small) {
      const k = small ? 0.68 : 1,
        hot = small ? [0.3, 0.62, 1] : [1, 0.42, 0.11];
      const e = emitter({
        x: U(-0.6, 0.6) * hw,
        y: small ? top * 0.85 : top * U(0.55, 0.8),
        r: U(th.r[0], th.r[1]) * k,
        rate: 26 * k,
        heat: 1.3 * k,
        colour: small ? [0.32, 0.4, 0.54] : [0.56, 0.42, 0.33],
        body: small ? [0.55, 0.8, 1] : [1, 0.72, 0.38],
        glow: 1,
        dry: 1,
        sparks: 46 * k,
        spark: small ? [0.9, 1.7, 2.6] : [2.6, 1.4, 0.42],
        light: { colour: hot, power: 1.35 * k, z: 0.11, r: 0.08, flicker: 0.12 },
        trail: new Float32Array(192),
        role: 'comet',
        small,
        f: pilot({
          lo: 0.3,
          hi: 1.6,
          mid: 0.78,
          wet: 0.5,
          aim: cometAim,
          up: false,
          a: U(-0.6, 0.6),
        }),
        move: fly,
        cross: 0,
        ttl: small ? U(18, 28) : 1e9,
      });
      return e;
    }

    /* ---- bubbles of smoke ----
       A dome grows on the water, lets go, rises and wobbles; its skin drains, then it pops. wob: ripple of the outline twice and three
       times round, each a spring that rings after a knock */
    const bubble = (x, o) => {
      if (S.bub.length >= 22) return null;
      o = o || {};
      const R0 =
          o.R ||
          mix(th.r ? th.r[0] : 0.045, th.r ? th.r[1] : 0.13, U(0, 1) ** 1.6) *
            clamp(hw / 1.1, 0.7, 1),
        hi = top - R0 - 0.03,
        u = R(),
        h =
          o.high != null
            ? o.high
            : u < 0.26
              ? U(0.16, 0.32)
              : u < 0.76
                ? U(0.36, 0.68)
                : U(0.74, 0.95);
      const b = {
        id: nid++,
        x: clamp(x, -hw + R0 + 0.03, hw - R0 - 0.03),
        y: 0,
        vx: 0,
        vy: 0,
        r: R0 * 0.12,
        R: R0,
        colour: [1, 1, 1],
        fill: U(0.7, 1),
        wob: [0, 0, 0, 0],
        wv: [0, 0, 0, 0],
        turn: U(0, TAU),
        spin: sign() * U(0.35, 1),
        thin: 0,
        dome: 1,
        state: 'grow',
        t: 0,
        grow: U(1.2, 2.2) * Math.sqrt(R0 / 0.08),
        rise: (0.09 + 0.95 * R0) * U(0.8, 1.25),
        pop: Math.max(R0 * 1.7, h * hi),
        skin: U(1.1, 1.7),
        zig: U(0, TAU),
        wide: U(0.6, 1.3),
        seed: U(0, 99),
        pull: null,
        touched: 0,
        ...o,
      };
      b.colour = (o.colour || smokeColour()).slice();
      S.bub.push(b);
      return b;
    };
    const site = (v, o) => {
      if (!v || v.leave) return null;
      for (const b of S.bub)
        if (b.state === 'grow' && Math.abs(b.x - v.x) < b.R + 0.05) return null;
      v.beat = 1;
      return bubble(v.x + U(-0.03, 0.03), { colour: v.colour, ...o });
    };
    /* a knock along direction a */
    const knock = (b, a, k) => {
      b.wv[0] += Math.cos(2 * a) * k * 9;
      b.wv[1] += Math.sin(2 * a) * k * 9;
      b.wv[2] += Math.cos(3 * a) * k * 6;
      b.wv[3] += Math.sin(3 * a) * k * 6;
    };
    const drain = (b, secs) => {
      if (b.state === 'free' && !(b.thin > 0 && b.skin <= secs)) {
        b.skin = secs;
        b.thin = Math.max(b.thin, 0.001);
      }
    };
    function burstBubble(b) {
      const p = pop.take();
      p.x = b.x;
      p.y = b.y;
      p.r = b.r;
      p.colour = b.colour;
      p.dens = b.fill;
      p.vx = b.vx;
      p.vy = b.vy;
      p.turn = b.turn;
      p.wobble = b.wob;
      p.id = b.id;
      p.old = !!b.old;
      S.pops++;
      const a0 = U(0, TAU),
        n = Math.round(clamp(b.r * 60, 3, 8));
      for (let i = 0; i < n; i++) {
        const a = a0 + U(-1.9, 1.9),
          v = U(0.12, 0.4);
        spark(
          b.x + Math.cos(a) * b.r,
          Math.max(0.004, b.y + Math.sin(a) * b.r),
          b.vx + Math.cos(a) * v,
          b.vy + Math.sin(a) * v,
          U(0.5, 1.2),
          U(0.0012, 0.0022),
          [0.5, 0.6, 0.7],
          0,
          -1.6,
          true,
        );
      }
      for (const o of S.bub)
        if (
          o !== b &&
          o.state === 'free' &&
          Math.hypot(o.x - b.x, o.y - b.y) < o.r + b.r + (S.t < S.chain ? 0.34 : 0.07)
        ) {
          knock(o, Math.atan2(o.y - b.y, o.x - b.x), 0.1);
          if (S.t < S.chain || R() < 0.25) drain(o, U(0.22, 0.45));
        }
    }
    function bubbles(h) {
      const l = S.bub,
        nsrc = src.live.length;
      for (let i = 0; i < l.length; i++) {
        const b = l[i];
        b.t += h;
        b.turn += b.spin * h;
        if (b.old && S.wiped > b.old && b.state === 'free') drain(b, 0.35 * Math.min(1, S.tempo));
        if (b.old)
          b.t +=
            (b.state === 'grow' ? 2 * h : 0) / Math.min(1, S.tempo) +
            h * (1 / Math.min(1, S.tempo) - 1);
        const f2 = clamp(0.105 / b.r, 0.8, 2.3) * TAU,
          f3 = Math.min(f2 * 1.5, 2.8 * TAU);
        for (let j = 0; j < 4; j++) {
          const f = j < 2 ? f2 : f3,
            rest = j === 0 ? (b.state === 'free' ? 0.035 : 0) : 0;
          b.wv[j] +=
            (-f * f * (b.wob[j] - rest) -
              0.16 * f * b.wv[j] +
              (j < 2 ? 1.5 : 1) * Math.sin(S.t * (1.7 + j * 0.9) + b.seed * (j + 1))) *
            h;
          b.wob[j] = clamp(b.wob[j] + b.wv[j] * h, j < 2 ? -0.24 : -0.11, j < 2 ? 0.24 : 0.11);
        }
        if (b.state === 'grow') {
          b.r = b.R * mix(0.12, 1, sm(0, 1, b.t / b.grow));
          b.vx = b.vy = 0;
          if (S.n % Math.round(14 * haste()) === 0) dent(b.x, -0.022 * (b.R / 0.08), b.r);
          if (b.t >= b.grow) {
            b.state = 'free';
            b.t = 0;
            b.wv[0] -= 1.5;
            /* above the normal speed the waves of one bubble come closer together, so they are lower */
            dent(b.x, (-0.05 * (b.R / 0.08)) / haste() ** 1.3, b.R);
          }
          continue;
        }
        if (b.state === 'join') {
          const a = b.into,
            k = sm(0, 0.38, b.t);
          if (l.indexOf(a) < 0 || k >= 1) {
            l.splice(i--, 1);
            continue;
          }
          const g = 1 - Math.exp(-h * 9);
          b.x += (a.x - b.x) * g + a.vx * h;
          b.y += (a.y - b.y) * g + a.vy * h;
          b.r = Math.max(0.002, b.R * (1 - k));
          a.r += (a.R - a.r) * g;
          for (let j = 0; j < 3; j++) a.colour[j] += (b.mix[j] - a.colour[j]) * g;
          continue;
        }
        b.dome = 1 - sm(0, 0.6, b.t);
        if (!b.shut && b.y > b.r * 0.92) {
          b.shut = true;
          dent(b.x, (0.07 * (b.R / 0.08)) / haste() ** 1.3, b.R * 0.8);
        }
        b.r += (b.R - b.r) * (1 - Math.exp(-h * 9));
        const z0 = 0.85 * TAU * clamp(0.08 / b.R, 0.55, 1.2),
          free = sm(0.2, 1.4, b.t);
        b.zig += z0 * h;
        let ax = (0.055 * b.wide * free * Math.cos(b.zig) - b.vx) * 3,
          ay =
            (b.rise * (1 + 0.16 * Math.cos(b.zig * 2)) + 1.1 * b.R * sm(0.9, 0.2, b.t) - b.vy) * 3;
        /* carried by moving air */
        for (let j = 0; j < nsrc; j++) {
          const s = src.live[j];
          if (s.rate || s.id === b.id) continue;
          const dx = b.x - s.x,
            dy = b.y - s.y,
            w = Math.exp(-(dx * dx + dy * dy) / (s.r * s.r)) * Math.min(1, s.soft * 7);
          if (w > 0.02) {
            const q = s.swirl / s.r;
            ax += (s.jet[0] - dy * q - b.vx) * w * 1.6;
            ay += (s.jet[1] + dx * q - b.vy) * w * 1.6;
          }
        }
        for (let j = 0; j < l.length; j++) {
          const o = l[j];
          if (o === b || o.state === 'join') continue;
          const dx = b.x - o.x,
            dy = b.y - o.y,
            d = Math.hypot(dx, dy) || 1e-4,
            gap = d - b.r - o.r;
          if (b.pull === o) {
            ax -= (dx / d) * 0.9;
            ay -= (dy / d) * 0.9;
          }
          if (gap < 0 && o.state === 'free') {
            const k = -gap / Math.min(b.r, o.r);
            ax += (dx / d) * k * 3.2;
            ay += (dy / d) * k * 3.2;
            if (S.t - b.touched > 0.8) {
              knock(b, Math.atan2(dy, dx), -0.05);
              if (
                b.t > 0.7 &&
                o.t > 0.7 &&
                b.R <= o.R &&
                (b.pull === o || o.pull === b || R() < 0.2)
              ) {
                merge(b, o);
                break;
              }
            }
            b.touched = S.t;
          } else if (gap < 0) {
            ax += (dx / d) * 0.5;
            ay += 0.4;
          }
        }
        if (b.state === 'join') continue;
        const side = hw - b.r - 0.03;
        const over = Math.abs(b.x) - side + Math.max(0, b.vx * Math.sign(b.x)) * 0.3;
        if (over > 0)
          ax =
            Math.min(ax * Math.sign(b.x), 0) * Math.sign(b.x) -
            Math.sign(b.x) * (30 * over + 3 * Math.max(0, b.vx * Math.sign(b.x)));
        b.vx = clamp(b.vx + ax * h, -0.7, 0.7);
        b.vy = clamp(b.vy + ay * h, b.t < 1 ? 0.02 : 0.03, 0.55);
        b.x += b.vx * h;
        b.y += b.vy * h;
        if (!b.thin && b.y > b.pop - b.vy * b.skin) b.thin = 0.001;
        if (b.thin) b.thin += h / b.skin;
        if (b.y > top - b.r - 0.03) b.thin = Math.max(b.thin, 1);
        if (b.thin >= 1 && b.t > 0.65 && b.y > b.r * (b.old ? 0.6 : 1)) {
          burstBubble(b);
          l.splice(i--, 1);
          continue;
        }
        source({
          id: b.id,
          x: b.x,
          y: Math.max(0.03, b.y),
          px: b.x - b.vx * h,
          py: Math.max(0.03, b.y - b.vy * h),
          vx: b.vx,
          vy: b.vy,
          r: b.r * 1.15,
          jx: b.vx * 0.5,
          jy: b.vy * 0.5,
          soft: 0.5 * (1 - b.dome),
        });
      }
    }
    /* the smaller one runs into the larger; the skins open into one and it rings along the line between them */
    function merge(b, o) {
      const v = b.R ** 3,
        w = o.R ** 3,
        u = v / (v + w);
      o.R = Math.min((v + w) ** (1 / 3) * 1.06, 0.2);
      b.mix = o.colour.map((c, i) => mix(c, b.colour[i], u));
      o.fill = mix(o.fill, b.fill, u);
      b.state = 'join';
      b.into = o;
      b.t = 0;
      b.R = b.r;
      b.pull = o.pull = null;
      o.thin = 0;
      o.skin = Math.max(o.skin, 0.9);
      o.x = clamp(o.x, -hw + o.r, hw - o.r);
      o.pop = Math.min(top - o.R - 0.04, Math.max(o.pop, o.y + 0.18));
      knock(o, Math.atan2(b.y - o.y, b.x - o.x), 0.16);
      S.joins++;
    }

    /* ---- events common to all casts. Each travels: it reaches one place before another ---- */
    const src = pool(() => ({ jet: [0, 0], colour: [0, 0, 0] })),
      imp = pool(() => ({})),
      spk = pool(() => ({ colour: [0, 0, 0] })),
      pop = pool(() => ({}));
    const source = (o) => {
      /* the water is a wall: nothing is given off below it */
      if (src.live.length >= MAXSRC || !(o.y >= 0)) return;
      const s = src.take();
      s.id = o.id || 0;
      s.x = o.x;
      s.y = o.y;
      s.px = o.px == null ? o.x : o.px;
      s.py = o.py == null ? o.y : Math.max(0, o.py);
      s.vx = o.vx || 0;
      s.vy = o.vy || 0;
      s.r = o.r;
      s.rate = o.rate || 0;
      s.heat = o.heat || 0;
      s.swirl = o.swirl || 0;
      s.jet[0] = o.jx || 0;
      s.jet[1] = o.jy || 0;
      const c = o.colour;
      s.colour[0] = c ? c[0] : 0;
      s.colour[1] = c ? c[1] : 0;
      s.colour[2] = c ? c[2] : 0;
      s.layer = o.layer == null ? -1 : o.layer;
      s.soft = o.soft == null ? 1 : o.soft;
      s.sink = o.sink || 0;
      s.old = !!S.byOld;
      s.on = true;
    };
    const dent = (x, strength, r, z) => {
      if (Math.abs(strength) < 1e-7) return;
      const i = imp.take();
      i.x = x;
      i.z = z || 0;
      i.strength = strength;
      i.r = r;
      i.hold = false;
      i.id = 0;
    };
    /* a dent that stands as long as it is sent every step */
    const press = (id, x, strength, r, z) => {
      const i = imp.take();
      i.x = x;
      i.z = z || 0;
      i.strength = strength;
      i.r = r;
      i.hold = true;
      i.id = id;
    };
    /* water: a drop gives no light, one sees only what falls on it. Everything else glows by itself */
    const spark = (x, y, vx, vy, life, size, c, swirl, g, water) => {
      if (spk.live.length > 60) return;
      const s = spk.take();
      s.x = x;
      s.y = y;
      s.vx = vx;
      s.vy = vy;
      s.life = life;
      s.size = size;
      s.colour[0] = c[0];
      s.colour[1] = c[1];
      s.colour[2] = c[2];
      s.swirl = swirl || 0;
      s.g = g == null ? -0.35 : g;
      s.water = !!water;
    };
    const event = (k, run, len) => {
      S.ev.push({ k, n: nid, old: S.byOld, id: 1000 + (nid++ % 5000) * 8, t: 0, len, run });
      return true;
    };
    const smokeColour = () => cast().smoke(),
      layer = () => (cast().layer == null ? -1 : cast().layer);
    const lead = () => S.em.find((e) => !e.leave && (e.role === 'comet' || e.role === 'lead'));
    const E = {
      gust(dir, y0) {
        const d = dir || sign(),
          v = U(0.45, 0.85),
          len = (2 * hw + 0.7) / v,
          a = U(0.55, 0.95),
          y1 = y0 == null ? U(0.2, 0.75) : y0 / top,
          lift = U(-0.25, 0.35);
        return event(
          'gust',
          (e, t) => {
            const x = d * (-hw - 0.35 + v * t);
            for (let i = 0; i < 3; i++) {
              const y = top * clamp(y1 + (i - 1) * 0.3, 0.1, 1) + 0.05 * Math.sin(t * 1.7 + i * 2);
              source({
                id: e.id + i,
                x: x - d * 0.1 * i,
                y,
                r: 0.26,
                jx: d * a * (i === 1 ? 1 : 0.65),
                jy: a * lift * Math.sin(t * 2.1 + i),
                soft: 0.12,
              });
            }
            if (S.n % 14 === 0)
              dent(x + U(-0.12, 0.12), U(-1, 1) * 0.018, U(0.03, 0.05), U(-0.25, 0.4));
          },
          len,
        );
      },
      updraft() {
        const d = sign(),
          v = U(0.2, 0.34),
          len = U(4, 6),
          x0 = -d * U(0.2, 0.8) * hw,
          a = U(0.5, 0.8);
        return event(
          'updraft',
          (e, t) => {
            const k = sm(0, 0.8, t) * sm(len, len - 0.8, t),
              x = x0 + d * v * t;
            for (let i = 0; i < 3; i++)
              source({
                id: e.id + i,
                x: x - d * 0.05 * i,
                y: top * (0.12 + 0.27 * i),
                r: 0.18,
                jy: a * k,
                jx: 0.25 * a * k * Math.sin(t * 1.9 + i),
                soft: 0.14 * k,
              });
            if (S.n % 24 === 0) dent(x + U(-0.05, 0.05), -0.02 * k, 0.05, U(-0.05, 0.1));
          },
          len,
        );
      },
      downdraft() {
        const x = U(-0.7, 0.7) * hw,
          len = 3.4,
          a = U(0.55, 0.85),
          d = sign() * 0.09;
        return event(
          'downdraft',
          (e, t) => {
            const k = sm(len, len - 0.9, t),
              front = Math.max(0.12, top - 0.62 * t),
              xx = x + d * t;
            for (let y = 0; y < 2; y++)
              source({
                id: e.id + y,
                x: xx,
                y: Math.min(top, front + 0.26 * y),
                r: 0.2,
                jy: -a * k,
                soft: 0.16 * k * sm(0, 0.5, t),
              });
            if (front < 0.16) {
              for (const s of [-1, 1])
                source({
                  id: e.id + 4 + s,
                  x: xx + s * (0.12 + 0.12 * (t - 1.4)),
                  y: 0.09,
                  r: 0.15,
                  jx: s * a * 0.9,
                  soft: 0.16 * k,
                });
              if (!e.hit) {
                e.hit = true;
                dent(xx, 0.09, 0.1);
              }
              if (S.n % 16 === 0)
                dent(xx + U(-0.2, 0.2), U(0, 1) * 0.02 * k, 0.045, U(-0.15, 0.25));
            }
          },
          len,
        );
      },
      vortex(x0, y0) {
        const d = x0 == null ? sign() : x0 > 0 ? -1 : 1,
          up = U(-0.25, 0.4),
          v = U(0.22, 0.38),
          len = U(3.6, 5),
          sx = x0 == null ? -d * U(0.35, 0.9) * hw : x0,
          sy = y0 == null ? top * U(0.2, 0.55) : y0,
          a = U(0.6, 0.95),
          gap = U(0.13, 0.18);
        return event(
          'vortex',
          (e, t) => {
            const k = sm(0, 0.6, t) * sm(len, len - 1, t),
              cx = Math.cos(up) * d,
              cy = Math.sin(up),
              x = sx + cx * v * t,
              y = sy + cy * v * t;
            for (const s of [-1, 1])
              source({
                id: e.id + 1 + s,
                x: x - cy * gap * s,
                y: Math.max(0.05, y + cx * gap * s),
                r: 0.12,
                jx: cx * v,
                jy: cy * v,
                swirl: -s * a,
                soft: 0.2 * k,
              });
          },
          len,
        );
      },
      ring(x0, y0) {
        const x = x0 == null ? U(-0.6, 0.6) * hw : x0,
          y = y0 == null ? top * U(0.3, 0.55) : y0,
          c = smokeColour(),
          a = Math.PI / 2 + U(-0.6, 0.6),
          cx = Math.cos(a),
          cy = Math.sin(a);
        return event(
          'ring',
          (e, t) => {
            const k = sm(0, 0.12, t) * sm(1.1, 0.6, t);
            for (const s of [-1, 1]) {
              const px = x - cy * 0.07 * s + cx * 0.42 * t,
                py = y + cx * 0.07 * s + cy * 0.42 * t;
              source({
                id: e.id + 1 + s,
                x: px,
                y: py,
                r: 0.036,
                rate: t < 0.45 ? 15 * k : 0,
                swirl: -s * 0.6,
                jx: cx * 0.42,
                jy: cy * 0.42,
                soft: 0.6 * k,
                colour: c,
                layer: layer(),
              });
            }
          },
          1.1,
        );
      },
      skip(x0, dir) {
        const d = dir || sign();
        let x = x0 == null ? -d * hw * 0.85 : x0,
          t = 0,
          step = 0.42,
          z = U(0.05, 0.25);
        for (let i = 0; i < 8; i++) {
          const xx = x,
            s = 0.14 * 0.82 ** i;
          if (Math.abs(xx) > hw * 1.05) break;
          later(t, () => splash(xx, s, 0.045, z));
          x += d * step;
          t += step * 0.75;
          step *= 0.78;
        }
        return event('skip', () => {}, Math.max(0.1, t));
      },
      fish() {
        const d = sign(),
          v = U(0.3, 0.42),
          len = (2 * hw + 0.4) / v,
          z = U(-0.05, 0.12);
        return event(
          'fish',
          (e, t) => {
            const x = d * (-hw - 0.2 + v * t),
              zz = z + 0.03 * Math.sin(t * 1.4);
            if (S.n % 8 === 0) dent(x, -0.035, 0.05, zz);
          },
          len,
        );
      },
    };
    /* something small falls in: a dip that is given back over the next moments, and a few droplets */
    function splash(x, s, r, z) {
      dent(x, s, r, z);
      if (!z)
        for (let i = 0; i < 4; i++)
          spark(
            x,
            0.01,
            U(-0.22, 0.22),
            U(0.35, 0.75),
            U(0.4, 0.7),
            U(0.0014, 0.0026),
            [0.45, 0.6, 0.75],
            0,
            -2.2,
            true,
          );
    }
    /* something heavy goes through the surface. k: how much of a splash, about 0.4 to 1.3. On the way down the water opens in a bowl, a crown
       of drops flies up and out from its rim, and as the bowl closes a jet stands up in the middle. On the way up it bulges, and less is
       thrown. The bowl is as wide as the wave it lets go, so its rings are long and get far */
    const DROP = [0.4, 0.51, 0.61],
      fine = () => 0.0012 + 0.0036 * RS() ** 2.2;
    /* spray and wave height go down with the speed above normal, so that nothing glitters faster than the flash limit allows. The spray draws from
       its own random numbers, so the rest of the scene is the same at every speed */
    const swift = () => Math.max(1, S.tempo / SPEEDS.normal),
      haste = () => mix(1, swift(), S.easy);
    function plash(x, r, k, down, lean) {
      const R = RS,
        U = (a, b) => a + (b - a) * RS();
      const q = Math.sqrt(k),
        wide = clamp(0.11 + 0.11 * k, 0.12, 0.26),
        d = down ? 1 : -0.7,
        spray = mix(
          1,
          ((th.spray == null ? 1 : th.spray) * (1 - 0.4 * S.dawn)) / haste() ** 1.6,
          S.easy,
        ),
        n = Math.round(((down ? 17 : 9) * k + 2) * spray),
        z = U(-0.02, 0.05);
      /* where another one went in close by a moment ago or since, their afterwaves would fall between each other and the water would flicker:
         the hits stay as they are, what swings on after them gets smaller */
      const me = { x, t: S.t };
      if (th.calm) {
        while (S.struck.length && S.struck[0].t < S.t - 9) S.struck.shift();
        S.struck.push(me);
      }
      const after = (t, s) =>
        later(t, () => {
          let c = 0;
          if (th.calm)
            for (const o of S.struck)
              if (o !== me && Math.abs(o.t - me.t) < 2.4 * haste())
                c += sm(1.5, 0.6, Math.abs(o.x - x));
          dent(x, (s * d) / (1 + (th.calm || 0) * S.easy * c), 0.1, z);
        });
      dent(x, 0.4 * d * Math.min(1, 0.6 + 0.4 * k), 0.1, z);
      after(0.55, -0.4 * Math.min(1, 0.5 + 0.4 * k));
      after(1.15, 0.28 * Math.min(1, k));
      after(1.75, -0.18 * Math.min(1, k));
      event(
        'plash',
        (ev, t) => {
          if (t < 0.5) press(ev.id, x, 0.34 * d, wide, z);
          /* the crown: a fan that is fullest at its rim. Fast drops are thrown high and small, slow ones are large and stay low */
          if (t < 0.13)
            for (let i = 0; i < n; i++) {
              const s = 2 * R() - 1,
                w = Math.sign(s) * Math.sqrt(Math.abs(s)),
                v = R() ** 1.4;
              spark(
                x + w * r * U(0.6, 1.4),
                0.008,
                lean + w * U(0.25, 0.72) * q,
                (0.32 + 1.3 * v * (1 - 0.35 * Math.abs(w))) * q,
                U(1.9, 2.8),
                fine() * (0.75 + 0.6 * q) * (v < 0.2 ? 1.4 : 1),
                DROP,
                0,
                -2.2,
                true,
              );
            }
          if (down && t > 0.26 && t < 0.5)
            for (let i = RS() - (0.6 + 1.6 * k) * spray; i < 0; i++) {
              const v = R();
              spark(
                x + U(-0.7, 0.7) * r,
                0.01,
                lean * 0.4 + U(-0.2, 0.2) * (1.2 - v),
                (0.45 + 1.25 * v) * q,
                U(1.9, 2.8),
                fine() * (0.9 + 0.5 * q),
                DROP,
                0,
                -2.2,
                true,
              );
            }
        },
        0.6,
      );
    }
    /* an event a theme does not know turns into one of its own */
    const fire = (k, a, b) => {
      const c = cast(),
        f = c.events[k] || (plays(c, k) ? E[k] : null);
      if (!f) return fire(weigh(th.w, S.lastEvent));
      const ok = f(a, b);
      if (ok) {
        S.last = k;
        S.lastEvent = k;
        if (opts.onEvent) opts.onEvent(k);
      }
      return !!ok;
    };

    /* one event is always crossing, and the next sets out before it has left. A cast may ask for rests in between */
    function plan() {
      if (S.manual || S.t < S.nextEvent) return;
      for (const e of S.ev) if (e.k !== 'fish' && e.t < e.len * 0.62) return;
      const n = S.ev.length;
      fire(
        R() < 0.022
          ? pick(WATER.filter((k) => plays(cast(), k)).concat(th.rare || [])) || weigh(th.w)
          : weigh(th.w, S.lastEvent),
      );
      const w = cast().rest;
      S.nextEvent = S.t + (w ? U(w[0], w[1]) : S.ev.length > n ? U(1.2, 2.6) : 0.7);
    }
    /* fine lines of smoke, nine numbers each: x, y, px, py, r, rate, red, green, blue */
    const hairs = { data: new Float32Array(600 * 9), old: new Uint8Array(600), count: 0 };
    const thread = (x, y, px, py, r, rate, c) => {
      if (hairs.count >= 600 || y < 0) return;
      hairs.old[hairs.count] = S.byOld ? 1 : 0;
      const d = hairs.data,
        i = 9 * hairs.count++;
      d[i] = x;
      d[i + 1] = y;
      d[i + 2] = px;
      d[i + 3] = py;
      d[i + 4] = r;
      d[i + 5] = rate;
      d[i + 6] = c[0];
      d[i + 7] = c[1];
      d[i + 8] = c[2];
    };
    const step0 = {
      h: H,
      wipe: null,
      threads: hairs,
      sources: src.live,
      impulses: imp.live,
      sparks: spk.live,
      pops: pop.live,
      params,
    };
    function step() {
      src.clear();
      imp.clear();
      spk.clear();
      pop.clear();
      hairs.count = 0;
      S.t += H;
      S.n++;
      blend();
      step0.wipe = null;
      if (S.wiped != null) {
        const w = S.wiped,
          d = H / Math.max(S.tempo, 0.05);
        S.wiped += d;
        wipe.keep = left(w + d) / left(w);
        /* new smoke in the midst of old at first goes with it, or it would keep the old alive */
        wipe.back = 0.1 + 0.9 * sm(1, 3.2, w);
        step0.wipe = wipe;
        if (S.wipeSeen) wipe.first = S.wipeSeen = false;
        if (wipe.first) S.wipeSeen = true;
        if (w > GONE + 1.5) {
          S.wiped = null;
          step0.wipe = null;
        }
      }
      S.spread += ((S.spreadTo || 0) - S.spread) * H * 0.8;
      for (let i = 0; i < S.jobs.length; i++)
        if (S.jobs[i][0] <= S.t) {
          const f = S.jobs[i][1];
          S.jobs.splice(i--, 1);
          f();
        }
      if (cast().habits) cast().habits(H);
      plan();
      const sparks = S.sparks === 'off' ? 0 : 1;
      for (let i = 0; i < S.em.length; i++) {
        const e = S.em[i],
          old = S.wiped != null && (e.id < S.oldId || e.th !== th);
        S.byOld = old;
        if (old) e.leave = true;
        e.age += H;
        e.px = e.x;
        e.py = e.y;
        e.x = e.nx;
        e.y = e.ny;
        if (e.born == null) e.born = S.n;
        if (e.old) {
          e.old[e.head * 2] = e.x;
          e.old[e.head * 2 + 1] = e.y;
          e.head = (e.head + 1) % 128;
        }
        if (e.move) e.move(e, H);
        e.vx = (e.x - e.px) / H;
        e.vy = (e.y - e.py) / H;
        const end = e.leave || e.age > e.ttl;
        e.level = clamp(
          e.level +
            (end
              ? -H /
                (e.leave
                  ? old
                    ? 1.6 * Math.min(1, S.tempo)
                    : 1.6
                  : e.fall || Math.min(0.5, e.rise * 2))
              : H / e.rise),
          0,
          1,
        );
        if (end && e.level <= 0) {
          e.gone = true;
          S.em.splice(i--, 1);
          continue;
        }
        const wet = e.y < 0,
          L = e.level;
        if (e.solid) {
          /* the change of the submerged volume: nothing happens to a body that rests or hovers */
          const now = seen(e, e.y),
            v = Math.hypot(e.vx, e.vy),
            d = (now - e.sub) / ((4 / 3) * Math.PI * e.r ** 3);
          e.dent = (e.dent || 0) + d * L;
          e.sub = now;
          /* half out and moving sideways: a wake */
          if (e.y < e.r && e.y > -e.r * 1.6)
            e.wake = (e.wake || 0) + Math.abs(e.x - e.px) / (e.r * 1.4);
          if (S.n % 3 === 0 && !e.f && !e.big && Math.abs(e.dent) > 0.004) {
            dent(e.x, e.dent * plunge(e, v), e.r * 1.6);
            e.dent = 0;
          }
          if (e.wake > 1) {
            e.wake = 0;
            dent(e.x, plunge(e, v) * 0.22, e.r);
          }
          if (wet !== e.below) {
            e.below = wet;
            cross(e, wet);
          }
        }
        /* what flies through the water goes out below it and comes on again above, gently, so that nothing jumps */
        let dry = 1;
        if (e.dry != null) {
          e.dry = wet ? 0 : Math.min(1, e.dry + H / 0.25);
          dry = e.dry * sm(0, e.r * 2, e.y);
          if (wet && e.role !== 'copy') {
            e.fizz = (e.fizz || 0) - H;
            if (e.fizz <= 0) {
              e.fizz = U(0.07, 0.24);
              airBubble(e);
            }
          }
        }
        if (e.rate > 0 && !wet)
          source({
            id: e.id,
            x: e.x,
            y: e.y,
            px: e.px,
            py: e.py,
            vx: e.vx,
            vy: e.vy,
            soft: e.push,
            r: e.r,
            rate: e.rate * L * dry,
            heat: e.heat * L * dry,
            swirl: e.swirl * L,
            jx: e.jet[0] * L,
            jy: e.jet[1] * L,
            colour: e.colour,
            layer: e.layer,
          });
        const own = e.sparks || (S.sparks === 'on' && e.rate > 0 && e.solid ? 14 : 0);
        if (e.trail) {
          const q = e.head * 2;
          e.trail[q] = e.x;
          e.trail[q + 1] = e.y;
          e.head = (e.head + 1) % 96;
        }
        if (own && sparks && !wet) {
          e.owed += own * L * H;
          const c = e.spark || e.body;
          while (e.owed > 0) {
            e.owed--;
            const a = U(0, TAU),
              u = R(),
              v = U(0.04, 0.22);
            spark(
              mix(e.px, e.x, u) + Math.cos(a) * e.r * 0.7,
              mix(e.py, e.y, u) + Math.sin(a) * e.r * 0.7,
              e.vx * 0.3 + Math.cos(a) * v,
              e.vy * 0.3 + Math.sin(a) * v + 0.08,
              U(0.35, 1.1),
              U(0.0018, 0.0034),
              c,
              sign() * U(1, 2.5),
            );
          }
        }
      }
      S.byOld = false;
      for (let i = 0; i < S.ev.length; i++) {
        const e = S.ev[i];
        S.byOld = S.wiped != null && (e.old || e.n < S.oldId);
        e.t += H;
        if (e.t > e.len) {
          S.ev.splice(i--, 1);
          continue;
        }
        e.run(e, e.t);
      }
      S.byOld = false;
      if (S.heave.length) CAST.quench.lumps(H);
      if (S.push) {
        const p = S.push;
        S.push = null;
        source(p);
      }
      if (S.bub.length) bubbles(H);
      return step0;
    }
    /* steepness of the ring of a ball that goes all the way in: 0.10 small and slow, 0.25 large and fast */
    const plunge = (e, v) => clamp(0.08 + 0.2 * v * (e.r / 0.04), 0.05, 0.36);
    function cross(e, down) {
      if (e.role === 'copy') return;
      S.crossings++;
      if (e.cross != null) e.cross++;
      S.crossLog.push(S.t);
      if (S.crossLog.length > 400) S.crossLog.shift();
      if (opts.onCross) opts.onCross(e, down);
      const v = Math.min(2, Math.hypot(e.vx, e.vy)),
        n = e.kind === 1 ? 2 : Math.round(clamp(v * 6 * (e.r / 0.04), 2, 10));
      for (let i = 0; i < n; i++)
        spark(
          e.x + U(-1, 1) * e.r,
          0.008,
          e.vx * 0.25 + U(-0.25, 0.25),
          U(0.25, 0.5) + v * 0.35,
          U(0.4, 0.8),
          U(0.0013, 0.0026),
          [0.4, 0.55, 0.7],
          0,
          -2.2,
          true,
        );
      /* a body in flight throws one wide ring and two more behind it. Struck once at full size: the engine joins strokes that fall
         close together, so many small ones would leave a small ring */
      if (e.th.plash) {
        if (e.big)
          plash(
            e.x,
            e.r,
            clamp(e.th.plash * (e.r / 0.06) * (0.35 + 0.45 * v), 0.4, 1.3),
            down,
            e.vx * 0.3,
          );
      } else if (e.f || e.big) {
        const x = e.x,
          s = (down ? 1 : -0.8) * clamp(0.16 + 0.17 * v, 0.18, 0.38),
          r = clamp(e.r * 2.6, 0.07, 0.115);
        dent(x, s, r);
        later(0.36, () => dent(x, -s * 0.7, r * 0.8));
        later(0.74, () => dent(x, s * 0.45, r * 0.7));
      }
      /* a hot body hisses */
      if (e.role === 'comet' && !e.figs) {
        const x = e.x;
        event(
          'steam',
          (ev, t) =>
            source({
              id: ev.id,
              x,
              y: 0.03,
              r: 0.06,
              rate: 8 * sm(0.7, 0.1, t),
              heat: 1,
              jy: 0.5,
              soft: sm(0.7, 0.2, t),
              colour: [0.6, 0.66, 0.72],
            }),
          0.7,
        );
      }
    }

    /* ---- what the picture shows ---- */
    const heads = pool(() => ({ colour: [0, 0, 0] })),
      lamps = pool(() => ({ colour: [0, 0, 0] })),
      shells = pool(() => ({})),
      limits = new Map();
    const heave = { n: 0, d: new Float32Array(128 * 8), pots: [] },
      figs = { n: 0, d: new Float32Array(192 * 12) },
      fig = (x, y, size, a, c, vis, kind, p, q, r) => {
        if (figs.n >= 192 || vis <= 0.01) return;
        const o = figs.n++ * 12,
          d = figs.d;
        d[o] = x;
        d[o + 1] = y;
        d[o + 2] = size;
        d[o + 3] = a;
        d[o + 4] = c[0];
        d[o + 5] = c[1];
        d[o + 6] = c[2];
        d[o + 7] = vis;
        d[o + 8] = kind;
        d[o + 9] = p;
        d[o + 10] = q;
        d[o + 11] = r;
      },
      frame0 = {
        figs,
        emitters: heads.live,
        lights: lamps.live,
        bubbles: shells.live,
        heave,
        params,
        gain: 1,
      };
    const key = { cur: null, old: null },
      stars = { n: 0, d: null, x: 0, y: 0, hw: 1, top: 1, level: 0 };
    function lamp(id, want, x, y, z, r, c, shadow, dir, cone, soft, pace) {
      let m = limits.get(id);
      if (!m) limits.set(id, (m = limiter(0.42)));
      m.used = S.count;
      m.gap = 0.42 * S.easy;
      m.pace = mix(5 * (pace || 6), pace || 3.5, S.easy);
      const p = m.to(want, real);
      if (p < 0.002) return;
      const l = lamps.take();
      l.id = id;
      l.x = x;
      l.y = y;
      l.z = z;
      l.r = r;
      l.power = p;
      l.shadow = shadow;
      l.dir = dir || 0;
      l.cone = cone || 0;
      l.soft = soft || 0;
      l.colour[0] = c[0];
      l.colour[1] = c[1];
      l.colour[2] = c[2];
    }
    function frame(alpha) {
      heads.clear();
      lamps.clear();
      shells.clear();
      figs.n = 0;
      S.count++;
      blend();
      for (const e of S.em) if (e.figs) e.figs(clamp(alpha, 0, 1), fig);
      const a = clamp(alpha, 0, 1),
        tm = S.t + a * H,
        keyIn = sm(0, 1, fade),
        /* above the fast speed */
        rush = mix(1, Math.max(1, S.tempo / SPEEDS.fast), S.easy);
      for (const k of S.keys) {
        const q = k.key;
        lamp(
          k.id,
          q.power * (k.out ? 1 - keyIn : k.first ? 1 : keyIn),
          q.x + q.sway[0] * Math.sin((tm * TAU) / q.sway[2]),
          q.y + q.sway[1] * Math.sin((tm * TAU) / (q.sway[2] * 0.73) + 1),
          q.z,
          q.r,
          q.colour,
          q.shadow == null ? 1 : q.shadow,
        );
      }
      for (const e of S.em) {
        const x = mix(e.x, e.nx, a),
          y = mix(e.y, e.ny, a),
          s = submerged(e.r, y) / ((4 / 3) * Math.PI * e.r ** 3);
        if (e.visible) {
          const q = heads.take();
          q.id = e.id;
          q.x = x;
          q.y = y;
          q.vx = e.vx;
          q.vy = e.vy;
          q.r = e.r;
          q.kind = e.kind;
          q.glow =
            e.glow *
            e.level *
            (e.light && e.light.base ? mix(e.dim || 0.5, e.full || 1, e.beat) : 1);
          q.visible = e.visible * e.level;
          if (e.role === 'body') {
            q.glow /= rush ** 2;
            q.visible /= rush;
          }
          q.submerged = s;
          q.colour[0] = e.body[0];
          q.colour[1] = e.body[1];
          q.colour[2] = e.body[2];
        }
        const lit =
          S.lights === 'off'
            ? null
            : e.light ||
              (S.lights === 'on' && e.solid && e.rate > 0 && e.role && e.kind !== 1
                ? (e.lit = e.lit || { colour: e.body, power: 0.8, z: 0.11, r: 0.08 })
                : null);
        if (lit || limits.has(e.id)) {
          const q = lit || { colour: e.body, power: 0, z: 0.1, r: 0.08 };
          let p = q.power * e.level;
          if (q.base) p *= q.base + (1 - q.base) * e.beat;
          else p *= mix(1, 0.4 * Math.exp(y * 3), s);
          if (e.f || e.role === 'molten' || e.role === 'body')
            p /= rush ** (e.role === 'body' ? 3 : 1.5);
          if (q.flicker)
            p *= 1 + q.flicker * (Math.sin(tm * 5.1 + e.seed) * 0.6 + Math.sin(tm * 3.3) * 0.4);
          /* below the surface the light turns towards the colour of the water */
          const w = q.base || q.own ? 0 : s * 0.7;
          lampC[0] = mix(q.colour[0], 0.06, w);
          lampC[1] = mix(q.colour[1], 0.62, w);
          lampC[2] = mix(q.colour[2], 0.6, w);
          lamp(
            e.id,
            p,
            x,
            y,
            q.z,
            q.r,
            lampC,
            q.shadow == null ? 1 : q.shadow,
            q.cone ? q.dir + (q.turn || 0) * a * H : 0,
            q.cone,
            q.soft,
            q.pace,
          );
        }
      }
      /* how strongly small lights twinkle, and the stars of the one sky that has some. They come and go with the smoke of their theme */
      frame0.twinkle = S.calm ? 0.35 : mix(1, 0.3, S.easy);
      /* points as small as stars are nothing to the limit on flashing, so they lose less; a picture that stands has none of it */
      stars.twinkle = S.calm ? 0 : mix(1, 0.6, S.easy);
      frame0.stars = null;
      {
        const v = S.em.find((e) => e.role === 'mist');
        if (v && S.sky8) {
          const d = S.sky8;
          let n = S.starN;
          for (const q of S.meteors) {
            const u = clamp((q.t + a * H) / q.T, 0, 1),
              go = q.l * (1 - (1 - u) ** 1.6),
              o = n++ * 8,
              b = 3.4 * sm(0, 0.18, u) * sm(1, 0.55, u);
            d[o] = q.x + Math.cos(q.a) * go;
            d[o + 1] = q.y + Math.sin(q.a) * go;
            d[o + 2] = q.a;
            d[o + 3] = Math.min(go, 0.3 * (1 - 0.5 * u)) + 1e-3;
            d[o + 4] = b * 0.9;
            d[o + 5] = b * 0.96;
            d[o + 6] = b;
            d[o + 7] = -1;
          }
          stars.n = n;
          stars.d = d;
          stars.hw = hw;
          stars.top = top;
          stars.level = v.level;
          stars.x = S.moon.nx;
          stars.y = S.moon.ny;
          frame0.stars = stars;
        }
      }
      for (const b of S.bub) {
        const q = shells.take();
        q.id = b.id;
        q.x = b.x + b.vx * a * H;
        q.y = b.y + b.vy * a * H;
        q.r = b.r;
        q.colour = b.colour;
        q.fill = b.fill * (b.state === 'grow' ? sm(0, 0.5, b.t / b.grow) : 1);
        q.wobble = b.wob;
        q.turn = b.turn + b.spin * a * H;
        q.thin = Math.min(1, b.thin);
        q.dome = b.dome;
        q.vx = b.vx;
        q.vy = b.vy;
      }
      /* boiling water: eight numbers a lump: x, z, radius, height now, foam, seed, two free. pots: where it boils, how wide, and the glow from below */
      heave.n = 0;
      heave.pots.length = 0;
      if (S.heave.length) {
        for (const o of S.heave) {
          const u = clamp((o.t + a * H) / o.T, 0, 1),
            up = o.fine ? sm(0, 0.3, u) : sm(0, 0.45, u) * sm(1, 0.45, u),
            i = 8 * heave.n++;
          heave.d[i] = o.x;
          heave.d[i + 1] = o.z;
          heave.d[i + 2] = o.fine ? o.r : o.r * mix(0.75, 1.15, u);
          heave.d[i + 3] = o.h * up;
          heave.d[i + 4] = o.fine ? 0 : sm(0.45, 0.75, u) * sm(1, 0.8, u);
          heave.d[i + 5] = o.seed;
          heave.d[i + 6] = o.fine ? 1 : 0;
          heave.d[i + 7] = u;
        }
        for (const e of S.em)
          if (e.pot && heave.pots.length < 6 && S.heave.some((o) => o.pot === e.pot))
            heave.pots.push(e.pot);
      }
      for (const [id, m] of limits) if (m.used !== S.count) limits.delete(id);
      if (S.keys.length > 1 && fade >= 1) S.keys = S.keys.filter((k) => !k.out);
      if (lamps.live.length > 8) {
        lamps.live.sort((p, q) => q.power - p.power);
        lamps.live.length = 8;
      }
      if (!guarded()) S.gain = S.gainTo = S.slope = S.slopeTo = 1;
      S.gain += clamp(S.gainTo - S.gain, -real * 1.6, real * 0.25);
      frame0.gain = S.gain;
      S.slope += clamp(S.slopeTo - S.slope, -real * 4, real * 0.12);
      S.flat = S.slope < 0.35 ? S.flat + real : 0;
      {
        /* several big splashes at once: the crossing waves are drawn a little calmer from the start */
        let c = 0;
        if (th.calm) for (const o of S.struck) c += sm(3.2, 1.6, (S.t - o.t) / haste());
        const to =
          (1 - (th.cast === 'leviathan' ? 0.2 : 0.1) * Math.min(c, 1) - 0.2 * clamp(c - 1, 0, 2)) *
          (th.calm ? 1 - 0.38 * S.dawn : 1);
        S.ease += clamp(to - S.ease, -real * 1.2, real * 0.4);
      }
      frame0.slope = S.slope * mix(1, S.ease, S.easy);
      real = 0;
      return frame0;
    }
    const lampC = [0, 0, 0],
      bandC = [0, 0, 0],
      UNIT = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ];
    S.gainTo = S.slope = S.slopeTo = 1;
    S.flat = 0;
    S.dim = S.keep = -9;

    /* ---- the last guard against flashing ----
       cells: brightness 0..1 of patches of the finished picture, any number, now: real seconds. A flash is a pair of opposite changes of
       at least 0.1 with the darker side under 0.8. When a patch comes near three in a second the whole picture is dimmed gently, which
       makes all changes smaller, and comes back slowly. */
    let W = null;
    function flash(cells, now) {
      if (!guarded()) {
        W = null;
        S.worst = 0;
        return 0;
      }
      const n = cells.length;
      /* going from dawn to dark is one change, not a flash: it starts to count anew */
      if (!W || W.n !== n || W.day !== S.day) {
        W = {
          n,
          day: S.day,
          ref: Float32Array.from(cells),
          dir: new Int8Array(n),
          at: new Float64Array(n * 8).fill(-9),
          head: new Uint8Array(n),
        };
        return 0;
      }
      let worst = 0,
        fresh = 0;
      for (let i = 0; i < n; i++) {
        let turned = false;
        const v = cells[i],
          d = v - W.ref[i],
          s = W.dir[i];
        if (s === 0) {
          if (Math.abs(d) >= 0.1) {
            W.dir[i] = d > 0 ? 1 : -1;
            W.ref[i] = v;
          }
        } else if (d * s > 0) W.ref[i] = v;
        else if (Math.abs(d) >= 0.1 && Math.min(v, W.ref[i]) < 0.8) {
          W.dir[i] = -s;
          W.ref[i] = v;
          W.at[i * 8 + W.head[i]] = now;
          W.head[i] = (W.head[i] + 1) % 8;
          turned = true;
        }
        let c = 0;
        for (let j = 0; j < 8; j++) if (now - W.at[i * 8 + j] < 1) c++;
        if (c > worst) worst = c;
        if (turned && c > fresh) fresh = c;
      }
      /* six turns are three flashes. What flickers is nearly always light on the waves, so the waves are eased down first: the slopes the picture is
         drawn with, not the water itself. Only a patch that turns again although they are down already dims the whole picture */
      if (worst >= 5) {
        S.slopeTo = 0.3;
        S.keep = now + 3;
      } else if (worst === 4) {
        S.slopeTo = Math.min(0.7, now < S.keep ? S.slopeTo : 1);
        S.keep = Math.max(S.keep, now + 1);
      } else if (now >= S.keep) S.slopeTo = 1;
      if (fresh >= 5 && S.flat > 0.5) S.dim = now + 1;
      S.gainTo = worst >= 6 ? 0.4 : worst === 5 && now < S.dim ? 0.65 : 1;
      S.worst = worst;
      return worst;
    }

    /* ---- outside ---- */
    function enter(first) {
      S.vents = [];
      S.pouring = 0;
      S.jobs.length = 0;
      for (const k of S.keys) k.out = true;
      S.keys = S.keys.filter((k) => !first);
      S.keys.push({ id: 'key' + nid++, key: th.key, out: false, first });
      S.spreadTo = 0;
      cast().enter();
      if (first) for (const e of S.em) e.level = 1;
    }
    /* a gesture that the theme has taken for itself, see press() */
    let grip = null;
    const letGo = () => {
      const g = grip;
      grip = null;
      if (g && g.end) g.end();
      return !!g;
    };
    const api = {
      maxSteps: 2,
      S,
      params,
      get tempo() {
        return S.tempo;
      },
      get guarded() {
        return guarded();
      },
      get theme() {
        return th;
      },
      get half() {
        return [hw, top, bottom];
      },
      advance,
      step,
      frame,
      flash,
      play: null,
      E,
      setTheme(id) {
        const t = byId(id);
        if (t === th) return;
        letGo();
        from = copy(params);
        from.swell /= S.water || 1;
        from.ripple /= S.water || 1;
        if (S.sparks !== 'theme') from.smokeSparks = th.p.smokeSparks;
        th = t;
        to = t.p;
        fade = 0;
        S.wiped = 0;
        wipe.first = true;
        S.wipeSeen = false;
        S.oldId = nid;
        for (const e of S.em) e.leave = true;
        for (const b of S.bub) {
          b.pop = Math.min(b.pop, Math.max(b.y + 0.2, b.R * 1.7));
          /* and none lives much longer than two seconds */
          b.old = U(0.4, 1.8);
        }
        enter(false);
        if (
          S.mode === 'vary' &&
          wanted() === 'vary' &&
          Math.abs(goal() - ramp.b) > 0.02 &&
          S.phase === 'fast'
        )
          go(goal(), 3);
      },
      reset(id, seed) {
        letGo();
        if (seed != null) {
          R = rng(seed);
          RC = rng(seed ^ 0x5bd1e995);
          RB = rng(seed ^ 0x2f6b1d3d);
          RS = rng(seed ^ 0x71c3a9e5);
        }
        th = byId(id || th.id);
        from = copy(th.p);
        to = th.p;
        fade = 1;
        S.easy = guarded() ? 1 : 0;
        S.wiped = null;
        S.byOld = false;
        S.pops = S.joins = S.chain = 0;
        S.struck = [];
        S.ease = 1;
        S.heave.length =
          S.em.length =
          S.bub.length =
          S.ev.length =
          S.jobs.length =
          S.keys.length =
          S.crossLog.length =
            0;
        limits.clear();
        W = null;
        S.gain = S.gainTo = S.slope = S.slopeTo = 1;
        S.flat = 0;
        S.dim = S.keep = -9;
        S.push = null;
        S.t = 0;
        S.n = 0;
        S.pouring = 0;
        S.hold = false;
        S.crossings = 0;
        S.nextEvent = 0.4;
        S.lastEvent = S.last = '';
        S.spread = S.spreadTo = 0;
        S.vents = [];
        S.phase = 'fast';
        S.left = 9 + 6 * RC();
        S.slow = th.slow;
        S.mode = wanted();
        ramp.a = ramp.b = base = goal();
        ramp.m = 0;
        ramp.t = ramp.T = 1;
        real = 5;
        stop = S.freeze ? 0 : 1;
        acc = slack = 0;
        S.tempo = Math.max(FLOOR, base);
        S.changes = 0;
        blend();
        enter(true);
      },
      /* the ends of the whole picture in world units */
      span(l, r) {
        span = [Math.min(l, -hw), Math.max(r, hw)];
      },
      resize(w, t, b) {
        t = Math.abs(t);
        b = -Math.abs(b);
        if (Math.abs(w - hw) + Math.abs(t - top) + Math.abs(b - bottom) < 1e-6) return;
        const k = w / hw,
          kt = t / top;
        hw = w;
        top = t;
        bottom = b;
        if (cast().fit) cast().fit(k, kt);
        for (const b of S.bub) {
          b.x *= k;
          if (b.state === 'free') b.y *= kt;
          b.pop *= kt;
        }
        for (const e of S.em) {
          if (e.home != null) e.home *= k;
          const nx = e.nx * k,
            dx = nx - e.nx,
            ny = e.f && e.ny > 0 ? e.ny * kt : e.ny,
            dy = ny - e.ny;
          for (const p of ['x', 'px', 'nx']) e[p] += dx;
          for (const p of ['y', 'py', 'ny']) e[p] += dy;
          e.sub = e.solid ? seen(e, e.y) * e.level : 0;
          e.below = e.y < 0;
          if (e.f) {
            e.f.ax *= k;
            if (e.f.ay > 0) e.f.ay *= kt;
          }
          if (e.old)
            for (let i = 0; i < 256; i += 2) {
              e.old[i] += dx;
              e.old[i + 1] += dy;
            }
        }
      },
      /* names of the events the theme of that id can play */
      events: (id) => names(byId(id || th.id)),
      play_(k) {
        S.freeze = false;
        if (S.mode === 'vary' && S.phase === 'slow') {
          S.phase = 'fast';
          S.left = 12 + 5 * RC();
          go(th.peak, 3);
        }
        S.asked = true;
        try {
          return fire(k);
        } finally {
          S.asked = false;
        }
      },
      /* Fingers. A theme may take a gesture for itself: press() asks it, on the way down, and answers with the name of what was taken, or null, and then nothing
         has happened and tap(), stir() and flick() do what they always do. After a yes: move() once the finger is dragging, then release(). cancel() lets go at any
         time; a change of theme, a new scene and freezing do so by themselves. reach: how near counts as a hit, half a fingertip in world units */
      press(x, y, reach) {
        letGo();
        if (S.freeze || S.calm) return null;
        const c = cast();
        grip = (c.take && c.take(x, y, reach)) || null;
        return grip ? grip.name : null;
      },
      move(x, y) {
        if (!grip) return false;
        if (grip.move) grip.move(x, y);
        return true;
      },
      release: () => letGo(),
      cancel: () => letGo(),
      /* what a mouse is over: 'grab', 'pointer' or '' */
      hover(x, y, reach) {
        const c = cast();
        if (c.hover) return c.hover(x, y, reach);
        const e = c.touch && api.at(x, y);
        return e && e.role !== 'air' ? 'pointer' : '';
      },
      /* which emitter is under a point */
      at(x, y) {
        let best = null,
          bd = 0.07;
        for (const e of S.em)
          if (e.visible && !e.leave) {
            const d = Math.hypot(e.x - x, e.y - y) - e.r;
            if (d < bd) {
              bd = d;
              best = e;
            }
          }
        return best;
      },
      /* a point on the picture below the contact line, as a place on the water: [x, z] */
      onWater(x, y) {
        const V = top - bottom,
          D = 1.4 * V,
          eye = params.eye * V,
          z = (-y * D) / (eye - y);
        return [(x * (D - z)) / D, z];
      },
      tap(x, y, reach) {
        S.freeze = false;
        const took = api.press(x, y, reach);
        if (took) {
          letGo();
          return took;
        }
        for (const b of S.bub)
          if (b.state === 'free' && Math.hypot(b.x - x, b.y - y) < b.r + 0.02) {
            b.t = Math.max(b.t, 1);
            drain(b, 0.12);
            return 'pop';
          }
        const e = api.at(x, y);
        const c = cast();
        if (e && e.role !== 'air' && c.touch) return c.touch(e);
        if (y < -0.015) {
          const w = api.onWater(x, y);
          /* a stone: a hollow that swings back, so that the rings can be seen without any lamp near them */
          dent(w[0], 0.36, 0.06, w[1]);
          later(0.28, () => dent(w[0], -0.26, 0.06, w[1]));
          later(0.62, () => dent(w[0], 0.14, 0.06, w[1]));
          if (c.wet && w[1] < 0.5) c.wet(clamp(w[0], -hw * 0.95, hw * 0.95));
          return 'drop';
        }
        if (c.air) return c.air(x, y, reach);
        E.ring(x, y);
        return 'puff';
      },
      stir(x, y, vx, vy) {
        vx = clamp(vx, -3, 3);
        vy = clamp(vy, -3, 3);
        if (y < -0.015) {
          const w = api.onWater(x, y),
            s = Math.hypot(vx, vy);
          if (S.n - (S.drew || -9) < 5) return;
          S.drew = S.n;
          later(0, () => dent(w[0], 0.05 * Math.min(1.5, s), 0.045, w[1]));
          return;
        }
        S.push = {
          id: 7,
          x,
          y,
          px: x - vx * H,
          py: y - vy * H,
          vx,
          vy,
          r: 0.11,
          jx: vx * 0.5,
          jy: vy * 0.5,
          soft: 0.8,
        };
      },
      /* the end of a quick horizontal stroke */
      flick(x, y, vx) {
        if (Math.abs(vx) < 1.6) return false;
        if (y < -0.015) {
          const w = api.onWater(x, y);
          return E.skip(w[0], Math.sign(vx));
        }
        return plays(cast(), 'gust') && E.gust(Math.sign(vx), y);
      },
    };
    api.play = api.play_;
    delete api.play_;
    api.reset(themes[0].id, opts.seed || 1);
    return api;
  }
  window.SmokeSim = { REDUCE_FLASHING, create, submerged, limiter, FLOOR, H, SPEEDS };
})();
