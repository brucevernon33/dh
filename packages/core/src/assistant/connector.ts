import { isIP } from 'node:net';
import { z } from 'zod';
import { ValidationError } from '../errors.ts';

export const AI_PROVIDERS = ['anthropic', 'openai', 'groq', 'azure', 'bedrock', 'custom'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export type AiSetting = { provider: AiProvider; model: string; endpoint: string | null };
/** `schema` is a JSON schema. The caller must examine the answer again. */
export type Prompt = { system: string; text: string; schema: object };

export type Connector = {
  /** The providers that have a key in the environment. */
  providers: AiProvider[];
  /** Throws a `ValidationError` if the setting cannot operate or is not safe. */
  check(setting: AiSetting): void;
  /** Returns the JSON value of the model. */
  ask(setting: AiSetting, prompt: Prompt): Promise<unknown>;
};
export type ConnectorOptions = {
  keys: { [Provider in AiProvider]?: string | undefined };
  /** Permits a custom provider on this computer. Production must not use it. */
  allowLocal?: boolean;
  fetch?: typeof fetch;
};

const MILLISECONDS = 30_000;
const MAX_TOKENS = 4000;
const FIXED: Partial<Record<AiProvider, string>> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
};
/** The key goes only to a server of the provider. */
const HOSTS: Partial<Record<AiProvider, RegExp>> = {
  azure: /^[a-z0-9-]+\.(openai|services\.ai)\.azure\.com$/,
  bedrock: /^bedrock-mantle\.[a-z0-9-]+\.api\.aws$/,
};
const PRIVATE_NAME = /(^|\.)(localhost|local|internal)$/;

const chatAnswer = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});
const claudeAnswer = z.object({
  stop_reason: z.string().nullable(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

function checkAddress({ provider, endpoint }: AiSetting, allowLocal: boolean): void {
  const refuse: () => never = () => {
    throw new ValidationError('The address of the provider is not correct.');
  };
  if (FIXED[provider]) {
    if (endpoint !== null) throw new ValidationError('This provider has a fixed address.');
    return;
  }
  const url = endpoint === null ? null : URL.parse(endpoint);
  if (!url || url.username || url.password || url.search || url.hash) refuse();
  const { hostname, protocol } = url;
  const hosts = HOSTS[provider];
  if (hosts) {
    if (protocol !== 'https:' || !hosts.test(hostname)) refuse();
    return;
  }
  if (allowLocal && (protocol === 'http:' || protocol === 'https:')) return;
  // A private address could give access to the internal servers.
  const isPrivate =
    hostname.startsWith('[') ||
    isIP(hostname) !== 0 ||
    PRIVATE_NAME.test(hostname) ||
    !hostname.includes('.');
  if (protocol !== 'https:' || isPrivate) refuse();
}

/** Some models put the JSON in a block of Markdown. */
const parseJson = (text: string): unknown =>
  JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));

export function createConnector({
  keys,
  allowLocal = false,
  fetch: doFetch = fetch,
}: ConnectorOptions): Connector {
  async function post(url: string, headers: Record<string, string>, body: object) {
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(MILLISECONDS),
    });
    // The body of an error can repeat the text of the person. Do not put it in the error.
    if (!response.ok) throw new Error(`The AI provider gave the status ${response.status}.`);
    return response.json();
  }

  async function askClaude(base: string, key: string, model: string, prompt: Prompt) {
    const { system, text, schema } = prompt;
    const answer = claudeAnswer.parse(
      await post(
        `${base}/messages`,
        { 'x-api-key': key, 'anthropic-version': '2026-10-21' },
        {
          model,
          max_tokens: MAX_TOKENS,
          system,
          messages: [{ role: 'user', content: text }],
          output_config: { format: { type: 'json_schema', schema } },
        },
      ),
    );
    if (answer.stop_reason !== 'end_turn') {
      throw new Error(`The AI provider stopped with ${answer.stop_reason}.`);
    }
    return parseJson(answer.content.map((part) => part.text ?? '').join(''));
  }

  /** Not all models obey a schema in the request. Thus, the instructions contain it. */
  async function askChat(base: string, key: string, model: string, prompt: Prompt) {
    const system = `${prompt.system}\nAnswer only with JSON that agrees with this JSON schema:\n${JSON.stringify(prompt.schema)}`;
    const answer = chatAnswer.parse(
      await post(
        `${base}/chat/completions`,
        { authorization: `Bearer ${key}` },
        {
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: prompt.text },
          ],
        },
      ),
    );
    return parseJson(answer.choices[0]?.message.content ?? '');
  }

  function check(setting: AiSetting): void {
    if (!keys[setting.provider]) {
      throw new ValidationError('This provider has no key in the environment.');
    }
    checkAddress(setting, allowLocal);
  }

  return {
    providers: AI_PROVIDERS.filter((provider) => keys[provider]),
    check,
    async ask(setting, prompt) {
      check(setting);
      const { provider, model, endpoint } = setting;
      const key = keys[provider] as string;
      const base = (FIXED[provider] ?? (endpoint as string)).replace(/\/+$/, '');
      if (provider === 'anthropic') return askClaude(base, key, model, prompt);
      if (provider !== 'bedrock') return askChat(base, key, model, prompt);
      return model.startsWith('anthropic.')
        ? askClaude(`${base}/anthropic/v1`, key, model, prompt)
        : askChat(`${base}/v1`, key, model, prompt);
    },
  };
}
