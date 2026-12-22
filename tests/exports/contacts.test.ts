import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { csvCell } from '../../src/modules/exports/csv.js';
import { MAX_EXPORT_ROWS } from '../../src/modules/exports/service.js';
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

const contact = (name: string, extra: object = {}) => ({
  name,
  plan: 'pro',
  email: `${name.length}@example.com`,
  ...extra,
});

async function setup() {
  const org = await setupOrg();
  const form = await org.form();
  const exportAs = (headers: Record<string, string>, body: object = {}, id = form.id) =>
    request(org.app).post(`/v1/forms/${id}/exports/contacts`).set(headers).send(body);
  return { ...org, ...form, exportAs };
}

const audits = async () => (await col('audit_log')).find({ action: 'responses.export' }).toArray();

describe('csvCell', () => {
  it.each([
    ['a,b', '"a,b"'],
    ['dice "hola"', '"dice ""hola"""'],
    ['l1\r\nl2', '"l1\r\nl2"'],
    ['=1+1', '"\'=1+1"'],
    ['+52 555', '"\'+52 555"'],
    ['-2', '"\'-2"'],
    ['@SUM(A1)', '"\'@SUM(A1)"'],
    ['\t=1', '"\'\t=1"'],
    ['\r=1', '"\'\r=1"'],
    [-2, '"-2"'],
    [['=a', 'b'], '"\'=a; b"'],
    [false, '"false"'],
    [undefined, '""'],
  ])('%j → %j', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });
});

describe('POST /v1/forms/:id/exports/contacts', () => {
  it('descifra solo a quien aceptó marketing y audita', async () => {
    const t = await setup();
    const yes = await t.submit(contact('=HYPERLINK("x"), Ana', { phone: '+52 5555-1234' }));
    const no = await t.submit(contact('Beto', { email: 'beto@example.com' }), false);

    const res = await t.exportAs(t.editor.headers).expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename=".+\.csv"$/);
    expect(res.headers['cache-control']).toBe('no-store');

    const [header, row, end] = res.text.split('\r\n');
    expect(header).toBe('"id","submittedAt","name","plan","age","email","phone"');
    expect(row?.startsWith(`"${yes}",`)).toBe(true);
    expect(row).toContain(`"'=HYPERLINK(""x""), Ana","pro","","20@example.com","'+52 5555-1234"`);
    expect(end).toBe('');
    expect(res.text).not.toContain(no);
    expect(res.text).not.toContain('beto@example.com');

    const [entry, ...more] = await audits();
    expect(more).toEqual([]);
    expect(entry).toMatchObject({
      actorId: t.editor.userId,
      resourceType: 'form',
      resourceId: t.id,
      count: 1,
    });
    expect(JSON.stringify(entry)).not.toContain('example.com');
  });

  it('aplica el segmento; el audit no guarda valores libres', async () => {
    const t = await setup();
    await t.submit(contact('Carla', { age: 30 }));
    await t.submit(contact('Dora', { age: 40, plan: 'free' }));
    await t.submit(contact('Carla', { age: 50 }), false);
    const segment = {
      all: [
        { fieldKey: 'plan', op: 'eq', value: 'pro' },
        { fieldKey: 'name', op: 'in', value: ['Carla', 'Dora'] },
        { fieldKey: 'plan', op: 'neq', value: 'ana@example.com' },
      ],
    };

    const res = await t.exportAs(t.owner.headers, { segment }).expect(200);
    expect(res.text).toContain('Carla');
    expect(res.text).not.toContain('Dora');
    expect(res.text.trim().split('\r\n')).toHaveLength(2);

    const [entry] = await audits();
    expect(entry?.segment).toEqual({
      all: [
        { fieldKey: 'plan', op: 'eq', value: 'pro' },
        { fieldKey: 'name', op: 'in' },
        { fieldKey: 'plan', op: 'neq' },
      ],
    });
  });

  it('viewer → 403, otra org → 404, segmento inválido → 400; nada se audita', async () => {
    const t = await setup();
    const other = await setup();
    await t.submit(contact('Ana'));

    await t.exportAs(t.viewer.headers).expect(403);
    await t.exportAs(t.viewer.headers, {}, new ObjectId().toHexString()).expect(403);
    await t.exportAs(other.owner.headers, {}, t.id).expect(404);
    for (const fieldKey of ['$where', 'a.b', 'email']) {
      const segment = { fieldKey, op: 'answered' };
      const res = await t.exportAs(t.owner.headers, { segment }).expect(400);
      expect(res.body).toMatchObject({ error: { code: 'INVALID_SEGMENT' } });
    }
    await t.exportAs(t.owner.headers, { version: 9 }).expect(404);
    expect(await audits()).toEqual([]);
  });

  it('formulario anónimo → 400', async () => {
    const t = await setup();
    const form = await t.form({
      anonymous: true,
      fields: [{ fieldKey: 'name', type: 'short_text', label: 'Nombre' }],
    });
    const res = await t.exportAs(t.owner.headers, {}, form.id).expect(400);
    expect(res.body).toMatchObject({ error: { code: 'ANONYMOUS_FORM' } });
  });

  it('por encima del tope → 413 sin auditar', async () => {
    const t = await setup();
    const responses = await col('responses');
    const base = {
      orgId: new ObjectId(t.orgId),
      formId: new ObjectId(t.id),
      version: 1,
      answers: {},
      sensitive: {},
      consent: { marketing: true },
      submittedAt: new Date(),
    };
    for (let sent = 0; sent <= MAX_EXPORT_ROWS; sent += 10_000) {
      const size = Math.min(10_000, MAX_EXPORT_ROWS + 1 - sent);
      await responses.insertMany(Array.from({ length: size }, () => ({ ...base })));
    }
    const res = await t.exportAs(t.owner.headers).expect(413);
    expect(res.body).toMatchObject({ error: { code: 'EXPORT_TOO_LARGE' } });
    expect(await audits()).toEqual([]);
  }, 60_000);
});
