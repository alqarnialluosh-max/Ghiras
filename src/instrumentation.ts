/** Background jobs (once per server process). Calls an internal key-protected endpoint over localhost. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const key = process.env.HASH_SECRET;
  // Always on: renewals, the centre's automatic absences and the email outbox need it even without Salla/Teams.
  if (!key || process.env.JOBS_DISABLED === "true") return;
  const port = process.env.PORT ?? "3000";
  const every = Number(process.env.JOBS_EVERY_MINUTES ?? 15) * 60_000;
  const run = () =>
    fetch(`http://127.0.0.1:${port}/api/cron/jobs`, { method: "POST", headers: { "x-cron-key": key } }).catch(() => {});
  setTimeout(run, 90_000);
  setInterval(run, every);
}
