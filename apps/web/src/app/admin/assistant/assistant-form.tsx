'use client';

import { AI_PROVIDERS, type AiProvider, type AssistantSettings } from '@dh/api/client';
import { Button, Checkbox, Field, Input, Notice, Select, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';
import { text, useForm } from '@/lib/use-form';

const names: Record<AiProvider, string> = {
  anthropic: 'Claude',
  openai: 'OpenAI',
  groq: 'Groq',
  azure: 'Azure OpenAI',
  bedrock: 'AWS Bedrock',
  custom: 'A different compatible service',
};
/** The other providers have a fixed address. */
const examples: Partial<Record<AiProvider, string>> = {
  azure: 'https://name.openai.azure.com/openai/v1',
  bedrock: 'https://bedrock-mantle.us-east-1.api.aws',
  custom: 'https://ai.example.com/v1',
};

export function AssistantForm({
  settings: { providers, current },
}: {
  settings: AssistantSettings;
}) {
  const router = useRouter();
  const toast = useToast();
  const [provider, setProvider] = useState<AiProvider | ''>(
    current?.provider ?? providers[0] ?? '',
  );
  const example = provider ? examples[provider] : undefined;
  const { formProps, errors, formError, pending } = useForm({
    validate: (data) => ({
      provider: provider ? undefined : 'Select a provider.',
      model: text(data, 'model') ? undefined : 'Write the name of the model.',
      endpoint: example && !text(data, 'endpoint') ? 'Write the address.' : undefined,
    }),
    submit: async (data) => {
      try {
        await api.admin.assistant.update({
          provider: provider as AiProvider,
          model: text(data, 'model'),
          endpoint: example ? text(data, 'endpoint') : null,
          isEnabled: data.has('isEnabled'),
        });
      } catch (error) {
        return apiMessage(error);
      }
      toast({ title: 'The setting is saved' });
      router.refresh();
    },
  });
  if (providers.length === 0) {
    return (
      <Notice title="No provider has a key">
        Put a key in the environment of the API, for example AI_ANTHROPIC_KEY. Then start the API
        again. Keys never go into the database.
      </Notice>
    );
  }
  return (
    <form {...formProps} className="grid max-w-xl gap-5">
      {formError ? <Notice tone="danger">{formError}</Notice> : null}
      <Field
        label="Provider"
        hint="You can select only a provider that has a key on the server."
        error={errors.provider}
      >
        <Select
          name="provider"
          value={provider}
          onChange={(event) => setProvider(event.target.value as AiProvider)}
        >
          {AI_PROVIDERS.map((item) => (
            <option key={item} value={item} disabled={!providers.includes(item)}>
              {names[item]}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label="Model"
        hint="Use the exact name from the documents of the provider."
        error={errors.model}
      >
        <Input name="model" defaultValue={current?.model} maxLength={200} autoComplete="off" />
      </Field>
      {example ? (
        <Field label="Address" hint={`For example ${example}`} error={errors.endpoint}>
          <Input
            name="endpoint"
            type="url"
            defaultValue={current?.endpoint ?? ''}
            maxLength={500}
            autoComplete="off"
          />
        </Field>
      ) : null}
      <Checkbox
        name="isEnabled"
        label="The assistant is on"
        defaultChecked={current?.isEnabled ?? true}
      />
      <div>
        <Button type="submit" pending={pending}>
          {pending ? 'Saving…' : 'Save setting'}
        </Button>
      </div>
    </form>
  );
}
