import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ActorIdentity } from '@dh/db';
import { addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError, NotFoundError } from '../src/errors.ts';
import { images, organisations } from '../src/index.ts';

let database: TestDatabase;
let server: Server;
let site: string;
let png: Buffer;
let owner: ActorIdentity;
let viewer: ActorIdentity;
let organisationId: string;
const meta = { requestId: 'request-1' };
const query = async (text: string, values?: unknown[]) =>
  (await database.admin.query(text, values)).rows;
const member = async (): Promise<ActorIdentity> => ({
  userId: await addUser(database),
  authStrength: 'password',
});
const setLogo = (source: images.LogoSource, by = owner, options: images.FetchOptions = {}) =>
  images.setLogo(database.app, by, organisationId, source, meta, { allowLocal: true, ...options });
const photoOf = (who: ActorIdentity, by = viewer) =>
  images.findId(database.app, by, { kind: 'person', id: who.userId });

beforeAll(async () => {
  database = await createTestDatabase();
  png = await sharp({ create: { width: 40, height: 20, channels: 4, background: '#2255aa' } })
    .png()
    .toBuffer();
  server = createServer((request, response) => {
    const redirect = (location: string) => response.writeHead(302, { location }).end();
    if (request.url === '/') return response.end('<link rel="apple-touch-icon" href="/moved">');
    if (request.url === '/moved') return redirect('/logo.png');
    if (request.url === '/logo.png') return response.end(png);
    if (request.url === '/loop') return redirect('/loop');
    if (request.url === '/file') return redirect('file:///etc/passwd');
    if (request.url === '/large') return response.end(Buffer.alloc(3 * 1024 * 1024));
    return response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  owner = await member();
  viewer = await member();
  const input = { name: 'Acme', countryCode: 'IN' };
  organisationId = (await organisations.create(database.app, owner, input, meta)).id;
});
afterAll(async () => {
  server.close();
  await database.drop();
});

describe('a profile photo (rule 26.1)', () => {
  it('shows to signed-in people, and goes away with the account', async () => {
    const person = await member();
    expect(await photoOf(person)).toBeNull();
    const { imageId } = await images.setPhoto(database.app, person, png);
    expect(await photoOf(person)).toBe(imageId);
    const copy = await images.read(database.app, viewer, imageId as string);
    expect((await sharp(copy).metadata()).format).toBe('webp');
    const second = await images.setPhoto(database.app, person, png);
    await expect(images.read(database.app, viewer, imageId as string)).rejects.toThrow(
      NotFoundError,
    );
    await query(`update users set status = 'suspended' where id = $1`, [person.userId]);
    await expect(images.read(database.app, viewer, second.imageId as string)).rejects.toThrow(
      NotFoundError,
    );
    await query(`update users set status = 'active' where id = $1`, [person.userId]);
    await images.setPhoto(database.app, person, null);
    expect(await photoOf(person)).toBeNull();
  });

  it('cannot be changed by a different person in the database', async () => {
    const person = await member();
    const { imageId } = await images.setPhoto(database.app, person, png);
    const { withActor } = await import('@dh/db');
    const { sql } = await import('drizzle-orm');
    await withActor(database.app, viewer, async (tx) => {
      expect((await tx.execute(sql`delete from images where id = ${imageId}`)).rowCount).toBe(0);
    });
    await expect(
      withActor(database.app, viewer, (tx) =>
        tx.execute(sql`insert into images (user_id, content) values (${owner.userId}, 'x')`),
      ),
    ).rejects.toThrow();
  });

  it('goes away with the erasure (rule 17.6)', async () => {
    const person = await member();
    await images.setPhoto(database.app, person, png);
    // Only the last step of an erasure. The complete erasure has its own tests.
    await query(`alter table removals disable trigger user`);
    await query(`alter table removals enable trigger removals_erase_image`);
    const [{ id }] = await query(
      `insert into removals (target_type, target_id, country_code, kind, reason, created_by)
       values ('user', $1, 'IN', 'deleted', 'test case', $2) returning id`,
      [person.userId, owner.userId],
    );
    expect(await photoOf(person)).not.toBeNull();
    await query(
      `update removals set erased_at = now(), erasure_reason = 'time',
         erasure_requested_by = $2, erasure_approved_by = $3 where id = $1`,
      [id, owner.userId, viewer.userId],
    );
    expect(await photoOf(person)).toBeNull();
    await query(`alter table removals enable trigger user`);
  });
});

describe('a logo (rules 26.2 to 26.7)', () => {
  it('is for an owner or an admin only', async () => {
    await expect(setLogo({ kind: 'upload', content: png }, viewer)).rejects.toThrow(NotFoundError);
    const poster = await member();
    await query(
      `insert into organisation_members (organisation_id, user_id, role) values ($1, $2, 'poster')`,
      [organisationId, poster.userId],
    );
    await expect(setLogo({ kind: 'upload', content: png }, poster)).rejects.toThrow(ForbiddenError);
    const { imageId } = await setLogo({ kind: 'upload', content: png });
    const subject = { kind: 'organisation', id: organisationId } as const;
    expect(await images.findId(database.app, viewer, subject)).toBe(imageId);
    expect(await organisations.get(database.app, owner, organisationId)).toMatchObject({ imageId });
    expect(await setLogo({ kind: 'none' })).toEqual({ imageId: null });
  });

  it('comes from an address, after redirects', async () => {
    const image = (path: string) => setLogo({ kind: 'image', address: `${site}${path}` });
    expect((await image('/moved')).imageId).toBeTruthy();
    for (const path of ['/loop', '/file', '/large', '/missing']) {
      await expect(image(path)).rejects.toThrow('could not get an image');
    }
  });

  it('never comes from the internal network', async () => {
    const from = (address: string, options: images.FetchOptions = {}) =>
      setLogo({ kind: 'image', address }, owner, { allowLocal: false, ...options });
    await expect(from(`${site}/logo.png`)).rejects.toThrow('https');
    await expect(from('https://127.0.0.1/logo.png')).rejects.toThrow('public name');
    // A public name can have an internal address.
    const resolve = async () => [{ address: '169.254.169.254' }];
    await expect(from('https://acme.example/logo.png', { resolve })).rejects.toThrow(
      'could not get an image',
    );
  });

  it('comes from a website only with the DNS record of the organisation', async () => {
    const found = await images.findLogo(database.app, owner, organisationId, site, {
      allowLocal: true,
      resolveText: async () => [],
    });
    expect(found).toMatchObject({
      preview: expect.stringMatching(/^data:image\/webp;base64,/),
      record: { value: `dh-organisation=${organisationId}` },
      isProved: false,
    });
    const use = (records: string[][]) =>
      setLogo({ kind: 'website', address: found.website }, owner, {
        resolveText: async () => records,
      });
    await expect(use([])).rejects.toThrow('DNS record');
    expect((await use([[found.record.value]])).imageId).toBeTruthy();
  });
});
