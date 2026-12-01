#!/usr/bin/env node
/**
 * persist:setup — initialise a storage repo or register a folder.
 *
 * Stdin JSON actions:
 *   { action: "init-store", name, gitUrl }
 *   { action: "register-folder", store, project, folder, description? }
 *   { action: "list-stores" }
 */
import { mkdirSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { storePath, storeRoot } from '../lib/paths.mjs';
import { writeLocalConfig, readLocalConfig, registerFolder, listStores } from '../lib/local-config.mjs';
import { writeProjectJson, readProjectJson, listProjects } from '../lib/store.mjs';
import { clone, isGitRepo, getGitState, commitAndPush } from '../lib/git-ops.mjs';

function out(obj) { process.stdout.write(JSON.stringify(obj, null, 2) + '\n'); }
function die(msg) { out({ ok: false, error: msg }); process.exit(1); }

async function main() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const input = JSON.parse(Buffer.concat(chunks).toString());

  if (input.action === 'list-stores') {
    const stores = listStores().map(name => {
      const projects = listProjects(name);
      return { name, path: storePath(name), projects };
    });
    out({ stores });
    return;
  }

  if (input.action === 'init-store') {
    const { name, gitUrl } = input;
    if (!name || !gitUrl) die('name and gitUrl are required');
    const dest = storePath(name);
    if (existsSync(dest)) die(`Store "${name}" already exists at ${dest}`);
    mkdirSync(join(storeRoot()), { recursive: true });
    try {
      clone(gitUrl, dest);
    } catch (e) {
      die(`Clone failed: ${e.message}`);
    }
    // Set git identity if not inherited from global config
    try {
      const { execSync } = await import('child_process');
      execSync('git config user.email', { cwd: dest, encoding: 'utf8' });
    } catch {
      const { execSync } = await import('child_process');
      try { execSync('git config user.email "persistent-session@local"', { cwd: dest }); } catch { /* best effort */ }
      try { execSync('git config user.name "persistent-session"', { cwd: dest }); } catch { /* best effort */ }
    }
    // Ensure .gitignore excludes local.json
    const gi = join(dest, '.gitignore');
    if (!existsSync(gi)) {
      writeFileSync(gi, 'local.json\n');
    }
    // Create empty local.json
    writeLocalConfig(name, { folders: {} });
    // Create README if repo is fresh
    const readme = join(dest, 'README.md');
    if (!existsSync(readme)) {
      writeFileSync(readme, `# Persistent Session Store — ${name}\n\nManaged by the persistent-session skill. Do not edit files here by hand.\n`);
      commitAndPush(dest, `chore: initialise persistent-session store "${name}"`);
    }
    out({ ok: true, path: dest });
    return;
  }

  if (input.action === 'register-folder') {
    const { store, project, folder, description } = input;
    if (!store || !project || !folder) die('store, project and folder are required');
    const sp = storePath(store);
    if (!existsSync(sp)) die(`Store "${store}" not found. Run /persist:setup to initialise it.`);

    const isNew = !readProjectJson(store, project);
    if (isNew) {
      writeProjectJson(store, project, {
        name: project,
        description: description || '',
        createdAt: new Date().toISOString(),
      });
      commitAndPush(sp, `feat: add project "${project}"`);
    }

    registerFolder(store, project, folder);

    // Detect git remote for validation
    const gitState = getGitState(folder);
    out({ ok: true, isNew, gitRemote: gitState?.remote || null });
    return;
  }

  die(`Unknown action: ${input.action}`);
}

main().catch(e => die(e.message));
