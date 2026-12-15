// Generates public/version.json (gitignored) with the deployed git commit SHA.
// Reads Cloudflare Workers Builds / Pages / GitHub Actions env vars first,
// falling back to local `git rev-parse HEAD`.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../public/version.json');
const SHA_RE = /^[0-9a-f]{7,40}$/i;

function detectCommitSha() {
  const envCandidates = [
    process.env.WORKERS_CI_COMMIT_SHA,
    process.env.CF_PAGES_COMMIT_SHA,
    process.env.GITHUB_SHA,
  ];
  for (const candidate of envCandidates) {
    if (typeof candidate === 'string' && SHA_RE.test(candidate.trim())) {
      return candidate.trim().toLowerCase();
    }
  }

  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: path.resolve(__dirname, '..'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (SHA_RE.test(out)) {
      return out.toLowerCase();
    }
  } catch {
    // Git may not be available in some build environments.
  }

  return null;
}

const sha = detectCommitSha();
const payload = {
  sha,
  short: sha ? sha.slice(0, 7) : 'dev',
};

await fs.writeFile(OUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
console.log(`Wrote public/version.json (${payload.short})`);
