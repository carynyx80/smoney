#!/usr/bin/env node
/**
 * Minimal secret scanner (complements gitleaks in CI).
 *   node scripts/secret-scan.mjs            # scan all tracked files (git ls-files), or the whole tree if not a git repo
 *   node scripts/secret-scan.mjs a.ts b.ts  # scan only these files (used by scripts/pre-commit.sh)
 * Exits 1 when anything looks like a secret. Add `secret-scan:ignore` to a line to allow it (rarely!).
 */
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, basename } from 'node:path';

const ROOT = process.cwd();
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'coverage', '.turbo', '.vercel', 'playwright-report', 'test-results']);
const SKIP_FILES = new Set(['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'secret-scan.mjs']);
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|svg|woff2?|ttf|otf|eot|mp3|mp4|wav|ogg|pdf|zip|gz|wasm)$/i;

const RULES = [
  { name: 'private key block', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/ },
  { name: 'Stripe live key', re: /\b(?:sk|rk)_live_[0-9a-zA-Z]{16,}\b/ },
  { name: 'Okxmoney live API key', re: /\bsm_live_[0-9a-zA-Z_-]{16,}\b/ },
  { name: 'AWS access key id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'AWS secret access key', re: /aws_?secret_?access_?key["'\s]*[:=]\s*["']?[A-Za-z0-9/+=]{40}\b/i },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/ },
  { name: 'Slack token', re: /\bxox[abpors]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'Twilio API key', re: /\bSK[0-9a-f]{32}\b/ },
  // 64-hex (32-byte) values next to seed / key / mnemonic / secret names: HD seeds, EVM private keys.
  { name: '64-hex seed or private key', re: /(?:seed|private[_-]?key|priv[_-]?key|mnemonic|secret)[A-Za-z_]*["'\s]*[:=]\s*["']?(?:0x)?[0-9a-fA-F]{64}\b/i },
  { name: 'BIP-39 mnemonic assignment', re: /(?:mnemonic|seed[_-]?phrase)["'\s]*[:=]\s*["'](?:[a-z]+ ){11,23}[a-z]+["']/i },
];

function listFiles() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  if (args.length) return args.filter((f) => existsSync(f));
  try {
    const out = execSync('git ls-files -z', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    const files = out.split('\0').filter(Boolean);
    if (files.length) return files;
  } catch {
    /* not a git repo: walk the tree */
  }
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else files.push(relative(ROOT, p));
    }
  };
  walk(ROOT);
  return files;
}

const hits = [];
for (const file of listFiles()) {
  const base = basename(file);
  if (SKIP_FILES.has(base) || BINARY.test(file) || file.split(/[\\/]/).some((seg) => SKIP_DIRS.has(seg))) continue;
  // .env.example documents variable names with empty values; real .env files must never be tracked.
  if (/^\.env(\..+)?$/.test(base) && base !== '.env.example') {
    hits.push({ file, line: 0, rule: 'tracked .env file' });
    continue;
  }
  let text;
  try {
    const st = statSync(file);
    if (st.size > 2_000_000) continue;
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.includes('secret-scan:ignore')) return;
    for (const r of RULES) {
      if (r.name.startsWith('64-hex') && base === '.env.example') continue;
      if (r.re.test(line)) hits.push({ file, line: i + 1, rule: r.name });
    }
  });
}

if (hits.length) {
  console.error(`secret-scan: ${hits.length} possible secret(s) found:`);
  for (const h of hits) console.error(`  ${h.file}${h.line ? `:${h.line}` : ''}  [${h.rule}]`);
  console.error('Remove the secret (and rotate it if it was ever committed). Keep secrets in env vars only.');
  process.exit(1);
}
console.log('secret-scan: no secrets found');
