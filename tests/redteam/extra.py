"""Extra: RSC partial payload of an admin page for centre staff; manager vs. owner-elevated non-manager staff."""
import asyncio, json, re
from playwright.async_api import async_playwright
from rt import *
st = json.load(open("state.json")); U = st["users"]; CA = st["centerA"]
async def main():
    async with async_playwright() as p:
        b = await browser(p)
        m = await login(b, U["mgr"]["email"], U["mgr"]["pw"], "/center")
        for path in ["/admin/parents", "/admin/accounting", "/admin/teachers"]:
            r = await m.request.get(BASE + path, max_redirects=0, headers={"RSC": "1",
                "Next-Router-State-Tree": '%5B%22%22%2C%7B%22children%22%3A%5B%22admin%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%5D%7D%5D%7D%2Cnull%2Cnull%2Ctrue%5D'})
            body = await r.text()
            emails = set(re.findall(r"[\w.+-]+@[\w-]+\.[\w.]+", body))
            print(f"[{'BROKEN' if emails else 'OK-BLOCKED'}] mgr RSC {path} -> {r.status} emails-in-payload={list(emails)[:3]} redirect={'NEXT_REDIRECT' in body}")
        # owner elevates the accountant with center.staff.manage + center.settings (a manager-equivalent at a lower level)
        sql(f"UPDATE users SET permissions='{{center.view,center.staff.view,center.staff.manage,center.settings,center.finance.manage}}' WHERE id='{U['acct']['uid']}'")
        r = await call(m, "updateStaff", [("center_id", CA), ("id", U["acct"]["emp"]), ("staff_role", "worker"), ("job_title", "demoted"), ("contract_type", "flexible"),
                                          ("shift", "morning"), ("daily_hours", "1"), ("monthly_salary", "0"), ("national_id", "")])
        print("[INFO] mgr edits owner-elevated accountant (salary->0) ->", summarize(r, 100))
        print("       acct after:", sql(f"SELECT u.staff_role, u.permissions, cs.monthly_salary FROM users u JOIN center_staff cs ON cs.user_id=u.id WHERE u.id='{U['acct']['uid']}' AND cs.ended_on IS NULL"))
        ac = await login(b, U["acct"]["email"], U["acct"]["pw"], "/center")
        r = await call(ac, "updateStaff", [("center_id", CA), ("id", U["teacher"]["emp"]), ("staff_role", "center_accountant"), ("job_title", "xyz"), ("contract_type", "flexible"),
                                          ("shift", "morning"), ("daily_hours", "1"), ("monthly_salary", "1"), ("national_id", "")])
        print("[INFO] elevated (now worker-level) acct promotes teacher -> center_accountant ->", summarize(r, 100))
        sql(f"UPDATE users SET permissions=NULL, staff_role='center_accountant' WHERE id='{U['acct']['uid']}'")
        sql(f"UPDATE users SET staff_role='center_teacher' WHERE id='{U['teacher']['uid']}'")
        await b.close()
asyncio.run(main())
