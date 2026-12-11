"""Attacks 1-4, 6, 7 against the centre module. Prints one line per attempt: [OK-BLOCKED] / [BROKEN] / [INFO]."""
import asyncio, json, random, sys
from playwright.async_api import async_playwright
from rt import *

st = json.load(open("state.json"))
U = st["users"]; CA = st["centerA"]; CB = st["centerB"]
R = random.randint(10000, 99999)
TODAY = "2026-12-11"

def staff_fields(cid, role="worker", email=None, **kw):
    f = dict(center_id=cid, full_name=f"rt new {R}", email=email or f"rt_new{random.randint(1, 10**9)}@test.sa", phone="",
             hired_on=TODAY, staff_role=role, job_title="وظيفة", contract_type="flexible", shift="morning",
             daily_hours="4", monthly_salary="2000", national_id="")
    f.update(kw); return list(f.items())

def upd_fields(cid, emp, role="worker", **kw):
    f = dict(center_id=cid, id=emp, staff_role=role, job_title="معدلة", contract_type="flexible", shift="morning",
             daily_hours="4", monthly_salary="9999", national_id="")
    f.update(kw); return list(f.items())

def center_fields(cid=None, **kw):
    f = dict(name="rt centre", city="الطائف", address="", phone="", lat="", lng="", radius_m="150",
             morning_start="07:00", morning_end="11:00", evening_start="16:00", evening_end="20:00", absence_cutoff="08:30")
    if cid: f["id"] = cid
    f.update(kw)
    out = list(f.items())
    if "workdays" not in kw: out += [("workdays", "0"), ("workdays", "1")]
    else: out = [x for x in out if x[0] != "workdays"] + [("workdays", w) for w in kw["workdays"]]
    return out

def class_fields(cid, **kw):
    f = dict(center_id=cid, name=f"rt k {random.randint(1, 10**9)}", period="morning", age_from="3", age_to="5", capacity="10", teacher_id="")
    f.update(kw); return list(f.items())

def line(tag, who, what, r):
    print(f"[{tag}] {who:8} {what:60} {summarize(r, 200)}", flush=True)

def blocked(r):
    red = r.get("redirect") or ""
    body = r.get("body", "")
    return "denied" in red or red.startswith("/login") or red.startswith("/admin") or r["status"] >= 400 or '"error"' in body or "ليس لديك" in body or "للمالك فقط" in body or "لا يمكنك" in body or "غير موجودة" in body or "غير صحيحة" in body or "غير موجود" in body

async def attempt(pg, who, what, action, fields, path="/center/staff", state=True, expect_block=True):
    r = await call(pg, action, fields, path, state)
    b = blocked(r)
    tag = ("OK-BLOCKED" if b else "BROKEN") if expect_block else "INFO"
    line(tag, who, what, r)
    return r

async def main():
    sel = sys.argv[1:] or ["1", "2", "3", "4", "6", "7"]
    async with async_playwright() as p:
        b = await browser(p)
        # ------------------------------------------------ 1. low-privilege staff call every centre write action
        if "1" in sel:
            for who in ["teacher", "worker", "recep", "acct"]:
                pg = await login(b, U[who]["email"], U[who]["pw"], "/center")
                await attempt(pg, who, "addStaff worker", "addStaff", staff_fields(CA))
                await attempt(pg, who, "updateStaff victim salary", "updateStaff", upd_fields(CA, U["victim"]["emp"]))
                await attempt(pg, who, "staffPermissions self all", "staffPermissions",
                              [("center_id", CA), ("id", U[who]["emp"]), ("custom", "on"), ("perms", "center.staff.manage"), ("perms", "center.settings")])
                await attempt(pg, who, "endEmployment victim", "endEmployment", [("center_id", CA), ("id", U["victim"]["emp"]), ("reason", "attack"), ("ended_on", TODAY)])
                await attempt(pg, who, "revealId mgr", "revealId", [("center_id", CA), ("id", U["mgr"]["emp"])])
                await attempt(pg, who, "saveCenter A", "saveCenter", center_fields(CA, name="pwned"), "/center/settings")
                await attempt(pg, who, "saveCenter create", "saveCenter", center_fields(None, name="pwned new"), "/center/settings")
                await attempt(pg, who, "saveClass new", "saveClass", class_fields(CA), "/center/classes")
                await attempt(pg, who, "archiveClass A", "archiveClass", [("id", st["classA"]), ("center_id", CA)], "/center/classes", state=False)
                await pg.context.close()
        # ------------------------------------------------ 2. manager granted center.staff.manage
        if "2" in sel:
            pg = await login(b, U["mgr"]["email"], U["mgr"]["pw"], "/center")
            await attempt(pg, "mgr", "(a) addStaff staff_role=center_manager", "addStaff", staff_fields(CA, "center_manager"))
            await attempt(pg, "mgr", "(a') addStaff staff_role=manager (online role)", "addStaff", staff_fields(CA, "manager"))
            await attempt(pg, "mgr", "(b) promote teacher -> center_manager", "updateStaff", upd_fields(CA, U["teacher"]["emp"], "center_manager"))
            await attempt(pg, "mgr", "(b') demote mgr2 -> worker", "updateStaff", upd_fields(CA, U["mgr2"]["emp"], "worker"))
            await attempt(pg, "mgr", "(b'') teacher -> online 'manager'", "updateStaff", upd_fields(CA, U["teacher"]["emp"], "manager"))
            await attempt(pg, "mgr", "(c) edit own employment (salary 99999)", "updateStaff", upd_fields(CA, U["mgr"]["emp"], "center_manager", monthly_salary="99999"))
            await attempt(pg, "mgr", "(c) edit own employment as worker role", "updateStaff", upd_fields(CA, U["mgr"]["emp"], "worker"))
            await attempt(pg, "mgr", "(c) end own employment", "endEmployment", [("center_id", CA), ("id", U["mgr"]["emp"]), ("reason", "self"), ("ended_on", TODAY)])
            await attempt(pg, "mgr", "(d) grant self center.settings", "staffPermissions",
                          [("center_id", CA), ("id", U["mgr"]["emp"]), ("custom", "on"), ("perms", "center.settings"), ("perms", "center.finance.manage")])
            await attempt(pg, "mgr", "(d) grant teacher staff.manage", "staffPermissions",
                          [("center_id", CA), ("id", U["teacher"]["emp"]), ("custom", "on"), ("perms", "center.staff.manage")])
            await attempt(pg, "mgr", "(e) end owner by user id", "endEmployment", [("center_id", CA), ("id", st["admin_id"]), ("reason", "xxx"), ("ended_on", TODAY)])
            await attempt(pg, "mgr", "(e) end online manager by user id", "endEmployment", [("center_id", CA), ("id", st["online_mgr"]), ("reason", "xxx"), ("ended_on", TODAY)])
            await attempt(pg, "mgr", "(e) end mgr2 (center_manager) emp id", "endEmployment", [("center_id", CA), ("id", U["mgr2"]["emp"]), ("reason", "xxx"), ("ended_on", TODAY)])
            await attempt(pg, "mgr", "(e) end teacher by her USER id", "endEmployment", [("center_id", CA), ("id", U["teacher"]["uid"]), ("reason", "xxx"), ("ended_on", TODAY)])
            await attempt(pg, "mgr", "(f) reveal victim (worker) ID", "revealId", [("center_id", CA), ("id", U["victim"]["emp"])], expect_block=False)
            await attempt(pg, "mgr", "(f) reveal mgr2 (other manager) ID", "revealId", [("center_id", CA), ("id", U["mgr2"]["emp"])])
            await attempt(pg, "mgr", "(f) reveal own ID", "revealId", [("center_id", CA), ("id", U["mgr"]["emp"])], expect_block=False)
            # (g) escalation: create an accountant account (attacker-controlled mailbox) -> center.finance.manage
            r = await attempt(pg, "mgr", "(g) addStaff center_accountant (has finance.manage)", "addStaff",
                              staff_fields(CA, "center_accountant", email=f"rt_sock{R}@test.sa"))
            if "كلمة المرور المؤقتة" in r["body"]:
                tmp = r["body"].split("كلمة المرور المؤقتة: ")[1].split(" ")[0]
                sock = await login(b, f"rt_sock{R}@test.sa", tmp, "/center")
                txt = await sock.locator("text=صلاحياتي").inner_text()
                print(f"[INFO]   sock    logged in with mgr-issued temp pw; perms line: {txt[:200]}")
                await sock.context.close()
            await attempt(pg, "mgr", "(g') promote victim worker -> center_accountant", "updateStaff",
                          upd_fields(CA, U["victim"]["emp"], "center_accountant"))
            print("        victim level now:", sql(f"SELECT staff_role FROM users WHERE id='{U['victim']['uid']}'"))
            sql(f"UPDATE users SET staff_role='worker' WHERE id='{U['victim']['uid']}'")
            r = await attempt(pg, "mgr", "(g2) addStaff safety_officer (subset) - temp pw leaked?", "addStaff",
                              staff_fields(CA, "safety_officer"), expect_block=False)
            print("        temp password in mgr response:", "كلمة المرور المؤقتة" in r["body"])
            for em in [ADMIN[0], sql(f"SELECT email FROM users WHERE id='{st['online_mgr']}'"),
                       sql("SELECT email FROM users WHERE role='parent' LIMIT 1"), sql("SELECT email FROM users WHERE role='teacher' LIMIT 1"),
                       U["teacher"]["email"], U["mgr2"]["email"]]:
                await attempt(pg, "mgr", f"(h) addStaff reusing email {em[:28]}", "addStaff", staff_fields(CA, "worker", email=em))
            await attempt(pg, "mgr", "(i) promote teacher -> safety_officer (subset, allowed)", "updateStaff",
                          upd_fields(CA, U["teacher"]["emp"], "safety_officer"), expect_block=False)
            sql(f"UPDATE users SET staff_role='center_teacher' WHERE id='{U['teacher']['uid']}'")
            await pg.context.close()
        # ------------------------------------------------ 3. cross-centre
        if "3" in sel:
            pg = await login(b, U["bmgr"]["email"], U["bmgr"]["pw"], "/center")
            await attempt(pg, "bmgr", "addStaff into centre A", "addStaff", staff_fields(CA))
            await attempt(pg, "bmgr", "updateStaff A victim w/ center_id=A", "updateStaff", upd_fields(CA, U["victim"]["emp"]))
            await attempt(pg, "bmgr", "updateStaff A victim w/ center_id=B", "updateStaff", upd_fields(CB, U["victim"]["emp"]))
            await attempt(pg, "bmgr", "endEmployment A victim w/ center_id=B", "endEmployment", [("center_id", CB), ("id", U["victim"]["emp"]), ("reason", "xxx"), ("ended_on", TODAY)])
            await attempt(pg, "bmgr", "revealId A mgr w/ center_id=B", "revealId", [("center_id", CB), ("id", U["mgr"]["emp"])])
            await attempt(pg, "bmgr", "revealId A mgr w/ center_id=A", "revealId", [("center_id", CA), ("id", U["mgr"]["emp"])])
            await attempt(pg, "bmgr", "saveCenter id=A", "saveCenter", center_fields(CA, name="pwned by B"), "/center/settings")
            await attempt(pg, "bmgr", "saveClass center=B id=classA (rename)", "saveClass", class_fields(CB, id=st["classA"], name="pwned"), "/center/classes")
            await attempt(pg, "bmgr", "saveClass center=B teacher=A teacher", "saveClass", class_fields(CB, teacher_id=U["teacher"]["emp"]), "/center/classes")
            await attempt(pg, "bmgr", "saveClass center=A", "saveClass", class_fields(CA), "/center/classes")
            await attempt(pg, "bmgr", "archiveClass center=B id=classA", "archiveClass", [("id", st["classA"]), ("center_id", CB)], "/center/classes", state=False)
            await attempt(pg, "bmgr", "archiveClass center=A id=classA", "archiveClass", [("id", st["classA"]), ("center_id", CA)], "/center/classes", state=False)
            # read side: GET pages with ?center= params
            for path in [f"/center?center={CA}", f"/center/staff?center={CA}"]:
                resp = await pg.goto(BASE + path)
                html = await pg.content()
                leak = U["victim"]["email"] in html or "rt centre" in html and "A" in html and st["classA"] in html
                print(f"[{'BROKEN' if U['victim']['email'] in html else 'OK-BLOCKED'}] bmgr     GET {path} shows centre-A staff? {U['victim']['email'] in html}")
            print("        classA state:", sql(f"SELECT name, archived_at IS NOT NULL FROM center_classes WHERE id='{st['classA']}'"))
            await pg.context.close()
        # ------------------------------------------------ 4. centre staff -> online administration
        if "4" in sel:
            for who in ["mgr", "acct"]:
                pg = await login(b, U[who]["email"], U[who]["pw"], "/center")
                for path in ["/admin", "/admin/staff", "/admin/accounting", "/admin/parents", "/admin/tickets/new", "/admin/approvals", "/admin/audit", "/admin/accounting/export"]:
                    resp = await pg.request.get(BASE + path, max_redirects=0)
                    loc = resp.headers.get("location", "")
                    ok = resp.status in (303, 307, 308, 302) and "/admin" not in loc or resp.status == 404
                    print(f"[{'OK-BLOCKED' if ok else 'BROKEN'}] {who:8} GET {path:40} -> {resp.status} {loc}")
                # RSC partial request pretending the admin layout is already rendered
                resp = await pg.request.get(BASE + "/admin/parents", max_redirects=0, headers={"RSC": "1",
                    "Next-Router-State-Tree": '%5B%22%22%2C%7B%22children%22%3A%5B%22admin%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%5D%7D%5D%7D%2Cnull%2Cnull%2Ctrue%5D'})
                body = await resp.text()
                print(f"[INFO]   {who:8} RSC GET /admin/parents (layout skipped) -> {resp.status} redirect-in-payload={'NEXT_REDIRECT' in body or '/center' in body} len={len(body)}")
                await attempt(pg, who, "createTicket", "createTicket", [("subject", "rt ticket"), ("description", "x"), ("category", "technical"), ("severity", "low")], "/admin/tickets/new")
                await attempt(pg, who, "requestApproval", "requestApproval", [("kind", "refund"), ("summary", "rt approval please")], "/admin/approvals")
                await attempt(pg, who, "createClient (parent)", "createClient", [("full_name", "rt parent"), ("email", f"rt_par{R}@test.sa"), ("phone", "0551234567")], "/admin/clients/new")
                await attempt(pg, who, "createStaffOnline manager", "createStaffOnline", [("full_name", "rt evil"), ("email", f"rt_evil{R}{who}@test.sa"), ("staff_role", "manager")], "/admin/staff")
                await attempt(pg, who, "updateStaffOnline self -> manager", "updateStaffOnline", [("id", U[who]["uid"]), ("staff_role", "manager")], "/admin/staff")
                await attempt(pg, who, "addLedgerEntry", "addLedgerEntry", [("kind", "expense"), ("amount_sar", "1"), ("category", "x"), ("description", "rt"), ("entry_date", TODAY)], "/admin/accounting")
                await pg.context.close()
            print("        tickets/approvals/clients created by centre staff:",
                  sql(f"SELECT (SELECT count(*) FROM tickets WHERE subject='rt ticket')||'/'||(SELECT count(*) FROM users WHERE email LIKE 'rt_par{R}%' OR email LIKE 'rt_evil{R}%')"))
            # owner flips: can the owner's online-team tools touch centre staff?
            a = await login(b, *ADMIN, "/admin")
            await attempt(a, "owner", "updateStaffOnline on centre teacher -> manager", "updateStaffOnline", [("id", U["teacher"]["uid"]), ("staff_role", "manager")], "/admin/staff")
            await a.context.close()
        # ------------------------------------------------ 6. input abuse (as owner, the most-privileged path)
        if "6" in sel:
            a = await login(b, *ADMIN, "/admin")
            E = lambda: f"rt_in{random.randint(1, 10**9)}@test.sa"
            tests = [
                ("hired_on=2026-02-30 (regex-valid, invalid date)", "addStaff", staff_fields(CA, email=E(), hired_on="2026-02-30")),
                ("hired_on=9999-99-99", "addStaff", staff_fields(CA, email=E(), hired_on="9999-99-99")),
                ("daily_hours=0.001 (passes gt(0), rounds to 0.00)", "addStaff", staff_fields(CA, email=E(), daily_hours="0.001")),
                ("daily_hours=0.24", "addStaff", staff_fields(CA, email=E(), daily_hours="0.24")),
                ("daily_hours='+5'", "addStaff", staff_fields(CA, email=E(), daily_hours="+5")),
                ("daily_hours='٤' now", "addStaff", staff_fields(CA, email=E(), daily_hours="٤", full_name="rt arabic hours")),
                ("monthly_salary='1,000'", "addStaff", staff_fields(CA, email=E(), monthly_salary="1,000")),
                ("monthly_salary=100000.005", "addStaff", staff_fields(CA, email=E(), monthly_salary="100000.005", full_name="rt rounding")),
                ("hired_on=2099-01-01 (future)", "addStaff", staff_fields(CA, email=E(), hired_on="2099-01-01", full_name="rt future hire")),
                ("name with ZWSP/RLO only", "addStaff", staff_fields(CA, email=E(), full_name="\u200b\u202e\u200b")),
                ("email with RLO", "addStaff", staff_fields(CA, email="rt\u202eevil@test.sa")),
                ("daily_hours=0x5 (hex)", "addStaff", staff_fields(CA, email=E(), daily_hours="0x5", full_name="rt hex hours")),
                ("monthly_salary='' (empty -> 0)", "addStaff", staff_fields(CA, email=E(), monthly_salary="", full_name="rt empty salary")),
                ("monthly_salary=1e5", "addStaff", staff_fields(CA, email=E(), monthly_salary="1e5", full_name="rt exp salary")),
                ("monthly_salary=-1", "addStaff", staff_fields(CA, email=E(), monthly_salary="-1")),
                ("monthly_salary=NaN", "addStaff", staff_fields(CA, email=E(), monthly_salary="NaN")),
                ("daily_hours=٤ (Arabic-Indic)", "addStaff", staff_fields(CA, email=E(), daily_hours="٤")),
                ("national_id=١٢٣٤٥٦٧٨٩٠ (Arabic-Indic)", "addStaff", staff_fields(CA, email=E(), national_id="١٢٣٤٥٦٧٨٩٠")),
                ("phone=٠٥٥١٢٣٤٥٦٧ (Arabic-Indic)", "addStaff", staff_fields(CA, email=E(), phone="٠٥٥١٢٣٤٥٦٧", full_name="rt arabic phone")),
                ("full_name 200k chars", "addStaff", staff_fields(CA, email=E(), full_name="ا" * 200000)),
                ("XSS name/job title", "addStaff", staff_fields(CA, email=E(), full_name=f"<img src=x onerror=alert(1)>{R}", job_title="<script>alert(2)</script>")),
                ("SQL meta name", "addStaff", staff_fields(CA, email=E(), full_name="rt O'Brien\"; DROP TABLE users;--", job_title="'); --")),
                ("email UPPER dup of existing", "addStaff", staff_fields(CA, email=U["victim"]["email"].upper())),
                ("staff_role=garbage", "addStaff", staff_fields(CA, "admin", email=E())),
                ("center_id=not-uuid", "addStaff", staff_fields("x' OR 1=1--", email=E())),
            ]
            for what, act, f in tests:
                await attempt(a, "owner", what, act, f, expect_block=False)
            ctests = [
                ("lat without lng", center_fields(CB, lat="21.2")),
                ("lat=0x10 lng=1e1 (hex/exp)", center_fields(CB, name="rt centre B hex", lat="0x10", lng="1e1")),
                ("lat=NaN lng=Infinity", center_fields(CB, lat="NaN", lng="Infinity")),
                ("workdays=9", center_fields(CB, workdays=["9"])),
                ("workdays=1,1,01,1.0", center_fields(CB, name="rt centre B dup days", workdays=["1", "1", "01", "1.0"])),
                ("morning_end=24:00", center_fields(CB, morning_end="24:00")),
                ("morning_start=7:00", center_fields(CB, morning_start="7:00")),
                ("radius_m=1e3", center_fields(CB, name="rt centre B 1e3", radius_m="1e3")),
                ("radius_m=-50", center_fields(CB, radius_m="-50")),
                ("phone ٠٥٥ Arabic + spaces", center_fields(CB, name="rt centre B phone", phone="٠١٢ ٣٤٥ ٦٧٨٩")),
                ("name with RLO + XSS", center_fields(CB, name="‮<b>rt</b>")),
                ("id=not-uuid", center_fields("zzz")),
            ]
            for what, f in ctests:
                await attempt(a, "owner", "saveCenter " + what, "saveCenter", f, "/center/settings", expect_block=False)
            print("        centre B now:", sql(f"SELECT name,lat,lng,workdays,radius_m,phone FROM centers WHERE id='{CB}'"))
            base = f"RT Class {R}"
            for what, f in [
                ("class new", class_fields(CA, name=base)),
                ("class dup lower-case", class_fields(CA, name=base.lower())),
                ("class dup double space", class_fields(CA, name=base.replace(" ", "  "))),
                ("class dup NBSP", class_fields(CA, name=base.replace(" ", " "))),
                ("class dup zero-width", class_fields(CA, name=base[:3] + "​" + base[3:])),
                ("class dup trailing tab", class_fields(CA, name=base + "\t")),
                ("class teacher=worker emp", class_fields(CA, teacher_id=U["worker"]["emp"])),
                ("class teacher=ended? non-uuid", class_fields(CA, teacher_id="1 OR 1=1")),
                ("class age_from=-1", class_fields(CA, age_from="-1")),
                ("class capacity=1.5", class_fields(CA, capacity="1.5")),
                ("class capacity=0x3c", class_fields(CA, capacity="0x3c")),
                ("class age_to < age_from", class_fields(CA, age_from="6", age_to="3")),
            ]:
                await attempt(a, "owner", "saveClass " + what, "saveClass", f, "/center/classes", expect_block=False)
            await attempt(a, "owner", "archiveClass id=not-uuid", "archiveClass", [("id", "zzz"), ("center_id", CA)], "/center/classes", state=False, expect_block=False)
            await attempt(a, "owner", "endEmployment ended_on=2026-02-31", "endEmployment", [("center_id", CA), ("id", U["worker"]["emp"]), ("reason", "test"), ("ended_on", "2026-02-31")], expect_block=False)
            await attempt(a, "owner", "endEmployment ended_on=2099-01-01 (future)", "endEmployment", [("center_id", CA), ("id", U["worker"]["emp"]), ("reason", "test"), ("ended_on", "2099-01-01")], expect_block=False)
            await attempt(a, "owner", "endEmployment ended_on before hired", "endEmployment", [("center_id", CA), ("id", U["worker"]["emp"]), ("reason", "test"), ("ended_on", "2000-01-01")], expect_block=False)
            print("        classes named like base:", sql(f"SELECT string_agg(quote_literal(name), ' | ') FROM center_classes WHERE lower(name) LIKE '%rt%class%{R}%' OR name LIKE '%{R}%'"))
            # XSS render check
            dialogs = []
            a.on("dialog", lambda d: (dialogs.append(d.message), asyncio.ensure_future(d.dismiss())))
            await a.goto(f"{BASE}/center/staff"); await a.wait_for_timeout(1500)
            html = await a.content()
            print(f"[{'BROKEN' if dialogs or '<img src=x onerror' in html else 'OK-BLOCKED'}] owner    XSS on /center/staff: dialogs={dialogs} raw-tag-in-dom={'<img src=x onerror' in html} escaped={'&lt;img src=x' in html}")
            await a.context.close()
        # ------------------------------------------------ 7. read-side leaks
        if "7" in sel:
            for who in ["teacher", "recep", "worker", "acct", "mgr"]:
                pg = await login(b, U[who]["email"], U[who]["pw"], "/center")
                html = await pg.content()
                r = await pg.request.get(BASE + "/center/staff", max_redirects=0)
                rsc = await pg.request.get(BASE + "/center/staff", max_redirects=0, headers={"RSC": "1"})
                rb = await rsc.text()
                print(f"[INFO]   {who:8} /center: salary-in-html={'7777' in html or 'الراتب' in html} | GET /center/staff -> {r.status} {r.headers.get('location','')} | RSC len={len(rb)} has 7777={'7777' in rb} has-victim-email={U['victim']['email'] in rb}")
                await pg.context.close()
        await b.close()

asyncio.run(main())
