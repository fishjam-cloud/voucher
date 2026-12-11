import { particles, Particle, type CameraBase } from '@typegpu/kit';
import { d, std, type TgpuRoot } from 'typegpu';
import type { Vec3 } from 'wgpu-matrix';
import { CARD } from './layout.ts';

const FOAM = [0.75, 0.93, 1, 1] as const;

/** Fades a particle in over the first share of its life and out over the last. */
const lifetime = (p: Particle) => {
  'use gpu';
  const age = p.age / p.life;
  return std.smoothstep(0, 0.12, age) * (1 - std.smoothstep(0.75, 1, age));
};

/** A bubble: a thin bright rim, a glint up and to the left, and a faint body. */
const bubble = (p: Particle, local: d.v2f) => {
  'use gpu';
  const r = std.length(local);
  const rim = std.smoothstep(0.62, 0.86, r) * (1 - std.smoothstep(0.9, 1, r));
  const glint = 1 - std.smoothstep(0, 0.24, std.length(local - d.vec2f(-0.32, 0.36)));
  const alpha = (rim * 0.75 + glint * 0.9 + 0.06 * (1 - std.step(1, r))) * lifetime(p) * p.color.w;
  return d.vec4f(p.color.xyz * alpha, alpha);
};

/** Bubbles wobble side to side as they rise. */
const wobble = (p: Particle, dt: number) => {
  'use gpu';
  const next = Particle(p);
  const sway = std.sin(p.age * 5 + p.seed * 40) * 1.6;
  next.velocity = d.vec3f(p.velocity.x + sway * dt, p.velocity.y, p.velocity.z);
  return next;
};

/** A speck of marine snow: a soft dot. */
const speck = (p: Particle, local: d.v2f) => {
  'use gpu';
  const alpha = (1 - std.smoothstep(0.2, 1, std.length(local))) * lifetime(p) * p.color.w;
  return d.vec4f(p.color.xyz * alpha, alpha);
};

/** Bubbles rising from below, and specks of marine snow drifting in the water. */
export function createLife(root: TgpuRoot, camera: CameraBase, step: number) {
  const bubbles = particles.create(root, camera, {
    capacity: 512,
    step,
    blend: 'over',
    update: wobble,
    shade: bubble,
    settings: { gravity: [0, 1.6, 0], drag: 1.2 },
    label: 'bubbles',
  });
  const snow = particles.create(root, camera, {
    capacity: 1024,
    step,
    blend: 'over',
    shade: speck,
    settings: { gravity: [0, -0.05, 0], drag: 0.8 },
    label: 'marine snow',
  });

  const rising = {
    count: 1,
    position: [0, -3.3, -0.5],
    area: [4.5, 0.1, 2.5],
    velocity: [0, 0.6, 0],
    scatter: 0.2,
    color: FOAM,
    size: 0.05,
    life: 7,
    variance: 0.6,
  } as const;
  bubbles.stream(4, rising);

  const drifting = {
    count: 220,
    position: [0, 0, -1.5],
    area: [5, 3, 3],
    scatter: 0.06,
    color: [0.7, 0.86, 0.92, 0.4],
    size: 0.014,
    life: 9,
    variance: 0.5,
  } as const;
  snow.burst({ ...drifting, aged: true });
  snow.stream(24, drifting);

  return {
    systems: [bubbles, snow],
    drawings: [snow.drawing, bubbles.drawing],

    /** Lets a few bubbles off a card moving through the water at `speed`, around `at`. */
    trail(at: Vec3, speed: number) {
      bubbles.burst({
        count: Math.min(3, Math.floor(speed / 0.8)),
        position: [at[0], at[1], at[2]],
        area: [CARD.halfWidth * 0.9, CARD.halfHeight * 0.9, 0.05],
        velocity: [0, 0.5, 0],
        scatter: 0.4,
        color: FOAM,
        size: 0.035,
        life: 4,
        variance: 0.6,
      });
    },

    destroy() {
      bubbles.destroy();
      snow.destroy();
    },
  };
}
