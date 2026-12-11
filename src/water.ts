import { passes, shading } from '@typegpu/kit';
import { perlin2d, perlin3d } from '@typegpu/noise';
import { d, std, type TgpuRoot } from 'typegpu';
import { linear } from './color.ts';

/** Water from the bright shallows above to the deep below, and the light that comes through. */
const SHALLOW = linear('#1679A0');
const MIDWATER = linear('#073A5E');
const DEEP = linear('#010D26');
const SURFACE = linear('#8FDDF2');
const SHAFT = linear('#BFEFFA');
/** Half the vertical field of view's tangent: the view plane's height at the screen's top edge. */
const TOP_EDGE = Math.tan((25 * Math.PI) / 360);
/** Where the sun shines down from, in screen units with +y up: above the screen, a little right. */
const SUN = d.vec2f(0.45, 2.8);
/** The direction the sunlight comes from through the surface. */
export const SUN_DIRECTION = [-0.25, 0.8, 0.55] as const;
/**
 * The sun shafts are a fan of thin slices out of the sun, over the screen: their light depends
 * only on the angle from the sun, so it is worked out at the slices' edges, not at every pixel.
 */
const SLICES = 512;

const Seen = d.struct({ color: d.vec4f });
const ShaftCorner = d.struct({ position: d.vec4f, lit: d.f32, height: d.f32 });

/** A soft bar of light `width` wide around `offset` along `s`. */
const strip = (s: number, offset: number, width: number) => {
  'use gpu';
  return 1 - std.smoothstep(width * 0.5, width, std.abs(s - offset));
};

/**
 * Light around the card for its reflections and ambient light: the bright window of the surface
 * above, water fading to the deep below, and a few soft bars for glossy highlights to sweep across.
 */
export const surroundings = (direction: d.v3f) => {
  'use gpu';
  const water = std.mix(DEEP, SHALLOW * 0.6, std.smoothstep(-0.6, 0.6, direction.y));
  const skylight = SURFACE * std.smoothstep(0.55, 0.85, direction.y) * 2.5;
  const sun = std.smoothstep(0.96, 0.995, std.dot(direction, std.normalize(d.vec3f(0.25, 0.85, 0.45)))) * 6;
  const ahead = std.max(direction.z, 0.05);
  const s = std.dot(direction.xy / ahead, d.vec2f(0.5, 0.866));
  const bars = (strip(s, -0.55, 0.08) * 2 + strip(s, 0.9, 0.06) * 2) * std.smoothstep(0, 0.35, direction.z);
  // A broad, dim, warm panel behind the camera, so metal facing the viewer reads as silver and
  // the cream card keeps its colour rather than taking the water's blue
  const panel = std.smoothstep(0.2, 0.9, direction.z) * 0.42;
  return water + skylight + d.vec3f(sun) + SHAFT * bars + d.vec3f(1, 0.96, 0.88) * panel;
};

/**
 * The water around the scene: its time, the backdrop, caustics that ripple over the card where
 * the sun lights it, and shafts of sunlight laid over everything.
 */
export function createWater(root: TgpuRoot) {
  const time = root.createUniform(d.f32);

  /** Light the surface waves focus on a point, around 1 on average: dim cells with bright seams. */
  const caustics = (point: shading.Point) => {
    'use gpu';
    const t = time.$;
    const p = point.position;
    const q = d.vec3f(p.x * 2.6 + p.z * 0.5, p.y * 2.6, t * 0.45);
    const a = 1 - std.abs(perlin3d.sample(q));
    const b = 1 - std.abs(perlin3d.sample(q * 1.9 + d.vec3f(4.1, 2.3, t * 0.3)));
    return 0.7 + std.pow(a, 10) * 0.9 + std.pow(b, 10) * 0.6;
  };

  /** How lit the shaft is at `angle` from straight down below the sun, from 0 to 1. */
  const shaftAt = (angle: number) => {
    'use gpu';
    const t = time.$;
    const wide = perlin2d.sample(d.vec2f(angle * 9, t * 0.12));
    const fine = perlin2d.sample(d.vec2f(angle * 26 + 5, t * 0.21));
    return std.smoothstep(0.05, 0.65, wide * 0.8 + fine * 0.45);
  };

  /** The backdrop: shallows above, the deep below, and the surface shimmering at the very top. */
  const backdrop = (direction: d.v3f) => {
    'use gpu';
    const v = direction.xy / (std.max(-direction.z, 0.05) * TOP_EDGE);
    let water = std.mix(
      std.mix(DEEP, MIDWATER, std.smoothstep(-1.2, 0.1, v.y)),
      SHALLOW,
      std.smoothstep(0.1, 1.1, v.y),
    );
    // The surface's ripple only shows near the top
    const surface = std.smoothstep(0.55, 1.05, v.y);
    if (surface > 0) {
      const ripple = perlin2d.sample(d.vec2f(v.x * 3, v.y * 9 + time.$ * 0.6)) * 0.5 + 0.5;
      water += SURFACE * surface * (0.15 + ripple * 0.25);
    }
    return water;
  };

  /** Sun shafts fanning down from above the screen, added over the whole picture. */
  const rays = passes.drawing({
    Vertex: ShaftCorner,
    at: (vertexIndex: number) => {
      'use gpu';
      // In screen units, +y up: the angles the screen spans seen from the sun, padded a little,
      // and the nearest and farthest the screen comes to it
      const aspect = passes.viewport.$.size.x / passes.viewport.$.size.y;
      const from = std.atan2(-aspect - SUN.x, SUN.y - 1) - 0.02;
      const to = std.atan2(aspect - SUN.x, SUN.y - 1) + 0.02;
      const near = SUN.y - 1.05;
      const far = std.length(d.vec2f(aspect + std.abs(SUN.x), SUN.y + 1)) + 0.05;
      // Each slice is two triangles: which of its edges, and how far out, each corner is
      const corners = [d.vec2f(0, 0), d.vec2f(1, 0), d.vec2f(0, 1), d.vec2f(0, 1), d.vec2f(1, 0), d.vec2f(1, 1)];
      const corner = corners[vertexIndex % 6];
      const slice = d.f32(vertexIndex - (vertexIndex % 6)) / 6;
      const angle = std.mix(from, to, (slice + corner.x) / SLICES);
      const p = SUN + d.vec2f(std.sin(angle), -std.cos(angle)) * std.mix(near, far, corner.y);
      return ShaftCorner({ position: d.vec4f(p.x / aspect, p.y, 0, 1), lit: shaftAt(angle), height: p.y });
    },
    pixelOf: (corner: d.Infer<typeof ShaftCorner>) => {
      'use gpu';
      const light = SHAFT * corner.lit * std.smoothstep(-1.4, 1, corner.height) * 0.14;
      return Seen({ color: d.vec4f(light, 0) });
    },
    color: passes.shaded,
    blend: {
      color: { operation: 'add', srcFactor: 'one', dstFactor: 'one' },
      alpha: { operation: 'add', srcFactor: 'zero', dstFactor: 'one' },
    },
    depthStencil: { depthWriteEnabled: false, depthCompare: 'always' },
    draw: (pass) => pass.draw(SLICES * 6),
    label: 'sun shafts',
  });

  return {
    time,
    caustics,
    backdrop,
    rays,
    /** Moves the water on to `seconds`. */
    update(seconds: number) {
      time.write(seconds);
    },
  };
}
