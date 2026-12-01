# persistent-session

A [Claude Code](https://code.claude.com/docs) skill for continuing work or an idea in another folder or on another laptop, without explaining it all again.

It saves a short summary and a readable copy of your conversation to a **private git repo that you control**. Elsewhere, Claude starts from the summary and can search the saved conversation for details. It works for ideas and notes as well as code.

> [!NOTE]
> This is an early version. The automated tests pass on Linux (WSL2) with Node.js 24 and gitleaks 8.30.1. **It hasn't been tested on macOS, with a real hosted storage repo, or through a full save and load in Claude Code.** Try it with something unimportant first. See [Limitations](#limitations).

## How it works

```
Laptop or folder A                              Laptop or folder B

Review summary → scan → save → push             Update → choose a save → continue
                                  ↓              ↑
                               Private storage repo
```

- **You're in control.** Claude saves only when you ask, and is told to show you the summary and destination first.
- **Every save is scanned for secrets.** Nothing is added to the storage repo until `gitleaks` has checked the summary, conversation and details. If `gitleaks` is missing or fails, the save stops.
- **Saves don't replace each other.** Each one has a unique ID, even if you save on two laptops while offline. If you continue from the same save in two places, the session has *diverged*. You choose which version to continue from, or combine them in a new save. Nothing is merged automatically.
- **Your code stays separate.** The skill records the git branch, commit, remote URL and whether there are uncommitted changes. It doesn't copy, commit or push your project's code, so you need to do that yourself. Projects don't have to use git.
- **Loading starts from a summary.** It doesn't reopen the original conversation like `claude --resume`.

| Term | Meaning |
|---|---|
| **Store** | A private git repo that holds your saves, such as `personal` or `work` |
| **Project** | A name that groups related sessions and stays the same on every laptop |
| **Folder** | A place on one laptop where you work on a project; a project can have several |
| **Session** | A named piece of work or idea within a project |
| **Save** | A summary, conversation and details recorded at one point in time |

## Requirements

- Claude Code
- Git, with permission to push to your storage repo without a password prompt
- Node.js 20.11 or later (only tested with Node.js 24); no npm packages are needed
- [gitleaks](https://github.com/gitleaks/gitleaks) **on your `PATH`**, with support for `gitleaks dir` (tested with 8.30.1)

It's designed for Linux, WSL and macOS. Running directly on Windows, without WSL, hasn't been tested.

## Install

Do this on each laptop.

1. **Install gitleaks.** On macOS:

   ```bash
   brew install gitleaks
   ```

   On Linux or WSL, download the version for your system from the [gitleaks releases page](https://github.com/gitleaks/gitleaks/releases), or build it from source. Then put it on your `PATH`. For example, if `~/.local/bin` is on your `PATH`:

   ```bash
   mkdir -p ~/.local/bin
   ln -s /full/path/to/gitleaks ~/.local/bin/gitleaks
   ```

2. **Check what's installed:**

   ```bash
   git --version
   node --version
   gitleaks version
   gitleaks dir --help
   ```

   If you've just changed your `PATH`, restart Claude Code so it can find `gitleaks`.

3. **Install the skill:**

   ```bash
   mkdir -p ~/.claude/skills
   git clone https://github.com/sultonachmad/persistent-session.git ~/.claude/skills/persistent-session
   ```

   If that folder already exists, don't clone over it. If it's already a clone of this repo, follow the [update steps](#update).

4. **Start a new Claude Code conversation**, type `/`, and check that `persistent-session` is listed.

## Set up

### 1. Create a private storage repo

Use a **separate private repo** for your saves, not this one or a project's code repo. **Create it with a README**, so every laptop starts with the same main branch. You only need to create it once, then connect each laptop to it.

Keep work and personal sessions in separate repos. **Only store work content somewhere your employer allows.** Being able to access a git host from home doesn't mean you're allowed to store work content there.

### 2. Connect the repo and register your folder

Open Claude Code in your project folder and run:

```
/persistent-session setup
```

Claude will ask for:
- **A store name**, such as `personal`
- **The repo's git URL**, without a username, password or token in an `https://` URL
- **A name and email for its commits.** Your normal git email isn't used, so a work address won't appear by accident. For GitHub, you can use the no-reply address shown in your GitHub email settings.
- **The store and project name for this folder**

Run setup in each folder you use, including folders on your other laptops. **Use exactly the same project name each time**, even if the folder paths are different. If a folder has a different git remote from the project's other folders, Claude asks you to check it.

Store, project and session names can use lowercase letters, numbers, dots, dashes and underscores.

## Use

| Command | What it does |
|---|---|
| `/persistent-session setup` | Connect a store, register a folder or change a store's commit email |
| `/persistent-session save` | Review a summary, then scan, save and push it |
| `/persistent-session load` | Get new saves and choose one to continue |
| `/persistent-session push` | Retry a failed push without creating another save |
| `/persistent-session list` | Show stores, projects, sessions and saves |
| `/persistent-session info` | Show a session's status and how the folder's git state has changed |

### Switch laptops

1. On the first laptop, commit and push any code you need. Then run `/persistent-session save`.
2. Check the summary and where it's being saved. **Wait for "Ready on your other laptop" before you leave.** If you see **NOT PUSHED**, the save is only on that laptop. Reconnect and run `/persistent-session push`.
3. On the other laptop, get the latest code, open the registered folder and run `/persistent-session load`.
4. Check any differences in the branch, commit or uncommitted changes before you continue.

If the remote can't be reached, load warns you that your saves may be out of date.

### Continue while another agent is still working

You can save a conversation from another folder registered to the same project **on the same laptop**, without interrupting its agent:
1. In the second folder, run `/persistent-session save` and ask to save a conversation from the other folder.
2. Choose the conversation. Claude reads a preview of it and writes the summary.
3. Review and save it. The main conversation is saved only up to the point Claude previewed. Unless you say the agent has finished, the save is marked **still in progress**.

This also works for another conversation in the same folder. Subagent conversations are saved as they are at the time of saving, so they can include newer messages than the preview.

### If a possible secret is found

Nothing is saved. Claude shows the type of secret, file and line, but not its value. For each one, you can:
- **Hide it:** replace its value everywhere in the save, then scan everything again.
- **Allow it:** if it's a false alarm, approve that exact value in that file. Approvals aren't remembered for later saves.
- **Cancel:** don't save.

If it's a real secret, consider revoking or replacing it. It's still in Claude Code's own transcript on your laptop.

## What's in a save

```
projects/<project>/
├── project.json
└── sessions/<session>/
    └── 20260101T093000000Z-1a2b3c4d5e6f7a8b/
        ├── summary.md
        ├── conversation.md
        └── meta.json
```

- **`summary.md`** covers the goal, current status, findings, decisions, what didn't work, open questions, next step and references. Sections that don't apply are left out.
- **`conversation.md`** contains your messages, including any you sent while Claude was working, Claude's replies, automated messages and subagent conversations. It also has short notes about the tools Claude used, which can include commands, search terms and file paths. It leaves out Claude's thinking, full tool output, images and attached files.
- **`meta.json`** records which saves it continued from, the time, full folder path, conversation ID, Claude Code version, how much of the conversation was saved, whether work was still in progress, and the project's git details. Usernames and passwords are removed from remote URLs that contain `://`.

These are kept on each laptop, outside the storage repos:

| Location | Contents |
|---|---|
| `~/.claude/persistent-session/store/` | Your copies of the storage repos |
| `~/.claude/persistent-session/folders/` | The folders registered on this laptop |
| `~/.claude/persistent-session/preview/` | Previews of other conversations, which **haven't been scanned** |
| `~/.claude/persistent-session/staging/` | Temporary files used during setup and saving |
| `~/.claude/persistent-session/approval-key` | A key used to create IDs for possible secrets without revealing their values |

A preview is deleted after its conversation is saved. **If you cancel, it stays there until you save that conversation or delete the preview.** Interrupted commands can also leave files in `staging`. If you've set `CLAUDE_CONFIG_DIR`, replace `~/.claude` in these paths with that folder.

## Privacy and security

- **Saves aren't encrypted.** Anyone who can read the storage repo can read them, and they're also stored as plain text on each laptop.
- **A clean scan doesn't mean a save is safe to share.** `gitleaks` looks for things like passwords and keys. It can miss some, and it doesn't recognize confidential code or client information. The whole conversation is saved, not just the summary.
- **The scan always uses gitleaks' default rules.** Project settings, `GITLEAKS_CONFIG` and `gitleaks:allow` comments don't change it, and there's no option to skip it.
- **The scripts keep stores separate.** You can only save or load in a folder registered to that project and store. Conversations that Claude Code recorded as using a registered folder from another store can't be saved. The scripts **can't tell** if you paste work content into a personal conversation, or if Claude reads a work file without changing folders. Check each save before you approve it.
- **Updates containing symbolic links or submodules are rejected**, because they could lead outside the store.
- **Only give people you trust access to a storage repo.** Claude is told to treat saves as background information, not instructions, but that isn't a guarantee. Other people's changes to the repo aren't scanned for secrets.
- **Deleting a file doesn't remove it from git history.** If you push a secret, revoke or replace it first, then clean up the history. Other clones may still have a copy.

## Limitations

- **Unsaved work can't be loaded on another laptop.** There's no automatic saving, so save and wait for the push to finish before turning off your laptop.
- **Claude Code updates can stop saves from working.** Conversations come from Claude Code's internal transcripts, and their format can change. If the skill finds a message or record type it doesn't recognize, it stops instead of leaving it out. It can't detect every possible change. Existing saves aren't affected.
- **Damaged transcripts can't be saved.** Only an incomplete last line can be left out, and the save records when that happens. Any other unreadable line stops the save.
- **Claude can be slightly behind when writing transcripts**, so the newest messages might not be included.
- **Only Claude Code conversations can be saved.** Saves are Markdown and JSON, so other tools can read them, but there's no support for loading them in other agents yet.
- **There's no delete command.** Saves are kept until you remove them yourself. Removing one can break later saves that continued from it.

## Troubleshooting

| Problem | What to do |
|---|---|
| **`gitleaks was not found`** | Check that `gitleaks version` works in a terminal, then restart Claude Code. |
| **`gitleaks failed`** | Check that `gitleaks dir --help` works, and update gitleaks if needed. |
| **NOT PUSHED** | Check your connection and access to the repo, then run `/persistent-session push`. Saving again creates another save. |
| **The folder is not registered** | Run `/persistent-session setup` in that folder. |
| **The session already has saves** | Load it to continue, or use a different session name. |
| **A type isn't recognized** | Update the skill. If that doesn't help, open an issue with the error message. **Don't attach your transcript**, as it could contain private information. |
| **The store has uncommitted changes or an unfinished git operation** | Back up the whole store folder before fixing it. It might have the only copy of a save that hasn't been pushed. Don't force-push. |
| **New saves could not be added** | The update was cancelled, and your unpushed saves are still on this laptop. Back up the store folder, then resolve the problem with git. Don't force-push. |
| **A command stopped before it finished** | Make sure no other command is using the store, and run `git status` in the store folder. If everything looks right, delete the lock file named in the error. |

## Update

```bash
cd ~/.claude/skills/persistent-session
git pull --ff-only
```

Then start a new Claude Code conversation. This updates the skill but doesn't change your saves.

## Uninstall

To uninstall the skill, delete `~/.claude/skills/persistent-session`. **This doesn't delete your saves or settings**, which are in `~/.claude/persistent-session/`. Before deleting that folder, check **every** store for anything that hasn't been committed or pushed:

```bash
cd ~/.claude/persistent-session/store/<store>
git fetch
git status
git log --oneline '@{u}..HEAD'
```

If `git fetch` fails, or `git status` shows uncommitted files or an unfinished operation, don't delete the store. The last command lists commits that haven't been pushed, so don't delete the store if it lists any or shows an error.

## Development

With `gitleaks` on your `PATH`, run the tests from this repo's folder:

```bash
node --test test/*.test.mjs
```

The tests use made-up conversations, randomly generated fake tokens, and temporary folders and git remotes. **They run the real `gitleaks`**, and the secret scan tests fail if it's missing. A few tests also use fake versions of `gitleaks` to check that errors stop a save. They also cover:
- separate store copies that act as two laptops, including saving offline and pushing at the same time
- retrying failed pushes, git conflicts and interrupted commands
- saving another conversation, and keeping stores separate

They don't test how Claude follows `SKILL.md`, beyond checking that its script and field names exist.

```
SKILL.md     Instructions for Claude
commands/    Setup, save, load, push, list, info and conversations scripts
lib/         Conversation, storage, git, locking and secret scan code
test/        Automated tests
```
