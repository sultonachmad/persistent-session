import { execSync } from 'child_process';
import { existsSync } from 'fs';

function run(cmd, opts = {}) {
  return execSync(cmd, { encoding: 'utf8', timeout: 30_000, ...opts }).trim();
}

/** Clone a repo. Returns true on success. */
export function clone(url, dest) {
  run(`git clone "${url}" "${dest}"`);
  return true;
}

/** Pull with rebase in a repo directory. Returns {ok, offline, error}. */
export function pull(repoDir) {
  try {
    run('git pull --rebase --autostash', { cwd: repoDir });
    return { ok: true };
  } catch (e) {
    const msg = e.stderr || e.message || '';
    if (msg.includes('Could not resolve host') ||
        msg.includes('Connection refused') ||
        msg.includes('Network is unreachable') ||
        msg.includes('unable to access') ||
        msg.includes('does not appear to be a git repository') ||
        msg.includes('Could not read from remote')) {
      return { ok: false, offline: true, error: msg };
    }
    return { ok: false, offline: false, error: msg };
  }
}

/** Stage, commit, and push new files. Returns {ok, pushed, error}. */
export function commitAndPush(repoDir, message) {
  try {
    run('git add -A', { cwd: repoDir });

    // Check if there's anything to commit
    const status = run('git status --porcelain', { cwd: repoDir });
    if (!status) return { ok: true, pushed: true, nothingToCommit: true };

    run(`git commit -m "${message.replace(/"/g, '\\"')}"`, { cwd: repoDir });
  } catch (e) {
    return { ok: false, pushed: false, error: `Commit failed: ${e.message}` };
  }

  try {
    run('git push', { cwd: repoDir });
    return { ok: true, pushed: true };
  } catch (e) {
    const msg = e.stderr || e.message || '';
    if (msg.includes('Could not resolve host') ||
        msg.includes('Connection refused') ||
        msg.includes('Network is unreachable') ||
        msg.includes('unable to access')) {
      return { ok: true, pushed: false, error: 'Offline — committed locally but NOT PUSHED.' };
    }
    // Non-fast-forward: pull and retry once
    if (msg.includes('non-fast-forward') || msg.includes('fetch first')) {
      try {
        run('git pull --rebase --autostash', { cwd: repoDir });
        run('git push', { cwd: repoDir });
        return { ok: true, pushed: true };
      } catch (e2) {
        return { ok: true, pushed: false, error: `Push failed after pull: ${e2.message}` };
      }
    }
    return { ok: true, pushed: false, error: `Push failed: ${msg}` };
  }
}

/** Get git state for a working directory. Returns null if not a git repo. */
export function getGitState(cwd) {
  try {
    run('git rev-parse --git-dir', { cwd });
  } catch {
    return null;
  }

  try {
    const branch = run('git branch --show-current', { cwd }) || null;
    const commit = run('git rev-parse --short HEAD', { cwd }).slice(0, 12) || null;
    const status = run('git status --porcelain', { cwd });
    const dirty = status.length > 0;
    let remote = null;
    try {
      remote = run('git remote get-url origin', { cwd });
    } catch { /* no remote */ }

    return { branch, commit, dirty, remote };
  } catch {
    return null;
  }
}

/** Check if a directory is a git repo. */
export function isGitRepo(dir) {
  try {
    run('git rev-parse --git-dir', { cwd: dir });
    return true;
  } catch {
    return false;
  }
}
