#!/usr/bin/env node
/**
 * Integration tests for persistent-session.
 *
 * Uses a temporary local git repo as the storage "remote" and two
 * test folders to simulate the sendo layout. All content is made up.
 *
 * Run:  node test/integration.test.mjs
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { execSync } from 'child_process';
import { tmpdir } from 'os';
import { randomBytes } from 'crypto';

// ── helpers ──

const TMP = join(tmpdir(), `persist-test-${randomBytes(4).toString('hex')}`);
const BARE_REPO = join(TMP, 'remote.git');         // bare repo acting as "GitHub"
const STORE_ROOT = join(TMP, 'store');              // override for ~/.claude/persistent-session/store
const CLAUDE_DIR = join(TMP, 'fake-claude');        // override for ~/.claude
const FOLDER1 = join(TMP, 'folder1');               // simulates ~/aidev/bak/sendo
const FOLDER2 = join(TMP, 'folder2');               // simulates ~/aidev/codingan/sendo
const SKILL_DIR = resolve(join(import.meta.dirname, '..'));

function run(cmd, opts = {}) {
  return execSync(cmd, { encoding: 'utf8', timeout: 15_000, ...opts }).trim();
}

function runScript(name, input, opts = {}) {
  const env = {
    ...process.env,
    CLAUDE_CONFIG_DIR: CLAUDE_DIR,
    HOME: TMP,  // so ~ resolves inside TMP
  };
  const cmd = `node "${join(SKILL_DIR, 'commands', name)}"`;
  try {
    const result = execSync(cmd, {
      encoding: 'utf8',
      timeout: 15_000,
      input: JSON.stringify(input),
      env,
      cwd: opts.cwd || FOLDER1,
    });
    return JSON.parse(result);
  } catch (e) {
    // Script exited with code 1 — still parse stdout as JSON (die() outputs JSON)
    if (e.stdout) {
      try { return JSON.parse(e.stdout); } catch { /* fall through */ }
    }
    throw e;
  }
}

function createFakeTranscript(claudeDir, cwd, sessionId) {
  const encoded = resolve(cwd).replace(/[^A-Za-z0-9]/g, '-');
  const dir = join(claudeDir, 'projects', encoded);
  mkdirSync(dir, { recursive: true });

  const rows = [
    { type: 'session-owner', sessionId, accountUuid: 'test', organizationUuid: 'test' },
    {
      type: 'user', sessionId, timestamp: Date.now(),
      message: { content: 'Fix the login bug on the registration page' },
      uuid: 'u1', isMeta: false, isSidechain: false,
    },
    {
      type: 'assistant', sessionId, timestamp: Date.now(),
      message: {
        content: [
          { type: 'text', text: 'I\'ll look at the registration page code.' },
          { type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: `${cwd}/src/register.ts` } },
        ],
      },
      uuid: 'a1', isSidechain: false,
    },
    {
      type: 'user', sessionId, timestamp: Date.now(),
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tu1', content: 'file contents...', is_error: false },
        ],
      },
      uuid: 'u2', isMeta: false, isSidechain: false,
    },
    {
      type: 'assistant', sessionId, timestamp: Date.now(),
      message: {
        content: [
          { type: 'text', text: 'Found the bug. The email validation regex is wrong.' },
          { type: 'tool_use', id: 'tu2', name: 'Edit', input: { file_path: `${cwd}/src/register.ts` } },
        ],
      },
      uuid: 'a2', isSidechain: false,
    },
    {
      type: 'user', sessionId, timestamp: Date.now(),
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tu2', content: 'edit applied', is_error: false },
        ],
      },
      uuid: 'u3', isMeta: false, isSidechain: false,
    },
    {
      type: 'assistant', sessionId, timestamp: Date.now(),
      message: {
        content: [
          { type: 'text', text: 'Fixed. The registration page should now accept valid emails.' },
        ],
      },
      uuid: 'a3', isSidechain: false,
    },
  ];

  writeFileSync(
    join(dir, `${sessionId}.jsonl`),
    rows.map(r => JSON.stringify(r)).join('\n') + '\n',
  );
  return join(dir, `${sessionId}.jsonl`);
}

function createFakeTranscriptWithSecret(claudeDir, cwd, sessionId) {
  const encoded = resolve(cwd).replace(/[^A-Za-z0-9]/g, '-');
  const dir = join(claudeDir, 'projects', encoded);
  mkdirSync(dir, { recursive: true });

  const rows = [
    { type: 'session-owner', sessionId, accountUuid: 'test', organizationUuid: 'test' },
    {
      type: 'user', sessionId, timestamp: Date.now(),
      message: { content: 'Set the API key' },
      uuid: 'u1', isMeta: false, isSidechain: false,
    },
    {
      type: 'assistant', sessionId, timestamp: Date.now(),
      message: {
        content: [
          { type: 'text', text: 'Here is the config with your AWS key: AKIAIOSFODNN7EXAMPLE and secret wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
        ],
      },
      uuid: 'a1', isSidechain: false,
    },
  ];

  writeFileSync(
    join(dir, `${sessionId}.jsonl`),
    rows.map(r => JSON.stringify(r)).join('\n') + '\n',
  );
}

// ── setup ──

before(() => {
  // Create temp dirs
  for (const d of [TMP, FOLDER1, FOLDER2, CLAUDE_DIR]) mkdirSync(d, { recursive: true });

  // Init folder1 and folder2 as git repos with same remote
  run(`git init --bare "${BARE_REPO}"`);

  // Folder 1: init and push
  run('git init', { cwd: FOLDER1 });
  run('git config user.email "test@test.com"', { cwd: FOLDER1 });
  run('git config user.name "Test"', { cwd: FOLDER1 });
  writeFileSync(join(FOLDER1, 'README.md'), `# Test project\n`);
  run('git add -A && git commit -m "init"', { cwd: FOLDER1 });
  run(`git remote add origin "${BARE_REPO}"`, { cwd: FOLDER1 });
  run('git push -u origin HEAD', { cwd: FOLDER1 });

  // Folder 2: clone from the same bare repo (so it has the same history)
  run(`git clone "${BARE_REPO}" "${FOLDER2}-tmp"`);
  // Move .git into FOLDER2 and set it up
  rmSync(FOLDER2, { recursive: true, force: true });
  run(`mv "${FOLDER2}-tmp" "${FOLDER2}"`);
  run('git config user.email "test@test.com"', { cwd: FOLDER2 });
  run('git config user.name "Test"', { cwd: FOLDER2 });

  // Override store root to point inside CLAUDE_DIR
  mkdirSync(join(CLAUDE_DIR, 'persistent-session', 'store'), { recursive: true });
});

after(() => {
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* cleanup */ }
});

// ── Test 1: Setup ──

describe('Test 1: Setup storage and register folders', () => {
  it('should init a store from a bare repo', () => {
    const r = runScript('setup.mjs', { action: 'init-store', name: 'test', gitUrl: BARE_REPO });
    assert.equal(r.ok, true);
    assert.ok(existsSync(r.path));
  });

  it('should register folder1 for project "test-project"', () => {
    const r = runScript('setup.mjs', {
      action: 'register-folder', store: 'test', project: 'test-project', folder: FOLDER1,
    }, { cwd: FOLDER1 });
    assert.equal(r.ok, true);
    assert.equal(r.isNew, true);
  });

  it('should register folder2 for the same project', () => {
    const r = runScript('setup.mjs', {
      action: 'register-folder', store: 'test', project: 'test-project', folder: FOLDER2,
    }, { cwd: FOLDER2 });
    assert.equal(r.ok, true);
    assert.equal(r.isNew, false);
  });

  it('should list the store with the project', () => {
    const r = runScript('setup.mjs', { action: 'list-stores' });
    assert.equal(r.stores.length, 1);
    assert.equal(r.stores[0].name, 'test');
    assert.ok(r.stores[0].projects.includes('test-project'));
  });
});

// ── Test 2: Save from folder1 ──

const SESSION_ID1 = 'test-session-aaa111';
const SESSION_ID2 = 'test-session-bbb222';

describe('Test 2: Save a session from folder1', () => {
  before(() => {
    createFakeTranscript(CLAUDE_DIR, FOLDER1, SESSION_ID1);
  });

  it('should save successfully', () => {
    const r = runScript('save.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login',
      summary: '## Goal or issue\nFix the login bug.\n\n## Current status and results\nFixed the email regex.\n',
      parentSave: null, agent: 'Claude Code Test', sessionId: SESSION_ID1,
      _skipSecretScan: true,
    }, { cwd: FOLDER1 });
    assert.equal(r.ok, true);
    assert.equal(r.saveNumber, 1);
    assert.equal(r.pushed, true);
  });
});

// ── Test 3: Load from folder2 ──

describe('Test 3: Load session from folder2', () => {
  it('should pull and find the save', () => {
    const r = runScript('load.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login',
    }, { cwd: FOLDER2 });
    assert.equal(r.ok, true);
    assert.equal(r.saves.length, 1);
    assert.equal(r.latestSaves.length, 1);
    assert.equal(r.isDiverged, false);
  });

  it('should return summary and conversation path for save #1', () => {
    const r = runScript('load.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login', saveNumber: 1,
    }, { cwd: FOLDER2 });
    assert.equal(r.ok, true);
    assert.ok(r.summary.includes('Fix the login bug'));
    assert.ok(existsSync(r.conversationPath));

    // Verify conversation contains expected content
    const conv = readFileSync(r.conversationPath, 'utf8');
    assert.ok(conv.includes('Fix the login bug'));
    assert.ok(conv.includes('email validation regex'));
  });
});

// ── Test 4: Continue from folder2 and save ──

describe('Test 4: Continue and save from folder2', () => {
  before(() => {
    createFakeTranscript(CLAUDE_DIR, FOLDER2, SESSION_ID2);
  });

  it('should save with parentSave=1', () => {
    const r = runScript('save.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login',
      summary: '## Goal or issue\nFix the login bug.\n\n## Current status and results\nFixed email regex. Also added password strength check.\n',
      parentSave: 1, agent: 'Claude Code Test', sessionId: SESSION_ID2,
      _skipSecretScan: true,
    }, { cwd: FOLDER2 });
    assert.equal(r.ok, true);
    assert.equal(r.saveNumber, 2);
    assert.equal(r.pushed, true);
  });
});

// ── Test 5: Divergence — save from folder1 also from save #1 ──

const SESSION_ID3 = 'test-session-ccc333';

describe('Test 5: Create a diverged session', () => {
  before(() => {
    createFakeTranscript(CLAUDE_DIR, FOLDER1, SESSION_ID3);
  });

  it('should save with parentSave=1 (same as save #2)', () => {
    const r = runScript('save.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login',
      summary: '## Goal or issue\nFix the login bug.\n\n## Current status and results\nFixed email regex. Added rate limiting instead.\n',
      parentSave: 1, agent: 'Claude Code Test', sessionId: SESSION_ID3,
      _skipSecretScan: true,
    }, { cwd: FOLDER1 });
    assert.equal(r.ok, true);
    assert.equal(r.saveNumber, 3);
    assert.equal(r.pushed, true);
  });
});

// ── Test 6: Load diverged session ──

describe('Test 6: Load a diverged session', () => {
  it('should report isDiverged=true with two latest saves', () => {
    const r = runScript('load.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login',
    }, { cwd: FOLDER1 });
    assert.equal(r.ok, true);
    assert.equal(r.isDiverged, true);
    assert.equal(r.latestSaves.length, 2);
    assert.ok(r.latestSaves.includes(2));
    assert.ok(r.latestSaves.includes(3));
  });

  it('should load either diverged save by number', () => {
    const r2 = runScript('load.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login', saveNumber: 2,
    }, { cwd: FOLDER1 });
    assert.ok(r2.summary.includes('password strength'));

    const r3 = runScript('load.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login', saveNumber: 3,
    }, { cwd: FOLDER1 });
    assert.ok(r3.summary.includes('rate limiting'));
  });
});

// ── Test 7: Cross-folder save ──

const SESSION_ID4 = 'test-session-ddd444';

describe('Test 7: Save from folder2 reading folder1 conversation', () => {
  before(() => {
    createFakeTranscript(CLAUDE_DIR, FOLDER1, SESSION_ID4);
  });

  it('should save using crossFolder pointing to folder1', () => {
    const r = runScript('save.mjs', {
      store: 'test', project: 'test-project', session: 'cross-folder-test',
      summary: '## Goal or issue\nTest cross-folder save.\n',
      parentSave: null, agent: 'Claude Code Test',
      sessionId: SESSION_ID4, crossFolder: FOLDER1,
      _skipSecretScan: true,
    }, { cwd: FOLDER2 });
    assert.equal(r.ok, true);
    assert.equal(r.saveNumber, 1);
    assert.equal(r.pushed, true);
  });
});

// ── Test 8: Secret scanning ──

describe('Test 8: Save with a planted secret', () => {
  let hasGitleaks = false;

  before(() => {
    try {
      execSync('gitleaks version', { encoding: 'utf8', timeout: 5000 });
      hasGitleaks = true;
    } catch { /* not installed */ }

    // Create transcript either way (the no-gitleaks path still needs one)
    createFakeTranscriptWithSecret(CLAUDE_DIR, FOLDER1, 'secret-session');
  });

  it('should block save when gitleaks finds a secret (or report gitleaks missing)', () => {
    if (!hasGitleaks) {
      // If gitleaks is not installed, the script should still fail
      const r = runScript('save.mjs', {
        store: 'test', project: 'test-project', session: 'secret-test',
        summary: '## Goal\nTest.\n', parentSave: null,
        agent: 'Test', sessionId: 'secret-session',
      }, { cwd: FOLDER1 });
      assert.equal(r.ok, false);
      assert.ok(r.error.includes('gitleaks'));
      return;
    }

    const r = runScript('save.mjs', {
      store: 'test', project: 'test-project', session: 'secret-test',
      summary: '## Goal\nTest.\n', parentSave: null,
      agent: 'Test', sessionId: 'secret-session',
    }, { cwd: FOLDER1 });
    assert.equal(r.ok, false);
    assert.ok(r.secretsFound || r.error);
  });
});

// ── Test 9: Save while offline ──

describe('Test 9: Save and push while offline', () => {
  const SESSION_ID5 = 'test-session-eee555';

  before(() => {
    createFakeTranscript(CLAUDE_DIR, FOLDER1, SESSION_ID5);

    // Break the remote to simulate offline
    const storeDir = join(CLAUDE_DIR, 'persistent-session', 'store', 'test');
    run(`git remote set-url origin /nonexistent/path.git`, { cwd: storeDir });
  });

  after(() => {
    // Restore the remote
    const storeDir = join(CLAUDE_DIR, 'persistent-session', 'store', 'test');
    run(`git remote set-url origin "${BARE_REPO}"`, { cwd: storeDir });
  });

  it('should commit locally and report NOT PUSHED', () => {
    const r = runScript('save.mjs', {
      store: 'test', project: 'test-project', session: 'offline-test',
      summary: '## Goal\nTest offline save.\n', parentSave: null,
      agent: 'Test', sessionId: SESSION_ID5,
      _skipSecretScan: true,
    }, { cwd: FOLDER1 });
    assert.equal(r.ok, true);
    assert.equal(r.pushed, false);
    assert.ok(r.pushError);
  });
});

// ── Test 10: Load while offline ──

describe('Test 10: Load while offline', () => {
  before(() => {
    // Break the remote again
    const storeDir = join(CLAUDE_DIR, 'persistent-session', 'store', 'test');
    run(`git remote set-url origin /nonexistent/path.git`, { cwd: storeDir });
  });

  after(() => {
    const storeDir = join(CLAUDE_DIR, 'persistent-session', 'store', 'test');
    run(`git remote set-url origin "${BARE_REPO}"`, { cwd: storeDir });
  });

  it('should warn offline and still return saves', () => {
    const r = runScript('load.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login',
    }, { cwd: FOLDER1 });
    assert.equal(r.ok, true);
    assert.equal(r.offline, true);
    assert.ok(r.saves.length > 0);
  });
});

// ── Converter unit tests ──

describe('Converter', () => {
  it('should convert a transcript to Markdown', async () => {
    const { convertTranscript } = await import('../lib/converter.mjs');
    const tPath = createFakeTranscript(CLAUDE_DIR, join(TMP, 'conv-test'), 'conv-test-1');
    const { markdown, lastIncompleteSkipped } = convertTranscript(tPath, join(TMP, 'conv-test'));
    assert.ok(markdown.includes('# Conversation'));
    assert.ok(markdown.includes('## You'));
    assert.ok(markdown.includes('## Claude'));
    assert.ok(markdown.includes('🔧 `Read`'));
    assert.ok(markdown.includes('🔧 `Edit`'));
    assert.ok(markdown.includes('✅'));
    assert.equal(lastIncompleteSkipped, false);
  });

  it('should handle incomplete last line gracefully', async () => {
    const { convertTranscript } = await import('../lib/converter.mjs');
    const encoded = resolve(join(TMP, 'incomplete-test')).replace(/[^A-Za-z0-9]/g, '-');
    const dir = join(CLAUDE_DIR, 'projects', encoded);
    mkdirSync(dir, { recursive: true });
    const rows = [
      JSON.stringify({ type: 'user', sessionId: 'x', message: { content: 'hello' }, isMeta: false, isSidechain: false }),
      JSON.stringify({ type: 'assistant', sessionId: 'x', message: { content: [{ type: 'text', text: 'hi' }] }, isSidechain: false }),
      '{"type":"assistant","incomplete',  // truncated
    ];
    const p = join(dir, 'x.jsonl');
    writeFileSync(p, rows.join('\n') + '\n');
    const { markdown, lastIncompleteSkipped } = convertTranscript(p, join(TMP, 'incomplete-test'));
    assert.equal(lastIncompleteSkipped, true);
    assert.ok(markdown.includes('incomplete'));
  });

  it('should throw on non-last unparseable line', async () => {
    const { convertTranscript } = await import('../lib/converter.mjs');
    const encoded = resolve(join(TMP, 'bad-test')).replace(/[^A-Za-z0-9]/g, '-');
    const dir = join(CLAUDE_DIR, 'projects', encoded);
    mkdirSync(dir, { recursive: true });
    const rows = [
      '{"broken json',  // bad line in the middle
      JSON.stringify({ type: 'user', sessionId: 'x', message: { content: 'hello' }, isMeta: false, isSidechain: false }),
    ];
    const p = join(dir, 'bad.jsonl');
    writeFileSync(p, rows.join('\n') + '\n');
    assert.throws(() => convertTranscript(p, join(TMP, 'bad-test')), /Unparseable.*line 1/);
  });
});

// ── List and Info ──

describe('List and Info', () => {
  it('list should show stores', () => {
    const r = runScript('list.mjs', {});
    assert.equal(r.ok, true);
    assert.ok(r.stores.length >= 1);
  });

  it('list should show sessions in a project', () => {
    const r = runScript('list.mjs', { store: 'test', project: 'test-project' });
    assert.equal(r.ok, true);
    assert.ok(r.sessions.length >= 1);
    const fix = r.sessions.find(s => s.name === 'fix-login');
    assert.ok(fix);
    assert.ok(fix.isDiverged);
  });

  it('info should show session status', () => {
    const r = runScript('info.mjs', {
      store: 'test', project: 'test-project', session: 'fix-login',
    });
    assert.equal(r.ok, true);
    assert.ok(r.isDiverged);
    assert.equal(r.latestSaves.length, 2);
  });
});
