/**
 * Supabase implementation of content planning (Phase 3). Every query runs as
 * the signed-in user, so row-level security and the workflow triggers in
 * supabase/migrations apply on top of the API's own checks.
 */
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Campaign,
  ContentActivity,
  ContentItem,
  ContentVariant,
  MediaAsset,
} from '@mos/shared';
import type { Actor, DataStore } from './types.ts';
import { MediaInUseError } from './types.ts';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const BUCKET = 'media';

const CAMPAIGN_COLUMNS = 'id, workspace_id, name, objective, start_date, end_date, budget, status, created_at, updated_at';
const CONTENT_COLUMNS =
  'id, workspace_id, campaign_id, title, objective, brief, cta, owner_id, reviewer_id, status, due_at, publish_at, revision_count, published_url, ai_generation_id, created_by, created_at, updated_at, content_variants(platform, format), tasks(count)';
const VARIANT_COLUMNS = 'id, content_id, platform, format, title, caption, hashtags, tags, ai_generation_id, updated_at, variant_media(media_id, position)';
const MEDIA_COLUMNS =
  'id, workspace_id, name, kind, mime_type, size_bytes, width, height, duration_seconds, tags, alt_text, rights_notes, storage_path, uploaded_by, created_at, variant_media(count)';
const ACTIVITY_COLUMNS = 'id, content_id, actor_id, event, comment, from_status, to_status, detail, created_at';

function toCampaign(r: Row): Campaign {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    name: String(r.name),
    objective: String(r.objective ?? ''),
    startDate: str(r.start_date),
    endDate: str(r.end_date),
    budget: num(r.budget),
    status: r.status as Campaign['status'],
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

const countOf = (v: unknown) => (Array.isArray(v) && v[0] && typeof v[0] === 'object' ? Number((v[0] as Row).count ?? 0) : 0);

function toContent(r: Row): ContentItem {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    campaignId: str(r.campaign_id),
    title: String(r.title),
    objective: String(r.objective ?? ''),
    brief: String(r.brief ?? ''),
    cta: String(r.cta ?? ''),
    ownerId: str(r.owner_id),
    reviewerId: str(r.reviewer_id),
    status: r.status as ContentItem['status'],
    dueAt: str(r.due_at),
    publishAt: str(r.publish_at),
    revisionCount: Number(r.revision_count ?? 0),
    publishedUrl: str(r.published_url),
    aiGenerationId: str(r.ai_generation_id),
    createdBy: str(r.created_by),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    variants: ((r.content_variants as Row[] | null) ?? []).map((v) => ({
      platform: v.platform as ContentItem['variants'][number]['platform'],
      format: v.format as ContentItem['variants'][number]['format'],
    })),
    taskCount: countOf(r.tasks),
  };
}

function toVariant(r: Row): ContentVariant {
  const links = ((r.variant_media as Row[] | null) ?? []).sort((a, b) => Number(a.position) - Number(b.position));
  return {
    id: String(r.id),
    contentId: String(r.content_id),
    platform: r.platform as ContentVariant['platform'],
    format: r.format as ContentVariant['format'],
    title: String(r.title ?? ''),
    caption: String(r.caption ?? ''),
    hashtags: (r.hashtags as string[] | null) ?? [],
    tags: (r.tags as string[] | null) ?? [],
    mediaIds: links.map((l) => String(l.media_id)),
    aiGenerationId: str(r.ai_generation_id),
    updatedAt: String(r.updated_at),
  };
}

function toMedia(r: Row): MediaAsset & { storagePath: string } {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    name: String(r.name),
    kind: r.kind as MediaAsset['kind'],
    mimeType: String(r.mime_type),
    sizeBytes: Number(r.size_bytes),
    width: num(r.width),
    height: num(r.height),
    durationSeconds: num(r.duration_seconds),
    tags: (r.tags as string[] | null) ?? [],
    altText: String(r.alt_text ?? ''),
    rightsNotes: String(r.rights_notes ?? ''),
    uploadedBy: str(r.uploaded_by),
    createdAt: String(r.created_at),
    usageCount: countOf(r.variant_media),
    storagePath: String(r.storage_path),
  };
}

function toActivity(r: Row): ContentActivity {
  return {
    id: String(r.id),
    contentId: String(r.content_id),
    actorId: str(r.actor_id),
    event: r.event as ContentActivity['event'],
    comment: str(r.comment),
    fromStatus: (r.from_status as ContentActivity['fromStatus']) ?? null,
    toStatus: (r.to_status as ContentActivity['toStatus']) ?? null,
    detail: (r.detail as Record<string, unknown>) ?? {},
    createdAt: String(r.created_at),
  };
}

const CONTENT_FIELD: Record<string, string> = {
  title: 'title',
  campaignId: 'campaign_id',
  objective: 'objective',
  brief: 'brief',
  cta: 'cta',
  ownerId: 'owner_id',
  reviewerId: 'reviewer_id',
  dueAt: 'due_at',
  publishAt: 'publish_at',
};

const CAMPAIGN_FIELD: Record<string, string> = {
  name: 'name',
  objective: 'objective',
  startDate: 'start_date',
  endDate: 'end_date',
  budget: 'budget',
  status: 'status',
};

type ContentPart = Pick<
  DataStore,
  | 'campaigns' | 'getCampaign' | 'createCampaign' | 'updateCampaign' | 'deleteCampaign'
  | 'listContent' | 'getContent' | 'createContent' | 'updateContent' | 'changeContentStatus'
  | 'duplicateContent' | 'deleteContent' | 'contentActivity'
  | 'variants' | 'createVariant' | 'updateVariant' | 'deleteVariant'
  | 'listMedia' | 'getMedia' | 'addMedia' | 'updateMedia' | 'deleteMedia' | 'mediaUrls'
>;

export function createSupabaseContent(db: (actor: { token?: string }) => SupabaseClient): ContentPart {
  const must = <T>(res: { data: T | null; error: { message: string; code?: string } | null }): T => {
    if (res.error) throw Object.assign(new Error(res.error.message), { dbCode: res.error.code });
    return res.data as T;
  };
  const mapFields = (patch: Record<string, unknown>, map: Record<string, string>) =>
    Object.fromEntries(Object.entries(patch).filter(([k]) => map[k]).map(([k, v]) => [map[k]!, v]));

  async function linkMedia(client: SupabaseClient, variantId: string, mediaIds: string[]) {
    must(await client.from('variant_media').delete().eq('variant_id', variantId));
    if (mediaIds.length) {
      must(await client.from('variant_media').insert(mediaIds.map((media_id, position) => ({ variant_id: variantId, media_id, position }))));
    }
  }

  async function oneContent(client: SupabaseClient, id: string) {
    return toContent(must(await client.from('content_items').select(CONTENT_COLUMNS).eq('id', id).single()) as unknown as Row);
  }
  async function oneVariant(client: SupabaseClient, id: string) {
    return toVariant(must(await client.from('content_variants').select(VARIANT_COLUMNS).eq('id', id).single()) as unknown as Row);
  }

  return {
    // --- Campaigns -------------------------------------------------------------
    async campaigns(ws, actor) {
      const data = must(await db(actor).from('campaigns').select(CAMPAIGN_COLUMNS).eq('workspace_id', ws).order('start_date', { nullsFirst: false }));
      return (data as Row[]).map(toCampaign);
    },
    async getCampaign(ws, id, actor) {
      const data = must(await db(actor).from('campaigns').select(CAMPAIGN_COLUMNS).eq('workspace_id', ws).eq('id', id).maybeSingle());
      return data ? toCampaign(data as unknown as Row) : null;
    },
    async createCampaign(ws, input, actor) {
      const data = must(
        await db(actor).from('campaigns').insert({ workspace_id: ws, ...mapFields(input, CAMPAIGN_FIELD) }).select(CAMPAIGN_COLUMNS).single(),
      );
      return toCampaign(data as unknown as Row);
    },
    async updateCampaign(c, patch, actor) {
      const data = must(await db(actor).from('campaigns').update(mapFields(patch, CAMPAIGN_FIELD)).eq('id', c.id).select(CAMPAIGN_COLUMNS).single());
      return toCampaign(data as unknown as Row);
    },
    async deleteCampaign(c, actor) {
      must(await db(actor).from('campaigns').delete().eq('id', c.id));
    },

    // --- Content ---------------------------------------------------------------
    async listContent(ws, actor) {
      const data = must(await db(actor).from('content_items').select(CONTENT_COLUMNS).eq('workspace_id', ws).order('publish_at', { nullsFirst: false }).limit(2000));
      return (data as unknown as Row[]).map(toContent);
    },
    async getContent(ws, id, actor) {
      const data = must(await db(actor).from('content_items').select(CONTENT_COLUMNS).eq('workspace_id', ws).eq('id', id).maybeSingle());
      return data ? toContent(data as unknown as Row) : null;
    },
    async createContent(ws, input, actor) {
      const client = db(actor);
      const data = must(
        await client
          .from('content_items')
          .insert({ workspace_id: ws, status: input.status, ...mapFields(input, CONTENT_FIELD) })
          .select('id')
          .single(),
      );
      return oneContent(client, String((data as unknown as Row).id));
    },
    async updateContent(item, patch, actor) {
      const client = db(actor);
      must(await client.from('content_items').update(mapFields(patch, CONTENT_FIELD)).eq('id', item.id));
      return oneContent(client, item.id);
    },
    async changeContentStatus(item, status, extra, actor) {
      const client = db(actor);
      must(
        await client.rpc('change_content_status', {
          p_content: item.id, p_status: status, p_note: extra.note ?? null, p_url: extra.publishedUrl ?? null,
        }),
      );
      return oneContent(client, item.id);
    },
    async duplicateContent(item, actor) {
      const client = db(actor);
      const data = must(await client.rpc('duplicate_content', { p_content: item.id }).single());
      return oneContent(client, String((data as unknown as Row).id));
    },
    async deleteContent(item, actor) {
      must(await db(actor).from('content_items').delete().eq('id', item.id));
    },
    async contentActivity(item, actor) {
      const data = must(await db(actor).from('content_activity').select(ACTIVITY_COLUMNS).eq('content_id', item.id).order('created_at').limit(500));
      return (data as Row[]).map(toActivity);
    },

    // --- Platform versions -------------------------------------------------------
    async variants(item, actor) {
      const data = must(await db(actor).from('content_variants').select(VARIANT_COLUMNS).eq('content_id', item.id).order('created_at'));
      return (data as unknown as Row[]).map(toVariant);
    },
    async createVariant(item, input, actor) {
      const client = db(actor);
      const row = must(
        await client
          .from('content_variants')
          .insert({ content_id: item.id, platform: input.platform, format: input.format, title: input.title, caption: input.caption, hashtags: input.hashtags, tags: input.tags })
          .select('id')
          .single(),
      ) as Row;
      try {
        await linkMedia(client, String(row.id), input.mediaIds);
      } catch (err) {
        await client.from('content_variants').delete().eq('id', String(row.id)); // keep it all-or-nothing
        throw err;
      }
      return oneVariant(client, String(row.id));
    },
    async updateVariant(_item, variant, input, actor) {
      const client = db(actor);
      must(
        await client
          .from('content_variants')
          .update({ platform: input.platform, format: input.format, title: input.title, caption: input.caption, hashtags: input.hashtags, tags: input.tags })
          .eq('id', variant.id),
      );
      await linkMedia(client, variant.id, input.mediaIds);
      return oneVariant(client, variant.id);
    },
    async deleteVariant(_item, variant, actor) {
      must(await db(actor).from('content_variants').delete().eq('id', variant.id));
    },

    // --- Media library -------------------------------------------------------------
    async listMedia(ws, actor) {
      const data = must(await db(actor).from('media_assets').select(MEDIA_COLUMNS).eq('workspace_id', ws).order('created_at', { ascending: false }).limit(1000));
      return (data as unknown as Row[]).map((r) => {
        const { storagePath: _p, ...m } = toMedia(r);
        return m;
      });
    },
    async getMedia(ws, id, actor) {
      const data = must(await db(actor).from('media_assets').select(MEDIA_COLUMNS).eq('workspace_id', ws).eq('id', id).maybeSingle());
      return data ? toMedia(data as unknown as Row) : null;
    },
    async addMedia(ws, file, actor) {
      const client = db(actor);
      const safe = file.name.replace(/[^\w.-]+/g, '_').slice(-120);
      const path = `${ws}/${randomUUID()}-${safe}`;
      const up = await client.storage.from(BUCKET).upload(path, file.data, { contentType: file.mimeType, upsert: false });
      if (up.error) throw new Error(up.error.message);
      const res = await client
        .from('media_assets')
        .insert({
          workspace_id: ws, name: file.name, kind: file.kind, mime_type: file.mimeType, size_bytes: file.data.length,
          width: file.width, height: file.height, duration_seconds: file.durationSeconds, storage_path: path, uploaded_by: actor.userId,
        })
        .select(MEDIA_COLUMNS)
        .single();
      if (res.error) {
        await client.storage.from(BUCKET).remove([path]);
        throw Object.assign(new Error(res.error.message), { dbCode: res.error.code });
      }
      const { storagePath: _p, ...m } = toMedia(res.data as unknown as Row);
      return m;
    },
    async updateMedia(asset, patch, actor) {
      const data = must(
        await db(actor)
          .from('media_assets')
          .update(mapFields(patch as Record<string, unknown>, { name: 'name', tags: 'tags', altText: 'alt_text', rightsNotes: 'rights_notes' }))
          .eq('id', asset.id)
          .select(MEDIA_COLUMNS)
          .single(),
      );
      const { storagePath: _p, ...m } = toMedia(data as unknown as Row);
      return m;
    },
    async deleteMedia(asset, actor) {
      const client = db(actor);
      const path = (asset as MediaAsset & { storagePath?: string }).storagePath;
      const res = await client.from('media_assets').delete().eq('id', asset.id);
      if (res.error) {
        if (res.error.code === '23503') {
          const uses = must(
            await client.from('variant_media').select('content_variants(content_items(title))').eq('media_id', asset.id),
          ) as unknown as Array<{ content_variants: { content_items: { title: string } | null } | null }>;
          throw new MediaInUseError([...new Set(uses.map((u) => u.content_variants?.content_items?.title ?? 'content'))]);
        }
        throw Object.assign(new Error(res.error.message), { dbCode: res.error.code });
      }
      if (path) await client.storage.from(BUCKET).remove([path]);
    },
    async mediaUrls(assets, actor: Actor, opts) {
      const withPaths = await Promise.all(
        assets.map(async (a) => {
          const p = (a as MediaAsset & { storagePath?: string }).storagePath;
          if (p) return { id: a.id, path: p };
          const full = await this.getMedia(a.workspaceId, a.id, actor);
          return { id: a.id, path: (full as (MediaAsset & { storagePath?: string }) | null)?.storagePath ?? null };
        }),
      );
      const paths = withPaths.filter((x): x is { id: string; path: string } => !!x.path);
      if (!paths.length) return {};
      const { data, error } = await db(actor)
        .storage.from(BUCKET)
        .createSignedUrls(paths.map((p) => p.path), opts.download ? 60 : 600, opts.download ? { download: true } : undefined);
      if (error) throw new Error(error.message);
      const out: Record<string, string> = {};
      (data ?? []).forEach((d, i) => {
        if (d.signedUrl) out[paths[i]!.id] = d.signedUrl;
      });
      return out;
    },
  };
}
