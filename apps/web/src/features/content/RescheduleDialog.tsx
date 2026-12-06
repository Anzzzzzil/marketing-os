import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { ContentItem } from '@mos/shared';
import { Modal } from '../../components/ui/Modal';
import { Button, Field, inputClass } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useReschedule } from '../../lib/content-queries';
import { formatPublish, fromLocalInput, toLocalInput } from './content-ui';

/**
 * Confirm a new publish time. Used after a calendar drag-and-drop (with the
 * dropped time filled in) and by the keyboard/phone-friendly Reschedule button.
 */
export function RescheduleDialog({
  item,
  proposed,
  onClose,
}: {
  item: Pick<ContentItem, 'id' | 'title' | 'publishAt' | 'status'>;
  proposed?: string;
  onClose: () => void;
}) {
  const [value, setValue] = useState(toLocalInput(proposed ?? item.publishAt));
  const [error, setError] = useState<string | null>(null);
  const reschedule = useReschedule();
  const target = fromLocalInput(value);
  const unchanged = target === item.publishAt;

  async function confirm() {
    if (!target) {
      setError('Pick a date and time.');
      return;
    }
    if (item.status === 'scheduled' && new Date(target).getTime() <= Date.now()) {
      setError('Scheduled content needs a future time.');
      return;
    }
    setError(null);
    try {
      await reschedule.mutateAsync({ id: item.id, publishAt: target });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Modal
      title={proposed ? 'Move this content?' : 'Reschedule'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void confirm()} disabled={reschedule.isPending || unchanged}>
            {reschedule.isPending ? 'Saving…' : 'Confirm new time'}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm font-medium text-slate-900">{item.title}</p>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <span className="rounded-lg bg-slate-100 px-2 py-1">{formatPublish(item.publishAt)}</span>
        <ArrowRight size={15} aria-hidden />
        <span className="rounded-lg bg-brand-50 px-2 py-1 text-brand-700">{target ? formatPublish(target) : 'Pick a time'}</span>
      </div>
      <Field label="New publish time" htmlFor="rs-time" hint="Your local time." error={error ?? undefined}>
        <input id="rs-time" type="datetime-local" className={inputClass} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      {item.status === 'scheduled' && (
        <p className="mt-3 text-xs text-slate-500">This content is scheduled. It stays scheduled at the new time.</p>
      )}
    </Modal>
  );
}
