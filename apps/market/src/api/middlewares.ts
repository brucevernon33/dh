import {
  defineMiddlewares,
  type MedusaNextFunction,
  type MedusaRequest,
  type MedusaResponse,
} from '@medusajs/framework/http';

/** Mercur has routes for shops, sellers and administrators. This service has no such user. */
function onlyEvents(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction): void {
  // `req.path` is relative to the matcher.
  const [path] = req.originalUrl.split('?');
  if (path === '/events' || path === '/health') next();
  else res.status(404).json({ code: 'not_found' });
}

export default defineMiddlewares({
  routes: [
    { matcher: '/*', middlewares: [onlyEvents] },
    {
      matcher: '/events',
      methods: ['POST'],
      bodyParser: { preserveRawBody: true, sizeLimit: '100kb' },
    },
  ],
});
