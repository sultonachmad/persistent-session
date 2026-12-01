#!/usr/bin/env node
/**
 * persist:info — show current session's status in the context of persist saves.
 *
 * Stdin JSON:
 *   { store, project, session }
 *   Also accepts { folder } to auto-detect store + project.
 */
import { existsSync } from 'fs';
import { storePath } from '../lib/paths.mjs';
import { findStoreAndProject, readLocalConfig } from '../lib/local-config.mjs';
import { listSaveDetails, findLatestSaves, readMeta, listSessions } from '../lib/store.mjs';
import { getGitState } from '../lib/git-ops.mjs';

function out(obj) { process.stdout.write(JSON.stringify(obj, null, 2) + '\n'); }
function die(msg) { out({ ok: false, error: msg }); process.exit(1); }

async function main() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const input = JSON.parse(Buffer.concat(chunks).toString());

  let { store, project, session, folder } = input;

  // Auto-detect store + project from folder
  if (!store && folder) {
    const found = findStoreAndProject(folder);
    if (!found) die(`Folder "${folder}" is not registered. Run /persist:setup first.`);
    store = found.store;
    project = found.project;
  }

  if (!store || !project) die('store and project are required (or provide folder)');

  const sp = storePath(store);
  if (!existsSync(sp)) die(`Store "${store}" not found.`);

  // List registered folders for this project
  const config = readLocalConfig(store);
  const folders = (config.folders || {})[project] || [];

  if (!session) {
    // No session specified — show project-level info
    const sessions = listSessions(store, project);
    out({
      ok: true,
      store, project,
      folders,
      sessions: sessions.map(s => {
        const latest = findLatestSaves(store, project, s);
        return { name: s, isDiverged: latest.length > 1 };
      }),
    });
    return;
  }

  // Session-level info
  const saves = listSaveDetails(store, project, session);
  const latestSaves = findLatestSaves(store, project, session);
  const isDiverged = latestSaves.length > 1;

  // Current folder git state for comparison
  const cwd = folder || process.cwd();
  const currentGit = getGitState(cwd);

  // Compare with latest save(s) git state
  const comparisons = latestSaves.map(num => {
    const meta = readMeta(store, project, session, num);
    const savedGit = meta?.gitState;
    const diffs = [];
    if (savedGit && currentGit) {
      if (savedGit.branch !== currentGit.branch) diffs.push(`branch: ${savedGit.branch} → ${currentGit.branch}`);
      if (savedGit.commit !== currentGit.commit) diffs.push(`commit: ${savedGit.commit} → ${currentGit.commit}`);
      if (!savedGit.dirty && currentGit.dirty) diffs.push('uncommitted changes now present');
    }
    return { saveNumber: num, timestamp: meta?.timestamp, diffs };
  });

  out({
    ok: true,
    store, project, session,
    folders,
    saveCount: saves.length,
    latestSaves,
    isDiverged,
    comparisons,
    currentGit,
  });
}

main().catch(e => die(e.message));
