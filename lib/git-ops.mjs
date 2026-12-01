import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const LOCAL_TIMEOUT = 30_000;
const NETWORK_TIMEOUT = 60_000;
const PUSH_ATTEMPTS = 3;
// These could point git at another repo, or replace the name and email chosen for a store.
const IGNORED_ENV = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE',
  'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL',
];

/** Run git without a shell, so names and URLs are never run as commands. */
function git(cwd, args, { timeout = LOCAL_TIMEOUT, extraEnv = {} } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', LC_ALL: 'C' };
  for (const key of IGNORED_ENV) delete env[key];
  return execFileSync('git', args, {
    cwd, env: { ...env, ...extraEnv }, timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
  }).trim();
}

function attempt(cwd, args) {
  try { return git(cwd, args); } catch { return null; }
}

const hideUrlLogin = value => value.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s@]*@/gi, '$1');

function reason(error) {
  if (error.code === 'ETIMEDOUT') return 'git took too long to respond.';
  return hideUrlLogin(String(error.stderr || error.message).trim()).slice(0, 500);
}

export function clone(url, dest) {
  try {
    // Check the files before writing any of them.
    git(undefined, ['clone', '-q', '--no-checkout', '-c', 'core.symlinks=false', '--', url, dest], { timeout: NETWORK_TIMEOUT });
  } catch (error) {
    throw new Error(`The storage repo could not be cloned: ${reason(error)}`);
  }
  if (!commitExists(dest, 'HEAD')) return;
  requireRegularFiles(dest, 'HEAD');
  git(dest, ['reset', '-q', '--hard', 'HEAD']); // This is a new clone, so there's nothing to lose.
}

export function setIdentity(repo, userName, userEmail) {
  git(repo, ['config', '--local', 'user.name', userName]);
  git(repo, ['config', '--local', 'user.email', userEmail]);
}

export function requireIdentity(repo) {
  for (const key of ['user.name', 'user.email']) {
    if (!attempt(repo, ['config', '--local', '--get', key])) {
      throw new Error(`This store has no ${key} of its own. Choose one with the set-identity action before saving.`);
    }
  }
}

/** Variables that make commits use the store's own name and email, whatever the other git settings are. */
function identityEnv(repo) {
  requireIdentity(repo);
  const [userName, userEmail] = ['user.name', 'user.email']
    .map(key => git(repo, ['config', '--local', '--get', key]));
  return {
    GIT_AUTHOR_NAME: userName, GIT_AUTHOR_EMAIL: userEmail,
    GIT_COMMITTER_NAME: userName, GIT_COMMITTER_EMAIL: userEmail,
  };
}

/** Stop if a commit contains symbolic links or submodules, which could lead outside the store. */
function requireRegularFiles(repo, ref) {
  const unsafe = git(repo, ['ls-tree', '-r', '-z', ref]).split('\0').filter(Boolean)
    .find(entry => !entry.startsWith('100'));
  if (unsafe) {
    throw new Error('The storage repo contains a symbolic link or submodule, which isn\'t allowed: '
      + `${unsafe.split('\t')[1]}. The update was not used. Check who can change this repo.`);
  }
}

/** Commit only the given paths. If that fails, unstage them. */
export function commitPaths(repo, paths, message) {
  const extraEnv = identityEnv(repo);
  try {
    // Commit exactly these files, even if a global ignore rule matches them.
    git(repo, ['add', '-f', '--', ...paths]);
    if (!git(repo, ['status', '--porcelain', '--', ...paths])) return;
    git(repo, ['commit', '-q', '-m', message, '--', ...paths], { extraEnv });
  } catch (error) {
    if (commitExists(repo, 'HEAD')) attempt(repo, ['reset', '-q', '--', ...paths]);
    else attempt(repo, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...paths]);
    throw new Error(`The files could not be committed: ${reason(error)}`);
  }
}

const currentBranch = repo => git(repo, ['symbolic-ref', '--short', 'HEAD']);
const commitExists = (repo, ref) => attempt(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null;

/** Number of commits that aren't on the remote, as of the last update. */
export function unpushedCount(repo) {
  if (!commitExists(repo, 'HEAD')) return 0;
  const remote = `refs/remotes/origin/${currentBranch(repo)}`;
  return Number(git(repo, ['rev-list', '--count', commitExists(repo, remote) ? `${remote}..HEAD` : 'HEAD']));
}

/** Stop if someone needs to look at the store before it's safe to continue. */
export function requireCleanStore(repo) {
  const unfinished = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD']
    .some(item => existsSync(resolve(repo, '.git', item)));
  if (unfinished) {
    throw new Error(`The store has an unfinished git operation. Back up ${repo}, then finish or cancel it.`);
  }
  const changes = git(repo, ['status', '--porcelain', '--untracked-files=all'])
    .split('\n').filter(line => line && !/(^|[\s/])\.DS_Store$/.test(line));
  if (changes.length) {
    throw new Error(`The store has uncommitted changes, so nothing was changed. Check ${repo}:\n${changes.slice(0, 10).join('\n')}`);
  }
}

/**
 * Get new saves and put any unpushed ones on top.
 * Returns { synced: false } if the remote can't be read, and throws if the store needs attention.
 */
export function sync(repo) {
  requireCleanStore(repo);
  try {
    git(repo, ['fetch', '-q', 'origin'], { timeout: NETWORK_TIMEOUT });
  } catch (error) {
    return { synced: false, syncError: reason(error) };
  }
  const remote = `refs/remotes/origin/${currentBranch(repo)}`;
  if (!commitExists(repo, remote)) return { synced: true };
  requireRegularFiles(repo, remote);
  if (!commitExists(repo, 'HEAD')) {
    git(repo, ['reset', '-q', '--hard', remote]); // Nothing to lose: no commits, and the store is clean.
    return { synced: true };
  }
  const extraEnv = identityEnv(repo); // A rebase creates commits too.
  try {
    git(repo, ['rebase', '-q', remote], { extraEnv });
  } catch (error) {
    attempt(repo, ['rebase', '--abort']);
    throw new Error(`New saves could not be added because of a git conflict or error. The update was cancelled, `
      + `and your unpushed saves are still in ${repo}. ${reason(error)}`);
  }
  return { synced: true };
}

/** Push without ever forcing, then check that nothing is left to push. */
export function push(repo) {
  let pushError;
  for (let i = 0; i < PUSH_ATTEMPTS; i += 1) {
    try {
      const update = sync(repo);
      if (!update.synced) return { pushed: false, pushError: update.syncError };
      if (unpushedCount(repo) === 0) return { pushed: true };
      const branch = currentBranch(repo);
      git(repo, ['push', '-q', '-u', 'origin', `HEAD:refs/heads/${branch}`], { timeout: NETWORK_TIMEOUT });
      if (unpushedCount(repo) === 0) return { pushed: true };
      pushError = 'Some saves are still not pushed.';
    } catch (error) {
      pushError = error.stderr === undefined ? error.message : reason(error);
    }
  }
  return { pushed: false, pushError };
}

/** The git state of a project folder, or null if it doesn't use git. */
export function getGitState(cwd) {
  if (attempt(cwd, ['rev-parse', '--git-dir']) === null) return null;
  const remote = attempt(cwd, ['remote', 'get-url', 'origin']);
  const status = attempt(cwd, ['status', '--porcelain']);
  return {
    branch: attempt(cwd, ['branch', '--show-current']) || null,
    commit: attempt(cwd, ['rev-parse', '--short=12', 'HEAD']),
    dirty: status === null ? null : status !== '',
    remote: remote ? hideUrlLogin(remote) : null,
  };
}

/** How a folder's git state differs from the state in a save. */
export function compareGitState(saved, current) {
  if (!saved && !current) return [];
  if (!saved || !current) return [saved ? 'this folder does not use git' : 'the saved folder did not use git'];
  const differences = ['remote', 'branch', 'commit'].filter(key => saved[key] !== current[key])
    .map(key => `${key}: saved ${saved[key] || 'none'}, here ${current[key] || 'none'}`);
  if (saved.dirty) differences.push('the saved folder had uncommitted changes, which are not in the save');
  if (current.dirty) differences.push('this folder has uncommitted changes');
  return differences;
}
