/**
 * The voucher this page shows. Its id is the path, and the page looks it up on the voucher
 * server, whose origin is set when the page is built (`VITE_VOUCHER_SERVER`). At the site's root
 * there is no voucher, and the ocean is empty; an id with no voucher behind it brings up junk.
 *
 * A development server without a voucher server makes a demo voucher up: the path is its code
 * (`/FJAM-7K2Q-XW4D`), with 10% off for six months; `/garbage` is junk.
 */
const SERVER = import.meta.env.VITE_VOUCHER_SERVER?.replace(/\/+$/, '');
/** How long the voucher server has to answer before the page gives up on it, in milliseconds. */
const TIMEOUT = 10_000;

export interface Voucher {
  code: string;
  discount: string;
  description: string;
  /** Already redeemed: the card comes up scratched and weathered, its code for show. */
  used: boolean;
}

/** What the lookup found: a voucher to reel in, or why there is none. */
type Found = { voucher: Voucher } | { voucher: null; reason: string };

/** The voucher server's reply, `GET /api/v1/vouchers/{id}`. */
interface Reply {
  code: string;
  type: 'percent' | 'fixed' | 'fixed_per_seat';
  amount: string;
  currency: string | null;
  /** Billing months it applies to: 1 when it doesn't recur, null when it recurs for good. */
  months: number | null;
  used: boolean;
}

const NOWHERE = 'This voucher link doesn’t lead anywhere.';
const UNREACHABLE = 'The voucher couldn’t be fetched. Try again in a moment.';
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** The first path segment after the site's base, decoded. */
function voucherId() {
  const segment = location.pathname.slice(import.meta.env.BASE_URL.length).split('/')[0] ?? '';
  try {
    return decodeURIComponent(segment).trim();
  } catch {
    return segment.trim();
  }
}

/** What the voucher takes off, as the card prints it: "10%", "$50" or "$5/seat". */
function discountOf(reply: Reply) {
  const amount = Number(reply.amount);
  if (reply.type === 'percent') return `${amount}%`;
  const cents = Number.isInteger(amount) ? 0 : 2;
  const money = new Intl.NumberFormat('en', {
    style: 'currency',
    currency: reply.currency ?? 'USD',
    minimumFractionDigits: cents,
    maximumFractionDigits: cents,
  }).format(amount);
  return reply.type === 'fixed_per_seat' ? `${money}/seat` : money;
}

/** How long it lasts, as the card prints it: "for the first six months". */
function descriptionOf(months: number | null) {
  if (months === null) return 'on every payment';
  if (months === 1) return 'for your first month';
  return `for the first ${NUMBERS[months] ?? months} months`;
}

async function lookUp(id: string): Promise<Found> {
  // The voucher server only knows ids of 26 lowercase letters and digits
  const key = id.toLowerCase();
  if (!/^[a-z\d]{26}$/.test(key)) return { voucher: null, reason: NOWHERE };
  try {
    const response = await fetch(`${SERVER}/api/v1/vouchers/${key}`, { signal: AbortSignal.timeout(TIMEOUT) });
    if (response.status === 404) return { voucher: null, reason: NOWHERE };
    if (!response.ok) return { voucher: null, reason: UNREACHABLE };
    const reply = (await response.json()) as Reply;
    return {
      voucher: {
        code: reply.code,
        discount: discountOf(reply),
        description: descriptionOf(reply.months),
        used: reply.used,
      },
    };
  } catch {
    return { voucher: null, reason: UNREACHABLE };
  }
}

/** The development server's demo voucher, its code the path. */
function demo(id: string): Found {
  if (id.toLowerCase() === 'garbage') return { voucher: null, reason: NOWHERE };
  return { voucher: { code: id.toUpperCase(), discount: '10%', description: 'for the first six months', used: false } };
}

const id = voucherId();

/** The voucher behind the path, looked up as soon as the page loads; null at the site's root. */
export const lookup: Promise<Found> | null = id ? (SERVER ? lookUp(id) : Promise.resolve(demo(id))) : null;
