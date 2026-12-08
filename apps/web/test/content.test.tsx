import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/app/App';

async function signInAs(name: RegExp, path: string) {
  const user = userEvent.setup();
  render(<App initialPath={path} />);
  const list = await screen.findByRole('list', { name: 'Demo users' });
  await user.click(within(list).getByText(name));
  return user;
}

async function switchUser(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  const list = await screen.findByRole('list', { name: 'Demo users' });
  await user.click(within(list).getByText(name));
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};
const dayLabel = (d: Date) => d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

function dataTransfer() {
  const store = new Map<string, string>();
  return {
    setData: (k: string, v: string) => store.set(k, v),
    getData: (k: string) => store.get(k) ?? '',
    types: ['text/plain'],
    effectAllowed: 'move',
    dropEffect: 'move',
  };
}

describe('Content Studio', () => {
  it('lists content with status and platforms, and filters it', async () => {
    const user = await signInAs(/Meera/, '/studio');
    expect((await screen.findAllByText('Every home has a story - Reel')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('5 window styles for Kerala homes').length).toBeGreaterThan(0);
    await user.selectOptions(screen.getByLabelText('Status'), 'draft');
    await waitFor(() => expect(screen.queryAllByText('Every home has a story - Reel')).toHaveLength(0));
    expect(screen.getAllByText('Diwali offer teaser').length).toBeGreaterThan(0);
  });

  it('creates a draft and opens it', async () => {
    const user = await signInAs(/Rahul/, '/studio');
    await user.click(await screen.findByRole('button', { name: /New content/ }));
    const dialog = screen.getByRole('dialog', { name: 'New content' });
    await user.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    expect(await within(dialog).findByText('Give the content a title.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Title'), 'Onam greetings reel');
    await user.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    expect(await screen.findByRole('heading', { name: 'Onam greetings reel' })).toBeInTheDocument();
    expect(screen.getAllByText('Draft').length).toBeGreaterThan(0);
  });

  it('manages campaigns (managers only)', async () => {
    const user = await signInAs(/Meera/, '/studio?tab=campaigns');
    expect(await screen.findByText('Monsoon protection (sample)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /New campaign/ }));
    const dialog = screen.getByRole('dialog', { name: 'New campaign' });
    await user.type(within(dialog).getByLabelText('Name'), 'Onam 2027');
    await user.click(within(dialog).getByRole('button', { name: 'Create campaign' }));
    expect(await screen.findByText('Onam 2027')).toBeInTheDocument();
  });

  it('keeps Studio from viewers but opens it to the publishing team', async () => {
    await signInAs(/Board Viewer/, '/studio');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('lets the social media executive open the studio without a New content button', async () => {
    await signInAs(/Sneha/, '/studio');
    await screen.findAllByText('Every home has a story - Reel');
    expect(screen.queryByRole('button', { name: /New content/ })).not.toBeInTheDocument();
  });
});

describe('content page: versions, preview and checks', () => {
  it('shows a live preview and blocks too many Instagram hashtags', async () => {
    const user = await signInAs(/Rahul/, '/studio/c6');
    await screen.findByRole('heading', { name: 'Diwali offer teaser' });
    // c6 has no versions, so the editor opens on "Add version"
    await user.type(screen.getByLabelText(/^Caption/), 'Festive offer coming soon');
    const tagInput = screen.getByLabelText(/^Hashtags/);
    for (const t of ['diwali', 'offer', 'steel', 'windows', 'kerala', 'homes']) await user.type(tagInput, `${t}{Enter}`);
    expect(screen.getByLabelText('Instagram preview')).toHaveTextContent('Festive offer coming soon');
    expect(screen.getByText(/Instagram allows 5 hashtags per post or Reel \(now 6\)/)).toBeInTheDocument();
    expect(screen.getByText(/A Reel needs a video/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove #homes' }));
    expect(screen.queryByText(/Instagram allows 5 hashtags/)).not.toBeInTheDocument();
  });

  it('saves a version with media chosen from the library', async () => {
    const user = await signInAs(/Rahul/, '/studio/c6');
    await screen.findByRole('heading', { name: 'Diwali offer teaser' });
    await user.selectOptions(screen.getByLabelText('Platform'), 'facebook');
    await user.selectOptions(screen.getByLabelText('Format'), 'post');
    await user.type(screen.getByLabelText(/^Caption/), 'Lights, sweets and stronger windows.');
    await user.click(screen.getByRole('button', { name: /Choose media/ }));
    const picker = screen.getByRole('dialog', { name: 'Choose media' });
    await user.click(await within(picker).findByRole('button', { name: /Monsoon hero image/ }));
    await user.click(within(picker).getByRole('button', { name: 'Use selected' }));
    expect(screen.getByText('No problems found for this platform.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add version' }));
    expect(await screen.findByRole('tab', { name: /Facebook Post/ })).toBeInTheDocument();
    expect(await screen.findByText(/saved the Facebook Post version/)).toBeInTheDocument();
  });

  it('runs approve -> schedule across roles', async () => {
    const user = await signInAs(/Meera/, '/studio/c3');
    await screen.findByRole('heading', { name: '5 window styles for Kerala homes' });
    expect(screen.getByLabelText('Instagram preview')).toHaveTextContent('1/5');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.getAllByText('Approved').length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: 'Schedule' })).toBeInTheDocument(); // managers can schedule too

    await switchUser(user, /Sneha/);
    await user.click(within(screen.getAllByRole('navigation', { name: 'Main' })[0]!).getByRole('link', { name: /Content Studio/ }));
    await user.click((await screen.findAllByRole('link', { name: '5 window styles for Kerala homes' }))[0]!);
    await user.click(await screen.findByRole('button', { name: 'Schedule' }));
    await waitFor(() => expect(screen.getAllByText('Scheduled').length).toBeGreaterThan(0));
    expect(screen.getByText(/Automatic publishing arrives in Phase 8/)).toBeInTheDocument();
  });

  it('reopens approved content for changes with a note, landing on Needs Revision', async () => {
    const user = await signInAs(/Meera/, '/studio/c2');
    await screen.findByRole('heading', { name: 'Monsoon-proof windows' });
    for (const name of ['Start production', 'Resume production']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reopen for changes' }));
    const dialog = screen.getByRole('dialog', { name: 'Reopen for changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Send back for changes' }));
    expect(within(dialog).getByText('Explain what needs to change.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('What needs to change?'), 'Swap in the new monsoon photo.');
    await user.click(within(dialog).getByRole('button', { name: 'Send back for changes' }));
    await waitFor(() => expect(screen.getAllByText('Needs Revision').length).toBeGreaterThan(0));
    expect(screen.queryAllByText('In Production')).toHaveLength(0);
    expect(screen.getByText('Swap in the new monsoon photo.')).toBeInTheDocument();
  });

  it('tells the manager reopening their own content that no notification is sent', async () => {
    const user = await signInAs(/Meera/, '/studio/c2');
    await screen.findByRole('heading', { name: 'Monsoon-proof windows' });
    await user.click(screen.getByRole('button', { name: 'Reopen for changes' }));
    // c2 is owned by Rahul, so the usual hint shows.
    let dialog = screen.getByRole('dialog', { name: 'Reopen for changes' });
    expect(within(dialog).getByText('The owner sees this in their notifications and in the history.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    // c4 is owned by Meera: move it to Approved through the normal workflow, then reopen.
    await user.click(within(screen.getAllByRole('navigation', { name: 'Main' })[0]!).getByRole('link', { name: /Content Studio/ }));
    await user.click((await screen.findAllByRole('link', { name: 'Installation time-lapse' }))[0]!);
    await user.click(await screen.findByRole('button', { name: 'Submit for review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await user.click(await screen.findByRole('button', { name: 'Reopen for changes' }));
    dialog = screen.getByRole('dialog', { name: 'Reopen for changes' });
    expect(within(dialog).getByText('You own this content, so no notification is sent. The note is saved in the history.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('What needs to change?'), 'Trim the intro.');
    await user.click(within(dialog).getByRole('button', { name: 'Send back for changes' }));
    await waitFor(() => expect(screen.getAllByText('Needs Revision').length).toBeGreaterThan(0));
    expect(screen.getByText('Trim the intro.')).toBeInTheDocument();
  });

  it('does not offer reopening to the content owner', async () => {
    await signInAs(/Rahul/, '/studio/c2');
    await screen.findByRole('heading', { name: 'Monsoon-proof windows' });
    expect(screen.queryByRole('button', { name: 'Reopen for changes' })).not.toBeInTheDocument();
  });

  it('never carries unsaved version choices over to another content item', async () => {
    // Real browser history, so Back returns to an already-loaded item without a loading state.
    window.history.pushState({}, '', '/studio/c6');
    const user = userEvent.setup();
    render(<App />);
    await user.click(within(await screen.findByRole('list', { name: 'Demo users' })).getByText(/Rahul/));
    await screen.findByRole('heading', { name: 'Diwali offer teaser' });
    // Normal default for content that isn't an AI idea.
    expect(screen.getByLabelText('Platform')).toHaveValue('instagram');
    expect(screen.getByLabelText('Format')).toHaveValue('reel');
    expect(screen.queryByText(/Suggested by the AI idea/)).not.toBeInTheDocument();

    // Open a second item without versions and leave unsaved choices there: Facebook Reel with a video.
    await user.click(screen.getByRole('button', { name: /Duplicate/ }));
    await screen.findByRole('heading', { name: 'Copy of Diwali offer teaser' });
    await user.selectOptions(screen.getByLabelText('Platform'), 'facebook');
    await user.click(screen.getByRole('button', { name: /Choose media/ }));
    const picker = await screen.findByRole('dialog');
    await user.click(await within(picker).findByRole('button', { name: /Rain test reel \(sample\)\.mp4/ }));
    await user.click(within(picker).getByRole('button', { name: 'Use selected' }));
    expect(screen.getByText('Media (1)')).toBeInTheDocument();

    // Back to the first item (already loaded): none of those choices may appear.
    window.history.back();
    await screen.findByRole('heading', { name: 'Diwali offer teaser' });
    await waitFor(() => expect(screen.getByLabelText('Platform')).toHaveValue('instagram'));
    expect(screen.getByLabelText('Format')).toHaveValue('reel');
    expect(screen.getByText('Media (0)')).toBeInTheDocument();
    window.history.pushState({}, '', '/');
  });

  it('requires a note to request changes', async () => {
    const user = await signInAs(/Meera/, '/studio/c3');
    await user.click(await screen.findByRole('button', { name: 'Request changes' }));
    const dialog = screen.getByRole('dialog', { name: 'Request changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Send back for changes' }));
    expect(within(dialog).getByText('Explain what needs to change.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('What needs to change?'), 'Add prices? No - add the warranty line.');
    await user.click(within(dialog).getByRole('button', { name: 'Send back for changes' }));
    expect(await screen.findByText('Add prices? No - add the warranty line.')).toBeInTheDocument();
  });

  it('explains why content cannot be submitted yet', async () => {
    await signInAs(/Rahul/, '/studio/c6');
    const submit = await screen.findByRole('button', { name: 'Submit for review' });
    expect(submit).toBeDisabled();
    expect(screen.getByText(/Add at least one platform version before submitting/)).toBeInTheDocument();
  });

  it('duplicates content into a new draft', async () => {
    const user = await signInAs(/Rahul/, '/studio/c1');
    await user.click(await screen.findByRole('button', { name: /Duplicate/ }));
    expect(await screen.findByRole('heading', { name: 'Copy of Every home has a story - Reel' })).toBeInTheDocument();
  });

  it('creates a production task from content and links back', async () => {
    const user = await signInAs(/Meera/, '/studio/c6');
    await user.click(await screen.findByRole('button', { name: /Create production task/ }));
    const dialog = screen.getByRole('dialog', { name: 'New production task' });
    await user.type(within(dialog).getByLabelText('Title'), 'design the teaser');
    await user.selectOptions(within(dialog).getByLabelText('Assignee'), 'u-designer');
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await user.click(await screen.findByRole('link', { name: 'Diwali offer teaser: design the teaser' }));
    expect(await screen.findByText(/Production task for a content item/)).toBeInTheDocument();
  });

  it('shows viewers a read-only page without library files', async () => {
    await signInAs(/Board Viewer/, '/studio/c3');
    await screen.findByRole('heading', { name: '5 window styles for Kerala homes' });
    expect(screen.queryByRole('button', { name: /Edit details/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.getByText('Media is hidden for your role.')).toBeInTheDocument();
  });
});

describe('Content Calendar', () => {
  it('shows content on its day and switches views', async () => {
    const tomorrow = addDays(1);
    const user = await signInAs(/Meera/, `/calendar?date=${dayKey(tomorrow)}`);
    expect((await screen.findAllByText('Every home has a story - Reel')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('tab', { name: 'Day' }));
    expect(await screen.findByRole('button', { name: 'Reschedule Every home has a story - Reel' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'List' }));
    expect((await screen.findAllByText('Every home has a story - Reel')).length).toBeGreaterThan(0);
    expect(screen.getByRole('complementary', { name: 'Not yet scheduled' })).toHaveTextContent('Diwali offer teaser');
  });

  it('asks for confirmation after a drag and drop, then moves the post', async () => {
    const tomorrow = addDays(1);
    const target = addDays(3);
    const user = await signInAs(/Sneha/, `/calendar?date=${dayKey(tomorrow)}`);
    const chip = (await screen.findAllByRole('link', { name: /Every home has a story - Reel/ }))[0]!;
    const cell = screen.getByRole('button', { name: new RegExp(`^${dayLabel(target)},`) }).parentElement!;
    const dt = dataTransfer();
    fireEvent.dragStart(chip, { dataTransfer: dt });
    fireEvent.dragOver(cell, { dataTransfer: dt });
    fireEvent.drop(cell, { dataTransfer: dt });

    const dialog = await screen.findByRole('dialog', { name: 'Move this content?' });
    expect(within(dialog).getByText('Every home has a story - Reel')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Confirm new time' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const moved = screen.getByRole('button', { name: new RegExp(`^${dayLabel(target)},`) }).parentElement!;
    expect(await within(moved).findByText(/Every home has a story - Reel/)).toBeInTheDocument();
  });

  it('cancelling the confirmation leaves the post where it was', async () => {
    const tomorrow = addDays(1);
    const user = await signInAs(/Sneha/, `/calendar?date=${dayKey(tomorrow)}`);
    const chip = (await screen.findAllByRole('link', { name: /Every home has a story - Reel/ }))[0]!;
    const cell = screen.getByRole('button', { name: new RegExp(`^${dayLabel(addDays(4))},`) }).parentElement!;
    const dt = dataTransfer();
    fireEvent.dragStart(chip, { dataTransfer: dt });
    fireEvent.drop(cell, { dataTransfer: dt });
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    const original = screen.getByRole('button', { name: new RegExp(`^${dayLabel(tomorrow)},`) }).parentElement!;
    expect(within(original).getByText(/Every home has a story - Reel/)).toBeInTheDocument();
  });

  it("doesn't let a creator drag scheduled content", async () => {
    await signInAs(/Rahul/, `/calendar?date=${dayKey(addDays(1))}`);
    const chip = (await screen.findAllByRole('link', { name: /Every home has a story - Reel/ }))[0]!;
    expect(chip).toHaveAttribute('draggable', 'false');
  });

  it('gives viewers a read-only calendar', async () => {
    await signInAs(/Board Viewer/, `/calendar?date=${dayKey(addDays(1))}&view=day`);
    await screen.findByText('Every home has a story - Reel');
    expect(screen.queryByRole('button', { name: /Reschedule/ })).not.toBeInTheDocument();
  });
});

describe('Media Library', () => {
  it('shows files with usage, and filters by type', async () => {
    const user = await signInAs(/Fathima/, '/media');
    expect(await screen.findByText('Rain test reel (sample).mp4')).toBeInTheDocument();
    expect(screen.getAllByText('Used in 4').length).toBeGreaterThan(0);
    await user.selectOptions(screen.getByLabelText('Type'), 'video');
    await waitFor(() => expect(screen.queryByText('Monsoon hero image (sample).png')).not.toBeInTheDocument());
  });

  it('uploads a file', async () => {
    // jsdom can't decode images, so skip in-browser measuring (the code handles its absence).
    const original = URL.createObjectURL;
    (URL as { createObjectURL?: unknown }).createObjectURL = undefined;
    const user = await signInAs(/Fathima/, '/media');
    await screen.findByText('Rain test reel (sample).mp4');
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'new-banner.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Upload files'), file);
    const status = await screen.findByText(/new-banner\.png:/);
    expect(status).toHaveTextContent('new-banner.png: uploaded.');
    expect(await screen.findByText('new-banner.png')).toBeInTheDocument();
    URL.createObjectURL = original;
  });

  it('edits usage-rights notes and refuses to delete media in use', async () => {
    const user = await signInAs(/Fathima/, '/media');
    await user.click(await screen.findByRole('button', { name: 'Details for Window style 1 - casement (sample).png' }));
    const dialog = screen.getByRole('dialog', { name: 'File details' });
    const notes = within(dialog).getByLabelText('Usage rights notes');
    await user.clear(notes);
    await user.type(notes, 'Our own photo, any use');
    await user.click(within(dialog).getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Details for Window style 1 - casement (sample).png' }));
    const again = screen.getByRole('dialog', { name: 'File details' });
    expect(within(again).getByLabelText('Usage rights notes')).toHaveValue('Our own photo, any use');
    const confirm = window.confirm;
    window.confirm = () => true;
    await user.click(within(again).getByRole('button', { name: /Delete/ }));
    window.confirm = confirm;
    expect(await within(again).findByText(/used in content.*5 window styles/i)).toBeInTheDocument();
  });

  it('keeps the library from viewers', async () => {
    await signInAs(/Board Viewer/, '/media');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
  });
});

describe('connections to earlier phases', () => {
  it('shows real upcoming content on the overview', async () => {
    await signInAs(/Meera/, '/');
    const card = (await screen.findByText('Upcoming content (next 14 days)')).closest('section')!;
    expect(await within(card).findByText('Every home has a story - Reel')).toBeInTheDocument();
  });

  it('opens content from a notification', async () => {
    const user = await signInAs(/Meera/, '/');
    await user.click(await screen.findByRole('button', { name: /Notifications, \d+ unread/ }));
    await user.click(await screen.findByText(/submitted "5 window styles for Kerala homes" for review/));
    expect(await screen.findByRole('heading', { name: '5 window styles for Kerala homes' })).toBeInTheDocument();
  });

  it('shows the content link on a production task', async () => {
    await signInAs(/Fathima/, '/tasks/t2');
    expect(await screen.findByText(/Production task for a content item/)).toBeInTheDocument();
  });
});
