import {
  existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { convertConversation, convertTranscript } from './converter.mjs';
import { findRegistration } from './local-config.mjs';
import { encodePath, previewRoot, transcriptsRoot } from './paths.mjs';

const MAX_LISTED = 20;
const MAX_TITLE = 100;
const MAX_FOLDER_NAME = 200; // Claude Code shortens longer names and adds a hash.

/** Find a conversation by its ID, and check that it belongs to the given registered folder. */
export function findConversation(id, folder) {
  const matches = transcriptFolders().map(dir => join(dir, `${id}.jsonl`)).filter(path => existsSync(path));
  if (matches.length === 0) throw new Error(`Conversation ${id} was not found on this laptop.`);
  // Different paths can share a transcript folder name, so check the paths stored in the transcript.
  const path = matches.find(match => startedIn(match, folder));
  if (!path) throw new Error(`Conversation ${id} was not started in ${folder}.`);
  if (usesAnotherStore(path, folder)) {
    throw new Error('This conversation also used a folder from another store, so it can\'t be saved.');
  }
  return path;
}

function transcriptFolders() {
  const root = transcriptsRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => join(root, entry.name));
}

/** The folders a conversation used, in order. Conversion reports any unreadable lines. */
function usedFolders(path) {
  const folders = readFileSync(path, 'utf8').split('\n').filter(line => line.includes('"cwd"')).map(line => {
    try { return JSON.parse(line).cwd; } catch { return null; }
  });
  return [...new Set(folders.filter(value => typeof value === 'string'))]
    .map(value => (existsSync(value) ? realpathSync(value) : value));
}

/** If a folder inside this one is registered separately, its conversations don't belong to this one. */
function startedIn(path, folder) {
  const [start] = usedFolders(path);
  return Boolean(start) && findRegistration(start)?.folder === folder;
}

function usesAnotherStore(path, folder) {
  const { store } = findRegistration(folder);
  return usedFolders(path).map(findRegistration).some(found => found && found.store !== store);
}

/** List recent conversations from a folder and its subfolders. Any that can't be read show the reason. */
export function listConversations(folder) {
  const prefix = encodePath(folder).slice(0, MAX_FOLDER_NAME);
  const files = transcriptFolders().filter(dir => basename(dir).startsWith(prefix))
    .flatMap(dir => readdirSync(dir).filter(file => file.endsWith('.jsonl')).map(file => join(dir, file)))
    .map(path => ({ path, modified: statSync(path).mtime }))
    .sort((x, y) => y.modified - x.modified);
  const listed = [];
  for (const { path, modified } of files) {
    if (listed.length === MAX_LISTED) break;
    if (startedIn(path, folder) && !usesAnotherStore(path, folder)) {
      listed.push({ id: basename(path, '.jsonl'), modifiedAt: modified.toISOString(), ...outline(path, folder) });
    }
  }
  return listed;
}

function outline(path, folder) {
  try {
    const { markdown, lastMessageAt } = convertTranscript(path, folder);
    const firstMessage = markdown.split('## You\n\n')[1]?.split('\n')[0].slice(0, MAX_TITLE) || '';
    return { lastMessageAt, firstMessage };
  } catch (error) {
    return { error: error.message };
  }
}

const previewPath = id => join(previewRoot(), `${id}.md`);

/** Write a readable copy for Claude to summarize. It stays on this laptop and isn't scanned. */
export function previewConversation(id, folder) {
  const { markdown, ...details } = convertConversation(findConversation(id, folder), folder);
  mkdirSync(previewRoot(), { recursive: true, mode: 0o700 });
  writeFileSync(previewPath(id), markdown, { mode: 0o600 });
  return { path: previewPath(id), ...details };
}

export const removePreview = id => rmSync(previewPath(id), { force: true });
