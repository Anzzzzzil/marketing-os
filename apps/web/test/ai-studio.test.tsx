import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/app/App';

async function signInAs(name: RegExp, path: string) {
  const user = userEvent.setup();
  render(<App initialPath={path} />);
  const list = await screen.findByRole('list', { name: 'Demo users' });
  await user.click(within(list).getByText(name));
  return user;
}

const variationCard = async (n: number) => (await screen.findByRole('heading', { name: `Variation ${n}` })).closest('section')!;

describe('AI Studio', () => {
  it('drafts captions, edits one, confirms its flags and creates a Draft in Content Studio', async () => {
    const user = await signInAs(/Rahul Menon/, '/ai');
    expect(await screen.findByRole('tab', { name: /Captions/, selected: true })).toBeInTheDocument();
    await user.type(screen.getByLabelText('What should it be about?'), 'Monsoon-ready windows');
    await user.selectOptions(screen.getByLabelText('Variations'), '2');
    await user.click(screen.getByRole('button', { name: /Draft with Claude/ }));

    const second = await variationCard(2);
    expect(within(second).getAllByText('AI draft').length).toBeGreaterThan(0);
    expect(screen.getByText(/Demo mode: this is labelled sample text/)).toBeInTheDocument();
    // Variation 2 mentions "free": it can't be used until the flag is confirmed.
    const use = within(second).getByRole('button', { name: /Use in Content Studio/ });
    expect(use).toBeDisabled();
    expect(within(second).getByText('Tick and confirm every flagged claim first.')).toBeInTheDocument();

    // Editing re-checks the text and clears any confirmation.
    await user.click(within(second).getByRole('button', { name: /Edit/ }));
    const body = within(second).getByLabelText('Body');
    await user.clear(body);
    await user.type(body, 'Steel frames with a 10 year coating.');
    expect(within(second).getByText('Save your edits first. Only saved, checked text can be used.')).toBeInTheDocument();
    await user.click(within(second).getByRole('button', { name: 'Save edits' }));
    const edited = await variationCard(2);
    expect((await within(edited).findAllByText(/Figure to verify/)).length).toBeGreaterThan(0);

    for (const box of within(edited).getAllByRole('checkbox')) await user.click(box);
    await user.click(within(edited).getByRole('button', { name: /Confirm I've checked these/ }));
    expect(await within(edited).findByText('You confirmed these checks for this exact text.')).toBeInTheDocument();

    await user.click(within(edited).getByRole('button', { name: /Use in Content Studio/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Use in Content Studio' });
    expect(within(dialog).getByText(/It still goes through review, approval and scheduling/)).toBeInTheDocument();
    const title = within(dialog).getByLabelText(/Title/);
    expect(title).toHaveValue('Monsoon-ready windows');
    await user.clear(title);
    await user.type(title, 'Monsoon caption');
    await user.click(within(dialog).getByRole('button', { name: 'Create draft' }));

    expect(await screen.findByRole('heading', { name: 'Monsoon caption' })).toBeInTheDocument();
    expect(screen.getAllByText('Draft').length).toBeGreaterThan(0);
    expect(screen.getAllByText('AI-drafted').length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue(/Steel frames with a 10 year coating\./)).toBeInTheDocument();
  });

  it('regenerates with feedback and in Malayalam, keeping the original in history', async () => {
    const user = await signInAs(/Rahul Menon/, '/ai?tab=youtube_description');
    await user.type(await screen.findByLabelText('What should it be about?'), 'Rain test');
    await user.click(screen.getByRole('button', { name: /Draft with Claude/ }));
    await variationCard(1);
    await user.type(screen.getByLabelText(/What should change/), 'Shorter titles');
    await user.selectOptions(screen.getByLabelText('Language'), 'ml');
    await user.click(screen.getByRole('button', { name: /Regenerate/ }));
    expect(await screen.findByText('Regenerated from an earlier draft')).toBeInTheDocument();
    expect((await screen.findAllByText(/മഴ പരീക്ഷണം/)).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('tab', { name: /History/ }));
    const items = await screen.findAllByRole('button', { name: /YouTube · Rain test/ });
    expect(items).toHaveLength(2);
  });

  it('lets the Social Media Executive draft and copy, but not create content', async () => {
    const user = await signInAs(/Sneha Thomas/, '/ai?tab=ideas');
    await user.type(await screen.findByLabelText('What should it be about?'), 'Festive season');
    await user.click(screen.getByRole('button', { name: /Draft with Claude/ }));
    const idea = (await screen.findByRole('heading', { name: 'Idea 1' })).closest('section')!;
    expect(within(idea).getByRole('button', { name: /Copy/ })).toBeEnabled();
    expect(within(idea).getByRole('button', { name: /Use in Content Studio/ })).toBeDisabled();
    expect(within(idea).getByText('Your role can copy AI drafts but not create content.')).toBeInTheDocument();
  });

  it('is not available to a designer', async () => {
    await signInAs(/Fathima Rasheed/, '/ai');
    expect(await screen.findByText(/don't have access|not available|permission/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Draft with Claude/ })).not.toBeInTheDocument();
  });

  it("starts an idea draft's first version on the idea's suggested platform, with no media", async () => {
    const user = await signInAs(/Rahul Menon/, '/ai?tab=ideas');
    await user.type(await screen.findByLabelText('What should it be about?'), 'Monsoon');
    await user.click(screen.getByRole('button', { name: /Draft with Claude/ }));
    // Demo idea 3 suggests a YouTube Short.
    const idea = (await screen.findByRole('heading', { name: 'Idea 3' })).closest('section')!;
    expect(within(idea).getByText(/Suggested: YouTube Short/)).toBeInTheDocument();
    await user.click(within(idea).getByRole('button', { name: /Use in Content Studio/ }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Use in Content Studio' })).getByRole('button', { name: 'Create draft' }));

    expect(await screen.findByText('Suggested by the AI idea: YouTube Short')).toBeInTheDocument();
    expect(screen.getByLabelText('Platform')).toHaveValue('youtube');
    expect(screen.getByLabelText('Format')).toHaveValue('short');
    expect(screen.getByText('Media (0)')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Add version/, selected: true })).toBeInTheDocument(); // nothing saved yet
    expect(screen.getAllByText('AI-drafted').length).toBeGreaterThan(0);
  });

  it('starts a new version with no media, even after media was picked on another item; saved media is kept', async () => {
    // Real browser history, so going Back returns to already-loaded pages.
    window.history.pushState({}, '', '/ai?tab=ideas');
    const user = userEvent.setup();
    render(<App />);
    await user.click(within(await screen.findByRole('list', { name: 'Demo users' })).getByText(/Meera Nair/));
    await user.type(await screen.findByLabelText('What should it be about?'), 'Monsoon');
    await user.click(screen.getByRole('button', { name: /Draft with Claude/ }));
    const idea = (await screen.findByRole('heading', { name: 'Idea 3' })).closest('section')!;
    await user.click(within(idea).getByRole('button', { name: /Use in Content Studio/ }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Use in Content Studio' })).getByRole('button', { name: 'Create draft' }));
    expect(await screen.findByText('Suggested by the AI idea: YouTube Short')).toBeInTheDocument();
    expect(screen.getByText('Media (0)')).toBeInTheDocument();
    const draftPath = window.location.pathname;

    // Another item: a saved version keeps its media; pick media for an unsaved new version there.
    window.history.pushState({}, '', '/studio/c1');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await screen.findByRole('heading', { name: 'Every home has a story - Reel' });
    expect(screen.getByText('Media (1)')).toBeInTheDocument(); // saved Instagram Reel keeps its video
    window.history.pushState({}, '', '/studio/c6');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await screen.findByRole('heading', { name: 'Diwali offer teaser' });
    await user.click(screen.getByRole('button', { name: /Choose media/ }));
    const picker = await screen.findByRole('dialog');
    await user.click(await within(picker).findByRole('button', { name: /Rain test reel \(sample\)\.mp4/ }));
    await user.click(within(picker).getByRole('button', { name: 'Use selected' }));
    expect(screen.getByText('Media (1)')).toBeInTheDocument();

    // Back to the AI idea draft (already loaded): still no media and no saved version.
    window.history.pushState({}, '', draftPath);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(await screen.findByText('Suggested by the AI idea: YouTube Short')).toBeInTheDocument();
    expect(screen.getByText('Media (0)')).toBeInTheDocument();
    expect(screen.getByLabelText('Platform')).toHaveValue('youtube');
    expect(screen.getByRole('tab', { name: /Add version/, selected: true })).toBeInTheDocument();
    window.history.pushState({}, '', '/');
  });

  it('opens from a Draft content item with that content linked', async () => {
    const user = await signInAs(/Rahul Menon/, '/studio/c6');
    await user.click(await screen.findByRole('link', { name: /Draft with AI/ }));
    expect(await screen.findByRole('tab', { name: /Captions/, selected: true })).toBeInTheDocument();
    expect(screen.getByLabelText('Content item (optional)')).toHaveValue('c6');
  });
});
