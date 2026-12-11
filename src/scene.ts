import {
  bloom,
  cameras,
  clock,
  environment,
  finish,
  lighting,
  passes,
  pipelines,
  targets,
  type Frame,
  type Surface,
} from '@typegpu/kit';
import type { TgpuRoot } from 'typegpu';
import { mat4, vec3 } from 'wgpu-matrix';
import { createCatch } from './catch.ts';
import { createJunk } from './junk.ts';
import { CARD } from './layout.ts';
import { createLife } from './life.ts';
import { createLine } from './line.ts';
import { STEP } from './physics.ts';
import { lookup } from './voucher.ts';
import { createWater, SUN_DIRECTION, surroundings } from './water.ts';

const HDR = 'rgba16float';
const SAMPLES = 4;
/** How far back the camera stands, and its vertical field of view. */
const DISTANCE = 9.5;
const FOV = (25 * Math.PI) / 180;
/**
 * While the catch is on its way, the bare line hangs still, straight down through the middle of the
 * view from the rod far above to its hook far below, just where the reel-in starts it.
 */
const WAITING_HOOK = -7.5;

type Caught = Awaited<ReturnType<typeof createCatch>> | Awaited<ReturnType<typeof createJunk>>;

/**
 * Sunlit water with bubbles and drifting specks and, when the path has an id, the catch: the
 * voucher card reeled up on a fishing line, to drag about, scratch and copy the code from, or junk
 * when there is no voucher behind it. Without an id the ocean is empty.
 *
 * The water shows as soon as it compiles, with the bare line hanging in it; the catch joins it
 * once its physics, art and pipelines are ready, and its line reels it up from below.
 */
export async function createScene(root: TgpuRoot, surface: Surface) {
  const sim = clock.fixedStep({ step: STEP });

  const view = cameras.custom(root);
  const screen = targets.create(root, surface, {
    color: { format: HDR, samples: SAMPLES },
    depth: { format: 'depth24plus', samples: SAMPLES },
    hdr: { format: HDR, sampled: true },
  });
  const water = createWater(root);
  const sky = environment.create(root, { size: 256 });
  const light = lighting.create(root, {
    // The sun reaches the card through moving water, so caustics play where it lights
    shading: { ambient: sky.ambient, sunShadow: water.caustics },
    settings: {
      sunDirection: Array.from(vec3.normalize(SUN_DIRECTION)) as [number, number, number],
      sunColor: [1, 0.96, 0.88],
      sunIntensity: 1.1,
      skyTop: [0, 0, 0],
      skyBottom: [0, 0, 0],
    },
  });
  const scene = passes
    .create(root, screen, { color: passes.color, depth: passes.depth }, { resolve: { color: 'hdr' } })
    .pipe(view.inject())
    .beneath(light.inject())
    .beneath(sky.inject());
  const lights = sky.add(surroundings);

  const life = createLife(root, view, STEP);
  // The voucher on the hook, junk when the path has none, or nothing at all, made while the water
  // compiles
  const making =
    lookup?.then(
      (found): Promise<Caught> =>
        found.voucher
          ? createCatch(root, found.voucher, { view, life })
          : createJunk(root, Math.random() < 0.5 ? 'boot' : 'can', found.reason, { view, life }),
    ) ?? null;

  // The bare line, hanging in the water until what it caught is ready to reel up
  const waiting = making ? createLine(root) : null;
  waiting?.update(
    vec3.create(0, WAITING_HOOK, 0),
    vec3.create(0, 0, 1),
    [1, 2, 3].map((i) => vec3.create(0, WAITING_HOOK + 1.5 * i, 0)),
  );

  // What is opaque draws before the backdrop, what blends over it after, and the sun shafts over
  // everything
  const backdrop = scene.add(environment.background(water.backdrop));
  const living = life.drawings.map((drawing) => scene.add(drawing));
  const shafts = scene.add(water.rays);
  const waitingLine = waiting ? [scene.add(waiting.lineDrawing)] : [];
  let drawn = [backdrop, ...living, ...waitingLine, shafts];
  let swarms = [...life.systems];

  const hdr = () => screen.textures.hdr;
  const glow = bloom.create(root, { source: hdr, settings: { threshold: 2.5 } });
  const final = finish.create(root, { format: surface.format, source: hdr, glow });
  const ocean = pipelines.compile([sky, light, scene, ...swarms, glow, final]);

  let caught: Caught | null = null;
  let destroyed = false;
  const catching = (async () => {
    const made = await making;
    if (!made) return null;
    const { drawings } = made;
    const opaque = [
      ...('card' in drawings ? [scene.add(drawings.card)] : []),
      ...('junk' in drawings ? [scene.add(drawings.junk)] : []),
      scene.add(drawings.hook),
    ];
    const over = [scene.add(drawings.line), ...('flakes' in drawings ? [scene.add(drawings.flakes)] : [])];
    await pipelines.compile([...opaque, ...over, ...made.compiled, ...made.swarms]);
    if (destroyed) {
      made.destroy();
      return null;
    }
    drawn = [...opaque, backdrop, ...living, ...over, shafts];
    swarms = [...life.systems, ...made.swarms];
    caught = made;
    // Its own line takes over where the bare one hung, and reels it up
    waiting?.destroy();
    return made;
  })();
  await ocean;

  // The camera, refitted when the canvas changes shape
  let aspect = 0;
  const fitCamera = () => {
    const now = surface.width / Math.max(surface.height, 1);
    if (now === aspect) return;
    aspect = now;
    // Far enough back to keep the card, and a margin, in view: its width on a narrow screen, and
    // an upright card's height
    const reach = Math.tan(FOV / 2);
    const distance = Math.max(
      DISTANCE,
      (CARD.halfWidth + 0.6) / (reach * aspect),
      (CARD.halfHeight + 0.9) / reach,
    );
    const eye = mat4.lookAt([0, 0, distance], [0, 0, 0], [0, 1, 0]);
    view.write(eye, mat4.perspective(FOV, aspect, 0.1, 100));
  };

  let baked = false;

  return {
    /** The voucher card or junk on the hook, with its input, once it is in; null in an empty ocean. */
    catching,
    frame(frame: Frame) {
      fitCamera();
      screen.fit();
      const steps = sim.update(frame.dt);
      if (caught) {
        for (let i = 0; i < steps; i++) caught.step();
        caught.update(frame, sim.alpha);
      }
      water.update(frame.time);

      if (!baked) {
        sky.bake(frame, lights);
        baked = true;
      }
      caught?.record(frame);
      const compute = frame.encoder.beginComputePass();
      for (const swarm of swarms) {
        swarm.spawn(compute);
        for (let i = 0; i < steps; i++) swarm.step(compute);
        swarm.compact(compute, sim.ahead);
      }
      compute.end();
      scene.record(frame, drawn);
      glow.record(frame);
      final.record(frame, surface.view(frame));
    },
    destroy() {
      destroyed = true;
      caught?.destroy();
      if (!caught) waiting?.destroy();
      for (const made of [life, screen, glow, sky, light]) made.destroy();
    },
  };
}
