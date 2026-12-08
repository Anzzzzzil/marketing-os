import { useState, type FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import {
  AI_LANGUAGE_LABELS,
  AI_STYLES,
  AI_STYLE_LABELS,
  AI_TONES,
  AI_TONE_LABELS,
  CONTENT_FORMAT_LABELS,
  CONTENT_PLATFORM_LABELS,
  DRAFT_TARGETS,
  DRAFT_VARIATIONS,
  DraftRequestSchema,
  draftMaxTokens,
  type AiDraftFeature,
  type AiGeneration,
  type AiLanguage,
  type AiStyle,
  type AiTone,
  type ContentFormat,
  type ContentPlatform,
} from '@mos/shared';
import { Button, Field, inputClass } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useAiStatus, useBrandProfile, useCreateDraft } from '../../lib/ai-queries';
import { useCampaigns, useContentList } from '../../lib/content-queries';

const formatNumber = (n: number) => n.toLocaleString('en-IN');

export interface DraftDefaults {
  contentId?: string;
  platform?: ContentPlatform;
  format?: ContentFormat;
}

/** The request form for one drafting feature. Validation matches the API's. */
export function DraftForm({
  feature,
  defaults,
  onCreated,
}: {
  feature: AiDraftFeature;
  defaults: DraftDefaults;
  onCreated: (g: AiGeneration) => void;
}) {
  const brand = useBrandProfile();
  const status = useAiStatus();
  const content = useContentList();
  const campaigns = useCampaigns();
  const create = useCreateDraft();

  const targets = DRAFT_TARGETS[feature];
  const platforms = Object.keys(targets) as ContentPlatform[];
  const startPlatform = defaults.platform && targets[defaults.platform] ? defaults.platform : feature === 'ideas' ? '' : platforms[0]!;
  const startFormats = startPlatform ? (targets[startPlatform] as readonly ContentFormat[]) : [];

  const [language, setLanguage] = useState<AiLanguage | null>(null);
  const [platform, setPlatform] = useState<ContentPlatform | ''>(startPlatform);
  const [format, setFormat] = useState<ContentFormat | ''>(
    defaults.format && startFormats.includes(defaults.format) ? defaults.format : (startFormats[0] ?? ''),
  );
  const [tone, setTone] = useState<AiTone>('warm');
  const [style, setStyle] = useState<AiStyle>('storytelling');
  const [variations, setVariations] = useState(DRAFT_VARIATIONS[feature].default);
  const [topic, setTopic] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [contentId, setContentId] = useState(defaults.contentId ?? '');
  const [campaignId, setCampaignId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const lang: AiLanguage = language ?? brand.data?.profile.languages[0] ?? 'en';
  const formats = platform ? (targets[platform] as readonly ContentFormat[]) : [];
  const lim = DRAFT_VARIATIONS[feature];
  const maxOut = draftMaxTokens(feature, variations);
  const remaining = status.data?.budget.remainingTokens;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = {
      feature, language: lang, variations, tone, style, topic,
      platform: platform || null, format: format || null,
      contentId: contentId || null, campaignId: campaignId || null,
      ...(feature === 'adapt' ? { sourceText } : {}),
    };
    const parsed = DraftRequestSchema.safeParse(body);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the fields.');
    setError(null);
    try {
      onCreated(await create.mutateAsync(body));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-slate-700">Language</legend>
        <div className="flex flex-wrap gap-3">
          {(['en', 'ml'] as const).map((l) => (
            <label key={l} className="inline-flex items-center gap-1.5 text-sm text-slate-800">
              <input type="radio" name="ai-lang" checked={lang === l} onChange={() => setLanguage(l)} /> {AI_LANGUAGE_LABELS[l]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={feature === 'ideas' ? 'Platform (optional)' : 'Platform'} htmlFor="ai-platform">
          <select
            id="ai-platform"
            className={inputClass}
            value={platform}
            onChange={(e) => {
              const p = e.target.value as ContentPlatform | '';
              setPlatform(p);
              setFormat(p ? (targets[p] as readonly ContentFormat[])[0]! : '');
            }}
          >
            {feature === 'ideas' && <option value="">Any platform</option>}
            {platforms.map((p) => (
              <option key={p} value={p}>{CONTENT_PLATFORM_LABELS[p]}</option>
            ))}
          </select>
        </Field>
        <Field label="Format" htmlFor="ai-format">
          <select id="ai-format" className={inputClass} value={format} disabled={!platform} onChange={(e) => setFormat(e.target.value as ContentFormat)}>
            {!platform && <option value="">Any format</option>}
            {formats.map((f) => (
              <option key={f} value={f}>{CONTENT_FORMAT_LABELS[f]}</option>
            ))}
          </select>
        </Field>
        <Field label="Tone" htmlFor="ai-tone">
          <select id="ai-tone" className={inputClass} value={tone} onChange={(e) => setTone(e.target.value as AiTone)}>
            {AI_TONES.map((t) => <option key={t} value={t}>{AI_TONE_LABELS[t]}</option>)}
          </select>
        </Field>
        <Field label="Style" htmlFor="ai-style">
          <select id="ai-style" className={inputClass} value={style} onChange={(e) => setStyle(e.target.value as AiStyle)}>
            {AI_STYLES.map((s) => <option key={s} value={s}>{AI_STYLE_LABELS[s]}</option>)}
          </select>
        </Field>
      </div>

      {feature === 'adapt' ? (
        <Field label="Text to adapt" htmlFor="ai-source" hint={`${[...sourceText].length.toLocaleString('en-IN')} / 5,000 characters. Facts are kept; nothing new is added.`}>
          <textarea id="ai-source" rows={5} className={inputClass} value={sourceText} onChange={(e) => setSourceText(e.target.value)} />
        </Field>
      ) : (
        <Field label="What should it be about?" htmlFor="ai-topic" hint="A topic, product, occasion or angle. Optional if you link a content item.">
          <textarea id="ai-topic" rows={3} className={inputClass} value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={2000} />
        </Field>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Content item (optional)" htmlFor="ai-content" className="sm:col-span-2">
          <select id="ai-content" className={inputClass} value={contentId} onChange={(e) => setContentId(e.target.value)}>
            <option value="">None</option>
            {(content.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </Field>
        <Field label={feature === 'ideas' ? 'Ideas' : 'Variations'} htmlFor="ai-count">
          <select id="ai-count" className={inputClass} value={variations} onChange={(e) => setVariations(Number(e.target.value))}>
            {Array.from({ length: lim.max - lim.min + 1 }, (_, i) => lim.min + i).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
        <Field label="Campaign (optional)" htmlFor="ai-campaign" className="sm:col-span-3">
          <select id="ai-campaign" className={inputClass} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">{contentId ? "Use the content item's campaign" : 'None'}</option>
            {(campaigns.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
      </div>

      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={create.isPending}>
          <Sparkles size={15} aria-hidden /> {create.isPending ? 'Drafting…' : 'Draft with Claude'}
        </Button>
        <p className="text-xs text-slate-500">
          Uses up to {formatNumber(maxOut)} output tokens{remaining !== undefined ? ` · ${formatNumber(remaining)} left this month` : ''}. The result is a draft
          for you to review.
        </p>
      </div>
    </form>
  );
}
