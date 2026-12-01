import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { requireNoLinks, storePath } from './paths.mjs';
import { isSaveId } from './validate.mjs';

const projectDir = (store, project) => join(storePath(store), 'projects', project);
const sessionDir = (store, project, session) => join(projectDir(store, project), 'sessions', session);
const saveDir = (store, project, session, id) => join(sessionDir(store, project, session), id);
const saveFile = (store, project, session, id, file) => (
  requireNoLinks(store, join(saveDir(store, project, session, id), file))
);

function subfolders(store, dir) {
  requireNoLinks(store, dir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
}

export function requireStore(store) {
  if (!existsSync(join(storePath(store), '.git'))) {
    throw new Error(`Store "${store}" was not found. Set it up first.`);
  }
  return storePath(store);
}

export const projectFile = (store, project) => join(projectDir(store, project), 'project.json');
export const projectExists = (store, project) => existsSync(projectFile(store, project));
export const listProjects = store => subfolders(store, join(storePath(store), 'projects'));
export const listSessions = (store, project) => subfolders(store, join(projectDir(store, project), 'sessions'));

/** The content is always the same, so creating a project on two laptops doesn't cause a conflict. */
export function writeProject(store, project) {
  requireNoLinks(store, projectFile(store, project));
  mkdirSync(projectDir(store, project), { recursive: true });
  writeFileSync(projectFile(store, project), JSON.stringify({ name: project }, null, 2) + '\n');
}

/** Time makes IDs easy to sort. The random part keeps them unique, even across laptops. */
export function newSaveId(now = new Date()) {
  return `${now.toISOString().replace(/[-:.]/g, '')}-${randomBytes(8).toString('hex')}`;
}

export function readMeta(store, project, session, id) {
  const path = saveFile(store, project, session, id, 'meta.json');
  let meta;
  try { meta = JSON.parse(readFileSync(path, 'utf8')); } catch { /* Handled below. */ }
  if (!meta || !Array.isArray(meta.parents) || !meta.parents.every(isSaveId)) {
    throw new Error(`Save ${id} is incomplete or cannot be read: ${path}`);
  }
  return meta;
}

/** Every save in a session, oldest first. */
export function listSaves(store, project, session) {
  const saves = subfolders(store, sessionDir(store, project, session)).filter(isSaveId).sort()
    .map(id => ({ id, ...readMeta(store, project, session, id) }));
  const continued = new Set(saves.flatMap(save => save.parents));
  return saves.map(save => ({ ...save, isLatest: !continued.has(save.id) }));
}

/** A session has diverged if more than one save hasn't been continued. */
export function sessionStatus(store, project, session) {
  const saves = listSaves(store, project, session);
  const latestSaves = saves.filter(save => save.isLatest).map(save => save.id);
  return { saves, latestSaves, isDiverged: latestSaves.length > 1 };
}

/** A save's summary, plus its conversation and every earlier one it continued from. */
export function readSave(store, project, session, id) {
  const summaryPath = saveFile(store, project, session, id, 'summary.md');
  if (!existsSync(summaryPath)) throw new Error(`Save ${id} was not found.`);
  return {
    summary: readFileSync(summaryPath, 'utf8'),
    meta: readMeta(store, project, session, id),
    conversationPaths: withAncestors(store, project, session, id)
      .map(saveId => saveFile(store, project, session, saveId, 'conversation.md')),
  };
}

function withAncestors(store, project, session, id) {
  const seen = new Set([id]);
  // A Set also visits items added during the loop.
  for (const current of seen) {
    for (const parent of readMeta(store, project, session, current).parents) seen.add(parent);
  }
  return [...seen];
}

/** Move a scanned folder into the store in one step, so a save is never half-written. */
export function publishSave(stagedDir, store, project, session, id) {
  const dir = requireNoLinks(store, saveDir(store, project, session, id));
  if (existsSync(dir)) throw new Error(`Save ${id} already exists.`);
  mkdirSync(dirname(dir), { recursive: true });
  renameSync(stagedDir, dir);
  return dir;
}

/** Undo publishSave() for a save that was never committed. */
export function unpublishSave(dir) {
  rmSync(dir, { recursive: true, force: true });
  for (const parent of [dirname(dir), dirname(dirname(dir))]) {
    if (readdirSync(parent).length > 0) return;
    rmdirSync(parent);
  }
}
