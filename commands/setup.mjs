#!/usr/bin/env node
/**
 * Set up stores and folders. Input is one of:
 *   { action: "list-stores" }
 *   { action: "init-store", name, gitUrl, userName, userEmail }
 *   { action: "set-identity", store, userName, userEmail }
 *   { action: "resolve", folder }
 *   { action: "register-folder", store, project, folder, confirmRemoteMismatch? }
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorWith, runCommand } from '../lib/command.mjs';
import { clone, commitPaths, getGitState, push, setIdentity, sync } from '../lib/git-ops.mjs';
import { findRegistration, listStores, readFolders, writeFolders } from '../lib/local-config.mjs';
import { withStoreLock } from '../lib/lock.mjs';
import { stagingRoot, storePath, storeRoot } from '../lib/paths.mjs';
import { listProjects, projectExists, projectFile, requireStore, writeProject } from '../lib/store.mjs';
import * as check from '../lib/validate.mjs';

const README = '# Saved sessions\n\nManaged by the persistent-session skill. Keep this repo private, '
  + 'and don\'t edit the saves by hand.\n';

const actions = {
  'list-stores': () => ({
    ok: true,
    stores: listStores().map(name => ({ name, path: storePath(name), projects: listProjects(name) })),
  }),
  'init-store': initStore,
  'set-identity': input => {
    const repo = requireStore(check.name(input.store, 'store'));
    return withStoreLock(repo, () => {
      setIdentity(repo, check.text(input.userName, 'userName'), check.email(input.userEmail));
      return { ok: true };
    });
  },
  resolve: input => ({ ok: true, registered: findRegistration(check.folder(input.folder)) }),
  'register-folder': registerFolder,
};

async function initStore(input) {
  const store = check.name(input.name, 'name');
  const url = check.gitUrl(input.gitUrl);
  const userName = check.text(input.userName, 'userName');
  const userEmail = check.email(input.userEmail);
  const dest = storePath(store);
  if (existsSync(dest)) throw new Error(`Store "${store}" already exists.`);

  for (const dir of [stagingRoot(), storeRoot()]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const staged = mkdtempSync(join(stagingRoot(), 'store-'));
  try {
    const repo = join(staged, 'repo');
    clone(url, repo);
    setIdentity(repo, userName, userEmail); // Before the first commit.
    prepareStore(repo);
    renameSync(repo, dest);
  } finally {
    rmSync(staged, { recursive: true, force: true });
  }
  return { ok: true, path: dest, ...await withStoreLock(dest, () => push(dest)) };
}

function prepareStore(repo) {
  const ignorePath = join(repo, '.gitignore');
  const current = existsSync(ignorePath) ? readFileSync(ignorePath, 'utf8') : '';
  if (!current.split(/\r?\n/).includes('.DS_Store')) {
    const separator = current && !current.endsWith('\n') ? '\n' : '';
    writeFileSync(ignorePath, `${current}${separator}.DS_Store\n`);
  }
  if (!existsSync(join(repo, 'README.md'))) writeFileSync(join(repo, 'README.md'), README);
  commitPaths(repo, ['.gitignore', 'README.md'], 'chore: set up the persistent-session store');
}

async function registerFolder(input) {
  const store = check.name(input.store, 'store');
  const project = check.name(input.project, 'project');
  const folder = check.folder(input.folder);
  const repo = requireStore(store);
  return withStoreLock(repo, () => {
    const existing = findRegistration(folder);
    if (existing?.folder === folder && (existing.store !== store || existing.project !== project)) {
      throw new Error(`This folder is already registered to "${existing.project}" in "${existing.store}".`);
    }
    const folders = readFolders(store);
    const known = folders[project] || [];
    const gitRemote = getGitState(folder)?.remote || null;
    if (!input.confirmRemoteMismatch) checkRemote(gitRemote, known);

    const update = sync(repo);
    const isNew = !projectExists(store, project);
    if (isNew) {
      try {
        writeProject(store, project);
        commitPaths(repo, [projectFile(store, project)], `feat: add project ${project}`);
      } catch (error) {
        rmSync(projectFile(store, project), { force: true });
        throw error;
      }
    }
    writeFolders(store, { ...folders, [project]: [...new Set([...known, folder])] });
    const pushed = update.synced ? push(repo) : { pushed: false, pushError: update.syncError };
    return { ok: true, isNew, folder, gitRemote, ...pushed };
  });
}

function checkRemote(gitRemote, knownFolders) {
  const remotes = knownFolders.filter(path => existsSync(path))
    .map(path => getGitState(path)?.remote).filter(Boolean);
  if (gitRemote && remotes.length && !remotes.includes(gitRemote)) {
    throw errorWith('This folder has a different git remote from the project\'s other folders.', {
      needsConfirmation: true, gitRemote, otherRemotes: [...new Set(remotes)],
    });
  }
}

runCommand(input => {
  if (!Object.hasOwn(actions, input.action)) throw new Error('Unknown setup action.');
  return actions[input.action](input);
});
