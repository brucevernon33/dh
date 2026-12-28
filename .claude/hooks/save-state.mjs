/*
 * Saves the state of the work without the model. Claude cannot run a tool after a usage limit,
 * so a hook must do it. `.claude/settings.json` runs this file for these events:
 *
 * - SessionStart: tells the new session how the last one stopped.
 * - Stop: saves the state. If code changed and the handover did not, it asks Claude one time.
 * - StopFailure (a usage limit or an API error), PreCompact, SessionEnd: saves the state.
 *
 * It updates the code graph and the automatic part of docs/HANDOVER.md. That part contains only
 * names of tasks and files. It never contains text of the conversation.
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const HANDOVER = join(root, 'docs/HANDOVER.md');
const STATE = join(root, '.claude/state/save-state.json');
const TASKS = join(root, '.taskmaster/tasks/tasks.json');
const MEMORY_URL = process.env.CLAUDE_MEM_URL || 'http://127.0.0.1:37700';
const START = '<!-- auto:start -->';
const END = '<!-- auto:end -->';
/** These files are not product code. */
const IGNORED =
  /^(docs\/HANDOVER\.md$|\.taskmaster\/|\.playwright|\.claude\/(skills|commands|state)\/)/;
const MAX_FILES = 12;

const hash = (data) => createHash('sha1').update(data).digest('hex');
const attempt = (work, fallback) => {
  try {
    return work();
  } catch {
    return fallback;
  }
};
const read = (path) => attempt(() => readFileSync(path, 'utf8'), '');
function save(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

/** The path and the hash of each file that git knows or could add. */
function listCode() {
  const options = { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 };
  const names = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], options);
  const entries = [...new Set(names.split('\0'))]
    .filter((name) => name && !IGNORED.test(name))
    .map((name) => [name, attempt(() => hash(readFileSync(join(root, name))), null)])
    .filter(([, value]) => value !== null);
  return Object.fromEntries(entries);
}

function changedFiles(before, after) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((name) => before[name] !== after[name]).sort();
}

function splitHandover(text) {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start < 0 || end < start) return text.trimEnd();
  return `${text.slice(0, start)}${text.slice(end + END.length)}`.trimEnd();
}

function activeTasks() {
  return attempt(
    () => {
      const tags = Object.values(JSON.parse(readFileSync(TASKS, 'utf8')));
      const tasks = tags.flatMap((tag) => tag.tasks ?? []);
      const active = tasks
        .filter((task) => task.status === 'in-progress')
        .flatMap((task) => [
          `${task.id} ${task.title}`,
          ...(task.subtasks ?? [])
            .filter((subtask) => !['done', 'cancelled'].includes(subtask.status))
            .map((subtask) => `${task.id}.${subtask.id} ${subtask.title} (${subtask.status})`),
        ]);
      const done = tasks.filter((task) => task.status === 'done').length;
      return { active, summary: `${done} of ${tasks.length} done` };
    },
    { active: [], summary: 'the task file is not readable' },
  );
}

async function updateGraph() {
  try {
    const options = { cwd: root, timeout: 40_000, maxBuffer: 8 * 1024 * 1024 };
    await promisify(execFile)('code-review-graph', ['update'], options);
    return 'updated';
  } catch {
    return 'the update failed. Run `code-review-graph build`';
  }
}

async function memoryStatus() {
  try {
    const response = await fetch(`${MEMORY_URL}/api/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok ? 'the worker operates' : `the worker gives status ${response.status}`;
  } catch {
    return 'the worker does not operate. Run `claude-mem start`';
  }
}

function automaticPart({ event, reason, sessionId, files, graph, memory }) {
  const { active, summary } = activeTasks();
  const shown = files.slice(0, MAX_FILES).map((name) => `  - \`${name}\``);
  if (files.length > MAX_FILES) shown.push(`  - and ${files.length - MAX_FILES} more`);
  return [
    START,
    '## Automatic state',
    '',
    'A hook writes this part. Do not change it. The text above is by Claude and can be older.',
    '',
    `- Saved: ${new Date().toISOString().slice(0, 16)}Z, event ${event}${reason ? ` (${reason})` : ''}`,
    `- Continue the session: \`claude --resume ${sessionId}\``,
    `- Tasks: ${summary}. In progress:`,
    ...(active.length > 0 ? active.map((task) => `  - ${task}`) : ['  - none']),
    `- Code graph: ${graph}`,
    `- claude-mem: ${memory}`,
    `- Files that changed after the last handover text: ${files.length}`,
    ...shown,
    END,
    '',
  ].join('\n');
}

async function main() {
  const input = attempt(() => JSON.parse(readFileSync(0, 'utf8')), {});
  const event = input.hook_event_name ?? 'manual';
  const state = attempt(() => JSON.parse(readFileSync(STATE, 'utf8')), null);
  const code = listCode();
  const codeHash = hash(JSON.stringify(code));
  const text = splitHandover(read(HANDOVER));
  const textHash = hash(text);
  const tasksHash = hash(read(TASKS));

  // The first run: the present code is the start point.
  const base = state ?? {
    handoverHash: textHash,
    handoverCode: code,
    savedCode: codeHash,
    tasksHash,
  };
  if (event === 'SessionStart') {
    if (state?.failure) {
      console.log(
        `The last session stopped because of "${state.failure}" at ${state.failedAt}. ` +
          'Its work is possibly not complete. Read docs/HANDOVER.md, and examine the files in its automatic part.',
      );
    }
    save(STATE, JSON.stringify({ ...base, failure: null }));
    return;
  }

  const isNewText = base.handoverHash !== textHash;
  const reference = isNewText ? code : base.handoverCode;
  const files = changedFiles(reference, code);
  const isFailure = event === 'StopFailure';
  const reason = String(input.error ?? input.trigger ?? input.reason ?? '')
    .replace(/[^\w-]/g, '')
    .slice(0, 40);
  const isChanged = base.savedCode !== codeHash || base.tasksHash !== tasksHash || isNewText;

  if (event !== 'Stop' || isChanged) {
    const isCodeNew = base.savedCode !== codeHash || isFailure;
    const [graph, memory] = await Promise.all([
      isCodeNew ? updateGraph() : 'updated',
      memoryStatus(),
    ]);
    const sessionId = String(input.session_id ?? '').replace(/[^\w-]/g, '');
    const part = automaticPart({ event, reason, sessionId, files, graph, memory });
    // The graph update takes time. Keep an edit that a person made during it.
    save(HANDOVER, `${splitHandover(read(HANDOVER))}\n\n${part}`);
  }
  save(
    STATE,
    JSON.stringify({
      handoverHash: textHash,
      handoverCode: reference,
      savedCode: codeHash,
      tasksHash,
      failure: isFailure ? reason || 'an API error' : (state?.failure ?? null),
      failedAt: isFailure ? new Date().toISOString() : (state?.failedAt ?? null),
    }),
  );

  const isWaiting = (input.background_tasks ?? []).length > 0;
  if (event === 'Stop' && !input.stop_hook_active && !isWaiting && files.length > 0) {
    console.log(
      JSON.stringify({
        decision: 'block',
        reason:
          `${files.length} file(s) changed after the last handover text. Do section 4 of CLAUDE.md now: ` +
          'update the text of docs/HANDOVER.md above the automatic part, and set the status of the tasks in ' +
          'Taskmaster. If the change is not important, write one line about it. Then stop.',
      }),
    );
  }
}

// A fault in this file must not stop the work of the user.
main().catch((error) => console.error(`save-state: ${error.message}`));
