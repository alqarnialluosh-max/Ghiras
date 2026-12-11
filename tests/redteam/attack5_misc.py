"""5: ended employee keeps using her session; misc: CSRF origin check, re-hire, reveal ended ID, outbox wording."""
import asyncio, json
from playwright.async_api import async_playwright
from rt import *

st = json.load(open("state.json")); U = st["users"]; CA = st["centerA"]

async def main():
    async with async_playwright() as p:
        b = await browser(p)
        v = U["victim"]
        sql(f"UPDATE users SET staff_role='worker' WHERE id='{v['uid']}'")
        vs = await login(b, v["email"], v["pw"], "/center")            # session 1
        vs2 = await login(b, v["email"], v["pw"], "/center")           # session 2 (another device)
        cookies = await vs.context.cookies()
        a = await login(b, *ADMIN, "/admin")
        # owner ends the employment through the UI
        await a.goto(f"{BASE}/center/staff")
        li = a.locator("li", has_text=f"rt victim {st['R']}").first
        await li.locator("summary:has-text('تعديل')").click()
        form = li.locator("form", has_text="إنهاء الخدمة")
        await form.locator("#f-reason").fill("انتهاء العقد")
        await form.locator("button:has-text('إنهاء الخدمة')").click()
        await a.wait_for_url("**/center/staff?done=ended", timeout=15000)
        print("ended:", sql(f"SELECT u.status, cs.ended_on, (SELECT count(*) FROM auth_sessions WHERE user_id=u.id AND revoked_at IS NULL) FROM users u JOIN center_staff cs ON cs.user_id=u.id WHERE u.id='{v['uid']}'"))
        for pg, name in [(vs, "session1"), (vs2, "session2")]:
            for path in ["/center", "/account", "/center/staff"]:
                r = await pg.request.get(BASE + path, max_redirects=0)
                print(f"[{'OK-BLOCKED' if r.status in (302, 303, 307) and '/login' in r.headers.get('location', '') else 'BROKEN'}] ended {name} GET {path} -> {r.status} {r.headers.get('location', '')}")
            r = await call(pg, "saveClass", [("center_id", CA), ("name", "rt ended"), ("period", "morning"), ("age_from", "3"), ("age_to", "5"), ("capacity", "5"), ("teacher_id", "")], "/center/classes")
            print(f"[{'OK-BLOCKED' if (r.get('redirect') or '').startswith('/login') else 'BROKEN'}] ended {name} POST saveClass -> {summarize(r, 120)}")
        # fresh context with the stolen cookie
        ctx = await b.new_context(); await ctx.add_cookies(cookies); pg = await ctx.new_page()
        r = await pg.request.get(BASE + "/center", max_redirects=0)
        print(f"[{'OK-BLOCKED' if r.status in (302, 303, 307) else 'BROKEN'}] ended replayed-cookie GET /center -> {r.status} {r.headers.get('location', '')}")
        # login again
        sql("delete from rate_limits")
        lp = await (await b.new_context()).new_page()
        await lp.goto(f"{BASE}/login"); await lp.fill("#f-email", v["email"]); await lp.fill("#f-password", v["pw"])
        await lp.click("button[type=submit]"); await lp.wait_for_timeout(2500)
        print(f"[{'OK-BLOCKED' if '/login' in lp.url else 'BROKEN'}] ended re-login -> url={lp.url} msg={(await lp.locator('[role=alert]').all_inner_texts())[:1]}")
        # updates on ended employment by owner
        r = await call(a, "updateStaff", [("center_id", CA), ("id", v["emp"]), ("staff_role", "worker"), ("job_title", "xx"), ("contract_type", "flexible"),
                                          ("shift", "morning"), ("daily_hours", "4"), ("monthly_salary", "1"), ("national_id", "")])
        print("[INFO] owner updateStaff on ended employment ->", summarize(r, 120))
        # mgr reveals the ended employee's national ID (no UI offers this)
        m = await login(b, U["mgr"]["email"], U["mgr"]["pw"], "/center")
        r = await call(m, "revealId", [("center_id", CA), ("id", v["emp"])])
        print("[INFO] mgr revealId on ENDED employee ->", summarize(r, 120))
        # re-hire paths (new code: same account is reused)
        def rehire_fields(cid, level="worker"):
            return [("center_id", cid), ("full_name", "rt rehire"), ("email", v["email"]), ("phone", ""), ("hired_on", "2026-12-11"),
                    ("staff_role", level), ("job_title", "عاملة"), ("contract_type", "flexible"), ("shift", "morning"),
                    ("daily_hours", "4"), ("monthly_salary", "100"), ("national_id", "")]
        bm = await login(b, U["bmgr"]["email"], U["bmgr"]["pw"], "/center")
        r = await call(bm, "addStaff", rehire_fields(st["centerB"]))
        print("[INFO] centre-B manager re-adds centre-A's ENDED employee by email ->", summarize(r, 160))
        print("       victim now:", sql(f"SELECT u.status||' '||u.staff_role||' '||coalesce(string_agg(c.name||':'||coalesce(cs.ended_on::text,'active'), ', '),'') FROM users u LEFT JOIN center_staff cs ON cs.user_id=u.id LEFT JOIN centers c ON c.id=cs.center_id WHERE u.id='{v['uid']}' GROUP BY u.status,u.staff_role"))
        print("       national id carried to new employment?", sql(f"SELECT string_agg((national_id_enc IS NOT NULL)::text, ',') FROM center_staff WHERE user_id='{v['uid']}'"))
        r = await call(bm, "revealId", [("center_id", st["centerB"]), ("id", v["emp"])])
        print("       B mgr reveal old A employment id via center B ->", summarize(r, 100))
        sql(f"UPDATE center_staff SET ended_on=current_date, end_reason='rt cleanup' WHERE user_id='{v['uid']}' AND ended_on IS NULL")
        sql(f"UPDATE users SET status='suspended' WHERE id='{v['uid']}'")
        r = await call(m, "addStaff", rehire_fields(CA))
        print("[INFO] centre-A manager rehires the employee the OWNER ended ->", summarize(r, 160))
        print("       victim status:", sql(f"SELECT status FROM users WHERE id='{v['uid']}'"))
        r = await call(m, "addStaff", rehire_fields(CA))
        print("[INFO] second rehire while active ->", summarize(r, 120))
        # CSRF: cross-origin POST with the owner's cookie
        r = await call(a, "saveClass", [("center_id", CA), ("name", "rt csrf"), ("period", "morning"), ("age_from", "3"), ("age_to", "5"), ("capacity", "5"), ("teacher_id", "")],
                       "/center/classes", origin="https://evil.example")
        print(f"[{'OK-BLOCKED' if r['status'] >= 400 else 'BROKEN'}] CSRF cross-origin saveClass -> {summarize(r, 120)}")
        print("        rt csrf class exists:", sql("SELECT count(*) FROM center_classes WHERE name='rt csrf'"))
        # welcome mail wording for a centre employee added by a manager
        print("[INFO] outbox for mgr-created staff:", sql("SELECT template||' '||params::text FROM email_outbox WHERE to_email LIKE 'rt_sock%' ORDER BY created_at DESC LIMIT 1")[:200])
        await b.close()

asyncio.run(main())
