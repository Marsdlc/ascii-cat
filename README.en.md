# ascii-cat

[简体中文](README.md) | English

Two cats made of text characters wander behind your web page, nap, and chase each other. The mouse is a
laser pointer: the cats stare at it, crouch low and pounce. Click the floor to toss them fish treats.
Plain JavaScript: no build step, no dependencies.

Demo: <https://cat.dulc.dev/>

![The cats chasing the laser dot, a handful of treats, then the light theme](demo.webp)

## Quick start

Add two lines to your page:

```html
<script type="module" src="https://cdn.jsdelivr.net/gh/Marsdlc/ascii-cat@main/src/ascii-cat.js"></script>
<ascii-cat fixed></ascii-cat>
```

Now there are cats behind the whole page. For cats in one spot (say, a post header), drop `fixed`
and give it a height:

```html
<ascii-cat style="height: 320px"></ascii-cat>
```

Add `data-cat-avoid` to your content and the cats walk around it and never nap on it; one that
wanders under the text fades out so it stays readable:

```html
<article data-cat-avoid>…</article>
```

To avoid the CDN, copy `src/` into your site and point `src` at it.

## Use the template

`index.html` is a ready-made one-page site: top nav, three pages, dark/light switch. Fork the
repo, change the title and the text, done.

Preview it over http (ES modules don't load from a double-clicked file):

```sh
python3 -m http.server 8899
# template:      http://127.0.0.1:8899/
# embed example: http://127.0.0.1:8899/examples/embed.html
```

## Options

### Attributes

| Attribute | What it does |
|---|---|
| `fixed` | fill the window, as the page background |
| `theme` | `auto` (follow the system, default), `dark`, `light` |
| `count`, `kittens` | how many grown cats and kittens; by default the two grown cats and no kittens |
| `species` | which creatures, comma-separated; default `cat` |
| `avoid` | CSS selector for elements the cats walk around; default `[data-cat-avoid]` |
| `no-feed` | clicks don't toss treats |
| `no-laser` | the pointer isn't a laser dot; the cats only glance at it |
| `keep` | a name: when the element leaves the page its cats are held, and the next element with the same name carries on with them. For client-side routing (Astro, Turbo…); a full reload still starts over |

### From JavaScript

```js
import { mount } from "./src/ascii-cat.js";

const cats = mount(document.body, {
  theme: "auto",
  species: [{ type: "cat", count: 2 }],
  palette: { dark: { page: [16, 16, 20] } },  // set to your page background
});

cats.feed(200, 150);            // toss treats at (200, 150)
cats.setTheme(true, { x, y });  // switch to light, spreading out from (x, y)
cats.destroy();                 // remove it
```

`mount` takes a `<canvas>` or any element (it adds a canvas inside). Pass `document.body` and it
fills the page. It returns `{ world, renderer, canvas, feed, setTheme, measure, destroy }`.

| Option | Default | What it does |
|---|---|---|
| `species` | `["cat"]` | as the attribute; also `{ type, count, kittens }` or a species object |
| `theme` | `"auto"` | as the attribute; after `setTheme()` it stops following the system |
| `avoid` | `"[data-cat-avoid]"` | as the attribute; `null` turns it off |
| `ignore` | links, buttons, inputs, `[data-cat-ignore]` | clicks here don't toss treats, and the laser dot hides over them |
| `feed` | `true` | click to toss treats |
| `laser` | `true` | the pointer is a laser dot |
| `fixed` | on when mounted on `<body>` | fill the window |
| `speed` | `1` | how fast everything moves; drops to 0.2× when the system asks for reduced motion |
| `palette` | `{}` | colour overrides; see `DARK` in `src/ascii-cat.js` and `COLORS` in `src/cat.js` for the keys |
| `onFrame` | | called after each frame |
| `world` | | the `world` from an earlier `mount` to carry on with, instead of new cats |

The canvas is transparent and the tiles are blended toward `bg`, so set `page` and `bg` in
`palette` close to your page background, or the cats won't match the page.

## Add a creature

Cats are the species that ships (`src/cat.js`). A species is an object with these functions:

```js
{
  name: "dog",
  colors: { dark: { … }, light: { … } },  // extra colours it uses
  seed(world) {},                          // create the first ones, push into world.creatures
  step(world, creature, dt) {},            // update one creature (120 times a second)
  draw(renderer, creature, time) {},       // draw it into renderer.grid
  grow(world) {},                          // optional: once a resize holds still 1.5 s, add or remove to suit
  landed(world, treat) {},                 // optional: a treat just hit the floor
  lying(world, treat) {},                  // optional: called on every update while a treat lies there
}
```

Each creature needs `species` (this object) and `depth` (lower ones are drawn first, under the
rest); set `gone = true` on one to remove it after the step. Register it with
`SPECIES.dog = (config) => ({ … })`, or pass it straight to the `species` option.

## How it works

- The simulation always runs 120 steps a second, so motion looks the same on 60 Hz and 144 Hz screens.
- Each cat is seen from above: a 15-node spine from nose to tail root that follows its head, plus a
  tail and four paws of their own. Every screen cell near it is checked against head, ears, body,
  tail, paws and whiskers and drawn as a tile with a character on it. The eyes and nose are stamped
  into one cell each, so a face never flickers as the head turns. Markings stick to the body, so
  stripes bend with it.
- The two cats are drawn from a pair of real American shorthairs, both silver classic tabbies: three
  lines down the back, a butterfly over the shoulders, a bullseye on each flank, an M on the
  forehead, and rings down the tail to a black tip. One is silver all over; the other is a little
  bigger, with heavier dark markings and a white muzzle, chest, belly and paws.
- They have their own temperaments. The silver one is lively and greedy: she rests less, runs more
  and gets the zoomies most; she is hungry again soon and never full, spots a treat from across the
  page, wakes up for one, and is always first there, sniffing about for more afterwards. The one
  with the white belly is clingy and playful: when the pointer comes to rest on the page she walks
  over, sits by it looking up with slow blinks, and follows it if it moves off; she tags after the
  other cat and settles down right beside her; she can hardly leave the laser dot alone, and is the
  one who starts the chasing and wrestling.
- Sitting, the body draws up and the haunches spread; loafing, the paws tuck in; asleep, it curls
  into a ball with the tail wrapped round and lets out the odd z. Walking has a gait that breaks
  into a gallop at speed, and leaves a fading trail of paw prints.
- Each cat has its own temperament and moves between strolling, roaming, sitting and looking about,
  grooming, loafing, sleeping when it's tired (stretching when it wakes), and tagging after another
  cat. Before it settles it finds an open spot: never on the text, never on another cat.
- The pointer is a laser dot. Cats nearby that are awake turn to watch it; the keen ones run over,
  crouch with the rump going, and pounce, batting at it if they land on it. Two at most go after it
  at once; the others watch. They tire of it after a while, and come back to it later.
- Treats: cats hear one land and come, the hungry first; full ones amble over or can't be bothered,
  and a sleeping one may not wake. Each treat takes a moment of head-down chewing, then a sniff
  about for more.
- When cats meet: head-on they touch noses, and then one may pounce on the other, they may wrestle,
  or they go their ways; side by side they race; one behind the other gives chase or tags along.
  Now and then one gets the zoomies and tears across the
  page, and running full tilt into a resting cat sends it leaping off with its fur on end.
- With reduced motion on, the cats move slower and treats still work. In forced-colours (high
  contrast) mode they are hidden.

## Files

| File | Contents |
|---|---|
| `src/ascii-cat.js` | engine: floor, paw prints and treats, laser dot, rendering, theme switch, `mount()`, `<ascii-cat>` |
| `src/cat.js` | the cats |
| `src/util.js` | shared maths |
| `index.html` | one-page template |
| `favicon.svg` | the template's tab icon |
| `demo.webp` | the demo animation in this README |
| `examples/embed.html` | embedding example |
| `fonts/` | Geist Mono, used by the template |

Browsers need ES modules, custom elements and `ResizeObserver`; the template also uses CSS
`color-mix()`. Any mainstream browser from the last few years is fine.

## Credits

Adapted from [stqfdyr/ascii-pond](https://github.com/stqfdyr/ascii-pond) (a koi pond): the engine,
rendering and template come from there. Inspired by
[stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks).

## License

MIT, see [`LICENSE`](LICENSE). The bundled Geist Mono font is SIL OFL 1.1, see
[`fonts/GEIST-LICENSE`](fonts/GEIST-LICENSE).
