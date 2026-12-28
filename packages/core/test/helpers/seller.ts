import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

type Data = Record<string, unknown>;
export type SellerCall = { method: string; data: Data; headers: Headers; body: string };
/** What the seller answers: a direct result, or a task with a state. */
export type SellerAnswer =
  | { data: unknown }
  | { state: string; id?: string; data?: unknown }
  | { status: number }
  | { raw: string };

const part = (data: unknown) => ({ data, mediaType: 'application/json' });

/** A seller agent that speaks A2A 1.0 with JSON-RPC. It does not use our library. */
export async function startSeller(answer: (call: SellerCall) => SellerAnswer) {
  const calls: SellerCall[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      const { id, method, params } = JSON.parse(body);
      const call: SellerCall = {
        method,
        data: params.message?.parts[0].data ?? {},
        headers: new Headers(request.headers as Record<string, string>),
        body,
      };
      calls.push(call);
      const reply = answer(call);
      if ('status' in reply) return response.writeHead(reply.status).end();
      response.setHeader('content-type', 'application/json');
      if ('raw' in reply) return response.end(reply.raw);
      const task = 'state' in reply && {
        id: reply.id ?? 'remote-1',
        contextId: 'context-1',
        status: { state: reply.state },
        ...(reply.data !== undefined && {
          artifacts: [{ artifactId: 'a', parts: [part(reply.data)] }],
        }),
      };
      const message = { messageId: 'm', role: 'ROLE_AGENT', parts: [part(reply.data)] };
      const result = method === 'GetTask' ? task : task ? { task } : { message };
      response.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/a2a`,
    calls,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}
/** Passes the test of the platform, and answers each order with `result`. */
export const goodSeller =
  (result: unknown) =>
  ({ data }: SellerCall): SellerAnswer => ({
    data: data.type === 'test' ? { challenge: data.challenge } : result,
  });
