import { useRef, useState } from 'react';
import { FileText, Film, Search, Upload } from 'lucide-react';
import { MEDIA_TYPES, MAX_MEDIA_BYTES, type MediaWithPreview } from '@mos/shared';
import { Modal } from '../../components/ui/Modal';
import { Button, EmptyState, ErrorState, Spinner, searchInputClass } from '../../components/ui';
import { useMedia, useUploadMedia } from '../../lib/content-queries';
import { errorMessage } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDuration } from './content-ui';

export const MEDIA_ACCEPT = Object.keys(MEDIA_TYPES).join(',');

export function MediaThumb({ m, className }: { m: MediaWithPreview; className?: string }) {
  if (m.previewUrl) return <img src={m.previewUrl} alt={m.altText || m.name} className={cn('object-cover', className)} loading="lazy" />;
  const Icon = m.kind === 'video' ? Film : FileText;
  return (
    <div className={cn('flex flex-col items-center justify-center gap-1 bg-slate-800 text-slate-200', className)}>
      <Icon size={22} aria-hidden />
      {m.kind === 'video' && m.durationSeconds !== null && <span className="text-[11px]">{formatDuration(m.durationSeconds)}</span>}
    </div>
  );
}

/** Choose media from the library (in order), or upload new files into it. */
export function MediaPicker({
  selected,
  onClose,
  onDone,
}: {
  selected: string[];
  onClose: () => void;
  onDone: (ids: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>(selected);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const media = useMedia({});
  const upload = useUploadMedia();
  const input = useRef<HTMLInputElement>(null);

  const list = (media.data ?? []).filter((m) => m.kind !== 'document' && (!q || `${m.name} ${m.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase())));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function onFiles(files: FileList | null) {
    setError(null);
    for (const file of Array.from(files ?? [])) {
      if (!MEDIA_TYPES[file.type]) {
        setError(`${file.name}: that file type isn't allowed.`);
        continue;
      }
      if (file.size > MAX_MEDIA_BYTES) {
        setError(`${file.name}: files can be up to 50 MB.`);
        continue;
      }
      try {
        const added = await upload.mutateAsync(file);
        setPicked((p) => [...p, added.id]);
      } catch (err) {
        setError(`${file.name}: ${errorMessage(err)}`);
      }
    }
    if (input.current) input.current.value = '';
  }

  return (
    <Modal
      title="Choose media"
      onClose={onClose}
      size="lg"
      footer={
        <>
          <span className="mr-auto self-center text-sm text-slate-500">{picked.length} selected · order follows your clicks</span>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onDone(picked)}>Use selected</Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search media</span>
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" aria-hidden />
          <input type="search" className={searchInputClass} placeholder="Search by name or tag" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <Button variant="secondary" onClick={() => input.current?.click()} disabled={upload.isPending}>
          <Upload size={15} aria-hidden /> {upload.isPending ? 'Uploading…' : 'Upload'}
        </Button>
        <input ref={input} type="file" multiple accept={MEDIA_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Upload media files" onChange={(e) => void onFiles(e.target.files)} />
      </div>
      {error && (
        <p role="alert" className="mb-3 text-sm text-rose-700">
          {error}
        </p>
      )}
      {media.isLoading ? (
        <Spinner label="Loading library…" />
      ) : media.error ? (
        <ErrorState message={errorMessage(media.error)} onRetry={() => void media.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState title="No images or videos yet">Upload files to add them to the library.</EmptyState>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {list.map((m) => {
            const index = picked.indexOf(m.id);
            const on = index >= 0;
            return (
              <li key={m.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`${m.name}${on ? `, selected ${index + 1}` : ''}`}
                  onClick={() => toggle(m.id)}
                  className={cn('relative block w-full overflow-hidden rounded-lg border-2', on ? 'border-brand-600' : 'border-transparent hover:border-slate-300')}
                >
                  <MediaThumb m={m} className="aspect-square w-full" />
                  {on && (
                    <span className="absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
                      {index + 1}
                    </span>
                  )}
                  <span className="block truncate bg-white px-1.5 py-1 text-left text-[11px] text-slate-600">{m.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
