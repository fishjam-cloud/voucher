/**
 * The voucher this page shows, from its path. At the site's root there is no voucher, and the ocean
 * is empty.
 *
 * Built with a voucher server (`VITE_VOUCHER_SERVER`, its origin), the path is the voucher's id,
 * looked up there; an id with no voucher behind it brings up junk. Without one, the path makes the
 * voucher up, as `fromPath` reads it.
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

/** The path's segments after the site's base, decoded. */
function pathSegments() {
  return location.pathname
    .slice(import.meta.env.BASE_URL.length)
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment).trim();
      } catch {
        return segment.trim();
      }
    })
    .filter(Boolean);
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

/**
 * A voucher made up from the path, with no voucher server: `/CODE`, 10% off for six months, then
 * optionally the percentage off, the months it lasts (0 for good), and `used`:
 * `/CODE/25/3/used`. `/garbage` is junk.
 */
function fromPath([code, ...rest]: string[]): Found {
  if (code.toLowerCase() === 'garbage') return { voucher: null, reason: NOWHERE };
  const used = rest.at(-1)?.toLowerCase() === 'used';
  const [percent, months] = (used ? rest.slice(0, -1) : rest).map(Number);
  const off = percent > 0 && percent <= 100 ? percent : 10;
  const lasting = Number.isInteger(months) && months >= 0 ? months : 6;
  return {
    voucher: {
      code: code.toUpperCase(),
      discount: `${off}%`,
      description: descriptionOf(lasting === 0 ? null : lasting),
      used,
    },
  };
}

const path = pathSegments();

/** The voucher behind the path, looked up as soon as the page loads; null at the site's root. */
export const lookup: Promise<Found> | null =
  path.length === 0 ? null : SERVER ? lookUp(path[0]) : Promise.resolve(fromPath(path));
