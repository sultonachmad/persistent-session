import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { storePath, storeRoot } from './paths.mjs';

function configPath(storeName) {
  return join(storePath(storeName), 'local.json');
}

/** Read local.json for a store. Returns {folders: {}} if missing. */
export function readLocalConfig(storeName) {
  const p = configPath(storeName);
  if (!existsSync(p)) return { folders: {} };
  return JSON.parse(readFileSync(p, 'utf8'));
}

/** Write local.json for a store. */
export function writeLocalConfig(storeName, config) {
  const p = configPath(storeName);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(config, null, 2) + '\n');
}

/** Register a folder for a project. Idempotent. */
export function registerFolder(storeName, projectName, folderPath) {
  const config = readLocalConfig(storeName);
  if (!config.folders) config.folders = {};
  if (!config.folders[projectName]) config.folders[projectName] = [];
  const folders = config.folders[projectName];
  if (!folders.includes(folderPath)) {
    folders.push(folderPath);
  }
  writeLocalConfig(storeName, config);
}

/** Find which project a folder belongs to in a store. Returns null if not found. */
export function findProjectForFolder(storeName, folderPath) {
  const config = readLocalConfig(storeName);
  for (const [project, folders] of Object.entries(config.folders || {})) {
    if (folders.includes(folderPath)) return project;
  }
  return null;
}

/** Find which store + project a folder belongs to across all stores. */
export function findStoreAndProject(folderPath) {
  for (const storeName of listStores()) {
    const project = findProjectForFolder(storeName, folderPath);
    if (project) return { store: storeName, project };
  }
  return null;
}

/** List all configured stores (directory names under store root). */
export function listStores() {
  const root = storeRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);
}
