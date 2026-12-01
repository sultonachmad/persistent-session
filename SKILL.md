---
name: persistent-session
description: "Continue work or ideas across folders and laptops. Save a session's summary and conversation to a private git repo, then load it anywhere else. Commands: /persist:save, /persist:load, /persist:setup, /persist:list, /persist:info."
---

# persistent-session

Continue a line of work or an idea from another folder or laptop without explaining it again. Each Session belongs to a named Project, and each Save is permanent — later Saves never replace earlier ones.

See `GLOSSARY.md` in the project root for precise definitions of Project, Folder, Session, Save, Summary, Diverged, and Load.

---

## `/persist:setup` — Configure storage or register a folder

### First: check existing stores

```bash
node "${CLAUDE_SKILL_DIR}/commands/setup.mjs" <<'PERSIST_JSON'
{"action": "list-stores"}
PERSIST_JSON
```

If the response has no stores, or the user wants to add one, proceed to **Add a store**. Otherwise proceed to **Register a folder**.

### Add a store

Ask the user for:
1. A short name for this store (e.g. `personal`, `work`). Lowercase, no spaces.
2. The git URL of the private storage repo.

```bash
node "${CLAUDE_SKILL_DIR}/commands/setup.mjs" <<'PERSIST_JSON'
{"action": "init-store", "name": "<short-name>", "gitUrl": "<git-url>"}
PERSIST_JSON
```

Display the result. If it fails, show the error and stop.

### Register a folder

The current working directory is the folder to register. Ask the user:
1. Which store to use. **There is no default — always ask.**
2. The project name. Suggest one based on the directory name or git remote, but let the user override.

```bash
node "${CLAUDE_SKILL_DIR}/commands/setup.mjs" <<'PERSIST_JSON'
{"action": "register-folder", "store": "<store>", "project": "<project>", "folder": "<cwd>"}
PERSIST_JSON
```

If the project already exists and the script reports a git remote that differs from this folder's remote, warn the user and ask for confirmation before proceeding. Display whether the project is new or existing.

---

## `/persist:save` — Save the current session

### Step 1: Resolve store, project, and session

Run `list-stores` to find whether the current folder is already registered:

```bash
node "${CLAUDE_SKILL_DIR}/commands/setup.mjs" <<'PERSIST_JSON'
{"action": "list-stores"}
PERSIST_JSON
```

If the folder is not registered, run `/persist:setup` first.

Once resolved, ask the user for a **session name** — short, kebab-case. If this project already has sessions, show them and let the user pick an existing one or create a new one.

### Step 2: Determine parent save

If continuing an existing session, the parent save is the save the user loaded from (if they ran `/persist:load` earlier in this conversation) or the latest save. If this is the first save in a new session, parent is `null`.

### Step 3: Ask about cross-folder conversation (optional)

Ask: *"Do you want to include a conversation from another folder on this laptop?"*

If yes, ask which folder (show the project's registered folders). The script will read that folder's most recent Claude transcript. Set `crossFolder` to that path. If the other agent is still running, set `stillInProgress` to `true`.

If no, `crossFolder` is `null`.

### Step 4: Generate the Summary

Write the summary covering the **entire session so far** — not just this conversation. If there is a parent save, incorporate its summary content and add what's new.

Use exactly these sections. Omit any section that genuinely does not apply; do not write "N/A".

```markdown
## Goal or issue
What you want to achieve and why.

## Current status and results
What is finished, what is still in progress, what has been verified.

## Findings
Facts and problems discovered, with where each came from.

## Decisions
What was chosen and why, including rejected alternatives.

## What didn't work
So the next agent does not try it again.

## Open questions
Unresolved issues.

## Next step
One specific action to start with.

## References
Links and files. Use paths relative to the project folder where possible.
```

**The summary must be under 1,000 words.** Be concrete and specific, not vague.

### Step 5: Review

Show the full summary to the user. Tell them which store and project it will be pushed to. Ask: *"Save this? (yes / edit)"*

Wait for approval. If the user edits, incorporate changes and show again. **Never save without explicit approval.**

### Step 6: Save

After approval, call the save script. Escape the summary for JSON (newlines as `\n`, quotes as `\"`):

```bash
node "${CLAUDE_SKILL_DIR}/commands/save.mjs" <<'PERSIST_JSON'
{
  "store": "<store>",
  "project": "<project>",
  "session": "<session>",
  "summary": "<summary-text>",
  "parentSave": <number-or-null>,
  "agent": "Claude Code <version>",
  "sessionId": "${CLAUDE_SESSION_ID}",
  "crossFolder": <path-string-or-null>,
  "stillInProgress": <true-or-false>
}
PERSIST_JSON
```

### Step 7: Report result

- If `secretsFound` is returned: show each finding's type and file (never the value). Ask the user to remove the secret and try again, or cancel.
- If `pushed` is `true`: **"✅ Save #N ready on your other laptop."**
- If `pushed` is `false`: **"⚠️ NOT PUSHED — saved locally only. Error: <pushError>. Run `/persist:save` again when you're online to retry."**

---

## `/persist:load` — Load a session from another folder or laptop

### Step 1: Pull and get saves

Resolve store and project (same as save step 1). Ask which session to load, or accept it as an argument.

```bash
node "${CLAUDE_SKILL_DIR}/commands/load.mjs" <<'PERSIST_JSON'
{"store": "<store>", "project": "<project>", "session": "<session>"}
PERSIST_JSON
```

### Step 2: Handle offline or diverged

- If `offline` is `true`: warn the user: *"⚠️ Could not reach the remote. Saves on this laptop may be out of date. Continue anyway?"* Stop if they decline.
- If `isDiverged` is `true`: show all latest saves with their number, timestamp, source folder, and a one-line summary. Ask which save to continue from.
- If not diverged: use the single latest save.

### Step 3: Read the chosen save

```bash
node "${CLAUDE_SKILL_DIR}/commands/load.mjs" <<'PERSIST_JSON'
{"store": "<store>", "project": "<project>", "session": "<session>", "saveNumber": <N>}
PERSIST_JSON
```

### Step 4: Present context

1. Read the returned summary and present it as the session context.
2. If the current folder has a git repo, compare its branch and commit with the save's recorded git state. Report any differences: *"Note: this folder is on branch X (commit abc), but the save was made on branch Y (commit def)."*
3. Tell the user: *"The saved conversation is available at `<conversationPath>` if you need to search it for details."*
4. If `stillInProgress` is `true` on the save: *"⚠️ This save was marked as still in progress when it was created."*

### Step 5: Continue

Proceed to work from the summary. The loaded save number is this conversation's parent save for the next `/persist:save`.

---

## `/persist:list` — Show projects, sessions, and saves

```bash
node "${CLAUDE_SKILL_DIR}/commands/list.mjs" <<'PERSIST_JSON'
{}
PERSIST_JSON
```

Or scoped to a store or project:

```bash
node "${CLAUDE_SKILL_DIR}/commands/list.mjs" <<'PERSIST_JSON'
{"store": "<store>"}
PERSIST_JSON
```

```bash
node "${CLAUDE_SKILL_DIR}/commands/list.mjs" <<'PERSIST_JSON'
{"store": "<store>", "project": "<project>"}
PERSIST_JSON
```

Present results as a readable table or tree. For each session, note if it is Diverged and show save count.

---

## `/persist:info` — Show current session status

Requires that the user has loaded or saved a session in this conversation. If not, tell them to run `/persist:load` or `/persist:save` first.

```bash
node "${CLAUDE_SKILL_DIR}/commands/info.mjs" <<'PERSIST_JSON'
{"store": "<store>", "project": "<project>", "session": "<session>"}
PERSIST_JSON
```

Present: last save number and timestamp, whether the session is Diverged, current git state vs last save's git state, registered folders for this project on this laptop.

---

## Rules

- **Never save without user review.** Always show the summary and destination before saving.
- **No default store.** Always confirm which store when the folder is not yet registered.
- **Summary covers the whole session**, not just the latest conversation. Incorporate prior saves.
- **Keep summaries under 1,000 words.** Be concrete, not vague.
- **Omit empty sections** rather than writing "N/A" for every one.
- **Use relative paths** in summaries where possible, since folders differ across laptops.
- **This skill does not move code.** It records git state but never commits, pushes, or modifies the project repo.
- **Pass JSON to scripts via quoted heredoc** (`<<'PERSIST_JSON'`) to avoid shell escaping issues.
- **Track the parent save** across a conversation. When the user loads save #3, then later saves, the new save's parent is 3.
