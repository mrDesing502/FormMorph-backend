import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureIndexes } from '../../src/shared/indexes.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';
import { setupOrg } from '../helpers/forms.js';
import { col } from '../helpers/members.js';

beforeAll(async () => {
  await startTestDb();
  await ensureIndexes();
});
afterAll(stopTestDb);
beforeEach(clearDb);

async function setup() {
  const org = await setupOrg();
  const form = await org.form();
  const id = await form.submit({ name: 'Ana', plan: 'pro', email: 'ana@example.com' });
  const headers = org.editor.headers;
  const reveal = () => request(org.app).get(`/v1/responses/${id}?reveal=true`).set(headers);
  const exportContacts = () =>
    request(org.app).post(`/v1/forms/${form.id}/exports/contacts`).set(headers).send({});
  const editor = { userId: new ObjectId(org.editor.userId) };
  return { ...org, reveal, exportContacts, editorFilter: editor };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const cases: [string, (t: Setup) => Promise<unknown>, string][] = [
  [
    'miembro eliminado',
    async (t) => (await col('memberships')).deleteOne(t.editorFilter),
    'MEMBERSHIP_REVOKED',
  ],
  [
    'rol rebajado a viewer',
    async (t) => (await col('memberships')).updateOne(t.editorFilter, { $set: { role: 'viewer' } }),
    'FORBIDDEN',
  ],
  [
    'org suspendida',
    async (t) =>
      (await col('orgs')).updateOne(
        { _id: new ObjectId(t.orgId) },
        { $set: { status: 'suspended' } },
      ),
    'ORG_SUSPENDED',
  ],
];

describe('datos sensibles con un JWT todavía vigente', () => {
  it('un miembro vigente sigue pudiendo revelar y exportar', async () => {
    const t = await setup();

    const revealed = await t.reveal().expect(200);
    expect(revealed.body).toMatchObject({ sensitive: { email: 'ana@example.com' } });
    const exported = await t.exportContacts().expect(200);
    expect(exported.text).toContain('ana@example.com');
  });

  it.each(cases)('%s: ni reveal ni export', async (_name, change, code) => {
    const t = await setup();
    await change(t);

    for (const res of [await t.reveal(), await t.exportContacts()]) {
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ error: { code } });
      expect(res.text).not.toContain('ana@example.com');
    }
    const audited = await (await col('audit_log')).countDocuments({
      action: { $in: ['response.reveal', 'responses.export'] },
    });
    expect(audited).toBe(0);
  });
});
