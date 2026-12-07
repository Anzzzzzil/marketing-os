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

describe('Brand profile in Settings', () => {
  it('lets a manager edit the brand profile, checking the form first', async () => {
    const user = await signInAs(/Meera Nair/, '/settings');
    expect(await screen.findByText('Simplex Windows & Doors (sample)')).toBeInTheDocument();
    expect(screen.getByText('Cheapest in Kerala')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Edit/ }));
    await user.clear(screen.getByLabelText('Brand name'));
    await user.click(screen.getByRole('button', { name: 'Save brand profile' }));
    expect(await screen.findByText('Give the brand a name.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Brand name'), 'Simplex');
    await user.clear(screen.getByLabelText('Voice and tone'));
    await user.type(screen.getByLabelText('Voice and tone'), 'Strong, trusted, premium.');
    await user.type(screen.getByLabelText('Approved facts'), '\nSteel frames are powder coated');
    await user.click(screen.getByRole('button', { name: 'Save brand profile' }));
    expect(await screen.findByText('Brand profile saved.')).toBeInTheDocument();
    expect(screen.getByText('Strong, trusted, premium.')).toBeInTheDocument();
    expect(screen.getByText('Steel frames are powder coated')).toBeInTheDocument();
  });
});

describe('Claude assistant settings', () => {
  it('shows demo mode, models, budget and read-only prices, and lets a manager change the budget and test', async () => {
    const user = await signInAs(/Meera Nair/, '/settings');
    expect(await screen.findByText('Demo: sample output, no API calls')).toBeInTheDocument();
    // Shown once as the configured model and once in the price list.
    expect(screen.getAllByText('claude-sonnet-5-5')).toHaveLength(2);
    expect(screen.getAllByText('claude-opus-5-5')).toHaveLength(2);
    expect(screen.getByText(/set by the server; not editable here/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/per million/)).not.toBeInTheDocument();

    const budget = screen.getByLabelText('Monthly token budget');
    await user.clear(budget);
    await user.type(budget, '150000');
    await user.click(screen.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByText('Monthly budget saved.')).toBeInTheDocument();
    expect(screen.getByText(/of 1,50,000 used/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Test language'), 'ml');
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText(/Connection works: "ഡെമോ മോഡ്/)).toBeInTheDocument();
    expect(screen.queryByText(/of 1,50,000 used/)).toBeInTheDocument();
  });
});
