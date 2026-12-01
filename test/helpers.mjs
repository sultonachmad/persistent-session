import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const STORE = 'test-store';
export const PROJECT = 'demo';
export const EMAIL = 'private@example.com';

export function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
}

/** A token that gitleaks detects, generated so that no token is stored in this repo. */
export function fakeToken() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return 'ghp' + '_' + Array.from({ length: 36 }, () => chars[randomInt(chars.length)]).join('');
}

export const userRow = (text, extra = {}) => ({
  type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { content: text }, ...extra,
});
export const claudeRow = (content, extra = {}) => ({
  type: 'assistant', timestamp: '2026-01-01T00:01:00.000Z', version: '9.9.9',
  message: { content: typeof content === 'string' ? [{ type: 'text', text: content }] : content },
  ...extra,
});

/** A temporary world: one bare remote, and any number of laptops. */
export function createWorld() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'persist-test-')));
  const remote = join(root, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  return {
    root,
    remote,
    laptop: name => createLaptop(root, remote, name),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function createLaptop(root, remote, name) {
  const home = join(root, name);
  const config = join(home, '.claude');
  const folders = [join(home, 'one'), join(home, 'two')];
  for (const dir of [config, ...folders]) mkdirSync(dir, { recursive: true });
  // This stands in for a global work email, which must never be used in a store.
  writeFileSync(join(home, '.gitconfig'), '[user]\n name = Work\n email = work@corp.example\n');
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: config, GIT_CONFIG_NOSYSTEM: '1' };
  delete env.XDG_CONFIG_HOME;
  delete env.CLAUDE_CODE_SESSION_ID; // Set when Claude runs the tests.

  const call = (script, input, options = {}) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(SKILL_DIR, 'commands', `${script}.mjs`)], {
      cwd: options.cwd || folders[0], env: { ...env, ...options.env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', code => {
      try { resolve({ ...JSON.parse(stdout), code, raw: stdout + stderr }); }
      catch { reject(new Error(`${script}: exit ${code}, not JSON: ${stdout}${stderr}`)); }
    });
    child.stdin.end(JSON.stringify(input));
  });

  const store = join(config, 'persistent-session', 'store', STORE);
  const transcript = (folder, id, rows) => {
    const dir = join(config, 'projects', folder.replace(/[^A-Za-z0-9]/g, '-'));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${id}.jsonl`);
    const lines = rows.map(r => (typeof r === 'string' ? r : JSON.stringify({ cwd: folder, ...r })));
    writeFileSync(file, lines.join('\n') + '\n');
    return file;
  };
  const init = (extra = {}) => call('setup', {
    action: 'init-store', name: STORE, gitUrl: remote, userName: 'Me', userEmail: EMAIL, ...extra,
  });
  const register = (folder, extra = {}) => call('setup', {
    action: 'register-folder', store: STORE, project: PROJECT, folder, ...extra,
  });
  return {
    home, config, folders, store, env, call, transcript, init, register,
    setup: async () => {
      const results = [await init(), await register(folders[0]), await register(folders[1])];
      const failed = results.find(r => !r.ok);
      if (failed) throw new Error(`setup failed: ${failed.raw}`);
    },
    save: (conversationId, extra = {}, options = {}) => call('save', {
      store: STORE, project: PROJECT, session: 'idea', summary: '## Goal or issue\nMade up.\n',
      parents: [], conversationId, ...extra,
    }, options),
    load: (extra = {}) => call('load', { store: STORE, project: PROJECT, session: 'idea', ...extra }),
    breakRemote: () => git(store, 'remote', 'set-url', 'origin', join(root, 'missing.git')),
    fixRemote: () => git(store, 'remote', 'set-url', 'origin', remote),
  };
}
