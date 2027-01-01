/* Smoke on the Water: the picture. Frame passes, sizes, the governor that trades sharpness for frame rate, and the public interface. */
(function () {
  const H = 1 / 60,
    SHARP = 5760000,
    PI2 = Math.PI * 2,
    clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  /* px: size of the picture of the smoke plane, cells: smoke grid. Motion is the same on every tier */
  const TIERS = [
    { px: 0.7e6, cells: 220e3, lights: 8, oct: 1, bloom: 3 },
    { px: 1.04e6, cells: 300e3, lights: 8, oct: 2, bloom: 4 },
    { px: 1.6e6, cells: 400e3, lights: 8, oct: 2, bloom: 4 },
    { px: 2.07e6, cells: 520e3, lights: 8, oct: 2, bloom: 5 },
    { px: 3.7e6, cells: 720e3, lights: 8, oct: 2, bloom: 5 },
    { px: 5.76e6, cells: 920e3, lights: 8, oct: 2, bloom: 5 },
  ];

  /* The governor. Fed one frame interval at a time; answers with a tier. Pure, so that recorded sequences can test it.
     A display held at 30 (iOS Low Power Mode) looks like overload, but stepping down does not help there: after two steps down with the
     interval still steady at 33.3 ms, or at once when the GPU timer shows there is room, 30 is taken as the display's rate, the tier
     comes back, and more simulation steps are allowed per frame.
     home is the tier that is known to run here: the first one, or one that has held for half a minute. After a drop it climbs back to home as soon as
     the frames have been on time for some seconds; above home only when the GPU has plenty of room. A climb that fails makes the next try wait twice as long.
     settle(): slow frames after a start or a change of theme come from shaders being built and count for nothing, unless they are very slow for long. */
  function governor(start, top) {
    const G = {
      tier: start,
      home: start,
      top: top == null ? TIERS.length - 1 : top,
      ms: 16.7,
      dev: 0,
      held: false,
      n: 0,
      slow: 0,
      calm: 0,
      quick: 0,
      from: null,
      wait: [],
      fails: [],
      trial: 0,
      rest: 150,
      eager: false,
    };
    const to = (t) => {
      G.tier = t;
      G.n = 30;
      G.slow = 0;
      G.calm = 0;
    };
    G.settle = (change) => {
      G.n = 0;
      G.slow = 0;
      G.calm = 0;
      G.rest = 150;
      G.trial = 0;
      if (!G.held) {
        G.ms = 16.7;
        G.dev = 0;
      }
      if (change) {
        G.eager = true;
        for (let t = 0; t < G.wait.length; t++) if ((G.fails[t] || 0) < 2) G.wait[t] = 0;
      }
    };
    G.feed = (raw, gpu) => {
      if (raw > 500) return G.tier;
      const cut = Math.min(raw, 120, G.ms * 1.5 + 8);
      G.ms += (cut - G.ms) * 0.06;
      G.dev += (Math.min(Math.abs(cut - 33.35), 20) - G.dev) * 0.06;
      G.n++;
      if (G.rest > 0) G.rest--;
      const steady = Math.abs(G.ms - 33.35) < 1.5 && G.dev < 3.2;
      if (G.held) {
        G.quick = raw < 25 ? G.quick + 1 : 0;
        if (G.quick > 45) {
          G.held = false;
          G.from = null;
          G.n = 0;
          G.quick = 0;
        }
      }
      if (G.n < 90 || (G.rest > 0 && G.ms < 40)) return G.tier;
      const over = G.held
        ? G.ms > 36.5 || (gpu != null && gpu > 29)
        : G.ms > 18.2 || (gpu != null && gpu > 15.8);
      if (over) {
        G.calm = 0;
        if (++G.slow <= 40) return G.tier;
        if (!G.held && steady && (gpu == null || gpu < 14.5)) {
          if (G.from == null) G.from = G.tier;
          if (gpu != null || G.from - G.tier >= 2 || G.tier === 0) {
            G.held = true;
            const t = G.from;
            G.from = null;
            to(t);
            return G.tier;
          }
        } else if (!steady) G.from = null;
        if (G.tier > 0) {
          const t = G.tier;
          if (G.trial) {
            G.fails[t] = (G.fails[t] || 0) + 1;
            G.wait[t] = Math.min(600 * 2 ** G.fails[t], 24000);
          } else G.wait[t] = Math.max(G.wait[t] || 0, 480);
          G.eager = false;
          G.trial = 0;
          to(t - 1);
        }
      } else {
        G.slow = Math.max(0, G.slow - 1);
        if (G.trial && ++G.trial > 900) {
          G.trial = 0;
          G.fails[G.tier] = 0;
        }
        if (!G.trial && G.tier > G.home && G.calm > 900) G.home = G.tier;
        const back = G.tier < G.home,
          onTime = G.ms < (G.held ? 34.4 : 17.2),
          room = back
            ? onTime && (gpu == null || gpu < (G.held ? 27 : 14.5))
            : gpu != null
              ? onTime && gpu < (G.held ? 18 : 9)
              : onTime;
        if (room) G.calm++;
        if (
          room &&
          G.tier < G.top &&
          G.calm > (G.wait[G.tier + 1] || (back ? (G.eager ? 60 : 300) : 360))
        ) {
          to(G.tier + 1);
          G.trial = 1;
        }
      }
      return G.tier;
    };
    return G;
  }

  function create(canvas, opts) {
    opts = opts || {};
    const fail = (m) => {
      if (m) console.error(m);
      if (opts.onFail) opts.onFail(m);
      return null;
    };
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return fail('no WebGL2');
    const X = SMOKE_SHADERS,
      THEMES = SMOKE_THEMES,
      K = SmokeFluid.kit(gl);
    if (!K.f16) return fail('no half-float targets');
    const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'),
      di = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(gl.getParameter(di ? di.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
      soft = /swiftshader|llvmpipe|basic render|software/i.test(gpu);
    const P = {};
    for (const [k, v, f] of [
      ['noise', 0, 'NOISE'],
      ['ext', 0, 'EXT'],
      ['blur', 0, 'BLUR'],
      ['fill', 0, 'FILL'],
      ['sum', 0, 'SUM'],
      ['light', 0, 'LIGHT'],
      ['plane', 0, 'PLANE'],
      ['plane3', 0, 'PLANE3'],
      ['body', 'VS_BODY', 'BODY'],
      ['fig', 'VS_FIG', 'FIG'],
      ['spk', 'VS_SPK', 'SPK'],
      ['down', 0, 'DOWN'],
      ['wide', 0, 'WIDE'],
      ['final', 0, 'FINAL'],
      ['bubble', 'VS_BUBBLE', 'BUBBLE'],
      ['shade', 'VS_BUBBLE', 'POP'],
      ['heave', 'VS_HEAVE', 'HEAVE'],
      ['heap', 0, 'HEAP'],
      ['soap', 'VS_SOAP', 'SOAP'],
      ['grain', 'VS_GRAIN', 'SPK'],
      ['star', 'VS_STAR', 'STAR'],
    ])
      if (X['FS_' + f]) P[k] = K.prog(X[v || 'VS_FULL'], X['FS_' + f]);
    const sim = SmokeSim.create(THEMES, {
      seed: opts.seed || (Math.random() * 1e9) | 0,
      manual: opts.manual,
      onEvent: opts.onEvent,
      reduceFlashing: opts.reduceFlashing,
    });
    /* a device that asks for reduced motion always gets the picture without flashing */
    const rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion:reduce)') : null,
      motion = () => {
        sim.S.forced = !!(rm && rm.matches);
      };
    motion();
    if (rm && rm.addEventListener) rm.addEventListener('change', motion);
    const N = 512,
      noise = K.tex(N, N, 'rgba', { wrap: true, mips: 10 });
    const F = SmokeFluid.create(gl, X, { kit: K, noise }),
      heads = F.inst(24, 3),
      shells = F.inst(24, 4),
      heaves = F.inst(128, 2),
      soaps = F.inst(128, 2),
      figs = F.inst(192, 3),
      stars = F.inst(330, 2),
      hB = new Float32Array(24),
      hL = new Float32Array(18);
    let heaveT = null;
    const perf = { ms: 16.7, cpu: 0, gpu: null, frames: 0 },
      hist = new Float32Array(120);
    let hi = 0;
    const contacts = THEMES.map((t) => (t.p && t.p.contact) || 0.3),
      cLo = Math.min(...contacts);
    const q = {
      mode: 'auto',
      gov: governor(soft ? 0 : /apple gpu|adreno|mali/i.test(gpu) ? 2 : 3),
      force: opts.tier == null ? null : opts.tier,
      cellsAt: -1e9,
      cells: 0,
    };
    let ready = false,
      dead = false,
      T = null,
      view = null,
      clearRect = null,
      alpha = 0,
      frames = 0,
      fade = 1,
      fadeTo = 1,
      warm = 0,
      day = 0,
      dayTo = 0,
      still = false,
      shown = false,
      now = 0,
      light = 0;

    function boot(force) {
      if (ready) return true;
      if (!force && !K.ready()) return false;
      for (const o of K.progs) K.open(o);
      if (K.errs.length) {
        dead = true;
        fail(K.errs.join('\n'));
        return false;
      }
      const u = K.use(P.noise, noise, {});
      gl.disable(gl.BLEND);
      gl.uniform1f(u.uSize, N);
      K.go();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, noise.t);
      gl.generateMipmap(gl.TEXTURE_2D);
      ready = true;
      size();
      if (opts.onReady) opts.onReady();
      return true;
    }
    const tier = () =>
      TIERS[
        q.force != null
          ? q.force
          : q.mode === 'ultra'
            ? 5
            : q.mode === 'high'
              ? 3
              : q.mode === 'low'
                ? 0
                : q.gov.tier
      ];

    /* sizes. The canvas has its own size, the picture of the smoke plane may be smaller; world units keep the visible area at 4 */
    function size() {
      const b = canvas.getBoundingClientRect(),
        dpr = Math.min(2, window.devicePixelRatio || 1),
        w0 = Math.max(2, b.width * dpr),
        h0 = Math.max(2, b.height * dpr),
        k = Math.min(1, Math.sqrt(SHARP / (w0 * h0))),
        W = Math.max(16, Math.round(w0 * k)),
        Hh = Math.max(16, Math.round(h0 * k)),
        t = tier();
      if (canvas.width !== W || canvas.height !== Hh) {
        canvas.width = W;
        canvas.height = Hh;
      }
      const r = clearRect || { x: 0, y: 0, w: b.width || 1, h: b.height || 1 },
        fx = r.x / (b.width || 1),
        fy = r.y / (b.height || 1),
        fw = r.w / (b.width || 1),
        fh = r.h / (b.height || 1);
      const asp = (W * fw) / (Hh * fh),
        rw = 2 * Math.sqrt(asp),
        rh = 2 / Math.sqrt(asp),
        vw = rw / fw,
        vh = rh / fh,
        x0 = -rw / 2 - fx * vw,
        below = (1 - fy - fh) * vh,
        c = sim.params.contact || 0.3;
      view = {
        x: x0,
        y: -below - c * rh,
        w: vw,
        h: vh,
        rw,
        rh,
        px: vh / Hh,
        key: W + 'x' + Hh + ':' + [fx, fy, fw, fh].map((v) => v.toFixed(4)),
      };
      if (
        Math.abs((sim.half ? sim.half[0] : 0) - rw / 2) +
          Math.abs((sim.half ? sim.half[1] : 0) - (1 - c) * rh) >
        0.002
      )
        sim.resize(rw / 2, (1 - c) * rh, -c * rh);
      sim.span(x0, x0 + vw);
      const kp = Math.min(1, Math.sqrt(t.px / (W * Hh))),
        pw = Math.max(16, Math.round(W * kp)),
        ph = Math.max(16, Math.round(Hh * kp));
      /* the smoke grid follows the tier rarely, and never in slow motion */
      let cells = Math.min(opts.cells || t.cells, pw * ph) * 1.25;
      if (
        q.cells &&
        T &&
        T.key === view.key &&
        cells !== q.cells &&
        !(now - q.cellsAt > 30 && (sim.tempo || 1) > 0.7) &&
        q.mode === 'auto' &&
        !still
      )
        cells = q.cells;
      if (cells !== q.cells) {
        q.cellsAt = now;
        q.cells = cells;
      }
      const top = (1 - cLo) * rh + fy * vh,
        dom = { x: x0 - vw * 0.06, w: vw * 1.12, y: 0, h: top + 0.08 * vh, view };
      F.layout(dom, cells);
      if (
        T &&
        T.pw === pw &&
        T.ph === ph &&
        T.mx === F.g.mx &&
        T.my === F.g.my &&
        T.nb === t.bloom
      ) {
        T.key = view.key;
        return;
      }
      if (T) K.free([T.plane, T.ext, T.b1, T.b2, T.light, ...T.bl, ...T.up]);
      const { mx, my } = F.g,
        hf = (v, n) => Math.max(4, Math.ceil(v / n));
      T = {
        key: view.key,
        pw,
        ph,
        mx,
        my,
        nb: t.bloom,
        plane: K.tex(pw, ph, 'rgba'),
        ext: K.tex(mx >> 1, my >> 1, 'rgba'),
        b1: K.two(mx >> 2, my >> 2, 'rgba'),
        b2: K.two(mx >> 3, my >> 3, 'rgba'),
        light: K.tex(mx >> 1, my >> 1, 'rgba'),
        bl: [],
        up: [],
      };
      for (let i = 0; i < t.bloom; i++) {
        T.bl.push(K.tex(hf(pw, 4 << i), hf(ph, 4 << i), 'rgba'));
        T.up.push(K.tex(hf(pw, 4 << i), hf(ph, 4 << i), 'rgba'));
      }
      if (!T.table) T.table = tables;
    }
    const tables = K.two(64, 1024, 'r', { near: false });

    const look = {};
    const uL = new Float32Array(32),
      uF = new Float32Array(32),
      uC = new Float32Array(32),
      uBm = new Float32Array(16),
      DAWN = {
        skyTop: [0.3, 0.38, 0.5],
        skyLow: [0.62, 0.56, 0.54],
        water: [0.16, 0.21, 0.25],
        ambient: [0.42, 0.44, 0.5],
      };
    const lerp3 = (a, b, t) => [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];

    function draw() {
      if (dead || !boot(true)) return;
      size();
      const fr = sim.frame(alpha),
        p = fr.params,
        z = SmokeFluid.params(p, look),
        G = F.g,
        t = tier(),
        D = G.dom,
        d3 = [D[0], D[1], D[2], D[3]],
        back = -alpha * H,
        air = (u) => {
          gl.uniform2f(u.uN, G.nx, G.ny);
          gl.uniform1f(u.uK, F.k);
          gl.uniform1f(u.uC, G.c);
          gl.uniform4f(u.uDom, ...d3);
        },
        R = (u, x) => gl.uniform2f(u.uR, 1 / x.w, 1 / x.h),
        V4 = (u) => gl.uniform4f(u, view.x, view.y, view.w, view.h);
      gl.disable(gl.BLEND);
      let u;
      frames++;
      F.slopes(alpha);

      /* how much smoke is where, at three scales */
      u = K.use(P.ext, T.ext, { uT: G.smoke[0] });
      R(u, T.ext);
      gl.uniform2f(u.uQ, 1 / G.mx, 1 / G.my);
      gl.uniform1f(u.uLy, z.layered);
      gl.uniformMatrix3fv(u.uMx, false, z.matrix);
      K.go();
      shells.n = 0;
      for (const b of fr.bubbles || []) {
        if (shells.n >= 24) break;
        const w = b.wobble || [0, 0, 0, 0];
        shells.d.set(
          [
            b.x,
            b.y,
            b.r,
            b.fill,
            b.colour[0],
            b.colour[1],
            b.colour[2],
            (b.id * 0.6180339) % 1,
            w[0],
            w[1],
            w[2],
            w[3],
            b.turn,
            b.thin,
            b.dome,
            0,
          ],
          shells.n++ * 16,
        );
      }
      if (shells.n) {
        F.send(shells);
        u = K.use(P.shade, T.ext, { uNoise: noise });
        gl.uniform4f(u.uView, ...d3);
        gl.uniform1f(u.uK, 0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        F.drawInst(shells);
        gl.disable(gl.BLEND);
      }
      const blur = (from, to, s) => {
        const u = K.use(P.blur, to, { uT: from });
        R(u, to);
        gl.uniform2f(u.uQ, s / from.w, s / from.h);
        K.go();
      };
      blur(T.ext, T.b1[0], 1);
      blur(T.b1[0], T.b2[1], 1);
      blur(T.b2[1], T.b2[0], 1.5);

      /* one table of shadows per light */
      const L =
          fr.lights.length > t.lights
            ? [...fr.lights].sort((a, b) => b.power - a.power).slice(0, t.lights)
            : fr.lights,
        nl = L.length,
        sg = 5.5 * z.ext,
        x0 = D[0],
        y0 = D[1],
        x1 = D[0] + D[2],
        y1 = D[1] + D[3];
      for (let i = 0; i < nl; i++) {
        const l = L[i],
          o = i * 4,
          out = Math.hypot(l.x, l.y - 0.4) > 2.4 && (l.x < x0 || l.x > x1 || l.y < y0 || l.y > y1);
        uL.set([l.x, l.y, l.z, l.power * 2.5], o);
        uC.set([l.colour[0], l.colour[1], l.colour[2], l.shadow == null ? 1 : l.shadow], o);
        const cone = l.cone > 0 ? Math.max(l.cone, 0.01) : 0,
          soft = cone ? clamp(l.soft == null ? cone * 0.5 : l.soft, 0.01, 2 * cone) : 0;
        uBm[i * 2] = cone;
        uBm[i * 2 + 1] = soft;
        if (cone) {
          const far = Math.max(
              ...[
                [x0, y0],
                [x1, y0],
                [x0, y1],
                [x1, y1],
              ].map((c) => Math.hypot(c[0] - l.x, c[1] - l.y)),
            ),
            near = Math.hypot(Math.max(x0 - l.x, 0, l.x - x1), Math.max(y0 - l.y, 0, l.y - y1)),
            w = Math.min(cone + soft / 2, Math.PI);
          uF.set([l.dir - w, 2 * w, near, far - near], o);
        } else if (!out) {
          const far = Math.max(
            ...[
              [x0, y0],
              [x1, y0],
              [x0, y1],
              [x1, y1],
            ].map((c) => Math.hypot(c[0] - l.x, c[1] - l.y)),
          );
          uF.set([0, PI2, 0, far], o);
        } else {
          const mid = Math.atan2((y0 + y1) / 2 - l.y, (x0 + x1) / 2 - l.x);
          let a = 9,
            b = -9,
            near = 1e9,
            far = 0;
          for (const c of [
            [x0, y0],
            [x1, y0],
            [x0, y1],
            [x1, y1],
          ]) {
            let g = Math.atan2(c[1] - l.y, c[0] - l.x) - mid;
            g -= PI2 * Math.round(g / PI2);
            a = Math.min(a, g);
            b = Math.max(b, g);
            far = Math.max(far, Math.hypot(c[0] - l.x, c[1] - l.y));
          }
          near = Math.hypot(Math.max(x0 - l.x, 0, l.x - x1), Math.max(y0 - l.y, 0, l.y - y1));
          uF.set([mid + a - 0.02, b - a + 0.04, Math.max(near, 1e-3), far - near], o);
        }
      }
      if (nl) {
        u = K.use(P.fill, tables[0], { uB: T.b1[0], uB2: T.b2[0] });
        gl.uniform4fv(u.uL, uL);
        gl.uniform4fv(u.uF, uF);
        gl.uniform4f(u.uDom, ...d3);
        gl.uniform2f(u.uP, sg, 1.6);
        gl.uniform1i(u.uNL, nl);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, 0, 64, nl * 128);
        K.go();
        for (let s = 1; s < 64; s *= 2) {
          u = K.use(P.sum, tables[1], { uT: tables[0] });
          gl.uniform1i(u.uS, s);
          K.go();
          tables.reverse();
        }
        gl.disable(gl.SCISSOR_TEST);
      }
      const amb = lerp3(p.ambient, p.dayAmb || DAWN.ambient, day);
      u = K.use(P.light, T.light, {
        uB: T.b1[0],
        uB2: T.b2[0],
        uLT: tables[0],
        uGl: T.up[Math.min(1, T.nb - 1)],
      });
      R(u, T.light);
      gl.uniform4f(u.uDom, ...d3);
      V4(u.uView);
      gl.uniform4fv(u.uL, uL);
      gl.uniform4fv(u.uF, uF);
      gl.uniform4fv(u.uLc, uC);
      gl.uniform2fv(u.uBm, uBm);
      gl.uniform1i(u.uNL, nl);
      gl.uniform4f(u.uA, amb[0], amb[1], amb[2], p.rim);
      gl.uniform1f(u.uFace, z.face * 1.6);
      gl.uniform1f(u.uSh, p.shade);
      gl.uniform1f(u.uGk, frames > 1 ? 0.35 : 0);
      K.go();

      /* the smoke plane */
      const echo = z.layered > 0,
        a = F.wA,
        b = F.wB;
      u = K.use(echo ? P.plane3 : P.plane, T.plane, {
        uV: G.air,
        uS: G.smoke[0],
        uE: T.light,
        uDt: G.det[0],
        uHt: G.heat[0],
        uNoise: noise,
        uB1: T.b1[0],
        uB2: T.b2[0],
      });
      air(u);
      V4(u.uView);
      gl.uniform2f(u.uRes, T.pw, T.ph);
      gl.uniform2f(u.uM, G.mx, G.my);
      gl.uniform2f(u.uWt, a, b);
      gl.uniform1f(u.uB, back);
      gl.uniform4f(u.uP, p.detail, z.ext, z.deepen, t.oct);
      if (u.uBi) gl.uniform1f(u.uBi, z.billow);
      if (u.uFo) gl.uniform1f(u.uFo, p.fold || 0);
      if (u.uDe) gl.uniform1f(u.uDe, z.define);
      gl.uniform3fv(u.uHot, z.hot);
      gl.uniform4f(u.uQ, z.layered, p.haze * (1 + day * 1.5), day, z.veil);
      gl.uniform3fv(u.uLay, F.lag || [F.k, F.k, F.k]);
      for (let i = 0; i < 3; i++)
        gl.uniform3f(u['uL' + i], z.matrix[i * 3], z.matrix[i * 3 + 1], z.matrix[i * 3 + 2]);
      K.go();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      heads.n = 0;
      for (const e of fr.emitters) {
        if (e.visible <= 0.01 || heads.n >= 24 || e.kind === 3) continue;
        const o = heads.n++ * 12;
        heads.d.set(
          [e.x, e.y, e.r, e.visible, e.colour[0], e.colour[1], e.colour[2], e.glow, e.kind || 0],
          o,
        );
      }
      if (heads.n) {
        F.send(heads);
        u = K.use(P.body, T.plane, { uB: T.b1[0] });
        V4(u.uView);
        gl.uniform4f(u.uDom, ...d3);
        F.drawInst(heads);
      }
      const fg = fr.figs;
      if (fg && fg.n) {
        figs.n = fg.n;
        figs.d.set(fg.d.subarray(0, fg.n * 12));
        F.send(figs);
        u = K.use(P.fig, T.plane, {});
        V4(u.uView);
        gl.uniform1f(u.uDay, day);
        F.drawInst(figs);
      }
      if (shells.n) {
        let k = null;
        for (const l of L) if (!k || l.power > k.power) k = l;
        const m = k ? k.power * 2.2 : 0;
        u = K.use(P.bubble, T.plane, { uE: T.light, uNoise: noise });
        V4(u.uView);
        gl.uniform4f(u.uDom, ...d3);
        gl.uniform4f(u.uP, z.ext, z.deepen, F.t, view.h / T.ph);
        gl.uniform4f(u.uLt, k ? k.x : 0, k ? k.y : 1, k ? k.z : 1, 0);
        gl.uniform3f(u.uLc, ...(k ? k.colour.map((v) => v * m) : [0, 0, 0]));
        gl.uniform3f(u.uSky, ...lerp3(p.skyLow, DAWN.skyLow, day).map((v, i) => v * 2 + amb[i]));
        F.drawInst(shells);
      }
      const sp = F.sparks();
      if (sp) {
        u = K.use(P.spk, T.plane, { uB: T.b1[0], uE: T.light });
        V4(u.uView);
        gl.uniform4fv(u.uL, uL);
        gl.uniform4fv(u.uLc, uC);
        gl.uniform1i(u.uNL, nl);
        gl.uniform3f(u.uAm, ...amb);
        gl.uniform3f(
          u.uSk,
          ...lerp3(p.skyLow, DAWN.skyLow, day).map((v, i) => v * 2 + p.skyGlow[i]),
        );
        gl.uniform4f(u.uDom, ...d3);
        gl.uniform1f(u.uHide, p.hide || 0);
        gl.uniform1f(u.uDay, day);
        gl.uniform3f(u.uP, back, (sim.tempo || 1) * H * 2, view.h / T.ph);
        gl.bindVertexArray(sp.v);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, sp.n);
        K.passes++;
      }
      const gr = F.dust();
      if (gr) {
        u = K.use(P.grain, T.plane, {});
        V4(u.uView);
        gl.uniform1f(u.uDay, day);
        gl.uniform3f(u.uP, back, view.h / T.ph, fr.twinkle);
        gl.bindVertexArray(gr.v);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, gr.n);
        K.passes++;
      }
      /* only where nothing stands in front of them; in the water they are seen like everything else in this picture */
      const sk = fr.stars;
      if (sk && sk.n) {
        stars.n = sk.n;
        stars.d.set(sk.d.subarray(0, sk.n * 8));
        F.send(stars);
        u = K.use(P.star, T.plane, { uPl: T.b1[0], uNoise: noise });
        gl.uniform1f(u.uMir, 0);
        V4(u.uView);
        gl.uniform4f(u.uS, sk.hw, sk.top, view.h / T.ph, F.t + alpha * H);
        gl.uniform4f(u.uM, sk.x, sk.y, sk.twinkle, sk.level);
        gl.uniform1f(u.uDay, day);
        gl.blendFuncSeparate(gl.ONE_MINUS_DST_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
        F.drawInst(stars);
      }
      gl.disable(gl.BLEND);

      /* the wide glow */
      for (let i = 0; i < T.nb; i++) {
        const s = i ? T.bl[i - 1] : T.plane;
        u = K.use(P.down, T.bl[i], { uT: s });
        R(u, T.bl[i]);
        gl.uniform2f(u.uQ, (i ? 0.75 : 1) / s.w, (i ? 0.75 : 1) / s.h);
        K.go();
      }
      let last = T.bl[T.nb - 1];
      for (let i = T.nb - 2; i >= 0; i--) {
        u = K.use(P.wide, T.up[i], { uT: last, uP: T.bl[i] });
        R(u, T.up[i]);
        gl.uniform2f(u.uQ, 1 / last.w, 1 / last.h);
        gl.uniform1f(u.uA, 0.62);
        K.go();
        last = T.up[i];
      }

      /* boiling water: its lumps from above. Without any of them no pass and no work in the last one */
      const hv = fr.heave,
        boils = hv && hv.n > 0,
        hx = view.x - 0.1,
        hw = view.w + 0.2,
        hz = -0.23,
        hd = 0.62;
      if (boils || !heaveT) {
        const nw = boils ? Math.min(1024, Math.ceil(hw / 0.0045)) : 4,
          nh = boils ? 160 : 4;
        if (!heaveT || (boils && (heaveT[0].w !== nw || heaveT[0].h !== nh))) {
          if (heaveT) K.free(heaveT);
          heaveT = K.two(nw, nh, 'rgba');
        }
        if (boils) {
          K.clear(heaveT[0]);
          heaves.n = soaps.n = 0;
          for (let i = 0; i < hv.n; i++) {
            const l = hv.d[i * 8 + 6] > 0 ? soaps : heaves;
            l.d.set(hv.d.subarray(i * 8, i * 8 + 8), l.n++ * 8);
          }
          F.send(heaves);
          F.send(soaps);
          u = K.use(P.heave, heaveT[0], {});
          gl.uniform4f(u.uHr, hx, hz, hw, hd);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          F.drawInst(heaves);
          gl.disable(gl.BLEND);
          u = K.use(P.heap, heaveT[1], { uHe: heaveT[0], uNoise: noise });
          gl.uniform4f(u.uHr, hx, hz, hw, hd);
          gl.uniform1f(u.uTm, F.t + alpha * H);
          K.go();
        }
      }

      /* everything together, on the canvas */
      const w = lerp3(p.water, DAWN.water, day),
        st = lerp3(p.skyTop, DAWN.skyTop, day),
        sl = lerp3(p.skyLow, DAWN.skyLow, day),
        gc = p.skyGlow;
      u = K.use(P.final, null, {
        uPl: T.plane,
        uBl: last,
        uSl: G.slope,
        uNoise: noise,
        uHe: heaveT[1],
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      V4(u.uView);
      gl.uniform4fv(u.uG, G.wr);
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform4f(u.uCam, (p.eye || 0.16) * view.rh, 1.4 * view.rh, 0, view.rh);
      gl.uniform4f(u.uK, p.mirror, Math.max(0.01, p.see), fr.slope == null ? 1 : fr.slope, p.swell);
      gl.uniform4f(u.uM, p.bloom, p.exposure * fr.gain * fade, day, 0);
      gl.uniform1f(u.uHn, boils ? 1 : 0);
      if (boils) {
        hB.fill(-99);
        hL.fill(0);
        hv.pots.forEach((b, i) => {
          hB.set([b.x, b.w * 1.2 + 0.09 + 0.08 * Math.abs(b.x), b.w, 0], i * 4);
          hL.set(b.glow, i * 3);
        });
        gl.uniform4f(u.uHr, hx, hz, hw, hd);
        gl.uniform4fv(u.uHb, hB);
        gl.uniform3fv(u.uHl, hL);
        gl.uniform3f(u.uHa, ...amb);
      }
      /* path: the two strongest lights in the picture throw one on the water. A light that goes under takes its path along */
      {
        const own =
            p.path > 0
              ? fr.lights
                  .filter(
                    (l) => l.y > -0.02 && l.y < view.h && Math.abs(l.x) < view.w && !(l.cone > 0),
                  )
                  .sort((a, b) => b.power - a.power)
                  .slice(0, 2)
              : [],
          at = new Float32Array(8),
          col = new Float32Array(6);
        own.forEach((l, i) => {
          at.set(
            [
              l.x,
              Math.max(l.y, 0.004),
              0.11,
              p.path * l.power * Math.min(1, Math.max(0, (l.y + 0.02) / 0.05)),
            ],
            i * 4,
          );
          col.set([l.colour[0], l.colour[1], l.colour[2]], i * 3);
        });
        gl.uniform4fv(u.uPa, at);
        gl.uniform3fv(u.uPc, col);
      }
      gl.uniform4f(
        u.uGlow,
        (p.glowX * view.rw) / 2,
        (p.eye || 0.16) * view.rh,
        p.glowW || 1,
        1 - day,
      );
      gl.uniform3fv(u.uGc, gc);
      gl.uniform3fv(u.uTop, st);
      gl.uniform3fv(u.uLow, sl);
      gl.uniform3fv(u.uWat, w);
      gl.uniform1f(u.uTm, F.t + alpha * H);
      gl.uniform1f(u.uFr, still ? 0 : frames);
      K.go();
      if (sk && sk.n) {
        u = K.use(P.star, null, { uPl: T.plane, uNoise: noise });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        V4(u.uView);
        gl.uniform1f(u.uMir, (p.eye || 0.16) * view.rh);
        gl.uniform4f(u.uS, sk.hw, sk.top, view.h / canvas.height, F.t + alpha * H);
        gl.uniform4f(u.uM, sk.x, sk.y, sk.twinkle, sk.level * p.exposure * fr.gain * fade);
        gl.uniform1f(u.uDay, day);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        F.drawInst(stars);
        gl.disable(gl.BLEND);
      }
      if (boils && soaps.n) {
        u = K.use(P.soap, null, { uHe: heaveT[1], uBl: last });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        V4(u.uView);
        gl.uniform4f(u.uHr, hx, hz, hw, hd);
        gl.uniform4f(u.uCam, (p.eye || 0.16) * view.rh, 1.4 * view.rh, 0, view.rh);
        gl.uniform3f(u.uHa, ...amb);
        gl.uniform1f(u.uK, p.exposure * fr.gain * fade);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        F.drawInst(soaps);
        gl.disable(gl.BLEND);
      }
      gl.bindVertexArray(null);
    }

    /* a small copy of the picture for the flash limiter, read back late so that nothing waits for it */
    const GW = 64,
      GH = 36,
      small = [
        [320, 180],
        [GW, GH],
      ].map(([w, h]) => {
        const t = gl.createTexture(),
          f = gl.createFramebuffer();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        return { t, f, w, h };
      });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const pbo = gl.createBuffer(),
      gpx = new Uint8Array(GW * GH * 4),
      cells = new Float32Array(144),
      lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, gpx.length, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    let sync = null,
      gAt = -1;
    function judge() {
      for (let c = 0; c < 144; c++) {
        const a = (c % 16) * 4,
          b = ((c / 16) | 0) * 4;
        let s = 0;
        for (let y = 0; y < 4; y++)
          for (let x = 0; x < 4; x++) {
            const o = ((b + y) * GW + a + x) * 4;
            s += 0.2126 * lin[gpx[o]] + 0.7152 * lin[gpx[o + 1]] + 0.0722 * lin[gpx[o + 2]];
          }
        cells[c] = s / 16;
      }
      return sim.flash ? sim.flash(cells, gAt) : 0;
    }
    /* fetching the copy waits for everything the GPU has been given so far, even when the copy itself is long done. So the loop looks between the
       pictures for a moment when the GPU has nothing left to do (tail: a mark behind the newest picture) and fetches it then; if there is none for three pictures, first thing in a frame */
    let tail = null,
      look2 = 0,
      late = 0;
    const done = (s) => gl.getSyncParameter(s, gl.SYNC_STATUS) === gl.SIGNALED;
    function idle() {
      look2 = 0;
      if (dead || !sync) return;
      if (tail && done(tail)) collect();
      else if (performance.now() - last < 40) look2 = setTimeout(idle, 2);
    }
    function mark() {
      if (!sync) return;
      if (tail) gl.deleteSync(tail);
      tail = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!look2) look2 = setTimeout(idle, 4);
    }
    function collect() {
      if (!sync) return true;
      if (!done(sync)) return false;
      late = 0;
      gl.deleteSync(sync);
      sync = null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, gpx);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      judge();
      return true;
    }
    function guard(wait) {
      if (!wait && !sim.guarded) return 0;
      if (sync && (!wait || !collect())) return 0;
      if (!wait && now - gAt < 0.045) return 0;
      gAt = now;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small[0].f);
      gl.blitFramebuffer(
        0,
        0,
        canvas.width,
        canvas.height,
        0,
        0,
        320,
        180,
        gl.COLOR_BUFFER_BIT,
        gl.LINEAR,
      );
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, small[0].f);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small[1].f);
      gl.blitFramebuffer(0, 0, 320, 180, 0, 0, GW, GH, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, small[1].f);
      let r = 0;
      if (wait) {
        gl.readPixels(0, 0, GW, GH, gl.RGBA, gl.UNSIGNED_BYTE, gpx);
        r = judge();
      } else {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, gpx.length, gl.STREAM_READ);
        gl.readPixels(0, 0, GW, GH, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return r;
    }

    function tick(dt) {
      now += dt;
      const a = sim.advance(dt),
        n = a.steps;
      alpha = a.alpha;
      for (let i = 0; i < n; i++) {
        const s = sim.step(i);
        F.step(s);
      }
      day += clamp(dayTo - day, -dt / 0.8, dt / 0.8);
    }

    /* ---- the loop ---- */
    let raf = 0,
      last = 0,
      qs = [],
      fast = 0,
      odd = false,
      lastRaf = 0;
    function frame(ts) {
      raf = 0;
      if (dead) return;
      raf = requestAnimationFrame(frame);
      if (!boot(false)) return;
      /* above 90 Hz, draw every second frame */
      const gap = ts - lastRaf;
      lastRaf = ts;
      if (gap > 0 && gap < 100) fast = clamp(fast + (gap < 10.6 ? 1 : -1), 0, 60);
      if (fast > 30 && (odd = !odd)) return;
      const raw = ts - last;
      if (raw <= 0) return;
      last = ts;
      const dt = Math.min(raw, 70) / 1000;
      if (raw < 500) {
        hist[hi++ % 120] = raw;
        perf.ms += (raw - perf.ms) * 0.06;
        perf.frames++;
      }
      /* a picture that is to stand still: an early state is shown once and stays, nothing moves until the finished one is ready. Meanwhile nothing is drawn */
      if (still && warm > 0) {
        for (let i = 0; i < 4 && warm > 0; i++, warm--) tick(H);
        const early = !shown && warm <= 360;
        if (warm > 0 && !early) return;
        shown = true;
        fade = fadeTo = 1;
        q.gov.settle();
        frames = 0;
        /* the smoke is also lit by the glow of the picture before: begin without that of an older scene */
        for (let i = 0; i < 3; i++) draw();
        if (opts.onStill) opts.onStill(!warm);
        return;
      }
      const c0 = performance.now();
      let qa = null;
      if (sync && ++late > 3) collect();
      if (tq) {
        while (qs.length && gl.getQueryParameter(qs[0], gl.QUERY_RESULT_AVAILABLE)) {
          const x = qs.shift();
          if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) {
            const m = gl.getQueryParameter(x, gl.QUERY_RESULT) / 1e6;
            perf.gpu = perf.gpu == null ? m : perf.gpu * 0.9 + m * 0.1;
          }
          gl.deleteQuery(x);
        }
        if (qs.length < 4) {
          qa = gl.createQuery();
          gl.beginQuery(tq.TIME_ELAPSED_EXT, qa);
        }
      }
      if (warm > 0) {
        for (let i = 0; i < 4 && warm > 0; i++, warm--) tick(H);
        fade = 0;
        if (!warm) {
          fadeTo = 1;
          q.gov.settle();
          if (still) fade = 1;
        }
      } else if (!still) tick(dt);
      fade = clamp(fade + clamp(fadeTo - fade, -dt / 0.6, dt / 1.2), 0, 1);
      K.passes = 0;
      draw();
      perf.passes = K.passes;
      guard(false);
      mark();
      if (qa) {
        gl.endQuery(tq.TIME_ELAPSED_EXT);
        qs.push(qa);
      }
      if (opts.onFrame) opts.onFrame(dt);
      perf.cpu += (performance.now() - c0 - perf.cpu) * 0.06;
      if (q.mode === 'auto' && !soft && !warm && !still) {
        const px = canvas.width * canvas.height;
        let top = TIERS.findIndex((t) => t.px >= px);
        q.gov.top = top < 0 ? TIERS.length - 1 : Math.max(top, 3);
        q.gov.feed(raw, perf.gpu);
        if (sim.maxSteps != null) sim.maxSteps = q.gov.held ? 4 : 2;
      }
      if (still && !warm && fade >= 1 && day === dayTo) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }
    const wake = () => {
        if (document.hidden) sim.cancel();
        last = performance.now();
        if (!raf && !dead && api.running && !document.hidden) raf = requestAnimationFrame(frame);
      },
      lost = (e) => {
        e.preventDefault();
        dead = true;
        cancelAnimationFrame(raf);
        raf = 0;
        if (opts.onLost) opts.onLost();
      };
    document.addEventListener('visibilitychange', wake);
    canvas.addEventListener('webglcontextlost', lost);
    /* 22 CSS pixels, half a fingertip, in world units */
    const reach = () =>
      view ? (22 * view.w) / Math.max(1, canvas.getBoundingClientRect().width) : 0.05;
    const pre = (s) => {
      warm = Math.round(s * 60);
      fade = 0;
      fadeTo = 0;
      shown = false;
    };
    const api = {
      gl,
      sim,
      perf,
      q,
      gpu,
      soft,
      kit: K,
      fluid: F,
      running: false,
      draw,
      guard,
      targets: () => T,
      start() {
        api.running = true;
        wake();
      },
      stop() {
        api.running = false;
        cancelAnimationFrame(raf);
        raf = 0;
      },
      theme(id) {
        sim.setTheme(id);
        q.gov.settle(true);
        if (still) {
          pre(8);
          wake();
        }
      },
      play(k) {
        return sim.play(k);
      },
      /* in client pixels. press() on the way down: a theme may take the gesture (then move, release or cancel), else null and tap and stir do as ever */
      tap(x, y) {
        const p = api.world(x, y);
        return sim.tap(p[0], p[1], reach());
      },
      press(x, y) {
        const p = api.world(x, y);
        return still ? null : sim.press(p[0], p[1], reach());
      },
      move(x, y) {
        const p = api.world(x, y);
        return sim.move(p[0], p[1]);
      },
      release: () => sim.release(),
      cancel: () => sim.cancel(),
      hover(x, y) {
        const p = api.world(x, y);
        return still ? '' : sim.hover(p[0], p[1], reach());
      },
      stir(x, y, vx, vy) {
        const p = api.world(x, y),
          k = view ? view.w / Math.max(1, canvas.getBoundingClientRect().width) : 0.002;
        return sim.stir(p[0], p[1], vx * k, -vy * k);
      },
      light(v, at) {
        dayTo = v ? 1 : 0;
        if (at) day = dayTo;
        wake();
      },
      /* a finished picture that stands: a scene is prepared, shown, and the loop stops */
      still(v) {
        if (still === !!v) return;
        still = !!v;
        if (still) pre(8);
        wake();
      },
      setQuality(m) {
        q.mode = m;
        q.gov = governor(q.gov.home);
        q.cellsAt = -1e9;
        wake();
      },
      setClearRect(r) {
        clearRect = r || null;
        wake();
      },
      /* a new scene. Shown with smoke already in the air: some seconds are run in slices behind a fade, unless the caller steps by hand */
      reset(id, seed) {
        boot(true);
        if (dead) return;
        size();
        sim.reset(id || sim.theme.id, seed == null ? (Math.random() * 1e9) | 0 : seed);
        size();
        F.clear();
        alpha = 0;
        now = 0;
        q.cellsAt = -1e9;
        if (opts.manual) {
          fade = fadeTo = 1;
          warm = 0;
        } else pre(still ? 8 : 5);
        wake();
      },
      adv(s) {
        boot(true);
        if (dead) return;
        size();
        for (let i = 0, n = Math.round(s * 60); i < n; i++) tick(H);
      },
      world(cx, cy) {
        const r = canvas.getBoundingClientRect();
        return view
          ? [
              view.x + ((cx - r.left) / r.width) * view.w,
              view.y + (1 - (cy - r.top) / r.height) * view.h,
            ]
          : [0, 0];
      },
      res: () => [canvas.width, canvas.height],
      info: () => ({
        plane: T && [T.pw, T.ph],
        smoke: F.g && [F.g.mx, F.g.my],
        air: F.g && [F.g.nx, F.g.ny],
        waves: F.g && [F.g.wx, F.g.wz],
        mb: K.bytes / 1e6,
        tier: q.gov.tier,
        held: q.gov.held,
      }),
      p95() {
        const n = Math.min(hi, 120);
        return n ? Array.from(hist.subarray(0, n)).sort((a, b) => a - b)[Math.floor(n * 0.95)] : 0;
      },
      shot() {
        const w = canvas.width,
          h = canvas.height,
          d = new Uint8Array(w * h * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d);
        return { width: w, height: h, data: d };
      },
      destroy() {
        dead = true;
        api.running = false;
        cancelAnimationFrame(raf);
        document.removeEventListener('visibilitychange', wake);
        if (rm && rm.removeEventListener) rm.removeEventListener('change', motion);
        canvas.removeEventListener('webglcontextlost', lost);
        const l = gl.getExtension('WEBGL_lose_context');
        if (l) l.loseContext();
      },
    };
    if (opts.theme) sim.reset(opts.theme, opts.seed || 1);
    if (!opts.manual) pre(5);
    return api;
  }
  window.SmokeEngine = { create, governor, TIERS };
})();
