import asyncio, sys
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
from playwright.async_api import async_playwright
st = load()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"])
        rc2 = await login(b, st["RC"]["email"], st["RC"]["pw"])
        # 1) races
        res = await asyncio.gather(*([call(rc, "manual", st["k5"]) for _ in range(5)] + [call(rc2, "absent", st["k5"], "") for _ in range(5)]))
        print("race checkin/absent:", [result(t)[:60] for _, t in res])
        print(" k5 rows:", sql(f"SELECT status||'|'||late FROM center_attendance WHERE child_id='{st['k5']}'"),
              "notices:", sql(f"SELECT count(*) FROM center_absence_notices n JOIN center_attendance a ON a.id=n.attendance_id WHERE a.child_id='{st['k5']}'"))
        res = await asyncio.gather(call(rc, "pickup", st["k5"], st["k5g"]), call(rc2, "pickup", st["k5"], st["k5g"]))
        print("race pickups:", [result(t)[:70] for _, t in res], "check_out events:",
              sql(f"SELECT count(*) FROM center_attendance_events e JOIN center_attendance a ON a.id=e.attendance_id WHERE a.child_id='{st['k5']}' AND e.kind='check_out'"))
        # 2) checked-in child withdrawn same day
        print("k6 checkin:", result((await call(rc, "manual", st["k6"]))[1])[:80])
        today = sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')")
        sql(f"UPDATE center_children SET left_on='{today}', left_reason_enc='{enc('نقل')}' WHERE id='{st['k6']}'")
        await rc.goto(f"{BASE}/center/attendance?period=morning"); body = await rc.locator("main").inner_text()
        print(" k6 on register after same-day withdrawal:", f"طفل k6" in body)
        print(" k6 scan:", result((await call(rc, "scan", st["k6tok"], "scanner"))[1])[:90])
        print(" k6 manual:", result((await call(rc, "manual", st["k6"]))[1])[:90])
        print(" k6 pickup (direct action):", result((await call(rc, "pickup", st["k6"], st["k6g"]))[1])[:90])
        # 3) revoked bracelet
        sql(f"UPDATE center_bracelets SET revoked_at=now(), revoked_by='{st['admin']}', revoke_reason_enc='{enc('lost')}' WHERE child_id='{st['k7']}'")
        print("revoked scan:", result((await call(rc, "scan", st["k7tok"], "scanner"))[1])[:90])
        # 4) holiday as reception
        n0 = sql(f"SELECT count(*) FROM center_holidays WHERE center_id='{st['CA']}'")
        r = await rc.request.post(f"{BASE}/center/attendance", headers={"Next-Action": ACT["holiday"], "Accept": "text/x-component"},
             multipart={"0": '["$K1"]', "1_op": "add", "1_day": "2027-01-05", "1_title": "اجازة مزورة"}, max_redirects=0)
        print("holiday by reception:", r.status, r.headers.get("location") or r.headers.get("x-action-redirect"), "count", n0, "->", sql(f"SELECT count(*) FROM center_holidays WHERE center_id='{st['CA']}'"))
        # 5) register url fuzz
        for q in ["day=2026-13-45", "day=2026-02-30", "day=0000-00-00", "day=2099-01-01", "day=1900-01-01&period=evening", f"class={sql(chr(39).join(['SELECT id FROM center_classes WHERE center_id=', st['CB'], ' LIMIT 1']))}", "period=<script>"]:
            resp = await rc.goto(f"{BASE}/center/attendance?{q}")
            txt = await rc.locator("body").inner_text()
            print(f"GET ?{q}: {resp.status}", "| rows:", "لا يوجد أطفال" not in txt, "| head:", txt[txt.find('الحضور والانصراف'):][:60].replace("\n", " "))
        await b.close()
asyncio.run(main())
