import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

const script = new URL('./save-state.mjs', import.meta.url).pathname;
let root;
const file = (path) => join(root, path);
const write = (path, text) => writeFileSync(file(path), text);
const handover = () => readFileSync(file('docs/HANDOVER.md'), 'utf8');
const graphRuns = () =>
  readFileSync(file('../graph.log'), 'utf8').trim().split('\n').filter(Boolean).length;

function hook(event, extra = {}) {
  const result = spawnSync('node', [script], {
    input: JSON.stringify({ hook_event_name: event, session_id: 'session-1', ...extra }),
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: root,
      PATH: `${file('../bin')}:${process.env.PATH}`,
      CLAUDE_MEM_URL: 'http://127.0.0.1:9',
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), 'save-state-'));
  root = join(base, 'project');
  for (const path of ['src', 'docs', '.taskmaster/tasks', '../bin'])
    mkdirSync(file(path), { recursive: true });
  write('../graph.log', '');
  write(
    '../bin/code-review-graph',
    `#!/bin/sh\necho "$@" >> "${file('../graph.log')}"\necho "Files: 7"\n`,
  );
  chmodSync(file('../bin/code-review-graph'), 0o755);
  write('src/a.ts', 'one');
  write('docs/HANDOVER.md', '# Handover\n\nText by hand.\n');
  write(
    '.taskmaster/tasks/tasks.json',
    JSON.stringify({
      master: {
        tasks: [
          {
            id: '1',
            title: 'Foundation',
            status: 'in-progress',
            subtasks: [
              { id: 2, title: 'API server', status: 'in-progress' },
              { id: 1, title: 'Database', status: 'done' },
            ],
          },
          { id: '2', title: 'Money', status: 'pending', subtasks: [] },
        ],
      },
    }),
  );
  execFileSync('git', ['init', '-q'], { cwd: root });
  hook('SessionStart');
});
afterEach(() => rmSync(join(root, '..'), { recursive: true, force: true }));

test('a usage limit saves the reason, the tasks, the files and the graph', () => {
  write('src/a.ts', 'two');
  write('src/b.ts', 'new');
  const before = graphRuns();
  hook('StopFailure', { error: 'rate_limit' });
  const text = handover();
  assert.match(text, /Text by hand\./);
  assert.match(text, /StopFailure \(rate_limit\)/);
  assert.match(text, /1\.2 API server/);
  assert.doesNotMatch(text, /1\.1 Database/);
  assert.match(text, /src\/a\.ts/);
  assert.match(text, /src\/b\.ts/);
  assert.match(text, /claude --resume session-1/);
  assert.ok(graphRuns() > before);
});

test('an edit during the graph update stays', () => {
  write(
    '../bin/code-review-graph',
    `#!/bin/sh\nprintf '# Handover\\n\\nNew text.\\n' > "${file('docs/HANDOVER.md')}"\n`,
  );
  write('src/a.ts', 'two');
  hook('StopFailure', { error: 'rate_limit' });
  assert.match(handover(), /New text\./);
  assert.match(handover(), /StopFailure \(rate_limit\)/);
});

test('the next session gets the reason of the stop', () => {
  write('src/a.ts', 'two');
  hook('StopFailure', { error: 'rate_limit' });
  assert.match(hook('SessionStart'), /rate_limit/);
});

test('a second save replaces the automatic part', () => {
  write('src/a.ts', 'two');
  hook('StopFailure', { error: 'rate_limit' });
  hook('PreCompact', { trigger: 'auto' });
  assert.equal(handover().match(/auto:start/g).length, 1);
  assert.match(handover(), /PreCompact/);
  assert.ok(handover().split('\n').length < 40);
});

test('a stop with changed code asks for the handover one time', () => {
  write('src/a.ts', 'two');
  const reply = JSON.parse(hook('Stop', { stop_hook_active: false }));
  assert.equal(reply.decision, 'block');
  assert.match(reply.reason, /HANDOVER\.md/);
  assert.equal(hook('Stop', { stop_hook_active: true }), '');
});

test('a stop is quiet after a person or Claude updates the handover', () => {
  write('src/a.ts', 'two');
  write('docs/HANDOVER.md', '# Handover\n\nNew text.\n');
  assert.equal(hook('Stop', { stop_hook_active: false }), '');
  assert.equal(hook('Stop', { stop_hook_active: false }), '');
});

test('a stop without a change does nothing', () => {
  const text = handover();
  const before = graphRuns();
  assert.equal(hook('Stop', { stop_hook_active: false }), '');
  assert.equal(handover(), text);
  assert.equal(graphRuns(), before);
});

test('a stop that waits for background work does not ask', () => {
  write('src/a.ts', 'two');
  assert.equal(hook('Stop', { stop_hook_active: false, background_tasks: [{ id: 'x' }] }), '');
});

test('incorrect files do not stop the session', () => {
  write('.taskmaster/tasks/tasks.json', '{');
  write('src/a.ts', 'two');
  hook('StopFailure', { error: 'rate_limit' });
  assert.match(handover(), /rate_limit/);
});
