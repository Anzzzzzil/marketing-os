import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  MAX_MEDIA_BYTES,
  MEDIA_TYPES,
  MediaListQuerySchema,
  MediaMetaSchema,
  MediaUpdateSchema,
  can,
} from '@mos/shared';
import { MediaInUseError, type DataStore } from '../lib/types.ts';
import type { Guards } from '../auth/guard.ts';
import { forbidden, notFound, parse } from './http.ts';
import { withPreviews } from './content.ts';

type G = { Params: Record<string, string>; Querystring: Record<string, string> };

function cleanName(name: string): string {
  return [...name].map((ch) => (ch === '/' || ch === '\\' || ch.charCodeAt(0) < 32 ? '_' : ch)).join('').slice(0, 200) || 'file';
}

export async function registerMediaRoutes(app: FastifyInstance, store: DataStore, guards: Guards) {
  const { requireUser, requireWorkspace } = guards;
  const base = '/api/workspaces/:workspaceId';
  const viewMedia = [requireUser, requireWorkspace('media:view')];

  async function loadMedia(req: FastifyRequest<G>) {
    const ctx = req.workspace!;
    const id = req.params.mediaId ?? '';
    const asset = id && id.length <= 64 ? await store.getMedia(ctx.workspaceId, id, ctx) : null;
    return { ctx, asset };
  }

  app.get<G>(`${base}/media`, { preHandler: viewMedia }, async (req, reply) => {
    const query = parse(MediaListQuerySchema, req.query, reply);
    if (!query) return;
    const ctx = req.workspace!;
    const q = query.q?.toLowerCase();
    const tag = query.tag?.toLowerCase();
    const assets = (await store.listMedia(ctx.workspaceId, ctx))
      .filter((m) => (query.kind ? m.kind === query.kind : true))
      .filter((m) => (tag ? m.tags.some((t) => t.toLowerCase() === tag) : true))
      .filter((m) => (q ? `${m.name} ${m.tags.join(' ')} ${m.altText}`.toLowerCase().includes(q) : true));
    return { media: await withPreviews(store, assets, ctx) };
  });

  app.post<G>(`${base}/media`, { preHandler: [requireUser, requireWorkspace('media:upload')] }, async (req, reply) => {
    const ctx = req.workspace!;
    const part = await req.file({ limits: { fileSize: MAX_MEDIA_BYTES, files: 1, fields: 5 } });
    if (!part) return reply.code(400).send({ error: 'invalid_request', message: 'Choose a file to upload.' });
    const kind = MEDIA_TYPES[part.mimetype];
    if (!kind) {
      part.file.resume();
      return reply.code(415).send({
        error: 'unsupported_type',
        message: 'That file type is not allowed. Use JPG, PNG, WebP, GIF, MP4, MOV, WebM, PDF, Word or PowerPoint.',
      });
    }
    // Dimensions and length are measured in the browser and sent as form fields before the file.
    const fieldValue = (name: string) => {
      const f = part.fields[name];
      const one = Array.isArray(f) ? f[0] : f;
      return one && 'value' in one ? one.value : undefined;
    };
    const meta = MediaMetaSchema.safeParse({
      width: fieldValue('width') || null,
      height: fieldValue('height') || null,
      durationSeconds: fieldValue('durationSeconds') || null,
    });
    if (!meta.success) {
      part.file.resume();
      return reply.code(400).send({ error: 'invalid_request', message: 'The file details sent with the upload were not valid.' });
    }
    const data = await part.toBuffer();
    if (part.file.truncated) return reply.code(413).send({ error: 'too_large', message: 'Files can be up to 50 MB.' });
    const asset = await store.addMedia(
      ctx.workspaceId,
      { name: cleanName(part.filename), mimeType: part.mimetype, kind, data, ...meta.data },
      ctx,
    );
    await store.audit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'media.uploaded', entity: 'media', entityId: asset.id, detail: { name: asset.name }, at: new Date().toISOString() });
    const [withPreview] = await withPreviews(store, [asset], ctx);
    return reply.code(201).send({ media: withPreview });
  });

  app.patch<G>(`${base}/media/:mediaId`, { preHandler: viewMedia }, async (req, reply) => {
    const patch = parse(MediaUpdateSchema, req.body, reply);
    if (!patch) return;
    const { ctx, asset } = await loadMedia(req);
    if (!asset) return notFound(reply, 'File');
    if (asset.uploadedBy !== ctx.userId && !can(ctx.role, 'content:approve')) {
      return forbidden(reply, 'Only the person who uploaded this, or a manager, can edit it.');
    }
    const updated = await store.updateMedia(asset, patch, ctx);
    const [withPreview] = await withPreviews(store, [updated], ctx);
    return { media: withPreview };
  });

  app.delete<G>(`${base}/media/:mediaId`, { preHandler: viewMedia }, async (req, reply) => {
    const { ctx, asset } = await loadMedia(req);
    if (!asset) return notFound(reply, 'File');
    if (asset.uploadedBy !== ctx.userId && !can(ctx.role, 'content:approve')) {
      return forbidden(reply, 'Only the person who uploaded this, or a manager, can delete it.');
    }
    try {
      await store.deleteMedia(asset, ctx);
    } catch (err) {
      if (err instanceof MediaInUseError) {
        return reply.code(409).send({ error: 'in_use', message: `${err.message} Used in: ${err.usedBy.join(', ')}.`, usedBy: err.usedBy });
      }
      throw err;
    }
    await store.audit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'media.deleted', entity: 'media', entityId: asset.id, detail: { name: asset.name }, at: new Date().toISOString() });
    return reply.code(204).send();
  });

  app.get<G>(`${base}/media/:mediaId/url`, { preHandler: viewMedia }, async (req, reply) => {
    const { ctx, asset } = await loadMedia(req);
    if (!asset) return notFound(reply, 'File');
    const urls = await store.mediaUrls([asset], ctx, { download: true });
    const url = urls[asset.id];
    if (!url) return reply.code(404).send({ error: 'not_found', message: 'This is a sample entry with no file attached.' });
    return { url };
  });
}
