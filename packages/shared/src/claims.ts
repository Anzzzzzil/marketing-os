/**
 * Claims checker for AI drafts (Phase 5 M2), English and Malayalam.
 *
 * It flags wording a person must check before the text is used: prices,
 * offers, warranties, delivery promises, absolute claims, testimonials, the
 * brand's prohibited claims and figures that aren't in the approved facts.
 * It is a review aid, not a filter: it produces false positives and can miss
 * things. A result with no flags is never described as safe.
 */

export const CLAIM_CATEGORIES = [
  'price',
  'discount',
  'warranty',
  'delivery',
  'absolute',
  'testimonial',
  'prohibited',
  'unverified_number',
] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];

export const CLAIM_CATEGORY_LABELS: Record<ClaimCategory, string> = {
  price: 'Price',
  discount: 'Offer or discount',
  warranty: 'Warranty or guarantee',
  delivery: 'Delivery or timing promise',
  absolute: 'Absolute claim',
  testimonial: 'Testimonial or quote',
  prohibited: 'Prohibited claim',
  unverified_number: 'Figure to verify',
};

const REASONS: Record<ClaimCategory, string> = {
  price: 'Prices must match current, approved pricing.',
  discount: 'Offers and discounts must be real, current and approved.',
  warranty: 'Warranty and guarantee terms must match the actual terms.',
  delivery: 'Delivery and installation times must be promises the team can keep.',
  absolute: 'Absolute claims (best, No.1, 100%, lifetime) need proof or should be softened.',
  testimonial: 'Quotes and testimonials must come from real, consenting customers.',
  prohibited: "The brand profile lists this as a claim that mustn't be made.",
  unverified_number: "This figure isn't in the approved facts. Check it before use.",
};

export interface ClaimFlag {
  /** Stable for the same text: `${category}:${n}`. */
  id: string;
  category: ClaimCategory;
  /** The matching words (at most 120 characters). */
  match: string;
  reason: string;
  /** The match also appears in an approved fact or approved CTA. Still shown for review. */
  approvedFact: boolean;
}

export interface ClaimContext {
  approvedFacts: string[];
  prohibitedClaims: string[];
  approvedCtas?: string[];
}

/** The note shown when there are no flags. Deliberately never says "safe". */
export const NO_FLAGS_NOTE = "No automatic flags. Review before use; automated checks can't catch every error.";

const ML_DIGITS = '൦൧൨൩൪൫൬൭൮൯';
/** Malayalam digits to ASCII, lower case, single spaces: for comparing text with facts. */
export function normalizeClaimText(text: string): string {
  return text
    .replace(/[൦-൯]/g, (d) => String(ML_DIGITS.indexOf(d)))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const D = '[0-9൦-൯]';
const NUM = `${D}[${'0-9൦-൯'},.]*`;

// English words use \b; Malayalam has no word boundaries in JS regex, so its
// terms are matched as substrings.
const PATTERNS: Array<[ClaimCategory, RegExp]> = [
  ['price', new RegExp(`(?:₹|\\brs\\.?|\\binr)\\s?${NUM}(?:\\s?(?:lakh|lakhs|crore|k))?|${NUM}\\s?(?:₹|rupees?\\b|രൂപ|ലക്ഷം)|\\bper\\s?sq\\.?\\s?(?:ft|feet|m)\\b|ചതുരശ്ര\\s?അടി`, 'giu')],
  ['discount', /\b(?:discounts?|offers?|sale|deals?|cashback|free)\b|\d+\s?%\s?off\b|ഓഫർ|ഡിസ്കൗണ്ട്|കിഴിവ്|സൗജന്യ/giu],
  ['warranty', /\b(?:warrant(?:y|ies|ied)|guarantee[ds]?)\b|വാറന്റി|ഗ്യാരന്റി|ഉറപ്പ്/giu],
  ['delivery', new RegExp(`\\b(?:deliver(?:y|ed)?|install(?:ation|ed)?|ready|fitted|completed?)\\s+(?:in|within)\\s+${NUM}|\\bwithin\\s+${NUM}\\s+(?:hours?|days?|weeks?)\\b|\\b(?:same|next)[- ]day\\b|\\b24\\s?(?:x|/)\\s?7\\b|ദിവസത്തിനുള്ളിൽ|മണിക്കൂറിനുള്ളിൽ`, 'giu')],
  ['absolute', /\b(?:best|no\.?\s?1|number one|lifetime|unbreakable|cheapest|lowest|top[- ]rated|leading|unmatched|first ever)\b|\b100\s?%|ഏറ്റവും മികച്ച|ഒന്നാം നമ്പർ|ആജീവനാന്ത|തകരാത്ത|ഏറ്റവും വിലകുറഞ്ഞ/giu],
  ['testimonial', /[“"][^”"\n]{12,}[”"]|\b(?:customers? (?:say|said|says|love)|testimonials?|reviews?|rated|5[- ]star|five[- ]star)\b|ഉപഭോക്താക്കൾ പറയുന്നു|അഭിപ്രായം/giu],
];

const NUMBER = new RegExp(`${NUM}\\s?(?:%|x\\b|years?\\b|yrs?\\b|mm\\b|kg\\b)?`, 'giu');

/** Check one draft's text. `text` should include title, caption, hashtags and tags. */
export function checkClaims(text: string, ctx: ClaimContext): ClaimFlag[] {
  const approved = [...ctx.approvedFacts, ...(ctx.approvedCtas ?? [])].map(normalizeClaimText).filter(Boolean);
  const isApproved = (m: string) => {
    const n = normalizeClaimText(m);
    return n.length > 0 && approved.some((a) => a.includes(n));
  };
  // Hashtags aren't claims; leave them out of the number check.
  const body = text.replace(/#[\p{L}\p{M}\p{N}_]+/gu, ' ');
  const flags: ClaimFlag[] = [];
  const counts = new Map<ClaimCategory, number>();
  const add = (category: ClaimCategory, raw: string, approvedFact: boolean) => {
    const match = raw.trim().slice(0, 120);
    if (!match) return;
    const n = counts.get(category) ?? 0;
    counts.set(category, n + 1);
    flags.push({ id: `${category}:${n}`, category, match, reason: REASONS[category], approvedFact });
  };

  const priced: string[] = [];
  for (const [category, re] of PATTERNS) {
    for (const m of body.matchAll(re)) {
      add(category, m[0], isApproved(m[0]));
      if (category === 'price') priced.push(normalizeClaimText(m[0]));
    }
  }

  const lower = normalizeClaimText(body);
  for (const claim of ctx.prohibitedClaims) {
    const c = normalizeClaimText(claim);
    if (c && lower.includes(c)) add('prohibited', claim, false);
  }

  // Figures: two or more digits, or a digit with a unit/percentage. Single
  // digits ("5 window styles") are left alone. Approved figures still show.
  for (const m of body.matchAll(NUMBER)) {
    const raw = m[0].trim();
    const n = normalizeClaimText(raw);
    const digits = n.replace(/[^0-9]/g, '');
    const hasUnit = /[%a-z]/.test(n);
    if (digits.length < 2 && !hasUnit) continue;
    if (priced.some((p) => p.includes(digits))) continue;
    const known = approved.some((a) => a.replace(/[^0-9]/g, ' ').split(' ').includes(digits));
    add('unverified_number', raw, known);
  }
  return flags;
}
