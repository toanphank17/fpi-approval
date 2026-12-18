import { Client } from "pg";
import { randomUUID } from "node:crypto";

export const DB_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

/** A connection that acts as a specific signed-in user (role authenticated + JWT claims), so RLS and grants apply. */
export class Actor {
  constructor(public client: Client, public userId: string | null, public email: string) {}

  static async as(email: string | null): Promise<Actor> {
    const client = new Client({ connectionString: DB_URL });
    await client.connect();
    let id: string | null = null;
    if (email) {
      const r = await client.query("select id from public.profiles where email = $1", [email]);
      if (!r.rows[0]) throw new Error(`unknown user ${email}`);
      id = r.rows[0].id;
    }
    return new Actor(client, id, email ?? "anon");
  }

  /** Run one statement inside a transaction as this user. */
  async q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    await this.client.query("begin");
    try {
      await this.client.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify(this.userId ? { sub: this.userId, role: "authenticated" } : { role: "anon" }),
      ]);
      await this.client.query(this.userId ? "set local role authenticated" : "set local role anon");
      const r = await this.client.query(sql, params);
      await this.client.query("commit");
      return r.rows as T[];
    } catch (e) {
      await this.client.query("rollback");
      const err = e as Error & { detail?: string };
      if (err.detail) err.message = `${err.message} ${err.detail}`;
      throw err;
    }
  }

  async one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
    const rows = await this.q<T>(sql, params);
    return rows[0];
  }

  async close() {
    await this.client.end();
  }
}

export async function superuser() {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  return c;
}

export const key = () => randomUUID();
