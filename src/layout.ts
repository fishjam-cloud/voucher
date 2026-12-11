/**
 * Shared measurements of the voucher card, read by the physics, the painted art and the shaders.
 * Card uv runs 0..1 left to right and 0..1 top to bottom, as the painted art does.
 */

/** World units per millimetre: the card is a bank card, 85.6 mm long, drawn 2.6 units long. */
const MM = 2.6 / 85.6;

/**
 * Whether the card hangs upright, from its short edge: on a screen taller than it is wide, such as
 * a phone held upright. Decided once, as the page loads.
 */
export const PORTRAIT = typeof matchMedia === 'function' && matchMedia('(orientation: portrait)').matches;

/** A bank card's long and short sides (ISO ID-1, 85.6 × 53.98 mm), as half lengths. */
const LONG = (85.6 * MM) / 2;
const SHORT = (53.98 * MM) / 2;
/**
 * An upright card's half height: shorter than a bank card's 85.6 mm, as its layout, a strip of foil
 * under the discount, needs less height than a bank card is long.
 */
const UPRIGHT = (76 * MM) / 2;

/**
 * Half extents of the card in world units, with 3.18 mm corners, 0.5 mm thick: a bank card on its
 * side, or upright and a little shorter.
 */
export const CARD = {
  halfWidth: PORTRAIT ? SHORT : LONG,
  halfHeight: PORTRAIT ? UPRIGHT : SHORT,
  halfDepth: (0.5 * MM) / 2,
  radius: 3.18 * MM,
} as const;

/** Card art resolution, 1600 pixels along a bank card's long side, with the card's aspect ratio. */
export const ART = {
  width: Math.round((1600 * CARD.halfWidth) / LONG),
  height: Math.round((1600 * CARD.halfHeight) / LONG),
} as const;

/** The padding between the card's edge and what is printed on it, in art pixels, on every side. */
export const PAD = 80;

/**
 * The header row on the top padding, in art pixels: the wordmark's width and aspect, and the
 * Software Mansion logo's height and aspect, the logo in the top right corner.
 */
export const HEADER = {
  logoW: PORTRAIT ? 330 : 360,
  logoAspect: 325 / 90,
  badgeHeight: 140,
  badgeAspect: 234 / 122,
} as const;

/**
 * The logo's top and width in art pixels, in the top right corner on the padding, and its box in
 * card uv for the shader's holographic chrome.
 */
export const BADGE_TOP = PAD;
export const BADGE_WIDTH = Math.round(HEADER.badgeHeight * HEADER.badgeAspect);
export const BADGE_UV = {
  left: (ART.width - PAD - BADGE_WIDTH) / ART.width,
  top: BADGE_TOP / ART.height,
  width: BADGE_WIDTH / ART.width,
  height: HEADER.badgeHeight / ART.height,
} as const;

/** Room kept under the foil on an upright card for the redeem line and its hint, in art pixels. */
const UNDER_FOIL = 170;

/**
 * The foil in art pixels: a narrow strip, long enough for the code. On a wide card it sits on the
 * bottom padding, the redeem lines beside it; on an upright one it spans the card above them.
 */
export const FOIL_ART = PORTRAIT
  ? { left: PAD, top: ART.height - PAD - UNDER_FOIL - 200, right: ART.width - PAD, bottom: ART.height - PAD - UNDER_FOIL }
  : { left: PAD, top: ART.height - PAD - 170, right: 840, bottom: ART.height - PAD };

/** The scratch-off foil on the front, in card uv; its corner radius is a share of the card height. */
export const FOIL = {
  x: FOIL_ART.left / ART.width,
  y: FOIL_ART.top / ART.height,
  w: (FOIL_ART.right - FOIL_ART.left) / ART.width,
  h: (FOIL_ART.bottom - FOIL_ART.top) / ART.height,
  radius: 40 / ART.height,
} as const;

/** The round hole the hook goes through: radius, and centre below the top edge, in world units. */
export const HOLE = { radius: 0.04, fromTop: 0.19 } as const;

/** The hole as a rounded box in card uv: centre and half size. */
export const SLOT = {
  x: 0.5,
  y: HOLE.fromTop / (CARD.halfHeight * 2),
  halfW: HOLE.radius / (CARD.halfWidth * 2),
  halfH: HOLE.radius / (CARD.halfHeight * 2),
} as const;

/** The hole's centre, in card-local world units with +y up: the card hangs and turns about it. */
export const HOLE_Y = CARD.halfHeight - HOLE.fromTop;

/**
 * The fish hook, in world units: radius of its bend, wire width, shank length, eye radius and the
 * point's length above the bend; how far it turns about the line, in radians, so its bend shows;
 * and how far below the hole's top edge the bend sits, clear of the card. Turned further, or
 * resting higher, the card would cut through the wire.
 */
export const HOOK = {
  bend: 0.085,
  wire: 0.024,
  shank: 0.52,
  eye: 0.04,
  point: 0.3,
  turn: (20 * Math.PI) / 180,
  rest: 0.04,
} as const;

/** The foil's size in world units, the space strokes are measured in. */
export const FOIL_SIZE = {
  w: FOIL.w * CARD.halfWidth * 2,
  h: FOIL.h * CARD.halfHeight * 2,
} as const;

/** Scratch mask resolution, with the foil's aspect ratio. */
export const MASK = { width: 1024, height: Math.round((1024 * FOIL_SIZE.h) / FOIL_SIZE.w) } as const;

/** Radius of the scratching coin's edge, in world units. */
export const BRUSH = 0.05;

/** Share of the foil scratched before the rest falls away on its own. */
export const REVEAL_AT = 0.6;

/** Fishjam brand colours, as sRGB hex. */
export const BRAND = {
  blue: '#38B5DC',
  blueDeep: '#218BAB',
  blueLight: '#ADE2FF',
  orange: '#ED716D',
  yellow: '#FAE19E',
  cream: '#FCF6E7',
  ink: '#090A0B',
  night: '#000824',
} as const;
