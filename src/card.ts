import { cameras, passes, shading, type images } from '@typegpu/kit';
import { randf, perlin2d } from '@typegpu/noise';
import { d, std, type TgpuRoot, type TgpuSampler, type TgpuTextureView } from 'typegpu';
import { mat4 } from 'wgpu-matrix';
import { linear } from './color.ts';
import { BADGE_UV, BRAND, CARD, FOIL, FOIL_SIZE, HEADER, HOLE, HOLE_Y, SLOT } from './layout.ts';
import type { Pose } from './physics.ts';

const W = CARD.halfWidth;
const H = CARD.halfHeight;

const CardVertex = d.struct({ position: d.vec3f, face: d.f32, normal: d.vec3f, uv: d.vec2f });
const FRONT = 0;
const BACK = 1;
const EDGE = 2;

/** Points around the rounded outline, counter-clockwise seen from the front, with their normals. */
function outline(perCorner: number) {
  const corners = [
    [W - CARD.radius, -(H - CARD.radius), -Math.PI / 2],
    [W - CARD.radius, H - CARD.radius, 0],
    [-(W - CARD.radius), H - CARD.radius, Math.PI / 2],
    [-(W - CARD.radius), -(H - CARD.radius), Math.PI],
  ] as const;
  return corners.flatMap(([cx, cy, from]) =>
    Array.from({ length: perCorner }, (_, i) => {
      const a = from + ((Math.PI / 2) * i) / (perCorner - 1);
      return { x: cx + Math.cos(a) * CARD.radius, y: cy + Math.sin(a) * CARD.radius, nx: Math.cos(a), ny: Math.sin(a) };
    }),
  );
}

/** A slab with rounded corners: front and back fans, the edge between them, and the hole's wall. */
function cardMesh() {
  const ring = outline(10);
  const uvOf = (x: number, y: number, mirrored: boolean) =>
    d.vec2f(mirrored ? 0.5 - x / (2 * W) : 0.5 + x / (2 * W), 0.5 - y / (2 * H));
  const vertices: d.Infer<typeof CardVertex>[] = [];
  const add = (x: number, y: number, z: number, face: number, normal: d.v3f) =>
    vertices.push({ position: d.vec3f(x, y, z), face, normal, uv: uvOf(x, y, face === BACK) });
  const T = CARD.halfDepth;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    add(0, 0, T, FRONT, d.vec3f(0, 0, 1));
    add(a.x, a.y, T, FRONT, d.vec3f(0, 0, 1));
    add(b.x, b.y, T, FRONT, d.vec3f(0, 0, 1));
    add(0, 0, -T, BACK, d.vec3f(0, 0, -1));
    add(b.x, b.y, -T, BACK, d.vec3f(0, 0, -1));
    add(a.x, a.y, -T, BACK, d.vec3f(0, 0, -1));
    const na = d.vec3f(a.nx, a.ny, 0);
    const nb = d.vec3f(b.nx, b.ny, 0);
    add(a.x, a.y, T, EDGE, na);
    add(a.x, a.y, -T, EDGE, na);
    add(b.x, b.y, -T, EDGE, nb);
    add(a.x, a.y, T, EDGE, na);
    add(b.x, b.y, -T, EDGE, nb);
    add(b.x, b.y, T, EDGE, nb);
  }
  // The hole's wall faces its centre, wound the other way round from the outer edge
  const around = 24;
  for (let i = 0; i < around; i++) {
    const a0 = (Math.PI * 2 * i) / around;
    const a1 = (Math.PI * 2 * (i + 1)) / around;
    const [ax, ay] = [Math.cos(a0) * HOLE.radius, HOLE_Y + Math.sin(a0) * HOLE.radius];
    const [bx, by] = [Math.cos(a1) * HOLE.radius, HOLE_Y + Math.sin(a1) * HOLE.radius];
    const na = d.vec3f(-Math.cos(a0), -Math.sin(a0), 0);
    const nb = d.vec3f(-Math.cos(a1), -Math.sin(a1), 0);
    add(ax, ay, T, EDGE, na);
    add(bx, by, -T, EDGE, nb);
    add(ax, ay, -T, EDGE, na);
    add(ax, ay, T, EDGE, na);
    add(bx, by, T, EDGE, nb);
    add(bx, by, -T, EDGE, nb);
  }
  return vertices;
}

/** What changes from frame to frame. */
const CardState = d.struct({
  model: d.mat4x4f,
  /** How far the sea has worn the card, from 0 to 1: a used voucher's. */
  damage: d.f32,
  /** Burns the remaining foil away, from 0 to 1. */
  reveal: d.f32,
  /** Lights the code up after a copy, from 1 fading to 0. */
  flash: d.f32,
});

const Corner = d.struct({
  position: d.vec4f,
  world: d.vec3f,
  normal: d.vec3f,
  uv: d.vec2f,
  face: d.f32,
});
/** A pixel's colour, and how much of it the card covers: a weathered card's bite edge is soft. */
const Seen = d.struct({ color: d.vec4f, cover: d.f32 });

/** Signed distance to a box with rounded corners. */
const roundedBox = (p: d.v2f, half: d.v2f, r: number) => {
  'use gpu';
  const q = std.abs(p) - half + r;
  return std.length(std.max(q, d.vec2f())) + std.min(std.max(q.x, q.y), 0) - r;
};

/** Card-local position, in world units with +y up, of a card uv. */
const localOf = (uv: d.v2f) => {
  'use gpu';
  return d.vec2f((uv.x - 0.5) * 2 * W, (0.5 - uv.y) * 2 * H);
};

const FOIL_CENTER = d.vec2f((FOIL.x + FOIL.w / 2 - 0.5) * 2 * W, (0.5 - FOIL.y - FOIL.h / 2) * 2 * H);
const FOIL_HALF = d.vec2f(FOIL_SIZE.w / 2, FOIL_SIZE.h / 2);
const FOIL_RADIUS = FOIL.radius * 2 * H;
const FOIL_ORIGIN = d.vec2f(FOIL.x, FOIL.y);
const FOIL_SPAN = d.vec2f(FOIL.w, FOIL.h);
const SLOT_CENTER = d.vec2f((SLOT.x - 0.5) * 2 * W, (0.5 - SLOT.y) * 2 * H);
const SLOT_HALF = d.vec2f(SLOT.halfW * 2 * W, SLOT.halfH * 2 * H);
/** Where the glints on the foil catch the light from. */
const GLINT = std.normalize(d.vec3f(-0.45, 0.6, 0.65));
const SILVER = d.vec3f(0.78, 0.8, 0.85);
/** The discount's dark, polished silver, which reads clearly on the cream and catches the light. */
const DARK_SILVER = d.vec3f(0.22, 0.23, 0.25);
/** The logo's bright, polished silver: light, since polished metal shows the water it reflects. */
const BRIGHT_SILVER = d.vec3f(0.95, 0.96, 0.98);
/** Where the logo is, in card uv, and the tints its holographic sheen runs through. */
const BADGE_ORIGIN = d.vec2f(BADGE_UV.left, BADGE_UV.top);
const BADGE_SPAN = d.vec2f(BADGE_UV.width, BADGE_UV.height);
const HOLO_ROSE = d.vec3f(1, 0.62, 0.72);
const HOLO_VIOLET = d.vec3f(0.82, 0.72, 1);
const HOLO_CYAN = d.vec3f(0.62, 0.92, 1);
const INK = linear(BRAND.night);
/** The card stock's cut edge: the cream, a little shaded. */
const CREAM = linear(BRAND.cream);
const EDGE_COLOR = d.vec3f(CREAM.x * 0.8, CREAM.y * 0.8, CREAM.z * 0.8);
const BLUE = linear(BRAND.blue);
const YELLOW = linear(BRAND.yellow);
/** A card that has lain in the sea: its ink washed out, browned stains, algae and barnacles. */
const WASHED = d.vec3f(CREAM.x * 0.84, CREAM.y * 0.79, CREAM.z * 0.66);
const STAIN = d.vec3f(0.84, 0.7, 0.5);
/** The dull grey-green the sea leaves on everything. */
const GRIME = d.vec3f(0.66, 0.69, 0.63);
const ALGAE = linear('#5C6A2C');
const ALGAE_DARK = linear('#262F18');
const SHELL = linear('#A39A86');
const SHELL_HOLLOW = linear('#5A5246');
const CARD_HALF = d.vec2f(W, H);
/** Where a fish bit into the card's right side: the bite's centre, just off the edge, and its radius. */
const BITE_CENTER = d.vec2f(W + 0.1, 0.05);
const BITE_RADIUS = 0.36;

/** The holographic tint at `w`, from rose at 0 through violet to cyan at 1. */
const holoTint = (w: number) => {
  'use gpu';
  return std.mix(std.mix(HOLO_ROSE, HOLO_VIOLET, std.saturate(w * 2)), HOLO_CYAN, std.saturate(w * 2 - 1));
};

/**
 * The logo's holographic chrome at `bq`, its own coordinates with its height 1, seen along `slant`,
 * the view laid in the card's plane: a bright band near its top, a darker middle and a softer light
 * low down, and a sheen after Balatro's Holographic cards, all sliding as the card tilts and
 * twirls so it glints. The sheen is an interference field whose broad bands tint it from rose
 * through violet to cyan, crossed by a lattice of fine, brighter lines in the opposite tint.
 */
const badgeChrome = (bq: d.v2f, slant: d.v3f) => {
  'use gpu';
  const across = bq.y + std.dot(slant, d.vec3f(0.5, 1.4, 0));
  const high = (across - 0.22) / 0.2;
  const low = (across - 0.86) / 0.14;
  const chrome = 0.5 + 0.5 * std.exp(-high * high) + 0.25 * std.exp(-low * low);
  const lean = std.dot(slant, d.vec3f(1.3, 0.4, 0));
  const t = lean * 900 + std.dot(slant, d.vec3f(-0.3, 1.1, 0)) * 400;
  const fp = (bq - d.vec2f(HEADER.badgeAspect / 2, 0.5)) * 110;
  const f1 = fp + d.vec2f(std.sin(-t / 143.634), std.cos(-t / 99.4324)) * 50;
  const f2 = fp + d.vec2f(std.cos(t / 53.1532), std.cos(t / 61.4532)) * 50;
  const f3 = fp + d.vec2f(std.sin(-t / 87.53218), std.sin(-t / 49)) * 50;
  const field =
    (1 +
      std.cos(std.length(f1) / 19.483) +
      std.sin(std.length(f2) / 33.155) * std.cos(f2.y / 15.73) +
      std.cos(std.length(f3) / 27.193) * std.sin(f3.x / 21.92)) /
    2;
  const bands = 0.5 + 0.5 * std.cos(lean * 10.4 + (field - 0.5) * 3.14);
  const lattice =
    std.max(
      std.max(std.max(7 * std.abs(std.cos(bq.x * 10.5)) - 6, 0), std.max(7 * std.cos(bq.y * 22) - 6, 0)),
      std.max(7 * std.cos((bq.x + bq.y) * 8) - 6, 0),
    ) * 0.5;
  const tint = std.mix(holoTint(bands), holoTint(1 - bands) * 1.25, std.saturate(lattice * 2));
  return std.mix(BRIGHT_SILVER, BRIGHT_SILVER * tint, 0.7) * chrome;
};

/**
 * The card's own position, in world units with +y up, at a uv of `face`: the back's art, and so
 * its uv, is mirrored.
 */
const cardAt = (uv: d.v2f, face: number) => {
  'use gpu';
  const p = localOf(uv);
  return d.vec2f(std.select(p.x, -p.x, face > 0.5 && face < 1.5), p.y);
};

/**
 * How far `q` is from the bite a fish took out of the card's side, below 0 inside it: its rim
 * notched by teeth, round notches with sharp points between them.
 */
const biteEdge = (q: d.v2f) => {
  'use gpu';
  const off = q - BITE_CENTER;
  const teeth = 0.024 * std.abs(std.sin(std.atan2(off.y, off.x) * 9));
  return std.length(off) - BITE_RADIUS - teeth;
};

/**
 * One layer of fine scratches, in cells of `1 / scale` world units: most cells hold a short
 * straight scratch at a random angle. Gives how much of a scratch covers `q`, from 0 to 1.
 */
const scratchLayer = (q: d.v2f, scale: number, shift: number) => {
  'use gpu';
  const at = q * scale + shift;
  randf.seed2(std.floor(at) * 0.071 + shift);
  const angle = randf.sample() * 3.1416;
  const offset = (randf.sample() - 0.5) * 0.4;
  const length = 0.25 + randf.sample() * 0.55;
  const present = std.step(0.55, randf.sample());
  const local = std.fract(at) - 0.5;
  const along = d.vec2f(std.cos(angle), std.sin(angle));
  const across = std.abs(std.dot(local, d.vec2f(-along.y, along.x)) - offset);
  const width = 0.0035 * scale;
  return (
    present *
    (1 - std.smoothstep(width * 0.5, width, across)) *
    (1 - std.smoothstep(length * 0.4, length * 0.5, std.abs(std.dot(local, along))))
  );
};

/**
 * A barnacle of radius `r` at `at` on the card, at `q`: how much of it covers `q`, its crater, and
 * the slope of its shell, for the light.
 */
const barnacleOn = (q: d.v2f, at: d.v2f, r: number) => {
  'use gpu';
  const off = (q - at) / r;
  const k = std.length(off);
  const cover = 1 - std.smoothstep(0.82, 1, k);
  const hollow = 1 - std.smoothstep(0.28, 0.4, k);
  return d.vec4f(cover, hollow, off * (cover - hollow * 2) * 0.9);
};

/** A cluster of barnacles crusting the card's bottom left corner, as `barnacleOn` gives one. */
const barnaclesAt = (q: d.v2f) => {
  'use gpu';
  const corner = q + CARD_HALF;
  let crust = barnacleOn(corner, d.vec2f(0.17, 0.12), 0.045);
  const b = barnacleOn(corner, d.vec2f(0.255, 0.085), 0.03);
  crust = std.select(crust, b, b.x > crust.x);
  const c = barnacleOn(corner, d.vec2f(0.12, 0.215), 0.034);
  crust = std.select(crust, c, c.x > crust.x);
  const e = barnacleOn(corner, d.vec2f(0.3, 0.16), 0.024);
  crust = std.select(crust, e, e.x > crust.x);
  const f = barnacleOn(corner, d.vec2f(0.075, 0.09), 0.022);
  return std.select(crust, f, f.x > crust.x);
};

/**
 * `m` on a card that has lain in the sea, `damage` of the way from new: its print washed out and
 * stained, with darker tide lines, fine scratches, its metals dulled, algae creeping in from the
 * edges, and on its front, barnacles on a corner. `q` is where on the card, as `cardAt` gives it.
 */
const weather = (m: d.Infer<typeof shading.Material>, q: d.v2f, onFront: boolean, damage: number) => {
  'use gpu';
  const soak = perlin2d.sample(q * 1.7 + 11.3) * 0.5 + 0.5;
  const stained = std.smoothstep(0.56, 0.68, soak);
  const tide = 1 - std.smoothstep(0, 0.02, std.abs(soak - 0.56));
  let worn = std.mix(m.color, WASHED, 0.25 + stained * 0.2);
  worn = worn * std.mix(d.vec3f(1), STAIN, stained * 0.55) * (1 - tide * 0.15) * GRIME;
  // Fine scratches, paler where they wore through the ink and the shine
  const scratch = std.max(scratchLayer(q, 3.2, 0.3), scratchLayer(q, 5.3, 1.7));
  worn = std.mix(worn, worn * 1.35 + 0.04, scratch * 0.5);
  const edgeIn = -roundedBox(q, CARD_HALF, CARD.radius);
  const reach = 0.05 + 0.13 * std.smoothstep(0.2, -1, q.y / H);
  const patchy = perlin2d.sample(q * 6 + 3.3) * 0.5 + 0.5;
  const algae = (1 - std.smoothstep(reach * 0.4, reach, edgeIn)) * std.smoothstep(0.42, 0.6, patchy);
  worn = std.mix(worn, std.mix(ALGAE_DARK, ALGAE, patchy), algae * 0.9);
  const crust = barnaclesAt(q) * std.select(d.f32(0), d.f32(1), onFront);
  worn = std.mix(worn, std.mix(SHELL * (0.75 + patchy * 0.3), SHELL_HOLLOW, crust.y * 0.7), crust.x);
  const rough = std.max(std.max(algae, crust.x), scratch * 0.6);

  const out = shading.Material(m);
  out.color = std.mix(m.color, worn, damage);
  out.roughness = std.mix(m.roughness, std.max(m.roughness + 0.3, rough * 0.95), damage);
  out.metallic = m.metallic * (1 - damage * (0.45 + rough * 0.55));
  out.emission = m.emission * (1 - damage * 0.7);
  return out;
};

/** The MSAA samples a pixel keeps when `cover` of it is the card's: none, one, two, three or all. */
const coverageMask = (cover: number) => {
  'use gpu';
  const samples = std.round(cover * 4);
  if (samples > 3.5) return d.u32(0xffffffff);
  if (samples > 2.5) return d.u32(7);
  if (samples > 1.5) return d.u32(3);
  if (samples > 0.5) return d.u32(1);
  return d.u32(0);
};

/** How far the slot cuts into the card at a card uv, below 0 inside it. */
const slotDistance = (uv: d.v2f) => {
  'use gpu';
  return roundedBox(localOf(uv) - SLOT_CENTER, SLOT_HALF, SLOT_HALF.y);
};

interface CardTextures {
  front: images.Texture;
  back: images.Texture;
  ink: images.Texture;
  /**
   * Where the front is metal: red for the dark silver discount, green for the bright silver
   * Software Mansion logo.
   */
  metal: images.Texture;
}

/**
 * The voucher card: a rounded slab that follows the physics pose, printed front and back, with a
 * holographic scratch-off foil over the code that the scratch mask wears away.
 */
export function createCard(
  root: TgpuRoot,
  textures: CardTextures,
  mask: TgpuTextureView<d.WgslTexture2d<d.F32>>,
  smooth: TgpuSampler,
  options: { weathered: boolean },
) {
  const vertices = cardMesh();
  const mesh = root.createReadonly(d.arrayOf(CardVertex, vertices.length), vertices);
  const state = root.createUniform(CardState);
  const front = textures.front.createView(d.texture2d(d.f32));
  const back = textures.back.createView(d.texture2d(d.f32));
  const ink = textures.ink.createView(d.texture2d(d.f32));
  const metal = textures.metal.createView(d.texture2d(d.f32));

  const at = (vertexIndex: number) => {
    'use gpu';
    const v = mesh.$[vertexIndex];
    const model = state.$.model;
    const world = (model * d.vec4f(v.position, 1)).xyz;
    const normal = (model * d.vec4f(v.normal, 0)).xyz;
    return Corner({ position: cameras.toClip(world), world, normal, uv: d.vec2f(v.uv), face: v.face });
  };

  const pixelOf = (c: d.Infer<typeof Corner>) => {
    'use gpu';
    const n = std.normalize(c.normal);
    const point = shading.pointAt(c.world, n);
    const isFront = c.face < 0.5;
    const isBack = c.face > 0.5 && c.face < 1.5;

    // Sample and differentiate before anything branches
    const fuv = (c.uv - FOIL_ORIGIN) / FOIL_SPAN;
    const shadowAt = fuv - d.vec2f(0.004, 0.03);
    const printed = std.textureSample(front.$, smooth.$, c.uv);
    const backside = std.textureSample(back.$, smooth.$, c.uv);
    const inked = std.textureSample(ink.$, smooth.$, fuv).x;
    const scratched = std.textureSample(mask.$, smooth.$, fuv).x;
    const scratchedAbove = std.textureSample(mask.$, smooth.$, shadowAt).x;
    const metals = std.textureSample(metal.$, smooth.$, c.uv) * std.select(d.f32(0), d.f32(1), isFront);
    const lettering = metals.x;
    const badge = metals.y;
    const p = localOf(c.uv);
    const foilEdge = roundedBox(p - FOIL_CENTER, FOIL_HALF, FOIL_RADIUS);
    const aa = std.max(std.fwidth(foilEdge), 0.0005);
    const shadowEdge = roundedBox(localOf(shadowAt * FOIL_SPAN + FOIL_ORIGIN) - FOIL_CENTER, FOIL_HALF, FOIL_RADIUS);

    // The foil left on the card: not scratched, and not yet burnt away by the reveal, which only
    // needs working out on and around the foil
    let kept = d.f32(1);
    if (state.$.reveal > 0 && std.min(foilEdge, shadowEdge) < aa) {
      const reveal = state.$.reveal * 1.35;
      const grain = perlin2d.sample(fuv * d.vec2f(9, 3)) * 0.5 + 0.5;
      kept = std.smoothstep(reveal - 0.18, reveal, grain);
    }
    const shape = std.saturate(0.5 - foilEdge / aa) * std.select(d.f32(0), d.f32(1), isFront);
    const foil = shape * (1 - std.smoothstep(0.3, 0.7, scratched)) * kept;
    const shadow =
      std.saturate(0.5 - shadowEdge / aa) * (1 - std.smoothstep(0.3, 0.7, scratchedAbove)) * kept;

    // Paper: printed art, darkened in the foil's shadow and around the slot
    const rim = 1 - std.smoothstep(0, 0.025, slotDistance(c.uv));
    let paper = std.select(EDGE_COLOR, std.select(backside.xyz, printed.xyz, isFront), isFront || isBack);
    paper = paper * (1 - rim * 0.45) * (1 - shadow * (1 - foil) * 0.35 * std.select(d.f32(0), d.f32(1), isFront));

    // Foil: holographic silver that shifts with the angle it is seen at, with printed ink, and
    // glitter: a tilted flake per cell that glints when it mirrors the light. Only where it is left.
    let sheet = d.vec3f();
    let sparkle = d.f32(0);
    if (foil > 0) {
      const facing = std.saturate(std.dot(point.view, n));
      const hue = facing * 1.7 + fuv.x * 0.9 + fuv.y * 0.35;
      const rainbow = std.cos((d.vec3f(hue) + d.vec3f(0, 0.33, 0.67)) * 6.2831) * 0.5 + 0.5;
      sheet = std.mix(std.mix(SILVER, SILVER * (rainbow * 0.7 + 0.5), 0.6), INK, inked * 0.85);
      const cells = fuv * d.vec2f(230, 72);
      randf.seed2(std.floor(cells) * 0.013 + 0.17);
      const tilt = d.vec3f(randf.sample(), randf.sample(), randf.sample()) - 0.5;
      const mirrored = std.reflect(point.view * -1, std.normalize(n + tilt * 0.7));
      const glint = std.pow(std.saturate(std.dot(mirrored, GLINT)), 90);
      const round = 1 - std.smoothstep(0.2, 0.45, std.length(std.fract(cells) - 0.5));
      sparkle = glint * round * (1 - inked) * foil * 7;
    }

    // The edge where the reveal burns the foil, and a flash on the code once copied
    const burning =
      kept * (1 - kept) * 4 * shape * (1 - std.smoothstep(0.3, 0.7, scratched)) * (1 - state.$.damage);
    const flash = state.$.flash * shape * (1 - foil) * 0.6;

    // The logo's holographic chrome, only where the logo is
    let badgeHolo = d.vec3f();
    if (badge > 0) {
      const slant = point.view - n * std.dot(point.view, n);
      badgeHolo = badgeChrome(((c.uv - BADGE_ORIGIN) / BADGE_SPAN) * d.vec2f(HEADER.badgeAspect, 1), slant);
    }

    // The discount is polished dark silver and the logo bright: metals that shine with what they
    // reflect
    const material = shading.Material();
    material.color = std.mix(std.mix(std.mix(paper, DARK_SILVER, lettering), badgeHolo, badge), sheet, foil);
    const sheen = 0.22 + inked * 0.33;
    material.roughness = 0.34 + (0.2 - 0.34) * lettering + (0.22 - 0.34) * badge + (sheen - 0.34) * foil;
    // The chrome glows a little, so it reads as bright silver whatever the water around reflects
    const badgeGlow = badgeHolo * 0.22 * badge;
    material.emission = d.vec3f(sparkle) + badgeGlow + YELLOW * burning * 2.5 + BLUE * flash;
    material.metallic = foil * (1 - inked * 0.85) + lettering + badge;
    material.occlusion = 1;

    // A used card has lain in the sea: weathered, its barnacles catching the light as bumps, and
    // bitten, its bite's rim covering a share of each pixel so it is smooth
    let lit = shading.Material(material);
    let litNormal = d.vec3f(n);
    let cover = d.f32(1);
    const damage = state.$.damage;
    if (damage > 0) {
      const q = cardAt(c.uv, c.face);
      lit = weather(material, q, isFront, damage);
      const bump = barnaclesAt(q).zw * std.select(d.f32(0), d.f32(1), isFront) * damage;
      const across = (state.$.model * d.vec4f(1, 0, 0, 0)).xyz;
      const up = (state.$.model * d.vec4f(0, 1, 0, 0)).xyz;
      litNormal = std.normalize(n + across * bump.x + up * bump.y);
      const edge = biteEdge(q);
      cover = std.saturate(0.5 + edge / std.max(std.fwidth(edge), 0.0001));
    }
    return Seen({ color: d.vec4f(shading.shade(lit, shading.pointAt(c.world, litNormal)), 1), cover });
  };

  const drawing = passes.drawing({
    Vertex: Corner,
    at,
    pixelOf,
    flat: ['face'],
    cutout: (c: d.Infer<typeof Corner>) => {
      'use gpu';
      return c.face < 1.5 && slotDistance(c.uv) < 0;
    },
    // Only as many samples as the card covers: all but at a weathered card's bite
    sampleMask: (_c: d.Infer<typeof Corner>, pixel: d.Infer<typeof Seen>) => {
      'use gpu';
      return coverageMask(pixel.cover);
    },
    color: passes.shaded,
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    draw: (pass) => pass.draw(vertices.length),
    label: 'card',
  });

  const model = d.mat4x4f();
  const values = { model, damage: options.weathered ? 1 : 0, reveal: 0, flash: 0 };

  return {
    drawing,
    /** Moves the card to `pose` and sets its foil, for this frame. */
    update(pose: Pose, reveal: number, flash: number) {
      mat4.fromQuat(pose.rotation, model);
      mat4.setTranslation(model, pose.position, model);
      values.reveal = reveal;
      values.flash = flash;
      state.write(values);
    },
  };
}
