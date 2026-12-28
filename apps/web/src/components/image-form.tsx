'use client';

import { Avatar, Button, Field, Input, Notice, useToast } from '@dh/ui';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { api, apiMessage } from '@/lib/browser-api';

const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

type ImageFormProps = {
  label: string;
  name: string;
  src: string | null;
  upload: (file: File) => Promise<unknown>;
  remove: () => Promise<unknown>;
  children?: ReactNode;
};

/** Shows the image, uploads a new one and removes it. */
function ImageForm({ label, name, src, upload, remove, children }: ImageFormProps) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const act = async (done: string, action: () => Promise<unknown>) => {
    setPending(true);
    setError(undefined);
    try {
      await action();
      toast({ title: done });
      router.refresh();
    } catch (problem) {
      setError(apiMessage(problem));
    } finally {
      setPending(false);
    }
  };
  const select = (file: File | undefined) => {
    if (!file) return;
    if (!TYPES.includes(file.type) || file.size > MAX_BYTES) {
      setError('Use a PNG, JPEG or WebP image of less than 2 MB.');
      return;
    }
    return act(`${label} saved`, () => upload(file));
  };
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-5">
        <Avatar name={name} src={src} className="size-20 text-2xl" />
        {src ? (
          <Button
            variant="outline"
            pending={pending}
            onClick={() => act(`${label} removed`, remove)}
          >
            Remove {label.toLowerCase()}
          </Button>
        ) : null}
      </div>
      <Field
        label={`Upload a ${label.toLowerCase()}`}
        hint="PNG, JPEG or WebP, less than 2 MB. You must have the right to use it. We remove hidden location data."
        error={error}
      >
        <Input
          type="file"
          accept={TYPES.join(',')}
          disabled={pending}
          onChange={(event) => {
            const { files } = event.target;
            const [file] = files ?? [];
            void select(file);
          }}
        />
      </Field>
      {children}
    </div>
  );
}

export function PhotoForm({ name, src }: { name: string; src: string | null }) {
  return (
    <ImageForm
      label="Photo"
      name={name}
      src={src}
      upload={(file) => api.photo.set(file)}
      remove={() => api.photo.remove()}
    />
  );
}

type LogoFormProps = { organisationId: string; name: string; src: string | null };

export function LogoForm({ organisationId, name, src }: LogoFormProps) {
  return (
    <ImageForm
      label="Logo"
      name={name}
      src={src}
      upload={(file) => api.organisations.setLogo(organisationId, file)}
      remove={() => api.organisations.removeLogo(organisationId)}
    >
      <LogoAddress organisationId={organisationId} />
    </ImageForm>
  );
}

type Found = Awaited<ReturnType<typeof api.organisations.findLogo>>['data'];

/** Copies a logo from an image address, or finds the logo of a website. */
function LogoAddress({ organisationId }: { organisationId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [address, setAddress] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string | null>(null);
  const act = async (name: string, action: () => Promise<unknown>) => {
    setPending(name);
    setError(undefined);
    try {
      await action();
    } catch (problem) {
      setError(apiMessage(problem));
    } finally {
      setPending(null);
    }
  };
  const full = /^https?:/i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
  const copy = (kind: 'image' | 'website', from: string) =>
    act(kind, async () => {
      await api.organisations.copyLogo(organisationId, kind, from);
      setFound(null);
      setAddress('');
      toast({ title: 'Logo saved' });
      router.refresh();
    });
  const isEmpty = address.trim() === '';
  return (
    <div className="grid gap-4">
      <Field
        label="Address of an image or your website"
        hint="We save our own copy. For a website, we show the logo first."
      >
        <Input
          value={address}
          inputMode="url"
          maxLength={480}
          placeholder="https://example.com"
          onChange={(event) => setAddress(event.target.value)}
        />
      </Field>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={isEmpty || pending !== null}
          pending={pending === 'find'}
          onClick={() =>
            act('find', async () =>
              setFound((await api.organisations.findLogo(organisationId, full)).data),
            )
          }
        >
          Find the logo of this website
        </Button>
        <Button
          variant="outline"
          disabled={isEmpty || pending !== null}
          pending={pending === 'image'}
          onClick={() => copy('image', full)}
        >
          Use this image
        </Button>
      </div>
      {found ? (
        <div className="grid justify-items-start gap-4 rounded-card border border-edge p-5">
          <Avatar name="Logo" src={found.preview} className="size-20" />
          {found.isProved ? null : (
            <div className="min-w-0 max-w-full">
              <p>
                Prove that you control this domain. Add this TXT record to its DNS, then select the
                button.
              </p>
              <dl className="mt-3 grid gap-2">
                <div>
                  <dt className="text-muted">Name</dt>
                  <dd className="[overflow-wrap:anywhere]">{found.record.name}</dd>
                </div>
                <div>
                  <dt className="text-muted">Value</dt>
                  <dd className="[overflow-wrap:anywhere]">{found.record.value}</dd>
                </div>
              </dl>
            </div>
          )}
          <Button
            pending={pending === 'website'}
            disabled={pending !== null}
            onClick={() => copy('website', found.website)}
          >
            Use this logo
          </Button>
        </div>
      ) : null}
    </div>
  );
}
