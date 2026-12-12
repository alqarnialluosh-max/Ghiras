import "server-only";
import { one, pool } from "./db";

/**
 * Fixed-window limiter stored in Postgres so it works across multiple instances.
 * Returns true when the action is allowed.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const row = await one<{ hits: number }>(
    `INSERT INTO rate_limits (key, hits, reset_at)
       VALUES ($1, 1, now() + make_interval(secs => $2))
     ON CONFLICT (key) DO UPDATE SET
       hits     = CASE WHEN rate_limits.reset_at < now() THEN 1 ELSE rate_limits.hits + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at < now() THEN now() + make_interval(secs => $2) ELSE rate_limits.reset_at END
     RETURNING hits`,
    [key, windowSeconds],
  );
  return (row?.hits ?? 0) <= limit;
}

/** Expired counters are only noise: drop windows that ended more than a day ago (run by the jobs cron). */
export async function pruneRateLimits() {
  const r = await pool.query(`DELETE FROM rate_limits WHERE reset_at < now() - interval '1 day'`);
  return r.rowCount ?? 0;
}

/** Whether a key is already over its limit, without counting this request (for limiting only failures). */
export async function rateBlocked(key: string, limit: number): Promise<boolean> {
  const row = await one<{ hits: number }>(`SELECT hits FROM rate_limits WHERE key = $1 AND reset_at > now()`, [key]);
  return (row?.hits ?? 0) >= limit;
}
