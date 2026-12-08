import { useSearchParams } from 'react-router-dom';
import { Captions, Clapperboard, History, Lightbulb, MonitorPlay, Repeat } from 'lucide-react';
import {
  AI_DRAFT_FEATURES,
  AI_DRAFT_FEATURE_LABELS,
  CONTENT_FORMATS,
  CONTENT_PLATFORMS,
  type AiDraftFeature,
  type ContentFormat,
  type ContentPlatform,
} from '@mos/shared';
import { Badge, Card, PageHeader } from '../../components/ui';
import { cn } from '../../lib/cn';
import { useAiStatus } from '../../lib/ai-queries';
import { DraftForm, type DraftDefaults } from './DraftForm';
import { DraftResults } from './DraftResults';
import { GenerationHistory } from './GenerationHistory';

type Tab = AiDraftFeature | 'history';
const ICONS: Record<Tab, typeof Lightbulb> = {
  ideas: Lightbulb, caption: Captions, reel_script: Clapperboard, youtube_description: MonitorPlay, adapt: Repeat, history: History,
};
const TABS: Tab[] = [...AI_DRAFT_FEATURES, 'history'];

/** "Draft with AI" from a content page picks the feature that fits the version. */
function tabFor(platform?: ContentPlatform, format?: string): Tab {
  if (platform === 'youtube') return format === 'short' ? 'reel_script' : 'youtube_description';
  if (format === 'reel') return 'reel_script';
  return 'caption';
}

export function AiStudioPage() {
  const [params, setParams] = useSearchParams();
  const status = useAiStatus();
  const rawPlatform = params.get('platform');
  const platform = (CONTENT_PLATFORMS as readonly string[]).includes(rawPlatform ?? '') ? (rawPlatform as ContentPlatform) : undefined;
  const rawFormat = params.get('format') ?? undefined;
  const format = platform && (CONTENT_FORMATS[platform] as readonly string[]).includes(rawFormat ?? '') ? (rawFormat as ContentFormat) : undefined;
  const rawTab = params.get('tab');
  const tab: Tab = TABS.includes(rawTab as Tab) ? (rawTab as Tab) : params.get('contentId') ? tabFor(platform, format) : 'caption';
  const open = params.get('g');
  const defaults: DraftDefaults = { contentId: params.get('contentId') ?? undefined, platform, format };

  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    setParams(p);
  };

  const s = status.data;
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="AI Studio"
        description="Claude drafts ideas, captions, scripts and YouTube copy from your brand profile. Every result is a draft: a person reviews it before it goes anywhere."
        actions={
          s && (
            <span className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {s.mode === 'live' ? <Badge tone="success">Live</Badge> : <Badge tone="warning">Demo: sample output</Badge>}
              {s.budget.remainingTokens.toLocaleString('en-IN')} tokens left in {s.month}
            </span>
          )
        }
      />

      <div className="-mx-4 mb-4 overflow-x-auto px-4">
        <div role="tablist" aria-label="AI Studio" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
          {TABS.map((t) => {
            const Icon = ICONS[t];
            return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => set({ tab: t, g: null })}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap',
                  tab === t ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100',
                )}
              >
                <Icon size={15} aria-hidden />
                {t === 'history' ? 'History' : AI_DRAFT_FEATURE_LABELS[t]}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-6">
        {tab === 'history' ? (
          <GenerationHistory onOpen={(id) => set({ g: id })} />
        ) : (
          <Card>
            <DraftForm key={tab} feature={tab} defaults={defaults} onCreated={(g) => set({ g: g.id })} />
          </Card>
        )}
        {open && <DraftResults key={open} id={open} onOpen={(id) => set({ g: id })} />}
      </div>
    </div>
  );
}
