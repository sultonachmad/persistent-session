#!/usr/bin/env node
/**
 * persist:list — show projects, sessions, saves.
 *
 * Stdin JSON:
 *   {}                                       → list all stores + projects
 *   { store }                                → list projects in a store
 *   { store, project }                       → list sessions in a project
 *   { store, project, session }              → list saves in a session
 */
import { listStores } from '../lib/local-config.mjs';
import { storePath } from '../lib/paths.mjs';
import { listProjects, listSessions, listSaveDetails, findLatestSaves } from '../lib/store.mjs';

function out(obj) { process.stdout.write(JSON.stringify(obj, null, 2) + '\n'); }
function die(msg) { out({ ok: false, error: msg }); process.exit(1); }

async function main() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const input = JSON.parse(Buffer.concat(chunks).toString());

  const { store, project, session } = input;

  // Level: saves in a session
  if (store && project && session) {
    const saves = listSaveDetails(store, project, session);
    const latestSaves = findLatestSaves(store, project, session);
    out({ ok: true, store, project, session, saves, latestSaves, isDiverged: latestSaves.length > 1 });
    return;
  }

  // Level: sessions in a project
  if (store && project) {
    const sessions = listSessions(store, project);
    const details = sessions.map(s => {
      const latest = findLatestSaves(store, project, s);
      return { name: s, saveCount: listSaveDetails(store, project, s).length, isDiverged: latest.length > 1 };
    });
    out({ ok: true, store, project, sessions: details });
    return;
  }

  // Level: projects in a store
  if (store) {
    const projects = listProjects(store);
    const details = projects.map(p => {
      const sessions = listSessions(store, p);
      return { name: p, sessionCount: sessions.length };
    });
    out({ ok: true, store, projects: details });
    return;
  }

  // Level: all stores
  const stores = listStores().map(name => {
    const projects = listProjects(name);
    return { name, path: storePath(name), projectCount: projects.length };
  });
  out({ ok: true, stores });
}

main().catch(e => die(e.message));
