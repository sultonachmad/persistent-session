import { execSync } from 'child_process';

/**
 * Scan files for secrets using gitleaks.
 * @param {string} dir  Directory to scan (the save directory with summary.md, conversation.md, meta.json)
 * @returns {{ ok: boolean, findings?: Array<{type: string, file: string, line: number}>, error?: string }}
 */
export function scanForSecrets(dir) {
  // Check gitleaks is installed
  try {
    execSync('gitleaks version', { encoding: 'utf8', timeout: 5000 });
  } catch {
    return { ok: false, error: 'gitleaks is not installed. Install it before saving.' };
  }

  try {
    execSync(
      `gitleaks dir "${dir}" --no-git --report-format json --report-path /dev/stdout`,
      { encoding: 'utf8', timeout: 30_000 },
    );
    // Exit 0 = no leaks
    return { ok: true };
  } catch (e) {
    // Exit 1 = leaks found (output is JSON)
    const stdout = e.stdout || '';
    if (!stdout.trim()) {
      return { ok: false, error: `gitleaks failed: ${e.stderr || e.message}` };
    }
    try {
      const findings = JSON.parse(stdout);
      if (Array.isArray(findings) && findings.length > 0) {
        return {
          ok: false,
          findings: findings.map(f => ({
            type: f.Description || f.RuleID || 'unknown',
            file: f.File || '',
            line: f.StartLine || 0,
          })),
        };
      }
      // Parsed but empty = no leaks
      return { ok: true };
    } catch {
      return { ok: false, error: `gitleaks output could not be parsed: ${stdout.slice(0, 200)}` };
    }
  }
}
