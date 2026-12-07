import { describe, expect, it } from 'vitest';
import {
  AiSettingsSchema,
  BrandProfileSchema,
  budgetMonth,
  can,
  codePointLength,
  estimateCost,
  estimateInputTokens,
  remainingBudget,
  reservationFor,
  utf8Bytes,
} from '../src/index.ts';

describe('brand profile schema', () => {
  it('accepts English and Malayalam, cleans hashtags and removes duplicates', () => {
    const p = BrandProfileSchema.parse({
      name: ' Simplex ', languages: ['ml', 'en', 'ml'], hashtags: ['#steel', 'steel', ' ##kerala '], approvedFacts: ['A', 'A'],
    });
    expect(p).toMatchObject({ name: 'Simplex', languages: ['ml', 'en'], hashtags: ['steel', 'kerala'], approvedFacts: ['A'], products: [] });
  });

  it('rejects other languages and empty names', () => {
    expect(BrandProfileSchema.safeParse({ name: 'x', languages: ['fr'] }).success).toBe(false);
    expect(BrandProfileSchema.safeParse({ name: 'x', languages: [] }).success).toBe(false);
    expect(BrandProfileSchema.safeParse({ name: ' ', languages: ['en'] }).success).toBe(false);
  });
});

describe('budget helpers', () => {
  it('estimates input generously, including Malayalam (3 bytes per letter)', () => {
    expect(utf8Bytes('abc')).toBe(3);
    expect(utf8Bytes('മല')).toBe(6);
    expect(estimateInputTokens('മലയാളം')).toBeGreaterThanOrEqual(Math.ceil(utf8Bytes('മലയാളം') / 2));
    expect(reservationFor('hello', 1000)).toBe(estimateInputTokens('hello') + 1000);
  });

  it('never reports a negative remaining budget', () => {
    expect(remainingBudget({ monthlyTokenBudget: 100, usedTokens: 60, reservedTokens: 30 })).toBe(10);
    expect(remainingBudget({ monthlyTokenBudget: 100, usedTokens: 90, reservedTokens: 30 })).toBe(0);
  });

  it('estimates cost from configured prices, or returns null without them', () => {
    const price = { inputPerMTok: 2, outputPerMTok: 10, currency: 'USD', checkedAt: '2026-12-07' };
    expect(estimateCost({ inputTokens: 1_000_000, outputTokens: 100_000 }, price)).toBe(3);
    expect(estimateCost({ inputTokens: 1, outputTokens: 1 }, null)).toBeNull();
  });

  it('uses the workspace month', () => {
    // 31 Dec 20:00 UTC is already 1 January in India.
    expect(budgetMonth(Date.parse('2026-12-31T20:00:00Z'), 'Asia/Kolkata')).toBe('2027-01');
    expect(budgetMonth(Date.parse('2026-12-31T20:00:00Z'), 'UTC')).toBe('2026-12');
  });

  it('validates the budget setting', () => {
    expect(AiSettingsSchema.safeParse({ monthlyTokenBudget: 1.5 }).success).toBe(false);
    expect(AiSettingsSchema.safeParse({ monthlyTokenBudget: 0 }).success).toBe(true);
  });
});

describe('Malayalam character counting', () => {
  it('counts code points, the stricter measure, including virama and chillu', () => {
    expect(codePointLength('മലയാളം')).toBe(6); // മ ല യ ാ ള ം
    expect(codePointLength('ക്ക')).toBe(3); // ക + ് + ക
    expect(codePointLength('ൻ')).toBe(1); // atomic chillu
    expect(codePointLength('😀')).toBe(1);
  });
});

describe('AI permissions', () => {
  it('gives ai:manage to admins and managers only', () => {
    expect(can('super_admin', 'ai:manage')).toBe(true);
    expect(can('marketing_manager', 'ai:manage')).toBe(true);
    for (const r of ['content_creator', 'social_media_executive', 'graphic_designer', 'video_editor', 'viewer'] as const) {
      expect(can(r, 'ai:manage')).toBe(false);
    }
    expect(can('content_creator', 'ai:use')).toBe(true);
    expect(can('graphic_designer', 'ai:use')).toBe(false);
  });
});
