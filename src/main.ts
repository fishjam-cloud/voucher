import * as web from '@typegpu/kit/web';
import { loadArt } from './art.ts';
import type { Hover } from './catch.ts';
import { loadPhysics } from './physics.ts';
import { createScene } from './scene.ts';
import { lookup, type Voucher } from './voucher.ts';
import './style.css';

const canvas = document.querySelector('canvas')!;
const hint = document.querySelector<HTMLElement>('#hint')!;
const panel = document.querySelector<HTMLElement>('#panel')!;
const code = document.querySelector<HTMLElement>('#code')!;
const copyButton = document.querySelector<HTMLButtonElement>('#copy')!;
const toast = document.querySelector<HTMLElement>('#toast')!;
const fallback = document.querySelector<HTMLElement>('#fallback')!;

/** The voucher behind the path, once looked up. */
let voucher: Voucher | null = null;

if (lookup) {
  // Whatever hangs on the line needs the physics, and a card its art: both start loading now,
  // while the voucher is looked up and the GPU starts
  if (navigator.gpu) {
    loadPhysics();
    loadArt();
  }
  lookup.then((found) => {
    voucher = found.voucher;
    if (voucher) code.textContent = voucher.code;
  });
} else {
  // No id in the path: an empty ocean, with nothing to say
  hint.hidden = true;
  canvas.setAttribute('aria-label', 'Sunlit water, empty.');
}

const CURSORS: Record<Exclude<Hover, null>, string> = {
  card: 'grab',
  foil: 'crosshair',
  code: 'copy',
  link: 'pointer',
};
/** Where the wordmark and fishjam.io printed on the card lead. */
const FISHJAM = 'https://fishjam.io';

/** Opens fishjam.io in a new tab; must run inside a user gesture. */
function visit() {
  window.open(FISHJAM, '_blank', 'noopener,noreferrer');
}

let toastTimer = 0;
function say(message: string) {
  toast.textContent = message;
  toast.classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('shown'), 1800);
}

/** How long the copy pill shows its tick once copied, as the design system's copy pill does. */
const COPIED_MS = 1600;
const COPY_LABEL = copyButton.getAttribute('aria-label') ?? '';
let copiedTimer = 0;

/** Copies the code; must run inside a user gesture. */
function copy() {
  if (!voucher) return;
  navigator.clipboard.writeText(voucher.code).then(
    () => {
      say('Code copied to clipboard');
      copyButton.dataset.copied = 'true';
      copyButton.setAttribute('aria-label', 'Copied');
      clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => {
        copyButton.dataset.copied = 'false';
        copyButton.setAttribute('aria-label', COPY_LABEL);
      }, COPIED_MS);
    },
    () => {
      // No clipboard access: select the code so it can be copied by hand
      getSelection()?.selectAllChildren(code);
      say('Press ⌘C / Ctrl+C to copy');
    },
  );
}

copyButton.addEventListener('click', copy);

type Caught = NonNullable<Awaited<Awaited<ReturnType<typeof createScene>>['catching']>>;

/** Hooks the page up to what came up on the line: its hint, its events and the pointer. */
function wire(caught: Caught) {
  hint.textContent = caught.hint;
  if (!('card' in caught.drawings) || voucher?.used) canvas.setAttribute('aria-label', caught.hint);
  const onReveal = () => {
    hint.textContent = 'Tap the code to copy it';
    panel.hidden = false;
  };
  caught.events.addEventListener('reveal', onReveal);
  caught.events.addEventListener('copy', copy);
  caught.events.addEventListener('visit', visit);

  const pointer = web.pointer(canvas, {
    down: (x, y) => {
      caught.input.down(x, y);
      if (caught.input.mode === 'drag') canvas.style.cursor = 'grabbing';
    },
    move: (x, y, event) => {
      if (event.buttons !== 0 && caught.input.mode !== 'idle') {
        caught.input.move(x, y);
        return;
      }
      const over = caught.input.hover(x, y);
      canvas.style.cursor = over ? CURSORS[over] : 'default';
    },
    up: (x, y) => {
      caught.input.up();
      const over = caught.input.hover(x, y);
      canvas.style.cursor = over ? CURSORS[over] : 'default';
    },
  });
  return () => {
    pointer.destroy();
    caught.events.removeEventListener('reveal', onReveal);
    caught.events.removeEventListener('copy', copy);
    caught.events.removeEventListener('visit', visit);
  };
}

if (!navigator.gpu) {
  fallback.hidden = false;
  hint.hidden = true;
} else {
  web.host(createScene, {
    canvas,
    onError: (error) => {
      console.error(error);
      fallback.hidden = false;
      hint.hidden = true;
    },
    attach: ({ scene }) => {
      let detach: (() => void) | undefined;
      let gone = false;
      scene.catching.then(
        (caught) => {
          if (caught && !gone) detach = wire(caught);
        },
        (error) => {
          console.error(error);
          fallback.hidden = false;
          hint.hidden = true;
        },
      );
      return () => {
        gone = true;
        detach?.();
      };
    },
  });
}
