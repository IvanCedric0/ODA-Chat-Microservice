import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import 'dotenv/config';

const secret = process.env.JWT_SECRET || 'dev-secret';
const tenantId = process.env.DEV_TENANT_ID || '11111111-1111-4111-8111-111111111111';
const issuer = process.env.JWT_ISSUER || 'http://localhost/api/identity';
const audience = process.env.JWT_AUDIENCE || 'odc-campus';

const devUsers = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Apprenant One', role: 'apprenant' },
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Apprenant Two', role: 'apprenant' },
  { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Formateur Demo', role: 'formateur' },
];

console.log(`Dev Tenant ID (use in POST /api/v1/topics): ${tenantId}\n`);

for (const user of devUsers) {
  const token = jwt.sign(
    {
      sub: user.id,
      tid: tenantId,
      tenant: 'demo',
      name: user.name,
      roles: [user.role],
      perms: [],
      membership: 'ACADEMICIAN',
      sid: randomUUID(),
      client_id: 'chat-dev-preview',
      token_use: 'access',
    },
    secret,
    {
      algorithm: 'HS256',
      issuer,
      audience,
      expiresIn: '7d',
    },
  );

  console.log(`${user.name} (${user.id}):\n${token}\n`);
}
