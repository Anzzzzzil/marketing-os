/**
 * Loads what a draft request may draw on: the brand profile, the linked
 * content item and campaign (same workspace only), and recent content titles
 * so ideas don't repeat. Everything is read as the signed-in user, so the
 * same permissions apply as anywhere else. Titles only: no names or other
 * personal data are sent to the model.
 */
import type { BrandProfile, Campaign, ContentItem, DraftRequest } from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import type { WorkspaceContext } from '../auth/guard.ts';

export interface DraftContext {
  brand: BrandProfile;
  content: ContentItem | null;
  campaign: Campaign | null;
  recentTitles: string[];
}

export class ContextNotFoundError extends Error {
  constructor(public what: 'Content' | 'Campaign') {
    super(`${what} not found.`);
  }
}

export function emptyBrand(ctx: WorkspaceContext): BrandProfile {
  return {
    id: null, workspaceId: ctx.workspaceId, name: ctx.workspaceName, voice: '', languages: ['en'], targetAudience: '',
    products: [], approvedFacts: [], prohibitedClaims: [], approvedCtas: [], hashtags: [], updatedBy: null, updatedAt: null,
  };
}

export async function loadDraftContext(store: DataStore, ctx: WorkspaceContext, req: DraftRequest): Promise<DraftContext> {
  const [brand, content, list] = await Promise.all([
    store.getBrandProfile(ctx.workspaceId, ctx),
    req.contentId ? store.getContent(ctx.workspaceId, req.contentId, ctx) : Promise.resolve(null),
    req.feature === 'ideas' ? store.listContent(ctx.workspaceId, ctx) : Promise.resolve([] as ContentItem[]),
  ]);
  if (req.contentId && !content) throw new ContextNotFoundError('Content');
  const campaignId = req.campaignId ?? content?.campaignId ?? null;
  const campaign = campaignId ? await store.getCampaign(ctx.workspaceId, campaignId, ctx) : null;
  if (req.campaignId && !campaign) throw new ContextNotFoundError('Campaign');
  const recentTitles = [...list]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 10)
    .map((c) => c.title);
  return { brand: brand ?? emptyBrand(ctx), content, campaign, recentTitles };
}
