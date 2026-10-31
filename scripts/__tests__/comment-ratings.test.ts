import { describe, expect, it } from 'vitest';
import { COMMENT_DIMENSIONS, COMMENT_MODEL, commentRequest, parseCommentResponse } from '../comment-ratings';

const comment = { id: 'id', text: 'Satt fast med sparat senast. Tips.', textHash: 'hash' };
const answer = () => ({ model: COMMENT_MODEL, usage: { input_tokens: 200, output_tokens: 50 },
  answers: Object.fromEntries(Object.keys(COMMENT_DIMENSIONS).map(k => [k, { type: 'noul', noul: .2 }])) });

describe('comment ratings', () => {
  it('uses only source text, keeping outcomes, odds and identities outside inference', () => {
    expect(commentRequest({ ...comment, horseName: 'Secret', winner: true, rank: 1, odds: 1.1 } as typeof comment)).toEqual(commentRequest(comment));
    expect(commentRequest(comment).state.sourceComment).toBe(comment.text);
  });
  it('requires every dimension and a pinned model', () => {
    const missing = answer(); delete missing.answers.trip_excuse;
    const extra = answer(); extra.answers.other = { type: 'noul', noul: .5 };
    expect(() => parseCommentResponse(missing)).toThrow();
    expect(() => parseCommentResponse(extra)).toThrow();
    expect(() => parseCommentResponse({ ...answer(), model: 'jev-latest' })).toThrow();
  });
  it('rejects non-probabilities instead of retrying a substantive answer', () => {
    for (const p of [-.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      const raw = answer(); raw.answers.trip_excuse.noul = p;
      expect(() => parseCommentResponse(raw)).toThrow();
    }
  });
  it('retains raw Noul probabilities without turning them into win chances', () => {
    expect(parseCommentResponse(answer()).trip_excuse).toBe(.2);
  });
  it('rejects blank or oversized comments', () => {
    expect(() => commentRequest({ ...comment, text: ' ' })).toThrow();
    expect(() => commentRequest({ ...comment, text: 'x'.repeat(5001) })).toThrow();
  });
});
