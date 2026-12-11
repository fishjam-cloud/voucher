import { cameras, passes, shading, type CustomCamera, type Frame } from '@typegpu/kit';
import { perlin3d } from '@typegpu/noise';
import { d, std, type TgpuRoot } from 'typegpu';
import { mat4, quat, vec3 } from 'wgpu-matrix';
import type { Hover } from './catch.ts';
import { linear } from './color.ts';
import type { createLife } from './life.ts';
import { createLine } from './line.ts';
import { createPose, createRig, type Hanging } from './physics.ts';

/** Ray steps per pixel, the distance that counts as a hit, and the normal's sampling offset. */
const STEPS = 96;
const HIT = 0.0012;
const NORMAL_STEP = 0.002;
/** How fast it must move through the water to shed bubbles, in world units a second. */
const WAKE_SPEED = 0.9;

const LEATHER = linear('#5E3A22');
const LEATHER_DARK = linear('#2A170D');
const LEATHER_PALE = linear('#8C7A64');
const RUBBER = linear('#1E1B18');
const THREAD = linear('#857A5E');
const BRASS = linear('#9C7A38');
const MOSS = linear('#5C6A2C');
const MOSS_DARK = linear('#262F18');
const SHELL = linear('#A39A86');
const SHELL_HOLLOW = linear('#6B6152');
const CAN_RED = linear('#A3271F');
const CAN_CREAM = linear('#EDE4D0');
const ALUMINIUM = d.vec3f(0.8, 0.81, 0.83);

// Signed distances, negative inside, in the junk's own frame with +y up and +z facing the camera

const smin = (a: number, b: number, k: number) => {
  'use gpu';
  const h = std.saturate(0.5 + (0.5 * (b - a)) / k);
  return std.mix(b, a, h) - k * h * (1 - h);
};

const roundBox = (p: d.v3f, half: d.v3f, r: number) => {
  'use gpu';
  const q = std.abs(p) - half + r;
  return std.length(std.max(q, d.vec3f())) + std.min(std.max(q.x, std.max(q.y, q.z)), 0) - r;
};

const ellipsoid = (p: d.v3f, radii: d.v3f) => {
  'use gpu';
  const k0 = std.length(p / radii);
  const k1 = std.length(p / (radii * radii));
  return (k0 * (k0 - 1)) / k1;
};

const roundRect = (p: d.v2f, half: d.v2f, r: number) => {
  'use gpu';
  const q = std.abs(p) - half + r;
  return std.length(std.max(q, d.vec2f())) + std.min(std.max(q.x, q.y), 0) - r;
};

const ellipse = (p: d.v2f, radii: d.v2f) => {
  'use gpu';
  const k0 = std.length(p / radii);
  const k1 = std.length(p / (radii * radii));
  return (k0 * (k0 - 1)) / k1;
};

/** A slab of half height `h` around y = 0 with the footprint whose distance is `footprint`, its edges rounded by `r`. */
const extrude = (footprint: number, y: number, h: number, r: number) => {
  'use gpu';
  const w = d.vec2f(footprint + r, std.abs(y) - h + r);
  return std.min(std.max(w.x, w.y), 0) + std.length(std.max(w, d.vec2f())) - r;
};

/** An upright cylinder of radius `r` and half height `h`. */
const cylinder = (p: d.v3f, r: number, h: number) => {
  'use gpu';
  const q = d.vec2f(std.length(p.xz) - r, std.abs(p.y) - h);
  return std.min(std.max(q.x, q.y), 0) + std.length(std.max(q, d.vec2f()));
};

/** A ring standing upright, facing the camera, which the hook can pass through. */
const ringStanding = (p: d.v3f, radius: number, wire: number) => {
  'use gpu';
  return std.length(d.vec2f(std.length(p.xy) - radius, p.z)) - wire;
};

/** A ring lying flat, like a can's rolled rim. */
const ringLying = (p: d.v3f, radius: number, wire: number) => {
  'use gpu';
  return std.length(d.vec2f(std.length(p.xz) - radius, p.y)) - wire;
};

/**
 * A barnacle on the surface at `at`, facing `out`: a low dome with a crater in its top. Gives the
 * distance to it and to the crater, so the crater can be painted dark.
 */
const barnacle = (p: d.v3f, at: d.v3f, out: d.v3f, radius: number) => {
  'use gpu';
  const axis = std.normalize(out);
  const crater = std.length(p - (at + axis * radius * 0.55)) - radius * 0.3;
  return d.vec2f(std.max(std.length(p - (at - axis * radius * 0.3)) - radius, -crater), crater);
};

/**
 * Whether `p` is near enough a cluster of barnacles within `radius` of `center` to work them out:
 * further off, the distance to that sphere, a lower bound on theirs, stands in for it.
 */
const clusterBound = (p: d.v3f, center: d.v3f, radius: number) => {
  'use gpu';
  return std.length(p - center) - radius;
};
const NEAR_CLUSTER = 0.02;

/**
 * A material with this colour, roughness and metal, crusted over with barnacles where `shells`,
 * their distance and their craters', is near; `grain` mottles the crust.
 */
const encrusted = (color: d.v3f, roughness: number, metallic: number, shells: d.v2f, grain: number) => {
  'use gpu';
  const crusted = 1 - std.smoothstep(0, 0.012, shells.x);
  const hollow = 1 - std.smoothstep(0.002, 0.01, shells.y);
  const m = shading.Material();
  m.color = std.mix(color, std.mix(SHELL * (0.7 + grain * 0.35), SHELL_HOLLOW, hollow * 0.7), crusted);
  m.roughness = std.mix(roughness, 0.95, crusted);
  m.metallic = std.mix(metallic, 0, crusted);
  m.occlusion = 1;
  return m;
};

/** Moss on what faces up, sparse and patchy as it grows on junk on the seabed. */
const mossOn = (p: d.v3f, n: d.v3f) => {
  'use gpu';
  const patches = std.smoothstep(0.45, 0.62, perlin3d.sample(p * 4.5 + 3.1) * 0.5 + 0.5);
  return std.smoothstep(0.1, 0.65, n.y) * patches;
};

// The boot: worn leather on a rubber sole come unstitched at the toe, hung by the loop at the back of its collar

const BOOT_LOOP = d.vec3f(-0.74, 0.97, 0);
/** Where the sole comes away from the upper, and how steeply it hangs open from there. */
const SOLE_HINGE = 0.05;
const SOLE_SAG = 0.2;

const bootBarnacles = (p: d.v3f) => {
  'use gpu';
  const toeBound = clusterBound(p, d.vec3f(0.55, -0.55, 0.27), 0.15);
  let toe = d.vec2f(toeBound);
  if (toeBound < NEAR_CLUSTER) {
    toe = std.min(
      barnacle(p, d.vec3f(0.55, -0.5, 0.28), d.vec3f(0.2, 0.15, 1), 0.05),
      std.min(
        barnacle(p, d.vec3f(0.63, -0.58, 0.26), d.vec3f(0.3, 0.1, 1), 0.032),
        barnacle(p, d.vec3f(0.47, -0.6, 0.28), d.vec3f(0.1, 0, 1), 0.028),
      ),
    );
  }
  const heelBound = clusterBound(p, d.vec3f(-0.64, -0.64, 0.275), 0.12);
  let heel = d.vec2f(heelBound);
  if (heelBound < NEAR_CLUSTER) {
    heel = std.min(
      barnacle(p, d.vec3f(-0.68, -0.6, 0.265), d.vec3f(-0.4, 0, 1), 0.04),
      barnacle(p, d.vec3f(-0.6, -0.68, 0.285), d.vec3f(-0.1, -0.2, 1), 0.028),
    );
  }
  return std.min(std.min(toe, heel), barnacle(p, d.vec3f(-0.5, -0.05, 0.32), d.vec3f(-0.2, 0, 1), 0.038));
};

const bootShape = (p: d.v3f) => {
  'use gpu';
  // The shaft, flaring a little to its collar, hollow at the top
  const shaftAt = p - d.vec3f(-0.42, 0.2, 0);
  const shaft = cylinder(shaftAt, 0.31 + shaftAt.y * 0.035, 0.7) - 0.03;
  const opening = cylinder(p - d.vec3f(-0.42, 0.94, 0), 0.25, 0.14);
  const heel = roundBox(p - d.vec3f(-0.4, -0.52, 0), d.vec3f(0.34, 0.27, 0.3), 0.14);
  const toe = ellipsoid(p - d.vec3f(0.34, -0.53, 0), d.vec3f(0.62, 0.25, 0.31));
  const upper = std.max(smin(smin(shaft, heel, 0.16), toe, 0.2), -opening);
  // A thick sole a little wider than the upper, hanging open from under the ball of the foot, and
  // a heel block under its back
  const sag = std.max(p.x - SOLE_HINGE, 0) * SOLE_SAG;
  const footprint = smin(
    roundRect(p.xz - d.vec2f(-0.4, 0), d.vec2f(0.34, 0.3), 0.14),
    ellipse(p.xz - d.vec2f(0.34, 0), d.vec2f(0.62, 0.31)),
    0.2,
  );
  const sole = extrude(footprint - 0.03, p.y + sag + 0.83, 0.055, 0.03) * 0.97;
  const lift = extrude(roundRect(p.xz - d.vec2f(-0.5, 0), d.vec2f(0.27, 0.32), 0.14), p.y + 0.9, 0.07, 0.03);
  const loop = ringStanding(p - BOOT_LOOP, 0.075, 0.02);
  const boot = std.min(std.min(upper, std.min(sole, lift)), loop);
  return smin(boot, bootBarnacles(p).x, 0.015);
};

const bootSurface = (p: d.v3f, n: d.v3f) => {
  'use gpu';
  // Worn leather, darker in its creases and bleached pale where it scuffed at the toe and heel
  const grain = perlin3d.sample(p * 9) * 0.5 + 0.5;
  const creases = std.smoothstep(0.58, 0.8, perlin3d.sample(d.vec3f(p.x * 3, p.y * 16, p.z * 3)) * 0.5 + 0.5);
  const scuffed = std.saturate(
    std.smoothstep(0.62, 0.95, p.x) + std.smoothstep(-0.55, -0.78, p.x) * std.smoothstep(-0.3, -0.7, p.y),
  );
  let color = std.mix(LEATHER, LEATHER_DARK, creases * 0.75) * (0.8 + grain * 0.4);
  color = std.mix(color, LEATHER_PALE, scuffed * 0.5);
  let roughness = d.f32(0.6);
  let metallic = d.f32(0);

  // Dark inside the collar, and in the mouth where the sole came away
  const inside = std.smoothstep(0.8, 0.86, p.y) * (1 - std.smoothstep(0.2, 0.26, std.length(p.xz - d.vec2f(-0.42, 0))));
  const mouth = std.smoothstep(0.1, 0.3, p.x) * std.smoothstep(-0.65, -0.75, p.y) * std.smoothstep(0.1, -0.4, n.y);
  color = std.mix(color, LEATHER_DARK * 0.25, std.max(inside, mouth));

  // The sole and heel are dark rubber, stitched along their top edge in pale thread
  const sag = std.max(p.x - SOLE_HINGE, 0) * SOLE_SAG;
  const soled = 1 - std.smoothstep(-0.79, -0.775, p.y + sag);
  color = std.mix(color, RUBBER, soled);
  roughness = std.mix(roughness, 0.85, soled);
  const welt = 1 - std.smoothstep(0.005, 0.009, std.abs(p.y + sag + 0.8));
  color = std.mix(color, THREAD, welt * std.step(0.55, std.fract(p.x * 18)) * 0.8 * (1 - std.abs(n.y)));

  // Brass eyelets up the front of the shaft, their laces long gone
  const row = std.clamp(std.round((p.y - 0.05) / 0.15), 0, 5);
  const eyelet = std.length(d.vec2f(p.x + 0.16, p.y - (0.05 + row * 0.15)));
  const brass = std.smoothstep(0.008, 0.014, eyelet) * (1 - std.smoothstep(0.024, 0.03, eyelet)) * std.step(0.2, std.abs(n.z));
  const hole = (1 - std.smoothstep(0.008, 0.014, eyelet)) * std.step(0.2, std.abs(n.z));
  color = std.mix(std.mix(color, LEATHER_DARK * 0.2, hole), BRASS, brass);
  metallic = std.mix(metallic, 1, brass);
  roughness = std.mix(roughness, 0.45, brass);

  // Moss on what faces up and in the crease over the sole, barnacles here and there
  const moss = std.saturate(mossOn(p, n) + std.smoothstep(-0.62, -0.74, p.y) * (1 - soled) * grain * 0.7);
  color = std.mix(color, std.mix(MOSS_DARK, MOSS, grain), moss);
  roughness = std.mix(roughness, 0.95, moss);
  return encrusted(color, roughness, metallic, bootBarnacles(p), grain);
};

// The can: a dented soda can, its print sun-faded and chipped, hung by its raised pull tab

const CAN_LOOP = d.vec3f(0.17, 0.705, 0);

const canBarnacles = (p: d.v3f) => {
  'use gpu';
  const leftBound = clusterBound(p, d.vec3f(-0.19, -0.48, 0.38), 0.22);
  let left = d.vec2f(leftBound);
  if (leftBound < NEAR_CLUSTER) {
    left = std.min(
      barnacle(p, d.vec3f(-0.2, -0.48, 0.4), d.vec3f(-0.2, -0.1, 0.4), 0.045),
      std.min(
        barnacle(p, d.vec3f(-0.05, -0.56, 0.435), d.vec3f(-0.05, -0.2, 0.43), 0.035),
        barnacle(p, d.vec3f(-0.32, -0.4, 0.31), d.vec3f(-0.32, 0, 0.31), 0.03),
      ),
    );
  }
  const rightBound = clusterBound(p, d.vec3f(0.21, -0.45, 0.38), 0.17);
  let right = d.vec2f(rightBound);
  if (rightBound < NEAR_CLUSTER) {
    right = std.min(
      barnacle(p, d.vec3f(0.3, -0.4, 0.33), d.vec3f(0.3, 0, 0.33), 0.04),
      barnacle(p, d.vec3f(0.12, -0.5, 0.43), d.vec3f(0.12, -0.1, 0.43), 0.028),
    );
  }
  return std.min(left, right);
};

const canShape = (p: d.v3f) => {
  'use gpu';
  // A cylinder narrowing to its neck at the top and rounding in at its base
  const radius = 0.46 - std.smoothstep(0.44, 0.64, p.y) * 0.08 - std.smoothstep(-0.52, -0.66, p.y) * 0.06;
  let body = std.max(std.length(p.xz) - radius, std.abs(p.y) - 0.66);
  // Two dents, and the lid sunk below its rolled rim
  const dentA = p - d.vec3f(0.18, 0.08, 0.42);
  const dentB = p - d.vec3f(-0.3, -0.3, 0.36);
  body += 0.06 * std.exp(-std.dot(dentA, dentA) * 30) + 0.04 * std.exp(-std.dot(dentB, dentB) * 45);
  body = std.max(body, -cylinder(p - d.vec3f(0, 0.7, 0), 0.35, 0.09));
  const rim = ringLying(p - d.vec3f(0, 0.655, 0), 0.375, 0.022);
  // The pull tab on the lid, its ring raised for the hook
  const tab = roundBox(p - d.vec3f(0.08, 0.62, 0), d.vec3f(0.13, 0.008, 0.055), 0.006);
  const ring = ringStanding(p - CAN_LOOP, 0.05, 0.012);
  return smin(std.min(std.min(body, rim), std.min(tab, ring)), canBarnacles(p).x, 0.012);
};

const canSurface = (p: d.v3f, n: d.v3f) => {
  'use gpu';
  const grain = perlin3d.sample(p * 8) * 0.5 + 0.5;
  // The print covers the body between the neck and the base
  const body = std.smoothstep(0.58, 0.54, p.y) * std.smoothstep(-0.6, -0.56, p.y) * (1 - std.smoothstep(0.6, 0.9, std.abs(n.y)));
  const around = std.atan2(p.z, p.x);
  // Faded red with a cream wave and a scatter of bubbles above it
  const wave = 1 - std.smoothstep(0.035, 0.05, std.abs(p.y - (0.02 + 0.13 * std.sin(around * 2 + 0.6))));
  const fizzAt = d.vec2f(around * 3.2, p.y * 9);
  const fizz = (1 - std.smoothstep(0.12, 0.2, std.length(std.fract(fizzAt) - 0.5))) * std.smoothstep(0.1, 0.3, p.y);
  let print = std.mix(CAN_RED, CAN_CREAM, std.saturate(wave + fizz * 0.8));
  print = std.mix(print, CAN_CREAM * 0.85, 0.06 + 0.14 * grain);
  // Paint chipped off in flecks, mostly at the neck, the base and over the dents, shows the bare
  // aluminium, as do the lid, rim and base
  const dentA = p - d.vec3f(0.18, 0.08, 0.42);
  const dentB = p - d.vec3f(-0.3, -0.3, 0.36);
  const worn = std.saturate(
    std.smoothstep(0.3, 0.55, std.abs(p.y)) + std.exp(-std.dot(dentA, dentA) * 30) + std.exp(-std.dot(dentB, dentB) * 45),
  );
  const chipped = std.smoothstep(0.74 - worn * 0.12, 0.78 - worn * 0.12, perlin3d.sample(p * 13) * 0.5 + 0.5);
  const bare = 1 - body * (1 - chipped);
  let color = std.mix(print, ALUMINIUM, bare);
  let roughness = std.mix(0.42, 0.3, bare);
  let metallic = bare;

  // Grime and moss on the lower half and what faces up, barnacles near the base
  const grimy = std.smoothstep(-0.05, -0.6, p.y) * std.smoothstep(0.4, 0.6, perlin3d.sample(p * 5 + 7.3) * 0.5 + 0.5);
  const moss = std.saturate(mossOn(p, n) + grimy * 0.8);
  color = std.mix(color, std.mix(MOSS_DARK, MOSS, grain), moss);
  roughness = std.mix(roughness, 0.95, moss);
  metallic = std.mix(metallic, 0, moss);
  return encrusted(color, roughness, metallic, canBarnacles(p), grain);
};

/**
 * The kinds of junk the hook can bring up instead of a voucher: each one's shape and surface, the
 * box it fits in, how it hangs, and what the page calls it.
 */
const KINDS = {
  boot: {
    shape: bootShape,
    paint: bootSurface,
    box: { center: [0.08, -0.02, 0], half: [0.94, 1.1, 0.4] },
    hanging: { half: [0.88, 0.98, 0.34], mass: 0.09, anchor: [-0.74, 0.97, 0], wheel: Math.PI },
    found: 'Just an old boot.',
  },
  can: {
    shape: canShape,
    paint: canSurface,
    box: { center: [0, 0.03, 0], half: [0.5, 0.76, 0.5] },
    hanging: { half: [0.47, 0.7, 0.47], mass: 0.08, anchor: [0.17, 0.705, 0], wheel: Math.PI },
    found: 'Just an empty can.',
  },
} as const satisfies Record<
  string,
  {
    shape: (p: d.v3f) => number;
    paint: (p: d.v3f, n: d.v3f) => shading.Material;
    box: { center: readonly number[]; half: readonly number[] };
    hanging: Hanging;
    found: string;
  }
>;

type JunkKind = keyof typeof KINDS;

const Corner = d.struct({ position: d.vec4f, world: d.vec3f });
const Seen = d.struct({ color: d.vec4f, depth: d.f32, hit: d.f32 });
const JunkState = d.struct({ model: d.mat4x4f, inverse: d.mat4x4f });

/** The 36 corners of a box's 12 triangles, wound counter-clockwise seen from outside. */
function boxCorners(center: readonly number[], half: readonly number[]) {
  const faces = [
    [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]],
    [[-1, -1, -1], [-1, 1, -1], [-1, 1, 1], [-1, -1, 1]],
    [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]],
    [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
    [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
    [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1]],
  ];
  const corners: d.v3f[] = [];
  for (const face of faces) {
    // Flip a face whose winding turns its normal inwards
    const [a, b, c] = face;
    const normal = vec3.cross(vec3.sub(b, a), vec3.sub(c, a));
    const outward = face.reduce((sum, p) => vec3.add(sum, p), vec3.create());
    const quad = vec3.dot(normal, outward) > 0 ? face : [...face].reverse();
    const at = (p: number[]) => d.vec3f(...p.map((v, k) => center[k] + v * half[k]) as [number, number, number]);
    corners.push(at(quad[0]), at(quad[1]), at(quad[2]), at(quad[0]), at(quad[2]), at(quad[3]));
  }
  return corners;
}

/**
 * Junk on the hook in place of a voucher: a boot or a can, drawn by tracing rays through its
 * signed distance in the box around it, lit like the card, with caustics, and writing its depth so
 * the line and hook pass in front of and behind it. It hangs, drags and bubbles as the card does.
 */
export async function createJunk(
  root: TgpuRoot,
  kind: JunkKind,
  reason: string,
  ocean: { view: CustomCamera; life: ReturnType<typeof createLife> },
) {
  const { view, life } = ocean;
  const { shape, paint, box, hanging, found } = KINDS[kind];
  const hint = `${found} ${reason}`;
  const rig = await createRig(hanging);
  const line = createLine(root);

  const corners = boxCorners(box.center, box.half);
  const mesh = root.createReadonly(d.arrayOf(d.vec3f, corners.length), corners);
  const state = root.createUniform(JunkState);
  const center = d.vec3f(box.center[0], box.center[1], box.center[2]);
  const half = d.vec3f(box.half[0], box.half[1], box.half[2]);

  const normalOf = (p: d.v3f) => {
    'use gpu';
    const e = d.vec2f(1, -1) * NORMAL_STEP;
    return std.normalize(
      e.xyy * shape(p + e.xyy) + e.yyx * shape(p + e.yyx) + e.yxy * shape(p + e.yxy) + e.xxx * shape(p + e.xxx),
    );
  };

  /** How open the surround is, from a few steps out along the normal: crevices darken. */
  const openness = (p: d.v3f, n: d.v3f) => {
    'use gpu';
    let closed = d.f32(0);
    for (let i = d.u32(1); i <= 4; i++) {
      const h = d.f32(i) * 0.045;
      closed += (h - shape(p + n * h)) / d.f32(i);
    }
    return std.saturate(1 - closed * 3);
  };

  const drawing = passes.drawing({
    Vertex: Corner,
    at: (vertexIndex: number) => {
      'use gpu';
      const world = (state.$.model * d.vec4f(mesh.$[vertexIndex], 1)).xyz;
      return Corner({ position: cameras.toClip(world), world });
    },
    pixelOf: (corner: d.Infer<typeof Corner>) => {
      'use gpu';
      // March from where the ray enters the box until it hits the junk or leaves the box
      const along = std.normalize(corner.world - cameras.current.$.position);
      const origin = (state.$.inverse * d.vec4f(corner.world, 1)).xyz;
      const ray = std.normalize((state.$.inverse * d.vec4f(along, 0)).xyz);
      const facing = std.select(d.vec3f(-1), d.vec3f(1), std.gt(ray, d.vec3f()));
      const safe = ray + facing * 0.000001;
      const exits = (center + half * facing - origin) / safe;
      const exit = std.min(exits.x, std.min(exits.y, exits.z));
      let t = d.f32(0);
      let hit = d.f32(0);
      for (let i = d.u32(0); i < STEPS; i++) {
        const distance = shape(origin + ray * t);
        if (distance < HIT) {
          hit = 1;
          break;
        }
        t += distance;
        if (t > exit) break;
      }
      if (hit < 0.5) return Seen({ color: d.vec4f(), depth: 1, hit: 0 });

      const local = origin + ray * t;
      const n = normalOf(local);
      const material = paint(local, n);
      material.occlusion = openness(local, n);
      const world = (state.$.model * d.vec4f(local, 1)).xyz;
      const normal = std.normalize((state.$.model * d.vec4f(n, 0)).xyz);
      const lit = shading.shade(material, shading.pointAt(world, normal));
      const clip = cameras.toClip(world);
      return Seen({ color: d.vec4f(lit, 1), depth: clip.z / clip.w, hit: 1 });
    },
    color: passes.shaded,
    depthOf: (pixel: d.Infer<typeof Seen>) => {
      'use gpu';
      return pixel.depth;
    },
    // A pixel whose ray misses the junk writes no samples, so the box around it never shows
    sampleMask: (_corner: d.Infer<typeof Corner>, pixel: d.Infer<typeof Seen>) => {
      'use gpu';
      return std.select(d.u32(0), d.u32(0xffffffff), pixel.hit > 0.5);
    },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    draw: (pass) => pass.draw(corners.length),
    label: `junk: ${kind}`,
  });

  const pose = rig.cardPose(1, createPose());
  /** Where it was last frame, where it hangs on the line, and which way its front faces. */
  const was = vec3.create();
  const anchor = vec3.create();
  const face = vec3.create();
  const model = d.mat4x4f();
  const inverse = d.mat4x4f();
  const values = { model, inverse };
  const events = new EventTarget();

  // Pointer input, in 0..1 across the canvas with +y down: it can only be dragged about
  const ray = { origin: vec3.create(), direction: vec3.create() };
  let mode: 'idle' | 'drag' | 'scratch' = 'idle';
  let dragDepth = 0;

  /** Where the ray through a canvas point enters the junk's box, in world space, if it does. */
  const hitJunk = (x: number, y: number) => {
    view.rayAt(x, y, ray);
    const undo = quat.inverse(pose.rotation);
    const o = vec3.transformQuat(vec3.sub(ray.origin, pose.position), undo);
    const dir = vec3.transformQuat(ray.direction, undo);
    let near = 0;
    let far = Infinity;
    for (let k = 0; k < 3; k++) {
      const a = (box.center[k] - box.half[k] - o[k]) / dir[k];
      const b = (box.center[k] + box.half[k] - o[k]) / dir[k];
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
    }
    return near <= far ? vec3.addScaled(ray.origin, ray.direction, near) : undefined;
  };

  const input = {
    hover(x: number, y: number): Hover {
      return hitJunk(x, y) ? 'card' : null;
    },
    down(x: number, y: number) {
      const at = hitJunk(x, y);
      if (!at) return;
      mode = 'drag';
      dragDepth = at[2];
      rig.grab(at);
    },
    move(x: number, y: number) {
      if (mode !== 'drag') return;
      view.rayAt(x, y, ray);
      const t = (dragDepth - ray.origin[2]) / ray.direction[2];
      rig.dragTo(vec3.addScaled(ray.origin, ray.direction, t));
    },
    up() {
      mode = 'idle';
      rig.release();
    },
    get mode() {
      return mode;
    },
  };

  return {
    events,
    input,
    /** What the page says about it. */
    hint,
    drawings: { junk: drawing, hook: line.hookDrawing, line: line.lineDrawing },
    swarms: [],
    compiled: [],

    step() {
      rig.step();
    },

    update(frame: Frame, alpha: number) {
      rig.ease(frame.dt);
      vec3.copy(pose.position, was);
      rig.cardPose(alpha, pose);
      const speed = vec3.distance(was, pose.position) / Math.max(frame.dt, 1e-3);
      if (speed > WAKE_SPEED) life.trail(pose.position, speed);

      mat4.fromQuat(pose.rotation, model);
      mat4.setTranslation(model, pose.position, model);
      mat4.inverse(model, inverse);
      state.write(values);
      vec3.transformQuat(vec3.set(0, 0, 1, face), pose.rotation, face);
      line.update(rig.anchor(alpha, anchor), face, rig.above());
    },

    record(_frame: Frame) {},

    destroy() {
      line.destroy();
      rig.destroy();
    },
  };
}
