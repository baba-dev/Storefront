import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, useAnnounce } from './Announcer';

function Fire({ message }: { message: string }) {
  const announce = useAnnounce();
  return <button onClick={() => announce(message)}>go</button>;
}

describe('AnnouncerProvider', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('announces after a short delay', () => {
    vi.useFakeTimers();
    render(<AnnouncerProvider><Fire message="Saved" /></AnnouncerProvider>);
    act(() => { screen.getByText('go').click(); });
    expect(screen.getByTestId('announcer-polite')).toHaveTextContent('');
    act(() => { vi.advanceTimersByTime(30); });
    expect(screen.getByTestId('announcer-polite')).toHaveTextContent('Saved');
  });

  it('cancels a pending announcement when it unmounts', () => {
    vi.useFakeTimers();
    const { unmount } = render(<AnnouncerProvider><Fire message="Saved" /></AnnouncerProvider>);
    act(() => { screen.getByText('go').click(); });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
