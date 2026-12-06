import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/app/App';

async function signInAs(name: RegExp, path = '/') {
  const user = userEvent.setup();
  render(<App initialPath={path} />);
  const list = await screen.findByRole('list', { name: 'Demo users' });
  await user.click(within(list).getByText(name));
  return user;
}

/** Sign out and back in as someone else within the same running app. */
async function switchUser(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  const list = await screen.findByRole('list', { name: 'Demo users' });
  await user.click(within(list).getByText(name));
}

const mainNav = () => screen.getAllByRole('navigation', { name: 'Main' })[0]!;

describe('Phase 1 - shell, roles and overview', () => {
  it('sends signed-out visitors to the demo login', async () => {
    render(<App initialPath="/" />);
    expect(await screen.findByText(/Demo mode\./)).toBeInTheDocument();
  });

  it('shows the super admin every module and labels demo data', async () => {
    await signInAs(/Anzil/);
    for (const label of ['Overview', 'Social Accounts', 'Social Inbox', 'AI Studio', 'Tasks & Team', 'Settings']) {
      expect(within(mainNav()).getByText(label)).toBeInTheDocument();
    }
    expect(screen.getAllByText('Demo data').length).toBeGreaterThan(0);
    expect(screen.getByText('Team workload')).toBeInTheDocument();
  });

  it('gives a viewer a read-only navigation and no task details', async () => {
    await signInAs(/Board Viewer/);
    expect(within(mainNav()).queryByText('Settings')).not.toBeInTheDocument();
    expect(within(mainNav()).queryByText('Social Inbox')).not.toBeInTheDocument();
    expect(within(mainNav()).queryByText('Tasks & Team')).not.toBeInTheDocument();
    expect(within(mainNav()).getByText('Engagement Analytics')).toBeInTheDocument();
    expect(screen.getByText('Task details are for the working team')).toBeInTheDocument();
  });

  it('shows team members only their own tasks on the overview', async () => {
    await signInAs(/Fathima/);
    const card = screen.getByText('My tasks').closest('section')!;
    expect(await within(card).findByText(/Thumbnail set for project walkthrough/)).toBeInTheDocument();
    expect(within(card).queryByText(/Reel: steel vs aluminium/)).not.toBeInTheDocument();
  });

  it('counts overdue tasks and pending approvals from the same live task list', async () => {
    await signInAs(/Meera/);
    const card = screen.getByText('Team workload').closest('section')!;
    await within(card).findByText(/Reel: steel vs aluminium/);
    const pending = screen.getByText('Pending approvals').parentElement!;
    expect(within(pending).getByText('1')).toBeInTheDocument();
    const overdueKpi = screen.getByText('Overdue tasks').parentElement!;
    const overdueText = within(card).getByText(/overdue$/).textContent!;
    expect(overdueText).toContain(within(overdueKpi).getByText(/^\d+$/).textContent!);
  });

  it('blocks a page the role cannot open even when visited by URL', async () => {
    await signInAs(/Board Viewer/, '/settings');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('switches workspace for a multi-workspace user', async () => {
    const user = await signInAs(/Anzil/);
    await user.selectOptions(screen.getByLabelText('Workspace'), 'ws-fable');
    expect(screen.getByText(/Fable Curtains & Blinds · everything/)).toBeInTheDocument();
    expect(await screen.findByText(/Blinds colour guide carousel/)).toBeInTheDocument();
  });

  it('lists members in settings', async () => {
    await signInAs(/Meera/, '/settings');
    expect(await screen.findByText('designer@demo.local')).toBeInTheDocument();
  });
});

describe('Phase 2 - tasks and team', () => {
  it('shows a manager the board with every status column', async () => {
    await signInAs(/Meera/, '/tasks');
    const board = await screen.findByLabelText('Task board');
    for (const col of ['Assigned', 'In Progress', 'Submitted', 'Needs Revision', 'Approved', 'Completed', 'Blocked']) {
      expect(within(board).getByRole('region', { name: col })).toBeInTheDocument();
    }
    expect(await within(board).findByText(/Weekly comment report/)).toBeInTheDocument();
  });

  it('shows a team member only the tasks they are part of', async () => {
    await signInAs(/Arjun/, '/tasks?view=list');
    expect((await screen.findAllByText(/Reel: steel vs aluminium/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Weekly comment report/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New task/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Workload/ })).not.toBeInTheDocument();
  });

  it('filters the list', async () => {
    const user = await signInAs(/Meera/, '/tasks?view=list');
    await screen.findAllByText(/Weekly comment report/);
    await user.selectOptions(screen.getByLabelText('Priority'), 'urgent');
    await waitFor(() => expect(screen.queryAllByText(/Weekly comment report/)).toHaveLength(0));
    expect(screen.getAllByText(/Reply to pending price enquiries/).length).toBeGreaterThan(0);
  });

  it('lets a manager create a task with validation', async () => {
    const user = await signInAs(/Meera/, '/tasks');
    await screen.findByLabelText('Task board');
    await user.click(screen.getByRole('button', { name: /New task/ }));
    const dialog = screen.getByRole('dialog', { name: 'New task' });
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }));
    expect(await within(dialog).findByText('Give the task a title.')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Title'), 'Story frames for Diwali offer');
    await user.selectOptions(within(dialog).getByLabelText('Assignee'), 'u-designer');
    await user.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Story frames for Diwali offer')).toBeInTheDocument();
  });

  it('runs submit -> request changes (note required) -> notification', async () => {
    // The editor submits their reel.
    const user = await signInAs(/Arjun/, '/tasks/t1');
    await user.click(await screen.findByRole('button', { name: 'Submit for review' }));
    await waitFor(() => expect(screen.getAllByText('Submitted').length).toBeGreaterThan(0));

    // The manager is notified and sends it back with a note.
    await switchUser(user, /Meera/);
    await screen.findByRole('button', { name: 'Approve' });
    expect(screen.getByRole('button', { name: /Notifications, \d+ unread/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Request changes' }));
    const dialog = screen.getByRole('dialog', { name: 'Request changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Send back for changes' }));
    expect(within(dialog).getByText('Explain what needs to change.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('What needs to change?'), 'Add the logo end card');
    await user.click(within(dialog).getByRole('button', { name: 'Send back for changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Add the logo end card')).toBeInTheDocument();

    // The editor sees the change request in their notifications.
    await switchUser(user, /Arjun/);
    await user.click(await screen.findByRole('button', { name: /Notifications, \d+ unread/ }));
    expect(await screen.findByText(/requested changes on .*Add the logo end card/)).toBeInTheDocument();
  });

  it('posts a comment', async () => {
    const user = await signInAs(/Arjun/, '/tasks/t1');
    await user.type(await screen.findByLabelText('Add a comment'), 'First cut is on Drive');
    await user.click(screen.getByRole('button', { name: 'Comment' }));
    expect(await screen.findByText('First cut is on Drive')).toBeInTheDocument();
  });

  it('adds a link as proof of work and rejects unsafe links', async () => {
    const user = await signInAs(/Arjun/, '/tasks/t1');
    await user.click(await screen.findByRole('button', { name: 'Link' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a link' });
    await user.type(within(dialog).getByLabelText('Link'), 'javascript:alert(1)');
    await user.click(within(dialog).getByRole('button', { name: 'Add link' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText('Link'));
    await user.type(within(dialog).getByLabelText('Link'), 'https://drive.google.com/final-cut');
    await user.type(within(dialog).getByLabelText(/Label/), 'Final cut');
    await user.click(within(dialog).getByRole('button', { name: 'Add link' }));
    expect(await screen.findByRole('button', { name: 'Final cut' })).toBeInTheDocument();
  });

  it('hides tasks a member is not part of, even by direct link', async () => {
    await signInAs(/Fathima/, '/tasks/t1');
    expect(await screen.findByText('Task not found')).toBeInTheDocument();
  });

  it('keeps viewers out of tasks', async () => {
    await signInAs(/Board Viewer/, '/tasks');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('shows managers the workload view', async () => {
    await signInAs(/Meera/, '/tasks?view=workload');
    expect(await screen.findByText(/not to rank people/)).toBeInTheDocument();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Sneha Thomas')).toBeInTheDocument();
    expect(within(table).queryByText('Board Viewer')).not.toBeInTheDocument();
  });

  it('closes the phone menu with Escape', async () => {
    const user = await signInAs(/Meera/);
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(screen.getByRole('dialog', { name: 'Navigation' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument();
  });
});
