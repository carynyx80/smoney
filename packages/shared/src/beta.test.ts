import { describe, it, expect } from 'vitest';
import { BETA_REQUIRED_TASKS, normalisePostUrl } from './index';

describe('normalisePostUrl', () => {
  it('canonicalises X links and drops tracking', () => {
    expect(normalisePostUrl('https://twitter.com/okxmoneyink/status/123456?s=20')).toEqual({ ok: true, url: 'https://x.com/okxmoneyink/status/123456', platform: 'x' });
    expect(normalisePostUrl('x.com/a/status/9/')).toEqual({ ok: true, url: 'https://x.com/a/status/9', platform: 'x' });
    expect(normalisePostUrl('https://mobile.x.com/a/status/9')).toMatchObject({ ok: true, url: 'https://x.com/a/status/9' });
  });
  it('accepts posts on other platforms', () => {
    expect(normalisePostUrl('https://www.instagram.com/reel/Cabc123/?igsh=xyz')).toMatchObject({ ok: true, url: 'https://instagram.com/reel/Cabc123', platform: 'instagram' });
    expect(normalisePostUrl('https://www.tiktok.com/@me/video/7300000000000000000')).toMatchObject({ ok: true, platform: 'tiktok' });
    expect(normalisePostUrl('https://vm.tiktok.com/ZMabc/')).toMatchObject({ ok: true, platform: 'tiktok' });
    expect(normalisePostUrl('https://www.youtube.com/watch?v=abc&t=10')).toMatchObject({ ok: true, url: 'https://youtube.com/watch?v=abc' });
    expect(normalisePostUrl('https://youtu.be/abc')).toMatchObject({ ok: true, platform: 'youtube' });
  });
  it('refuses profiles and unknown sites', () => {
    expect(normalisePostUrl('https://x.com/okxmoneyink').ok).toBe(false);
    expect(normalisePostUrl('https://instagram.com/someone').ok).toBe(false);
    expect(normalisePostUrl('https://example.com/post/1').ok).toBe(false);
    expect(normalisePostUrl('not a link at all').ok).toBe(false);
  });
  it('the post and wallet tasks are required', () => {
    expect(BETA_REQUIRED_TASKS).toEqual(expect.arrayContaining(['link_wallet', 'post']));
  });
});
