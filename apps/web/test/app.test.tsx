import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/app/App';

async function signInAs(name: RegExp) {
  const user = userEvent.setup();
  render(<App initialPath="/" />);
  const list = await screen.findByRole('list', { name: 'Demo users' });
  await user.click(within(list).getByText(name));
  return user;
}

describe('MARKETING OS shell', () => {
  it('sends signed-out visitors to the demo login', async () => {
    render(<App initialPath="/" />);
    expect(await screen.findByText(/Demo mode\./)).toBeInTheDocument();
  });

  it('shows the super admin every module and labels demo data', async () => {
    await signInAs(/Anzil/);
    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0]!;
    for (const label of ['Overview', 'Social Accounts', 'Social Inbox', 'AI Studio', 'Settings']) {
      expect(within(nav).getByText(label)).toBeInTheDocument();
    }
    expect(screen.getAllByText('Demo data').length).toBeGreaterThan(0);
    expect(screen.getByText('Team workload')).toBeInTheDocument();
  });

  it('gives a viewer a read-only navigation', async () => {
    await signInAs(/Board Viewer/);
    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0]!;
    expect(within(nav).queryByText('Settings')).not.toBeInTheDocument();
    expect(within(nav).queryByText('Social Inbox')).not.toBeInTheDocument();
    expect(within(nav).getByText('Engagement Analytics')).toBeInTheDocument();
  });

  it('shows team members only their own tasks', async () => {
    await signInAs(/Fathima/);
    const card = screen.getByText('My tasks').closest('section')!;
    expect(within(card).getByText(/Carousel design: 5 window styles/)).toBeInTheDocument();
    expect(within(card).queryByText(/Reel: steel vs aluminium/)).not.toBeInTheDocument();
  });

  it('blocks a page the role cannot open even when visited by URL', async () => {
    const user = userEvent.setup();
    render(<App initialPath="/settings" />);
    const list = await screen.findByRole('list', { name: 'Demo users' });
    await user.click(within(list).getByText(/Board Viewer/));
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('switches workspace for a multi-workspace user', async () => {
    const user = await signInAs(/Anzil/);
    await user.selectOptions(screen.getByLabelText('Workspace'), 'ws-fable');
    expect(screen.getByText(/Fable Curtains & Blinds · everything/)).toBeInTheDocument();
  });
});
