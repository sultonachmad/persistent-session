#!/usr/bin/env node
/**
 * persist:load — pull saves and return session info or a specific save's content.
 *
 * Stdin JSON:
 *   { store, project, session }                 → list saves + pull
 *   { store, project, session, saveNumber: N }  → return save N's content
 */
import { existsSync } from 'fs';
import { storePath } from '../lib/paths.mjs';
import {
  listSaveDetails, findLatestSaves, readSummary, readConversation,
  readMeta, conversationPath,
} from '../lib/store.mjs';
import { pull } from '../lib/git-ops.mjs';

function out(obj) { process.stdout.write(JSON.stringify(obj, null, 2) + '\n'); }
function die(msg) { out({ ok: false, error: msg }); process.exit(1); }

async function main() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const input = JSON.parse(Buffer.concat(chunks).toString());

  const { store, project, session, saveNumber } = input;
  if (!store || !project || !session) die('store, project and session are required');

  const sp = storePath(store);
  if (!existsSync(sp)) die(`Store "${store}" not found.`);

  // Pull first
  const pullResult = pull(sp);
  const offline = pullResult.offline || false;

  if (saveNumber != null) {
    // Return a specific save's content
    const summary = readSummary(store, project, session, saveNumber);
    if (summary == null) die(`Save #${saveNumber} not found.`);
    const meta = readMeta(store, project, session, saveNumber);
    const convPath = conversationPath(store, project, session, saveNumber);
    out({
      ok: true,
      offline,
      summary,
      conversationPath: convPath,
      meta,
    });
    return;
  }

  // List all saves
  const saves = listSaveDetails(store, project, session);
  const latestSaves = findLatestSaves(store, project, session);
  const isDiverged = latestSaves.length > 1;

  out({ ok: true, offline, saves, latestSaves, isDiverged });
}

main().catch(e => die(e.message));
