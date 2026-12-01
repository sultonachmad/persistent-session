import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMAIL, PROJECT, SKILL_DIR, STORE, claudeRow, createWorld, git, userRow } from './helpers.mjs';

let world; let a;
beforeEach(() => { world = createWorld(); a = world.laptop('a'); });
afterEach(() => world.cleanup());

const talk = text => [userRow(`question ${text}`), claudeRow(`answer ${text}`)];
const remoteLog = format => git(world.remote, 'log', '--all', `--format=${format}`);

/** Change the remote directly, as someone else with access to it could. */
function commitToRemote(change) {
  const dir = join(world.root, `clone-${Math.random().toString(36).slice(2)}`);
  git(world.root, 'clone', '-q', world.remote, dir);
  change(dir);
  git(dir, 'add', '-f', '.');
  git(dir, '-c', 'user.name=Other', '-c', `user.email=${EMAIL}`, 'commit', '-qm', 'other');
  git(dir, 'push', '-q', 'origin', 'HEAD');
}

function assertOk(result) {
  assert.equal(result.ok, true, result.raw);
  return result;
}

describe('setup', () => {
  it('uses the chosen email in every commit, not the global one', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    assertOk(await a.save('c1'));
    assert.deepEqual([...new Set(remoteLog('%ae%n%ce').split('\n'))], [EMAIL]);
    assert.match(readFileSync(join(a.home, '.gitconfig'), 'utf8'), /work@corp\.example/);
  });

  it('needs a commit name and email, and leaves nothing behind without them', async () => {
    assert.equal((await a.init({ userEmail: undefined })).ok, false);
    assert.equal((await a.init({ userEmail: 'not-an-email' })).ok, false);
    assert.equal(existsSync(a.store), false);
  });

  it('will not save to a store that has no email of its own', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    git(a.store, 'config', '--local', '--unset', 'user.email');
    assert.match((await a.save('c1')).error, /set-identity/);
    assertOk(await a.call('setup', {
      action: 'set-identity', store: STORE, userName: 'Me', userEmail: EMAIL,
    }));
    assertOk(await a.save('c1'));
  });

  it('keeps the existing .gitignore, and keeps folder paths out of the store', async () => {
    commitToRemote(dir => writeFileSync(join(dir, '.gitignore'), '*.log'));
    await a.setup();
    assert.match(readFileSync(join(a.store, '.gitignore'), 'utf8'), /^\*\.log\n/);
    assert.ok(!git(world.remote, 'log', '--all', '-p').includes(a.folders[0]));
    assert.equal(git(a.store, 'status', '--porcelain', '--ignored'), '');
  });

  it('finds the project from a subfolder, and never links a folder to two projects', async () => {
    await a.setup();
    const sub = join(a.folders[0], 'src');
    mkdirSync(sub);
    const found = await a.call('setup', { action: 'resolve', folder: sub });
    assert.deepEqual(found.registered, { store: STORE, project: PROJECT, folder: a.folders[0] });
    const none = await a.call('setup', { action: 'resolve', folder: a.home });
    assert.equal(none.registered, null);
    assert.match((await a.register(a.folders[0], { project: 'other' })).error, /already registered/);
  });

  it('asks before linking a folder with a different git remote, and hides passwords', async () => {
    assertOk(await a.init());
    a.folders.forEach((folder, i) => {
      git(folder, 'init', '-q');
      git(folder, 'remote', 'add', 'origin', `https://me:hunter2@example.com/repo${i}.git`);
    });
    const first = assertOk(await a.register(a.folders[0]));
    assert.equal(first.gitRemote, 'https://example.com/repo0.git');
    const second = await a.register(a.folders[1]);
    assert.equal(second.needsConfirmation, true);
    assert.ok(!second.raw.includes('hunter2'));
    assertOk(await a.register(a.folders[1], { confirmRemoteMismatch: true }));
  });

  it('rejects unsafe names and URLs containing a password', async () => {
    assert.equal((await a.init({ name: '../escape' })).ok, false);
    const url = await a.init({ gitUrl: 'https://me:hunter2@example.com/x.git' });
    assert.equal(url.ok, false);
    assert.ok(!url.raw.includes('hunter2'));
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    const marker = join(world.root, 'injected');
    for (const session of ['../x', 'A', `x$(touch ${marker})`, '']) {
      assert.equal((await a.save('c1', { session })).ok, false);
    }
    assert.equal((await a.load({ saveId: '../../..' })).ok, false);
    assert.equal(existsSync(marker), false);
  });
});

describe('save and load', () => {
  it('continues in another folder, with all earlier conversations available', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    a.transcript(a.folders[1], 'c2', talk('two'));
    const first = assertOk(await a.save('c1'));
    assert.equal(first.pushed, true);
    const second = assertOk(await a.save('c2', { parents: [first.saveId] }, { cwd: a.folders[1] }));
    const listed = assertOk(await a.load());
    assert.deepEqual(listed.latestSaves, [second.saveId]);
    const loaded = assertOk(await a.load({ saveId: second.saveId }));
    assert.equal(loaded.meta.agent, 'Claude Code 9.9.9');
    const text = loaded.conversationPaths.map(p => readFileSync(p, 'utf8'));
    assert.equal(text.length, 2);
    assert.match(text[0], /answer two/);
    assert.match(text[1], /answer one/);
  });

  it('keeps both versions when a session diverges, and can combine them', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    const root = assertOk(await a.save('c1'));
    const left = assertOk(await a.save('c1', { parents: [root.saveId] }));
    const right = assertOk(await a.save('c1', { parents: [root.saveId] }));
    const diverged = assertOk(await a.load());
    assert.equal(diverged.isDiverged, true);
    assert.deepEqual([...diverged.latestSaves].sort(), [left.saveId, right.saveId].sort());
    const list = await a.call('list', { store: STORE, project: PROJECT });
    assert.equal(list.sessions[0].isDiverged, true);
    const info = await a.call('info', { store: STORE, project: PROJECT, session: 'idea' });
    assert.equal(info.latestSaves.length, 2);
    const joined = assertOk(await a.save('c1', { parents: [left.saveId, right.saveId] }));
    assert.deepEqual((await a.load()).latestSaves, [joined.saveId]);
  });

  it('needs a real parent when a session already has saves', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    assertOk(await a.save('c1'));
    assert.match((await a.save('c1')).error, /already has saves/);
    const missing = '20260101T000000000Z-0123456789abcdef';
    assert.match((await a.save('c1', { parents: [missing] })).error, /not found/);
  });

  it('only saves from a folder registered to that project', async () => {
    await a.setup();
    const outside = join(a.home, 'outside');
    mkdirSync(outside);
    a.transcript(outside, 'c9', talk('outside'));
    assert.match((await a.save('c9', {}, { cwd: outside })).error, /not registered/);
    assert.match((await a.save('c9')).error, /not started in/);
  });

  it('only loads into a folder registered to that project', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    const { saveId } = assertOk(await a.save('c1'));
    const input = { store: STORE, project: PROJECT, session: 'idea' };
    for (const extra of [{}, { saveId }]) {
      const result = await a.call('load', { ...input, ...extra }, { cwd: a.home });
      assert.match(result.error, /not registered/);
      assert.equal(result.summary, undefined);
    }
  });

  it('does not commit unrelated files in the store', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    writeFileSync(join(a.store, 'private-notes.txt'), 'not scanned');
    assert.match((await a.save('c1')).error, /uncommitted/);
    assert.equal(git(a.store, 'ls-files', 'private-notes.txt'), '');
  });
});

describe('saving from another folder', () => {
  it('finds, previews and saves exactly the part that was reviewed', async () => {
    await a.setup();
    const [one, two] = a.folders;
    a.transcript(one, 'busy', talk('reviewed'));
    a.transcript(two, 'mine', talk('mine'));
    const at = { cwd: two };
    const base = { store: STORE, project: PROJECT, folder: one };
    const list = assertOk(await a.call('conversations', { action: 'list', ...base }, at));
    assert.deepEqual(list.conversations.map(c => c.id), ['busy']);
    assert.match(list.conversations[0].firstMessage, /question reviewed/);
    const preview = assertOk(await a.call('conversations',
      { action: 'preview', ...base, conversationId: 'busy' }, at));
    assert.match(readFileSync(preview.path, 'utf8'), /answer reviewed/);

    a.transcript(one, 'busy', [...talk('reviewed'), ...talk('later')]); // Folder one keeps working.
    const saved = assertOk(await a.save('busy',
      { sourceFolder: one, throughLine: preview.throughLine }, at));
    const loaded = assertOk(await a.load({ saveId: saved.saveId }));
    const text = readFileSync(loaded.conversationPaths[0], 'utf8');
    assert.match(text, /answer reviewed/);
    assert.doesNotMatch(text, /later|mine/);
    assert.equal(loaded.meta.stillInProgress, true);
    assert.equal(loaded.meta.sourceFolder, one);
    assert.ok(loaded.meta.lastMessageAt);
    assert.equal(existsSync(preview.path), false);
  });

  it('needs the reviewed line, and the conversation from the chosen folder', async () => {
    await a.setup();
    const [one, two] = a.folders;
    a.transcript(one, 'busy', talk('busy'));
    a.transcript(two, 'mine', talk('mine'));
    assert.match((await a.save('busy', { sourceFolder: one }, { cwd: two })).error, /throughLine/);
    const wrong = await a.save('mine', { sourceFolder: one, throughLine: 2 }, { cwd: two });
    assert.match(wrong.error, /not started in/);
  });
});

describe('offline and two laptops', () => {
  it('keeps an offline save, warns on load, and really pushes it on retry', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    a.breakRemote();
    const saved = assertOk(await a.save('c1'));
    assert.equal(saved.pushed, false);
    assert.ok(saved.pushError);
    const loaded = assertOk(await a.load());
    assert.equal(loaded.synced, false);
    assert.ok(loaded.syncError);
    assert.equal(loaded.unpushed, 1);
    const early = await a.call('push', { store: STORE });
    assert.equal(early.pushed, false);
    assert.ok(!remoteLog('%s').includes(saved.saveId));

    a.fixRemote();
    const retried = assertOk(await a.call('push', { store: STORE }));
    assert.equal(retried.pushed, true);
    assert.ok(remoteLog('%s').includes(saved.saveId));
    assert.equal((await a.load()).unpushed, 0);
  });

  it('two laptops can both save from the same save, even while one is offline', async () => {
    const b = world.laptop('b');
    await a.setup();
    await b.setup();
    for (const laptop of [a, b]) laptop.transcript(laptop.folders[0], 'c1', talk('one'));
    const root = assertOk(await a.save('c1'));
    assert.equal((await b.load()).saves.length, 1);
    a.breakRemote();
    const fromA = assertOk(await a.save('c1', { parents: [root.saveId] }));
    const fromB = assertOk(await b.save('c1', { parents: [root.saveId] }));
    assert.deepEqual([fromA.pushed, fromB.pushed], [false, true]);
    a.fixRemote();
    assert.equal(assertOk(await a.call('push', { store: STORE })).pushed, true);
    for (const laptop of [a, b]) {
      const result = assertOk(await laptop.load());
      assert.equal(result.synced, true);
      assert.deepEqual([...result.latestSaves].sort(), [fromA.saveId, fromB.saveId].sort());
      assert.equal(git(laptop.store, 'status', '--porcelain'), '');
    }
  });

  it('two laptops can set up the same empty store and project while one is offline', async () => {
    const b = world.laptop('b');
    assertOk(await a.init());
    assertOk(await b.init());
    b.breakRemote();
    assertOk(await a.register(a.folders[0]));
    assertOk(await b.register(b.folders[0]));
    b.fixRemote();
    assert.equal(assertOk(await b.call('push', { store: STORE })).pushed, true);
  });

  it('two folders on one laptop can save at the same time', async () => {
    await a.setup();
    const results = await Promise.all([0, 1, 0, 1].map((folder, i) => {
      a.transcript(a.folders[folder], `c${i}`, talk(String(i)));
      return a.save(`c${i}`, { session: `s${i}` }, { cwd: a.folders[folder] });
    }));
    results.forEach(r => { assertOk(r); assert.equal(r.pushed, true, r.raw); });
    assert.equal(git(a.store, 'status', '--porcelain'), '');
  });

  it('undoes a conflicted update, reports it, and never force-pushes', async () => {
    const b = world.laptop('b');
    await a.setup();
    await b.setup();
    const commitReadme = (laptop, text) => {
      writeFileSync(join(laptop.store, 'README.md'), text);
      git(laptop.store, 'commit', '-qam', text);
    };
    commitReadme(a, 'from a');
    git(a.store, 'push', '-q');
    commitReadme(b, 'from b');
    const before = git(world.remote, 'rev-parse', 'main');
    const head = git(b.store, 'rev-parse', 'HEAD');
    const pushed = await b.call('push', { store: STORE });
    assert.equal(pushed.pushed, false);
    const loaded = await b.call('load', { store: STORE, project: PROJECT, session: 'idea' });
    assert.equal(loaded.ok, false);
    assert.match(loaded.error, /conflict/);
    assert.equal(git(world.remote, 'rev-parse', 'main'), before);
    assert.equal(git(b.store, 'rev-parse', 'HEAD'), head);
    assert.equal(existsSync(join(b.store, '.git', 'rebase-merge')), false);
  });

  it('removes the new save if it cannot be committed', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    writeFileSync(join(a.store, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    assert.match((await a.save('c1')).error, /could not be committed/);
    assert.equal(git(a.store, 'status', '--porcelain'), '');
    assert.equal(existsSync(join(a.store, 'projects/demo/sessions/idea')), false);
  });
});

describe('keeping stores separate', () => {
  it('rejects symbolic links from the remote, during setup and updates', async () => {
    const secret = join(world.root, 'other-store.txt');
    writeFileSync(secret, 'WORK CONTENT');
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    assertOk(await a.save('c1'));
    const head = git(a.store, 'rev-parse', 'HEAD');
    commitToRemote(dir => symlinkSync(secret, join(dir, 'projects', PROJECT, 'link.md')));
    const loaded = await a.load();
    assert.equal(loaded.ok, false);
    assert.match(loaded.error, /symbolic link/);
    assert.equal(git(a.store, 'rev-parse', 'HEAD'), head);
    const b = world.laptop('b');
    assert.match((await b.init()).error, /symbolic link/);
    assert.equal(existsSync(b.store), false);
  });

  it('does not read or write through a symbolic link that is already in a store', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    const { saveId } = assertOk(await a.save('c1'));
    const sessions = join(a.store, 'projects', PROJECT, 'sessions');
    symlinkSync(join(sessions, 'idea'), join(sessions, 'evil'));
    const result = await a.load({ session: 'evil', saveId });
    assert.equal(result.ok, false);
    assert.equal(result.summary, undefined);
  });

  it('never uses a folder list from the remote', async () => {
    await a.setup();
    const work = join(a.home, 'work');
    mkdirSync(work);
    commitToRemote(dir => writeFileSync(join(dir, 'local.json'),
      JSON.stringify({ folders: { [PROJECT]: [work] } })));
    await a.load();
    assert.equal((await a.call('setup', { action: 'resolve', folder: work })).registered, null);
    assert.ok((await a.call('setup', { action: 'resolve', folder: a.folders[0] })).registered);
  });

  it('does not save conversations that used a folder from another store', async () => {
    await a.setup();
    const otherRemote = join(world.root, 'work.git');
    git(world.root, 'init', '-q', '--bare', '-b', 'main', otherRemote);
    const nested = join(a.folders[0], 'work');
    mkdirSync(nested);
    assertOk(await a.init({ name: 'work', gitUrl: otherRemote }));
    assertOk(await a.register(nested, { store: 'work', project: 'job' }));
    a.transcript(nested, 'started', talk('work'));
    a.transcript(a.folders[0], 'moved', [userRow('home'), userRow('work', { cwd: nested })]);
    for (const id of ['started', 'moved']) {
      const result = await a.save(id);
      assert.equal(result.ok, false, id);
      assert.match(result.error, /not started in|another store/);
    }
    const list = await a.call('conversations',
      { action: 'list', store: STORE, project: PROJECT, folder: a.folders[0] });
    assert.ok(!list.raw.includes('question work') && !list.raw.includes('"started"') && !list.raw.includes('"moved"'));
  });
});

describe('review fixes', () => {
  it('uses the store email even if git settings in the environment say otherwise', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'c1', talk('one'));
    const env = {
      GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'user.email', GIT_CONFIG_VALUE_0: 'env@corp.example',
      GIT_CONFIG_KEY_1: 'author.email', GIT_CONFIG_VALUE_1: 'env@corp.example',
      GIT_AUTHOR_EMAIL: 'env@corp.example', GIT_COMMITTER_EMAIL: 'env@corp.example',
    };
    assertOk(await a.save('c1', {}, { env }));
    assert.deepEqual([...new Set(remoteLog('%ae%n%ce').split('\n'))], [EMAIL]);
  });

  it('lists conversations started in a subfolder', async () => {
    await a.setup();
    const sub = join(a.folders[0], 'src');
    mkdirSync(sub);
    a.transcript(sub, 'sub', talk('sub'));
    const list = await a.call('conversations',
      { action: 'list', store: STORE, project: PROJECT, folder: a.folders[0] });
    assert.deepEqual(list.conversations.map(c => c.id), ['sub']);
  });

  it('needs a preview for any conversation except the current one', async () => {
    await a.setup();
    a.transcript(a.folders[0], 'current', talk('current'));
    a.transcript(a.folders[0], 'sibling', talk('sibling'));
    const env = { CLAUDE_CODE_SESSION_ID: 'current' };
    assert.match((await a.save('sibling', {}, { env })).error, /throughLine/);
    const saved = assertOk(await a.save('sibling', { throughLine: 2 }, { env }));
    assert.equal(saved.stillInProgress, true);
    assertOk(await a.save('current', { session: 'mine' }, { env }));
  });

  it('pushes again if the other laptop pushes first', async () => {
    const b = world.laptop('b');
    await a.setup();
    await b.setup();
    for (const laptop of [a, b]) laptop.transcript(laptop.folders[0], 'c1', talk('one'));
    b.breakRemote();
    const fromB = assertOk(await b.save('c1', { session: 'from-b' }));
    b.fixRemote();
    // Just before A's first push, B pushes.
    const hook = join(a.store, '.git/hooks/pre-push');
    const marker = join(world.root, 'raced');
    writeFileSync(hook, `#!/bin/sh\n[ -e '${marker}' ] && exit 0\ntouch '${marker}'\n`
      + `unset GIT_DIR\ngit -C '${b.store}' fetch -q && git -C '${b.store}' rebase -q origin/main `
      + `&& git -C '${b.store}' push -q\nexit 0\n`);
    chmodSync(hook, 0o755);
    const fromA = assertOk(await a.save('c1', { session: 'from-a' }));
    assert.equal(fromA.pushed, true, fromA.raw);
    assert.ok(existsSync(marker));
    for (const { saveId } of [fromA, fromB]) assert.ok(remoteLog('%s').includes(saveId));
  });

  it('explains what to do if an earlier command was interrupted', async () => {
    await a.setup();
    writeFileSync(join(a.store, '.git/persistent-session.lock'), '999999999');
    assert.match((await a.load()).error, /stopped before it finished/);
  });
});

describe('instructions', () => {
  it('use commands that exist, and have no way to skip the scan', () => {
    const skill = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8');
    assert.doesNotMatch(skill, /\/persist:/);
    for (const [, name] of skill.matchAll(/commands\/([a-z]+)\.mjs/g)) {
      assert.ok(existsSync(join(SKILL_DIR, 'commands', `${name}.mjs`)), name);
    }
    const source = ['setup', 'save', 'load', 'push', 'list', 'info', 'conversations']
      .map(name => readFileSync(join(SKILL_DIR, 'commands', `${name}.mjs`), 'utf8')).join('\n');
    const fields = [...skill.matchAll(/"([A-Za-z]+)":/g)].map(match => match[1]);
    assert.ok(fields.includes('throughLine') && fields.includes('resolutions'));
    for (const field of fields) assert.match(source, new RegExp(`\\b${field}\\b`), field);
    const save = readFileSync(join(SKILL_DIR, 'commands/save.mjs'), 'utf8');
    assert.doesNotMatch(save, /skipSecretScan/);
  });
});
