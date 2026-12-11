import { lines, materials, shading } from '@typegpu/kit';
import { d, std, type TgpuRoot } from 'typegpu';
import { vec3, type Vec3 } from 'wgpu-matrix';
import { HOLE, HOOK } from './layout.ts';

/** Points along the fishing line. */
const POINTS = 41;
/**
 * How far the line carries on straight up past the point it hangs from, so its end, and whoever
 * holds the rod, is always out of view, even while the card is reeled in from below.
 */
const REACH = 40;
/** The line's thickness in world units; it never draws thinner than a pixel and a bit. */
const LINE_WIDTH = 0.008;

/** The four control points around a curve segment, reused for every point. */
const p = [0, 1, 2, 3].map(() => [0, 0, 0]);
const gap = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * Catmull-Rom with chordal spacing, as three.js's `CatmullRomCurve3` computes it: `count + 1`
 * points through `controls`, written as x, y, z into `out`.
 */
function chordal(controls: readonly Vec3[], count: number, out: Float32Array) {
  const n = controls.length;
  for (let s = 0; s <= count; s++) {
    const at = ((n - 1) * s) / count;
    let i = Math.floor(at);
    let w = at - i;
    if (i >= n - 1) {
      i = n - 2;
      w = 1;
    }
    for (let k = 0; k < 3; k++) {
      p[1][k] = controls[i][k];
      p[2][k] = controls[i + 1][k];
      p[0][k] = i > 0 ? controls[i - 1][k] : 2 * controls[0][k] - controls[1][k];
      p[3][k] = i + 2 < n ? controls[i + 2][k] : 2 * controls[n - 1][k] - controls[n - 2][k];
    }
    let dt1 = gap(p[1], p[2]);
    if (dt1 < 1e-4) dt1 = 1;
    let dt0 = gap(p[0], p[1]);
    if (dt0 < 1e-4) dt0 = dt1;
    let dt2 = gap(p[2], p[3]);
    if (dt2 < 1e-4) dt2 = dt1;
    for (let k = 0; k < 3; k++) {
      const x0 = p[0][k];
      const x1 = p[1][k];
      const x2 = p[2][k];
      const x3 = p[3][k];
      const t1 = ((x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1) * dt1;
      const t2 = ((x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2) * dt1;
      const c2 = -3 * x1 + 3 * x2 - 2 * t1 - t2;
      const c3 = 2 * x1 - 2 * x2 + t1 + t2;
      out[s * 3 + k] = x1 + t1 * w + c2 * w * w + c3 * w * w * w;
    }
  }
  return out;
}

/** The hook's shape in its own plane: `w` towards the card's face, `u` up the line, `s` sideways. */
function hookShape() {
  const r = HOOK.bend;
  const L = HOOK.shank;
  const e = HOOK.eye;
  const tip = HOOK.point;
  const body: [number, number, number, number][] = [];
  const taper = (u: number) => HOOK.wire * Math.min(1, 0.2 + (0.8 * (tip - u)) / 0.14);
  // The point, down behind the card, round the bend under the hole's top edge, up the shank
  for (let i = 0; i <= 8; i++) {
    const u = tip * (1 - i / 8);
    body.push([-r, u, 0, taper(u)]);
  }
  for (let i = 1; i <= 18; i++) {
    const a = Math.PI + (Math.PI * i) / 18;
    body.push([r * Math.cos(a), r * Math.sin(a), 0, HOOK.wire]);
  }
  for (let i = 1; i <= 8; i++) body.push([r, (L * i) / 8, 0, HOOK.wire]);
  // The eye, a ring turned across the bend
  for (let i = 1; i <= 16; i++) {
    const a = (Math.PI * 2 * i) / 16;
    body.push([r, L + e - e * Math.cos(a), e * Math.sin(a), HOOK.wire * 0.8]);
  }
  const barb: [number, number, number, number][] = [
    [-r, tip, 0, HOOK.wire * 0.25],
    [-r + 0.022, tip - 0.05, 0, HOOK.wire * 0.55],
    [-r + 0.036, tip - 0.09, 0, HOOK.wire * 0.2],
  ];
  return { body, barb, eyeTop: [r, L + 2 * e, 0] as const };
}

/** Clear monofilament: a faint body with a bright glint where the tube catches the light. */
const monofilament = (fragment: lines.Fragment) => {
  'use gpu';
  const point = shading.pointAt(fragment.position, fragment.normal);
  const lit = shading.shade(materials.glossy(d.vec3f(0.7, 0.82, 0.85), 0.12), point);
  const alpha = (0.45 + 0.35 * (1 - std.abs(fragment.across))) * fragment.coverage;
  return d.vec4f(lit * alpha, alpha);
};

/** Polished steel. */
const steel = (fragment: lines.Fragment) => {
  'use gpu';
  const point = shading.pointAt(fragment.position, fragment.normal);
  const lit = shading.shade(materials.metal(d.vec3f(0.92, 0.92, 0.94), 0.3), point);
  return d.vec4f(lit * fragment.coverage, fragment.coverage);
};

/**
 * The fishing line and its hook. The hook hangs through the card's hole, turned towards the line
 * above it, and the line runs from the hook's eye through the rope joints up out of view.
 */
export function createLine(root: TgpuRoot) {
  const shape = hookShape();
  const line = lines.create(root, {
    capacity: 1,
    length: POINTS,
    units: 'world',
    minWidth: { pixels: 1.2 },
    shade: monofilament,
    label: 'fishing line',
  });
  const hook = lines.create(root, {
    capacity: 2,
    length: shape.body.length,
    units: 'world',
    blend: 'opaque',
    shade: steel,
    label: 'hook',
  });

  const points = new Float32Array(POINTS * 3);
  const lineStyle = { width: LINE_WIDTH, color: [1, 1, 1, 1] };
  const placed = {
    body: new Float32Array(shape.body.length * 3),
    barb: new Float32Array(shape.barb.length * 3),
  };
  const styles = {
    body: { width: shape.body.map((p) => p[3]), color: [1, 1, 1, 1] },
    barb: { width: shape.barb.map((p) => p[3]), color: [1, 1, 1, 1] },
  };
  const up = vec3.create();
  const toward = vec3.create();
  const side = vec3.create();
  const pivot = vec3.create();
  const eye = new Float32Array(3);
  const rod = vec3.create();
  /** What the line runs through: the hook's eye, the points above it, and the rod far up. */
  const controls: Vec3[] = [];

  /** Writes `local` hook points into `out` in the frame of the hook. */
  const place = (local: readonly (readonly number[])[], out: Float32Array) => {
    for (let i = 0; i < local.length; i++) {
      const [w, u, s] = local[i];
      for (let k = 0; k < 3; k++) {
        out[i * 3 + k] = pivot[k] + toward[k] * w + up[k] * u + side[k] * s;
      }
    }
    return out;
  };
  const eyeTop = [shape.eyeTop];

  return {
    /** The hook's drawing is opaque; the line's blends over what is behind it. */
    hookDrawing: hook.drawing,
    lineDrawing: line.drawing,

    /**
     * Hangs the hook through the hole centred on `anchor`, its bend just under the hole's top
     * edge whichever way the card has turned about it, facing the card's `face` normal,
     * and runs the line from its eye through `above`, the rope joints up to the point it hangs
     * from, and on straight up out of view.
     */
    update(anchor: Vec3, face: Vec3, above: readonly Vec3[]) {
      // Towards the line, but laid in the card's plane: through the hole, the hook can only turn
      // within it, however the line runs
      vec3.sub(above[0], anchor, up);
      vec3.normalize(vec3.addScaled(up, face, -vec3.dot(up, face), up), up);
      // Turned a little about the line, the bend shows in profile while it still clears the card
      vec3.cross(up, face, side);
      vec3.scale(face, Math.cos(HOOK.turn), toward);
      vec3.addScaled(toward, side, Math.sin(HOOK.turn), toward);
      vec3.cross(up, toward, side);
      vec3.addScaled(anchor, up, HOLE.radius - HOOK.wire / 2 - HOOK.rest + HOOK.bend, pivot);

      hook.write(0, place(shape.body, placed.body), styles.body);
      hook.write(1, place(shape.barb, placed.barb), styles.barb);
      place(eyeTop, eye);
      vec3.set(0, REACH, 0, rod);
      vec3.add(above[above.length - 1], rod, rod);
      controls.length = 0;
      controls.push(eye, ...above, rod);
      line.write(0, chordal(controls, POINTS - 1, points), lineStyle);
    },

    destroy() {
      line.destroy();
      hook.destroy();
    },
  };
}
