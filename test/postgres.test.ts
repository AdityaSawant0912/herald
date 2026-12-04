import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { createHerald, defineEvent, HeraldError } from "../src/index.js";
import type { Channel } from "../src/index.js";
import { postgresSchemaSql, postgresStore, type Queryable } from "../src/postgres.js";
import { runStoreContract } from "../src/testing/index.js";

const url = process.env.HERALD_TEST_POSTGRES_URL;
// Never let the real-Postgres suite skip silently in CI.
if (process.env.CI && !url) throw new Error("HERALD_TEST_POSTGRES_URL must be set in CI");

let seq = 0;
const freshSchema = () => `herald_t_${process.pid}_${Date.now().toString(36)}_${++seq}`;

async function freshStore(db: Queryable) {
  const schema = freshSchema();
  const store = postgresStore({ db, schema });
  await store.migrate!();
  return { store, schema, cleanup: async () => void (await db.query(`DROP SCHEMA "${schema}" CASCADE`)) };
}

/** Behavior every Postgres-compatible driver must show, beyond the shared contract. */
function postgresCases(name: string, db: () => Queryable) {
  describe(`postgres extras: ${name}`, () => {
    it("migrate is idempotent and records schema version 2", async () => {
      const { store, schema, cleanup } = await freshStore(db());
      await store.migrate!();
      const { rows } = await db().query(`SELECT max(version) AS v FROM ${schema}.herald_schema_version`);
      expect(rows).toEqual([{ v: 2 }]);
      await cleanup();
    });

    it("migrate upgrades a v1 database to v2 without losing inbox rows", async () => {
      const { store, schema, cleanup } = await freshStore(db());
      // Roll the schema back to its v1 shape, with an existing row.
      await db().query(`DROP INDEX ${schema}.herald_inbox_key_idx`);
      await db().query(`ALTER TABLE ${schema}.herald_inbox DROP COLUMN idempotency_key`);
      await db().query(`DELETE FROM ${schema}.herald_schema_version`);
      await db().query(`INSERT INTO ${schema}.herald_schema_version (version) VALUES (1)`);
      await db().query(
        `INSERT INTO ${schema}.herald_inbox (recipient_id, notification_id, title, body) VALUES ('u1', 'n1', 'old', 'b')`,
      );

      await store.migrate!();

      const { rows } = await db().query(`SELECT version FROM ${schema}.herald_schema_version ORDER BY version`);
      expect(rows).toEqual([{ version: 1 }, { version: 2 }]);
      expect((await store.inboxList({ recipientId: "u1" })).items.map((i) => i.title)).toEqual(["old"]);
      const a = await store.inboxAdd({ recipientId: "u1", notificationId: "n2", title: "new", body: "b", key: "k" });
      expect((await store.inboxAdd({ recipientId: "u1", notificationId: "n2", title: "new", body: "b", key: "k" })).id).toBe(a.id);
      await cleanup();
    });

    it("notify → processPending delivers end to end", async () => {
      const { store, cleanup } = await freshStore(db());
      const sent: string[] = [];
      const slack: Channel<{ text: string }, string> = {
        name: "slack",
        send: async (m, to) => {
          sent.push(`${to}:${m.text}`);
          return { providerId: "p" };
        },
        classifyError: () => ({ retryable: true }),
      };
      const herald = createHerald({
        store,
        channels: { slack },
        events: {
          hi: defineEvent<{ name: string; at: Date }>()({
            channels: ["slack"],
            // The payload comes back from jsonb: `at` is a string now.
            templates: { slack: (p) => ({ text: `${p.name}@${String(p.at)}` }) },
          }),
        },
      });
      const at = new Date("2026-01-01T00:00:00.000Z");
      const id = await herald.notify("hi", { name: "Ada", at }, { to: [{ id: "u1" }, { id: "u2" }] });
      expect(await herald.processPending()).toEqual({ claimed: 2, sent: 2, retried: 0, dead: 0 });
      expect(sent.sort()).toEqual([`u1:Ada@${at.toISOString()}`, `u2:Ada@${at.toISOString()}`]);
      const got = await store.getNotification(id);
      expect(got!.deliveries.map((d) => d.status)).toEqual(["sent", "sent"]);
      await cleanup();
    });

    it("inline send claims only its own notification", async () => {
      const { store, cleanup } = await freshStore(db());
      const sent: string[] = [];
      const ch: Channel<string, string> = {
        name: "c",
        send: async (_m, to) => (sent.push(to), {}),
        classifyError: () => ({ retryable: true }),
      };
      const herald = createHerald({
        store,
        channels: { c: ch },
        events: { e: defineEvent<object>()({ channels: ["c"], templates: { c: () => "m" } }) },
      });
      await herald.notify("e", {}, { to: [{ id: "other" }] });
      await herald.notify("e", {}, { to: [{ id: "mine" }], inline: true });
      expect(sent).toEqual(["mine"]);
      await cleanup();
    });

    it("ids beyond bigint range are 'not found', never a cast error", async () => {
      const { store, cleanup } = await freshStore(db());
      const huge = "9".repeat(30);
      expect(await store.getNotification(huge)).toBeNull();
      expect(await store.retryDelivery(huge)).toBe(false);
      expect(await store.claim({ limit: 1, now: new Date(), leaseMs: 1000, notificationId: huge })).toEqual([]);
      await store.inboxMarkRead("u", [huge]);
      await cleanup();
    });

    it("a reserved word works as the schema name", async () => {
      const store = postgresStore({ db: db(), schema: "user" });
      await store.migrate!();
      const { id } = await store.enqueue({
        event: "e", payload: {}, priority: "normal", idempotencyKey: `kw-${Date.now()}`, subject: null, deliveries: [],
      });
      expect(await store.getNotification(id)).not.toBeNull();
      await db().query(`DROP SCHEMA "user" CASCADE`);
    });

    it("purge removes old notifications that never had deliveries", async () => {
      const { store, cleanup } = await freshStore(db());
      const { id } = await store.enqueue({
        event: "e", payload: {}, priority: "normal", idempotencyKey: "empty", subject: null, deliveries: [],
      });
      await store.purge({ olderThan: new Date(Date.now() + 60_000) });
      expect(await store.getNotification(id)).toBeNull();
      await cleanup();
    });
  });
}

describe("postgresStore config", () => {
  it("never emits CREATE SCHEMA for public (needs CREATE on the database even when it exists)", () => {
    expect(postgresSchemaSql()).not.toMatch(/CREATE SCHEMA/);
    expect(postgresSchemaSql({ schema: "herald" })).toMatch(/CREATE SCHEMA IF NOT EXISTS "herald"/);
  });

  it("rejects a schema name that is not a plain identifier", () => {
    const db: Queryable = { query: async () => ({ rows: [] }) };
    expect(() => postgresStore({ db, schema: "x; drop table y" })).toThrow(HeraldError);
    expect(() => postgresSchemaSql({ schema: "Bad-Name" })).toThrow(/must match/);
  });
});

// ---- PGlite: always runs, no Docker needed (single connection, so no true parallelism) ----
const lite = new PGlite();
afterAll(() => lite.close());
runStoreContract({ name: "postgres (pglite)", create: () => freshStore(lite) });
postgresCases("pglite", () => lite);

// ---- Real Postgres via `pg`: required in CI ----
describe.skipIf(!url)("real postgres", () => {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  afterAll(() => pool.end());

  runStoreContract({ name: "postgres (pg)", create: () => freshStore(pool) });
  postgresCases("pg", () => pool);

  it("parallel claims on separate connections never overlap", async () => {
    const { store, cleanup } = await freshStore(pool);
    await store.enqueue({
      event: "e", payload: {}, priority: "normal", idempotencyKey: "par", subject: null,
      deliveries: Array.from({ length: 40 }, (_, i) => ({ channel: "c", address: i, recipientId: `u${i}`, status: "pending" as const })),
    });
    const now = new Date();
    const batches = await Promise.all(Array.from({ length: 8 }, () => store.claim({ limit: 10, now, leaseMs: 5000 })));
    const ids = batches.flat().map((d) => d.id);
    expect(ids).toHaveLength(40);
    expect(new Set(ids).size).toBe(40);
    await cleanup();
  });

  it("concurrent enqueues with one idempotency key create exactly one notification", async () => {
    const { store, schema, cleanup } = await freshStore(pool);
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        store.enqueue({
          event: "e", payload: {}, priority: "normal", idempotencyKey: "race", subject: null,
          deliveries: [{ channel: "c", address: "a", recipientId: "u", status: "pending" }],
        }),
      ),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${schema}.herald_deliveries`);
    expect(rows[0].n).toBe(1);
    await cleanup();
  });

  it("parallel migrate() calls are safe", async () => {
    const schema = freshSchema();
    await Promise.all(Array.from({ length: 5 }, () => postgresStore({ db: pool, schema }).migrate!()));
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
  });
});

// ---- Real Postgres via postgres.js (the `postgres` package), through the documented shim ----
describe.skipIf(!url)("real postgres (postgres.js)", () => {
  // `prepare: false` is what Supabase's transaction pooler needs; test both.
  for (const prepare of [true, false]) {
    const sql = postgres(url!, { max: 10, prepare, onnotice: () => {} });
    afterAll(() => sql.end());
    // The shim from docs/stores/postgres.md, verbatim.
    const db: Queryable = { query: async (text, values) => ({ rows: await sql.unsafe(text, values as never[]) }) };

    runStoreContract({ name: `postgres (postgres.js, prepare: ${prepare})`, create: () => freshStore(db) });
    postgresCases(`postgres.js, prepare: ${prepare}`, () => db);
  }
});
