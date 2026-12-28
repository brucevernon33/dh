import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { readEnv } from '../../env';
import { apply } from '../../events/copy';
import { message } from '../../events/messages';
import { isSigned } from '../../events/signature';

const { secret } = readEnv();

export async function POST(req: MedusaRequest, res: MedusaResponse): Promise<void> {
  const body = req.rawBody;
  if (!Buffer.isBuffer(body) || !isSigned(secret, (name) => req.get(name), body)) {
    res.status(401).json({ code: 'not_signed' });
    return;
  }
  const parsed = message.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ code: 'invalid_message' });
    return;
  }
  await apply(req.scope, parsed.data);
  res.status(204).end();
}
