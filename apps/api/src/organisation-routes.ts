import { agents, money, organisations } from '@dh/core';
import type { Db } from '@dh/db';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { type AppEnv, wire, wirePage } from './http.ts';
import { body, errors, many, one, requestMeta, signedIn } from './route-helpers.ts';
import * as schemas from './schemas.ts';

/** The members and the invitations of an organisation. The core examines the role. */
export function addOrganisationRoutes(app: OpenAPIHono<AppEnv>, db: Db): void {
  const done = { 200: one(schemas.idOnly), ...errors };
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/organisations/{id}/verification',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newVerification) },
      responses: { 200: one(schemas.organisation), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      const actor = c.get('actor');
      const data = await organisations.requestVerification(db, actor, id, input, requestMeta(c));
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/organisations/{id}/members',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(z.array(schemas.member)), ...errors },
    }),
    async (c) => {
      const data = await organisations.members(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'patch',
      path: '/api/v1/organisations/{id}/members/{memberId}',
      ...signedIn,
      request: { params: schemas.memberParam, body: body(schemas.newMemberRole) },
      responses: done,
    }),
    async (c) => {
      const { id, memberId } = c.req.valid('param');
      const { role } = c.req.valid('json');
      await organisations.changeRole(db, c.get('actor'), id, memberId, role, requestMeta(c));
      return c.json({ data: { id: memberId } }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'put',
      path: '/api/v1/organisations/{id}/members/{memberId}/budget',
      ...signedIn,
      request: { params: schemas.memberParam, body: body(schemas.newBudget) },
      responses: done,
    }),
    async (c) => {
      const { id, memberId } = c.req.valid('param');
      const { monthlyBudget } = c.req.valid('json');
      const actor = c.get('actor');
      await organisations.setBudget(db, actor, id, memberId, monthlyBudget, requestMeta(c));
      return c.json({ data: { id: memberId } }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/organisations/{id}/agents',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(z.array(schemas.fundableAgent)), ...errors },
    }),
    async (c) => {
      const data = await agents.listFundable(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/organisations/{id}/members/{memberId}',
      ...signedIn,
      request: { params: schemas.memberParam },
      responses: done,
    }),
    async (c) => {
      const { id, memberId } = c.req.valid('param');
      await organisations.removeMember(db, c.get('actor'), id, memberId, requestMeta(c));
      return c.json({ data: { id: memberId } }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/organisations/{id}/invitations',
      ...signedIn,
      request: { params: schemas.idParam },
      responses: { 200: one(z.array(schemas.invitation)), ...errors },
    }),
    async (c) => {
      const data = await organisations.invitations(db, c.get('actor'), c.req.valid('param').id);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/organisations/{id}/invitations',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.newInvitation) },
      responses: { 201: one(schemas.invitation), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const input = c.req.valid('json');
      const data = await organisations.invite(db, c.get('actor'), id, input, requestMeta(c));
      return c.json({ data: wire(data) }, 201);
    },
  );
  app.openapi(
    createRoute({
      method: 'delete',
      path: '/api/v1/organisations/{id}/invitations/{invitationId}',
      ...signedIn,
      request: { params: schemas.invitationParam },
      responses: done,
    }),
    async (c) => {
      const { id, invitationId } = c.req.valid('param');
      const actor = c.get('actor');
      await organisations.cancelInvitation(db, actor, id, invitationId, requestMeta(c));
      return c.json({ data: { id: invitationId } }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/organisations/{id}/payments',
      ...signedIn,
      request: { params: schemas.idParam, query: schemas.pageQuery },
      responses: { 200: many(schemas.organisationPayment), ...errors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const page = c.req.valid('query');
      const data = await money.listOrganisationPayments(db, c.get('actor'), id, page);
      return c.json(wirePage(data), 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/organisations/{id}/payments/{paymentId}',
      ...signedIn,
      request: { params: schemas.organisationPaymentParam },
      responses: { 200: one(schemas.invoice), ...errors },
    }),
    async (c) => {
      const { id, paymentId } = c.req.valid('param');
      const data = await money.getOrganisationInvoice(db, c.get('actor'), id, paymentId);
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/v1/me/invitations',
      ...signedIn,
      responses: { 200: one(z.array(schemas.myInvitation)), ...errors },
    }),
    async (c) => {
      const data = await organisations.myInvitations(db, c.get('actor'));
      return c.json({ data: wire(data) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/v1/me/invitations/{id}/answer',
      ...signedIn,
      request: { params: schemas.idParam, body: body(schemas.invitationAnswer) },
      responses: done,
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { accept } = c.req.valid('json');
      await organisations.answerInvitation(db, c.get('actor'), id, accept, requestMeta(c));
      return c.json({ data: { id } }, 200);
    },
  );
}
