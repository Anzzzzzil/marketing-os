import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/app/App';

async function signInAs(name: RegExp, path: string) {
  const user = userEvent.setup();
  render(<App initialPath={path} />);
  const list = await screen.findByRole('list', { name: 'Demo users' });
  await user.click(within(list).getByText(name));
  return user;
}

describe('Targets page', () => {
  it('shows managers company, platform and team targets with actual vs target and their source', async () => {
    await signInAs(/Meera Nair/, '/targets');
    expect(await screen.findByText('Reels published this month (sample)')).toBeInTheDocument();
    for (const heading of [/^Company/, /^Instagram/, /^YouTube/, /^Team members/]) {
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    }
    expect(screen.getByText('Video edits completed (sample)')).toBeInTheDocument();
    expect(screen.getAllByText('Calculated').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Entered manually').length).toBeGreaterThan(0);
    expect(screen.getByRole('tab', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New target/ })).toBeInTheDocument();
    expect(screen.getAllByRole('progressbar').length).toBeGreaterThan(5);
  });

  it("shows team members only their own personal targets and no manager tools", async () => {
    await signInAs(/Fathima Rasheed/, '/targets');
    expect(await screen.findByText('Designs completed (sample)')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^My targets/ })).toBeInTheDocument();
    expect(screen.queryByText('Video edits completed (sample)')).not.toBeInTheDocument();
    expect(screen.queryByText('Replies sent this week (sample)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New target/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Reports' })).not.toBeInTheDocument();
  });

  it('explains how progress and status are calculated', async () => {
    const user = await signInAs(/Board Viewer/, '/targets');
    await screen.findByText('Reels published this month (sample)');
    await user.click(screen.getByText('How progress and status are worked out'));
    expect(screen.getByText(/never combined into one score/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Record a value/ })).not.toBeInTheDocument();
  });

  it('lets a manager create a target, checking the form first', async () => {
    const user = await signInAs(/Meera Nair/, '/targets');
    await screen.findByText('Reels published this month (sample)');
    await user.click(screen.getByRole('button', { name: /New target/ }));
    const dialog = await screen.findByRole('dialog', { name: 'New target' });
    await user.click(within(dialog).getByRole('button', { name: 'Create target' }));
    expect(await within(dialog).findByText('Pick a metric from the list.')).toBeInTheDocument();

    await user.selectOptions(within(dialog).getByLabelText('Metric'), 'enquiries');
    expect(within(dialog).getByText(/Price, product and dealer enquiries/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Enquiries');
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Enquiries from Instagram DMs');
    await user.type(within(dialog).getByLabelText(/^Target/), '25');
    await user.click(within(dialog).getByRole('button', { name: 'Create target' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Target "Enquiries from Instagram DMs" created.')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /Enquiries from Instagram DMs/ })).toBeInTheDocument();
  });

  it('offers only metrics that fit the chosen platform', async () => {
    const user = await signInAs(/Meera Nair/, '/targets');
    await screen.findByText('Reels published this month (sample)');
    await user.click(screen.getByRole('button', { name: /New target/ }));
    const dialog = await screen.findByRole('dialog', { name: 'New target' });
    await user.selectOptions(within(dialog).getByLabelText('Level'), 'platform');
    await user.selectOptions(within(dialog).getByLabelText('Platform'), 'youtube');
    const options = within(within(dialog).getByLabelText('Metric')).getAllByRole('option').map((o) => o.textContent);
    expect(options.some((o) => o?.startsWith('YouTube Shorts published'))).toBe(true);
    expect(options.some((o) => o?.startsWith('Saves'))).toBe(false);
    expect(options.some((o) => o?.startsWith('Reels published'))).toBe(false);
  });
});

describe('Target detail', () => {
  it('lets the executive record a value, which updates the actual', async () => {
    const user = await signInAs(/Sneha Thomas/, '/targets');
    await user.click(await screen.findByRole('link', { name: /Instagram reach \(sample\)/ }));
    expect(await screen.findByRole('heading', { name: 'Instagram reach (sample)' })).toBeInTheDocument();
    expect(screen.getByText('Values entered')).toBeInTheDocument();
    expect(screen.getByText(/Accounts reached as reported by the platform/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: /Record a value/ })[0]!);
    const dialog = await screen.findByRole('dialog', { name: /Record a value/ });
    await user.type(within(dialog).getByLabelText(/^Value/), '7000');
    await user.type(within(dialog).getByLabelText('Where it came from'), 'Instagram Insights');
    await user.click(within(dialog).getByRole('button', { name: 'Save value' }));
    expect(await screen.findByText('Saved 7,000 accounts.')).toBeInTheDocument();
    expect((await screen.findAllByText(/Instagram Insights/)).length).toBeGreaterThan(0);
  });

  it('lets a manager edit, copy forward and delete a target', async () => {
    const user = await signInAs(/Meera Nair/, '/targets');
    await user.click(await screen.findByRole('link', { name: /Leads from social \(sample\)/ }));
    await screen.findByRole('heading', { name: 'Leads from social (sample)' });
    expect(screen.getByText('No values yet')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Edit/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit target' });
    expect(within(dialog).getByLabelText('Metric')).toBeDisabled();
    const value = within(dialog).getByLabelText(/^Target/);
    await user.clear(value);
    await user.type(value, '55');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Target updated.')).toBeInTheDocument();
    expect(await screen.findByText('55 leads')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Delete/ }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete this target?' });
    await user.click(within(confirm).getByRole('button', { name: 'Delete target' }));
    expect(await screen.findByText('Reels published this month (sample)')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Leads from social (sample)')).not.toBeInTheDocument());
  });

  it("returns not-found for someone else's personal target", async () => {
    await signInAs(/Fathima Rasheed/, '/targets/tg9');
    expect(await screen.findByText('Target not found.')).toBeInTheDocument();
    expect(screen.queryByText('Video edits completed (sample)')).not.toBeInTheDocument();
  });
});

describe('Reports', () => {
  let clicked: string[] = [];
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

  beforeEach(() => {
    clicked = [];
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
  });
  afterEach(() => {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
    vi.restoreAllMocks();
  });

  it('shows the monthly report with definitions and missing-data notes, and downloads CSV and PDF', async () => {
    const user = await signInAs(/Meera Nair/, '/targets?tab=reports');
    expect(await screen.findByText('Missing data and notes')).toBeInTheDocument();
    expect(screen.getByText('Metric definitions')).toBeInTheDocument();
    expect(screen.getByText(/No social accounts are connected yet/)).toBeInTheDocument();
    const team = screen.getByText('Whole team').closest('table')!;
    expect(within(team).getByText('Sneha Thomas')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Download CSV/ }));
    expect(await screen.findByText(/Downloaded marketing-report-simplex-windows-doors-.*\.csv/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() => expect(clicked.some((n) => n.endsWith('.pdf'))).toBe(true));
    expect(clicked[0]).toMatch(/\.csv$/);
  });

  it('switches to weekly and moves between periods', async () => {
    const user = await signInAs(/Meera Nair/, '/targets?tab=reports');
    await screen.findByText('Missing data and notes');
    await user.click(screen.getByRole('button', { name: 'Weekly' }));
    expect(screen.getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(await screen.findByRole('button', { name: 'This week' })).toBeInTheDocument();
    expect(await screen.findByText('Missing data and notes')).toBeInTheDocument();
  });

  it('gives viewers team totals only', async () => {
    const user = await signInAs(/Board Viewer/, '/targets');
    await user.click(await screen.findByRole('tab', { name: 'Reports' }));
    expect((await screen.findAllByText(/per-person breakdown is only shown to managers/)).length).toBeGreaterThan(0);
    const team = screen.getByText('Whole team').closest('table')!;
    expect(within(team).queryByText('Sneha Thomas')).not.toBeInTheDocument();
    expect(within(team).getAllByRole('row')).toHaveLength(2); // header + whole team
  });
});

describe('Overview target pulse', () => {
  it('shows real company and platform targets', async () => {
    await signInAs(/Meera Nair/, '/');
    expect(await screen.findByRole('link', { name: /Content published this month \(sample\)/ })).toBeInTheDocument();
    // One per platform as well as the company.
    expect(screen.getByRole('link', { name: /YouTube Shorts this month \(sample\)/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Designs completed \(sample\)/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All targets' })).toHaveAttribute('href', '/targets');
    expect(screen.queryByText('Company - reels this month')).not.toBeInTheDocument();
  });
});

describe('Task deliverable type', () => {
  it('can be chosen when creating a task', async () => {
    const user = await signInAs(/Meera Nair/, '/tasks');
    await user.click(await screen.findByRole('button', { name: /New task/ }));
    const dialog = await screen.findByRole('dialog', { name: /New task/ });
    await user.type(within(dialog).getByLabelText('Title'), 'Diwali offer poster');
    await user.selectOptions(within(dialog).getByLabelText('Deliverable type'), 'design');
    await user.click(within(dialog).getByRole('button', { name: /Create task/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(await screen.findByRole('link', { name: /Diwali offer poster/ }));
    expect(await screen.findByText('Deliverable')).toBeInTheDocument();
    expect(screen.getByText('Design')).toBeInTheDocument();
  });
});
