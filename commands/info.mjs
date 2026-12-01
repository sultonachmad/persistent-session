#!/usr/bin/env node
/** Show a session's status and compare its latest saves with this folder. Input: { store, project, session } */
import { runCommand } from '../lib/command.mjs';
import { compareGitState, getGitState, unpushedCount } from '../lib/git-ops.mjs';
import { readFolders } from '../lib/local-config.mjs';
import { withStoreLock } from '../lib/lock.mjs';
import { requireStore, sessionStatus } from '../lib/store.mjs';
import * as check from '../lib/validate.mjs';

runCommand(input => {
  const store = check.name(input.store, 'store');
  const project = check.name(input.project, 'project');
  const session = check.name(input.session, 'session');
  const repo = requireStore(store);
  return withStoreLock(repo, () => {
    const { saves, latestSaves, isDiverged } = sessionStatus(store, project, session);
    const currentGit = getGitState(process.cwd());
    return {
      ok: true,
      folders: readFolders(store)[project] || [],
      saveCount: saves.length,
      latestSaves,
      isDiverged,
      unpushed: unpushedCount(repo),
      currentGit,
      comparisons: saves.filter(save => save.isLatest).map(save => ({
        saveId: save.id,
        timestamp: save.timestamp,
        gitDifferences: compareGitState(save.gitState, currentGit),
      })),
    };
  });
});
