import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { storePath } from './paths.mjs';

function projectDir(storeName, projectName) {
  return join(storePath(storeName), 'projects', projectName);
}

function sessionDir(storeName, projectName, sessionName) {
  return join(projectDir(storeName, projectName), 'sessions', sessionName);
}

function saveDir(storeName, projectName, sessionName, saveNum) {
  return join(sessionDir(storeName, projectName, sessionName), String(saveNum).padStart(3, '0'));
}

// ── Project ──

export function readProjectJson(storeName, projectName) {
  const p = join(projectDir(storeName, projectName), 'project.json');
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8'));
}

export function writeProjectJson(storeName, projectName, data) {
  const dir = projectDir(storeName, projectName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'project.json'), JSON.stringify(data, null, 2) + '\n');
}

export function listProjects(storeName) {
  const dir = join(storePath(storeName), 'projects');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);
}

// ── Session ──

export function listSessions(storeName, projectName) {
  const dir = join(projectDir(storeName, projectName), 'sessions');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);
}

// ── Save ──

export function listSaves(storeName, projectName, sessionName) {
  const dir = sessionDir(storeName, projectName, sessionName);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^\d{3}$/.test(d.name))
    .map(d => parseInt(d.name, 10))
    .sort((a, b) => a - b);
}

export function nextSaveNumber(storeName, projectName, sessionName) {
  const saves = listSaves(storeName, projectName, sessionName);
  return saves.length === 0 ? 1 : Math.max(...saves) + 1;
}

export function readMeta(storeName, projectName, sessionName, saveNum) {
  const p = join(saveDir(storeName, projectName, sessionName, saveNum), 'meta.json');
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8'));
}

export function readSummary(storeName, projectName, sessionName, saveNum) {
  const p = join(saveDir(storeName, projectName, sessionName, saveNum), 'summary.md');
  if (!existsSync(p)) return null;
  return readFileSync(p, 'utf8');
}

export function readConversation(storeName, projectName, sessionName, saveNum) {
  const p = join(saveDir(storeName, projectName, sessionName, saveNum), 'conversation.md');
  if (!existsSync(p)) return null;
  return readFileSync(p, 'utf8');
}

export function conversationPath(storeName, projectName, sessionName, saveNum) {
  return join(saveDir(storeName, projectName, sessionName, saveNum), 'conversation.md');
}

export function writeSave(storeName, projectName, sessionName, saveNum, { summary, conversation, meta }) {
  const dir = saveDir(storeName, projectName, sessionName, saveNum);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'summary.md'), summary);
  writeFileSync(join(dir, 'conversation.md'), conversation);
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  return dir;
}

/** Find latest saves — those with no child pointing to them as parent. */
export function findLatestSaves(storeName, projectName, sessionName) {
  const saves = listSaves(storeName, projectName, sessionName);
  if (saves.length === 0) return [];

  const parents = new Set();
  for (const num of saves) {
    const meta = readMeta(storeName, projectName, sessionName, num);
    if (meta?.parentSave != null) parents.add(meta.parentSave);
  }

  return saves.filter(num => !parents.has(num));
}

/** Build a list of save info objects for display. */
export function listSaveDetails(storeName, projectName, sessionName) {
  const saves = listSaves(storeName, projectName, sessionName);
  const latest = new Set(findLatestSaves(storeName, projectName, sessionName));

  return saves.map(num => {
    const meta = readMeta(storeName, projectName, sessionName, num);
    return {
      number: num,
      timestamp: meta?.timestamp || null,
      parentSave: meta?.parentSave ?? null,
      agent: meta?.agent || null,
      sourceFolder: meta?.sourceFolder || null,
      gitState: meta?.gitState || null,
      stillInProgress: meta?.stillInProgress || false,
      isLatest: latest.has(num),
    };
  });
}
