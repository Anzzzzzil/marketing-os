import { useEffect, useState, type KeyboardEvent } from 'react';
import { ImagePlus, Trash2, X } from 'lucide-react';
import {
  CONTENT_FORMATS,
  CONTENT_FORMAT_LABELS,
  CONTENT_PLATFORMS,
  CONTENT_PLATFORM_LABELS,
  HASHTAG_WORD,
  LIMITS,
  VariantSchema,
  countHashtags,
  isFormatFor,
  youtubeTagsLength,
  toRuleMedia,
  validateVariant,
  type ContentFormat,
  type ContentPlatform,
  type ContentVariant,
  type MediaWithPreview,
} from '@mos/shared';
import { Badge, Button, Field, inputClass } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useMedia } from '../../lib/content-queries';
import { IssueList, PlatformPreview, RulesNote } from './PlatformPreview';
import { MediaPicker, MediaThumb } from './MediaPicker';

/** The first platform + format this content doesn't have yet. */
function firstFreePair(taken: string[]): { p: ContentPlatform; f: ContentFormat } {
  for (const p of CONTENT_PLATFORMS) for (const f of CONTENT_FORMATS[p]) if (!taken.includes(`${p}:${f}`)) return { p, f };
  return { p: 'instagram', f: 'post' };
}

const CAPTION_LIMIT: Record<ContentPlatform, number> = {
  instagram: LIMITS.instagramCaption,
  facebook: LIMITS.facebookText,
  youtube: LIMITS.youtubeDescription,
};

/**
 * Edit one platform version: caption, hashtags, media, with a live preview
 * and the platform's validation results. Read-only when the person can't edit.
 */
export function VariantEditor({
  variant,
  library,
  taken,
  editable,
  accountName,
  onSave,
  onDelete,
  onCancel,
  initialPlatform,
  initialFormat,
  note,
}: {
  variant?: ContentVariant;
  /** Starting platform/format for a new version (e.g. an AI idea's suggestion), if still free. */
  initialPlatform?: ContentPlatform;
  initialFormat?: ContentFormat;
  /** Short note shown above a new version (e.g. where its starting platform came from). */
  note?: string;
  /** Media this version may show (from the content detail and the library). */
  library: MediaWithPreview[];
  /** platform:format pairs already used by other versions. */
  taken: string[];
  editable: boolean;
  accountName: string;
  onSave: (input: ReturnType<typeof VariantSchema.parse>) => Promise<unknown>;
  onDelete?: () => Promise<unknown>;
  onCancel?: () => void;
}) {
  const suggested =
    initialPlatform && initialFormat && isFormatFor(initialPlatform, initialFormat) && !taken.includes(`${initialPlatform}:${initialFormat}`)
      ? { p: initialPlatform, f: initialFormat }
      : null;
  const firstFree = suggested ?? firstFreePair(taken);

  const [platform, setPlatform] = useState<ContentPlatform>(variant?.platform ?? firstFree.p);
  const [format, setFormat] = useState<ContentFormat>(variant?.format ?? firstFree.f);
  const [title, setTitle] = useState(variant?.title ?? '');
  const [caption, setCaption] = useState(variant?.caption ?? '');
  const [hashtags, setHashtags] = useState<string[]>(variant?.hashtags ?? []);
  // YouTube tags, edited as one comma-separated line.
  const [tagLine, setTagLine] = useState((variant?.tags ?? []).join(', '));
  const tags = platform === 'youtube' ? [...new Set(tagLine.split(',').map((t) => t.trim()).filter(Boolean))] : [];
  const [tagDraft, setTagDraft] = useState('');
  const [mediaIds, setMediaIds] = useState<string[]>(variant?.mediaIds ?? []);
  const [picking, setPicking] = useState(false);
  const [extraMedia, setExtraMedia] = useState<MediaWithPreview[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const byId = new Map([...library, ...extraMedia].map((m) => [m.id, m]));
  const chosen = mediaIds.flatMap((id) => (byId.get(id) ? [byId.get(id)!] : []));
  const issues = validateVariant({ platform, format, title, caption, hashtags, tags }, chosen.map(toRuleMedia));
  const dirty =
    !variant ||
    variant.platform !== platform ||
    variant.format !== format ||
    variant.title !== title ||
    variant.caption !== caption ||
    JSON.stringify(variant.hashtags) !== JSON.stringify(hashtags) ||
    JSON.stringify(variant.tags) !== JSON.stringify(tags) ||
    JSON.stringify(variant.mediaIds) !== JSON.stringify(mediaIds);
  const captionLength = [...caption].length;
  const tagCount = countHashtags(caption, hashtags);

  function changePlatform(p: ContentPlatform) {
    setPlatform(p);
    const allowed = CONTENT_FORMATS[p] as readonly string[];
    if (!allowed.includes(format)) {
      setFormat((allowed.find((f) => !taken.includes(`${p}:${f}`)) ?? allowed[0]) as ContentFormat);
    }
  }

  function addTag() {
    const clean = tagDraft.trim().replace(/^#/, '');
    if (!clean) return;
    if (!HASHTAG_WORD.test(clean)) {
      setError('Hashtags use letters, numbers and _ only (no spaces).');
      return;
    }
    setError(null);
    if (!hashtags.some((h) => h.toLowerCase() === clean.toLowerCase())) setHashtags([...hashtags, clean]);
    setTagDraft('');
  }
  const onTagKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
      e.preventDefault();
      addTag();
    }
  };

  async function save() {
    const parsed = VariantSchema.safeParse({ platform, format, title, caption, hashtags, tags, mediaIds });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the fields.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onSave(parsed.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const pairTaken = taken.includes(`${platform}:${format}`) && !(variant && variant.platform === platform && variant.format === format);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">
        {!variant && suggested && note && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <Badge tone="info">AI idea</Badge> {note}
          </p>
        )}
        {variant?.aiGenerationId && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <Badge tone="info">AI-drafted</Badge> This version's text started as an AI draft and was reviewed before it was added.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Platform" htmlFor="ve-platform">
            <select id="ve-platform" className={inputClass} value={platform} disabled={!editable} onChange={(e) => changePlatform(e.target.value as ContentPlatform)}>
              {CONTENT_PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {CONTENT_PLATFORM_LABELS[p]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Format" htmlFor="ve-format" error={pairTaken ? 'This content already has that version.' : undefined}>
            <select id="ve-format" className={inputClass} value={format} disabled={!editable} onChange={(e) => setFormat(e.target.value as ContentFormat)}>
              {CONTENT_FORMATS[platform].map((f) => (
                <option key={f} value={f}>
                  {CONTENT_FORMAT_LABELS[f]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {platform === 'youtube' && (
          <Field label="Video title" htmlFor="ve-title" hint={`${[...title].length} / ${LIMITS.youtubeTitle}`}>
            <input id="ve-title" className={inputClass} value={title} disabled={!editable} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
          </Field>
        )}

        <Field
          label={platform === 'youtube' ? 'Description' : 'Caption'}
          htmlFor="ve-caption"
          hint={`${captionLength.toLocaleString('en-IN')} / ${CAPTION_LIMIT[platform].toLocaleString('en-IN')} characters`}
        >
          <textarea id="ve-caption" rows={5} className={inputClass} value={caption} disabled={!editable} onChange={(e) => setCaption(e.target.value)} />
        </Field>

        <div>
          <label htmlFor="ve-tag" className="mb-1 block text-sm font-medium text-slate-700">
            Hashtags{' '}
            <span className="font-normal text-slate-500">
              ({tagCount} in total{platform === 'instagram' ? `, Instagram allows ${LIMITS.instagramHashtags}` : ''})
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5">
            {hashtags.map((h) => (
              <span key={h} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                #{h}
                {editable && (
                  <button type="button" aria-label={`Remove #${h}`} onClick={() => setHashtags(hashtags.filter((x) => x !== h))} className="text-slate-400 hover:text-slate-700">
                    <X size={12} />
                  </button>
                )}
              </span>
            ))}
            {editable && (
              <input
                id="ve-tag"
                className="min-w-24 flex-1 border-0 p-0.5 text-sm outline-none"
                placeholder="Type and press Enter"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={onTagKey}
                onBlur={addTag}
              />
            )}
          </div>
        </div>

        {platform === 'youtube' && (
          <Field
            label="Tags"
            htmlFor="ve-yt-tags"
            hint={`Separate with commas. ${youtubeTagsLength(tags)} / ${LIMITS.youtubeTags} characters. Tags are search phrases, separate from hashtags.`}
          >
            <input id="ve-yt-tags" className={inputClass} value={tagLine} disabled={!editable} onChange={(e) => setTagLine(e.target.value)} />
          </Field>
        )}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-sm font-medium text-slate-700">Media ({chosen.length})</span>
            {editable && (
              <Button variant="ghost" className="px-2 py-1" onClick={() => setPicking(true)}>
                <ImagePlus size={15} aria-hidden /> Choose media
              </Button>
            )}
          </div>
          {chosen.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-sm text-slate-500">
              {mediaIds.length > 0 ? 'Media is hidden for your role.' : 'No media yet.'}
            </p>
          ) : (
            <ol className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {chosen.map((m, i) => (
                <li key={m.id} className="relative overflow-hidden rounded-lg border border-slate-200">
                  <MediaThumb m={m} className="aspect-square w-full" />
                  <span className="absolute top-1 left-1 rounded bg-black/60 px-1 text-[10px] text-white">{i + 1}</span>
                  {editable && (
                    <button
                      type="button"
                      aria-label={`Remove ${m.name}`}
                      onClick={() => setMediaIds(mediaIds.filter((x) => x !== m.id))}
                      className="absolute top-1 right-1 rounded bg-white/90 p-0.5 text-slate-600 hover:text-rose-700"
                    >
                      <X size={12} />
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>

        {error && (
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
        )}
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void save()} disabled={saving || !dirty || pairTaken}>
              {saving ? 'Saving…' : variant ? 'Save version' : 'Add version'}
            </Button>
            {onCancel && (
              <Button variant="secondary" onClick={onCancel}>
                Cancel
              </Button>
            )}
            {variant && onDelete && (
              <Button
                variant="ghost"
                className="ml-auto text-rose-700 hover:bg-rose-50"
                onClick={async () => {
                  if (!window.confirm(`Remove the ${CONTENT_PLATFORM_LABELS[variant.platform]} ${CONTENT_FORMAT_LABELS[variant.format]} version?`)) return;
                  try {
                    await onDelete();
                  } catch (err) {
                    setError(errorMessage(err));
                  }
                }}
              >
                <Trash2 size={15} aria-hidden /> Remove version
              </Button>
            )}
          </div>
        )}
      </div>

      <aside className="space-y-3" aria-label="Preview and checks">
        <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Preview</h3>
        <PlatformPreview platform={platform} format={format} title={title} caption={caption} hashtags={hashtags} media={chosen} accountName={accountName} />
        <h3 className="pt-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Checks</h3>
        <IssueList issues={issues} />
        <RulesNote platform={platform} />
      </aside>

      {picking && (
        <MediaPicker
          selected={mediaIds}
          onClose={() => setPicking(false)}
          onDone={(ids) => {
            setMediaIds(ids);
            setPicking(false);
          }}
        />
      )}
      {/* keep previews for media chosen from the picker that isn't on this content yet */}
      <MediaCache ids={mediaIds} known={byId} onLoad={setExtraMedia} />
    </div>
  );
}


/** Fetch library entries for newly picked media so the preview can show them. */
function MediaCache({ ids, known, onLoad }: { ids: string[]; known: Map<string, MediaWithPreview>; onLoad: (m: MediaWithPreview[]) => void }) {
  const missing = ids.some((id) => !known.has(id));
  const library = useMedia({}, { enabled: missing });
  useEffect(() => {
    if (missing && library.data) onLoad(library.data);
  }, [missing, library.data, onLoad]);
  return null;
}
