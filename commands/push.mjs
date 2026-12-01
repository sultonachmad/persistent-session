#!/usr/bin/env node
/** Push any saves that haven't been pushed yet, without creating a new one. Input: { store } */
import { runCommand } from '../lib/command.mjs';
import { push, unpushedCount } from '../lib/git-ops.mjs';
import { withStoreLock } from '../lib/lock.mjs';
import { requireStore } from '../lib/store.mjs';
import * as check from '../lib/validate.mjs';

runCommand(input => {
  const repo = requireStore(check.name(input.store, 'store'));
  return withStoreLock(repo, () => {
    const result = push(repo);
    return { ok: result.pushed, error: result.pushError, ...result, unpushed: unpushedCount(repo) };
  });
});
