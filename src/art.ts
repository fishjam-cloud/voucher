import logoUrl from './assets/fishjam-logo.svg';
import logoWhiteUrl from './assets/fishjam-logo-white.svg';
import swmLogoUrl from './assets/swm-logo.svg';
import swmUrl from './assets/swm-symbol.svg';
import { ART, BADGE_TOP, BADGE_WIDTH, BRAND, FOIL, FOIL_ART, HEADER, MASK, PAD, PORTRAIT } from './layout.ts';
import type { Voucher } from './voucher.ts';

/** The wordmark's width over its height. */
const LOGO_ASPECT = HEADER.logoAspect;

/**
 * The front's type, in art pixels: the wordmark's width, the discount and its description, the
 * redeem line, and the code on its strip. An upright card, smaller on a phone's screen, sets the
 * discount larger.
 */
const FRONT = PORTRAIT
  ? { logoW: HEADER.logoW, discountSize: 330, descriptionSize: 68, redeemSize: 52, codeSize: 80 }
  : { logoW: HEADER.logoW, discountSize: 270, descriptionSize: 64, redeemSize: 46, codeSize: 72 };
/** The gap from the discount's baseline down to the top of its description, in art pixels. */
const DESCRIPTION_GAP = 40;
/** The foil's label sits this far above it, in art pixels. */
const LABEL_RISE = 22;
/** The gap between the code and the "tap to copy" under it, on the strip, in art pixels. */
const TAP_GAP = 20;
const REDEEM_LEAD = 'Redeem at ';
const SITE = 'fishjam.io';
const REDEEM = REDEEM_LEAD + SITE;
/**
 * The Software Mansion logo across from the wordmark: its size in art pixels, and the silver it is
 * printed in, under the polished metal the card's shader lays over it.
 */
const BADGE = {
  height: HEADER.badgeHeight,
  width: BADGE_WIDTH,
  print: '#C9CCD2',
} as const;
/** The link on the card: the brand's deep blue, underlined, with an arrow out. */
const LINK = { color: BRAND.blueDeep, underline: 4, drop: 9, arrowGap: 14 } as const;
const HINT_TEXT = 'Scratch the foil to reveal your one-time code.';
/** What a used voucher's card says instead, beside the code and under it. */
const USED_TEXT = 'This code has already been redeemed.';
const USED_MARK = 'ALREADY USED';
/** The width the discount and its description have: the card's, inside the padding. */
const TEXT_ROOM = ART.width - 2 * PAD;
/**
 * The redeem lines' left edge and width, in art pixels: beside the foil on a wide card, across an
 * upright one under it.
 */
const REDEEM_LEFT = PORTRAIT ? PAD : FOIL_ART.right + 64;
const REDEEM_ROOM = ART.width - PAD - REDEEM_LEFT;
/** Where the back's pieces go, in art pixels: the wordmark and tagline, and the site on the padding. */
const BACK = PORTRAIT ? { logoY: 600, taglineY: 860 } : { logoY: 320, taglineY: 590 };
/**
 * The redeem hint, in art pixels: its size, the step between its lines, how far below the last
 * line's baseline its lowest letters reach, and the step from the redeem line's baseline down to
 * its first line's.
 */
const HINT = { size: 40, line: 50, descent: 9, step: 62 } as const;
/** The Software Mansion symbol repeated over the foil: its width in mask pixels, and its grid. */
const MONOGRAM = { width: 104, step: 180, row: 78 } as const;

/**
 * The design system's typefaces, as its CSS variables hold them, read once the page's CSS is in:
 * DM Sans for everything, and its monospace for the code only, so 0 and O or 1 and I can't be
 * confused.
 */
let SANS = 'sans-serif';
let MONO = 'monospace';

async function loadImage(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

async function load() {
  const page = getComputedStyle(document.documentElement);
  SANS = page.getPropertyValue('--fonts-body').trim() || SANS;
  MONO = page.getPropertyValue('--fonts-mono').trim() || MONO;
  const [logo, logoWhite, swmLogo, swm] = await Promise.all([
    loadImage(logoUrl),
    loadImage(logoWhiteUrl),
    loadImage(swmLogoUrl),
    loadImage(swmUrl),
    document.fonts.load(`700 100px ${SANS}`),
    document.fonts.load(`500 100px ${SANS}`),
    document.fonts.load(`500 100px ${MONO}`),
  ]);
  return { logo, logoWhite, swmLogo, swm };
}

let loading: ReturnType<typeof load> | undefined;

/**
 * Loads the wordmarks and the Software Mansion logo and symbol, and waits for the brand fonts, so
 * the art paints with them. Loads once: start it as early as the page knows it shows a voucher.
 */
export function loadArt() {
  loading ??= load();
  return loading;
}

type Art = Awaited<ReturnType<typeof loadArt>>;

/** A rectangle of the art, in art pixels, that links to fishjam.io when clicked on the card. */
export interface LinkArea {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The area `text` covers, written at `x` and baseline `y` in the current font and alignment. */
function textArea(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): LinkArea {
  const m = ctx.measureText(text);
  return {
    x: x - m.actualBoundingBoxLeft,
    y: y - m.actualBoundingBoxAscent,
    w: m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
    h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent,
  };
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return { canvas, ctx };
}

/** `image` at `width` × `height`, recoloured to `color` wherever it is opaque. */
function tinted(image: HTMLImageElement, width: number, height: number, color: string) {
  const { canvas, ctx } = canvasOf(Math.round(width), Math.round(height));
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Sets the font to `weight` and `family` at `size` pixels, or smaller so `text` fits in `room`
 * pixels with the current letter spacing, and returns the size it chose.
 */
function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number,
  size: number,
  family: string,
  room: number,
) {
  ctx.font = `${weight} ${size}px ${family}`;
  const wide = ctx.measureText(text).width;
  if (wide <= room) return size;
  const fitted = Math.floor((size * room) / wide);
  ctx.font = `${weight} ${fitted}px ${family}`;
  return fitted;
}

/**
 * Writes `text` at `x` and baseline `y` in the current font as a link: in the link colour,
 * underlined, followed by an arrow pointing up and out, drawn since the font has none. Returns the
 * area it covers, arrow and underline included.
 */
function drawLink(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): LinkArea {
  const area = textArea(ctx, text, x, y);
  const width = ctx.measureText(text).width;
  const capHeight = ctx.measureText('H').actualBoundingBoxAscent;
  ctx.fillStyle = LINK.color;
  ctx.fillText(text, x, y);
  ctx.fillRect(x, y + LINK.drop, width, LINK.underline);

  // The arrow sits in a square the height of a small letter, top-aligned with the capitals
  const size = capHeight * 0.62;
  const left = x + width + LINK.arrowGap;
  const top = y - capHeight;
  ctx.save();
  ctx.strokeStyle = LINK.color;
  ctx.lineWidth = LINK.underline;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(left, top + size);
  ctx.lineTo(left + size, top);
  ctx.moveTo(left + size * 0.3, top);
  ctx.lineTo(left + size, top);
  ctx.lineTo(left + size, top + size * 0.7);
  ctx.stroke();
  ctx.restore();

  const right = left + size + LINK.underline;
  const bottom = Math.max(area.y + area.h, y + LINK.drop + LINK.underline);
  return { x: area.x, y: Math.min(area.y, top), w: right - area.x, h: bottom - Math.min(area.y, top) };
}

/**
 * Breaks `text` into lines no wider than `room` pixels in the current font, as evenly as it can,
 * so the last line is never a lone word.
 */
function wrap(ctx: CanvasRenderingContext2D, text: string, room: number) {
  const words = text.split(' ');
  const linesFor = (width: number) => {
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
    return lines;
  };
  const count = linesFor(room).length;
  let narrow = room;
  while (narrow > 10 && linesFor(narrow - 10).length === count) narrow -= 10;
  return linesFor(narrow);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Concentric rings, like a signal going out from `x`, `y`. */
function rings(ctx: CanvasRenderingContext2D, x: number, y: number, from: number, to: number, step: number) {
  for (let r = from; r <= to; r += step) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/**
 * Where the front's text goes, measured in its fonts. The redeem line and its wrapped hint sit
 * centred beside the foil on a wide card, and on the bottom padding of an upright one. The
 * discount and its description are centred between the wordmark and the foil's label.
 */
function frontLayout(ctx: CanvasRenderingContext2D, voucher: Voucher) {
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = '0px';
  ctx.font = `400 ${HINT.size}px ${SANS}`;
  const hint = wrap(ctx, voucher.used ? USED_TEXT : HINT_TEXT, REDEEM_ROOM);
  ctx.font = `700 ${FRONT.redeemSize}px ${SANS}`;
  const redeemRise = ctx.measureText(REDEEM).actualBoundingBoxAscent;
  const stack = redeemRise + HINT.step + (hint.length - 1) * HINT.line + HINT.descent;
  const stackBottom = PORTRAIT ? ART.height - PAD : (FOIL_ART.top + FOIL_ART.bottom + stack) / 2;
  const lastLine = stackBottom - HINT.descent;
  const redeemY = lastLine - (hint.length - 1) * HINT.line - HINT.step;

  const labelY = FOIL_ART.top - LABEL_RISE;
  ctx.font = `600 28px ${SANS}`;
  ctx.letterSpacing = '5px';
  const labelTop = labelY - ctx.measureText('YOUR CODE').actualBoundingBoxAscent;

  ctx.letterSpacing = '0px';
  const descriptionSize = fitFont(ctx, voucher.description, 500, FRONT.descriptionSize, SANS, TEXT_ROOM);
  const described = ctx.measureText(voucher.description);
  ctx.letterSpacing = '-8px';
  const discountSize = fitFont(ctx, voucher.discount, 700, FRONT.discountSize, SANS, TEXT_ROOM);
  const rise = ctx.measureText(voucher.discount).actualBoundingBoxAscent;
  ctx.letterSpacing = '0px';

  const above = PAD + FRONT.logoW / LOGO_ASPECT;
  const block = rise + DESCRIPTION_GAP + described.actualBoundingBoxAscent + described.actualBoundingBoxDescent;
  const discountY = (above + labelTop - block) / 2 + rise;
  const descriptionY = discountY + DESCRIPTION_GAP + described.actualBoundingBoxAscent;
  return { hint, lastLine, redeemY, labelY, discountY, discountSize, descriptionY, descriptionSize };
}

type FrontLayout = ReturnType<typeof frontLayout>;

/** Writes the discount in the current fill style, at its place and size on the front. */
function drawDiscount(ctx: CanvasRenderingContext2D, discount: string, layout: FrontLayout) {
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = '-8px';
  ctx.font = `700 ${layout.discountSize}px ${SANS}`;
  ctx.fillText(discount, inkLeft(ctx, discount), layout.discountY);
  ctx.letterSpacing = '0px';
}

/**
 * Where to start `text` in the current font so its first letter's ink, not the space the font
 * leaves before it, lines up with the padding.
 */
function inkLeft(ctx: CanvasRenderingContext2D, text: string) {
  return PAD + ctx.measureText(text).actualBoundingBoxLeft;
}

/**
 * Draws the Software Mansion logo in the top right corner, on the padding, in `color`: its letters
 * are cut out of it, so the card shows through them.
 */
function drawBadge(ctx: CanvasRenderingContext2D, art: Art, color: string) {
  ctx.drawImage(tinted(art.swmLogo, BADGE.width, BADGE.height, color), ART.width - PAD - BADGE.width, BADGE_TOP);
}

/**
 * Where the front is printed in metal, at its art's size: red where the discount is dark silver,
 * and green where the Software Mansion logo is bright silver. Sampled as data, not colour.
 */
export function paintMetal(art: Art, voucher: Voucher) {
  const { canvas, ctx } = canvasOf(ART.width, ART.height);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, ART.width, ART.height);
  ctx.fillStyle = '#f00';
  drawDiscount(ctx, voucher.discount, frontLayout(ctx, voucher));
  drawBadge(ctx, art, '#0f0');
  return canvas;
}

/**
 * The front of the card: cream stock, with the code printed where the foil covers it. Returns the
 * art and where its wordmark and redeem line link to fishjam.io.
 */
export function paintFront(art: Art, voucher: Voucher) {
  const { canvas, ctx } = canvasOf(ART.width, ART.height);
  const W = ART.width;
  const H = ART.height;

  const paper = ctx.createLinearGradient(0, 0, 0, H);
  paper.addColorStop(0, BRAND.cream);
  paper.addColorStop(1, '#F6EBD2');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(56, 181, 220, 0.2)';
  ctx.lineWidth = 8;
  rings(ctx, W + 60, -60, 140, 980, 95);
  ctx.fillStyle = BRAND.orange;
  ctx.beginPath();
  ctx.arc(W + 60 - Math.cos(0.75) * 520, -60 + Math.sin(0.75) * 520, 12, 0, Math.PI * 2);
  ctx.fill();

  // Header on the top padding: wordmark on the left, the silver Software Mansion logo on the
  // right, the hole between
  const m = PAD;
  const logoH = FRONT.logoW / LOGO_ASPECT;
  ctx.drawImage(art.logo, m, PAD, FRONT.logoW, logoH);
  const links: LinkArea[] = [{ x: m, y: PAD, w: FRONT.logoW, h: logoH }];
  drawBadge(ctx, art, BADGE.print);

  // Discount and its description, shrunk to fit beside or above the foil; then how to redeem it.
  // The discount's ink, like the logo's print, only edges the metal the card's shader lays over it.
  const layout = frontLayout(ctx, voucher);
  drawDiscount(ctx, voucher.discount, layout);
  ctx.font = `500 ${layout.descriptionSize}px ${SANS}`;
  ctx.fillStyle = '#0A495C';
  ctx.fillText(voucher.description, inkLeft(ctx, voucher.description), layout.descriptionY);
  ctx.font = `400 ${HINT.size}px ${SANS}`;
  ctx.fillStyle = 'rgba(9, 10, 11, 0.75)';
  const { hint, lastLine } = layout;
  hint.forEach((line, i) => ctx.fillText(line, REDEEM_LEFT, lastLine - (hint.length - 1 - i) * HINT.line));
  ctx.fillStyle = BRAND.ink;
  ctx.font = `700 ${FRONT.redeemSize}px ${SANS}`;
  ctx.fillText(REDEEM_LEAD, REDEEM_LEFT, layout.redeemY);
  links.push(drawLink(ctx, SITE, REDEEM_LEFT + ctx.measureText(REDEEM_LEAD).width, layout.redeemY));

  // The strip the foil covers, with its label, and the code on it above "tap to copy", or on a
  // used voucher's card, that it is used
  const fx = FOIL_ART.left;
  const fy = FOIL_ART.top;
  const fw = FOIL_ART.right - FOIL_ART.left;
  const fh = FOIL_ART.bottom - FOIL_ART.top;
  const radius = FOIL.radius * H;
  ctx.font = `600 28px ${SANS}`;
  ctx.letterSpacing = '5px';
  ctx.fillStyle = 'rgba(9, 10, 11, 0.6)';
  ctx.fillText('YOUR CODE', fx + 4, layout.labelY);

  ctx.fillStyle = '#ffffff';
  roundRect(ctx, fx, fy, fw, fh, radius);
  ctx.fill();
  ctx.setLineDash([16, 12]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = BRAND.blue;
  roundRect(ctx, fx + 14, fy + 14, fw - 28, fh - 28, radius - 12);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.textAlign = 'center';
  ctx.letterSpacing = '3px';
  fitFont(ctx, voucher.code, 500, FRONT.codeSize, MONO, fw - 120);
  const codeRise = ctx.measureText(voucher.code).actualBoundingBoxAscent;
  ctx.save();
  ctx.font = `600 24px ${SANS}`;
  ctx.letterSpacing = '4px';
  const tap = voucher.used ? USED_MARK : 'TAP TO COPY';
  const tapRise = ctx.measureText(tap).actualBoundingBoxAscent;
  ctx.restore();
  const codeY = fy + (fh - (codeRise + TAP_GAP + tapRise)) / 2 + codeRise;
  ctx.fillStyle = BRAND.ink;
  ctx.fillText(voucher.code, fx + fw / 2, codeY);
  ctx.font = `600 24px ${SANS}`;
  ctx.letterSpacing = '4px';
  ctx.fillStyle = voucher.used ? BRAND.orange : BRAND.blueDeep;
  ctx.fillText(tap, fx + fw / 2, codeY + TAP_GAP + tapRise);
  return { canvas, links };
}

/**
 * The back of the card. Its art reads left to right when the card is turned over. Returns the art
 * and where its wordmark and site link to fishjam.io.
 */
export function paintBack(art: Art) {
  const { canvas, ctx } = canvasOf(ART.width, ART.height);
  const W = ART.width;
  const H = ART.height;

  ctx.fillStyle = BRAND.night;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(0, H, 0, 0, H, 1200);
  glow.addColorStop(0, 'rgba(33, 139, 171, 0.75)');
  glow.addColorStop(1, 'rgba(33, 139, 171, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(56, 181, 220, 0.2)';
  ctx.lineWidth = 6;
  rings(ctx, 0, H, 180, 1900, 115);
  ctx.fillStyle = BRAND.orange;
  ctx.beginPath();
  ctx.arc(Math.cos(-0.6) * 870, H + Math.sin(-0.6) * 870, 14, 0, Math.PI * 2);
  ctx.fill();

  const logoW = 560;
  ctx.drawImage(art.logoWhite, (W - logoW) / 2, BACK.logoY, logoW, logoW / LOGO_ASPECT);
  const links: LinkArea[] = [{ x: (W - logoW) / 2, y: BACK.logoY, w: logoW, h: logoW / LOGO_ASPECT }];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 40px ${SANS}`;
  ctx.fillStyle = BRAND.blueLight;
  ctx.fillText('Real-time video & audio for your apps', W / 2, BACK.taglineY);
  ctx.font = `600 30px ${SANS}`;
  ctx.letterSpacing = '6px';
  ctx.fillStyle = BRAND.cream;
  ctx.fillText('FISHJAM.IO', W / 2, H - PAD);
  links.push(textArea(ctx, 'FISHJAM.IO', W / 2, H - PAD));
  return { canvas, links };
}

/**
 * What is printed on the foil, white where the ink is, at the scratch mask's size. Sampled as data,
 * not colour.
 */
export function paintFoilInk(art: Art) {
  const { canvas, ctx } = canvasOf(MASK.width, MASK.height);
  const W = MASK.width;
  const H = MASK.height;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.26);
  ctx.globalAlpha = 0.4;
  const symbol = tinted(art.swm, MONOGRAM.width, (MONOGRAM.width * art.swm.height) / art.swm.width, '#fff');
  for (let row = -9; row <= 9; row++) {
    for (let col = -9; col <= 9; col++) {
      const x = col * MONOGRAM.step + (row % 2) * (MONOGRAM.step / 2);
      ctx.drawImage(symbol, x - symbol.width / 2, row * MONOGRAM.row - symbol.height / 2);
    }
  }
  ctx.restore();
  return canvas;
}
