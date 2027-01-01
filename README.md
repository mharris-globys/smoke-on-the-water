# Smoke on the Water

Generated smoke above dark, reflective water: ink that wells up and sinks in, fog, lightning, fireworks, birds, beams of light, lit from inside and mirrored in ripples. 23 themes, each by night and at a misty dawn. Raw WebGL2, no libraries, no build step, no network requests.

**To run it, open `index.html` in a browser.** A static file server works too. It needs WebGL 2 with half-float render targets.

**It contains flashing light.** Lightning, falling metal and glittering waves can flash more than three times a second. The page says so in one line when it starts. **Reduce flashing** in the controls turns that down; it is off by default, and always on when the system asks for reduced motion.

## Themes

| Theme | What it is |
|---|---|
| Ink Rise | Ink wells up from the water and blooms in still air |
| Ink Fall | Heavy ink sinks in from above in several colours and piles up on the water |
| RGB Echo | One plume, repeated twice: late, and not quite the same |
| Drunken Comet | A burning thing that cannot fly straight |
| Colour Vents | Columns of coloured smoke that turn on, breathe and turn off |
| Held Breath | Bubbles full of smoke that rise, wobble and let go |
| Dry Ice | Cold fog that pours down, meets the water and rolls out flat |
| Incense | Silk threads from embers on the water, straight until they waver and curl |
| Leviathan | Great bodies that leap, and the thick cords they leave in the air |
| Thunderhead | One huge slow mass, with lightning inside it |
| Flare Gun | One red flare over dark water, sinking under its own smoke |
| Quench | Molten drops, and the steam each one throws up |
| Smoke Rings | Rings that follow, slip through each other and part |
| Murmuration | A flock that turns as one, each bird drawing a hair of smoke |
| Night Shells | Shells climb out of the water and leave their arms hanging in smoke |
| Brushwork | Strokes written on still air, that hold and then come loose |
| Two Winds | Two sheets slide past each other and roll up along their seam |
| The Eye | Everything winds in towards one dark point. Press it, drag it, tap the lights |
| Lighthouse | Beams sweep through black fog, and the clumps throw long shadows |
| Aurora | Three curtains of light hang in folds, each repeating the one before it |
| Firebird | Wings of gold, crimson and violet that swoop over the water |
| Canon | One line, drawn by three voices one after the other |
| Far Shore | Three depths of mist and a low light that passes between them |

Everything comes from a seed; nothing loops.

## Controls

| Setting | Effect |
|---|---|
| Theme | One theme, or all in random order, about a minute each |
| Event | What the Play button plays: one event of this theme, or a mix |
| Speed | The theme's own, one of five constant speeds, or varying |
| Sparks, Glow of emitters, Water | As the theme, on or off; calm, normal or lively |
| Reduce flashing | Off by default, see above |
| Quality | Auto moves the resolution to hold 60 fps; Ultra, High and Low are fixed |
| Background | Night, misty dawn, or whichever the device uses |

| Key | Effect |
|---|---|
| Space | Freeze, or let it drift |
| p | Play an event |
| c, f, t | Controls, full screen, timings |

Choices are kept in this browser, apart from the event and Freeze. Reduced motion is not kept either: it follows the system, or the button for this visit.

## Gestures

| Input | Effect |
|---|---|
| Drag | Push the air, or draw on the water |
| Tap the air | A puff, or what the theme makes of it: a shell, a flare, a pour, a flash of lightning, a bird that flies there |
| Tap the water | Rings |
| Tap an emitter | Sets it off. A bubble pops |
| Quick stroke sideways | A gust in the themes that have one; on the water a skipping stone |
| Second finger | Lets everything go |

The Eye takes gestures of its own: press it and it pushes instead of pulling, drag it and it moves, tap a light to put it out, tap empty air for a new one. In Far Shore a tap in the upper sky brings a shooting star.

## Files

| File | Contents |
|---|---|
| `src/themes.js` | The themes: how smoke moves, its light, what emits it, which events it favours. All parameters are explained at the top |
| `src/sim.js` | Clock, emitters, events, sparks, lights, gestures. No GL, runs under Node |
| `src/shaders.js` | GLSL |
| `src/fluid.js` | The solver: air, smoke, heat, waves, sparks and dust on the GPU |
| `src/engine.js` | The picture, resolution control, flash guard, public interface |
| `src/page.js`, `page.css` | The page around it |
| `docs/INTERFACE.md` | What passes between these files, and how to add a theme |

Rules to keep when changing it:

- The water is a closed wall. No smoke below it, ever.
- Smoke never starts in mid-air by itself: it comes off the water, from beyond the edge, or from something one can see. Only a tap may do otherwise.
- Motion slows down, it never stops, except on Freeze and under reduced motion. Changes of speed take about three seconds.
- What happens does not depend on the frame rate: the scene moves in steps of 1/60 s.
- With Reduce flashing on, no patch of the picture may flash more than three times a second. Every new effect that flickers has to have a calm form, and the engine watches its own picture as a second line of defence.
- On Auto quality the resolution moves to hold 60 fps.
- With the system's reduced motion setting on, one finished picture stands still.

Measured on a laptop with Intel UHD graphics at 1920 x 1080, quality Auto: 60 fps in Far Shore, Firebird, Aurora, Lighthouse and Two Winds. Phones, tablets and touch input have not been tested on real devices.

## Checks

```
npm test          # the quick checks, under a minute
npm run test:all  # everything, some minutes: long runs of every theme
npm run format    # prettier
```

Nothing to install; run on Node 24. They cover the scene, the page's text and the exporter. The picture needs a real GPU: `test/view.html` is an empty page with the engine under manual control.

## Using the engine elsewhere

```
node tools/export-esm.mjs <directory>
```

This writes the five engine files as ES modules, formatted by the receiving project's prettier, and `source.json` with the commit they came from and a hash of each. Commit changes to `src/` first. Change the engine here and export again; do not edit the exported copies.

```js
const engine = SmokeEngine.create(canvas, { reduceFlashing: true }); // null without WebGL 2
engine.reset('aurora'); // a theme's id, and a seed if you like
engine.start();
```

## License

MIT, see `LICENSE`. The font has its own: `THIRD-PARTY-NOTICES.md`.
