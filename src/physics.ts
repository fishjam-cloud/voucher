import type { RigidBody } from '@dimforge/rapier3d-compat';
import { quat, vec3, type Quat, type Vec3 } from 'wgpu-matrix';
import { CARD, HOLE_Y } from './layout.ts';

/**
 * Where the line hangs from once reeled in, above the top of the view, is three rope lengths and
 * the hook's height above the catch's centre, so the catch hangs just above the middle of the
 * screen.
 */
const ABOVE = 3.05;
/** How far below that the line starts, with the catch just out of view under the screen. */
const DEPTH = 5.5;
/** Seconds the reel takes to bring the card up, and the rod's tremble to grow as it starts. */
const REEL_TIME = 3.6;
const TREMBLE_IN = 0.6;
/** The physics step: 60 a second. */
export const STEP = 1 / 60;
/** Gravity, gentle: the water holds the card up. */
const GRAVITY = -14;
/** The water's drag on the rope and the card, per second, against motion and against turning. */
const ROPE_DRAG = 4;
const CARD_DRAG = 5;
/** Less drag against turning, so the card turns about the hook through its hole. */
const CARD_SPIN_DRAG = 2;
/**
 * How far the card may turn like a wheel about its hole, in radians, and the share of a drag's
 * pull that turns it rather than moves it.
 */
const MAX_WHEEL = (35 * Math.PI) / 180;
const WHEEL_SHARE = 0.25;
/**
 * What hangs on the line: its collider's half extents, its weight, and where the hook holds it, in
 * its own frame.
 */
export interface Hanging {
  half: readonly [number, number, number];
  mass: number;
  anchor: readonly [number, number, number];
  /** How far it may turn like a wheel about the hook, in radians, before the water stops it. */
  wheel: number;
}

/**
 * The voucher card, hung from the centre of its hole, which it turns about. Its weight is light
 * enough for the rope to hold it without stretching, and what the drag, the reel and the turning
 * were tuned for.
 */
const CARD_HANGING: Hanging = {
  half: [CARD.halfWidth, CARD.halfHeight, CARD.halfDepth],
  mass: 0.078,
  anchor: [0, HOLE_Y, 0],
  wheel: MAX_WHEEL,
};
/**
 * How hard the card's face turns back towards the screen each step, per radian it is turned away,
 * and the extra drag, per second, on turning out of the screen's plane.
 */
const FACE_PULL = 0.06;
const FACE_DRAG = 3;
/**
 * How much harder the face holds against tipping forward or back while the card is dragged about,
 * as the slack line would tip it pulled above the hook.
 */
const FACE_HELD = 5;
/**
 * How hard the card turns about the line towards where it aims, each step per radian it is off,
 * and the water's extra drag on that turn, per second: light enough for a swing to overshoot a
 * little as it comes back.
 */
const TWIRL_PULL = 0.12;
const TWIRL_DRAG = 1.5;
/** How far, in radians, the card twirls about the line as it hangs, to look alive: 18° at most. */
const TWIRL = (18 * Math.PI) / 180;
/**
 * How far moving sideways turns the card about the line, in radians per unit of speed, and at
 * most: the water holds back its trailing edge, and when it stops it swings back.
 */
const SWING = 0.15;
const MAX_SWING = 0.6;
/** How fast the line's middle joints catch up with their bodies, to hide jitter on hard pulls. */
const MIN_SPEED = 6;
const MAX_SPEED = 25;
/**
 * Dragging through water: the grabbed point closes this share of the gap to the pointer each
 * second, no faster than `DRAG_SPEED` world units a second, and gathers speed at `DRAG_GRIP` per
 * second. It is pulled, not moved, so a card pulled off centre turns about its hole.
 */
const DRAG_FOLLOW = 6.5;
const DRAG_SPEED = 5.5;
const DRAG_GRIP = 4;
/**
 * How hard a hand pulls, as the mass its drag would move: stronger than the reel's drag, so a
 * steady pull takes line off the reel.
 */
const HAND = 0.25;
/**
 * The rod: the fisher holds the point where the line leaves its tip, closing `REEL_FOLLOW` of the
 * gap to it each second, reeling in no faster than `REEL_SPEED` world units a second, with a grip
 * of `REEL_GRIP` newtons per unit of speed. Pulled harder than `REEL_DRAG` newtons, about twice
 * what the hanging card and line weigh, the reel lets line out.
 */
const TIP_MASS = 0.3;
const REEL_FOLLOW = 3;
const REEL_SPEED = 2.5;
const REEL_GRIP = 30;
const REEL_DRAG = 5;
/** Line out beyond which the fisher reels in a turn of the handle at a time, in world units. */
const REELING = 0.25;
/** The fastest a released card may drift on. */
const MAX_THROW = 5;
/**
 * How much the card's own up steadies the way up laid in its plane: as the card lies flat, the
 * world's up there vanishes, and without it the turning about the card's axes would spin it wildly.
 */
const UPRIGHT_HOLD = 0.1;
/**
 * Collision groups, as Rapier packs them: what a collider is in the high 16 bits, and what it
 * collides with in the low. The rope's segments keep clear of each other but pass what hangs on
 * the line: against it, the heavy rope would shove the light card about, or tunnel into it and
 * jitter.
 */
const ROPE_GROUPS = 0x0002_0002;
const CATCH_GROUPS = 0x0001_0001;

/** A pose of the card: where it is and how it is turned. */
export interface Pose {
  readonly position: Vec3;
  readonly rotation: Quat;
}

export const createPose = (): Pose => ({ position: vec3.create(), rotation: quat.identity() });

const Y = vec3.create(0, 1, 0);
const Z = vec3.create(0, 0, 1);

let rapier: Promise<typeof import('@dimforge/rapier3d-compat').default> | undefined;

/**
 * Downloads and starts Rapier, once. It inlines its WebAssembly, so it is a large chunk of its
 * own: start it as early as the page knows something will hang on the line.
 */
export function loadPhysics() {
  rapier ??= import('@dimforge/rapier3d-compat').then(async ({ default: RAPIER }) => {
    await RAPIER.init();
    return RAPIER;
  });
  return rapier;
}

/**
 * A fishing line of three rope segments from a rod's tip to a card: Rapier bodies joined by rope
 * joints, the last one held by a ball joint at the centre of the card's hole, which the card turns
 * about. The fisher reels the card up from below, then holds
 * the tip as it drifts in a gentle current; pulled hard, the reel lets line out, and the fisher
 * reels it back in.
 */
export async function createRig(hanging: Hanging = CARD_HANGING) {
  const RAPIER = await loadPhysics();
  const world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
  world.timestep = STEP;

  const top = [0, ABOVE + hanging.anchor[1], 0] as const;
  const start = top[1] - DEPTH;
  const segment = (i: number) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        // Hanging straight down, where the bare line hung while the catch was on its way
        .setTranslation(top[0], start - i, top[2])
        .setLinearDamping(ROPE_DRAG)
        .setAngularDamping(ROPE_DRAG),
    );
    // Heavy segments: Rapier's solver lets a light rope stretch under the card
    world.createCollider(RAPIER.ColliderDesc.ball(0.1).setDensity(10).setCollisionGroups(ROPE_GROUPS), body);
    return body;
  };

  // Held up by the fisher, not by its own colliders or gravity
  const tip = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(top[0], start, top[2])
      .setGravityScale(0)
      .setAdditionalMass(TIP_MASS)
      .lockRotations(),
  );
  const j1 = segment(1);
  const j2 = segment(2);
  const j3 = segment(3);
  const card = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(top[0] - hanging.anchor[0], start - 3 - hanging.anchor[1], top[2])
      .setLinearDamping(CARD_DRAG)
      .setAngularDamping(CARD_SPIN_DRAG),
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(...hanging.half)
      .setDensity(hanging.mass / (8 * hanging.half[0] * hanging.half[1] * hanging.half[2]))
      .setCollisionGroups(CATCH_GROUPS),
    card,
  );

  const origin = { x: 0, y: 0, z: 0 };
  for (const [a, b] of [
    [tip, j1],
    [j1, j2],
    [j2, j3],
  ] as const) {
    world.createImpulseJoint(RAPIER.JointData.rope(1, origin, origin), a, b, true);
  }
  // The last joint sits in the card's hole, inside its collider
  world
    .createImpulseJoint(
      RAPIER.JointData.spherical(origin, { x: hanging.anchor[0], y: hanging.anchor[1], z: hanging.anchor[2] }),
      j3,
      card,
      true,
    )
    .setContactsEnabled(false);

  const bodies = [tip, j1, j2, j3, card];
  const at = (body: RigidBody, out: Vec3) => {
    const t = body.translation();
    return vec3.set(t.x, t.y, t.z, out);
  };
  const turnOf = (body: RigidBody, out: Quat) => {
    const r = body.rotation();
    return quat.set(r.x, r.y, r.z, r.w, out);
  };

  /** The middle joints, eased towards their bodies each frame. */
  const lerped = [at(j1, vec3.create()), at(j2, vec3.create())];
  /** Card poses before and after the last step, for drawing between steps. */
  const before = createPose();
  const after = createPose();
  at(card, after.position);
  turnOf(card, after.rotation);
  vec3.copy(after.position, before.position);
  quat.copy(after.rotation, before.rotation);
  /** The card's last joint before and after the last step. */
  const anchorBefore = at(j3, vec3.create());
  const anchorAfter = vec3.copy(anchorBefore);
  /** The line's points above the hook: the eased middle joints, then the rod's tip. */
  const tipAt = at(tip, vec3.create());
  const above = [lerped[1], lerped[0], tipAt];

  // Scratch space for the step's arithmetic
  const home = vec3.create();
  const out = vec3.create();
  const reel = vec3.create();
  const grip = vec3.create();
  const moved = vec3.create();
  const turn = quat.create();
  const arm = vec3.create();
  const point = vec3.create();
  const moving = vec3.create();
  const push = vec3.create();
  const face = vec3.create();
  const upright = vec3.create();
  const across = vec3.create();
  const spinning = vec3.create();
  const aim = vec3.create();
  const onto = vec3.create();
  const level = vec3.create();
  const crossed = vec3.create();
  const next = vec3.create();
  const now = vec3.create();

  let held: 'free' | 'drag' | 'hold' = 'free';
  let time = 0;
  /** The grabbed point on the card, in the card's frame, and where the pointer wants it. */
  const grabbed = vec3.create();
  const wanted = vec3.create();
  /** Where a card held still for scratching stays. */
  const target = vec3.create();
  const steer = vec3.create();

  const setKinematic = (kinematic: boolean) => {
    card.setBodyType(
      kinematic ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic,
      true,
    );
  };

  return {
    /** Advances the world one fixed step. */
    step() {
      time += STEP;
      // Where the fisher holds the tip: reeling in, easing out, the rod's tremble growing as the
      // reel starts and fading as the catch lands; then drifting in a slow current
      const reeled = Math.min(1, time / REEL_TIME);
      const rise = 1 - (1 - reeled) ** 3;
      const tremble = Math.sin(time * 2.4) * 0.25 * (1 - reeled) * Math.min(1, time / TREMBLE_IN);
      const drift = Math.sin(time * 0.45) * 0.14 * rise;
      vec3.set(top[0] + tremble + drift, start + DEPTH * rise, top[2] + Math.sin(time * 0.4 + 1) * 0.08 * rise, home);
      // The fisher pulls the tip there, reeling line back in a turn of the handle at a time, and
      // gives line once pulled harder than the reel's drag
      vec3.sub(home, at(tip, tipAt), out);
      const turning = reeled >= 1 && vec3.length(out) > REELING ? 0.35 + 0.65 * Math.sin(time * 8) ** 2 : 1;
      vec3.scale(out, REEL_FOLLOW, reel);
      const reelSpeed = vec3.length(reel);
      if (reelSpeed > REEL_SPEED * turning) vec3.scale(reel, (REEL_SPEED * turning) / reelSpeed, reel);
      const tipDrift = tip.linvel();
      vec3.sub(reel, vec3.set(tipDrift.x, tipDrift.y, tipDrift.z, moved), grip);
      vec3.scale(grip, REEL_GRIP, grip);
      const force = vec3.length(grip);
      if (force > REEL_DRAG) vec3.scale(grip, REEL_DRAG / force, grip);
      tip.applyImpulse({ x: grip[0] * STEP, y: grip[1] * STEP, z: grip[2] * STEP }, true);
      if (held === 'drag') {
        // Pull the grabbed point towards the pointer at a capped speed, gathered and shed slowly
        vec3.transformQuat(grabbed, turnOf(card, turn), arm);
        vec3.add(at(card, point), arm, point);
        const drift = card.linvel();
        const spin = card.angvel();
        vec3.cross(vec3.set(spin.x, spin.y, spin.z, spinning), arm, moving);
        vec3.add(moving, vec3.set(drift.x, drift.y, drift.z, moved), moving);
        vec3.scale(vec3.sub(wanted, point, steer), DRAG_FOLLOW, steer);
        const speed = vec3.length(steer);
        if (speed > DRAG_SPEED) vec3.scale(steer, DRAG_SPEED / speed, steer);
        const mass = card.mass();
        vec3.scale(vec3.sub(steer, moving, push), HAND * Math.min(1, DRAG_GRIP * STEP), push);
        // Across the screen only, turning the card only about its face's normal, like a wheel:
        // pushed anywhere else, the thin card would twist about its edge. The card's weight is
        // carried while held.
        push[2] = 0;
        card.applyImpulse({ x: push[0], y: push[1] - GRAVITY * mass * STEP, z: 0 }, true);
        vec3.transformQuat(Z, turn, face);
        const wheel = (vec3.dot(vec3.cross(arm, push, crossed), face) * WHEEL_SHARE * mass) / HAND;
        card.applyTorqueImpulse({ x: face[0] * wheel, y: face[1] * wheel, z: face[2] * wheel }, true);
      }
      if (held !== 'free') for (const body of bodies) body.wakeUp();
      if (held === 'hold') {
        card.setNextKinematicTranslation({ x: target[0], y: target[1], z: target[2] });
      } else {
        // The card turns about its own three axes: about its face like a wheel, about the line in
        // a twirl, and tipping forward or back. Taken about the card's own axes, a wheel turn never
        // tips a twirled card.
        turnOf(card, turn);
        vec3.transformQuat(Z, turn, face);
        vec3.transformQuat(Y, turn, level);
        vec3.addScaled(Y, face, -face[1], upright);
        vec3.normalize(vec3.addScaled(upright, level, UPRIGHT_HOLD, upright), upright);
        vec3.cross(face, upright, across);
        const spin = card.angvel();
        vec3.set(spin.x, spin.y, spin.z, spinning);
        let wheelSpin = vec3.dot(spinning, face);
        let twirlSpin = vec3.dot(spinning, upright);
        let tipSpin = vec3.dot(spinning, across);

        // Face the screen, but twirl slowly about the line, and further
        // while moving sideways, dragged or drifting: the water holds back the trailing edge
        const drift = card.linvel();
        const idle = TWIRL * (Math.sin(time * 0.37) * 0.6 + Math.sin(time * 0.83 + 1) * 0.4);
        const swing = Math.max(-MAX_SWING, Math.min(MAX_SWING, -drift.x * SWING));
        const twirl = idle + swing;
        vec3.cross(face, vec3.set(Math.sin(twirl), 0, Math.cos(twirl), aim), onto);
        twirlSpin = (twirlSpin + vec3.dot(onto, upright) * TWIRL_PULL) * (1 - TWIRL_DRAG * STEP);
        // Held firmer against tipping while dragged, as the slack line would tip it
        const firm = held === 'drag' ? FACE_HELD : 1;
        tipSpin = (tipSpin + vec3.dot(onto, across) * FACE_PULL * firm) * (1 - FACE_DRAG * firm * STEP);

        // Turned like a wheel past its limit, the water stops it and the hook turns it back
        const wheel = Math.atan2(vec3.dot(vec3.cross(upright, level, crossed), face), vec3.dot(upright, level));
        const over = Math.abs(wheel) - hanging.wheel;
        if (over > 0) {
          const side = Math.sign(wheel);
          if (wheelSpin * side > 0) wheelSpin = 0;
          wheelSpin -= side * over * 3;
        }
        vec3.scale(face, wheelSpin, next);
        vec3.addScaled(next, upright, twirlSpin, next);
        vec3.addScaled(next, across, tipSpin, next);
        card.setAngvel({ x: next[0], y: next[1], z: next[2] }, true);
      }
      vec3.copy(after.position, before.position);
      quat.copy(after.rotation, before.rotation);
      vec3.copy(anchorAfter, anchorBefore);
      world.step();
      at(card, after.position);
      turnOf(card, after.rotation);
      at(j3, anchorAfter);
    },

    /** Eases the line's middle joints by `dt` seconds of frame time. */
    ease(dt: number) {
      for (let i = 0; i < 2; i++) {
        at(i === 0 ? j1 : j2, now);
        const away = Math.max(0.1, Math.min(1, vec3.distance(lerped[i], now)));
        const rate = Math.min(1, dt * (MIN_SPEED + away * (MAX_SPEED - MIN_SPEED)));
        vec3.lerp(lerped[i], now, rate, lerped[i]);
      }
    },

    /** Writes into `pose` the card's pose `alpha` of the way from the last step to the next. */
    cardPose(alpha: number, pose: Pose) {
      vec3.lerp(before.position, after.position, alpha, pose.position);
      quat.slerp(before.rotation, after.rotation, alpha, pose.rotation);
      return pose;
    },

    /** Writes into `out` where the card hangs on the line, `alpha` of the way to the next step. */
    anchor(alpha: number, out: Vec3) {
      return vec3.lerp(anchorBefore, anchorAfter, alpha, out);
    },

    /** The line's points above the hook: the eased middle joints, then the point it hangs from. */
    above(): readonly Vec3[] {
      at(tip, tipAt);
      return above;
    },

    /** Starts dragging the card by the world point `hit` on it. */
    grab(hit: Vec3) {
      vec3.transformQuat(vec3.sub(hit, at(card, point)), quat.inverse(turnOf(card, turn)), grabbed);
      vec3.copy(hit, wanted);
      held = 'drag';
    },

    /** Moves where the grabbed point heads to `point`. */
    dragTo(point: Vec3) {
      if (held === 'drag') vec3.copy(point, wanted);
    },

    /** Holds the card still where it is, for scratching. */
    hold() {
      at(card, target);
      held = 'hold';
      setKinematic(true);
    },

    /** Lets go of the card, which drifts on at the speed it was moving. */
    release() {
      if (held === 'free') return;
      if (held === 'hold') setKinematic(false);
      held = 'free';
      const v = card.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      if (speed > MAX_THROW) {
        const k = MAX_THROW / speed;
        card.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
      }
    },

    get held() {
      return held;
    },

    destroy() {
      world.free();
    },
  };
}
