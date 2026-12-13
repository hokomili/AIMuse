import { describe, expect, it } from 'vitest';
import { adjacentTrack, selectTrackMembers } from '../../src/renderer/track-selection';

describe('visible hierarchy track selection', () => {
  it('toggles individual members, preserves primary order and can clear the final selection', () => {
    expect(selectTrackMembers(['a', 'b', 'c'], ['a'], 'c', 'a', { toggle: true })).toEqual({ trackIds: ['a', 'c'], anchorId: 'c' });
    expect(selectTrackMembers(['a', 'b', 'c'], ['a', 'c'], 'a', 'c', { toggle: true })).toEqual({ trackIds: ['c'], anchorId: 'a' });
    expect(selectTrackMembers(['a'], ['a'], 'a', 'a', { toggle: true })).toEqual({ trackIds: [], anchorId: 'a' }); expect(selectTrackMembers(['a', 'b'], ['a', 'b'], 'b', 'a')).toEqual({ trackIds: ['b'], anchorId: 'b' });
  });
  it('ranges in either direction from the same anchor and retains that primary member', () => {
    expect(selectTrackMembers(['a', 'b', 'c', 'd'], ['c'], 'a', 'c', { range: true })).toEqual({ trackIds: ['c', 'a', 'b'], anchorId: 'c' });
    expect(selectTrackMembers(['a', 'b', 'c', 'd'], ['c', 'a', 'b'], 'd', 'c', { range: true })).toEqual({ trackIds: ['c', 'd'], anchorId: 'c' });
    expect(selectTrackMembers(['d', 'b', 'c', 'a'], ['c'], 'a', 'c', { range: true })).toEqual({ trackIds: ['c', 'a'], anchorId: 'c' });
  });
  it('bounds range selection to visible rows, falls back from a hidden anchor and preserves hidden members only in additive selection', () => {
    expect(selectTrackMembers(['folder', 'next'], ['hidden', 'folder'], 'next', 'hidden', { range: true })).toEqual({ trackIds: ['folder', 'next'], anchorId: 'folder' });
    expect(selectTrackMembers(['folder', 'next'], ['hidden'], 'next', 'hidden', { range: true, toggle: true })).toEqual({ trackIds: ['hidden', 'next'], anchorId: 'next' });
    expect(selectTrackMembers(['folder', 'next'], ['hidden'], 'folder', 'hidden', { toggle: true })).toEqual({ trackIds: ['hidden', 'folder'], anchorId: 'folder' });
    expect(selectTrackMembers(['a'], ['a'], 'missing', 'a', { range: true })).toBeUndefined();
  });
  it('deduplicates input identities and bounds visible keyboard navigation', () => {
    expect(selectTrackMembers(['a', 'b', 'a'], ['a', 'a'], 'b', 'a', { toggle: true, range: true })).toEqual({ trackIds: ['a', 'b'], anchorId: 'a' });
    expect(adjacentTrack(['a', 'folder', 'next'], 'folder', 'ArrowDown')).toBe('next'); expect(adjacentTrack(['a', 'folder', 'next'], 'folder', 'ArrowUp')).toBe('a'); expect(adjacentTrack(['a', 'folder', 'next'], 'folder', 'Home')).toBe('a'); expect(adjacentTrack(['a', 'folder', 'next'], 'a', 'End')).toBe('next'); expect(adjacentTrack(['a'], 'a', 'ArrowUp')).toBe('a'); expect(adjacentTrack(['a'], 'gone', 'End')).toBeUndefined();
  });
});
