import { passes, targets, type Frame } from '@typegpu/kit';
import { perlin2d } from '@typegpu/noise';
import { d, std, type TgpuRoot } from 'typegpu';
import { BRUSH, FOIL_SIZE, MASK } from './layout.ts';

/** The most stroke segments painted in one frame; more wait for the next. */
const BATCH = 64;
/** Cells of the grid that measures how much of the foil is gone. */
const GRID = { x: 72, y: 24 } as const;

const Stroke = d.struct({ position: d.vec4f, local: d.vec2f, segment: d.u32 });
const Seen = d.struct({ color: d.vec4f });

/** Distance from `p` to the segment from `a` to `b`. */
const toSegment = (p: d.v2f, a: d.v2f, b: d.v2f) => {
  'use gpu';
  const ab = b - a;
  const t = std.saturate(std.dot(p - a, ab) / std.max(std.dot(ab, ab), 0.000001));
  return std.length(p - (a + ab * t));
};

/**
 * The scratch mask: an r8 texture over the foil, 1 where it is scratched off. Strokes between
 * pointer positions are stamped in with a `max` blend, as capsules with a ragged edge.
 */
export function createScratch(root: TgpuRoot) {
  const sheet = targets.create(
    root,
    { width: MASK.width, height: MASK.height, pixelRatio: 1 },
    { mask: { format: 'r8unorm', sampled: true } },
  );
  const paint = passes.create(root, sheet, { mask: passes.color });
  const segments = root.createUniform(d.arrayOf(d.vec4f, BATCH));
  const pending: number[] = [];
  const batch = new Float32Array(BATCH * 4);
  let queued = 0;

  const drawn = paint.add({
    Vertex: Stroke,
    at: (vertexIndex: number, instanceIndex: number) => {
      'use gpu';
      const s = segments.$[instanceIndex];
      const reach = BRUSH * 1.4;
      const low = std.min(s.xy, s.zw) - reach;
      const high = std.max(s.xy, s.zw) + reach;
      const corners = [d.vec2f(0, 0), d.vec2f(1, 0), d.vec2f(0, 1), d.vec2f(0, 1), d.vec2f(1, 0), d.vec2f(1, 1)];
      const local = std.mix(low, high, corners[vertexIndex]);
      const clip = d.vec2f((local.x / FOIL_SIZE.w) * 2 - 1, 1 - (local.y / FOIL_SIZE.h) * 2);
      return Stroke({ position: d.vec4f(clip, 0, 1), local, segment: instanceIndex });
    },
    flat: ['segment'],
    pixelOf: (stroke: d.Infer<typeof Stroke>) => {
      'use gpu';
      const s = segments.$[stroke.segment];
      const ragged = perlin2d.sample(stroke.local * 38) * BRUSH * 0.35;
      const away = toSegment(stroke.local, s.xy, s.zw) - BRUSH - ragged;
      return Seen({ color: d.vec4f(1 - std.smoothstep(-0.008, 0.004, away)) });
    },
    color: passes.shaded,
    blend: {
      color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
      alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
    },
    draw: (pass) => pass.draw(6, queued),
    label: 'scratch',
  });

  const cells = new Uint8Array(GRID.x * GRID.y);
  let covered = 0;

  /** Marks the grid cells a stroke from `a` to `b` covers. */
  const measure = (ax: number, ay: number, bx: number, by: number) => {
    const cw = FOIL_SIZE.w / GRID.x;
    const ch = FOIL_SIZE.h / GRID.y;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = Math.max(dx * dx + dy * dy, 1e-9);
    const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - BRUSH) / cw));
    const x1 = Math.min(GRID.x - 1, Math.floor((Math.max(ax, bx) + BRUSH) / cw));
    const y0 = Math.max(0, Math.floor((Math.min(ay, by) - BRUSH) / ch));
    const y1 = Math.min(GRID.y - 1, Math.floor((Math.max(ay, by) + BRUSH) / ch));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * GRID.x + x;
        if (cells[i]) continue;
        const px = (x + 0.5) * cw;
        const py = (y + 0.5) * ch;
        const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2));
        if (Math.hypot(px - (ax + dx * t), py - (ay + dy * t)) <= BRUSH) {
          cells[i] = 1;
          covered++;
        }
      }
    }
  };

  return {
    view: sheet.textures.mask.createView(d.texture2d(d.f32)),

    /** Scratches from `a` to `b`, in world units from the foil's top-left corner, +y down. */
    stroke(ax: number, ay: number, bx: number, by: number) {
      pending.push(ax, ay, bx, by);
      measure(ax, ay, bx, by);
    },

    /** Share of the foil scratched off, from 0 to 1. */
    get progress() {
      return covered / cells.length;
    },

    /**
     * Paints the strokes since the last frame into the mask, up to a batch. The uniform is written
     * once a frame, since every pass of the frame reads what it holds at submission.
     */
    record(frame: Frame) {
      if (pending.length === 0) return;
      const taken = pending.splice(0, BATCH * 4);
      batch.set(taken);
      queued = taken.length / 4;
      segments.write(batch);
      paint.record(frame, drawn, { clear: false });
    },

    initAsync() {
      return paint.initAsync();
    },

    destroy() {
      paint.destroy();
      sheet.destroy();
    },
  };
}
