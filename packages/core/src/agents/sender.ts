import {
  A2A_PROTOCOL_VERSION,
  A2A_VERSION_HEADER,
  type AgentCard,
  type Message,
  type Part,
  Role,
  type SendMessageResult,
  type Task,
  TaskState,
} from '@a2a-js/sdk';
import { JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import { type Db, schema, type Tx, withContext } from '@dh/db';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { DomainError } from '../errors.ts';
import { enqueue } from '../outbox/index.ts';
import { exchange, type SendOptions, sign } from '../partners/webhooks.ts';
import { type AgentCheck, type AgentData, readData } from './checks.ts';
import { completeOrder, failOrder, lockOrder } from './shared.ts';

/*
 * Sends the tasks to the seller agents with A2A 1.0 (rule 11.12), and reads their results.
 * A seller gets no address, name or key of the buyer.
 */

const { agentOffers, agentOrders, agents, agentTasks } = schema;

export type AgentSendOptions = SendOptions;

const MAX_ANSWER_BYTES = 1_000_000;
/** The seconds before the next question or attempt. The last value repeats until the time ends. */
const DELAYS = [5, 15, 30, 60, 120, 300];
const DATA = 'application/json';

/** `retry`: the seller did not answer. `wait`: the seller works. */
type Answer =
  | { type: 'result'; data: unknown }
  | { type: 'wait'; remoteId: string }
  | { type: 'retry'; code: string }
  | { type: 'refused' };

const dataOf = (parts: readonly Part[]): unknown =>
  parts.map(({ content }) => content).find((content) => content?.$case === 'data')?.value;

function readAnswer(answer: SendMessageResult): Answer {
  if (!('status' in answer)) return { type: 'result', data: dataOf((answer as Message).parts) };
  const { id, status, artifacts } = answer as Task;
  switch (status?.state) {
    case TaskState.TASK_STATE_COMPLETED: {
      const data = dataOf(artifacts.flatMap(({ parts }) => parts));
      return { type: 'result', data: data ?? dataOf(status.message?.parts ?? []) };
    }
    case TaskState.TASK_STATE_SUBMITTED:
    case TaskState.TASK_STATE_WORKING:
      return id && id.length <= 200 ? { type: 'wait', remoteId: id } : { type: 'refused' };
    default:
      // The platform cannot answer a question of the seller.
      return { type: 'refused' };
  }
}

type DueTask = {
  id: string;
  agentId: string;
  orderId: string | null;
  attempts: number;
  remoteId: string | null;
  dueAt: Date;
  url: string;
  secret: string;
  input: AgentData | null;
  checks: AgentCheck[] | null;
};

/** The first task of each seller. The seller sends the text of `challenge` back (rule 11.3). */
const testData = (id: string) => ({ type: 'test', challenge: id });

/**
 * The platform does not read the card of a seller, because a card can contain a different address.
 * The library needs the parameter only for the old protocol.
 */
const NO_CARD = { supportedInterfaces: [] as AgentCard['supportedInterfaces'] } as AgentCard;

/** Asks the seller. The id of the task is the id of the message, thus a repeat is visible. */
async function ask(task: DueTask, options: AgentSendOptions): Promise<Answer> {
  let code = 'ok';
  const factory = new JsonRpcTransportFactory({
    fetchImpl: async (_url, init) => {
      const body = String(init?.body ?? '');
      const timestamp = Math.floor(Date.now() / 1000);
      const result = await exchange(
        // The address of the database, not the address that the library gives.
        task.url,
        {
          ...Object.fromEntries(new Headers(init?.headers)),
          // The transport does not add the version. A seller without it expects the old protocol.
          [A2A_VERSION_HEADER]: A2A_PROTOCOL_VERSION,
          'user-agent': 'referral-agents/1',
          'webhook-id': task.id,
          'webhook-timestamp': String(timestamp),
          'webhook-signature': sign(task.secret, task.id, timestamp, body),
        },
        body,
        options,
        MAX_ANSWER_BYTES,
      );
      code = result.code;
      if (code !== 'ok') throw new Error(code);
      return new Response(result.answer, { headers: { 'content-type': DATA } });
    },
  });
  try {
    const transport = await factory.create(task.url, NO_CARD);
    if (task.remoteId) {
      return readAnswer(await transport.getTask({ tenant: '', id: task.remoteId }));
    }
    const data = task.orderId
      ? {
          type: 'order',
          orderId: task.orderId,
          input: task.input,
          checks: task.checks,
          dueAt: task.dueAt.toISOString(),
        }
      : testData(task.id);
    const part: Part = {
      content: { $case: 'data', value: data },
      metadata: undefined,
      filename: '',
      mediaType: DATA,
    };
    const answer = await transport.sendMessage({
      tenant: '',
      message: {
        messageId: task.id,
        contextId: '',
        taskId: '',
        role: Role.ROLE_USER,
        parts: [part],
        metadata: undefined,
        extensions: [],
        referenceTaskIds: [],
      },
      configuration: {
        acceptedOutputModes: [DATA],
        taskPushNotificationConfig: undefined,
        historyLength: 0,
        returnImmediately: true,
      },
      metadata: undefined,
    });
    return readAnswer(answer);
  } catch {
    return { type: 'retry', code: code === 'ok' ? 'answer_not_correct' : code };
  }
}

const isThis = ({ id, attempts }: DueTask) =>
  // A later attempt has its own result.
  and(
    eq(agentTasks.id, id),
    eq(agentTasks.attempts, attempts),
    inArray(agentTasks.status, ['pending', 'sent']),
  );

async function endTest(tx: Tx, task: DueTask, outcome: string): Promise<void> {
  const isPassed = outcome === 'ok';
  const changed = await tx
    .update(agentTasks)
    .set({ status: isPassed ? 'done' : 'failed', outcome })
    .where(isThis(task))
    .returning({ id: agentTasks.id });
  if (changed.length === 0) return;
  const [agent] = await tx
    .update(agents)
    .set({ testStatus: isPassed ? 'passed' : 'failed', testedAt: new Date() })
    .where(and(eq(agents.id, task.agentId), eq(agents.testStatus, 'waiting')))
    .returning({ userId: agents.userId });
  if (!agent) return;
  await enqueue(tx, {
    topic: 'agent.tested',
    payload: { userId: agent.userId, agentId: task.agentId },
    idempotencyKey: `agent.tested:${task.id}`,
  });
}

/** The end of an order without a correct result. */
async function endOrder(tx: Tx, orderId: string, reason: string): Promise<void> {
  const { order } = await lockOrder(tx, orderId);
  if (order.status === 'working') await failOrder(tx, order, 'failed', reason);
}

async function saveAnswer(tx: Tx, task: DueTask, answer: Answer): Promise<void> {
  if (answer.type === 'wait' || answer.type === 'retry') {
    const isLate = task.dueAt.getTime() <= Date.now();
    // `closeDue` ends an order that is late.
    if (isLate && !task.orderId) {
      return endTest(tx, task, answer.type === 'retry' ? answer.code : 'too_late');
    }
    await tx
      .update(agentTasks)
      .set(
        answer.type === 'wait'
          ? { status: 'sent', remoteId: answer.remoteId, outcome: 'working' }
          : { outcome: answer.code },
      )
      .where(isThis(task));
    return;
  }
  if (!task.orderId) {
    const { challenge } = testData(task.id);
    const isCorrect =
      answer.type === 'result' &&
      (answer.data as { challenge?: unknown } | null | undefined)?.challenge === challenge;
    return endTest(tx, task, isCorrect ? 'ok' : 'answer_not_correct');
  }
  if (answer.type === 'refused') return endOrder(tx, task.orderId, 'seller_refused');
  let result: AgentData;
  try {
    result = readData('result', answer.data);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return endOrder(tx, task.orderId, 'result_not_correct');
  }
  await completeOrder(tx, task.orderId, result);
  await tx.update(agentTasks).set({ status: 'done', outcome: 'ok' }).where(isThis(task));
}

/**
 * Sends the tasks that are due, and asks for the results. Returns how many tasks it tried.
 *
 * The first transaction counts the attempt and sets the time of the next one. Thus, a second worker
 * cannot take the same task, and a task of a worker that stopped goes out later.
 */
export async function sendTasks(
  db: Db,
  options: AgentSendOptions = {},
  onError?: (error: unknown) => void,
  limit = 10,
): Promise<number> {
  const due = await withContext(db, 'system', async (tx) => {
    const rows = await tx
      .select({
        id: agentTasks.id,
        agentId: agentTasks.agentId,
        orderId: agentTasks.orderId,
        attempts: agentTasks.attempts,
        remoteId: agentTasks.remoteId,
        dueAt: agentTasks.dueAt,
        url: agents.endpointUrl,
        secret: agents.secret,
        input: agentOrders.input,
        checks: agentOffers.checks,
      })
      .from(agentTasks)
      .innerJoin(agents, eq(agents.id, agentTasks.agentId))
      .leftJoin(agentOrders, eq(agentOrders.id, agentTasks.orderId))
      .leftJoin(agentOffers, eq(agentOffers.id, agentOrders.offerId))
      .where(
        and(
          inArray(agentTasks.status, ['pending', 'sent']),
          lte(agentTasks.nextAttemptAt, sql`now()`),
        ),
      )
      .orderBy(asc(agentTasks.nextAttemptAt))
      .limit(limit)
      .for('update', { of: agentTasks, skipLocked: true });
    for (const { id, attempts } of rows) {
      const seconds = DELAYS[Math.min(attempts, DELAYS.length - 1)] as number;
      await tx
        .update(agentTasks)
        .set({
          attempts: attempts + 1,
          nextAttemptAt: sql`now() + make_interval(secs => ${seconds})`,
        })
        .where(eq(agentTasks.id, id));
    }
    return rows.flatMap(({ url, secret, ...row }) =>
      url && secret ? [{ ...row, url, secret, attempts: row.attempts + 1 }] : [],
    );
  });
  await Promise.all(
    due.map(async (task) => {
      try {
        const answer = await ask(task, options);
        await withContext(db, 'system', (tx) => saveAnswer(tx, task, answer));
      } catch (error) {
        // One task must not stop the others. The next attempt has its time already.
        if (!onError) throw error;
        onError(error);
      }
    }),
  );
  return due.length;
}
