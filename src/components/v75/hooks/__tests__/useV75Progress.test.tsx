// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useV75Progress } from '../useV75Progress';

afterEach(() => vi.useRealTimers());

it('cancels an old completion timer when another analysis starts', () => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let subject!: ReturnType<typeof useV75Progress>;
  function Probe() { subject = useV75Progress(); return null; }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  try {
    act(() => { subject.startProgress(); subject.finishProgress(); });
    act(() => vi.advanceTimersByTime(500));
    act(() => subject.startProgress());
    expect(subject.currentTask).toBe('');
    act(() => vi.advanceTimersByTime(1000));
    expect(subject.loading).toBe(true);
    act(() => subject.setErrorState('Network unavailable'));
    expect(subject.loading).toBe(false);
    act(() => subject.startProgress());
    expect(subject.error).toBe('');
    act(() => subject.finishProgress());
    act(() => vi.advanceTimersByTime(1000));
    expect(subject.loading).toBe(false);
  } finally { act(() => root.unmount()); }
});
