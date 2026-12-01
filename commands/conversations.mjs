#!/usr/bin/env node
/**
 * Find a conversation from another registered folder. Input is one of:
 *   { action: "list", store, project, folder }
 *   { action: "preview", store, project, folder, conversationId }
 */
import { runCommand } from '../lib/command.mjs';
import { listConversations, previewConversation } from '../lib/conversations.mjs';
import { requireRegistration } from '../lib/local-config.mjs';
import * as check from '../lib/validate.mjs';

runCommand(input => {
  const store = check.name(input.store, 'store');
  const project = check.name(input.project, 'project');
  const folder = requireRegistration(check.folder(input.folder), store, project);
  if (input.action === 'list') return { ok: true, folder, conversations: listConversations(folder) };
  if (input.action === 'preview') {
    return { ok: true, folder, ...previewConversation(check.conversationId(input.conversationId), folder) };
  }
  throw new Error('Unknown conversations action.');
});
