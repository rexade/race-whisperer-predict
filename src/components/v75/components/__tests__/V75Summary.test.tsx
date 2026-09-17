// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import V75Summary from '../V75Summary';
import type { V75RaceResult } from '../../types/raceResultTypes';

describe('result context', () => {
  it('labels V86 as V86 and counts predictions, not raw-time presence', () => {
    const races = [{ raceId: 'r1', track: 'Solvalla', analysisComplete: true,
      horses: [{ modernNormalizedResult: { modernNormalizedTime: { minutes: 1, seconds: 12, tenths: 0 } } }] }] as V75RaceResult[];
    const html = renderToStaticMarkup(<V75Summary gameType="V86" analysisDate="2026-09-16" races={races} />);
    expect(html).toContain('V86');
    expect(html).not.toContain('V85');
    expect(html).toContain('1/1');
    expect(html).toContain('Analys klar');
  });
  it('does not label an incomplete prediction field as complete', () => {
    const races = [{ raceId: 'r1', analysisComplete: true, horses: [{}] }] as V75RaceResult[];
    const html = renderToStaticMarkup(<V75Summary gameType="V85" analysisDate="2026-09-16" races={races} />);
    expect(html).toContain('Ofullständig analys');
  });
});
