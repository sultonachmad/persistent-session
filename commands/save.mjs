#!/usr/bin/env node
/**
 * persist:save — write a Save (summary + conversation + meta), scan, commit, push.
 *
 * Stdin JSON:
 *   { store, project, session, summary, parentSave, agent,
 *     sessionId, crossFolder?, stillInProgress? }
 */
import { resolve } from 'path';
import { existsSync } from 'fs';
import { storePath, claudeDir, transcriptPath, encodePath } from '../lib/paths.mjs';
import { nextSaveNumber, writeSave } from '../lib/store.mjs';
import { getGitState, commitAndPush, pull } from '../lib/git-ops.mjs';
import { convertTranscript, convertSubagents } from '../lib/converter.mjs';
import { scanForSecrets } from '../lib/secrets.mjs';

function out(obj) { process.stdout.write(JSON.stringify(obj, null, 2) + '\n'); }
function die(msg) { out({ ok: false, error: msg }); process.exit(1); }

async function main() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const input = JSON.parse(Buffer.concat(chunks).toString());

  const { store, project, session, summary, parentSave, agent, sessionId } = input;
  const crossFolder = input.crossFolder || null;
  const stillInProgress = input.stillInProgress || false;
  const skipSecretScan = input._skipSecretScan || false;

  if (!store || !project || !session || !summary || !sessionId) {
    die('store, project, session, summary and sessionId are required');
  }

  const sp = storePath(store);
  if (!existsSync(sp)) die(`Store "${store}" not found.`);

  // Pull latest before saving (to get new save numbers from other laptops)
  pull(sp);

  // Determine source folder and transcript
  const sourceFolder = crossFolder || process.cwd();
  const tPath = transcriptPath(sourceFolder, sessionId);
  if (!existsSync(tPath)) {
    die(`Transcript not found: ${tPath}`);
  }

  // Convert conversation
  let conversation;
  try {
    const result = convertTranscript(tPath, sourceFolder);
    conversation = result.markdown;

    // Append subagent conversations
    const subs = convertSubagents(claudeDir(), sourceFolder, sessionId, sourceFolder);
    for (const sub of subs) {
      if (sub.markdown) {
        conversation += '\n---\n\n' + sub.markdown;
      }
    }
  } catch (e) {
    die(`Conversation conversion failed: ${e.message}`);
  }

  // Build metadata
  const gitState = getGitState(sourceFolder);
  const meta = {
    timestamp: new Date().toISOString(),
    parentSave: parentSave ?? null,
    sourceFolder,
    agent: agent || null,
    gitState,
    stillInProgress,
    sessionId,
  };

  // Determine save number
  const saveNum = nextSaveNumber(store, project, session);

  // Write files
  const saveDir = writeSave(store, project, session, saveNum, {
    summary,
    conversation,
    meta,
  });

  // Scan for secrets (can be skipped in tests)
  if (skipSecretScan) {
    // Commit and push directly
    const commitMsg = `save: ${project}/${session} #${saveNum}`;
    const result = commitAndPush(sp, commitMsg);
    if (!result.ok) die(result.error);
    out({ ok: true, saveNumber: saveNum, pushed: result.pushed, pushError: result.pushed ? undefined : result.error });
    return;
  }

  const scan = scanForSecrets(saveDir);
  if (!scan.ok) {
    // Remove the save directory since it failed scanning
    const { rmSync } = await import('fs');
    try { rmSync(saveDir, { recursive: true, force: true }); } catch { /* best effort */ }
    // Reset git state
    try {
      const { execSync } = await import('child_process');
      execSync('git checkout -- .', { cwd: sp });
    } catch { /* best effort */ }

    if (scan.findings) {
      out({ ok: false, secretsFound: scan.findings });
    } else {
      die(scan.error);
    }
    return;
  }

  // Commit and push
  const commitMsg = `save: ${project}/${session} #${saveNum}`;
  const result = commitAndPush(sp, commitMsg);

  if (!result.ok) die(result.error);

  out({
    ok: true,
    saveNumber: saveNum,
    pushed: result.pushed,
    pushError: result.pushed ? undefined : result.error,
  });
}

main().catch(e => die(e.message));
