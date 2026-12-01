import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { delimiter, dirname, join } from 'node:path';
import { claudeRow, createWorld, fakeToken, git, userRow } from './helpers.mjs';

describe('secret scan (uses the real gitleaks)', () => {
  let world; let laptop; let folder;
  const commits = () => git(laptop.store, 'rev-list', '--all', '--count');
  const everything = () => git(laptop.store, 'log', '--all', '-p');
  before(async () => {
    execFileSync('gitleaks', ['version'], { stdio: 'pipe' }); // Fail, never skip, if it's missing.
    world = createWorld();
    laptop = world.laptop('a');
    folder = laptop.folders[0];
    await laptop.setup();
    laptop.transcript(folder, 'clean', [userRow('hello'), claudeRow('hi')]);
  });
  after(() => world.cleanup());

  function assertNothingSaved(result, count, token) {
    assert.equal(result.ok, false, result.raw);
    assert.equal(result.code, 1);
    assert.equal(commits(), count);
    assert.equal(git(laptop.store, 'status', '--porcelain'), '');
    const staging = join(laptop.config, 'persistent-session', 'staging');
    assert.deepEqual(existsSync(staging) ? readdirSync(staging) : [], []);
    if (token) assert.ok(!result.raw.includes(token), 'the secret value must not be shown');
  }

  it('saves clean content', async () => {
    const result = await laptop.save('clean', { session: 'clean' });
    assert.equal(result.ok, true, result.raw);
    assert.equal(result.pushed, true);
  });

  it('blocks a secret in the conversation, even with a gitleaks:allow comment', async () => {
    for (const suffix of ['', ' gitleaks:allow']) {
      const token = fakeToken();
      const count = commits();
      laptop.transcript(folder, 'leak', [userRow('hello'), claudeRow(`token ${token}${suffix}`)]);
      const result = await laptop.save('leak');
      assertNothingSaved(result, count, token);
      assert.equal(result.secretsFound[0].file, 'conversation.md');
      assert.ok(result.secretsFound[0].line > 0);
    }
  });

  it('blocks a secret in the summary', async () => {
    const token = fakeToken();
    const count = commits();
    const result = await laptop.save('clean', { summary: `token ${token}` });
    assertNothingSaved(result, count, token);
    assert.equal(result.secretsFound[0].file, 'summary.md');
  });

  it('ignores settings that could turn off the scan', async () => {
    const token = fakeToken();
    const count = commits();
    const config = join(world.root, 'allow-all.toml');
    writeFileSync(config, 'title = "none"\n');
    writeFileSync(join(folder, '.gitleaksignore'), 'summary.md:github-pat:1\n');
    const result = await laptop.save('clean', { summary: `token ${token}`, _skipSecretScan: true },
      { env: { GITLEAKS_CONFIG: config, GITLEAKS_CONFIG_TOML: 'title = "none"' } });
    assertNothingSaved(result, count, token);
    assert.ok(result.secretsFound);
  });

  it('hides a secret everywhere, then scans again', async () => {
    const token = fakeToken();
    laptop.transcript(folder, 'hide', [userRow(`mine ${token}`), claudeRow(`again ${token}`)]);
    const input = { session: 'hidden', summary: `summary ${token}` };
    const blocked = await laptop.save('hide', input);
    const hide = blocked.secretsFound.map(f => f.id);
    const result = await laptop.save('hide', { ...input, resolutions: { hide } });
    assert.equal(result.ok, true, result.raw);
    assert.ok(!everything().includes(token));
    const saved = readFileSync(join(laptop.store, 'projects/demo/sessions/hidden', result.saveId, 'conversation.md'), 'utf8');
    assert.match(saved, /mine \[HIDDEN\]/);
  });

  it('only allows the exact false alarm that was approved', async () => {
    const token = fakeToken();
    const other = fakeToken();
    const first = await laptop.save('clean', { summary: `token ${token}` });
    const allow = first.secretsFound.map(f => f.id);
    const count = commits();
    const changed = await laptop.save('clean', { summary: `token ${other}`, resolutions: { allow } });
    assertNothingSaved(changed, count, other);
    const approved = await laptop.save('clean', { session: 'approved', summary: `token ${token}`, resolutions: { allow } });
    assert.equal(approved.ok, true, approved.raw);
  });

  it('stops if gitleaks is missing, fails or returns something unexpected', async () => {
    const gitDir = dirname(execFileSync('which', ['git'], { encoding: 'utf8' }).trim());
    const fakes = {
      missing: null,
      'old or broken': '#!/bin/sh\nexit 126\n',
      'no report': '#!/bin/sh\nexit 0\n',
      'not JSON': '#!/bin/sh\necho oops\nexit 77\n',
      'leak code without leaks': '#!/bin/sh\necho "[]"\nexit 77\n',
    };
    for (const [name, script] of Object.entries(fakes)) {
      const bin = join(world.root, `bin-${name.replaceAll(' ', '-')}`);
      mkdirSync(bin);
      if (script) {
        writeFileSync(join(bin, 'gitleaks'), script);
        chmodSync(join(bin, 'gitleaks'), 0o755);
      }
      const count = commits();
      const PATH = script ? [bin, gitDir].join(delimiter) : gitDir;
      const result = await laptop.save('clean', {}, { env: { PATH } });
      assertNothingSaved(result, count);
      assert.match(result.error, /gitleaks/, name);
    }
  });
});
