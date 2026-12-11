import { particles, Particle, type CameraBase } from '@typegpu/kit';
import { d, std, type TgpuRoot } from 'typegpu';
import type { Vec3 } from 'wgpu-matrix';

/** Silver, a little brighter than the foil, since flakes are drawn unlit. */
const SILVER = [0.75, 0.77, 0.82, 1] as const;

/** A shard of foil, turning as it falls: a squashed diamond whose sheen comes and goes. */
const shard = (flake: Particle, local: d.v2f) => {
  'use gpu';
  const spin = flake.age * (2 + flake.seed * 4) + flake.seed * 6.28;
  const c = std.cos(spin);
  const s = std.sin(spin);
  const q = d.vec2f(c * local.x - s * local.y, s * local.x + c * local.y);
  const edge = std.abs(q.x) + std.abs(q.y) * (1.4 + flake.seed * 2);
  const inside = 1 - std.smoothstep(0.75, 1, edge);
  const sheen = 0.45 + 0.55 * std.abs(std.sin(spin * 1.7 + flake.seed * 17));
  const hue = flake.seed * 6.2831 + spin * 0.3;
  const tint = std.cos(d.vec3f(hue) + d.vec3f(0, 2.1, 4.2)) * 0.12 + 0.94;
  const fade = 1 - std.smoothstep(0.55, 1, flake.age / flake.life);
  const alpha = inside * fade * flake.color.w;
  return d.vec4f(flake.color.xyz * tint * sheen * alpha, alpha);
};

/** Flakes of foil that fly off where the card is scratched and fall away. */
export function createFlakes(root: TgpuRoot, camera: CameraBase, step: number) {
  const system = particles.create(root, camera, {
    capacity: 2048,
    step,
    blend: 'over',
    shade: shard,
    // Foil sinks slowly through water, and the water soon stops it
    settings: { gravity: [0, -1.4, 0], drag: 2.6 },
    label: 'flakes',
  });

  return {
    system,
    drawing: system.drawing,

    /** Scrapes `count` flakes off at `at`, flung away from the card's face along `normal`. */
    scrape(at: Vec3, normal: Vec3, count: number) {
      system.burst({
        count,
        position: [at[0] + normal[0] * 0.02, at[1] + normal[1] * 0.02, at[2] + normal[2] * 0.02],
        area: [0.03, 0.03, 0],
        velocity: [normal[0] * 0.45, normal[1] * 0.45 + 0.15, normal[2] * 0.45],
        scatter: 0.45,
        color: SILVER,
        size: 0.03,
        life: 2.6,
        variance: 0.5,
      });
    },

    /** Sheds what is left of the foil at once, over a `width` × `height` area around `at`. */
    shed(at: Vec3, normal: Vec3, width: number, height: number) {
      system.burst({
        count: 260,
        position: [at[0] + normal[0] * 0.02, at[1] + normal[1] * 0.02, at[2] + normal[2] * 0.02],
        area: [width / 2, height / 2, 0.01],
        velocity: [normal[0] * 0.6, normal[1] * 0.6 + 0.25, normal[2] * 0.6],
        scatter: 0.6,
        color: SILVER,
        size: 0.035,
        life: 3.5,
        variance: 0.5,
      });
    },

    destroy() {
      system.destroy();
    },
  };
}
