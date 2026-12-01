import { realpathSync, statSync } from 'node:fs';

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SAVE_ID = /^\d{8}T\d{9}Z-[0-9a-f]{16}$/;
const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`);
  return value;
}

/** Names become folder names, so they're lowercase to work the same on macOS and Linux. */
export function name(value, label) {
  if (!NAME.test(text(value, label)) || value.endsWith('.')) {
    throw new Error(`${label} can only use lowercase letters, numbers, dots, dashes and underscores (64 at most). `
      + 'It must start with a letter or number, and cannot end with a dot.');
  }
  return value;
}

export const isSaveId = value => typeof value === 'string' && SAVE_ID.test(value);

export function saveId(value) {
  if (!isSaveId(value)) throw new Error('That is not a valid save ID.');
  return value;
}

export function conversationId(value) {
  if (typeof value !== 'string' || !CONVERSATION_ID.test(value)) {
    throw new Error('conversationId is missing or not valid.');
  }
  return value;
}

export function stringList(value, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new Error(`${label} must be a list of text values.`);
  }
  return [...new Set(value)];
}

/** Resolve links, so that the same folder always has the same path. */
export function folder(value) {
  text(value, 'folder');
  let path;
  try { path = realpathSync(value); } catch { throw new Error(`Folder not found: ${value}`); }
  if (!statSync(path).isDirectory()) throw new Error(`Not a folder: ${path}`);
  return path;
}

export function email(value) {
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(text(value, 'userEmail'))) {
    throw new Error('userEmail must be an email address.');
  }
  return value;
}

export function gitUrl(value) {
  text(value, 'gitUrl');
  if (value.startsWith('-') || value.includes('::')) throw new Error('That git URL is not supported.');
  if (/^https?:\/\/[^/]*@/i.test(value) || /^[a-z+]+:\/\/[^/@]*:[^/@]*@/i.test(value)) {
    throw new Error('Remove the username, password or token from the git URL. Use SSH or a git credential helper.');
  }
  return value;
}
