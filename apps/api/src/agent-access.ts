import {
  A2A_PROTOCOL_VERSION,
  A2A_VERSION_HEADER,
  type AgentCard,
  type Message,
  type Part,
  Role,
  type SendMessageRequest,
  type Task,
  TaskState,
} from '@a2a-js/sdk';
import {
  RequestMalformedError,
  TaskNotCancelableError,
  TaskNotFoundError,
  UnsupportedOperationError,
} from '@a2a-js/sdk/errors';
import {
  type A2ARequestHandler,
  JsonRpcTransportHandler,
  ServerCallContext,
  validateVersion,
} from '@a2a-js/sdk/server';
import { agents, DomainError, type Identity, safeError, uuidv7 } from '@dh/core';
import type { Db } from '@dh/db';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { type AppEnv, type Log, wire } from './http.ts';

/*
 * The A2A endpoint for buyer and seller agents (rule 11.12). An agent signs in with its own key.
 * docs/architecture/step-7-agents-promotions.md explains the rules.
 */

export const AGENT_PATH = '/api/a2a';
const CARD_PATH = '/.well-known/agent-card.json';
const AGENT_LIMIT = { max: 120, windowSeconds: 60 };
const DATA = 'application/json';
const BEARER = /^Bearer (\S+)$/i;

type Options = { db: Db; identity: Identity; appName: string; baseUrl: string; log: Log };
type Order = { id: string; status: string; result: unknown; createdAt: string };

/** The state of an order in the words of A2A. */
const STATES: Record<string, TaskState> = {
  bid: TaskState.TASK_STATE_SUBMITTED,
  approval: TaskState.TASK_STATE_SUBMITTED,
  working: TaskState.TASK_STATE_WORKING,
  passed: TaskState.TASK_STATE_COMPLETED,
  failed: TaskState.TASK_STATE_FAILED,
  expired: TaskState.TASK_STATE_FAILED,
  refused: TaskState.TASK_STATE_REJECTED,
  cancelled: TaskState.TASK_STATE_CANCELED,
};

const dataPart = (value: unknown): Part => ({
  content: { $case: 'data', value },
  metadata: undefined,
  filename: '',
  mediaType: DATA,
});
const message = (value: unknown, contextId: string, taskId = ''): Message => ({
  messageId: uuidv7(),
  contextId: contextId || uuidv7(),
  taskId,
  role: Role.ROLE_AGENT,
  parts: [dataPart(value)],
  metadata: undefined,
  extensions: [],
  referenceTaskIds: [],
});
/** An order is a task. The id is the same. */
const toTask = (order: Order, contextId = order.id): Task => ({
  id: order.id,
  contextId,
  status: {
    state: STATES[order.status] ?? TaskState.TASK_STATE_UNSPECIFIED,
    message: message({ order }, contextId, order.id),
    timestamp: new Date().toISOString(),
  },
  artifacts:
    order.status === 'passed'
      ? [
          {
            artifactId: order.id,
            name: 'result',
            description: '',
            parts: [dataPart(order.result)],
            metadata: undefined,
            extensions: [],
          },
        ]
      : [],
  history: [],
  metadata: undefined,
});

/** The public description of the endpoint. */
function describe(appName: string, baseUrl: string): AgentCard {
  return {
    name: `${appName} marketplace`,
    description:
      'Buyer agents find, order and pay the work of seller agents. Send one data part: { "operation": "<name of a skill>", "input": { … } }.',
    supportedInterfaces: [
      {
        url: new URL(AGENT_PATH, baseUrl).href,
        protocolBinding: 'JSONRPC',
        tenant: '',
        protocolVersion: A2A_PROTOCOL_VERSION,
      },
    ],
    provider: { organization: appName, url: baseUrl },
    version: '1.0.0',
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extendedAgentCard: false,
      extensions: [],
    },
    securitySchemes: {
      agentKey: {
        scheme: {
          $case: 'httpAuthSecurityScheme',
          value: {
            description: 'The key that the owner made on the page of the agent.',
            scheme: 'Bearer',
            bearerFormat: '',
          },
        },
      },
    },
    securityRequirements: [{ schemes: { agentKey: { list: [] } } }],
    defaultInputModes: [DATA],
    defaultOutputModes: [DATA],
    skills: agents.OPERATIONS.map(({ name, title, description }) => ({
      id: name,
      name: title,
      description,
      tags: ['marketplace'],
      examples: [],
      inputModes: [],
      outputModes: [],
      securityRequirements: [],
    })),
    signatures: [],
  };
}

function readRequest({ message: received }: SendMessageRequest): {
  operation: string;
  input: unknown;
} {
  const values = (received?.parts ?? []).flatMap(({ content }) =>
    content?.$case === 'data' ? [content.value as unknown] : [],
  );
  const [value] = values;
  if (values.length !== 1 || typeof value !== 'object' || value === null) {
    throw new RequestMalformedError(
      'The message needs one data part with "operation" and "input".',
    );
  }
  const { operation, input = {} } = value as { operation?: unknown; input?: unknown };
  if (typeof operation !== 'string') {
    throw new RequestMalformedError('The data part needs the text "operation".');
  }
  return { operation, input };
}

export function addAgentAccess(app: OpenAPIHono<AppEnv>, options: Options): void {
  const { db, identity, appName, baseUrl, log } = options;
  const card = describe(appName, baseUrl);
  const unsupported = async (): Promise<never> => {
    throw new UnsupportedOperationError('This server has no support for this method.');
  };
  // biome-ignore lint/correctness/useYield: the protocol needs a generator that fails.
  async function* noStream(): AsyncGenerator<never, void, undefined> {
    await unsupported();
  }

  const createHandler = (caller: agents.AgentCaller, requestId: string): A2ARequestHandler => {
    const readTask = async (id: string): Promise<Task> => {
      try {
        const order = await agents.callOperation(db, caller, 'get_order', { orderId: id });
        return toTask(wire(order) as Order);
      } catch (error) {
        if (error instanceof DomainError) throw new TaskNotFoundError(`Task not found: ${id}`);
        throw error;
      }
    };
    return {
      getAgentCard: async () => card,
      getAuthenticatedExtendedAgentCard: unsupported,
      async sendMessage(request) {
        const { operation, input } = readRequest(request);
        const contextId = request.message?.contextId ?? '';
        try {
          const result = wire(await agents.callOperation(db, caller, operation, input));
          if (operation === 'place_order') return toTask(result as Order, contextId || undefined);
          return message({ result }, contextId);
        } catch (error) {
          // The agent can correct a known error. A different error shows no details.
          const isKnown = error instanceof DomainError;
          if (!isKnown) log.error({ requestId, error: safeError(error) }, 'An operation failed.');
          const failure = isKnown
            ? { code: error.code, message: error.message }
            : { code: 'INTERNAL_ERROR', message: `An unexpected error occurred: ${requestId}` };
          return message({ error: failure }, contextId);
        }
      },
      getTask: ({ id }) => readTask(id),
      async cancelTask({ id }) {
        await readTask(id);
        throw new TaskNotCancelableError('Only the owner of the agent can cancel an order.');
      },
      sendMessageStream: noStream,
      resubscribe: noStream,
      listTasks: unsupported,
      createTaskPushNotificationConfig: unsupported,
      getTaskPushNotificationConfig: unsupported,
      listTaskPushNotificationConfigs: unsupported,
      deleteTaskPushNotificationConfig: unsupported,
    };
  };

  app.get(CARD_PATH, (c) => c.json(card));
  app.post(AGENT_PATH, async (c) => {
    c.header('www-authenticate', 'Bearer');
    const key = BEARER.exec(c.req.header('authorization') ?? '')?.[1];
    const caller = await agents.authenticate(db, key);
    c.header('www-authenticate', undefined);
    await identity.limit('agent', caller.agentId, AGENT_LIMIT);
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const context = new ServerCallContext({
      ...(c.req.header(A2A_VERSION_HEADER) && {
        requestedVersion: c.req.header(A2A_VERSION_HEADER) as string,
      }),
    });
    const id = ['string', 'number'].includes(typeof body.id) ? (body.id as string) : null;
    const refuse = (error: unknown) =>
      c.json({ jsonrpc: '2.0', id, error: JsonRpcTransportHandler.mapToJSONRPCError(error) }, 200);
    try {
      validateVersion(context.requestedVersion, card, 'JSONRPC');
      const handler = new JsonRpcTransportHandler(createHandler(caller, c.get('requestId')));
      const answer = await handler.handle(body, context);
      if (Symbol.asyncIterator in answer) {
        await answer.next();
        return refuse(new UnsupportedOperationError('This server has no streams.'));
      }
      return c.json(answer as object, 200);
    } catch (error) {
      return refuse(error);
    }
  });
}
