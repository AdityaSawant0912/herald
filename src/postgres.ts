import { HeraldError } from "./errors.js";
import type {
  ClaimedDelivery,
  DeliveryPage,
  DeliveryRecord,
  InboxItem,
  InboxPage,
  ListedDelivery,
  NotificationRecord,
  Store,
} from "./store.js";
import type { TerminalStatus } from "./types.js";

/**
 * Anything with a pg-style `query`: `pg.Pool`, `pg.Client`, Neon's serverless
 * `Pool`, PGlite. postgres.js fits through a one-line wrapper:
 * `{ query: async (text, values) => ({ rows: await sql.unsafe(text, values as never[]) }) }`.
 * Herald never imports a driver and never opens connections.
 */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface PostgresStoreOptions {
  db: Queryable;
  /** Postgres schema holding Herald's tables. Default `public`. Plain identifier only. */
  schema?: string;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
/** A bigint id: at most 18 digits, so `::bigint` can never overflow (it would throw, not return "not found"). */
const DIGITS = /^\d{1,18}$/;
const DEFAULT_PAGE = 50;
const TERMINAL: readonly TerminalStatus[] = ["sent", "dead", "skipped", "cancelled"];
const SCHEMA_VERSION = 2;

function checkSchema(schema: string): string {
  if (!IDENT.test(schema))
    throw new HeraldError("invalid_config", `postgres schema "${schema}" must match ${IDENT}`);
  return schema;
}

/**
 * The current schema as plain DDL, for apps that manage migrations themselves (Prisma,
 * Drizzle, SQL files). Idempotent. `store.migrate()` runs the same statements
 * atomically under an advisory lock.
 */
export function postgresSchemaSql(opts: { schema?: string } = {}): string {
  const name = checkSchema(opts.schema ?? "public");
  const s = `"${name}"`; // quoted: the regex already excludes quotes, quoting also allows reserved words
  // CREATE SCHEMA checks CREATE-on-database *before* IF NOT EXISTS, so it would fail for a
  // least-privilege role even though public exists. Only emit it for a custom schema.
  const createSchema = name === "public" ? "" : `CREATE SCHEMA IF NOT EXISTS ${s};
`;
  // Timestamps are timestamptz(3): millisecond precision, exactly what a JS Date holds,
  // so keyset cursors and lease times round-trip without loss.
  return `
${createSchema}
CREATE TABLE IF NOT EXISTS ${s}.herald_schema_version (
  version integer PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ${s}.herald_notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event text NOT NULL,
  payload jsonb,
  priority text NOT NULL CHECK (priority IN ('normal', 'critical')),
  idempotency_key text NOT NULL UNIQUE,
  subject text,
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS herald_notifications_subject_idx
  ON ${s}.herald_notifications (subject) WHERE subject IS NOT NULL;
CREATE INDEX IF NOT EXISTS herald_notifications_created_idx
  ON ${s}.herald_notifications (created_at);

CREATE TABLE IF NOT EXISTS ${s}.herald_deliveries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- NO ACTION (not RESTRICT, not CASCADE): purge deletes deliveries and their
  -- notifications in one statement, which only works because NO ACTION is checked at statement end.
  notification_id bigint NOT NULL REFERENCES ${s}.herald_notifications (id),
  channel text NOT NULL,
  address jsonb,
  recipient_id text,
  status text NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'retry', 'dead', 'skipped', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz(3),
  lease_until timestamptz(3),
  last_error text,
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS herald_deliveries_due_idx
  ON ${s}.herald_deliveries (next_attempt_at NULLS FIRST, created_at, id) WHERE status IN ('pending', 'retry');
CREATE INDEX IF NOT EXISTS herald_deliveries_lease_idx
  ON ${s}.herald_deliveries (lease_until) WHERE status = 'sending';
CREATE INDEX IF NOT EXISTS herald_deliveries_notification_idx
  ON ${s}.herald_deliveries (notification_id);
CREATE INDEX IF NOT EXISTS herald_deliveries_created_idx
  ON ${s}.herald_deliveries (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS herald_deliveries_recipient_idx
  ON ${s}.herald_deliveries (recipient_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS ${s}.herald_inbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipient_id text NOT NULL,
  notification_id text NOT NULL, -- no FK: purge never touches the inbox
  title text NOT NULL,
  body text NOT NULL,
  data jsonb,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  read_at timestamptz(3)
);
CREATE INDEX IF NOT EXISTS herald_inbox_recipient_idx
  ON ${s}.herald_inbox (recipient_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS herald_inbox_unread_idx
  ON ${s}.herald_inbox (recipient_id) WHERE read_at IS NULL;

-- v2: idempotent inbox writes (a retried in-app delivery never shows twice).
-- ADD COLUMN without a default is metadata-only: instant on any table size.
ALTER TABLE ${s}.herald_inbox ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS herald_inbox_key_idx
  ON ${s}.herald_inbox (idempotency_key);

INSERT INTO ${s}.herald_schema_version (version) VALUES (${SCHEMA_VERSION}) ON CONFLICT DO NOTHING;
`.trim();
}

// ---- row mapping ------------------------------------------------------------

type Row = Record<string, unknown>;

const iso = (d: Date) => d.toISOString();
const str = (v: unknown) => String(v);
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(v as string));
const dateOrNull = (v: unknown): Date | null => (v === null || v === undefined ? null : date(v));
/**
 * JSON for a jsonb parameter. `undefined` becomes SQL-side JSON null, like the memory store.
 * Bind it as `$n::text::jsonb`, never `$n::jsonb`: drivers that infer the parameter type
 * (postgres.js) would see jsonb and JSON-encode the string a second time.
 */
const jsonParam = (v: unknown) => JSON.stringify(v ?? null);

function delivery(r: Row, prefix = ""): DeliveryRecord {
  const g = (k: string) => r[prefix + k];
  const recipientId = g("recipient_id");
  return {
    id: str(g("id")),
    notificationId: str(g("notification_id")),
    channel: g("channel") as string,
    address: g("address") ?? null,
    ...(recipientId !== null && recipientId !== undefined && { recipientId: recipientId as string }),
    status: g("status") as DeliveryRecord["status"],
    attempts: Number(g("attempts")),
    nextAttemptAt: dateOrNull(g("next_attempt_at")),
    leaseUntil: dateOrNull(g("lease_until")),
    lastError: (g("last_error") as string | null) ?? null,
    createdAt: date(g("created_at")),
  };
}

function notification(r: Row, prefix = ""): NotificationRecord {
  const g = (k: string) => r[prefix + k];
  return {
    id: str(g("id")),
    event: g("event") as string,
    payload: g("payload") ?? null,
    priority: g("priority") as NotificationRecord["priority"],
    idempotencyKey: g("idempotency_key") as string,
    subject: (g("subject") as string | null) ?? null,
    createdAt: date(g("created_at")),
  };
}

function inboxItem(r: Row): InboxItem {
  return {
    id: str(r.id),
    recipientId: r.recipient_id as string,
    notificationId: r.notification_id as string,
    title: r.title as string,
    body: r.body as string,
    ...(r.data !== null && r.data !== undefined && { data: r.data }),
    createdAt: date(r.created_at),
    readAt: dateOrNull(r.read_at),
  };
}

const D_COLS = (a: string) =>
  `${a}.id::text AS id, ${a}.notification_id::text AS notification_id, ${a}.channel, ${a}.address,
   ${a}.recipient_id, ${a}.status, ${a}.attempts, ${a}.next_attempt_at, ${a}.lease_until, ${a}.last_error, ${a}.created_at`;
const N_COLS = (a: string, p = "") =>
  `${a}.id::text AS ${p}id, ${a}.event AS ${p}event, ${a}.payload AS ${p}payload, ${a}.priority AS ${p}priority,
   ${a}.idempotency_key AS ${p}idempotency_key, ${a}.subject AS ${p}subject, ${a}.created_at AS ${p}created_at`;

// Keyset cursor over (created_at, id), newest first. created_at is millisecond precision (timestamptz(3)).
const encodeCursor = (x: { createdAt: Date; id: string }) => btoa(`${x.createdAt.getTime()}|${x.id}`);
function decodeCursor(cursor: string): { at: string; id: string } | null {
  const [ms, id] = atob(cursor).split("|");
  if (!ms || !id || !DIGITS.test(ms) || !DIGITS.test(id)) return null;
  return { at: new Date(Number(ms)).toISOString(), id };
}

/**
 * Postgres Store. Every method is a single SQL statement (CTEs where needed),
 * so it works over pooled and serverless connections without transactions.
 * Call `migrate()` once (or apply `postgresSchemaSql()` yourself) before use.
 */
export function postgresStore(options: PostgresStoreOptions): Store {
  const { db } = options;
  const schema = checkSchema(options.schema ?? "public");
  const s = `"${schema}"`;
  const N = `${s}.herald_notifications`;
  const D = `${s}.herald_deliveries`;
  const I = `${s}.herald_inbox`;

  const rows = async (text: string, values: unknown[] = []) => (await db.query(text, values)).rows;
  const count = async (text: string, values: unknown[]) => Number((await rows(text, values))[0]?.n ?? 0);

  /** Keyset page: fetch limit+1 to know whether there is a next page. */
  function pageOf<T extends { createdAt: Date; id: string }>(items: T[], size: number) {
    const page = items.slice(0, size);
    const last = page[page.length - 1];
    return { items: page, nextCursor: items.length > size && last ? encodeCursor(last) : null };
  }

  return {
    async migrate() {
      // One DO block = one statement: atomic, and valid over the extended query protocol
      // (PGlite, Neon), where a multi-statement string is rejected.
      await rows(`DO $herald$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('herald:${schema}'));
  ${postgresSchemaSql({ schema })}
END
$herald$`);
    },

    async enqueue(n) {
      const deliveries = n.deliveries.map((d) => ({
        channel: d.channel,
        address: d.address ?? null,
        recipient_id: d.recipientId ?? null,
        status: d.status,
      }));
      const inserted = await rows(
        `WITH n AS (
           INSERT INTO ${N} (event, payload, priority, idempotency_key, subject)
           VALUES ($1, $2::text::jsonb, $3, $4, $5)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id
         ), d AS (
           INSERT INTO ${D} (notification_id, channel, address, recipient_id, status)
           SELECT n.id, x.e->>'channel', NULLIF(x.e->'address', 'null'::jsonb), x.e->>'recipient_id', x.e->>'status'
           FROM n, jsonb_array_elements($6::text::jsonb) WITH ORDINALITY AS x(e, ord)
           ORDER BY x.ord
         )
         SELECT id::text AS id FROM n`,
        [n.event, jsonParam(n.payload), n.priority, n.idempotencyKey, n.subject, JSON.stringify(deliveries)],
      );
      if (inserted[0]) return { id: str(inserted[0].id), created: true };
      // Duplicate key. Separate statement: under a concurrent insert, the conflicting row
      // is not visible in the first statement's snapshot.
      const existing = await rows(`SELECT id::text AS id FROM ${N} WHERE idempotency_key = $1`, [n.idempotencyKey]);
      if (!existing[0]) throw new Error(`enqueue: idempotency key "${n.idempotencyKey}" conflicted but no row was found`);
      return { id: str(existing[0].id), created: false };
    },

    async claim({ limit, now, leaseMs, notificationId }) {
      if (notificationId !== undefined && !DIGITS.test(notificationId)) return [];
      const only = notificationId !== undefined ? "AND notification_id = $4::bigint" : "";
      const values: unknown[] = [iso(now), limit, iso(new Date(now.getTime() + leaseMs))];
      if (notificationId !== undefined) values.push(notificationId);
      // Two locked subqueries, not OR/UNION in one: FOR UPDATE can't be used with UNION,
      // and an OR across the two partial indexes falls back to a scan.
      const got = await rows(
        `WITH due AS (
           SELECT id FROM ${D}
           WHERE status IN ('pending', 'retry') AND (next_attempt_at IS NULL OR next_attempt_at <= $1::timestamptz) ${only}
           ORDER BY next_attempt_at NULLS FIRST, created_at, id
           LIMIT $2 FOR UPDATE SKIP LOCKED
         ), expired AS (
           SELECT id FROM ${D}
           WHERE status = 'sending' AND lease_until <= $1::timestamptz ${only}
           ORDER BY lease_until, id
           LIMIT $2 FOR UPDATE SKIP LOCKED
         ), picked AS (
           SELECT id FROM due UNION ALL SELECT id FROM expired LIMIT $2
         )
         UPDATE ${D} d
         SET status = 'sending', attempts = d.attempts + 1, lease_until = $3::timestamptz
         FROM picked p, ${N} n
         WHERE d.id = p.id AND n.id = d.notification_id
         RETURNING ${D_COLS("d")}, ${N_COLS("n", "n_")}`,
        values,
      );
      return got.map((r): ClaimedDelivery => ({ ...delivery(r), notification: notification(r, "n_") }));
    },

    async recordResult(deliveryId, result) {
      if (!DIGITS.test(deliveryId)) return;
      const next = result.status === "retry" ? iso(result.nextAttemptAt) : null;
      const error = result.status === "sent" ? null : result.error;
      const refund = result.status === "retry" && result.refundAttempt === true;
      // Only a row still `sending`: a late result never un-cancels a row.
      await rows(
        `UPDATE ${D} SET status = $2, next_attempt_at = $3::timestamptz, last_error = $4, lease_until = NULL,
           attempts = CASE WHEN $5::boolean THEN GREATEST(attempts - 1, 0) ELSE attempts END
         WHERE id = $1::bigint AND status = 'sending'`,
        [deliveryId, result.status, next, error, refund],
      );
    },

    async getNotification(id) {
      if (!DIGITS.test(id)) return null;
      const [n] = await rows(`SELECT ${N_COLS("n")} FROM ${N} n WHERE n.id = $1::bigint`, [id]);
      if (!n) return null;
      const ds = await rows(`SELECT ${D_COLS("d")} FROM ${D} d WHERE d.notification_id = $1::bigint ORDER BY d.id`, [id]);
      return { notification: notification(n), deliveries: ds.map((r) => delivery(r)) };
    },

    async listDeliveries(q): Promise<DeliveryPage> {
      const size = q.limit ?? DEFAULT_PAGE;
      const where: string[] = [];
      const values: unknown[] = [];
      const add = (sql: string, v: unknown) => {
        values.push(v);
        where.push(sql.replace("?", `$${values.length}`));
      };
      if (q.recipientId !== undefined) add("d.recipient_id = ?", q.recipientId);
      if (q.event !== undefined) add("n.event = ?", q.event);
      if (q.channel !== undefined) add("d.channel = ?", q.channel);
      if (q.status !== undefined) add("d.status = ?", q.status);
      if (q.subject !== undefined) add("n.subject = ?", q.subject);
      if (q.since) add("d.created_at >= ?::timestamptz", iso(q.since));
      if (q.until) add("d.created_at < ?::timestamptz", iso(q.until));
      if (q.cursor) {
        const c = decodeCursor(q.cursor);
        if (!c) return { items: [], nextCursor: null };
        values.push(c.at, c.id);
        where.push(`(d.created_at, d.id) < ($${values.length - 1}::timestamptz, $${values.length}::bigint)`);
      }
      values.push(size + 1);
      const got = await rows(
        `SELECT ${D_COLS("d")}, n.event AS n_event, n.subject AS n_subject
         FROM ${D} d JOIN ${N} n ON n.id = d.notification_id
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY d.created_at DESC, d.id DESC
         LIMIT $${values.length}`,
        values,
      );
      const items = got.map(
        (r): ListedDelivery => ({ ...delivery(r), event: r.n_event as string, subject: (r.n_subject as string | null) ?? null }),
      );
      return pageOf(items, size);
    },

    async retryDelivery(deliveryId) {
      if (!DIGITS.test(deliveryId)) return false;
      return (
        (await count(
          `WITH u AS (
             UPDATE ${D} SET status = 'pending', attempts = 0, next_attempt_at = NULL, lease_until = NULL
             WHERE id = $1::bigint AND status = 'dead' RETURNING 1
           ) SELECT count(*)::int AS n FROM u`,
          [deliveryId],
        )) > 0
      );
    },

    async cancel({ subject }) {
      return count(
        `WITH u AS (
           UPDATE ${D} d SET status = 'cancelled', next_attempt_at = NULL, lease_until = NULL
           FROM ${N} n
           WHERE n.id = d.notification_id AND n.subject = $1 AND d.status IN ('pending', 'retry')
           RETURNING 1
         ) SELECT count(*)::int AS n FROM u`,
        [subject],
      );
    },

    async purge({ olderThan, statuses }) {
      const allowed = (statuses ?? TERMINAL).filter((x) => TERMINAL.includes(x));
      // A data-modifying CTE sees one snapshot: NOT EXISTS would still see the rows `del`
      // removes, so those ids are excluded explicitly. Notifications go only if old AND
      // left with no deliveries (including ones that never had any).
      return count(
        `WITH del AS (
           DELETE FROM ${D}
           WHERE created_at < $1::timestamptz
             AND status IN (SELECT jsonb_array_elements_text($2::text::jsonb))
           RETURNING id
         ), gone AS (
           DELETE FROM ${N} n
           WHERE n.created_at < $1::timestamptz
             AND NOT EXISTS (
               SELECT 1 FROM ${D} d
               WHERE d.notification_id = n.id
                 AND NOT EXISTS (SELECT 1 FROM del WHERE del.id = d.id) -- anti-join, not NOT IN: scales to huge purges
             )
         )
         SELECT count(*)::int AS n FROM del`,
        [iso(olderThan), JSON.stringify(allowed)],
      );
    },

    async inboxAdd(item) {
      const cols = "id::text AS id, recipient_id, notification_id, title, body, data, created_at, read_at";
      const inserted = await rows(
        `INSERT INTO ${I} (recipient_id, notification_id, title, body, data, idempotency_key)
         VALUES ($1, $2, $3, $4, $5::text::jsonb, $6)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING ${cols}`,
        [
          item.recipientId,
          item.notificationId,
          item.title,
          item.body,
          item.data === undefined ? null : jsonParam(item.data),
          item.key ?? null, // NULL keys never conflict
        ],
      );
      if (inserted[0]) return inboxItem(inserted[0]);
      // Key already used. Separate statement for the same snapshot reason as enqueue.
      // Scoped to the recipient: never hand back someone else's item.
      const [existing] = await rows(`SELECT ${cols} FROM ${I} WHERE idempotency_key = $1 AND recipient_id = $2`, [
        item.key,
        item.recipientId,
      ]);
      if (!existing) throw new Error(`inboxAdd: key "${item.key}" is already used by another recipient`);
      return inboxItem(existing);
    },

    async inboxList(q): Promise<InboxPage> {
      const size = q.limit ?? DEFAULT_PAGE;
      const values: unknown[] = [q.recipientId];
      let extra = q.unreadOnly ? " AND read_at IS NULL" : "";
      if (q.cursor) {
        const c = decodeCursor(q.cursor);
        if (!c) return { items: [], nextCursor: null };
        values.push(c.at, c.id);
        extra += ` AND (created_at, id) < ($2::timestamptz, $3::bigint)`;
      }
      values.push(size + 1);
      const got = await rows(
        `SELECT id::text AS id, recipient_id, notification_id, title, body, data, created_at, read_at
         FROM ${I} WHERE recipient_id = $1${extra}
         ORDER BY created_at DESC, id DESC LIMIT $${values.length}`,
        values,
      );
      return pageOf(got.map(inboxItem), size);
    },

    async inboxMarkRead(recipientId, ids) {
      const valid = ids.filter((id) => DIGITS.test(id));
      if (valid.length === 0) return;
      await rows(
        `UPDATE ${I} SET read_at = now()
         WHERE recipient_id = $1 AND read_at IS NULL
           AND id IN (SELECT jsonb_array_elements_text($2::text::jsonb)::bigint)`,
        [recipientId, JSON.stringify(valid)],
      );
    },

    async inboxUnreadCount(recipientId) {
      return count(`SELECT count(*)::int AS n FROM ${I} WHERE recipient_id = $1 AND read_at IS NULL`, [recipientId]);
    },

    async inboxMarkAllRead(recipientId) {
      return count(
        `WITH u AS (
           UPDATE ${I} SET read_at = now() WHERE recipient_id = $1 AND read_at IS NULL RETURNING 1
         ) SELECT count(*)::int AS n FROM u`,
        [recipientId],
      );
    },
  };
}
