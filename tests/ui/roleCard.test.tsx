import { render, screen } from '@testing-library/react-native';
import React from 'react';

import type { SecretView } from '../../src/game/types';
import { RoleCard } from '../../src/screens/game/RoleCard';

const base: SecretView = {
  playerId: 'p1',
  contentKind: 'word',
  shownRole: 'civilian',
  word: 'Mango',
  categoryHint: null,
  teammateNames: [],
  intel: null,
};

describe('RoleCard (two-section design)', () => {
  it('civilian shows explicit role identity and SECRET WORD', async () => {
    await render(<RoleCard view={base} />);
    expect(screen.getByTestId('role-title').props.children).toBe('YOU ARE A CIVILIAN');
    expect(screen.getByText('SECRET WORD')).toBeTruthy();
    expect(screen.getByTestId('role-word').props.accessibilityLabel).toBe('Mango');
    expect(screen.queryByTestId('role-imposter-explain')).toBeNull();
  });

  it('wordless imposter shows clear explanation with no ???, dashes, or NO WORD', async () => {
    await render(
      <RoleCard
        view={{
          ...base,
          shownRole: 'imposter',
          word: null,
          categoryHint: 'Food',
          teammateNames: ['Arun'],
        }}
      />,
    );
    expect(screen.getByTestId('role-title').props.children).toBe('YOU ARE THE IMPOSTER');
    expect(screen.getByText("You haven't been given the secret word.")).toBeTruthy();
    expect(
      screen.getByText("Listen carefully to everyone's clues and pretend you know the word. Don't get caught!"),
    ).toBeTruthy();
    expect(screen.getByTestId('role-category').props.children).toBe('CATEGORY HINT: FOOD');
    expect(screen.getByTestId('role-teammates').props.children).toBe('Your teammate(s): Arun');
    expect(screen.queryByText(/\? \? \?/)).toBeNull();
    expect(screen.queryByText('NO WORD')).toBeNull();
    expect(screen.queryByText('YOUR WORD')).toBeNull();
    expect(screen.queryByTestId('role-word')).toBeNull();
  });

  it('unaware imposter (Lost) stays identical to civilian card', async () => {
    await render(<RoleCard view={{ ...base, shownRole: 'civilian', word: 'Guitar' }} />);
    expect(screen.getByTestId('role-title').props.children).toBe('YOU ARE A CIVILIAN');
    expect(screen.getByText('SECRET WORD')).toBeTruthy();
    expect(screen.getByTestId('role-word').props.accessibilityLabel).toBe('Guitar');
  });

  it('questions mode shows YOUR QUESTION and the assigned question', async () => {
    await render(<RoleCard view={{ ...base, contentKind: 'question', word: 'How many hours do you sleep?' }} />);
    expect(screen.getByText('YOUR QUESTION')).toBeTruthy();
    expect(screen.getByTestId('role-word').props.children).toBe('How many hours do you sleep?');
  });

  it('detective and jester show explicit role identity and info', async () => {
    const { rerender } = await render(
      <RoleCard view={{ ...base, shownRole: 'detective', intel: { kind: 'innocent', name: 'Neha' } }} />,
    );
    expect(screen.getByTestId('role-title').props.children).toBe('YOU ARE THE DETECTIVE');
    expect(screen.getByTestId('role-intel').props.children).toBe('Intel: Neha is not on the Imposter team.');

    await rerender(<RoleCard view={{ ...base, shownRole: 'jester' }} />);
    expect(screen.getByTestId('role-title').props.children).toBe('YOU ARE THE JESTER');
    expect(screen.getByText('You win if the group votes YOU out. Act suspicious!')).toBeTruthy();
  });
});
