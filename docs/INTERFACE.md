# Interface between the files

Classic scripts, each with one or two globals, loaded in this order: `shaders.js`, `themes.js`, `sim.js`, `fluid.js`, `engine.js`, then the page.

| File | Global |
|---|---|
| `shaders.js` | `SMOKE_SHADERS` |
| `themes.js` | `SMOKE_THEMES` (array), `SMOKE_EVENTS` (id to name) |
| `sim.js` | `SmokeSim.create(themes, options)`. No GL |
| `fluid.js` | `SmokeFluid.create(gl, shaders, options)` |
| `engine.js` | `SmokeEngine.create(canvas, options)` |

## The engine, for a page

`SmokeEngine.create(canvas, options)` returns null when WebGL 2 or half-float targets are missing. All options may be left out:

- `seed`, `theme`: where to start.
- `reduceFlashing`: overrules `SmokeSim.REDUCE_FLASHING`, which is false.
- `manual`: nothing runs by itself; call `reset`, `adv(seconds)` and `draw`.
- `tier`, `cells`: fixed picture tier 0 to 5 and number of smoke cells, for tests.
- `onEvent(id)`, `onReady()`, `onFrame(dt)`, `onFail(message)`, `onLost()`: an event plays, shaders are built, a picture was drawn, shaders could not be built, the graphics context is gone.
- `onStill(done)`: still picture. `false`: a first version has just been drawn; the page may copy it onto a canvas on top. `true`: the finished one is there. Nothing is drawn in between.

What it returns:

| Call | Effect |
|---|---|
| `start()`, `stop()`, `destroy()` | The loop |
| `reset(theme, seed)` | A new scene, shown with smoke already in the air |
| `theme(id)`, `play(event)` | Change of theme; play an event. `sim.events(id)` lists those of a theme |
| `light(dawn, now)` | The bright sky. Set `sim.S.day` to the same value: it changes the scene, `light` the picture |
| `still(on)` | One finished picture that stands |
| `setQuality('auto', 'ultra', 'high' or 'low')` | |
| `setClearRect({ x, y, w, h })` | The part of the canvas the scene plays in, in CSS pixels, when something else covers the rest; null for all of it |
| `perf`, `p95()`, `res()`, `info()`, `gpu`, `soft` | Times, sizes, the GPU's name, whether it is a software renderer |
| `world(x, y)`, `shot()` | Client pixels to scene units; the pixels of the canvas, for tests |

Settings live in `sim.S` and work at once: `speed` ('theme', 'lethargic', 'slow', 'normal', 'fast', 'zippy', 'vary'), `sparks` and `lights` ('theme', 'on', 'off'), `water` (1), `freeze`, `reduce`, `day`.

### Fingers

In client pixels. `press(x, y)` on the way down asks the theme whether it takes the gesture, and answers with a name or null.

- After a name: `move(x, y)` once the finger drags (the page counts a drag from 8 px), then `release()`.
- After null nothing has happened: `tap(x, y)` on release, `stir(x, y, vx, vy)` while dragging, and `sim.flick(x, y, vx)` in scene units at the end of a quick sideways stroke.
- `cancel()` lets go: on pointercancel, a second finger and blur. A hidden tab, freezing, a change of theme and a new scene do so by themselves.
- `hover(x, y)` gives 'grab', 'pointer' or '' for a mouse cursor.

## Units

- y = 0 is the water, y up, x = 0 the middle. At 16:9 the picture goes from about -1.33 to 1.33 and from -0.45 to 1.05.
- Seconds. Colours are linear RGB; lights and glow may exceed 1.
- Two clocks. Real time drives speed, change of theme, lamps and the flash guard. Simulated time drives all that moves, in steps of 1/60 s. Speed changes how many steps are taken, never their length, so the solver is as stable at every speed.

## The scene, for the engine

- `advance(dt)` once per picture: `{ steps, alpha }`, the steps to take now and how far between the last two the picture is.
- `step(i)` before each solver step: the step object, reused.
- `frame(alpha)` once per picture: the frame object, reused.
- `resize(halfWidth, top, bottom)`; `flash(cells, now)`, the brightness of patches of the finished picture, for the guard.

### Step object

- `sources`, at most 32: `{ id, x, y, px, py, vx, vy, r, rate, heat, swirl, jet, colour, layer, soft, sink, on }`.
  - `px, py`: place one step ago. Everything between the two points is covered, so a source may also be used as a line.
  - Inside `r` the air is pulled towards half of `vx, vy` plus `jet`, and turned by `swirl` (units/s, above 0 counter-clockwise). `soft` 0..1 scales how hard; 0 only paints.
  - `rate`: density per second, 0 when only pushing. 6 to 20 is a normal plume at r 0.03 to 0.06.
  - `sink` above 0 draws air in, at most 4 of them; below 0 it is a puff that swells. `layer`: 0..2 for layered themes, else -1.
  - A source below the water gives off nothing. Smoke that comes out of the water has its centre at y = 0.
- `threads`: `{ data, count }`, at most 600, nine numbers each: x, y, px, py, r, rate, red, green, blue. Fine hairs of smoke, r 0.002 to 0.01.
- `impulses` on the water: `{ x, z, r, strength, hold, id }`. z: distance in front of the smoke. strength: peak slope, 0.02 a wisp, 0.25 a large plunge, above 0 pushes down first. `hold`: a standing dent, sent every step while it stands, at most 12, told apart by `id`.
- `sparks` born now: `{ x, y, vx, vy, life, size, colour, swirl, g, water }`. `water`: a drop, which gives no light of its own. size below 0: it blinks, `swirl` times a second. Against the bright sky of the dawn both look different from the night: a glowing spark is a hot core in a soft glow of its colour, a drop a dark bead with a glint.
- `pops`: bubbles that burst now, `{ x, y, r, colour, dens, vx, vy }`.
- `wipe`: null, or for some seconds after a change of theme how fast the old smoke goes.
- `params`: the theme's `p`, eased during a change of theme. All are explained at the top of `src/themes.js`.

### Frame object

- `emitters`, at most 24: `{ id, x, y, r, colour, glow, visible, submerged, kind }`. kind 0 a glowing core, 1 a bubble of air under water, 3 only figures.
- `lights`, at most 8, the weakest are left out: `{ x, y, z, r, colour, power, shadow, dir, cone, soft }`. z above 0 is in front of the smoke. power 1 lights smoke 0.3 units away to a middle brightness; a light 3 units or more away acts as moon or sky. `cone` above 0 makes it a beam. The emitter's `turn` must be the speed at which `dir` really changes, or the beam trembles between steps.
- `bubbles`, at most 24: `{ x, y, r, colour, fill, wobble, turn, thin, dome }`.
- `figs`, at most 192, twelve numbers each: birds, brushes, the black disc of The Eye, the firebird. Drawn over the smoke and mirrored with it.
- `heave`: boiling water, eight numbers a lump: x, z, radius, height, foam, seed, kind, age.
- `stars`: null, or eight numbers a star: across -1..1, up 0..1, size, strength, red, green, blue, phase. A phase below 0 is a shooting star: x, y, heading, length, colour. `stars.twinkle`: how strongly they twinkle, 0 in a picture that stands.
- `gain`, `slope`: brightness and steepness of the waves as the guard wants them. `twinkle`: how strongly the dust does, and how bright it is by night.

## Adding a theme

An entry in `themes.js`, plus, when it behaves in a new way, an object of that name in `CAST` in `sim.js`. A cast may have:

- `enter()`: what is there at the start. `habits(h)`: what it does by itself, called every step. `smoke()`: the colour of a puff.
- `rest: [from, to]`: seconds between events.
- `events` of its own, and `common: [...]`, the shared ones it also plays.
- `touch(emitter)`, `air(x, y, reach)`, `wet(x)`: taps on an emitter, in the air, on the water.
- `take(x, y, reach)`: null, or `{ name, move(x, y), end() }` for a gesture of its own. With it `hover(x, y, reach)`.
- `always(dt)` in real time, `fit(k, kt)` when the picture changes shape, `tune(params, f)` after every blend, f = how far the theme has faded in.

Fields of a theme that are not in `p`: `atDawn`, parameters that differ against the bright sky; `calm`, `hush`: smaller afterwaves, lower ripples above normal speed.

Random numbers come from the seeded streams only, and an effect that is switched off draws the same ones, so that nothing else changes.

## Flashing

`S.easy` eases between 0 (full effect) and 1 (calm): with the switch on, in a still picture and when the system asks for reduced motion. A new effect that flickers multiplies its calming by it. With the switch on, the guard looks at patches of the finished picture as well: when one comes near three flashes a second it lowers the drawn waves first, and only if that is not enough dims the picture. With it off there is no guard and nothing is read back.

## Shaders

- `sst()` instead of `smoothstep`, `ang(v)` instead of `atan`, and never a `pow` whose base can be negative: GLSL leaves these open, and some GPUs answer with black. `test/shader.test.cjs` watches over it.
- `detail` and `tear` read noise that is carried by the flow. In a tall, straight, fast column it is squeezed into stripes: keep `detail` at 0.25 or less there.
- Never write into a buffer that the GPU itself changes, such as the sparks: the driver would wait for it. New ones go through a small texture.
