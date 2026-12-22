import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../../src/shared/db.js';
import { TenantRepository } from '../../src/shared/repository/tenant-repository.js';
import { clearDb, startTestDb, stopTestDb } from '../helpers/db.js';

interface Item {
  orgId: ObjectId;
  name: string;
}

const repo = new TenantRepository<Item>('items');
const orgA = new ObjectId();
const orgB = new ObjectId();

const raw = async () => (await getDb()).collection<Item>('items');
const rawNames = async (orgId: ObjectId) =>
  (await (await raw()).find({ orgId }).toArray()).map((item) => item.name).sort();
const seed = async (orgId: ObjectId, count: number) => {
  for (let i = 0; i < count; i++) await repo.insertOne(orgId, { name: `item-${i}` });
};

beforeAll(startTestDb);
afterAll(stopTestDb);

describe('aislamiento por organización', () => {
  beforeEach(async () => {
    await clearDb();
    await repo.insertOne(orgA, { name: 'de-a' });
    await repo.insertOne(orgB, { name: 'de-b' });
  });

  it('find y findOne no devuelven documentos de B', async () => {
    expect((await repo.find(orgA)).map((item) => item.name)).toEqual(['de-a']);
    expect(await repo.findOne(orgA, { name: 'de-b' })).toBeNull();
  });

  it('count solo cuenta lo de la organización, aunque el filtro traiga otra', async () => {
    const own = await repo.find(orgA);
    expect(await repo.count(orgA)).toBe(own.length);
    expect(await repo.count(orgA, { orgId: orgB })).toBe(own.length);
  });

  it('un orgId de B en el filtro se sobrescribe', async () => {
    expect((await repo.find(orgA, { orgId: orgB })).map((item) => item.name)).toEqual(['de-a']);
    expect(await repo.findOne(orgA, { orgId: orgB, name: 'de-b' })).toBeNull();
    expect((await repo.paginate(orgA, { orgId: orgB })).items.map((i) => i.name)).toEqual(['de-a']);
    expect((await repo.find(orgA, { $or: [{ orgId: orgB }, { name: 'de-b' }] })).length).toBe(0);
  });

  it('aggregate rechaza etapas que leen otras colecciones, también dentro de $facet', async () => {
    await expect(
      repo.aggregate(orgA, [{ $lookup: { from: 'other', localField: 'a', foreignField: 'b', as: 'x' } }]),
    ).rejects.toThrow(/\$lookup/);
    await expect(
      repo.aggregate(orgA, [{ $facet: { x: [{ $unionWith: 'other' }] } }]),
    ).rejects.toThrow(/\$unionWith/);
  });

  it('aggregate filtra aunque el pipeline no tenga $match', async () => {
    const result = await repo.aggregate(orgA, [{ $group: { _id: null, total: { $sum: 1 } } }]);

    expect(result).toEqual([{ _id: null, total: 1 }]);
    expect(await repo.aggregate(orgA, [{ $match: { orgId: orgB } }])).toEqual([]);
  });

  it('insertOne sobrescribe un orgId ajeno sin mutar el original', async () => {
    const input = { name: 'intruso', orgId: orgB };

    const saved = await repo.insertOne(orgA, input);

    expect(saved.orgId).toEqual(orgA);
    expect(input).toEqual({ name: 'intruso', orgId: orgB });
    expect(await rawNames(orgB)).toEqual(['de-b']);
    expect(await rawNames(orgA)).toEqual(['de-a', 'intruso']);
  });

  it('updateOne y deleteMany con A no tocan documentos de B', async () => {
    const update = await repo.updateOne(orgA, { name: 'de-b' }, { $set: { name: 'hackeado' } });
    expect(update.matchedCount).toBe(0);

    expect((await repo.deleteMany(orgA, { orgId: orgB })).deletedCount).toBe(1);
    expect(await rawNames(orgA)).toEqual([]);
    expect(await rawNames(orgB)).toEqual(['de-b']);
  });

  it.each([
    { $set: { orgId: orgB } },
    { $unset: { orgId: '' } },
    { $set: { 'orgId.x': 1 } },
    { $rename: { name: 'orgId' } },
    { $rename: { orgId: 'name' } },
  ])('updateOne rechaza cambiar orgId: %o', async (update) => {
    await expect(repo.updateOne(orgA, {}, update as object)).rejects.toThrow('orgId');
    expect(await rawNames(orgA)).toEqual(['de-a']);
  });

  it('acepta orgId como string', async () => {
    expect((await repo.find(orgA.toHexString())).map((item) => item.name)).toEqual(['de-a']);
  });

  it.each(['', 'abc', undefined, null, { $ne: null }])('rechaza el orgId %o', async (bad) => {
    await expect(repo.find(bad as unknown as string)).rejects.toThrow('orgId inválido');
  });
});

describe('paginate', () => {
  beforeEach(clearDb);

  it('recorre todo por cursor, en _id descendente y sin mezclar organizaciones', async () => {
    await seed(orgA, 5);
    await seed(orgB, 3);
    const names: string[] = [];
    let cursor: string | undefined;
    let pages = 0;

    do {
      const page = await repo.paginate(orgA, {}, { limit: 2, cursor });
      names.push(...page.items.map((item) => item.name));
      cursor = page.nextCursor ?? undefined;
      pages++;
    } while (cursor);

    expect(pages).toBe(3);
    expect(names).toEqual(['item-4', 'item-3', 'item-2', 'item-1', 'item-0']);
  });

  it('un cursor de B no muestra documentos de B', async () => {
    await seed(orgA, 1);
    const other = await repo.insertOne(orgB, { name: 'de-b' });

    const page = await repo.paginate(orgA, {}, { cursor: other._id.toHexString() });

    expect(page.items.map((item) => item.name)).toEqual(['item-0']);
  });

  it('respeta una condición sobre _id del filtro al usar cursor', async () => {
    await seed(orgA, 3);
    const [newest, , oldest] = (await repo.paginate(orgA)).items;

    const page = await repo.paginate(
      orgA,
      { _id: { $ne: oldest!._id } },
      { cursor: newest!._id.toHexString() },
    );

    expect(page.items.map((item) => item.name)).toEqual(['item-1']);
  });

  it('usa 20 por defecto, topa en 100 y devuelve nextCursor null al final', async () => {
    await (await raw()).insertMany(Array.from({ length: 101 }, () => ({ orgId: orgA, name: 'x' })));

    expect((await repo.paginate(orgA)).items).toHaveLength(20);
    const capped = await repo.paginate(orgA, {}, { limit: 1000 });
    expect(capped.items).toHaveLength(100);
    const rest = await repo.paginate(orgA, {}, { cursor: capped.nextCursor! });
    expect(rest.items).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
  });

  it.each([{ cursor: 'no-es-un-id' }, { cursor: '' }, { limit: 0 }, { limit: 1.5 }, { limit: NaN }])(
    'responde 400 con %o',
    async (params) => {
      await expect(repo.paginate(orgA, {}, params)).rejects.toMatchObject({ status: 400 });
    },
  );
});
