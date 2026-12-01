import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { relativize } from './paths.mjs';

const MAX_DETAIL = 120;

// Claude Code's transcript format is internal and can change. Any type that isn't listed
// here stops the conversion, so content is never left out without anyone knowing.
const IGNORED_ROWS = new Set([
  'agent-name', 'ai-title', 'api-request', 'api-request-blob', 'api-request-shape', 'atis-latch',
  'cost-state', 'custom-title', 'data-flow-incomplete', 'data-flow-records', 'derived-from',
  'file-history-delta', 'file-history-snapshot', 'fork-context-ref', 'last-prompt', 'mode',
  'permission-mode', 'pr-link', 'progress', 'queue-operation', 'session-owner', 'summary', 'system',
  'tag', 'tools-used',
]);
const IGNORED_USER_BLOCKS = new Set(['tool_result']);
const IGNORED_CLAUDE_BLOCKS = new Set([
  'thinking', 'redacted_thinking', 'web_search_tool_result', 'web_fetch_tool_result',
]);
const TOOL_BLOCKS = new Set(['tool_use', 'server_tool_use']);
const ATTACHED = { image: '[image]', document: '[document]' };
const DETAIL_FIELDS = ['command', 'file_path', 'notebook_path', 'pattern', 'description', 'query', 'url', 'skill'];

/** Read transcript rows. Only an incomplete last line can be left out. */
function readRows(path, throughLine) {
  const lines = readFileSync(path, 'utf8').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (throughLine !== undefined && (!Number.isInteger(throughLine) || throughLine < 1 || throughLine > lines.length)) {
    throw new Error('throughLine does not match this conversation. Preview it again.');
  }
  const selected = lines.slice(0, throughLine);
  const rows = [];
  let lastLineSkipped = false;
  selected.forEach((line, index) => {
    if (!line.trim() && !line.includes('\0')) return;
    let row;
    try { row = JSON.parse(line); } catch {
      if (index === lines.length - 1) {
        lastLineSkipped = true;
        return;
      }
      throw new Error(`${basename(path)} line ${index + 1} cannot be read, so the conversation would be incomplete.`);
    }
    if (!row || typeof row !== 'object' || typeof row.type !== 'string') {
      throw new Error(`${basename(path)} line ${index + 1} is not in a format this version recognizes.`);
    }
    rows.push({ row, line: index + 1 });
  });
  return { rows, lastLineSkipped, throughLine: selected.length - (lastLineSkipped ? 1 : 0) };
}

/** Convert one transcript to Markdown. */
export function convertTranscript(path, folder, { throughLine, title = 'Conversation', allowEmpty = false } = {}) {
  const read = readRows(path, throughLine);
  const unknown = (line, what) => {
    throw new Error(`${basename(path)} line ${line} has ${what}, which this version does not recognize. `
      + 'Nothing was saved, because content could be missing.');
  };
  const outcomes = toolOutcomes(read.rows);
  const messages = read.rows
    .map(({ row, line }) => ({ row, ...toMessage(row, folder, outcomes, what => unknown(line, what)) }))
    .filter(message => message.text);
  if (messages.length === 0 && allowEmpty) return null;
  if (messages.length === 0) throw new Error(`${basename(path)} has no messages to save.`);

  const sections = messages.map(({ speaker, text }, index) => (
    speaker === messages[index - 1]?.speaker ? text : `## ${speaker}\n\n${text}`
  ));
  const note = read.lastLineSkipped ? ['_The last line was incomplete, so it was left out._'] : [];
  return {
    markdown: [`# ${title}`, ...note, ...sections].join('\n\n') + '\n',
    lastLineSkipped: read.lastLineSkipped,
    throughLine: read.throughLine,
    lastMessageAt: messages.findLast(m => m.row.timestamp)?.row.timestamp || null,
    agentVersion: read.rows.findLast(({ row }) => row.version)?.row.version || null,
  };
}

/** Convert a transcript and any subagent transcripts stored next to it. */
export function convertConversation(path, folder, options = {}) {
  const main = convertTranscript(path, folder, options);
  const subagents = subagentFiles(path).map(file => convertTranscript(file, folder, {
    title: `Subagent: ${basename(file, '.jsonl').replace(/^agent-/, '')}`,
    allowEmpty: true, // It may have only just started.
  })).filter(Boolean);
  return {
    ...main,
    markdown: [main, ...subagents].map(part => part.markdown).join('\n---\n\n'),
    lastLineSkipped: [main, ...subagents].some(part => part.lastLineSkipped),
  };
}

function subagentFiles(path) {
  const dir = join(dirname(path), basename(path, '.jsonl'), 'subagents');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true })
    .filter(file => /^agent-.*\.jsonl$/.test(basename(file))).sort().map(file => join(dir, file));
}

function toolOutcomes(rows) {
  const results = rows.filter(({ row }) => row.type === 'user' && Array.isArray(row.message?.content))
    .flatMap(({ row }) => row.message.content)
    .filter(block => block?.type === 'tool_result');
  return new Map(results.map(block => [block.tool_use_id, block.is_error === true ? 'failed' : 'ok']));
}

/** Return { speaker, text }, or {} if the row isn't part of the conversation. */
function toMessage(row, folder, outcomes, unknown) {
  if (row.type === 'assistant') {
    return { speaker: 'Claude', text: claudeText(row.message?.content, folder, outcomes, unknown) };
  }
  if (row.type === 'user') {
    // Check the format first, even for rows that are left out.
    const text = userText(row.message?.content, unknown);
    if (row.isMeta || row.isCompactSummary) return {};
    const hasResult = Array.isArray(row.message.content)
      && row.message.content.some(block => block.type === 'tool_result');
    return { speaker: hasResult ? 'Automated message' : speakerFor(row.origin), text };
  }
  if (row.type === 'attachment') {
    const item = row.attachment;
    if (!item || typeof item.type !== 'string') unknown('an unknown attachment');
    // Messages sent while Claude is working are only stored here.
    if (item.type !== 'queued_command' || item.isMeta) return {};
    return {
      speaker: item.commandMode === 'task-notification' ? 'Automated message' : speakerFor(item.origin),
      text: userText(item.prompt, unknown),
    };
  }
  if (!IGNORED_ROWS.has(row.type)) unknown(`type "${row.type}"`);
  return {};
}

function speakerFor(origin) {
  const kind = typeof origin === 'string' ? origin : origin?.kind;
  return !kind || kind === 'human' ? 'You' : 'Automated message';
}

function userText(content, unknown) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) unknown('missing message content');
  return joinBlocks(content.map(block => {
    if (block?.type === 'text' && typeof block.text === 'string') return block.text;
    if (Object.hasOwn(ATTACHED, block?.type)) return ATTACHED[block.type];
    if (!IGNORED_USER_BLOCKS.has(block?.type)) unknown(`content type "${block?.type}"`);
    return '';
  }));
}

function claudeText(content, folder, outcomes, unknown) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) unknown('missing message content');
  return joinBlocks(content.map(block => {
    if (block?.type === 'text' && typeof block.text === 'string') return block.text;
    if (TOOL_BLOCKS.has(block?.type)) return toolNote(block, folder, outcomes);
    if (!IGNORED_CLAUDE_BLOCKS.has(block?.type)) unknown(`content type "${block?.type}"`);
    return '';
  }));
}

const joinBlocks = blocks => blocks.map(block => block.trim()).filter(Boolean).join('\n\n');

function toolNote(block, folder, outcomes) {
  const input = block.input || {};
  const field = DETAIL_FIELDS.find(key => typeof input[key] === 'string' && input[key]);
  const value = field ? input[field] : '';
  const path = field === 'file_path' || field === 'notebook_path' ? relativize(value, folder) : value;
  const line = path.replace(/\s+/g, ' ').replaceAll('`', "'").trim();
  const detail = line.length > MAX_DETAIL ? `${line.slice(0, MAX_DETAIL - 1)}…` : line;
  return `> Tool: \`${block.name || 'unknown'}\`${detail ? ` — \`${detail}\`` : ''}`
    + ` → ${outcomes.get(block.id) || 'no result yet'}`;
}
