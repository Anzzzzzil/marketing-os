import { Construction } from 'lucide-react';
import type { NavItem } from '@mos/shared';
import { Card, EmptyState, PageHeader } from '../components/ui';

const DESCRIPTIONS: Partial<Record<NavItem['key'], string>> = {
  accounts: 'Connect Instagram professional accounts, Facebook Pages and YouTube channels through official OAuth.',
  calendar: 'Month, week, day and list views of planned and scheduled content.',
  studio: 'Briefs, captions, scripts, hashtags and platform-specific variants with previews.',
  publishing: 'Approved content, scheduled jobs, publish results, retries and manual-publish fallback.',
  inbox: 'Supported comments from all platforms in one work queue with labels and assignment.',
  templates: 'Reusable reply templates by category, language and platform.',
  analytics: 'Post, reel and video performance using only metrics the platforms return.',
  ai: 'Claude-drafted ideas, captions, scripts, calendars and task proposals - always saved as drafts.',
  tasks: 'Kanban and list views, assignments, deadlines, proof-of-work and review loops.',
  targets: 'Company, platform and employee targets with transparent metric definitions.',
  media: 'Brand assets, images, videos and documents with usage notes.',
};

export function ComingSoonPage({ item }: { item: NavItem }) {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={item.label} description={DESCRIPTIONS[item.key]} />
      <Card>
        <EmptyState icon={<Construction size={28} />} title={`Arrives in phase ${item.phase}`}>
          The navigation and permissions for this module are already in place. Its screens are built in phase{' '}
          {item.phase} of the roadmap.
        </EmptyState>
      </Card>
    </div>
  );
}
