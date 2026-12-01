import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convertConversation, convertTranscript } from '../lib/converter.mjs';
import { claudeRow, userRow } from './helpers.mjs';

const dir = mkdtempSync(join(tmpdir(), 'persist-conv-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
function file(rows) {
  const path = join(dir, `${n += 1}.jsonl`);
  writeFileSync(path, rows.map(r => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
  return path;
}
const convert = (rows, options) => convertTranscript(file(rows), '/work', options);

describe('converter', () => {
  it('keeps messages and tool notes, but not thinking or tool output', () => {
    const { markdown, agentVersion, lastMessageAt } = convert([
      userRow('question'),
      claudeRow([
        { type: 'thinking', thinking: 'PRIVATE-THOUGHT' },
        { type: 'text', text: 'answer' },
        { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/work/src/a.ts' } },
        { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'x'.repeat(500) } },
      ]),
      userRow([{ type: 'tool_result', tool_use_id: 't1', content: 'TOOL-OUTPUT' }]),
      userRow([{ type: 'tool_result', tool_use_id: 't2', content: 'TOOL-OUTPUT', is_error: true }]),
    ]);
    assert.match(markdown, /## You\n\nquestion/);
    assert.match(markdown, /answer/);
    assert.match(markdown, /`Read` — `src\/a\.ts` → ok/);
    assert.match(markdown, /`Bash`.*→ failed/);
    assert.doesNotMatch(markdown, /PRIVATE-THOUGHT|TOOL-OUTPUT|x{121}/);
    assert.equal(agentVersion, '9.9.9');
    assert.equal(lastMessageAt, '2026-01-01T00:01:00.000Z');
  });

  it('keeps messages sent while Claude was working', () => {
    const queued = (prompt, extra) => ({
      type: 'attachment', timestamp: '2026-01-01T00:02:00.000Z',
      attachment: { type: 'queued_command', commandMode: 'prompt', prompt, ...extra },
    });
    const { markdown } = convert([
      userRow('first'),
      queued([{ type: 'text', text: 'sent while busy' }], { origin: { kind: 'human' } }),
      queued('HIDDEN-META', { origin: { kind: 'peer' }, isMeta: true }),
    ]);
    assert.match(markdown, /## You[\s\S]*sent while busy/);
    assert.doesNotMatch(markdown, /HIDDEN-META/);
  });

  it('does not show automated messages as yours', () => {
    const { markdown } = convert([userRow('job finished', { origin: { kind: 'task-notification' } })]);
    assert.match(markdown, /## Automated message\n\njob finished/);
    assert.doesNotMatch(markdown, /## You/);
  });

  it('includes subagent messages, which are all marked as sidechain', () => {
    const main = file([userRow('main question')]);
    const id = main.split('/').pop().replace('.jsonl', '');
    const sub = join(dir, id, 'subagents');
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, 'agent-x1.jsonl'), [
      userRow('subagent task', { isSidechain: true }), claudeRow('subagent finding', { isSidechain: true }),
    ].map(r => JSON.stringify(r)).join('\n') + '\n');
    const { markdown } = convertConversation(main, '/work');
    assert.match(markdown, /# Subagent: x1/);
    assert.match(markdown, /subagent finding/);
  });

  it('stops if a subagent conversation cannot be read', () => {
    const main = file([userRow('hello')]);
    const sub = join(dir, main.split('/').pop().replace('.jsonl', ''), 'subagents');
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, 'agent-bad.jsonl'), 'broken\n' + JSON.stringify(userRow('x')) + '\n');
    assert.throws(() => convertConversation(main, '/work'), /agent-bad.*line 1/);
  });

  it('skips a subagent that has no messages yet', () => {
    const main = file([userRow('hello')]);
    const sub = join(dir, main.split('/').pop().replace('.jsonl', ''), 'subagents');
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, 'agent-new.jsonl'), JSON.stringify({ type: 'progress' }) + '\n');
    writeFileSync(join(sub, 'agent-empty.jsonl'), '');
    const { markdown } = convertConversation(main, '/work');
    assert.match(markdown, /hello/);
    assert.doesNotMatch(markdown, /Subagent/);
  });

  it('leaves out an incomplete last line, but stops at any other bad line', () => {
    const result = convert([userRow('hello'), '{"type":"assis']);
    assert.equal(result.lastLineSkipped, true);
    assert.match(result.markdown, /hello/);
    assert.throws(() => convert(['\0\0\0', userRow('hello')]), /line 1/);
    assert.throws(() => convert([userRow('hello'), 'null']), /line 2/);
  });

  it('stops at formats it does not recognize', () => {
    assert.throws(() => convert([userRow('a'), { type: 'new-row', message: {} }]), /line 2.*new-row/);
    assert.throws(() => convert([userRow([{ type: 'new-block' }])]), /line 1.*new-block/);
    assert.throws(() => convert([claudeRow([{ type: 'new-block' }])]), /line 1.*new-block/);
    assert.throws(() => convert([{ type: 'user', message: {} }]), /line 1/);
    assert.throws(() => convert([{ type: 'mode' }]), /no messages/);
  });

  it('can stop at a line that was already reviewed', () => {
    const { markdown, throughLine } = convert([userRow('reviewed'), userRow('later')], { throughLine: 1 });
    assert.equal(throughLine, 1);
    assert.match(markdown, /reviewed/);
    assert.doesNotMatch(markdown, /later/);
  });
});
