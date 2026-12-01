import { homedir } from 'node:os';
import { lstatSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/** ~/.claude, or CLAUDE_CONFIG_DIR if it's set. */
export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
export const dataDir = () => join(claudeDir(), 'persistent-session');
export const storeRoot = () => join(dataDir(), 'store');
export const storePath = store => join(storeRoot(), store);
/** This laptop's folders for a store. Kept outside the repo, so the remote can't change them. */
export const foldersPath = store => join(dataDir(), 'folders', `${store}.json`);
export const stagingRoot = () => join(dataDir(), 'staging');
export const previewRoot = () => join(dataDir(), 'preview');
export const transcriptsRoot = () => join(claudeDir(), 'projects');

/** Claude Code's folder name for a project path. */
export const encodePath = path => resolve(path).replace(/[^A-Za-z0-9]/g, '-');

export function isInside(path, parent) {
  const rel = relative(parent, path);
  return rel === '' || (rel !== '..' && !/^\.\.[\\/]/.test(rel) && !isAbsolute(rel));
}

/** Shorten a path if it's inside the folder. */
export function relativize(path, folder) {
  if (!isAbsolute(path) || !isInside(path, folder)) return path;
  return relative(folder, path) || '.';
}

/** Stop if any part of a path inside a store is a symbolic link, which could lead outside it. */
export function requireNoLinks(store, path) {
  const root = storePath(store);
  if (!isInside(path, root)) throw new Error('That path is outside the store.');
  relative(root, path).split(sep).filter(Boolean).reduce((parent, part) => {
    const current = join(parent, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`The store contains a symbolic link, which isn't allowed: ${current}`);
    }
    return current;
  }, root);
  return path;
}
