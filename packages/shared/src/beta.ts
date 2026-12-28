/** Public beta: test money, tasks for points, and the $Okxmoney airdrop the points compete for. */

export interface BetaTask { id: string; title: string; detail: string; points: number; href: string; required?: boolean }

export const BETA_TASKS: BetaTask[] = [
  { id: 'join', title: 'Join the beta', detail: 'Create your beta account.', points: 10, href: '/app' },
  { id: 'add_money', title: 'Add test money', detail: 'Make a test deposit from Add Money.', points: 15, href: '/app/add' },
  { id: 'first_send', title: 'Send your first payment', detail: 'Pay anyone by their @.', points: 20, href: '/app/send' },
  { id: 'three_people', title: 'Pay 3 different people', detail: 'Send to three different usernames.', points: 40, href: '/app/send' },
  { id: 'get_paid', title: 'Get paid', detail: 'Receive a payment from another beta user.', points: 25, href: '/app/request' },
  { id: 'request', title: 'Request money', detail: 'Ask someone to pay you.', points: 15, href: '/app/request' },
  { id: 'pay_link', title: 'Create a pay link', detail: 'Make a link anyone can pay.', points: 15, href: '/app/links' },
  { id: 'cash_out', title: 'Try a cash out', detail: 'Cash out test money to a bank or wallet.', points: 20, href: '/app/cashout' },
  { id: 'link_wallet', title: 'Link your airdrop wallet', detail: 'Sign with the wallet that should receive your prize. Required to win.', points: 30, href: '/app/airdrop', required: true },
  { id: 'post', title: 'Post about Okxmoney', detail: 'Share a public post about Okxmoney, then submit the link below. Required to win.', points: 30, href: '/app/airdrop#submit', required: true },
];
export const BETA_MAX_POINTS = BETA_TASKS.reduce((a, t) => a + t.points, 0);
/** Tasks a user must finish to be eligible for a prize. */
export const BETA_REQUIRED_TASKS = BETA_TASKS.filter((t) => t.required).map((t) => t.id);
/** Extra points for every post the team approves. No limit on how many posts. */
export const POST_BONUS_POINTS = 10;
/** Most post links one user can submit per day (keeps the review queue sane). */
export const POST_SUBMISSIONS_PER_DAY = 10;
export const BETA_STARTING_BALANCE_USD = '500.00';
/** Most test money one beta top-up (Add money or a simulated deposit) can add. */
export const BETA_TOPUP_MAX_USD = 1000;

export const AIRDROP = {
  /** total prize pool in USD (paid in USDC) */
  poolUsd: 10_000,
  winners: 100,
  /** every winner gets the same amount */
  perWinnerUsd: 100,
  source: 'the Okxmoney treasury',
} as const;

// ---------------------------------------------------------------- post submissions

export type PostPlatform = 'x' | 'instagram' | 'tiktok' | 'youtube' | 'facebook' | 'threads' | 'linkedin' | 'telegram' | 'reddit' | 'bluesky' | 'farcaster';

const POST_HOSTS: Record<string, PostPlatform> = {
  'x.com': 'x', 'twitter.com': 'x', 'instagram.com': 'instagram', 'tiktok.com': 'tiktok', 'vm.tiktok.com': 'tiktok', 'vt.tiktok.com': 'tiktok',
  'youtube.com': 'youtube', 'youtu.be': 'youtube', 'facebook.com': 'facebook', 'fb.watch': 'facebook', 'threads.net': 'threads', 'threads.com': 'threads',
  'linkedin.com': 'linkedin', 't.me': 'telegram', 'reddit.com': 'reddit', 'bsky.app': 'bluesky', 'warpcast.com': 'farcaster', 'farcaster.xyz': 'farcaster',
};

export const POST_PLATFORM_LABEL: Record<PostPlatform, string> = {
  x: 'X', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', facebook: 'Facebook', threads: 'Threads', linkedin: 'LinkedIn',
  telegram: 'Telegram', reddit: 'Reddit', bluesky: 'Bluesky', farcaster: 'Farcaster',
};

/**
 * Turn a pasted link into one canonical post URL, or explain why it isn't a post.
 * Canonical form (https, no www/mobile prefix, twitter.com -> x.com, no tracking query) lets us
 * refuse the same post being submitted twice.
 */
export function normalisePostUrl(raw: string): { ok: true; url: string; platform: PostPlatform } | { ok: false; reason: string } {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { return { ok: false, reason: 'That doesn\'t look like a link.' }; }
  let host = u.hostname.toLowerCase().replace(/^(www|mobile|m)\./, '');
  const platform = POST_HOSTS[host];
  if (!platform) return { ok: false, reason: 'Paste a link to a public post on X, Instagram, TikTok, YouTube, Facebook, Threads, LinkedIn, Telegram, Reddit, Bluesky or Farcaster.' };
  if (host === 'twitter.com') host = 'x.com';
  const path = u.pathname.replace(/\/+$/, '');
  const parts = path.split('/').filter(Boolean);
  const looksLikePost =
    platform === 'x' ? /\/status(es)?\/\d+/.test(path)
    : platform === 'instagram' ? /^\/(p|reel|reels|tv)\/[\w-]+/.test(path)
    : platform === 'tiktok' ? (host === 'tiktok.com' ? /\/video\/\d+|\/photo\/\d+/.test(path) : parts.length >= 1)
    : platform === 'youtube' ? (host === 'youtu.be' ? parts.length === 1 : (path === '/watch' && !!u.searchParams.get('v')) || /^\/shorts\/[\w-]+/.test(path))
    : platform === 'facebook' ? (host === 'fb.watch' ? parts.length >= 1 : parts.length >= 2 || !!u.searchParams.get('story_fbid'))
    : platform === 'telegram' ? parts.length >= 2
    : parts.length >= 2;
  if (!looksLikePost) return { ok: false, reason: 'That looks like a profile, not a post. Open the post itself and copy its link.' };
  const keep = platform === 'youtube' && path === '/watch' ? `?v=${u.searchParams.get('v')}` : platform === 'facebook' && u.searchParams.get('story_fbid') ? `?story_fbid=${u.searchParams.get('story_fbid')}&id=${u.searchParams.get('id') ?? ''}` : '';
  return { ok: true, url: `https://${host}${path}${keep}`, platform };
}
