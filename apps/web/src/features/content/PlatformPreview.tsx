import { AlertTriangle, FileText, Film, Heart, ImageIcon, MessageCircle, OctagonAlert, Send, ThumbsUp } from 'lucide-react';
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_PLATFORM_LABELS,
  PLATFORM_RULES_CHECKED,
  type ContentFormat,
  type ContentPlatform,
  type MediaWithPreview,
  type ValidationIssue,
} from '@mos/shared';
import { cn } from '../../lib/cn';

interface PreviewProps {
  platform: ContentPlatform;
  format: ContentFormat;
  title: string;
  caption: string;
  hashtags: string[];
  media: MediaWithPreview[];
  accountName: string;
}

function MediaTile({ m, className }: { m: MediaWithPreview | undefined; className?: string }) {
  if (!m) {
    return (
      <div className={cn('flex flex-col items-center justify-center gap-1 bg-slate-100 text-xs text-slate-400', className)}>
        <ImageIcon size={22} aria-hidden />
        No media yet
      </div>
    );
  }
  if (m.previewUrl) {
    return <img src={m.previewUrl} alt={m.altText || m.name} className={cn('object-cover', className)} />;
  }
  const Icon = m.kind === 'video' ? Film : FileText;
  return (
    <div className={cn('flex flex-col items-center justify-center gap-1 bg-slate-800 p-2 text-center text-xs text-slate-200', className)}>
      <Icon size={22} aria-hidden />
      <span className="line-clamp-2">{m.name}</span>
    </div>
  );
}

const captionText = (caption: string, hashtags: string[]) =>
  [caption.trim(), hashtags.map((h) => `#${h}`).join(' ')].filter(Boolean).join('\n\n');

/**
 * An approximate mock-up of how the post will look. Platforms render things
 * slightly differently; this is a guide, not a pixel-perfect copy.
 */
export function PlatformPreview(p: PreviewProps) {
  const text = captionText(p.caption, p.hashtags);
  const tall = p.format === 'reel' || p.format === 'story' || p.format === 'short';

  if (p.platform === 'youtube') {
    return (
      <figure className="w-full max-w-xs overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="YouTube preview">
        <MediaTile m={p.media[0]} className={p.format === 'short' ? 'aspect-[9/16] w-full' : 'aspect-video w-full'} />
        <figcaption className="space-y-1 p-3">
          <p className="line-clamp-2 text-sm font-semibold text-slate-900">{p.title || 'Untitled video'}</p>
          <p className="text-xs text-slate-500">{p.accountName}</p>
          {text && <p className="line-clamp-3 text-xs whitespace-pre-line text-slate-600">{text}</p>}
        </figcaption>
      </figure>
    );
  }

  if (p.platform === 'facebook') {
    return (
      <figure className="w-full max-w-xs overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="Facebook preview">
        <div className="flex items-center gap-2 p-3">
          <span className="h-8 w-8 rounded-full bg-slate-200" aria-hidden />
          <div className="text-xs">
            <p className="font-semibold text-slate-900">{p.accountName}</p>
            <p className="text-slate-500">{CONTENT_FORMAT_LABELS[p.format]}</p>
          </div>
        </div>
        {text && p.format !== 'story' && <p className="px-3 pb-2 text-sm whitespace-pre-line text-slate-800 line-clamp-6">{text}</p>}
        {(p.media.length > 0 || p.format !== 'post') && <MediaTile m={p.media[0]} className={tall ? 'aspect-[9/16] w-full' : 'aspect-square w-full'} />}
        <div className="flex gap-4 border-t border-slate-100 px-3 py-2 text-xs text-slate-500" aria-hidden>
          <span className="inline-flex items-center gap-1"><ThumbsUp size={13} /> Like</span>
          <span className="inline-flex items-center gap-1"><MessageCircle size={13} /> Comment</span>
        </div>
      </figure>
    );
  }

  // Instagram
  return (
    <figure className="w-full max-w-xs overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="Instagram preview">
      <div className="flex items-center gap-2 p-2.5">
        <span className="h-7 w-7 rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 p-[2px]" aria-hidden>
          <span className="block h-full w-full rounded-full bg-white" />
        </span>
        <span className="text-xs font-semibold text-slate-900">{p.accountName}</span>
        <span className="ml-auto text-[11px] text-slate-400">{CONTENT_FORMAT_LABELS[p.format]}</span>
      </div>
      <div className="relative">
        <MediaTile m={p.media[0]} className={tall ? 'aspect-[9/16] w-full' : 'aspect-[4/5] w-full'} />
        {p.format === 'carousel' && p.media.length > 1 && (
          <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">1/{p.media.length}</span>
        )}
      </div>
      {p.format !== 'story' && (
        <div className="space-y-1.5 p-2.5">
          <div className="flex gap-3 text-slate-700" aria-hidden>
            <Heart size={18} />
            <MessageCircle size={18} />
            <Send size={18} />
          </div>
          {text && (
            <p className="line-clamp-4 text-xs whitespace-pre-line text-slate-800">
              <span className="font-semibold">{p.accountName}</span> {text}
            </p>
          )}
        </div>
      )}
    </figure>
  );
}

export function IssueList({ issues }: { issues: ValidationIssue[] }) {
  if (issues.length === 0) {
    return (
      <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">
        No problems found for this platform.
      </p>
    );
  }
  return (
    <ul className="space-y-1.5" aria-label="Validation results">
      {issues.map((i, n) => (
        <li
          key={n}
          className={cn(
            'flex items-start gap-2 rounded-lg px-3 py-2 text-sm',
            i.level === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-900',
          )}
        >
          {i.level === 'error' ? <OctagonAlert size={15} className="mt-0.5 shrink-0" aria-hidden /> : <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden />}
          <span>
            <span className="sr-only">{i.level === 'error' ? 'Error: ' : 'Warning: '}</span>
            {i.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function RulesNote({ platform }: { platform: ContentPlatform }) {
  return (
    <p className="text-[11px] text-slate-400">
      {CONTENT_PLATFORM_LABELS[platform]} rules last checked {new Date(PLATFORM_RULES_CHECKED).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}. Errors block scheduling; warnings don't.
    </p>
  );
}
