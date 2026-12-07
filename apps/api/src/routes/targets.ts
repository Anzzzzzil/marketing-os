/**
 * Targets, manual metric values and reports (Phase 4).
 * Every route checks the caller's role here; in Supabase mode the database
 * enforces the same rules again through row-level security and triggers.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  EntryListQuerySchema,
  MetricEntryCreateSchema,
  ReportExportSchema,
  ReportQuerySchema,
  TargetCreateSchema,
  TargetListQuerySchema,
  TargetUpdateSchema,
  addDays,
  can,
  canRecordEntry,
  canSeeScoped,
  checkMergedTarget,
  entryMatches,
  localDate,
  metricByKey,
  periodFor,
  previousPeriod,
  type Member,
  type Target,
} from '@mos/shared';
import type { DataStore } from '../lib/types.ts';
import type { Guards, WorkspaceContext } from '../auth/guard.ts';
import { buildReport, evaluateTargets } from '../lib/report.ts';
import { reportFileName, reportToCsv, reportToPdf } from '../lib/report-export.ts';
import { forbidden, notFound, parse } from './http.ts';

type G = { Params: Record<string, string>; Querystring: Record<string, string> };
type Req = FastifyRequest<G>;

/** People who can be measured or own a target: team members, not view-only stakeholders. */
function checkPeople(members: Member[], people: { employeeId?: string | null; ownerId?: string | null }): string | null {
  const byId = new Map(members.map((m) => [m.userId, m]));
  for (const [id, what] of [[people.employeeId, 'The team member'], [people.ownerId, 'The owner']] as const) {
    if (!id) continue;
    const m = byId.get(id);
    if (!m) return `${what} must belong to this workspace.`;
    if (m.role === 'viewer') return `${m.name} has view-only access and can't be given a target.`;
  }
  return null;
}

export async function registerTargetRoutes(app: FastifyInstance, store: DataStore, guards: Guards, opts: { demoMode: boolean }) {
  const { requireUser, requireWorkspace } = guards;
  const base = '/api/workspaces/:workspaceId';
  const view = [requireUser, requireWorkspace('targets:view', 'reports:view')];
  const manage = [requireUser, requireWorkspace('targets:manage')];
  const invalid = (reply: FastifyReply, message: string) => reply.code(400).send({ error: 'invalid_request', message });
  const audit = (ctx: WorkspaceContext, action: string, entity: string, entityId: string, detail?: Record<string, unknown>) =>
    store.audit({ workspaceId: ctx.workspaceId, actorId: ctx.userId, action, entity, entityId, detail, at: new Date().toISOString() });

  async function loadTarget(req: Req, reply: FastifyReply) {
    const ctx = req.workspace!;
    const id = req.params.targetId ?? '';
    const target = id && id.length <= 64 ? await store.getTarget(ctx.workspaceId, id, ctx) : null;
    if (!target || !canSeeScoped(target, ctx.userId, ctx.role)) {
      notFound(reply, 'Target');
      return undefined;
    }
    return { ctx, target };
  }

  // --- Targets -----------------------------------------------------------------
  app.get<G>(`${base}/targets`, { preHandler: view }, async (req, reply) => {
    const query = parse(TargetListQuerySchema, req.query, reply);
    if (!query) return;
    const ctx = req.workspace!;
    const today = localDate(Date.now(), ctx.timezone);
    const targets = (await store.listTargets(ctx.workspaceId, ctx))
      .filter((t) => canSeeScoped(t, ctx.userId, ctx.role))
      .filter((t) => (query.scope ? t.scope === query.scope : true))
      .filter((t) => (query.employeeId ? t.employeeId === query.employeeId : true))
      .filter((t) => {
        if (query.when === 'current') return t.startDate <= today && t.endDate >= today;
        if (query.when === 'upcoming') return t.startDate > today;
        if (query.when === 'ended') return t.endDate < today;
        return true;
      })
      .sort((a, b) => b.startDate.localeCompare(a.startDate) || a.displayName.localeCompare(b.displayName));
    return { targets: await evaluateTargets(store, ctx, targets), today, timezone: ctx.timezone };
  });

  app.get<G>(`${base}/targets/:targetId`, { preHandler: view }, async (req, reply) => {
    const loaded = await loadTarget(req, reply);
    if (!loaded) return;
    const { ctx, target } = loaded;
    const [evaluated] = await evaluateTargets(store, ctx, [target]);
    const prev = previousPeriod(target.periodType, target.startDate, target.endDate);
    const entries =
      target.source === 'manual'
        ? (await store.listEntries(ctx.workspaceId, ctx))
            .filter((e) => canSeeScoped(e, ctx.userId, ctx.role) && entryMatches(e, target))
            .filter((e) => e.periodEnd >= prev.start && e.periodEnd <= target.endDate)
            .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.createdAt.localeCompare(a.createdAt))
        : [];
    return {
      target: evaluated,
      entries,
      canRecord: target.source === 'manual' && canRecordEntry(target, ctx.userId, ctx.role),
      canManage: can(ctx.role, 'targets:manage'),
    };
  });

  app.post<G>(`${base}/targets`, { preHandler: manage }, async (req, reply) => {
    const input = parse(TargetCreateSchema, req.body, reply);
    if (!input) return;
    const ctx = req.workspace!;
    const problem = checkPeople(await store.members(ctx.workspaceId, ctx), input);
    if (problem) return invalid(reply, problem);
    const def = metricByKey(input.metricKey)!;
    const target = await store.createTarget(
      ctx.workspaceId,
      { ...input, unit: def.unit, source: def.origin, calculation: def.definition },
      ctx,
    );
    await audit(ctx, 'target.created', 'target', target.id, { metric: target.metricKey, scope: target.scope });
    return reply.code(201).send({ target });
  });

  app.patch<G>(`${base}/targets/:targetId`, { preHandler: manage }, async (req, reply) => {
    const patch = parse(TargetUpdateSchema, req.body, reply);
    if (!patch) return;
    const loaded = await loadTarget(req, reply);
    if (!loaded) return;
    const { ctx, target } = loaded;
    const merged: Target = { ...target, ...patch };
    const problem = checkMergedTarget(merged) ?? checkPeople(await store.members(ctx.workspaceId, ctx), { ownerId: patch.ownerId });
    if (problem) return invalid(reply, problem);
    const updated = await store.updateTarget(target, patch, ctx);
    await audit(ctx, 'target.updated', 'target', target.id, { fields: Object.keys(patch) });
    return { target: updated };
  });

  /** Copy a target into the following period: the usual way to roll targets forward. */
  app.post<G>(`${base}/targets/:targetId/next-period`, { preHandler: manage }, async (req, reply) => {
    const loaded = await loadTarget(req, reply);
    if (!loaded) return;
    const { ctx, target } = loaded;
    const nextStart = addDays(target.endDate, 1);
    const next =
      target.periodType === 'custom'
        ? { start: nextStart, end: addDays(nextStart, Math.round((Date.parse(target.endDate) - Date.parse(target.startDate)) / 86_400_000)) }
        : periodFor(target.periodType, nextStart);
    const input = {
      scope: target.scope, platform: target.platform, employeeId: target.employeeId, metricKey: target.metricKey,
      displayName: target.displayName, periodType: target.periodType, startDate: next.start, endDate: next.end,
      baseline: target.baseline, targetValue: target.targetValue, ownerId: target.ownerId, notes: target.notes,
    };
    const checked = TargetCreateSchema.safeParse(input);
    if (!checked.success) return invalid(reply, checked.error.issues[0]?.message ?? 'Could not copy this target.');
    const problem = checkPeople(await store.members(ctx.workspaceId, ctx), checked.data);
    if (problem) return invalid(reply, problem);
    const created = await store.createTarget(
      ctx.workspaceId,
      { ...checked.data, unit: target.unit, source: target.source, calculation: target.calculation },
      ctx,
    );
    await audit(ctx, 'target.created', 'target', created.id, { copiedFrom: target.id });
    return reply.code(201).send({ target: created });
  });

  app.delete<G>(`${base}/targets/:targetId`, { preHandler: manage }, async (req, reply) => {
    const loaded = await loadTarget(req, reply);
    if (!loaded) return;
    await store.deleteTarget(loaded.target, loaded.ctx);
    await audit(loaded.ctx, 'target.deleted', 'target', loaded.target.id, { metric: loaded.target.metricKey });
    return reply.code(204).send();
  });

  // --- Manual metric values -------------------------------------------------------
  app.get<G>(`${base}/metric-entries`, { preHandler: view }, async (req, reply) => {
    const q = parse(EntryListQuerySchema, req.query, reply);
    if (!q) return;
    const ctx = req.workspace!;
    const entries = (await store.listEntries(ctx.workspaceId, ctx))
      .filter((e) => canSeeScoped(e, ctx.userId, ctx.role))
      .filter((e) => (q.metricKey ? e.metricKey === q.metricKey : true))
      .filter((e) => (q.scope ? e.scope === q.scope : true))
      .filter((e) => (q.platform ? e.platform === q.platform : true))
      .filter((e) => (q.employeeId ? e.employeeId === q.employeeId : true))
      .filter((e) => (q.from ? e.periodEnd >= q.from : true))
      .filter((e) => (q.to ? e.periodEnd <= q.to : true))
      .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.createdAt.localeCompare(a.createdAt));
    return { entries };
  });

  app.post<G>(`${base}/metric-entries`, { preHandler: view }, async (req, reply) => {
    const input = parse(MetricEntryCreateSchema, req.body, reply);
    if (!input) return;
    const ctx = req.workspace!;
    if (!canRecordEntry(input, ctx.userId, ctx.role)) {
      return forbidden(
        reply,
        input.scope === 'employee'
          ? 'You can only record values for your own personal targets.'
          : 'Only managers and the social media executive can record company and platform figures.',
      );
    }
    const problem = checkPeople(await store.members(ctx.workspaceId, ctx), { employeeId: input.employeeId });
    if (problem) return invalid(reply, problem);
    const entry = await store.createEntry(ctx.workspaceId, input, ctx);
    await audit(ctx, 'metric_entry.recorded', 'metric_entry', entry.id, { metric: entry.metricKey, value: entry.value });
    return reply.code(201).send({ entry });
  });

  app.delete<G>(`${base}/metric-entries/:entryId`, { preHandler: view }, async (req, reply) => {
    const ctx = req.workspace!;
    const id = req.params.entryId ?? '';
    const entry = id && id.length <= 64 ? await store.getEntry(ctx.workspaceId, id, ctx) : null;
    if (!entry || !canSeeScoped(entry, ctx.userId, ctx.role)) return notFound(reply, 'Value');
    const mine = entry.recordedBy === ctx.userId && ctx.role !== 'viewer';
    if (!mine && !can(ctx.role, 'targets:manage')) return forbidden(reply, 'Only the person who recorded a value, or a manager, can remove it.');
    await store.deleteEntry(entry, ctx);
    await audit(ctx, 'metric_entry.deleted', 'metric_entry', entry.id, { metric: entry.metricKey, value: entry.value });
    return reply.code(204).send();
  });

  // --- Reports -------------------------------------------------------------------
  const reports = [requireUser, requireWorkspace('reports:view')];

  app.get<G>(`${base}/reports`, { preHandler: reports }, async (req, reply) => {
    const query = parse(ReportQuerySchema, req.query, reply);
    if (!query) return;
    return { report: await buildReport(store, req.workspace!, query, opts) };
  });

  app.get<G>(`${base}/reports/export`, { preHandler: reports }, async (req, reply) => {
    const query = parse(ReportExportSchema, req.query, reply);
    if (!query) return;
    const ctx = req.workspace!;
    const report = await buildReport(store, ctx, query, opts);
    await audit(ctx, 'report.exported', 'report', `${report.period.type}:${report.period.start}`, { format: query.format });
    const name = reportFileName(report, query.format);
    reply.header('Content-Disposition', `attachment; filename="${name}"`).header('Cache-Control', 'no-store');
    if (query.format === 'csv') return reply.type('text/csv; charset=utf-8').send(reportToCsv(report));
    return reply.type('application/pdf').send(Buffer.from(await reportToPdf(report)));
  });
}
