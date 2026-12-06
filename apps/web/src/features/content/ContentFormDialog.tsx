import { useState, type FormEvent } from 'react';
import {
  ContentCreateSchema,
  type Campaign,
  type ContentCreateInput,
  type ContentItem,
  type Member,
} from '@mos/shared';
import { Modal } from '../../components/ui/Modal';
import { Button, Field, inputClass } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useSession } from '../../lib/session';
import { dateInputToIso, isoToDateInput } from '../tasks/task-ui';
import { fromLocalInput, toLocalInput } from './content-ui';

const OWNER_ROLES = new Set(['super_admin', 'marketing_manager', 'content_creator']);

/** Create or edit a content item's core details. Validated with the API's own schema. */
export function ContentFormDialog({
  content,
  members,
  campaigns,
  onClose,
  onSubmit,
  canPickOwner,
  canEditPublish = true,
}: {
  content?: ContentItem;
  members: Member[];
  campaigns: Campaign[];
  onClose: () => void;
  onSubmit: (input: ContentCreateInput) => Promise<unknown>;
  canPickOwner: boolean;
  canEditPublish?: boolean;
}) {
  const { user } = useSession();
  const [form, setForm] = useState({
    title: content?.title ?? '',
    campaignId: content?.campaignId ?? '',
    objective: content?.objective ?? '',
    brief: content?.brief ?? '',
    cta: content?.cta ?? '',
    ownerId: content?.ownerId ?? user?.id ?? '',
    reviewerId: content?.reviewerId ?? '',
    dueAt: isoToDateInput(content?.dueAt ?? null),
    publishAt: toLocalInput(content?.publishAt ?? null),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const owners = members.filter((m) => OWNER_ROLES.has(m.role));
  const reviewers = members.filter((m) => m.role !== 'viewer' && m.userId !== form.ownerId);
  const activeCampaigns = campaigns.filter((c) => c.status !== 'archived' || c.id === form.campaignId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = ContentCreateSchema.safeParse({
      title: form.title,
      campaignId: form.campaignId || null,
      objective: form.objective,
      brief: form.brief,
      cta: form.cta,
      ownerId: form.ownerId || null,
      reviewerId: form.reviewerId || null,
      dueAt: dateInputToIso(form.dueAt),
      publishAt: fromLocalInput(form.publishAt),
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0] ?? 'form')] ??= i.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setServerError(null);
    setSaving(true);
    try {
      await onSubmit(parsed.data);
      onClose();
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={content ? 'Edit content details' : 'New content'}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="content-form" disabled={saving}>
            {saving ? 'Saving…' : content ? 'Save changes' : 'Create draft'}
          </Button>
        </>
      }
    >
      <form id="content-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" htmlFor="cf-title" error={errors.title} className="sm:col-span-2">
          <input id="cf-title" className={inputClass} value={form.title} maxLength={200} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Monsoon-proof windows reel" />
        </Field>
        <Field label="Campaign" htmlFor="cf-campaign">
          <select id="cf-campaign" className={inputClass} value={form.campaignId} onChange={(e) => set('campaignId', e.target.value)}>
            <option value="">No campaign</option>
            {activeCampaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Objective" htmlFor="cf-objective" hint="What should this post achieve?">
          <input id="cf-objective" className={inputClass} value={form.objective} maxLength={500} onChange={(e) => set('objective', e.target.value)} placeholder="e.g. Site-visit enquiries" />
        </Field>
        <Field label="Brief" htmlFor="cf-brief" className="sm:col-span-2" hint="Idea, references and must-haves for the team.">
          <textarea id="cf-brief" rows={3} className={inputClass} value={form.brief} onChange={(e) => set('brief', e.target.value)} />
        </Field>
        <Field label="Call to action" htmlFor="cf-cta" className="sm:col-span-2" hint="Don't promise prices, warranties or dates that aren't confirmed.">
          <input id="cf-cta" className={inputClass} value={form.cta} maxLength={300} onChange={(e) => set('cta', e.target.value)} placeholder="e.g. DM us for a free site visit" />
        </Field>
        <Field label="Owner" htmlFor="cf-owner" hint={canPickOwner ? 'Responsible for the content.' : 'You own content you create.'}>
          <select id="cf-owner" className={inputClass} value={form.ownerId} disabled={!canPickOwner} onChange={(e) => set('ownerId', e.target.value)}>
            {owners.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reviewer" htmlFor="cf-reviewer" error={errors.reviewerId} hint="Approves or requests changes.">
          <select id="cf-reviewer" className={inputClass} value={form.reviewerId} onChange={(e) => set('reviewerId', e.target.value)}>
            <option value="">Any manager</option>
            {reviewers.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Due date" htmlFor="cf-due" hint="When the content should be ready.">
          <input id="cf-due" type="date" className={inputClass} value={form.dueAt} onChange={(e) => set('dueAt', e.target.value)} />
        </Field>
        <Field label="Planned publish time" htmlFor="cf-publish" hint={canEditPublish ? 'Your local time.' : 'Only the publishing team can move it now.'}>
          <input
            id="cf-publish"
            type="datetime-local"
            className={inputClass}
            value={form.publishAt}
            disabled={!canEditPublish}
            onChange={(e) => set('publishAt', e.target.value)}
          />
        </Field>
        {serverError && (
          <p role="alert" className="text-sm text-rose-700 sm:col-span-2">
            {serverError}
          </p>
        )}
      </form>
    </Modal>
  );
}
