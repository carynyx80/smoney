export type Platform = 'x' | 'instagram' | 'tiktok' | 'facebook' | 'telegram' | 'youtube' | 'github' | 'whatsapp' | 'smoney';
export const PLATFORMS: Platform[] = ['x', 'instagram', 'tiktok', 'facebook', 'telegram', 'youtube', 'github', 'whatsapp', 'smoney'];
export const LOGIN_PLATFORMS = ['x', 'instagram', 'tiktok', 'facebook'] as const;
export const LINKABLE_PLATFORMS = ['x', 'instagram', 'tiktok', 'facebook', 'telegram', 'youtube', 'github'] as const;
export const RESOLVER_PLATFORMS = ['x', 'tiktok', 'instagram', 'telegram', 'youtube', 'facebook', 'github'] as const;

export const PLATFORM_LABEL: Record<Platform, string> = {
  x: 'X', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', telegram: 'Telegram', youtube: 'YouTube', github: 'GitHub', whatsapp: 'WhatsApp', smoney: 'Okxmoney',
};

/** Per-platform handle rules (lower-cased, no @). */
export const HANDLE_RULES: Record<Exclude<Platform, 'whatsapp'>, RegExp> = {
  x: /^[a-z0-9_]{1,15}$/,
  instagram: /^(?!.*\.\.)(?!\.)[a-z0-9._]{1,30}(?<!\.)$/,
  tiktok: /^[a-z0-9._]{2,24}$/,
  facebook: /^[a-z0-9.]{5,50}$/,
  telegram: /^[a-z][a-z0-9_]{4,31}$/,
  youtube: /^[a-z0-9._-]{3,30}$/,
  github: /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/,
  smoney: /^[a-z0-9._]{2,30}$/,
};

/** Public profile page for a handle (used to let senders double-check unconfirmed profiles). */
export function profileUrl(platform: Platform, handle: string): string | null {
  const h = encodeURIComponent(handle.replace(/^@+/, ''));
  switch (platform) {
    case 'x': return `https://x.com/${h}`;
    case 'instagram': return `https://www.instagram.com/${h}/`;
    case 'tiktok': return `https://www.tiktok.com/@${h}`;
    case 'facebook': return `https://www.facebook.com/${h}`;
    case 'telegram': return `https://t.me/${h}`;
    case 'youtube': return `https://www.youtube.com/@${h}`;
    case 'github': return `https://github.com/${h}`;
    default: return null;
  }
}

export function normaliseHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

/** Valid for at least one platform (the union rule). */
export function isValidHandleAny(handle: string): boolean {
  const h = normaliseHandle(handle);
  return Object.values(HANDLE_RULES).some((r) => r.test(h));
}
export function isValidHandleFor(platform: Platform, handle: string): boolean {
  if (platform === 'whatsapp') return normalisePhone(handle) !== null;
  return HANDLE_RULES[platform].test(normaliseHandle(handle));
}
export function platformsForHandle(handle: string): Platform[] {
  const h = normaliseHandle(handle);
  return (Object.keys(HANDLE_RULES) as Exclude<Platform, 'whatsapp'>[]).filter((p) => HANDLE_RULES[p].test(h));
}

/** E.164-ish: returns "+2348012345678" or null */
export function normalisePhone(raw: string): string | null {
  const digits = raw.replace(/[\s\-().]/g, '');
  const m = /^\+?(\d{8,15})$/.exec(digits);
  return m ? `+${m[1]}` : null;
}

export type ParsedQuery =
  | { kind: 'handle'; handle: string }
  | { kind: 'profile'; platform: Exclude<Platform, 'whatsapp' | 'smoney'>; handle: string }
  | { kind: 'phone'; phone: string }
  | { kind: 'smoney'; handle: string }
  | { kind: 'invalid'; reason: string };

const URL_RULES: { platform: Exclude<Platform, 'whatsapp' | 'smoney'>; hosts: string[]; re: RegExp }[] = [
  { platform: 'x', hosts: ['x.com', 'twitter.com', 'mobile.twitter.com'], re: /^\/@?([^/?#]+)/ },
  { platform: 'tiktok', hosts: ['tiktok.com', 'm.tiktok.com'], re: /^\/@([^/?#]+)/ },
  { platform: 'instagram', hosts: ['instagram.com'], re: /^\/([^/?#]+)/ },
  { platform: 'facebook', hosts: ['facebook.com', 'fb.com', 'm.facebook.com'], re: /^\/([^/?#]+)/ },
  { platform: 'telegram', hosts: ['t.me', 'telegram.me'], re: /^\/@?([^/?#]+)/ },
  { platform: 'youtube', hosts: ['youtube.com', 'm.youtube.com'], re: /^\/@([^/?#]+)/ },
  { platform: 'github', hosts: ['github.com'], re: /^\/([^/?#]+)/ },
];
const RESERVED = new Set(['home', 'explore', 'search', 'settings', 'login', 'share', 'intent', 'i', 'p', 'reel', 'watch', 'channel', 'about', 'orgs']);

/** Pure parser: bare handle | profile URL | phone | wa.me | smoney link. */
export function parseLookupQuery(input: string): ParsedQuery {
  const raw = input.trim();
  if (!raw) return { kind: 'invalid', reason: 'empty' };
  const looksUrl = /^(https?:\/\/)?(www\.)?[a-z0-9.-]+\.[a-z]{2,}\//i.test(raw) || /^(https?:\/\/)/i.test(raw);
  if (looksUrl) {
    let url: URL;
    try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return { kind: 'invalid', reason: 'bad_url' }; }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const path = url.pathname;
    if (host === 'wa.me' || host === 'api.whatsapp.com') {
      const num = host === 'wa.me' ? path.slice(1) : url.searchParams.get('phone') ?? '';
      const phone = normalisePhone(num);
      return phone ? { kind: 'phone', phone } : { kind: 'invalid', reason: 'bad_phone' };
    }
    if (['okxmoney.ink', 'smoney.work', 'smoney.app'].some((d) => host === d || host.endsWith(`.${d}`))) {
      const m = /^\/@([^/?#]+)/.exec(path);
      if (m) return { kind: 'smoney', handle: normaliseHandle(m[1]!) };
      return { kind: 'invalid', reason: 'bad_smoney_link' };
    }
    for (const rule of URL_RULES) {
      if (rule.hosts.includes(host)) {
        const m = rule.re.exec(path);
        if (!m) return { kind: 'invalid', reason: 'no_handle' };
        const handle = normaliseHandle(decodeURIComponent(m[1]!));
        if (RESERVED.has(handle)) return { kind: 'invalid', reason: 'no_handle' };
        if (!HANDLE_RULES[rule.platform].test(handle)) return { kind: 'invalid', reason: 'bad_handle' };
        return { kind: 'profile', platform: rule.platform, handle };
      }
    }
    return { kind: 'invalid', reason: 'unsupported_site' };
  }
  if (/^\+?[\d\s\-().]{8,}$/.test(raw)) {
    const phone = normalisePhone(raw);
    return phone ? { kind: 'phone', phone } : { kind: 'invalid', reason: 'bad_phone' };
  }
  const handle = normaliseHandle(raw);
  if (!isValidHandleAny(handle)) return { kind: 'invalid', reason: 'bad_handle' };
  return { kind: 'handle', handle };
}
