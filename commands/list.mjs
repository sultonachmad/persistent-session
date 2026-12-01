#!/usr/bin/env node
/**
 * List what's saved. Input: {}, { store }, { store, project } or { store, project, session }.
 * Add sync: true with a store to get new saves first.
 */
import { runCommand } from '../lib/command.mjs';
import { sync, unpushedCount } from '../lib/git-ops.mjs';
import { listStores } from '../lib/local-config.mjs';
import { withStoreLock } from '../lib/lock.mjs';
import { listProjects, listSessions, requireStore, sessionStatus } from '../lib/store.mjs';
import * as check from '../lib/validate.mjs';

function listStore(store, project, session) {
  if (session) return { session, ...sessionStatus(store, project, session) };
  if (project) {
    return {
      sessions: listSessions(store, project).map(name => {
        const { saves, latestSaves, isDiverged } = sessionStatus(store, project, name);
        return { name, saveCount: saves.length, lastSavedAt: saves.at(-1)?.timestamp, latestSaves, isDiverged };
      }),
    };
  }
  return {
    projects: listProjects(store).map(name => ({ name, sessionCount: listSessions(store, name).length })),
  };
}

runCommand(input => {
  if (input.store === undefined) {
    return { ok: true, stores: listStores().map(name => ({ name, projects: listProjects(name) })) };
  }
  const store = check.name(input.store, 'store');
  const project = input.project === undefined ? null : check.name(input.project, 'project');
  const session = input.session === undefined ? null : check.name(input.session, 'session');
  if (session && !project) throw new Error('project is required when session is set.');
  const repo = requireStore(store);
  return withStoreLock(repo, () => {
    const update = input.sync === true ? sync(repo) : {};
    return { ok: true, store, project, ...update, unpushed: unpushedCount(repo), ...listStore(store, project, session) };
  });
});
