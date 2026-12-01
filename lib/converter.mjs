import { readFileSync, existsSync, readdirSync } from 'fs';
import { join, resolve, relative } from 'path';

const MAX_DETAIL = 120;

function truncate(s, max) {
  if (!s || s.length <= max) return s;
  return s.slice(0, max - 3) + '...';
}

function tryRelativize(p, folder) {
  if (!folder || !p) return p || '';
  try {
    const rel = relative(resolve(folder), resolve(p));
    if (!rel.startsWith('..') && rel !== '') return rel;
  } catch { /* fall through */ }
  return p;
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(b => b?.type === 'text')
    .map(b => b.text || '')
    .join('\n\n');
}

function toolOneLiner(block, folder) {
  const name = block.name || 'unknown';
  const inp = block.input || {};
  let detail = '';

  switch (name) {
    case 'Bash': case 'bash':
      detail = truncate(inp.command || '', MAX_DETAIL); break;
    case 'Read': case 'read':
    case 'Write': case 'write':
    case 'Edit': case 'edit':
      detail = tryRelativize(inp.file_path || '', folder); break;
    case 'Grep': case 'grep':
    case 'Glob': case 'glob':
      detail = truncate(inp.pattern || '', MAX_DETAIL); break;
    case 'Agent': case 'agent':
      detail = truncate(inp.description || '', MAX_DETAIL); break;
    case 'WebSearch':
      detail = truncate(inp.query || '', MAX_DETAIL); break;
    default:
      for (const v of Object.values(inp)) {
        if (typeof v === 'string' && v.length > 0) { detail = truncate(v, MAX_DETAIL); break; }
      }
  }
  return { name, detail };
}

/**
 * Convert a Claude Code .jsonl transcript to readable Markdown.
 *
 * @param {string} jsonlPath  Absolute path to the .jsonl transcript
 * @param {string} folder     Project folder (for relativizing paths)
 * @returns {{ markdown: string, lastIncompleteSkipped: boolean }}
 * @throws if a non-last line can't be parsed
 */
export function convertTranscript(jsonlPath, folder) {
  const raw = readFileSync(jsonlPath, 'utf8');
  const lines = raw.split('\n').filter(l => l.trim());
  if (lines.length === 0) return { markdown: '', lastIncompleteSkipped: false };

  let lastIncompleteSkipped = false;

  // ── Pass 1: collect tool-result outcomes ──
  const toolOutcome = new Map(); // tool_use_id → boolean (true=success)

  for (let i = 0; i < lines.length; i++) {
    let row;
    try { row = JSON.parse(lines[i]); }
    catch {
      if (i === lines.length - 1) { lastIncompleteSkipped = true; continue; }
      throw new Error(`Unparseable transcript line ${i + 1} (not the last line)`);
    }
    if (row.type !== 'user' || row.isMeta || row.isSidechain) continue;
    const content = row.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b.type === 'tool_result') toolOutcome.set(b.tool_use_id, b.is_error !== true);
    }
  }

  // ── Pass 2: build conversation parts ──
  const parts = [];

  for (let i = 0; i < lines.length; i++) {
    let row;
    try { row = JSON.parse(lines[i]); }
    catch { continue; } // already handled in pass 1

    if (row.isMeta || row.isSidechain) continue;

    // ── User message ──
    if (row.type === 'user') {
      if (row.toolUseResult != null) continue; // tool-result row
      const content = row.message?.content;
      if (!content) continue;
      // Skip rows that are only tool results
      if (Array.isArray(content)) {
        const hasResult = content.some(b => b.type === 'tool_result');
        const hasText = content.some(b => b.type === 'text' && b.text?.trim());
        if (hasResult && !hasText) continue;
      }
      const text = extractText(content);
      if (text.trim()) parts.push(`## You\n\n${text.trim()}`);
      continue;
    }

    // ── Assistant message ──
    if (row.type === 'assistant') {
      const content = row.message?.content;
      if (!Array.isArray(content)) continue;

      const chunks = [];
      const tools = [];

      for (const b of content) {
        if (b.type === 'text' && b.text?.trim()) {
          if (tools.length) { chunks.push(tools.join('\n')); tools.length = 0; }
          chunks.push(b.text.trim());
        } else if (b.type === 'tool_use') {
          const { name, detail } = toolOneLiner(b, folder);
          const ok = toolOutcome.get(b.id);
          const icon = ok === false ? '❌' : ok === true ? '✅' : '⏳';
          const d = detail ? ` — \`${detail}\`` : '';
          tools.push(`> 🔧 \`${name}\`${d} → ${icon}`);
        }
        // thinking, server_tool_use, etc.: skip
      }
      if (tools.length) chunks.push(tools.join('\n'));
      if (chunks.length) parts.push(`## Claude\n\n${chunks.join('\n\n')}`);
    }
  }

  const header = [
    '# Conversation',
    '',
    `_Source folder: ${folder}_`,
    `_Converted: ${new Date().toISOString()}_`,
  ];
  if (lastIncompleteSkipped) {
    header.push('_⚠️ Last transcript line was incomplete (agent may still be writing)_');
  }

  const md = [...header, '', '---', '', parts.join('\n\n---\n\n'), ''].join('\n');
  return { markdown: md, lastIncompleteSkipped };
}

/**
 * Convert subagent transcripts beside a main transcript.
 * Returns an array of { name, markdown } or { name, error }.
 */
export function convertSubagents(claudeConfigDir, cwd, sessionId, folder) {
  const encoded = resolve(cwd).replace(/[^A-Za-z0-9]/g, '-');
  const subDir = join(claudeConfigDir, 'projects', encoded, sessionId, 'subagents');
  if (!existsSync(subDir)) return [];

  const files = readdirSync(subDir).filter(f => f.endsWith('.jsonl'));
  return files.map(file => {
    const name = file.replace(/^agent-/, '').replace(/\.jsonl$/, '');
    try {
      const { markdown } = convertTranscript(join(subDir, file), folder);
      return { name, markdown: markdown.replace('# Conversation', `# Subagent: ${name}`) };
    } catch (e) {
      return { name, error: e.message };
    }
  });
}
