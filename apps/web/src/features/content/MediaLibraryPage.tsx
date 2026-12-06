import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Download, FileText, Pencil, Search, Trash2, Upload } from 'lucide-react';
import { MAX_MEDIA_BYTES, MEDIA_KINDS, MEDIA_TYPES, type MediaWithPreview } from '@mos/shared';
import { useSession } from '../../lib/session';
import { useMembers } from '../../lib/queries';
import { useDeleteMedia, useMedia, useMediaDownloadUrl, useUpdateMedia, useUploadMedia } from '../../lib/content-queries';
import { errorMessage } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Badge, Button, EmptyState, ErrorState, Field, PageHeader, Spinner, compactSelectClass, inputClass, searchInputClass } from '../../components/ui';
import { Modal } from '../../components/ui/Modal';
import { cn } from '../../lib/cn';
import { memberMap } from '../tasks/task-ui';
import { MEDIA_ACCEPT, MediaThumb } from './MediaPicker';
import { formatBytes, formatDuration } from './content-ui';

const KIND_LABEL = { image: 'Images', video: 'Videos', document: 'Documents' } as const;

export function MediaLibraryPage() {
  const { can, user } = useSession();
  const [kind, setKind] = useState('');
  const [tag, setTag] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const media = useMedia({ kind: kind || undefined, tag: tag || undefined, q: q || undefined });
  const all = useMedia({});
  const upload = useUploadMedia();
  const members = useMembers();
  const byId = memberMap(members.data);
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<MediaWithPreview | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const canUpload = can('media:upload');
  const isManager = can('content:approve');

  const tags = [...new Set((all.data ?? []).flatMap((m) => m.tags))].sort();

  async function onFiles(files: FileList | File[] | null) {
    const list = Array.from(files ?? []);
    const notes: string[] = [];
    for (const file of list) {
      if (!MEDIA_TYPES[file.type]) {
        notes.push(`${file.name}: that file type isn't allowed.`);
        continue;
      }
      if (file.size > MAX_MEDIA_BYTES) {
        notes.push(`${file.name}: files can be up to 50 MB. Share longer videos as a link in the brief.`);
        continue;
      }
      try {
        await upload.mutateAsync(file);
        notes.push(`${file.name}: uploaded.`);
      } catch (err) {
        notes.push(`${file.name}: ${errorMessage(err)}`);
      }
    }
    setMessages(notes);
    if (input.current) input.current.value = '';
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (canUpload) void onFiles(e.dataTransfer.files);
  };

  const items = media.data ?? [];
  const filtered = !!(kind || tag || q);

  return (
    <div
      className="mx-auto max-w-7xl"
      onDragOver={(e) => {
        if (!canUpload || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <PageHeader
        title="Media Library"
        description="Brand images, videos and documents, with usage-rights notes. Use them in any post."
        actions={
          canUpload && (
            <>
              <Button onClick={() => input.current?.click()} disabled={upload.isPending}>
                <Upload size={16} aria-hidden /> {upload.isPending ? 'Uploading…' : 'Upload files'}
              </Button>
              <input ref={input} type="file" multiple accept={MEDIA_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Upload files" onChange={(e) => void onFiles(e.target.files)} />
            </>
          )
        }
      />

      {canUpload && (
        <p className={cn('mb-4 rounded-xl border-2 border-dashed px-4 py-3 text-center text-sm', dragging ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-500')}>
          {dragging ? 'Drop to upload' : 'Drag files here, or use Upload files. JPG, PNG, WebP, GIF, MP4, MOV, WebM, PDF, Word, PowerPoint, up to 50 MB each.'}
        </p>
      )}
      {messages.length > 0 && (
        <ul className="mb-4 space-y-1 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700" aria-live="polite">
          {messages.map((m) => <li key={m}>{m}</li>)}
        </ul>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        <label className="relative w-full sm:w-64">
          <span className="sr-only">Search media</span>
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400" aria-hidden />
          <input type="search" className={searchInputClass} placeholder="Search names, tags, alt text" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <select aria-label="Type" className={compactSelectClass} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All types</option>
          {MEDIA_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <select aria-label="Tag" className={compactSelectClass} value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">All tags</option>
          {tags.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>

      {media.isLoading ? (
        <Spinner label="Loading media…" />
      ) : media.error ? (
        <ErrorState message={errorMessage(media.error)} onRetry={() => void media.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={filtered ? 'Nothing matches these filters' : 'The library is empty'}>
          {filtered ? 'Try another search or type.' : canUpload ? 'Upload your first images and videos.' : 'Files your team uploads appear here.'}
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {items.map((m) => {
            return (
              <li key={m.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <button type="button" onClick={() => setEditing(m)} className="block w-full" aria-label={`Details for ${m.name}`}>
                  <MediaThumb m={m} className="aspect-square w-full" />
                </button>
                <div className="space-y-1 p-2">
                  <p className="truncate text-xs font-medium text-slate-800" title={m.name}>{m.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {m.width && m.height ? `${m.width}×${m.height}` : m.kind}
                    {m.durationSeconds !== null && ` · ${formatDuration(m.durationSeconds)}`} · {formatBytes(m.sizeBytes)}
                  </p>
                  <div className="flex flex-wrap items-center gap-1">
                    {m.usageCount > 0 ? <Badge tone="brand">Used in {m.usageCount}</Badge> : <Badge>Unused</Badge>}
                    {m.rightsNotes && <span className="text-[11px] text-slate-500" title={m.rightsNotes}>Rights noted</span>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing && (
        <MediaDialog
          media={editing}
          uploader={editing.uploadedBy ? byId.get(editing.uploadedBy)?.name ?? 'Someone' : 'Someone'}
          canEdit={editing.uploadedBy === user?.id || isManager}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function MediaDialog({ media, uploader, canEdit, onClose }: { media: MediaWithPreview; uploader: string; canEdit: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ name: media.name, tags: media.tags.join(', '), altText: media.altText, rightsNotes: media.rightsNotes });
  const [error, setError] = useState<string | null>(null);
  const update = useUpdateMedia();
  const remove = useDeleteMedia();
  const getUrl = useMediaDownloadUrl();
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function save(e: FormEvent) {
    e.preventDefault();
    const tags = [...new Set(form.tags.split(',').map((t) => t.trim()).filter(Boolean))];
    if (!form.name.trim()) {
      setError('Give the file a name.');
      return;
    }
    try {
      await update.mutateAsync({ id: media.id, patch: { name: form.name.trim(), tags, altText: form.altText.trim(), rightsNotes: form.rightsNotes.trim() } });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function download() {
    setError(null);
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
      const url = await getUrl(media.id);
      if (tab) tab.location.href = url;
      else window.open(url, '_blank', 'noopener');
    } catch (err) {
      tab?.close();
      setError(errorMessage(err));
    }
  }

  return (
    <Modal
      title="File details"
      onClose={onClose}
      size="lg"
      footer={
        <>
          {canEdit && (
            <Button
              variant="ghost"
              className="mr-auto text-rose-700 hover:bg-rose-50"
              disabled={remove.isPending}
              onClick={async () => {
                if (!window.confirm(`Delete "${media.name}" from the library?`)) return;
                try {
                  await remove.mutateAsync(media.id);
                  onClose();
                } catch (err) {
                  setError(errorMessage(err));
                }
              }}
            >
              <Trash2 size={15} aria-hidden /> Delete
            </Button>
          )}
          <Button variant="secondary" onClick={() => void download()}>
            <Download size={15} aria-hidden /> Download
          </Button>
          {canEdit && (
            <Button type="submit" form="media-form" disabled={update.isPending}>
              <Pencil size={15} aria-hidden /> {update.isPending ? 'Saving…' : 'Save'}
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <div className="space-y-2">
          {media.kind === 'document' ? (
            <div className="flex aspect-square items-center justify-center rounded-lg bg-slate-100 text-slate-400"><FileText size={32} aria-hidden /></div>
          ) : (
            <MediaThumb m={media} className="aspect-square w-full rounded-lg" />
          )}
          <dl className="space-y-1 text-xs text-slate-600">
            <div><dt className="inline text-slate-400">Type: </dt><dd className="inline">{media.mimeType}</dd></div>
            <div><dt className="inline text-slate-400">Size: </dt><dd className="inline">{formatBytes(media.sizeBytes)}</dd></div>
            {media.width && media.height && <div><dt className="inline text-slate-400">Dimensions: </dt><dd className="inline">{media.width} × {media.height}</dd></div>}
            {media.durationSeconds !== null && <div><dt className="inline text-slate-400">Length: </dt><dd className="inline">{formatDuration(media.durationSeconds)}</dd></div>}
            <div><dt className="inline text-slate-400">Uploaded: </dt><dd className="inline">{uploader}, {formatDate(media.createdAt)}</dd></div>
            <div><dt className="inline text-slate-400">Used in: </dt><dd className="inline">{media.usageCount} {media.usageCount === 1 ? 'post version' : 'post versions'}</dd></div>
          </dl>
        </div>
        <form id="media-form" onSubmit={save} className="space-y-3" noValidate>
          <Field label="Name" htmlFor="md-name">
            <input id="md-name" className={inputClass} value={form.name} disabled={!canEdit} maxLength={200} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label="Tags" htmlFor="md-tags" hint="Separate with commas, e.g. monsoon, reel, showroom">
            <input id="md-tags" className={inputClass} value={form.tags} disabled={!canEdit} onChange={(e) => set('tags', e.target.value)} />
          </Field>
          <Field label="Alt text" htmlFor="md-alt" hint="Describes the image for people using screen readers.">
            <input id="md-alt" className={inputClass} value={form.altText} disabled={!canEdit} maxLength={500} onChange={(e) => set('altText', e.target.value)} />
          </Field>
          <Field label="Usage rights notes" htmlFor="md-rights" hint="Who owns it, licence, where it may be used, expiry.">
            <textarea id="md-rights" rows={3} className={inputClass} value={form.rightsNotes} disabled={!canEdit} maxLength={2000} onChange={(e) => set('rightsNotes', e.target.value)} />
          </Field>
          {!canEdit && <p className="text-xs text-slate-500">Only the uploader or a manager can change these details.</p>}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        </form>
      </div>
    </Modal>
  );
}
