import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { dataDir } from './paths.mjs';

const LEAKS_FOUND = 77; // Not 1, because gitleaks also uses 1 for errors.
const HIDDEN = '[HIDDEN]';

/**
 * Scan a folder with gitleaks. Throws if the scan can't be trusted.
 * Findings contain the secret values, so only describe() results can be shown.
 */
export function scan(dir) {
  const env = { ...process.env };
  // These could replace the default rules.
  delete env.GITLEAKS_CONFIG;
  delete env.GITLEAKS_CONFIG_TOML;
  const result = spawnSync('gitleaks', [
    'dir', '.', '--no-banner', '--no-color', '--log-level', 'error',
    '--ignore-gitleaks-allow', '--exit-code', String(LEAKS_FOUND),
    '--report-format', 'json', '--report-path', '-',
  ], { cwd: dir, env, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });

  if (result.error?.code === 'ENOENT') {
    throw new Error('gitleaks was not found, so nothing was saved. Install it and make sure it is on your PATH.');
  }
  if (result.error || ![0, LEAKS_FOUND].includes(result.status)) {
    // gitleaks' own output isn't included because it could contain a secret.
    throw new Error(`gitleaks failed (${result.error?.code || `exit code ${result.status}`}), so nothing was saved.`);
  }
  const findings = parseReport(result.stdout);
  if ((result.status === LEAKS_FOUND) !== (findings.length > 0)) {
    throw new Error('gitleaks gave an inconsistent result, so nothing was saved.');
  }
  return findings;
}

function parseReport(stdout) {
  let report;
  try { report = JSON.parse(stdout); } catch { /* Handled below. */ }
  const valid = Array.isArray(report)
    && report.every(f => f && f.RuleID && f.File && typeof f.Secret === 'string' && f.Secret);
  if (!valid) throw new Error('The gitleaks report could not be read, so nothing was saved.');
  return report.map(f => ({
    rule: f.RuleID,
    description: f.Description || f.RuleID,
    file: basename(f.File),
    line: f.StartLine || 0,
    secret: f.Secret,
  }));
}

/** Describe findings without their values. The ID changes if the rule, file or value changes. */
export function describe(findings) {
  if (findings.length === 0) return [];
  const key = approvalKey();
  return findings.map(({ rule, description, file, line, secret }) => ({
    id: createHmac('sha256', key).update(JSON.stringify([rule, file, secret])).digest('hex').slice(0, 24),
    type: description,
    file,
    line,
  }));
}

/** Without this laptop's key, nobody can use a finding's ID to guess its value. */
function approvalKey() {
  const path = join(dataDir(), 'approval-key');
  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const key = readFileSync(path, 'utf8');
  if (key.length !== 64) throw new Error(`${path} is not valid. Delete it and try again.`);
  return key;
}

/** Return a copy of a value with every given secret hidden, including inside objects and lists. */
export function hideSecrets(value, secrets) {
  if (typeof value === 'string') {
    return [...secrets].sort((x, y) => y.length - x.length)
      .reduce((result, secret) => result.replaceAll(secret, HIDDEN), value);
  }
  if (Array.isArray(value)) return value.map(item => hideSecrets(item, secrets));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hideSecrets(v, secrets)]));
  }
  return value;
}
