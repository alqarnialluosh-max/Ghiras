import asyncio, sys, json, urllib.request, secrets
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
from playwright.async_api import async_playwright
st = load(); CA = st["CA"]
def cron():
    return json.loads(urllib.request.urlopen(urllib.request.Request(BASE + "/api/cron/jobs", method="POST", headers={"x-cron-key": ENV["HASH_SECRET"].strip('"')})).read()).get("centerAbsence")
async def main():
    kids = [st["k7"], st["k9"]]
    for i in range(6):
        kids.append(sql(f"INSERT INTO center_children (center_id,class_id,full_name,birth_date,gender,created_by) VALUES ('{CA}','{st['Y']}','سباق {i} {st['R']}','2021-01-01','m','{st['admin']}') RETURNING id").splitlines()[0])
    sql("SET session_replication_role = replica; UPDATE center_children SET created_at = now() - interval '1 day' WHERE id IN (" + ",".join(f"'{k}'" for k in kids) + ")")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"])
        loop = asyncio.get_running_loop()
        res = await asyncio.gather(loop.run_in_executor(None, cron), *[call(rc, "manual", k) for k in reversed(kids)])
        print("cron:", res[0]); print("checkins:", [result(t)[:40] for _, t in res[1:]])
        for k in kids:
            print(" ", sql(f"SELECT status||'|late='||late||'|auto='||auto_absent FROM center_attendance WHERE child_id='{k}'"),
                  "| events:", sql(f"SELECT string_agg(kind, ',' ORDER BY id) FROM center_attendance_events e JOIN center_attendance a ON a.id=e.attendance_id WHERE a.child_id='{k}'"),
                  "| outbox:", sql(f"SELECT status FROM email_outbox o JOIN center_attendance a ON o.dedupe_key='center_absence:'||a.id WHERE a.child_id='{k}'"))
        await b.close()
asyncio.run(main())
