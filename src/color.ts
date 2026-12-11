import { d } from 'typegpu';

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** A `#rrggbb` colour in linear light, for shaders. */
export function linear(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  return d.vec3f(toLinear((n >> 16) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255));
}
