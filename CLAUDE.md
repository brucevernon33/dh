# Project instructions

## 1. Language: ASD-STE100 Simplified Technical English

Use Simplified Technical English (STE) when you think and when you write. This rule applies to replies, plans, documents, code comments, commit messages and pull requests.

- Write a maximum of 20 words in an instruction. Write a maximum of 25 words in a description.
- Give one instruction in each sentence. Start the instruction with a verb.
- Use the active voice. Use the simple present, simple past or simple future tense.
- Use one word for one meaning. Do not use a different word for the same thing.
- Use short, common words. Do not use idioms, slang or contractions.
- Do not use more than three nouns together.
- Use a list for three or more steps or items.
- Do not change code, commands, file names, quotations, error messages or product names.
- If the user asks for a different style or language, obey the user.

These rules are sufficient. Do not install a skill for STE.

## 2. Skills: use a skill only when it is necessary

Before each task, compare the task with the table. Then obey these rules:

- Load a skill only if it clearly applies to the task. This rule replaces the superpowers rule to load a skill for a small possibility.
- Do not load a skill for a question, a small edit or a simple command.
- Use one skill for each function. Load a second skill only if the first skill is not sufficient.
- Do not install a new skill if an installed skill can do the task. Ask the user before you install a new skill.

| Task | Use first | Use only if necessary |
|---|---|---|
| Unclear or large feature | `superpowers:brainstorming` | `superpowers:writing-plans` |
| New behavior in code | `superpowers:test-driven-development` | |
| Bug or test failure | `superpowers:systematic-debugging` | `debug-issue` (graph trace) |
| Find or understand code | `code-review-graph` MCP tools | `explore-codebase` |
| Refactor | `refactor-safely` | |
| Review of changes | `review-changes` | `superpowers:requesting-code-review` |
| Check before you say "done" | `superpowers:verification-before-completion` | |
| New UI: style, color, fonts | `ui-ux-pro-max` | |
| Improve or audit an existing UI | `impeccable` | `web-design-guidelines` |
| React or Next.js code | `vercel-react-best-practices` | `vercel-composition-patterns`, `vercel-react-view-transitions` |
| Look at or operate a web page | `agent-browser` | `playwright-cli` |
| Automatic browser tests | `playwright-cli` | |
| Make an MCP server (step 6) | `example-skills:mcp-builder` | |
| Deploy to Vercel (only if the user asks) | `deploy-to-vercel` | `vercel-optimize` |
| Tasks and dependencies | `task-master` CLI | Taskmaster MCP tools |
| Work from earlier sessions | `docs/HANDOVER.md` | `claude-mem` search |

## 3. Start of a task

Do these steps for a task that changes files. Do not do them for a question or a small edit.

1. Read `docs/HANDOVER.md`.
2. Run `task-master list`.
3. Set the applicable task to `in-progress`. If there is no task, add one with `task-master add-task --title "..." --description "..."`.
4. Use the graph to find code before you read full files. If the graph and the source do not agree, the source is correct.

Do not use the Taskmaster commands that call AI, such as `--prompt`, `parse-prd`, `expand` and `analyze-complexity`. They stop responding with the `claude-code` provider. Write the task text yourself, and use `--title` and `--description`.

## 4. End of each part and each run

A part is one subtask that is complete and that passes its checks. Do not wait for the end of the run, because a usage limit can stop the work at any time. After each part, do these steps in this sequence:

1. **Task list:** Run `task-master set-status --id=<id> --status=done`. Add a task or subtask for each item that remains.
2. **Handover:** Update the text of `docs/HANDOVER.md` above the automatic part. Replace old data. Keep the file shorter than 80 lines.

At the end of the run, also do these steps:

1. **Graph:** Run `code-review-graph update`. Run `code-review-graph build` if the update fails or if many files moved.
2. **Review:** Run `code-review-graph detect-changes --brief`. Correct each real problem.
3. **Memory:** Save only permanent facts and user decisions that the repository does not show. `claude-mem` records sessions automatically.

If a run is not successful, do not set the task to `done`. Write the failure and the next step in `docs/HANDOVER.md`.

In the last reply, tell the user which of these items you updated. If you did not do a step, give the reason.

### Automatic save

The hook `.claude/hooks/save-state.mjs` operates at each stop, usage limit, API error, context summary and session end. It does these tasks without the model:

- It updates the code graph.
- It writes the automatic part of `docs/HANDOVER.md`: the reason of the stop, the active tasks and the changed files. Do not change that part.
- At a normal stop, it asks one time for the handover text if files changed and the text did not.
- At the next start, it tells you if a limit or an error stopped the last session. Then examine the changed files first.

A hook cannot know if a task is complete. Thus, use subtasks and set their status after each part.

## 5. Safety

- Do not put secrets in the handover, the task list or the memory.
- Commit, push or deploy only when the user asks.
- Do not run `a.sh` unless the user asks. It deletes `~/.cache`, `/tmp`, and each `node_modules`, `dist` and `build` folder in the home directory. These folders contain parts of the installed tools.

The plugins `document-skills` and `example-skills` are off, because the project does not need them now. To turn one on, run `claude plugin enable <name>@anthropic-agent-skills --scope project`.

The Taskmaster reference is in the `.taskmaster` folder, in its own `CLAUDE.md`. Read it only when you must have more Taskmaster commands.
