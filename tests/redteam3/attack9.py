import asyncio, sys, json, urllib.request
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
from playwright.async_api import async_playwright
st = load(); CA = st["CA"]
def R_(t): return result(t[1])[:90]
def hhmm(m): return f"{m//60:02d}:{m%60:02d}"
def cron():
    return json.loads(urllib.request.urlopen(urllib.request.Request(BASE + "/api/cron/jobs", method="POST", headers={"x-cron-key": ENV["HASH_SECRET"].strip('"')})).read()).get("centerAbsence")
async def main():
    now = int(sql("SELECT extract(hour from now() AT TIME ZONE 'Asia/Riyadh')*60 + extract(minute from now() AT TIME ZONE 'Asia/Riyadh')"))
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"]); t = await login(b, st["T"]["email"], st["T"]["pw"])
        # period over: morning ended 2 minutes ago
        sql(f"UPDATE centers SET morning_end='{hhmm(now-2)}', absence_cutoff='00:01' WHERE id='{CA}'")
        print("check-in after end:", R_(await call(rc, "manual", st["k18"])), "| absent after end:", R_(await call(rc, "absent", st["k18"], "")))
        print("pickup after end (k2 present):", R_(await call(rc, "manual", st["k2"]))[:50])
        # before start-60
        sql(f"UPDATE centers SET morning_start='{hhmm(now+70)}', morning_end='{hhmm(now+80)}' WHERE id='{CA}'")
        print("absent before start-60:", R_(await call(rc, "absent", st["k18"], "")), "| check-in early:", R_(await call(rc, "manual", st["k19"]))[:60])
        sql(f"UPDATE centers SET morning_start='00:00', morning_end='23:40' WHERE id='{CA}'")
        # cron vs check-in race on k16, k17, k18
        loop = asyncio.get_running_loop()
        res = await asyncio.gather(loop.run_in_executor(None, cron), call(rc, "manual", st["k16"]), call(rc, "scan", st["k17tok"], "scanner"), call(rc, "manual", st["k18"]))
        print("cron:", res[0], "| checkins:", [R_(r)[:60] for r in res[1:]])
        for k in ["k16", "k17", "k18"]:
            print(f"  {k}:", sql(f"SELECT status||'|'||late||'|'||auto_absent FROM center_attendance WHERE child_id='{st[k]}'"),
                  "notice:", sql(f"SELECT count(*) FROM center_absence_notices n JOIN center_attendance a ON a.id=n.attendance_id WHERE a.child_id='{st[k]}'"))
        # class_id: move present k12 (class Y) to teacher T's class X
        sql(f"UPDATE center_children SET class_id='{st['X']}' WHERE id='{st['k12']}'")
        await t.goto(f"{BASE}/center/attendance?period=morning"); body = await t.locator("main").inner_text()
        print("teacher sees moved k12 today:", f"طفل k12" in body, "| teacher scan k12:", R_(await call(t, "scan", st["k12tok"], "scanner"))[:60])
        await rc.goto(f"{BASE}/center/attendance?period=morning&class={st['Y']}"); body = await rc.locator("main").inner_text()
        print("admin view class Y lists k12 (record class):", "طفل k12" in body)
        await b.close()
asyncio.run(main())
