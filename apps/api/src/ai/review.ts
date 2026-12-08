/**
 * Builds the review record for every variation of a draft: the exact payload
 * "Use in Content Studio" would write, its SHA-256 hash, claim flags and
 * platform checks. Runs on the server only, after the model's answer (or a
 * person's edit) has passed schema validation. The stored record is what
 * acknowledgements and Apply are checked against.
 */
import { createHash } from 'node:crypto';
import {
  buildPayloads,
  canonicalPayload,
  checkClaims,
  payloadIssues,
  payloadText,
  type BrandProfile,
  type DraftOutput,
  type DraftRequest,
  type VariationReview,
} from '@mos/shared';

export function hashPayload(canonical: string): string {
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function buildReview(
  request: DraftRequest,
  output: DraftOutput,
  brand: Pick<BrandProfile, 'approvedFacts' | 'prohibitedClaims' | 'approvedCtas'>,
): VariationReview[] {
  return buildPayloads(request, output).map((payload, index) => {
    const issues = payloadIssues(payload);
    return {
      index,
      hash: hashPayload(canonicalPayload(payload)),
      payload,
      flags: checkClaims(payloadText(payload), brand),
      issues,
      blocked: issues.some((i) => i.level === 'error'),
    };
  });
}

/** Every flag of every variation, for the generation's summary column. */
export function allFlags(review: VariationReview[]): unknown[] {
  return review.flatMap((r) => r.flags.map((f) => ({ variation: r.index, ...f })));
}
