import { ObjectId } from 'mongodb';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { generateOrgDek } from '../../src/shared/crypto/envelope.js';
import { col, insertMember, insertOrg } from './members.js';

const field = (fieldKey: string, type: string, extra: object = {}) => ({
  fieldKey,
  type,
  label: fieldKey,
  ...extra,
});

export const contactFields = [
  field('name', 'short_text'),
  field('plan', 'single_choice', { options: ['free', 'pro'] }),
  field('age', 'number'),
  field('email', 'email', { sensitive: true }),
  field('phone', 'phone', { sensitive: true }),
];

/** Org con clave de cifrado, un miembro por rol y un alta rápida de formularios publicados. */
export async function setupOrg() {
  const orgId = await insertOrg();
  await (
    await col('orgs')
  ).updateOne(
    { _id: new ObjectId(orgId) },
    { $set: { ...generateOrgDek(), limits: { maxForms: 20, maxResponsesPerMonth: 100 } } },
  );
  const member = async (role: 'owner' | 'editor' | 'viewer') => {
    const { userId, token } = await insertMember(orgId, role, `${role}-${orgId}@example.com`);
    return { userId, headers: { Authorization: `Bearer ${token}` } };
  };
  const app = createApp();
  const owner = await member('owner');
  const editor = await member('editor');
  const viewer = await member('viewer');

  const form = async ({ anonymous = false, fields = contactFields }: { anonymous?: boolean; fields?: object[] } = {}) => {
    const created = await request(app)
      .post('/v1/forms')
      .set(owner.headers)
      .send({ title: 'Encuesta', anonymous })
      .expect(201);
    const { id, slug } = created.body as { id: string; slug: string };
    await request(app)
      .put(`/v1/forms/${id}/draft`)
      .set(owner.headers)
      .send({ fields, settings: { consentText: 'Acepto' } })
      .expect(200);
    await request(app).post(`/v1/forms/${id}/publish`).set(owner.headers).expect(201);

    const submit = async (answers: object, marketing = true) => {
      const res = await request(app)
        .post(`/v1/public/forms/${slug}/responses`)
        .send({ version: 1, answers, consent: { given: true, marketing } })
        .expect(201);
      return (res.body as { id: string }).id;
    };
    return { id, submit };
  };
  return { app, orgId, owner, editor, viewer, form };
}
