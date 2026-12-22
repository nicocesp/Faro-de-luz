/**
 * Integridad de la base: restricciones, casos válidos y promoción de ediciones,
 * todo dentro de una transacción que se revierte al final.
 */
import pg from 'pg';
import { pgClientConfig } from '../../scripts/test-database-target.mjs';
import { ids, rejections, richText, setupSql } from './support/integrity-cases.js';
import { runNpm, testTarget, withPg } from './test-database.js';

const target = testTarget();
const TOUCHED = [
  'users',
  'access_tokens',
  'audit_logs',
  'content_items',
  'content_editions',
  'news_editions',
  'media_assets',
  'edition_images',
  'recurring_service_editions',
  'service_exception_keys',
  'service_exception_editions',
  'event_editions',
  'theme_editions',
  'sermon_editions',
];

async function rowCounts(client: pg.Client): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of TOUCHED) {
    const result = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
    counts[table] = (result.rows[0] as { n: number }).n;
  }
  return counts;
}

describe('Integridad de la base sobre PostgreSQL real', () => {
  let client: pg.Client;
  let before: Record<string, number>;

  const count = async (sql: string): Promise<number> =>
    ((await client.query(`SELECT count(*)::int AS n FROM ${sql}`)).rows[0] as { n: number }).n;

  beforeAll(async () => {
    const seed = runNpm('db:seed', target.url);
    expect(seed.status, seed.output).toBe(0);
    client = new pg.Client(pgClientConfig(target, 'faro-de-luz-tests'));
    await client.connect();
    before = await rowCounts(client);
    await client.query('BEGIN');
    // Cada sentencia es un caso positivo: si la base la rechaza, falla la suite.
    for (const sql of setupSql) await client.query(sql);
  });

  afterAll(async () => {
    await client.end();
  });

  it('cubre 24 rechazos', () => {
    expect(rejections).toHaveLength(24);
  });

  it.each(rejections)('rechaza: $rule ($constraint)', async (rejection) => {
    await client.query('SAVEPOINT caso');
    try {
      await expect(client.query(rejection.sql)).rejects.toMatchObject({
        code: rejection.sqlstate,
        constraint: rejection.constraint,
      });
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT caso');
    }
  });

  it('promueve un borrador: la edición anterior cae en cascada y la imagen se conserva', async () => {
    await client.query(
      `UPDATE news_editions SET title = 'Noticia revisada', body = '${richText('Revisada')}',
              news_date = '2026-11-03' WHERE edition_id = '${ids.newsDraft}'`,
    );
    await client.query(`DELETE FROM content_editions WHERE id = '${ids.newsPublished}'`);
    await client.query(
      `UPDATE content_editions SET stage = 'PUBLISHED', review_state = NULL, published_at = now(),
              published_by = '${ids.owner}' WHERE id = '${ids.newsDraft}'`,
    );
    expect(await count(`news_editions WHERE edition_id = '${ids.newsPublished}'`)).toBe(0);
    expect(await count(`edition_images WHERE edition_id = '${ids.newsPublished}'`)).toBe(0);
    expect(await count(`media_assets WHERE id = '${ids.image}'`)).toBe(1);
    expect(
      await count(`content_editions WHERE content_id = '${ids.news}' AND stage = 'PUBLISHED'`),
    ).toBe(1);
  });

  it('ROLLBACK: no quedan datos de las pruebas', async () => {
    await client.query('ROLLBACK');
    expect(await withPg(target, rowCounts)).toEqual(before);
    expect(before['users']).toBe(0);
  });
});
