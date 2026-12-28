import { describe, expect, it } from 'vitest';
import { createConnector } from './connector.ts';

const schema = { type: 'object', properties: {}, required: [], additionalProperties: false };
const prompt = { system: 'The rules.', text: 'The text.', schema };

function fake(answer: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const doFetch = async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Response.json(answer);
  };
  return { calls, doFetch: doFetch as typeof fetch };
}
const claude = (extra = {}) => ({
  stop_reason: 'end_turn',
  content: [
    { type: 'thinking', thinking: '' },
    { type: 'text', text: '{"a":1}' },
  ],
  ...extra,
});

describe('the Claude provider', () => {
  it('sends the schema to the Messages API and reads the text', async () => {
    const { calls, doFetch } = fake(claude());
    const connector = createConnector({ keys: { anthropic: 'key' }, fetch: doFetch });
    const setting = { provider: 'anthropic', model: 'claude-opus-5-6', endpoint: null } as const;
    expect(await connector.ask(setting, prompt)).toEqual({ a: 1 });
    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0]?.init.headers).toMatchObject({ 'x-api-key': 'key' });
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({
      model: 'claude-opus-5-6',
      system: 'The rules.',
      messages: [{ role: 'user', content: 'The text.' }],
      output_config: { format: { type: 'json_schema', schema } },
    });
  });

  it('refuses an answer that is not complete', async () => {
    for (const reason of ['max_tokens', 'refusal']) {
      const { doFetch } = fake(claude({ stop_reason: reason }));
      const connector = createConnector({ keys: { anthropic: 'key' }, fetch: doFetch });
      await expect(
        connector.ask({ provider: 'anthropic', model: 'm', endpoint: null }, prompt),
      ).rejects.toThrow(reason);
    }
  });
});

it.each([
  ['openai', 'gpt', null, 'https://api.openai.com/v1/chat/completions'],
  ['groq', 'llama', null, 'https://api.groq.com/openai/v1/chat/completions'],
  [
    'azure',
    'gpt',
    'https://shop.openai.azure.com/openai/v1/',
    'https://shop.openai.azure.com/openai/v1/chat/completions',
  ],
  [
    'bedrock',
    'openai.gpt-oss-120b',
    'https://bedrock-mantle.ap-south-1.api.aws',
    'https://bedrock-mantle.ap-south-1.api.aws/v1/chat/completions',
  ],
] as const)('%s gets a chat request', async (provider, model, endpoint, url) => {
  const { calls, doFetch } = fake({ choices: [{ message: { content: '```json\n{"a":1}\n```' } }] });
  const connector = createConnector({ keys: { [provider]: 'key' }, fetch: doFetch });
  expect(await connector.ask({ provider, model, endpoint }, prompt)).toEqual({ a: 1 });
  expect(calls[0]?.url).toBe(url);
  expect(String(calls[0]?.init.body)).toContain('additionalProperties');
  // A redirect could send the key to a different server.
  expect(calls[0]?.init.redirect).toBe('error');
});

it('sends a Claude model on Bedrock to the Messages API', async () => {
  const { calls, doFetch } = fake(claude());
  const connector = createConnector({ keys: { bedrock: 'key' }, fetch: doFetch });
  const endpoint = 'https://bedrock-mantle.us-east-1.api.aws';
  const model = 'anthropic.claude-opus-5-5';
  await connector.ask({ provider: 'bedrock', model, endpoint }, prompt);
  expect(calls[0]?.url).toBe(`${endpoint}/anthropic/v1/messages`);
});

describe('the address of a provider', () => {
  const connector = createConnector({
    keys: { azure: 'key', bedrock: 'key', custom: 'key' },
  });
  it.each([
    ['azure', 'https://example.com/openai/v1'],
    ['azure', 'https://openai.azure.com.example.com/openai/v1'],
    ['bedrock', 'https://example.com'],
    ['custom', 'http://example.com/v1'],
    ['custom', 'https://localhost/v1'],
    ['custom', 'https://127.0.0.1/v1'],
    ['custom', 'https://169.254.169.254/v1'],
    ['custom', 'https://[::1]/v1'],
    ['custom', 'https://server.internal/v1'],
  ] as const)('of %s cannot be %s', (provider, endpoint) => {
    expect(() => connector.check({ provider, model: 'm', endpoint })).toThrow();
  });
  it('can be a public address', () => {
    connector.check({ provider: 'custom', model: 'm', endpoint: 'https://ai.example.com/v1' });
  });
});
