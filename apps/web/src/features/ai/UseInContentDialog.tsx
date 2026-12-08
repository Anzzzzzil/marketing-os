import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_PLATFORM_LABELS,
  can,
  canEditContent,
  type AiGeneration,
  type VariationReview,
} from '@mos/shared';
import { Button, Field, inputClass } from '../../components/ui';
import { Modal } from '../../components/ui/Modal';
import { errorMessage } from '../../lib/api';
import { useApplyDraft } from '../../lib/ai-queries';
import { useCampaigns, useContentList } from '../../lib/content-queries';
import { useSession } from '../../lib/session';

/**
 * Sends only the chosen variation, its reviewed hash and the destination.
 * The server copies its own stored, checked text into a Draft.
 */
export function UseInContentDialog({ generation: g, review, onClose }: { generation: AiGeneration; review: VariationReview; onClose: () => void }) {
  const { user, role } = useSession();
  const navigate = useNavigate();
  const apply = useApplyDraft(g.id);
  const content = useContentList();
  const campaigns = useCampaigns();
  const p = review.payload;
  const canCreate = !!role && can(role, 'content:create');
  const [target, setTarget] = useState<'new_content' | 'existing_content'>(canCreate ? 'new_content' : 'existing_content');
  const [title, setTitle] = useState(p.title || g.request?.topic.slice(0, 120) || '');
  const [campaignId, setCampaignId] = useState(g.request?.campaignId ?? '');
  const [contentId, setContentId] = useState(p.kind === 'variant' && g.request?.contentId ? g.request.contentId : '');
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!user || !role) return null;

  // Only Draft content the person may edit can receive AI text.
  const drafts = (content.data ?? []).filter(
    (c) => c.status === 'draft' && canEditContent(c.status, { role, isOwner: c.ownerId === user.id, isReviewer: c.reviewerId === user.id }),
  );
  const chosen = drafts.find((c) => c.id === contentId);
  const clash = p.kind === 'variant' && !!chosen?.variants.some((v) => v.platform === p.platform && v.format === p.format);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const body =
      target === 'new_content'
        ? { variationIndex: review.index, contentHash: review.hash, target, replaceExisting: false, ...(title.trim() ? { title: title.trim() } : {}), campaignId: campaignId || null }
        : { variationIndex: review.index, contentHash: review.hash, target, contentId, replaceExisting: replace };
    if (target === 'existing_content' && !contentId) return setError('Choose the content to add this to.');
    if (clash && !replace) return setError('Confirm that the existing version should be replaced.');
    try {
      const refs = await apply.mutateAsync(body);
      onClose();
      navigate(`/studio/${refs.contentId}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Modal
      title="Use in Content Studio"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="use-in-content" disabled={apply.isPending}>{apply.isPending ? 'Creating draft…' : 'Create draft'}</Button>
        </>
      }
    >
      <form id="use-in-content" onSubmit={submit} noValidate className="space-y-4">
        <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
          This creates a <strong>Draft</strong>. It still goes through review, approval and scheduling. Nothing is published, scheduled or assigned.
        </p>
        {p.kind === 'variant' && (
          <p className="text-sm text-slate-700">
            Adds the {CONTENT_PLATFORM_LABELS[p.platform]} {CONTENT_FORMAT_LABELS[p.format]} text you reviewed, marked as AI-drafted.
          </p>
        )}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-slate-700">Where should it go?</legend>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name="use-target" checked={target === 'new_content'} disabled={!canCreate} onChange={() => setTarget('new_content')} className="mt-0.5" />
            <span>
              New draft content
              {!canCreate && <span className="block text-xs text-slate-500">Your role can't create content.</span>}
            </span>
          </label>
          {p.kind === 'variant' && (
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="use-target" checked={target === 'existing_content'} onChange={() => setTarget('existing_content')} className="mt-0.5" />
              <span>
                Add to existing content
                <span className="block text-xs text-slate-500">Only content in Draft that you can edit. Move other content back to Draft first.</span>
              </span>
            </label>
          )}
        </fieldset>

        {target === 'new_content' ? (
          <div className="grid gap-3">
            <Field label="Title" htmlFor="use-title" hint="Leave empty to use the draft's own title.">
              <input id="use-title" className={inputClass} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label="Campaign (optional)" htmlFor="use-campaign">
              <select id="use-campaign" className={inputClass} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                <option value="">None</option>
                {(campaigns.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          </div>
        ) : (
          <div className="grid gap-3">
            <Field label="Content" htmlFor="use-content" hint={drafts.length === 0 ? 'No Draft content you can edit.' : undefined}>
              <select id="use-content" className={inputClass} value={contentId} onChange={(e) => { setContentId(e.target.value); setReplace(false); }}>
                <option value="">Choose…</option>
                {drafts.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            </Field>
            {clash && (
              <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="mt-0.5" />
                This content already has this platform version. Replace its title, text, hashtags and tags (media is kept).
              </label>
            )}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      </form>
    </Modal>
  );
}
