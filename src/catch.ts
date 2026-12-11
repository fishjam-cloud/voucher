import { images, type CustomCamera, type Frame } from '@typegpu/kit';
import type { TgpuRoot } from 'typegpu';
import { quat, vec3 } from 'wgpu-matrix';
import { loadArt, paintBack, paintFoilInk, paintFront, paintMetal, type LinkArea } from './art.ts';
import { createCard } from './card.ts';
import { createFlakes } from './flakes.ts';
import { ART, CARD, FOIL, FOIL_SIZE, HOLE_Y, REVEAL_AT, SLOT } from './layout.ts';
import type { createLife } from './life.ts';
import { createLine } from './line.ts';
import { createPose, createRig, STEP } from './physics.ts';
import { createScratch } from './scratch.ts';
import type { Voucher } from './voucher.ts';

/** Seconds the leftover foil takes to burn away once enough is scratched. */
const REVEAL_TIME = 1.1;
/** How far a used card's foil is worn away: all but a few flecks. */
const USED_REVEAL = 0.7;
/** How fast the card must move through the water to shed bubbles, in world units a second. */
const WAKE_SPEED = 0.9;

/** What is under the pointer: a link is the wordmark or fishjam.io printed on the card. */
export type Hover = 'card' | 'foil' | 'code' | 'link' | null;
/** How far around a link's letters a click still counts, in art pixels. */
const LINK_SLACK = 12;
/** How far a press on a link may move, as a share of the canvas, and still be a click, not a drag. */
const CLICK_SLOP = 0.01;

/** Whether the art point (`x`, `y`) falls on one of `links`, with some slack around them. */
function onLink(links: readonly LinkArea[], x: number, y: number) {
  return links.some(
    (a) => x >= a.x - LINK_SLACK && x <= a.x + a.w + LINK_SLACK && y >= a.y - LINK_SLACK && y <= a.y + a.h + LINK_SLACK,
  );
}

/** Distance from (x, y) to a box of half size (hw, hh) with corner radius r, below 0 inside. */
function boxDistance(x: number, y: number, hw: number, hh: number, r: number) {
  const qx = Math.abs(x) - hw + r;
  const qy = Math.abs(y) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const FOIL_CENTER = [
  (FOIL.x + FOIL.w / 2 - 0.5) * 2 * CARD.halfWidth,
  (0.5 - FOIL.y - FOIL.h / 2) * 2 * CARD.halfHeight,
] as const;

async function texture(root: TgpuRoot, canvas: HTMLCanvasElement, options?: images.Options) {
  return images.create(root, await createImageBitmap(canvas), options);
}

/**
 * The catch: the voucher card on a fishing line, with its physics, its scratch-off foil and the
 * pointer input that drags and scratches it. The ocean around it is the scene's.
 */
export async function createCatch(
  root: TgpuRoot,
  voucher: Voucher,
  ocean: { view: CustomCamera; life: ReturnType<typeof createLife> },
) {
  const { view, life } = ocean;
  const [art, rig] = await Promise.all([loadArt(), createRig()]);

  const smooth = images.sampler(root, { wrap: 'clamp-to-edge', anisotropy: 8 });
  const printed = { front: paintFront(art, voucher), back: paintBack(art) };
  const front = await texture(root, printed.front.canvas);
  const back = await texture(root, printed.back.canvas);
  const ink = await texture(root, paintFoilInk(art), { color: 'linear' });
  const metal = await texture(root, paintMetal(art, voucher), { color: 'linear' });

  const scratch = createScratch(root);
  // A used voucher has been scratched and has lain in the sea: it can only be dragged about
  const used = voucher.used;
  const card = createCard(root, { front, back, ink, metal }, scratch.view, smooth, { weathered: used });
  const line = createLine(root);
  const flakes = createFlakes(root, view, STEP);

  const pose = rig.cardPose(1, createPose());
  /** Where the card was last frame, where it hangs on the line, and which way its face points. */
  const was = vec3.create();
  const anchor = vec3.create();
  const face = vec3.create();
  /** How far the leftover foil has burnt away, and whether it started. */
  let reveal = used ? USED_REVEAL : 0;
  let revealing = false;
  let flash = 0;
  const events = new EventTarget();

  // Pointer input, in 0..1 across the canvas with +y down
  const ray = { origin: vec3.create(), direction: vec3.create() };
  let mode: 'idle' | 'drag' | 'scratch' = 'idle';
  let dragDepth = 0;
  let last: [number, number] | null = null;
  /** Where a press on a link went down, while it can still be a click. */
  let pressed: [number, number] | null = null;

  /** The way the card's printed face points, in world space. */
  const faceNormal = () => vec3.transformQuat(vec3.set(0, 0, 1, face), pose.rotation, face);

  /** Casts the ray through a canvas point at the card, as drawn this frame. */
  const hitCard = (x: number, y: number) => {
    view.rayAt(x, y, ray);
    const undo = quat.inverse(pose.rotation);
    const o = vec3.transformQuat(vec3.sub(ray.origin, pose.position), undo);
    const dir = vec3.transformQuat(ray.direction, undo);
    if (Math.abs(dir[2]) < 1e-6) return undefined;
    const isFront = dir[2] < 0;
    const t = ((isFront ? CARD.halfDepth : -CARD.halfDepth) - o[2]) / dir[2];
    if (t < 0) return undefined;
    const lx = o[0] + dir[0] * t;
    const ly = o[1] + dir[1] * t;
    if (boxDistance(lx, ly, CARD.halfWidth, CARD.halfHeight, CARD.radius) > 0) return undefined;
    const slotHalfH = SLOT.halfH * 2 * CARD.halfHeight;
    if (boxDistance(lx, ly - HOLE_Y, SLOT.halfW * 2 * CARD.halfWidth, slotHalfH, slotHalfH) < 0) {
      return undefined;
    }
    // The art point under the ray: the back's art is mirrored, so it reads from behind
    const across = lx / (2 * CARD.halfWidth);
    const artX = (isFront ? 0.5 + across : 0.5 - across) * ART.width;
    const artY = (0.5 - ly / (2 * CARD.halfHeight)) * ART.height;
    const link = onLink(isFront ? printed.front.links : printed.back.links, artX, artY);
    const onFoil =
      !used &&
      isFront &&
      boxDistance(
        lx - FOIL_CENTER[0],
        ly - FOIL_CENTER[1],
        FOIL_SIZE.w / 2,
        FOIL_SIZE.h / 2,
        FOIL.radius * 2 * CARD.halfHeight,
      ) < 0;
    return {
      world: vec3.addScaled(ray.origin, ray.direction, t),
      onFoil,
      link,
      /** Where on the foil, in world units from its top-left corner, +y down. */
      foil: [
        lx - FOIL_CENTER[0] + FOIL_SIZE.w / 2,
        FOIL_CENTER[1] + FOIL_SIZE.h / 2 - ly,
      ] as [number, number],
    };
  };

  const scratchTo = (x: number, y: number) => {
    const hit = hitCard(x, y);
    if (!hit) {
      last = null;
      return;
    }
    const [fx, fy] = hit.foil;
    const [lx, ly] = last ?? hit.foil;
    scratch.stroke(lx, ly, fx, fy);
    last = hit.foil;
    const moved = Math.hypot(fx - lx, fy - ly);
    if (hit.onFoil && moved > 0.005) {
      flakes.scrape(hit.world, faceNormal(), Math.min(14, 2 + Math.round(moved * 90)));
    }
    if (!revealing && scratch.progress >= REVEAL_AT) {
      revealing = true;
      const center = vec3.transformQuat([FOIL_CENTER[0], FOIL_CENTER[1], CARD.halfDepth], pose.rotation);
      flakes.shed(vec3.add(center, pose.position), faceNormal(), FOIL_SIZE.w, FOIL_SIZE.h);
      events.dispatchEvent(new Event('reveal'));
    }
  };

  const input = {
    /** What a pointer at (x, y) would act on. */
    hover(x: number, y: number): Hover {
      const hit = hitCard(x, y);
      if (!hit) return null;
      if (hit.onFoil) return revealing ? 'code' : 'foil';
      return hit.link ? 'link' : 'card';
    },

    down(x: number, y: number) {
      const hit = hitCard(x, y);
      if (!hit) return;
      // A link still drags the card; only a press that barely moves opens it, as it comes up
      pressed = hit.link ? [x, y] : null;
      if (hit.onFoil && revealing) {
        flash = 1;
        events.dispatchEvent(new Event('copy'));
      } else if (hit.onFoil) {
        mode = 'scratch';
        last = null;
        rig.hold();
        scratchTo(x, y);
      } else {
        mode = 'drag';
        dragDepth = hit.world[2];
        rig.grab(hit.world);
      }
    },

    move(x: number, y: number) {
      if (pressed && Math.hypot(x - pressed[0], y - pressed[1]) > CLICK_SLOP) pressed = null;
      if (mode === 'scratch') {
        scratchTo(x, y);
      } else if (mode === 'drag') {
        view.rayAt(x, y, ray);
        const t = (dragDepth - ray.origin[2]) / ray.direction[2];
        rig.dragTo(vec3.addScaled(ray.origin, ray.direction, t));
      }
    },

    up() {
      if (pressed) events.dispatchEvent(new Event('visit'));
      pressed = null;
      mode = 'idle';
      last = null;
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
    hint: used ? 'This voucher has already been used.' : 'Drag the card · Scratch the foil to reveal your code',
    /** The card and hook are opaque, drawn before the backdrop; the line and flakes blend over it. */
    drawings: { card: card.drawing, hook: line.hookDrawing, line: line.lineDrawing, flakes: flakes.drawing },
    swarms: [flakes.system],
    compiled: [scratch],

    /** Advances the physics one fixed step. */
    step() {
      rig.step();
    },

    /** Places the card, line and foil for this frame, `alpha` of the way to the next step. */
    update(frame: Frame, alpha: number) {
      rig.ease(frame.dt);
      vec3.copy(pose.position, was);
      rig.cardPose(alpha, pose);
      const speed = vec3.distance(was, pose.position) / Math.max(frame.dt, 1e-3);
      if (speed > WAKE_SPEED) life.trail(pose.position, speed);

      if (revealing) reveal = Math.min(1, reveal + frame.dt / REVEAL_TIME);
      flash = Math.max(0, flash - frame.dt * 1.6);
      card.update(pose, reveal, flash);
      line.update(rig.anchor(alpha, anchor), faceNormal(), rig.above());
    },

    /** Paints this frame's scratches into the foil's mask. */
    record(frame: Frame) {
      scratch.record(frame);
    },

    destroy() {
      for (const made of [front, back, ink, metal, scratch, line, flakes]) made.destroy();
      rig.destroy();
    },
  };
}
