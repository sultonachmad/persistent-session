#!/usr/bin/env node
/**
 * Get new saves, or read one. Input:
 *   { store, project, session }          Update the store, then list the saves.
 *   { store, project, session, saveId }  Read one save, without updating.
 */
import { runCommand } from '../lib/command.mjs';
import { compareGitState, getGitState, sync, unpushedCount } from '../lib/git-ops.mjs';
import { requireRegistration } from '../lib/local-config.mjs';
import { withStoreLock } from '../lib/lock.mjs';
import { readSave, requireStore, sessionStatus } from '../lib/store.mjs';
import * as check from '../lib/validate.mjs';

runCommand(input => {
  const store = check.name(input.store, 'store');
  const project = check.name(input.project, 'project');
  const session = check.name(input.session, 'session');
  const id = input.saveId === undefined ? null : check.saveId(input.saveId);
  const repo = requireStore(store);
  // Otherwise, work content could be loaded into a personal folder and saved to a personal store.
  requireRegistration(check.folder(process.cwd()), store, project);
  return withStoreLock(repo, () => {
    if (id) {
      const save = readSave(store, project, session, id);
      return { ok: true, ...save, gitDifferences: compareGitState(save.meta.gitState, getGitState(process.cwd())) };
    }
    const update = sync(repo);
    const status = sessionStatus(store, project, session);
    if (status.saves.length === 0 && update.synced) {
      throw new Error(`Session "${session}" has no saves in project "${project}".`);
    }
    return { ok: true, ...update, unpushed: unpushedCount(repo), ...status };
  });
});
