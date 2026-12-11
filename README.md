# Fishjam Voucher

**A voucher you have to fish for.** Open the link and a [Fishjam](https://fishjam.io) voucher is
reeled up from the sea on a fishing line. Drag it through the water, scratch off the holographic
foil, and copy your code.

![A Fishjam voucher hanging on a fishing hook in sunlit water](docs/card.jpg)

Made by [Software Mansion](https://swmansion.com) with [TypeGPU](https://typegpu.com) and
[TypeGPU Kit](https://docs.swmansion.com/typegpu-kit/). Every pixel is drawn with WebGPU, from
shaders written in TypeScript. Physics by [Rapier](https://rapier.rs).

## What's in it

- **A card on a line.** A rope of three Rapier bodies runs from a rod far above the view down to
  the card's hole. The fisher reels it up, resists when you pull, and reels the slack back in. The
  card swings, twirls about the line and turns like a wheel as you drag it, slowed by the water.
- **A scratch-off foil.** Holographic silver with glitter that glints as the card turns.
  Scratches are stamped into a mask on the GPU. Once most of the foil is gone, the rest burns
  away and the code can be copied.
- **Underwater light.** Caustics ripple over the card, sun shafts fan down from the surface, and
  bubbles and marine snow drift by. A bloom pass makes the glints glow.
- **A printed card.** Painted on 2D canvases in DM Sans. The discount is in dark polished silver,
  and the Software Mansion logo has a holographic sheen after Balatro's Holographic cards.
- **Used vouchers come up weathered**, the code on show: bitten by a fish, stained, scratched,
  overgrown with algae, with barnacles on a corner.
- **No voucher? Junk.** A link with no voucher behind it brings up an old boot or a soda can
  instead. They are raymarched signed-distance shapes, mossy and crusted with barnacles.

| A used voucher                                                     | No voucher at all                                        |
| ------------------------------------------------------------------ | -------------------------------------------------------- |
| ![A bitten, weathered voucher on the hook](docs/used.jpg)          | ![An old soda can on the hook](docs/junk.jpg)            |

## How it's made

- **[TypeGPU](https://typegpu.com)**: every shader is a TypeScript function marked
  `'use gpu'`. It is typechecked with the rest of the code and compiled to WGSL.
- **[TypeGPU Kit](https://docs.swmansion.com/typegpu-kit/)**: the scene around those shaders:
  - render targets with 4× MSAA in HDR, and a custom camera;
  - physically based lighting with an image-based environment;
  - GPU particles for the bubbles, marine snow and foil flakes;
  - world-space lines for the fishing line and hook;
  - bloom, tone mapping and the final pass.
- **[Rapier](https://rapier.rs)**: the rope and card, stepped at a fixed 60 Hz and interpolated
  between steps. It loads on its own while the page starts, so the water shows right away and the
  bare line hangs in it until the catch is ready.

## Run it

You need Node 22 or newer, [pnpm](https://pnpm.io), and a browser with WebGPU: a recent Chrome,
Edge or Safari.

```sh
pnpm install
pnpm dev        # then open http://localhost:5173/FJAM-7K2Q-XW4D
```

The path makes the voucher up:

| Path                        | What comes up on the line                        |
| --------------------------- | ------------------------------------------------ |
| `/FJAM-7K2Q-XW4D`           | A voucher with that code, 10% off for six months |
| `/FJAM-7K2Q-XW4D/25`        | 25% off                                          |
| `/FJAM-7K2Q-XW4D/25/3`      | 25% off for the first three months               |
| `/FJAM-7K2Q-XW4D/25/1`      | 25% off for your first month                     |
| `/FJAM-7K2Q-XW4D/25/0`      | 25% off on every payment                         |
| `/FJAM-7K2Q-XW4D/used`      | A used voucher, scratched and weathered          |
| `/FJAM-7K2Q-XW4D/25/3/used` | Any of the above, used                           |
| `/garbage`                  | Junk: an old boot or a soda can                  |
| `/`                         | Nothing: an empty ocean                          |

Drag the card about, scratch the foil to reveal the code, then tap it to copy it.
`pnpm build` builds it into `dist/`, and `pnpm preview` serves that build.

## Where things are

| File              | What it does                                                                        |
| ----------------- | ----------------------------------------------------------------------------------- |
| `src/main.ts`     | The page: running the scene, the hint, copying the code, pointer input              |
| `src/scene.ts`    | The Kit scene: water, camera, passes, bloom and finish, and the catch joining it    |
| `src/voucher.ts`  | The voucher, from the path                                                          |
| `src/catch.ts`    | The voucher on its line: card, scratching, revealing and copying, dragging          |
| `src/junk.ts`     | Junk on the line: a raymarched boot or can                                          |
| `src/card.ts`     | The card's mesh and shader: printed faces, hole, foil, a used card's weathering     |
| `src/art.ts`      | The card's art and the foil's print, painted on 2D canvases                         |
| `src/physics.ts`  | The Rapier rope, the reel-in, dragging and holding                                  |
| `src/line.ts`     | The fishing line and hook: Kit `lines` along a Catmull-Rom curve                    |
| `src/scratch.ts`  | The scratch mask: strokes stamped into a texture, and how much is scratched         |
| `src/water.ts`    | Underwater light, the backdrop, caustics, sun shafts                                |
| `src/life.ts`     | Bubbles and marine snow: Kit `particles`                                            |
| `src/flakes.ts`   | Flakes of foil scratched off: Kit `particles`                                       |
| `src/layout.ts`   | Shared measurements and brand colours                                               |
| `src/style.css`   | The page's controls: the hint, the code to copy, the toast                          |

## License

The code is [Apache-2.0](LICENSE). DM Sans is under the
[SIL Open Font License](src/fonts/OFL.txt). The Fishjam and Software Mansion names and logos are
trademarks of Software Mansion and are not covered by the code's license.

Fishjam is a [Software Mansion](https://swmansion.com) product. Build real-time video and audio
apps with it at [fishjam.io](https://fishjam.io).
