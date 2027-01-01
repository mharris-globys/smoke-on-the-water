/* The page around the engine: controls, keys, pointer. */
(function () {
  const $ = (i) => document.getElementById(i),
    T = SMOKE_THEMES,
    M = SMOKE_EVENTS,
    opt = (el, v, t) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = t;
      el.append(o);
    };
  for (const t of T) opt($('theme'), t.id, t.name);
  for (const k in M) opt($('move'), k, M[k]);
  const sorry = (t) => {
    for (const i of ['dock', 'name', 'warn']) $(i).hidden = true;
    const m = document.createElement('div');
    m.className = 'msg';
    m.textContent = t;
    document.body.append(m);
  };
  let heard = '',
    clock = 0,
    failed = false,
    at = 0,
    order = [],
    still = false;
  /* what the viewer picked is kept in this browser. Storage may be blocked or hold anything, so only values that are on offer count.
     Read before the engine is made: with Reduce flashing on, not even the first picture may be without it */
  const KEY = 'smoke-on-the-water',
    read = () => {
      try {
        const o = JSON.parse(localStorage.getItem(KEY));
        return o && typeof o === 'object' ? o : {};
      } catch {
        return {};
      }
    },
    kept = read();
  for (const k of ['theme', 'pace', 'qual', 'gnd', 'spk', 'lit', 'wat', 'calmer']) {
    const s = $(k);
    if ([...s.options].some((o) => o.value === kept[k])) s.value = kept[k];
    else delete kept[k];
    s.addEventListener('change', () => {
      try {
        localStorage.setItem(KEY, JSON.stringify({ ...read(), [k]: s.value }));
      } catch {}
    });
  }
  const E = SmokeEngine.create($('c'), {
    /* nothing kept: the engine's own default */
    reduceFlashing: kept.calmer && kept.calmer === 'on',
    onEvent(k) {
      heard = M[k] || '';
    },
    onFail() {
      failed = true;
      sorry('This device could not build the scene shaders, so there is nothing to show.');
    },
    onLost() {
      sorry('Graphics were reset. Reload the page to carry on.');
    },
    /* reduced motion: a copy of the first picture stands until the finished one is there, then fades out once */
    onStill(done) {
      const e = $('early'),
        c = $('c');
      if (!done) {
        e.width = c.width;
        e.height = c.height;
        e.getContext('2d').drawImage(c, 0, 0);
      }
      e.classList.toggle('on', !done);
    },
  });
  if (!E) {
    if (!failed)
      sorry(
        'This page needs WebGL 2 with half-float targets, which this browser or device does not offer.',
      );
    return;
  }
  window.smoke = E;
  let hush;
  const S = E.sim.S;
  const say = (t) => {
    $('c').setAttribute(
      'aria-label',
      t.name +
        '. ' +
        t.note +
        '. Drag to push the air, tap to add a puff, tap the water to make rings',
    );
    $('nt').textContent = t.name;
    $('nn').textContent = t.note;
    /* the open panel stays below the name */
    $('dock').style.maxHeight =
      'calc(100% - ' +
      Math.max(92, Math.ceil($('name').getBoundingClientRect().bottom) + 26) +
      'px)';
    $('name').classList.add('on');
    clearTimeout(hush);
    hush = setTimeout(() => $('name').classList.remove('on'), 6000);
  };
  /* one line about flashing light at the start, never while the switch is on or for reduced motion. It stands below the name; where the open panel leaves no room for it there, on top of the panel */
  let told;
  const quell = () => {
      clearTimeout(told);
      $('warn').hidden = true;
    },
    warn = () => {
      const w = $('warn');
      if (S.reduce || S.forced || still) return;
      w.textContent = 'Contains flashing light. Reduce flashing is in the controls.';
      w.hidden = false;
      const fit = () => {
        if (
          !w.hidden &&
          !$('dock').hidden &&
          w.parentNode !== $('dock') &&
          w.getBoundingClientRect().bottom > $('dock').getBoundingClientRect().top - 6
        )
          $('dock').prepend(w);
      };
      fit();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
      const run = () => {
        told = setTimeout(() => {
          w.classList.add('off');
          told = setTimeout(quell, 1300);
        }, 6000);
      };
      if (!document.hidden) run();
      else document.addEventListener('visibilitychange', run, { once: true });
    };
  const press = (b, v) => $(b).setAttribute('aria-pressed', v),
    freeze = (v) => {
      S.freeze = v;
      press('fr', v);
      $('fr').textContent = v ? 'Let it drift' : 'Freeze';
    };
  /* all, in random order: a shuffled round, a minute each, never the one just shown. Choosing it starts with a random other theme. While the speed varies a change waits for a slow stretch */
  const next = () => {
    if (!order.length) {
      order = T.map((_, i) => i).filter((i) => i !== at);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    return order.shift();
  };
  /* only events that this theme can play are on offer */
  const offer = () => {
    const l = E.sim.events(T[at].id);
    for (const o of $('move').options)
      o.hidden = o.disabled = o.value !== 'mix' && !l.includes(o.value);
    if ($('move').selectedOptions[0].disabled) {
      $('move').value = 'mix';
      $('go').textContent = 'Play an event';
    }
  };
  const go = (i) => {
    at = i;
    clock = 0;
    offer();
    if (still) E.reset(T[at].id);
    else E.theme(T[at].id);
    say(T[at]);
  };
  setInterval(() => {
    if ($('theme').value !== 'wander' || S.freeze || still || document.hidden) return;
    clock++;
    if (!S.hold && ((clock >= 60 && (S.mode !== 'vary' || S.phase === 'slow')) || clock > 95))
      go(next());
  }, 1000);
  const theme = () => {
    const v = $('theme').value;
    if (v !== 'wander') go(T.findIndex((t) => t.id === v));
    else {
      order = [];
      go(next());
    }
  };
  const play = () => {
    if (still) calm(false);
    freeze(false);
    const v = $('move').value,
      l = Object.keys(T[at].w);
    E.play(v === 'mix' ? l[Math.floor(Math.random() * l.length)] : v);
  };
  const calm = (v) => {
    still = v;
    S.calm = v;
    if (v) quell();
    press('tm', v);
    if (!v) $('early').classList.remove('on');
    E.still(v);
  };
  /* the ground follows the viewer's own light or dark setting once the engine has a dawn */
  const night = matchMedia('(prefers-color-scheme:dark)'),
    el = document.documentElement,
    dawn = !!E.light;
  $('gl').hidden = !dawn;
  const ground = (now) => {
    if (!dawn) {
      el.dataset.ground = 'dark';
      return;
    }
    const v = $('gnd').value,
      set = el.dataset.theme,
      light = v === 'auto' ? (set ? set === 'light' : !night.matches) : v === 'light';
    el.dataset.ground = light ? 'light' : 'dark';
    S.day = light;
    if (now) S.dawn = light ? 1 : 0;
    E.light(light, now);
  };
  $('gnd').onchange = () => ground();
  night.addEventListener('change', () => ground());
  new MutationObserver(() => ground()).observe(el, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  $('theme').onchange = theme;
  $('move').onchange = () => {
    const v = $('move').value;
    $('go').textContent = v === 'mix' ? 'Play an event' : 'Play: ' + M[v].toLowerCase();
    if (v !== 'mix') play();
  };
  const knobs = () => {
    S.speed = $('pace').value;
    S.sparks = $('spk').value;
    S.lights = $('lit').value;
    S.water = +$('wat').value;
    S.reduce = $('calmer').value === 'on';
    if (S.reduce) quell();
  };
  for (const i of ['pace', 'spk', 'lit', 'wat', 'calmer']) $(i).onchange = knobs;
  $('qual').onchange = () => E.setQuality($('qual').value);
  $('dock').onsubmit = (e) => {
    e.preventDefault();
    play();
  };
  $('fr').onclick = () => {
    if (still) calm(false);
    freeze(!S.freeze);
  };
  $('nw').onclick = () => {
    E.reset(T[at].id, Math.floor(Math.random() * 1e9));
  };
  $('tm').onclick = () => calm(!still);
  const timings = () => {
    const h = !$('hud').hidden;
    $('hud').hidden = h;
    press('th', !h);
  };
  $('th').onclick = timings;
  /* the panel shows itself once, then stays out of the way until asked for */
  let auto;
  const panel = (v) => {
    clearTimeout(auto);
    $('dock').hidden = !v;
    $('gear').setAttribute('aria-expanded', v);
    wake();
  };
  $('gear').onclick = () => panel($('dock').hidden);
  for (const e of ['pointerdown', 'focusin', 'pointermove'])
    $('dock').addEventListener(e, () => clearTimeout(auto));
  const root = document.documentElement,
    ask =
      (document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
      (root.requestFullscreen || root.webkitRequestFullscreen),
    isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const full = () => {
    if (!ask) return;
    const r = isFull()
      ? (document.exitFullscreen || document.webkitExitFullscreen).call(document)
      : ask.call(root, { navigationUI: 'hide' });
    if (r && r.catch) r.catch(() => {});
  };
  $('fs').hidden = !ask;
  $('fs').onclick = full;
  for (const e of ['fullscreenchange', 'webkitfullscreenchange'])
    document.addEventListener(e, () => press('fs', isFull()));
  let idle;
  const wake = () => {
    document.body.classList.remove('quiet');
    clearTimeout(idle);
    idle = setTimeout(() => {
      if ($('dock').hidden) document.body.classList.add('quiet');
    }, 3500);
  };
  for (const e of ['pointermove', 'pointerdown', 'keydown']) addEventListener(e, wake);
  wake();
  /* a short press answers where it lands; a drag pushes; a quick stroke let go sideways is a gust, or a stone on the water */
  let P = null;
  const c = $('c');
  c.addEventListener('pointerdown', (e) => {
    if (e.button || still) return;
    /* a second finger: everything lets go */
    if (P) {
      E.cancel();
      P = null;
      return;
    }
    P = {
      id: e.pointerId,
      took: E.press(e.clientX, e.clientY),
      x: e.clientX,
      y: e.clientY,
      t: e.timeStamp,
      px: e.clientX,
      py: e.clientY,
      vx: 0,
      moved: false,
    };
    try {
      c.setPointerCapture(e.pointerId);
    } catch {}
  });
  c.addEventListener('pointermove', (e) => {
    if (!P) {
      if (e.pointerType === 'mouse') c.style.cursor = E.hover(e.clientX, e.clientY);
      return;
    }
    if (e.pointerId !== P.id) return;
    if (Math.hypot(e.clientX - P.x, e.clientY - P.y) > 8) P.moved = true;
    if (P.took) {
      if (P.moved) {
        E.move(e.clientX, e.clientY);
        if (e.pointerType === 'mouse') c.style.cursor = 'grabbing';
      }
      return;
    }
    if (P.moved && !S.freeze) {
      const a = E.world(P.px, P.py),
        b = E.world(e.clientX, e.clientY),
        dt = Math.max(0.008, (e.timeStamp - P.t) / 1000);
      P.vx = (b[0] - a[0]) / dt;
      E.sim.stir(b[0], b[1], P.vx, (b[1] - a[1]) / dt);
    }
    P.px = e.clientX;
    P.py = e.clientY;
    P.t = e.timeStamp;
  });
  c.addEventListener('pointerup', (e) => {
    const p = P;
    if (!p || e.pointerId !== p.id) return;
    P = null;
    if (p.took) {
      E.release();
      return;
    }
    const w = E.world(e.clientX, e.clientY);
    if (!p.moved) {
      if (S.freeze) freeze(false);
      E.tap(e.clientX, e.clientY);
    } else if (
      e.timeStamp - p.t < 60 &&
      Math.abs(p.x - e.clientX) > 2 * Math.abs(p.y - e.clientY) &&
      !S.freeze
    )
      E.sim.flick(w[0], w[1], p.vx);
  });
  const drop = () => {
    if (P) {
      E.cancel();
      P = null;
    }
  };
  c.addEventListener('pointercancel', drop);
  addEventListener('blur', drop);
  c.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('keydown', (e) => {
    if (
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target.closest && e.target.closest('select,button'))
    )
      return;
    const k = e.key.toLowerCase();
    if (e.code === 'Space') {
      e.preventDefault();
      freeze(!S.freeze);
    } else if (k === 'f') full();
    else if (k === 'c') panel($('dock').hidden);
    else if (k === 't') timings();
    else if (k === 'p') play();
  });
  setInterval(() => {
    if ($('hud').hidden) return;
    const p = E.perf,
      r = E.res(),
      b = document.createElement('b');
    b.textContent = (1000 / p.ms).toFixed(0) + ' fps';
    $('hud').replaceChildren(b);
    for (const t of [
      'frame ' + p.ms.toFixed(1) + ' ms, p95 ' + E.p95().toFixed(1),
      'GPU ' +
        (p.gpu == null ? 'timer not available' : p.gpu.toFixed(1) + ' ms') +
        ', CPU ' +
        (p.cpu || 0).toFixed(1) +
        ' ms',
      'rendering ' + r.join(' x '),
      'speed ' +
        S.tempo.toFixed(2) +
        (S.freeze ? ', frozen' : S.mode === 'vary' ? ', varying' : ', ' + S.mode) +
        (heard ? ', last: ' + heard.toLowerCase() : ''),
      E.soft ? 'software renderer: timings are not representative' : E.gpu || '',
    ]) {
      const d = document.createElement('div');
      d.textContent = t;
      $('hud').append(d);
    }
  }, 300);
  /* starts as the engine was told to; a device that asks for reduced motion keeps it on */
  const slow = matchMedia('(prefers-reduced-motion:reduce)'),
    held = () => {
      $('calmer').disabled = slow.matches;
      if (slow.matches) quell();
      $('calmer').title = slow.matches
        ? 'Always on, because this device asks for reduced motion'
        : '';
    };
  $('calmer').value = S.reduce ? 'on' : 'off';
  held();
  slow.addEventListener('change', held);
  const boot = () => {
    at =
      $('theme').value !== 'wander'
        ? T.findIndex((t) => t.id === $('theme').value)
        : Math.floor(Math.random() * T.length);
    knobs();
    offer();
    ground(true);
    E.setQuality($('qual').value);
    E.reset(T[at].id, Math.floor(Math.random() * 1e9));
    say(T[at]);
    E.start();
    if (matchMedia('(prefers-reduced-motion:reduce)').matches) calm(true);
    warn();
    auto = setTimeout(() => panel(false), 9000);
  };
  boot();
})();
