import { homedir } from 'os';
import { join, resolve, relative } from 'path';

/** Encode a path the way Claude Code does for project directories. */
export function encodePath(p) {
  return resolve(p).replace(/[^A-Za-z0-9]/g, '-');
}

/** ~/.claude or CLAUDE_CONFIG_DIR override. */
export function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
}

/** Root of all storage repo clones. */
export function storeRoot() {
  return join(claudeDir(), 'persistent-session', 'store');
}

/** Path to a specific store clone. */
export function storePath(name) {
  return join(storeRoot(), name);
}

/** Transcript .jsonl for a given working directory and Claude session ID. */
export function transcriptPath(cwd, sessionId) {
  return join(claudeDir(), 'projects', encodePath(cwd), `${sessionId}.jsonl`);
}

/** Subagent transcripts directory. */
export function subagentDir(cwd, sessionId) {
  return join(claudeDir(), 'projects', encodePath(cwd), sessionId, 'subagents');
}

/**
 * Make an absolute path relative to a folder for display.
 * Returns the original path if it isn't under the folder.
 */
export function relativize(absolutePath, folder) {
  if (!folder || !absolutePath) return absolutePath || '';
  try {
    const rel = relative(resolve(folder), resolve(absolutePath));
    if (!rel.startsWith('..') && rel !== '') return rel;
  } catch { /* fall through */ }
  return absolutePath;
}
