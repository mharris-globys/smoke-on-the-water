/* The flow and everything it carries: air, smoke, heat, carried detail, ripples, sparks. State and passes; no lighting here.
   One step is always 1/60 s of simulated time. Quality only changes the smoke grid, never the motion. */
(function () {
  const H = 1 / 60,
    LAYERS = 32,
    AIR = 40000,
    WATER = 57344,
    SPARKS = 2048,
    DUST = 8192,
    FLUX = 48,
    MAXSRC = 32,
    THREADS = 600,
    FAST = 0.26;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x)),
    four = (x) => Math.max(4, Math.round(x / 4) * 4),
    up4 = (x) => Math.max(4, Math.ceil(x / 4) * 4);

  /* programs, targets and the few GL calls every pass repeats. Shared with the engine */
  function kit(gl) {
    const f32 = gl.getExtension('EXT_color_buffer_float'),
      f16 = f32 || gl.getExtension('EXT_color_buffer_half_float'),
      kp = gl.getExtension('KHR_parallel_shader_compile');
    const K = { gl, f32: !!f32, f16: !!f16, progs: [], errs: [], passes: 0, bytes: 0 };
    const va = gl.createVertexArray();
    K.empty = va;
    /* start building; nothing waits for the driver until ready() or the first use */
    K.prog = (vs, fs, out) => {
      const p = gl.createProgram(),
        sh = [];
      for (const [t, s] of [
        [gl.VERTEX_SHADER, vs],
        [gl.FRAGMENT_SHADER, fs],
      ]) {
        const h = gl.createShader(t);
        gl.shaderSource(h, s);
        gl.compileShader(h);
        gl.attachShader(p, h);
        sh.push(h);
      }
      if (out) gl.transformFeedbackVaryings(p, out, gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(p);
      const o = { p, u: null, tex: null, sh };
      K.progs.push(o);
      return o;
    };
    K.ready = () =>
      !kp || K.progs.every((o) => o.u || gl.getProgramParameter(o.p, kp.COMPLETION_STATUS_KHR));
    K.open = (o) => {
      if (o.u) return o;
      o.u = {};
      o.tex = {};
      let unit = 0;
      if (!gl.getProgramParameter(o.p, gl.LINK_STATUS)) {
        K.errs.push(
          o.sh.map((h) => gl.getShaderInfoLog(h) || '').join('\n') +
            (gl.getProgramInfoLog(o.p) || ''),
        );
        return o;
      }
      gl.useProgram(o.p);
      const n = gl.getProgramParameter(o.p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const a = gl.getActiveUniform(o.p, i),
          k = a.name.replace('[0]', ''),
          l = gl.getUniformLocation(o.p, k);
        o.u[k] = l;
        if (a.type === gl.SAMPLER_2D || a.type === gl.SAMPLER_2D_ARRAY) {
          o.tex[k] = unit;
          gl.uniform1i(l, unit++);
        }
      }
      for (const h of o.sh) gl.deleteShader(h);
      return o;
    };
    const FMT = { r: [gl.R16F, 2], rg: [gl.RG16F, 4], rgba: [gl.RGBA16F, 8], r32: [gl.R32F, 4] };
    K.tex = (w, h, fmt, o) => {
      o = o || {};
      const t = gl.createTexture(),
        kind = o.layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D,
        lin = o.near ? gl.NEAREST : gl.LINEAR,
        wrap = o.wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(kind, t);
      if (o.layers) gl.texStorage3D(kind, 1, FMT[fmt][0], w, h, o.layers);
      else gl.texStorage2D(kind, o.mips || 1, FMT[fmt][0], w, h);
      gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, o.mips ? gl.LINEAR_MIPMAP_LINEAR : lin);
      gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, lin);
      gl.texParameteri(kind, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(kind, gl.TEXTURE_WRAP_T, wrap);
      K.bytes += w * h * FMT[fmt][1] * (o.layers || 1);
      const x = { t, w, h, kind, f: null, fs: null, size: w * h * FMT[fmt][1] * (o.layers || 1) };
      const fb = (i) => {
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        if (o.layers) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, i);
        else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        return f;
      };
      if (o.layers) x.fs = Array.from({ length: o.layers }, (_, i) => fb(i));
      else x.f = fb(0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return x;
    };
    K.two = (w, h, fmt, o) => [K.tex(w, h, fmt, o), K.tex(w, h, fmt, o)];
    K.free = (x) => {
      if (!x) return;
      if (Array.isArray(x)) return x.forEach(K.free);
      K.bytes -= x.size;
      gl.deleteTexture(x.t);
      if (x.f) gl.deleteFramebuffer(x.f);
      if (x.fs) x.fs.forEach((f) => gl.deleteFramebuffer(f));
    };
    /* aim at a target with a program and its textures; go() draws the full triangle */
    K.use = (o, to, tex, layer) => {
      K.open(o);
      gl.useProgram(o.p);
      if (to) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.fs ? to.fs[layer] : to.f);
        gl.viewport(0, 0, to.w, to.h);
      }
      for (const k in tex) {
        const u = o.tex[k];
        if (u === undefined) continue;
        const x = tex[k];
        gl.activeTexture(gl.TEXTURE0 + u);
        gl.bindTexture(x.kind, x.t);
      }
      return o.u;
    };
    K.go = () => {
      gl.bindVertexArray(va);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      K.passes++;
    };
    K.clear = (x) => {
      for (const f of x.fs || [x.f]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    };
    /* does this device draw into one and two channel half floats? */
    if (f16) {
      const ok = (fmt) => {
        const x = K.tex(4, 4, fmt);
        gl.bindFramebuffer(gl.FRAMEBUFFER, x.f);
        const r = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        K.free(x);
        return r;
      };
      if (!ok('rg')) FMT.rg = FMT.rgba;
      if (!ok('r')) FMT.r = FMT.rg;
      if (!f32 || !ok('r32')) FMT.r32 = FMT.r;
      if (!ok('rgba')) K.f16 = false;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    return K;
  }

  /* the parameters under the names the passes use, from the names in themes.js */
  const N3 = [0, 0, 0];
  function params(p, o) {
    const m = p.matrix || [1, 0, 0, 0, 1, 0, 0, 0, 1],
      d = p.delay || N3;
    o.lift = p.lift;
    o.weight = p.weight || 0;
    {
      const w = p.wind;
      o.wind = !w ? null : Array.isArray(w) ? w : [w.y, w.half, w.up, w.down, w.pull];
    }
    o.push = p.threadPush || 0;
    o.crisp = p.crisp || 0;
    o.billow = p.billow || 0;
    o.define = p.define || 0;
    o.fray = p.fray || 0;
    o.veil = p.veil == null ? 1 : p.veil || 0;
    o.confine = p.confine;
    o.curl = p.noise;
    o.drag = p.drag;
    o.life = p.life;
    o.cool = p.heatLife || 1.6;
    o.dust = p.dust > 0.01 ? p.dust : 0;
    o.tear = p.tear;
    o.detail = p.detail;
    o.delay = d;
    o.wander = p.wander || N3;
    o.lives = p.lives || [1, 1, 1];
    o.layered = Math.max(p.layered || 0, Math.min(1, Math.max(d[0], d[1], d[2]) / 0.2));
    o.embers = (p.smokeSparks || 0) / 170;
    o.emberColour = p.emberColour || [1, 0.45, 0.12];
    o.ext = p.ext || 3;
    o.matrix = m;
    o.deepen = p.deepen || 0;
    o.face = p.face == null ? 0.3 : p.face;
    o.hot = p.hot || N3;
    o.see = p.see;
    o.waveScale = p.waveScale || 1;
    o.ripple = p.ripple == null ? 1 : p.ripple;
    return o;
  }

  /* relaxation weights that clear every error between the two bounds as evenly as possible, ordered so that none grows on the way */
  function cheb(n, lo, hi) {
    const w = Array.from(
        { length: n },
        (_, k) =>
          1 / ((hi + lo) / 2 + ((hi - lo) / 2) * Math.cos((Math.PI * (2 * k + 1)) / (2 * n))),
      ),
      o = [];
    for (let a = 0, b = n - 1; a <= b; a++, b--) {
      o.push(w[a]);
      if (b !== a) o.push(w[b]);
    }
    return o;
  }

  function create(gl, X, opts) {
    const K = opts.kit,
      P = {},
      mk = (k, vs, fs, out) => {
        P[k] = K.prog(X[vs || 'VS_FULL'], X[fs], out);
      };
    for (const [k, f] of Object.entries({
      adv1: 'ADV1',
      adv2: 'ADV2',
      curl: 'CURL',
      force: 'FORCE',
      div: 'DIV',
      jac: 'JAC',
      res: 'RES',
      half: 'HALF',
      up: 'UP',
      proj: 'PROJ',
      heat: 'HEAT',
      det: 'DET',
      smoke: 'SMOKE',
      smoke3: 'SMOKE3',
      wave: 'WAVE',
      slope: 'SLOPE',
      copy: 'COPY',
      copyA: 'COPYA',
    }))
      mk(k, 0, 'FS_' + f);
    mk('srcV', 'VS_SRC', 'FS_SRCV');
    mk('srcH', 'VS_SRC', 'FS_SRCH');
    mk('srcS', 'VS_SRC', 'FS_SRCS');
    mk('drop', 'VS_DROP', 'FS_HAT');
    mk('flux', 'VS_FLUX', 'FS_HAT');
    mk('plop', 'VS_PLOP', 'FS_HAT');
    mk('spark', 'VS_SPARK', 'FS_NIL', ['tP', 'tQ', 'tC']);
    mk('dust', 'VS_DUST', 'FS_NIL', ['tP', 'tQ', 'tC']);
    mk('young', 'VS_THREAD', 'FS_YOUNG');
    if (X.FS_POP) mk('pop', 'VS_BUBBLE', 'FS_POP');
    mk('sink', 'VS_SINK', 'FS_SINK');
    mk('gone', 'VS_SINK', 'FS_GONE');
    mk('thread', 'VS_THREAD', 'FS_THREAD');
    mk('thrust', 'VS_THRUST', 'FS_THRUST');
    mk('mark', 0, 'FS_MARK');
    const F = {
      P,
      p: {},
      g: null,
      t: 0,
      n: 0,
      k: 0,
      c: FAST,
      wA: 1,
      wB: 1,
      sparksOn: 0,
      sparkHead: 0,
    };
    const noise = opts.noise,
      W2 = cheb(16, 0.012, 2),
      W1 = cheb(8, 0.12, 2),
      W0 = cheb(6, 0.35, 2);

    /* instance buffers */
    const inst = (n, sizes) => {
      const d = new Float32Array(n * sizes * 4),
        b = gl.createBuffer(),
        v = gl.createVertexArray();
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, d.byteLength, gl.DYNAMIC_DRAW);
      for (let i = 0; i < sizes; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, sizes * 16, i * 16);
        gl.vertexAttribDivisor(i, 1);
      }
      gl.bindVertexArray(null);
      return { d, b, v, n: 0, max: n, sizes };
    };
    const drawInst = (q) => {
      gl.bindVertexArray(q.v);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, q.n);
      K.passes++;
    };
    const send = (q) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, q.b);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, q.d, 0, q.n * q.sizes * 4);
    };
    F.inst = inst;
    F.send = send;
    F.drawInst = drawInst;
    const src = inst(MAXSRC, 4),
      drops = inst(64, 1),
      pops = inst(16, 4),
      sinks = inst(12, 1),
      active = [],
      held = new Map();
    /* threads come as one flat array, nine numbers each: x, y, px, py, r, rate, red, green, blue. It is handed on as it is */
    const thr = { b: gl.createBuffer(), v: gl.createVertexArray(), n: 0 };
    gl.bindVertexArray(thr.v);
    gl.bindBuffer(gl.ARRAY_BUFFER, thr.b);
    gl.bufferData(gl.ARRAY_BUFFER, THREADS * 36, gl.DYNAMIC_DRAW);
    for (const [i, n, o] of [
      [0, 4, 0],
      [1, 2, 16],
      [2, 3, 24],
    ]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, 36, o);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);

    /* sparks: two buffers taking turns, each with one reader for the update and one for drawing */
    const grains = (SPARKS) =>
        [0, 1].map(() => {
          const b = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, b);
          gl.bufferData(gl.ARRAY_BUFFER, SPARKS * 48, gl.DYNAMIC_COPY);
          const rd = (div) => {
            const v = gl.createVertexArray();
            gl.bindVertexArray(v);
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            for (let i = 0; i < 3; i++) {
              gl.enableVertexAttribArray(i);
              gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16);
              gl.vertexAttribDivisor(i, div);
            }
            gl.bindVertexArray(null);
            return v;
          };
          const tf = gl.createTransformFeedback();
          gl.bindBuffer(gl.ARRAY_BUFFER, null);
          gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
          gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, b);
          gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
          return { b, upd: rd(0), draw: rd(1), tf };
        }),
      sp = grains(SPARKS),
      du = grains(DUST);
    const BIRTHS = 512,
      birth = new Float32Array(BIRTHS * 12),
      born = { t: gl.createTexture(), kind: gl.TEXTURE_2D };
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, born.t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, BIRTHS, 3);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const trail = new Float32Array(64);
    let th = 0;
    const turn = (q, n) => {
      gl.bindVertexArray(q[0].upd);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, q[1].tf);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, n);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.bindVertexArray(null);
      q.reverse();
    };
    F.dustOn = 0;
    F.dust = () => (F.dustOn > 0 ? { v: du[0].draw, n: DUST } : null);
    F.sparks = () => (F.sparksOn > 0 ? { v: sp[0].draw, n: SPARKS } : null);

    /* ---- grids. dom: world rectangle x0, y0, w, h. It stands on the water, y0 = 0: smoke and air do not exist below ---- */
    F.layout = (r, cells) => {
      const area = r.w * r.h,
        c0 = Math.sqrt(area / AIR),
        nx = four(r.w / c0),
        c = r.w / nx,
        ny = up4((r.y + r.h) / c),
        dom = [r.x, 0, nx * c, ny * c];
      const s = Math.min(8, Math.max(1.5, Math.sqrt(cells / (nx * ny)))),
        mx = Math.round((nx * s) / 8) * 8,
        my = Math.round((ny * s) / 8) * 8,
        o = F.g;
      const G = { nx, ny, c, dom, mx, my, cells };
      const sameAir =
        o &&
        o.nx === nx &&
        o.ny === ny &&
        Math.abs(o.dom[0] - dom[0]) + Math.abs(o.dom[1] - dom[1]) + Math.abs(o.dom[2] - dom[2]) <
          1e-4;
      if (sameAir && o.mx === mx && o.my === my) return false;
      const uv = (a, b) => [(a[0] - b[0]) / b[2], (a[1] - b[1]) / b[3], a[2] / b[2], a[3] / b[3]];
      const move = (from, to, m) => {
        const u = K.use(P.copy, to, { uT: from });
        gl.disable(gl.BLEND);
        gl.uniform4fv(u.uA, m);
        gl.uniform2f(u.uR, 1 / to.w, 1 / to.h);
        K.go();
      };
      if (sameAir)
        Object.assign(G, {
          air: o.air,
          tmp: o.tmp,
          curl: o.curl,
          div: o.div,
          d1: o.d1,
          d2: o.d2,
          p: o.p,
          e1: o.e1,
          e2: o.e2,
          heat: o.heat,
        });
      else {
        G.air = K.tex(nx, ny, 'rg', { layers: LAYERS });
        G.tmp = K.two(nx, ny, 'rg');
        G.curl = K.tex(nx, ny, 'r');
        G.div = K.tex(nx, ny, 'r');
        G.d1 = K.tex(nx / 2, ny / 2, 'r');
        G.d2 = K.tex(nx / 4, ny / 4, 'r');
        G.p = K.two(nx, ny, 'r32', { near: true });
        G.e1 = K.two(nx / 2, ny / 2, 'r');
        G.e2 = K.two(nx / 4, ny / 4, 'r');
        G.heat = K.two(nx, ny, 'rgba');
        if (o) {
          const m = uv(dom, o.dom),
            u = K.use(P.copyA, null, { uV: o.air });
          gl.disable(gl.BLEND);
          gl.viewport(0, 0, nx, ny);
          gl.uniform4fv(u.uA, m);
          gl.uniform2f(u.uR, 1 / nx, 1 / ny);
          for (let i = 0; i < LAYERS; i++) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, G.air.fs[i]);
            gl.uniform1f(u.uK, i);
            K.go();
          }
          move(o.heat[0], G.heat[0], m);
        }
      }
      G.smoke = K.two(mx, my, 'rgba');
      G.det = K.two(mx >> 1, my >> 1, 'rgba');
      if (o) {
        const m = uv(dom, o.dom);
        move(o.smoke[0], G.smoke[0], m);
        move(o.det[0], G.det[0], m);
      }
      /* the water: wide enough for the view, from well behind the smoke to in front of the viewer's edge */
      const V = r.view.h,
        w = r.view.w * 1.25,
        wd = 1.95 * V,
        cell = Math.sqrt((w * wd) / WATER),
        gx = Math.round(w / cell),
        gz = Math.round(wd / cell),
        wr = [r.view.x + r.view.w / 2 - w / 2, -1 * V, w, wd];
      if (
        o &&
        o.wx === gx &&
        o.wz === gz &&
        Math.abs(o.wr[0] - wr[0]) < 1e-4 &&
        Math.abs(o.wr[2] - wr[2]) < 1e-4
      )
        Object.assign(G, { wave: o.wave, slope: o.slope });
      else {
        G.wave = K.two(gx, gz, 'rg');
        G.slope = K.tex(gx, gz, 'rg');
        if (o) {
          move(o.wave[0], G.wave[0], uv(wr, o.wr));
          K.free([o.wave, o.slope]);
        }
      }
      Object.assign(G, { wx: gx, wz: gz, wc: w / gx, wr });
      if (o) {
        if (!sameAir) K.free([o.air, o.tmp, o.curl, o.div, o.d1, o.d2, o.p, o.e1, o.e2, o.heat]);
        K.free([o.smoke, o.det]);
      }
      F.g = G;
      return true;
    };
    F.clear = () => {
      const G = F.g;
      for (const x of [
        G.air,
        ...G.tmp,
        ...G.p,
        ...G.heat,
        ...G.smoke,
        ...G.det,
        ...G.wave,
        G.slope,
      ])
        K.clear(x);
      F.t = 0;
      F.n = 0;
      F.k = 0;
      F.sparksOn = F.dustOn = 0;
      F.c = FAST;
      active.length = 0;
      held.clear();
      trail.fill(0);
      const z = new Float32Array(DUST * 12);
      for (const s of [...sp, ...du]) {
        gl.bindBuffer(gl.ARRAY_BUFFER, s.b);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, z, 0, (du.includes(s) ? DUST : SPARKS) * 12);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    };

    /* a strike on the water becomes a short, damped bobbing, which is what sends out a train of rings instead of one */
    function strike(i) {
      const r = clamp(i.r || 0.04, 0.012, 0.16),
        z = i.z || 0;
      for (const a of active)
        if (a.t < 0.3 && Math.abs(a.x - i.x) < Math.max(a.r, r) && Math.abs(a.z - z) < r) {
          if (Math.abs(i.strength) > Math.abs(a.s)) a.s = i.strength;
          return;
        }
      if (active.length >= 60) active.shift();
      const L = clamp(3.1 * r, 0.09, 0.32);
      active.push({ x: i.x, z, r, s: i.strength, t: 0, T: L / F.c, w: L / 3.1 });
    }

    /* a change of theme: the smoke that is there then is marked in the last channel of the heat (0 = old, 1 = new or none), the mark goes with it, and what is
       marked wears off quickly and is not sharpened any more. New smoke puts the 1 back where it is given off */
    const fresh = {
      b: gl.createBuffer(),
      v: gl.createVertexArray(),
      n: 0,
      d: new Float32Array((THREADS + MAXSRC) * 9),
    };
    gl.bindVertexArray(fresh.v);
    gl.bindBuffer(gl.ARRAY_BUFFER, fresh.b);
    gl.bufferData(gl.ARRAY_BUFFER, fresh.d.byteLength, gl.DYNAMIC_DRAW);
    for (const [i, n, o] of [
      [0, 4, 0],
      [1, 2, 16],
    ]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, 36, o);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    function renew(st, G) {
      /* first what the old theme still gives off: that is old too, also where it goes into clean air */
      for (const old of [1, 0]) {
        const d = fresh.d;
        let n = 0;
        const put = (x, y, r) => {
          const o = n++ * 9;
          d[o] = d[o + 2] = x;
          d[o + 1] = d[o + 3] = y;
          d[o + 4] = r;
          d[o + 5] = 1;
        };
        for (const s of st.sources)
          if (s.rate > 0 && !!s.old === !!old && s.y >= 0 && n < MAXSRC)
            put(
              (s.x + s.px) / 2,
              (s.y + s.py) / 2,
              Math.max(s.r * 1.3, Math.hypot(s.x - s.px, s.y - s.py) / 2),
            );
        const t = st.threads;
        if (t)
          for (let i = 0; i < Math.min(t.count, THREADS); i++)
            if (!!t.old[i] === !!old)
              put(t.data[i * 9], t.data[i * 9 + 1], t.data[i * 9 + 4] * 1.5);
        if (old && st.pops)
          for (const q of st.pops) if (q.old && n < MAXSRC * 2) put(q.x, q.y, q.r * 1.2);
        if (!n) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, fresh.b);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, d, 0, n * 9);
        const u = K.use(P.thrust, G.heat[0], {});
        gl.uniform4fv(u.uDom, G.dom);
        gl.uniform1f(u.uMin, G.c * 1.8);
        gl.uniform1f(u.uH, H);
        gl.uniform1f(u.uA, old ? 1 : st.wipe.back);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.ZERO, gl.ONE, old ? gl.ZERO : gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(fresh.v);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
        K.passes++;
        gl.disable(gl.BLEND);
      }
    }

    /* ---- one step ---- */
    F.step = (st) => {
      const p = params(st.params, F.p),
        G = F.g,
        { nx, ny, c, dom } = G,
        R2 = (u, x) => gl.uniform2f(u.uR, 1 / x.w, 1 / x.h),
        k0 = F.k,
        k1 = (F.k + 1) % LAYERS;
      F.t += H;
      F.n++;
      F.c = FAST * p.waveScale;
      const air = (u, k) => {
        gl.uniform2f(u.uN, nx, ny);
        gl.uniform1f(u.uK, k);
        gl.uniform1f(u.uC, c);
        gl.uniform1f(u.uH, H);
        if (u.uDom) gl.uniform4fv(u.uDom, dom);
      };
      gl.disable(gl.BLEND);
      let u;
      /* what the emitters do this step */
      src.n = 0;
      sinks.n = 0;
      let holes = 0;
      for (const way of [1, -1]) {
        for (const s of st.sources)
          if (s.sink * way > 0 && s.on !== false && s.y > 0 && sinks.n < (way > 0 ? 4 : 12))
            sinks.d.set([s.x, s.y, Math.max(s.r, c * 2.5), s.sink], sinks.n++ * 4);
        if (way > 0) holes = sinks.n;
      }
      const th9 = st.threads;
      thr.n = th9 && th9.count > 0 ? Math.min(th9.count, THREADS) : 0;
      if (thr.n) {
        gl.bindBuffer(gl.ARRAY_BUFFER, thr.b);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, th9.data, 0, thr.n * 9);
      }
      const hair = (Q, x, min) => {
        const u = K.use(Q, x, {});
        gl.uniform4fv(u.uDom, dom);
        gl.uniform1f(u.uMin, min);
        gl.uniform1f(u.uH, H);
        if (u.uA) gl.uniform1f(u.uA, 0.04 * p.push);
        gl.enable(gl.BLEND);
        drawInst(thr);
        gl.disable(gl.BLEND);
      };
      for (const s of st.sources) {
        /* under water a source gives nothing off; one that is just coming through still pushes the air a little */
        const out = s.y >= -1e-3,
          push = out ? 1 : clamp(1 + s.y / s.r, 0, 1),
          rate = out ? s.rate || 0 : 0;
        if (s.on === false || src.n >= MAXSRC || push <= 0) continue;
        const o = src.n++ * 16,
          d = src.d;
        d[o] = s.px;
        d[o + 1] = s.py;
        d[o + 2] = s.x;
        d[o + 3] = s.y;
        d[o + 4] = Math.max(s.r, c * 1.2);
        d[o + 5] = rate;
        d[o + 6] = out ? s.heat || 0 : 0;
        d[o + 7] = (s.soft == null ? 1 : s.soft) * push;
        d[o + 8] = (s.vx || 0) * 0.5 + (s.jet ? s.jet[0] : 0);
        d[o + 9] = (s.vy || 0) * 0.5 + (s.jet ? s.jet[1] : 0);
        d[o + 10] = s.swirl || 0;
        d[o + 11] = ((s.id || 0) * 0.6180339) % 1;
        d[o + 12] = s.colour[0];
        d[o + 13] = s.colour[1];
        d[o + 14] = s.colour[2];
        d[o + 15] = s.layer == null ? -1 : s.layer;
        if (rate > 0) {
          trail[th * 4] = s.x;
          trail[th * 4 + 1] = s.y;
          trail[th * 4 + 2] = s.r * 2.2;
          if (F.n % 4 === 0) th = (th + 1) % 16;
        }
      }
      /* a popped skin snaps back from one point of its rim: a short push across the puff, with an eddy on either side */
      const put = (x, y, r, jx, jy, sw, vx, vy) => {
        if (src.n >= MAXSRC) return;
        src.d.set([x, y, x, y, r, 0, 0, 3.5, vx + jx, vy + jy, sw, 0, 0, 0, 0, -1], src.n++ * 16);
      };
      if (st.pops)
        for (const q of st.pops) {
          const a = ((q.id || 0) * 2.399963) % 6.2831853,
            cx = Math.cos(a),
            cy = Math.sin(a),
            r = q.r,
            vx = q.vx || 0,
            vy = q.vy || 0;
          put(q.x, q.y, r * 0.55, cx * 0.42, cy * 0.42, 0, vx, vy);
          for (const s of [-1, 1])
            put(
              q.x - cy * r * 0.62 * s + cx * r * 0.2,
              q.y + cx * r * 0.62 * s + cy * r * 0.2,
              r * 0.42,
              0,
              0,
              s * 0.75,
              vx,
              vy,
            );
        }
      if (src.n) send(src);
      const splat = (Q, x, grow) => {
        const u = K.use(Q, x, { uNoise: noise });
        gl.uniform4fv(u.uDom, dom);
        gl.uniform1f(u.uGrow, grow);
        gl.uniform1f(u.uH, H);
        if (u.uTm) gl.uniform1f(u.uTm, F.t);
        if (u.uBi) gl.uniform1f(u.uBi, p.billow);
        if (u.uDe) gl.uniform1f(u.uDe, p.define);
        gl.enable(gl.BLEND);
        drawInst(src);
        gl.disable(gl.BLEND);
      };

      /* air: carry itself along, add forces and emitters */
      u = K.use(P.adv1, G.tmp[0], { uV: G.air });
      air(u, k0);
      K.go();
      u = K.use(P.adv2, G.tmp[1], { uV: G.air, uF: G.tmp[0] });
      air(u, k0);
      K.go();
      u = K.use(P.curl, G.curl, { uF: G.tmp[1] });
      gl.uniform1f(u.uC, c);
      K.go();
      u = K.use(P.force, G.tmp[0], {
        uF: G.tmp[1],
        uW: G.curl,
        uHt: G.heat[0],
        uS: G.smoke[0],
        uNoise: noise,
      });
      gl.uniform2f(u.uN, nx, ny);
      gl.uniform1f(u.uE, nx * 0.05);
      gl.uniform4f(u.uP, p.lift, p.weight, p.confine, p.curl);
      gl.uniform3f(u.uQ, 2 ** (-H / p.drag), F.t, p.fray);
      gl.uniform4fv(u.uDom, dom);
      gl.uniform1f(u.uC, c);
      gl.uniform1f(u.uH, H);
      /* a theme without outside swirl gets no stirring at all: its shapes come from its own weight and speed */
      gl.uniform1f(u.uTb, 3.2 * p.detail * (1 - p.billow) * clamp(p.curl / 0.02, 0, 1));
      /* the seam sways by a fraction of its thickness: the seed its waves grow from */
      const wd = p.wind,
        wp = wd ? wd[4] || 0 : 0;
      gl.uniform1f(u.uWp, 1 - Math.exp(-H * wp));
      if (wp > 0)
        gl.uniform4f(
          u.uWd,
          wd[0] +
            wd[1] *
              (0.22 * Math.sin(F.t * 1.31) +
                0.16 * Math.sin(F.t * 2.17 + 1) +
                0.12 * Math.sin(F.t * 0.57 + 4)),
          Math.max(wd[1], c * 1.5),
          wd[2] || 0,
          wd[3] || 0,
        );
      K.go();
      if (src.n) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        splat(P.srcV, G.tmp[0], 2.05);
      }
      if (thr.n && p.push > 0) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        hair(P.thrust, G.tmp[0], c * 2.2);
      }

      /* pressure: what each round leaves is solved on coarser grids first */
      K.use(P.div, G.div, { uF: G.tmp[0] });
      K.go();
      if (sinks.n) {
        send(sinks);
        u = K.use(P.sink, G.div, {});
        gl.uniform4fv(u.uDom, dom);
        gl.uniform1f(u.uC, c);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        drawInst(sinks);
        gl.disable(gl.BLEND);
      }
      K.use(P.res, G.d1, { uP: G.p[0], uD: G.div });
      K.go();
      K.use(P.half, G.d2, { uD: G.d1 });
      K.go();
      const relax = (q, d, w) => {
        for (const x of w) {
          const u = K.use(P.jac, q[1], { uP: q[0], uD: d });
          gl.uniform1f(u.uWt, x);
          K.go();
          q.reverse();
        }
      };
      K.clear(G.e2[0]);
      relax(G.e2, G.d2, W2);
      u = K.use(P.up, G.e1[0], { uP: G.e1[1], uD: G.e2[0] });
      R2(u, G.e1[0]);
      gl.uniform1f(u.uAdd, 0);
      K.go();
      relax(G.e1, G.d1, W1);
      u = K.use(P.up, G.p[1], { uP: G.p[0], uD: G.e1[0] });
      R2(u, G.p[1]);
      gl.uniform1f(u.uAdd, 1);
      K.go();
      G.p.reverse();
      relax(G.p, G.div, W0);
      K.use(P.proj, G.air, { uF: G.tmp[0], uP: G.p[0] }, k1);
      K.go();
      F.k = k1;

      /* heat, age, stirring, and whether the smoke there is that of an earlier theme */
      const wipe = st.wipe;
      if (wipe && wipe.first) {
        K.use(P.mark, G.heat[1], { uT: G.heat[0], uS: G.smoke[0] });
        K.go();
        G.heat.reverse();
      }
      u = K.use(P.heat, G.heat[1], { uV: G.air, uT: G.heat[0] });
      air(u, k1);
      gl.uniform2f(u.uP, 2 ** (-H / p.cool), wipe ? 1 : 0);
      gl.uniform1f(u.uCap, p.dust ? 14 : 20);
      K.go();
      G.heat.reverse();
      if (thr.n && p.dust) {
        u = K.use(P.young, G.heat[0], {});
        gl.uniform4fv(u.uDom, dom);
        gl.uniform1f(u.uMin, c * 2);
        gl.uniform1f(u.uH, H);
        gl.colorMask(false, true, false, false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.blendEquation(gl.MIN);
        drawInst(thr);
        gl.blendEquation(gl.FUNC_ADD);
        gl.disable(gl.BLEND);
        gl.colorMask(true, true, true, true);
      }
      if (src.n) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.colorMask(true, true, true, !wipe);
        splat(P.srcH, G.heat[0], 2.05);
        gl.colorMask(true, true, true, true);
      }
      if (wipe) renew(st, G);

      /* carried detail: two sets, one fades out and restarts while the other is at its height */
      const T = 2.8,
        a = (F.t / T) % 1,
        b = (a + 0.5) % 1,
        was = ((F.t - H) / T) % 1,
        ka = a < was ? 0 : 1,
        kb = b < (was + 0.5) % 1 ? 0 : 1;
      F.wA = 1 - Math.abs(2 * a - 1);
      F.wB = 1 - F.wA;
      u = K.use(P.det, G.det[1], { uV: G.air, uT: G.det[0] });
      air(u, k1);
      R2(u, G.det[1]);
      gl.uniform2f(u.uKeep, ka, kb);
      K.go();
      G.det.reverse();

      /* smoke */
      const lag = p.delay.map(
          (d) =>
            (k1 - clamp(Math.round(d * 60), 0, Math.min(LAYERS - 2, F.n - 1)) + LAYERS * 2) %
            LAYERS,
        ),
        echo = p.layered > 0;
      F.lag = lag;
      u = K.use(echo ? P.smoke3 : P.smoke, G.smoke[1], {
        uV: G.air,
        uT: G.smoke[0],
        uDt: G.det[0],
        uNoise: noise,
        uHt: G.heat[0],
      });
      air(u, k1);
      gl.uniform2f(u.uM, G.mx, G.my);
      gl.uniform4f(
        u.uP,
        2 ** (-H / p.life),
        p.tear * H,
        p.layered,
        p.billow * (0.1 - 0.085 * p.define),
      );
      gl.uniform3fv(u.uLay, lag);
      gl.uniform1f(u.uCr, p.crisp);
      gl.uniform1f(u.uOld, wipe ? wipe.keep : 1);
      if (u.uDe) gl.uniform1f(u.uDe, p.define);
      if (u.uDu) gl.uniform1f(u.uDu, p.dust);
      if (u.uWan) gl.uniform3fv(u.uWan, p.wander);
      if (u.uLf)
        gl.uniform3fv(
          u.uLf,
          p.lives.map((m) => 2 ** ((-H / p.life) * (1 / m - 1))),
        );
      if (u.uTm) gl.uniform1f(u.uTm, F.t);
      K.go();
      G.smoke.reverse();
      gl.blendFunc(gl.ONE, gl.ONE);
      if (src.n) splat(P.srcS, G.smoke[0], 1.2);
      if (thr.n) {
        gl.blendFunc(gl.ONE, gl.ONE);
        hair(P.thread, G.smoke[0], (0.85 * dom[2]) / G.mx);
      }
      sinks.n = holes;
      if (sinks.n) {
        u = K.use(P.gone, G.smoke[0], {});
        gl.uniform4fv(u.uDom, dom);
        gl.uniform1f(u.uH, H);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
        drawInst(sinks);
        gl.disable(gl.BLEND);
      }
      if (st.pops && st.pops.length && P.pop) {
        pops.n = 0;
        for (const q of st.pops) {
          if (pops.n >= 16) break;
          const o = pops.n++ * 16,
            d = pops.d;
          const w = q.wobble || [0, 0, 0, 0];
          d.set(
            [
              q.x,
              q.y,
              q.r,
              q.dens == null ? 1 : q.dens,
              q.colour[0],
              q.colour[1],
              q.colour[2],
              ((q.id || 0) * 0.6180339) % 1,
              w[0],
              w[1],
              w[2],
              w[3],
              q.turn || 0,
              0,
              0,
              0,
            ],
            o,
          );
        }
        send(pops);
        u = K.use(P.pop, G.smoke[0], { uNoise: noise });
        gl.uniform4fv(u.uView, dom);
        gl.uniform1f(u.uK, 1);
        gl.enable(gl.BLEND);
        drawInst(pops);
        gl.disable(gl.BLEND);
      }

      /* ripples */
      const kw = (F.c * H) / G.wc;
      u = K.use(P.wave, G.wave[1], { uT: G.wave[0] });
      gl.uniform2f(u.uP, kw * kw, 2 ** (-H / 2.5));
      K.go();
      G.wave.reverse();
      /* a dent that is held: pushed on just as hard as the water pushes back, so it stands, and follows its place. Let go, it springs back as a ring */
      for (const q of held.values()) q.on = false;
      for (const i of st.impulses) {
        if (!i.hold) {
          strike(i);
          continue;
        }
        const k = i.id == null ? 'x' : i.id;
        let q = held.get(k);
        if (!q) {
          if (held.size >= 12) continue;
          held.set(k, (q = { a: 0 }));
        }
        q.x = i.x;
        q.z = i.z || 0;
        q.w = clamp(i.r || 0.08, 0.02, 0.4);
        q.s = i.strength;
        q.on = true;
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      if (active.length || held.size) {
        drops.n = 0;
        for (const [k, q] of held) {
          q.a = clamp(q.a + (q.on ? H / 0.6 : -H / 0.35), 0, 1);
          if (!q.on && !q.a) {
            held.delete(k);
            continue;
          }
          const e = q.a * q.a * (3 - 2 * q.a);
          drops.d.set(
            [q.x, q.z, q.w, (-4 * q.s * p.ripple * e * (F.c * H) ** 2) / (0.858 * q.w)],
            drops.n++ * 4,
          );
        }
        for (let i = 0; i < active.length && drops.n < drops.max; i++) {
          const q = active[i];
          q.t += H;
          if (q.t > q.T * 3) {
            active.splice(i--, 1);
            continue;
          }
          const o = drops.n++ * 4;
          drops.d[o] = q.x;
          drops.d[o + 1] = q.z;
          drops.d[o + 2] = q.w;
          drops.d[o + 3] =
            -q.s *
            p.ripple *
            q.w *
            0.075 *
            Math.cos((6.2831853 * q.t) / q.T) *
            Math.exp((-q.t / q.T) * 1.1) *
            Math.min(1, q.t / 0.05);
        }
        if (drops.n) {
          send(drops);
          u = K.use(P.drop, G.wave[0], {});
          gl.uniform4fv(u.uG, G.wr);
          drawInst(drops);
        }
      }
      u = K.use(P.flux, G.wave[0], { uV: G.air });
      air(u, k1);
      gl.uniform4fv(u.uG, G.wr);
      gl.uniform4f(u.uP, F.t, 0.0022 * p.ripple, 0.18, FLUX);
      gl.uniform2f(u.uSpan, dom[0], dom[0] + dom[2]);
      gl.bindVertexArray(K.empty);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, FLUX);
      K.passes++;
      gl.disable(gl.BLEND);

      /* sparks: births from the scene go through a small texture, from which the shader fills the next places in the ring. Writing them into the buffer itself,
         which the GPU keeps changing, made the driver wait for the GPU at every single one. Births from hot smoke happen in the shader */
      let nb = 0;
      const bh = F.sparkHead;
      if (st.sparks && st.sparks.length) {
        for (const s of st.sparks) {
          if (nb >= BIRTHS) break;
          const a = nb * 4,
            b = a + BIRTHS * 4,
            c = b + BIRTHS * 4;
          birth[a] = s.x;
          birth[a + 1] = s.y;
          birth[a + 2] = s.vx;
          birth[a + 3] = s.vy;
          birth[b] = birth[b + 1] = s.life;
          birth[b + 2] = s.size;
          birth[b + 3] = s.water ? 1000 : s.swirl || 0;
          birth[c] = s.colour[0];
          birth[c + 1] = s.colour[1];
          birth[c + 2] = s.colour[2];
          birth[c + 3] = s.g == null ? -0.35 : s.g;
          nb++;
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, born.t);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, BIRTHS, 3, gl.RGBA, gl.FLOAT, birth);
        F.sparkHead = (bh + nb) % SPARKS;
        F.sparksOn = 180;
      }
      if (p.embers > 0) F.sparksOn = 180;
      else if (F.sparksOn > 0) F.sparksOn--;
      /* dust out of the old end of a trail */
      if (p.dust) F.dustOn = 340;
      else if (F.dustOn > 0) F.dustOn--;
      if (F.dustOn > 0) {
        u = K.use(P.dust, null, { uV: G.air, uS: G.smoke[0], uHt: G.heat[0], uNoise: noise });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        air(u, k1);
        gl.uniform2f(u.uP, p.dust, (F.n * 0.7548777) % 97);
        turn(du, DUST);
        /* a grain is next to nothing: its ring is a fifth of that of a drop */
        u = K.use(P.plop, G.wave[0], {});
        gl.uniform4fv(u.uG, G.wr);
        gl.uniform1f(u.uA, 0.004 * p.ripple);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(du[0].draw);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, DUST);
        K.passes++;
        gl.disable(gl.BLEND);
      }
      if (F.sparksOn > 0) {
        u = K.use(P.spark, null, { uV: G.air, uS: G.smoke[0], uHt: G.heat[0], uNew: born });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        air(u, k1);
        gl.uniform2i(u.uBorn, bh, nb);
        gl.uniform4f(u.uP, p.embers, (F.n * 0.7548777) % 97, 0, 0);
        gl.uniform3fv(u.uCol, p.emberColour);
        gl.uniform4fv(u.uTr, trail);
        turn(sp, SPARKS);
        u = K.use(P.plop, G.wave[0], {});
        gl.uniform4fv(u.uG, G.wr);
        gl.uniform1f(u.uA, 0.02 * p.ripple);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(sp[0].draw);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, SPARKS);
        K.passes++;
        gl.disable(gl.BLEND);
      }
      gl.bindVertexArray(null);
    };
    /* the ripples' slopes between the last two steps */
    F.slopes = (alpha) => {
      const G = F.g;
      gl.disable(gl.BLEND);
      const u = K.use(P.slope, G.slope, { uT: G.wave[0] });
      gl.uniform2f(u.uP, alpha, 0.5 / G.wc);
      K.go();
    };
    F.destroy = () => {
      for (const s of [...sp, ...du]) gl.deleteBuffer(s.b);
    };
    return F;
  }
  window.SmokeFluid = { create, kit, cheb, params, H };
})();
