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
- **The [Fishjam design system](https://github.com/fishjam-cloud/design-system)**: the page's few
  controls, such as the copy pill and the toast.

## Run it

You need Node 22 or newer, [pnpm](https://pnpm.io), and a browser with WebGPU: a recent Chrome,
Edge or Safari.

```sh
pnpm install
pnpm dev        # http://localhost:5173/FJAM-7K2Q-XW4D
```

Without a voucher server, `pnpm dev` makes up a demo voucher. The path is its code, for 10% off
for six months. `/garbage` brings up junk, and `/` is an empty ocean.

## Vouchers and the voucher server

The path is the voucher's id. The page looks it up on a voucher server, whose origin is set when
the page is built:

```sh
VITE_VOUCHER_SERVER=https://api.example.com pnpm build   # typecheck and build into dist/
```

A build fails without it. The page asks `GET {VITE_VOUCHER_SERVER}/api/v1/vouchers/{id}`, where
`{id}` is 26 lowercase letters and digits, and expects:

```json
{ "code": "FISHJAM10", "type": "percent", "amount": "10", "currency": null, "months": 6, "used": false }
```

- **`type`**: `percent`, `fixed` or `fixed_per_seat`. For a fixed discount, `amount` is in
  currency units and `currency` is an ISO code, such as `"50.00"` and `"USD"`.
- **`months`**: 1 when the discount applies once, `null` when it applies for good.
- **`used: true`**: the weathered card.
- **A 404**: junk saying the link leads nowhere.
- **Anything else, or no answer within 10 seconds**: junk saying to try again.

The server must allow the page's origin through CORS.

## Hosting

The build is static files. Any host works if it serves `index.html` for every path that isn't a
file, since each path is a voucher id. `node scripts/precompress.mjs dist` writes `.br` and `.gz`
files next to the large assets, for hosts that serve precompressed files. The largest is the
physics engine, about 4.3 MB raw and 1.2 MB with brotli.

The `Dockerfile` builds it and serves it with [Caddy](https://caddyserver.com), precompressed and
cached:

```sh
docker build --build-arg VITE_VOUCHER_SERVER=https://api.example.com -t fishjam-voucher .
docker run --rm -p 8080:80 fishjam-voucher                                # http://localhost:8080
docker run --rm -p 80:80 -p 443:443 -e SITE_ADDRESS=voucher.example.com fishjam-voucher   # HTTPS
```

## Where things are

| File              | What it does                                                                        |
| ----------------- | ----------------------------------------------------------------------------------- |
| `src/main.ts`     | The page: hosting the scene, the hint, copying the code, pointer input              |
| `src/scene.ts`    | The Kit scene: water, camera, passes, bloom and finish, and the catch joining it    |
| `src/voucher.ts`  | The voucher id from the path, looked up on the voucher server                       |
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
| `src/style.css`   | The page's controls, from design-system tokens and primitives                       |
| `src/fishjam.css` | The Fishjam design system, synced into the repository: never edit it here           |

`src/fishjam.css` and `src/fonts/` are copied from the
[design system](https://github.com/fishjam-cloud/design-system) by its `pnpm sync`, as
`fishjam-design-system.json` says. `node scripts/fishjam-design-system-check.mjs` fails if they
were edited by hand. To update them, sync again from there.

## License

The code is [Apache-2.0](LICENSE). DM Sans is under the
[SIL Open Font License](src/fonts/OFL.txt). The Fishjam and Software Mansion names and logos are
trademarks of Software Mansion and are not covered by the code's license.

Fishjam is a [Software Mansion](https://swmansion.com) product. Build real-time video and audio
apps with it at [fishjam.io](https://fishjam.io).
