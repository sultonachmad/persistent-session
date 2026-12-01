import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const WAIT_MS = 180_000;

/** Let only one command at a time change a store on this laptop. */
export async function withStoreLock(repo, action) {
  const path = join(repo, '.git', 'persistent-session.lock');
  const deadline = Date.now() + WAIT_MS;
  while (!acquire(path)) {
    if (Date.now() > deadline) {
      throw new Error(`Another command is still using this store. If none is running, delete ${path}`);
    }
    await wait(100);
  }
  try {
    return await action();
  } finally {
    rmSync(path, { force: true });
  }
}

function acquire(path) {
  try {
    writeFileSync(path, String(process.pid), { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const owner = readOwner(path);
  if (owner && !isRunning(owner)) {
    throw new Error(`A command stopped before it finished. Check the store, then delete ${path}`);
  }
  return false;
}

function readOwner(path) {
  try {
    return Number(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return 0; // It was just released.
    throw error;
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}
