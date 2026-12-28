import { type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { eq } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { checkUrl } from '../partners/webhooks.ts';
import type { Subject } from '../reviews/index.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { makeCopy } from './copy.ts';
import {
  copyFromImage,
  copyFromWebsite,
  domainRecord,
  type FetchOptions,
  hasDomainRecord,
} from './website.ts';

export { MAX_IMAGE_BYTES } from './copy.ts';
export type { FetchOptions } from './website.ts';

const { images, organisationMembers, organisations } = schema;

/** Row-level security hides the image of a person or organisation that is not active. */
export function read(db: Db, identity: ActorIdentity, id: string): Promise<Buffer> {
  return withActor(db, identity, async (tx) => {
    const [image] = isUuid(id)
      ? await tx.select({ content: images.content }).from(images).where(eq(images.id, id))
      : [];
    if (!image) throw new NotFoundError();
    return image.content;
  });
}

export function findId(
  db: Db,
  identity: ActorIdentity,
  { kind, id }: Subject,
): Promise<string | null> {
  const column = kind === 'person' ? images.userId : images.organisationId;
  return withActor(db, identity, async (tx) => {
    const [image] = await tx.select({ id: images.id }).from(images).where(eq(column, id));
    return image?.id ?? null;
  });
}

type Owner = { userId: string } | { organisationId: string };
const ofOwner = (owner: Owner) =>
  'userId' in owner
    ? eq(images.userId, owner.userId)
    : eq(images.organisationId, owner.organisationId);

/** A new image has a new id. Thus, a browser never shows the old one. */
async function replace(tx: Tx, owner: Owner, content: Buffer | null): Promise<string | null> {
  await tx.delete(images).where(ofOwner(owner));
  if (!content) return null;
  const id = uuidv7();
  await tx.insert(images).values({ id, ...owner, content });
  return id;
}

export async function setPhoto(
  db: Db,
  identity: ActorIdentity,
  content: Buffer | null,
): Promise<{ imageId: string | null }> {
  const copy = content && (await makeCopy(content, 'cover'));
  return withActor(db, identity, async (tx) => ({
    imageId: await replace(tx, { userId: identity.userId }, copy),
  }));
}

const requireManager = (db: Db, identity: ActorIdentity, organisationId: string) =>
  withActor(db, identity, (tx) => readManaged(tx, identity, organisationId));

async function readManaged(tx: Tx, { userId }: ActorIdentity, organisationId: string) {
  if (!isUuid(organisationId)) throw new NotFoundError();
  const rows = await tx
    .select({
      countryCode: organisations.countryCode,
      userId: organisationMembers.userId,
      role: organisationMembers.role,
      removedAt: organisationMembers.removedAt,
    })
    .from(organisations)
    .innerJoin(organisationMembers, eq(organisationMembers.organisationId, organisations.id))
    .where(eq(organisations.id, organisationId));
  const own = rows.find((row) => row.userId === userId && row.removedAt === null);
  if (!own) throw new NotFoundError();
  if (own.role !== 'owner' && own.role !== 'admin') throw new ForbiddenError();
  return own;
}

export type LogoSource =
  | { kind: 'upload'; content: Buffer }
  | { kind: 'image' | 'website'; address: string }
  | { kind: 'none' };

/** Sets or removes the logo. An owner or an admin of the organisation can do it (rule 26.2). */
export async function setLogo(
  db: Db,
  identity: ActorIdentity,
  organisationId: string,
  source: LogoSource,
  meta: RequestMeta,
  options: FetchOptions = {},
): Promise<{ imageId: string | null }> {
  await requireManager(db, identity, organisationId);
  let copy: Buffer | null = null;
  if (source.kind === 'upload') copy = await makeCopy(source.content, 'contain');
  if (source.kind === 'image') {
    copy = await copyFromImage(checkUrl(source.address, options).href, options);
  }
  if (source.kind === 'website') {
    const website = checkUrl(source.address, options).href;
    if (!(await hasDomainRecord(domainRecord(organisationId, website), options))) {
      throw new ConflictError('Add the DNS record of this organisation to the domain first.');
    }
    copy = await copyFromWebsite(website, options);
  }
  return withActor(db, identity, async (tx) => {
    const { countryCode } = await readManaged(tx, identity, organisationId);
    await record(tx, {
      actorUserId: identity.userId,
      action: 'organisation.logo_changed',
      targetType: 'organisation',
      targetId: organisationId,
      countryCode,
      requestId: meta.requestId,
    });
    return { imageId: await replace(tx, { organisationId }, copy) };
  });
}

/** Shows the logo of a website before its use, and the DNS record that is necessary (rule 26.4). */
export async function findLogo(
  db: Db,
  identity: ActorIdentity,
  organisationId: string,
  address: string,
  options: FetchOptions = {},
) {
  await requireManager(db, identity, organisationId);
  const website = checkUrl(address, options).href;
  const proof = domainRecord(organisationId, website);
  const [copy, isProved] = await Promise.all([
    copyFromWebsite(website, options),
    hasDomainRecord(proof, options),
  ]);
  return {
    website,
    preview: `data:image/webp;base64,${copy.toString('base64')}`,
    record: proof,
    isProved,
  };
}
