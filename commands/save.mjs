#!/usr/bin/env node
/**
 * Scan a save, then commit and push it. Nothing enters the store until the scan passes. Input:
 *   { store, project, session, summary, parents, conversationId,
 *     sourceFolder?, throughLine?, stillInProgress?, resolutions?: { hide?, allow? } }
 * Any conversation except the current one must be previewed first. Use the preview's throughLine,
 * and set sourceFolder if it's from another folder.
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorWith, runCommand } from '../lib/command.mjs';
import { findConversation, removePreview } from '../lib/conversations.mjs';
import { convertConversation } from '../lib/converter.mjs';
import { commitPaths, getGitState, push, requireIdentity, sync } from '../lib/git-ops.mjs';
import { requireRegistration } from '../lib/local-config.mjs';
import { withStoreLock } from '../lib/lock.mjs';
import { stagingRoot } from '../lib/paths.mjs';
import { describe, hideSecrets, scan } from '../lib/secrets.mjs';
import {
  listSaves, newSaveId, projectExists, publishSave, requireStore, unpublishSave,
} from '../lib/store.mjs';
import * as check from '../lib/validate.mjs';

function readInput(input) {
  const resolutions = input.resolutions ?? {};
  return {
    store: check.name(input.store, 'store'),
    project: check.name(input.project, 'project'),
    session: check.name(input.session, 'session'),
    summary: check.text(input.summary, 'summary'),
    parents: check.stringList(input.parents, 'parents').map(check.saveId),
    conversationId: check.conversationId(input.conversationId),
    hide: check.stringList(resolutions.hide, 'resolutions.hide'),
    allow: check.stringList(resolutions.allow, 'resolutions.allow'),
  };
}

/** Both the current folder and the conversation's folder must belong to this project. */
function readSource(input, { store, project, conversationId }) {
  const here = requireRegistration(check.folder(process.cwd()), store, project);
  const folder = input.sourceFolder
    ? requireRegistration(check.folder(input.sourceFolder), store, project) : here;
  // Claude Code sets this variable for the scripts it runs.
  const currentId = process.env.CLAUDE_CODE_SESSION_ID;
  const isOther = folder !== here || Boolean(currentId && currentId !== conversationId);
  if (isOther && input.throughLine === undefined) {
    throw new Error('Preview this conversation first, then use its throughLine.');
  }
  const path = findConversation(conversationId, folder);
  return {
    folder,
    // Another agent may still be working, so only an explicit false means it's finished.
    stillInProgress: isOther ? input.stillInProgress !== false : input.stillInProgress === true,
    ...convertConversation(path, folder, { throughLine: input.throughLine }),
  };
}

function buildSave(options, source) {
  return {
    summary: options.summary.trim() + '\n',
    conversation: source.markdown,
    meta: {
      version: 1,
      timestamp: new Date().toISOString(),
      parents: options.parents,
      sourceFolder: source.folder,
      conversationId: options.conversationId,
      throughLine: source.throughLine,
      lastMessageAt: source.lastMessageAt,
      lastLineSkipped: source.lastLineSkipped,
      stillInProgress: source.stillInProgress,
      agent: source.agentVersion ? `Claude Code ${source.agentVersion}` : 'Claude Code',
      gitState: getGitState(source.folder),
    },
  };
}

function writeFiles(dir, save) {
  writeFileSync(join(dir, 'summary.md'), save.summary);
  writeFileSync(join(dir, 'conversation.md'), save.conversation);
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(save.meta, null, 2) + '\n');
}

/** Write and scan the files. Hidden values are removed, then everything is scanned again. */
function stageAndScan(dir, save, { hide, allow }) {
  writeFiles(dir, save);
  let findings = scan(dir);
  const ids = describe(findings).map(finding => finding.id);
  const secrets = findings.filter((_, i) => hide.includes(ids[i])).map(finding => finding.secret);
  if (secrets.length) {
    writeFiles(dir, hideSecrets(save, secrets));
    findings = scan(dir);
  }
  const blocked = describe(findings).filter(finding => !allow.includes(finding.id));
  if (blocked.length) {
    throw errorWith('Possible secrets were found, so nothing was saved.', { secretsFound: blocked });
  }
}

function checkParents({ store, project, session, parents }) {
  const ids = listSaves(store, project, session).map(save => save.id);
  const missing = parents.find(id => !ids.includes(id));
  if (missing) throw new Error(`Parent save ${missing} was not found in this session.`);
  if (ids.length && parents.length === 0) {
    throw new Error(`Session "${session}" already has saves. Load one to continue it, or use a new session name.`);
  }
}

function publish(repo, staged, options) {
  const { store, project, session } = options;
  const update = sync(repo);
  if (!projectExists(store, project)) throw new Error(`Project "${project}" was not found in this store.`);
  checkParents(options);
  const saveId = newSaveId();
  const dir = publishSave(staged, store, project, session, saveId);
  try {
    commitPaths(repo, [dir], `save: ${project}/${session} ${saveId}`);
  } catch (error) {
    unpublishSave(dir);
    throw error;
  }
  const pushed = update.synced ? push(repo) : { pushed: false, pushError: update.syncError };
  return { ok: true, saveId, ...pushed };
}

runCommand(async input => {
  const options = readInput(input);
  const repo = requireStore(options.store);
  requireIdentity(repo);
  const source = readSource(input, options);

  mkdirSync(stagingRoot(), { recursive: true, mode: 0o700 });
  const staged = mkdtempSync(join(stagingRoot(), 'save-'));
  try {
    chmodSync(staged, 0o700);
    stageAndScan(staged, buildSave(options, source), options);
    const result = await withStoreLock(repo, () => publish(repo, staged, options));
    removePreview(options.conversationId);
    return { ...result, stillInProgress: source.stillInProgress, lastMessageAt: source.lastMessageAt };
  } finally {
    rmSync(staged, { recursive: true, force: true }); // Already moved if the save worked.
  }
});
