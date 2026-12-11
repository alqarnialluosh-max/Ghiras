import asyncio, sys, json
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *; from reply import reply
from playwright.async_api import async_playwright
st = load(); CA = st["CA"]
def R_(t): return result(t[1])[:110]
async def withdraw(m, k, day):
    await m.goto(f"{BASE}/center/children/{st[k]}")
    f = m.locator("form:has(input[name=left_on])")
    if await f.count() == 0: return "NO FORM"
    d = m.locator("details:has(input[name=left_on])")
    if await d.count() and await d.get_attribute("open") is None: await d.locator("summary").first.click()
    await f.locator("input[name=left_on]").fill(day); await f.locator("[name=reason]").fill("انتقال المدينة")
    await f.locator("button[type=submit]").last.click(); await m.wait_for_load_state("networkidle"); await asyncio.sleep(1)
    return (m.url.split("?")[-1], (await f.locator("[role=alert], .alert").all_inner_texts()) if await f.count() else "")
async def main():
    today = sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"]); m = await login(b, st["M"]["email"], st["M"]["pw"])
        # 1) withdraw while present
        print("k8 checkin:", R_(await call(rc, "manual", st["k8"])))
        print("withdraw present k8:", await withdraw(m, "k8", today))
        print(" k8 left_on:", sql(f"SELECT left_on FROM center_children WHERE id='{st['k8']}'"))
        # 2) holiday
        sql(f"INSERT INTO center_holidays (center_id, day, title, created_by) VALUES ('{CA}','{today}','عطلة احمر','{st['admin']}')")
        print("holiday scan:", R_(await call(rc, "scan", st["k9tok"], "scanner")), "| absent:", R_(await call(rc, "absent", st["k9"], "")))
        print("holiday pickup of present k8:", R_(await call(rc, "manual", st["k8"]))[:60])
        sql(f"UPDATE center_holidays SET cancelled_at=now(), cancelled_by='{st['admin']}' WHERE center_id='{CA}' AND cancelled_at IS NULL")
        # 3) reply kinds
        print("absent k10:", R_(await call(rc, "absent", st["k10"], "")))
        att = sql(f"SELECT id FROM center_attendance WHERE child_id='{st['k10']}'")
        params = json.loads(sql(f"SELECT params FROM email_outbox WHERE dedupe_key='center_absence:{att}'"))
        print(" outbox params keys:", list(params), "| clear link present:", any("/absence/" in str(v) for v in params.values()))
        tok = dec(params["link_enc"]).rsplit("/", 1)[1]; st["k10ntok"] = tok
        for kind in ["constructor", "__proto__", "toString", "hasOwnProperty"]:
            print(f" reply {kind}:", await reply(b, tok, kind, "x", ip=f"3.3.3.{len(kind)}"))
        # 5) late arrival then reply / page
        print("k10 arrives:", R_(await call(rc, "manual", st["k10"])))
        print(" outbox status:", sql(f"SELECT status FROM email_outbox WHERE dedupe_key='center_absence:{att}'"))
        print(" reply after arrival:", await reply(b, tok, "sick", "x", ip="3.3.4.1"))
        # 4) day param
        for q in ["day=2026-02-30", "day=0000-00-00", "day=2026-02-29", "day=2024-02-29", "day=2000-01-01", "day=1999-12-31"]:
            r = await rc.goto(f"{BASE}/center/attendance?{q}"); t = await rc.locator("main").inner_text()
            print(f" ?{q}: {r.status}", t[t.find("الحضور والانصراف"):][:40].replace("\n", " "))
        # 7) scanner
        for raw in [f"evil.example/k/{st['k11tok']}", f"//evil.example/k/{st['k11tok']}", f"https:evil.example/k/{st['k11tok']}",
                    f"https://evil.example/k/{st['k11tok']}", f"HTTPS://GHIRASEDU.SITE/k/{st['k11tok']}", f"https://ghirasedu.site.evil.example/k/{st['k11tok']}",
                    f"https://ghirasedu.site:443/k/{st['k11tok']}", f"https://ghirasedu.site/k/{st['k11tok']}#x"]:
            print(f" scan {raw[:36]}…:", R_(await call(rc, "scan", raw, "scanner"))[:70])
        save(st); await b.close()
if __name__ == "__main__": asyncio.run(main())
