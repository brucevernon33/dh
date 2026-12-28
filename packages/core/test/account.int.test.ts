import { addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import * as core from '../src/index.ts';

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.drop());

it('gives the user, the roles and the permissions of the actor only', async () => {
  const id = await addUser(database, { name: 'Asha Rao', email: 'asha@example.com' });
  const other = await addUser(database);
  const roleId = await addRole(database, id, 'moderator', 'IN');
  await addRole(database, other, 'global_superadmin');

  const profile = await core.account.getProfile(database.app, {
    userId: id,
    authStrength: 'password',
  });
  expect(profile.user).toEqual({
    id,
    name: 'Asha Rao',
    email: 'asha@example.com',
    emailVerified: true,
    phoneNumber: null,
    phoneNumberVerified: false,
    countryCode: 'IN',
    status: 'active',
    timeZone: 'Asia/Kolkata',
    twoFactorEnabled: false,
    createdAt: expect.any(Date),
  });
  expect(profile.roles).toEqual([{ id: roleId, role: 'moderator', countryCode: 'IN' }]);
  expect(profile.permissions).toEqual([
    { permission: 'admin.panel.view', countryCode: 'IN' },
    { permission: 'users.read', countryCode: 'IN' },
    { permission: 'organisations.read', countryCode: 'IN' },
    { permission: 'moderation.read', countryCode: 'IN' },
    { permission: 'moderation.hide', countryCode: 'IN' },
  ]);
});
