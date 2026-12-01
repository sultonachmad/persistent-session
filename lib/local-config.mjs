import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { foldersPath, isInside, storeRoot } from './paths.mjs';

/** This laptop's folders for each project. */
export function readFolders(store) {
  const path = foldersPath(store);
  if (!existsSync(path)) return {};
  let folders;
  try { ({ folders } = JSON.parse(readFileSync(path, 'utf8'))); } catch { /* Handled below. */ }
  const valid = folders && typeof folders === 'object' && Object.values(folders).every(Array.isArray);
  if (!valid) throw new Error(`${path} cannot be read. Fix it before continuing.`);
  return folders;
}

export function writeFolders(store, folders) {
  const path = foldersPath(store);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // Replace the file in one step, so an interrupted write can't damage it.
  writeFileSync(`${path}.tmp`, JSON.stringify({ folders }, null, 2) + '\n');
  renameSync(`${path}.tmp`, path);
}

export function listStores() {
  if (!existsSync(storeRoot())) return [];
  return readdirSync(storeRoot(), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(entry => entry.name);
}

const allFolders = () => listStores().flatMap(store => Object.entries(readFolders(store))
  .flatMap(([project, folders]) => folders.map(folder => ({ store, project, folder }))));

/** The registered folder that is, or most closely contains, the given path. */
export function findRegistration(path) {
  return allFolders().filter(entry => isInside(path, entry.folder))
    .sort((x, y) => y.folder.length - x.folder.length)[0] || null;
}

/** Stop unless the path belongs to this project in this store. */
export function requireRegistration(path, store, project) {
  const found = findRegistration(path);
  if (found?.store !== store || found?.project !== project) {
    throw new Error(`${path} is not registered to project "${project}" in store "${store}".`
      + (found ? ` It's registered to "${found.project}" in "${found.store}".` : ''));
  }
  return found.folder;
}
