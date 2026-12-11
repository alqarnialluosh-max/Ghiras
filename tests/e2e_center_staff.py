"""Centre phase 4 — staff: self check-in only inside the centre's zone (from an approved device), approved devices (two
automatic, a third needs the administration), leave / permission requests with approval (never one's own), the monthly
timesheet with corrections (reason required) and the payroll export. Plain app on :3000."""
import asyncio, base64, json, random, subprocess
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.async_api import async_playwright, expect

BASE = "http://localhost:3000"
R = random.randint(10000, 99999)
ENV = dict(l.strip().split("=", 1) for l in open(".env.local") if "=" in l and not l.startswith("#"))
KEY = base64.b64decode(ENV["ENCRYPTION_KEY"].strip('"'))
CENTRE = {"latitude": 21.270300, "longitude": 40.415800}            # Taif
INSIDE = {"latitude": 21.270650, "longitude": 40.415900, "accuracy": 15}   # ~40 m away
OUTSIDE = {"latitude": 21.288000, "longitude": 40.415800, "accuracy": 15}  # ~2 km away
def step(m): print("✓", m, flush=True)
def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()
def sql_fails(q): return subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True).returncode != 0
def dec(payload):
    v, iv, tag, ct = payload.split("."); b = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    return AESGCM(KEY).decrypt(b(iv), b(ct) + b(tag), None).decode()

async def device(b, geo):
    """A separate browser = a separate device (its own cookies), with a simulated GPS position."""
    ctx = await b.new_context(viewport={"width": 420, "height": 900}, geolocation={k: geo[k] for k in ("latitude", "longitude")} | {"accuracy": geo.get("accuracy", 15)},
                              permissions=["geolocation"], locale="ar-SA")
    return ctx, await ctx.new_page()

async def login(p, email, pw):
    await p.goto(f"{BASE}/login"); await p.fill("#f-email", email); await p.fill("#f-password", pw)
    await p.click("button[type=submit]")

async def main():
    now_min = int(sql("SELECT extract(hour from now() AT TIME ZONE 'Asia/Riyadh')*60 + extract(minute from now() AT TIME ZONE 'Asia/Riyadh')"))
    if now_min > 23 * 60 + 45 or now_min < 15:
        print("(not run within 15 minutes of midnight Riyadh time — dates would roll over mid-test)"); raise SystemExit(2)
    sql("UPDATE centers SET archived_at = now() WHERE archived_at IS NULL")
    admin = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
    cid = sql(f"""INSERT INTO centers (name, phone, lat, lng, radius_m, morning_start, morning_end, evening_start, evening_end, absence_cutoff, evening_cutoff, workdays, created_by)
                  VALUES ('مركز الدوام {R}', '0127000000', {CENTRE['latitude']}, {CENTRE['longitude']}, 150, '00:00', '23:00', '23:01', '23:58', '23:00', '23:30',
                          '{{0,1,2,3,4,5,6}}', '{admin}') RETURNING id""").splitlines()[0]
    async with async_playwright() as pw:
        b = await pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await (await b.new_context(viewport={"width": 1366, "height": 900})).new_page()
        await login(a, "admin@ghiras.test", "AdminPass12345"); await a.wait_for_url("**/admin")
        await a.goto(f"{BASE}/center/staff")
        box = a.locator("details", has_text="إضافة موظفة")
        async def staff(name, email, level):
            if await box.get_attribute("open") is None: await box.locator("summary").click()
            await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
            await box.locator(f"input[name=staff_role][value={level}]").check(); await box.locator("#f-job_title").fill("موظفة")
            await box.locator("button:has-text('إضافة الموظفة')").click(); await expect(box.get_by_role("status")).to_contain_text(f"أُضيفت {name}")
            return (await box.get_by_role("status").inner_text()).split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()
        T, M = f"c4t{R}@test.sa", f"c4m{R}@test.sa"
        tpw = await staff(f"معلمة الدوام {R}", T, "center_teacher")
        mpw = await staff(f"مديرة الدوام {R}", M, "center_manager")
        t_uid = sql(f"SELECT id FROM users WHERE email='{T}'"); t_sid = sql(f"SELECT id FROM center_staff WHERE user_id='{t_uid}'")
        sql(f"SET session_replication_role = replica; UPDATE center_staff SET hired_on = date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date WHERE center_id='{cid}'")
        step("setup: centre with a 150 m zone; a teacher and a manager")

        # ---------- 1) Device 1 (phone, inside the zone): auto-approved; button opens inside the zone; server time recorded
        c1, p1 = await device(b, INSIDE)
        await login(p1, T, tpw); await p1.wait_for_url("**/center")
        # the reception screen shows a code that changes every 30 s; the phone's camera app opens /center/me?c=CODE
        await a.goto(f"{BASE}/center/kiosk")
        async def code():
            await a.goto(f"{BASE}/center/kiosk"); el = a.get_by_role("img", name="رمز التحضير")
            await expect(el).to_have_attribute("data-code", __import__("re").compile(r"^[A-Za-z0-9_-]{16}$"))
            return await el.get_attribute("data-code")
        async def me_with_code(pg):
            await pg.goto(f"{BASE}/center/me?c={await code()}")
        # without the code the button asks for it (opens the camera); a wrong code is refused by the server
        await p1.goto(f"{BASE}/center/me?c=AAAAAAAAAAAAAAAA")
        await expect(p1.get_by_text("أنتِ داخل نطاق المركز")).to_be_visible()
        await p1.get_by_role("button", name="سجّلي حضورك").click()
        await expect(p1.get_by_role("alert").filter(has_text="شاشة التحضير")).to_be_visible()
        await me_with_code(p1)
        await expect(p1.get_by_text("رمز شاشة التحضير جاهز")).to_be_visible()
        btn = p1.get_by_role("button", name="سجّلي حضورك")
        await expect(btn).to_be_enabled(); await btn.click()
        await expect(p1.get_by_role("status").filter(has_text="سُجّل حضورك")).to_be_visible()
        row = sql(f"SELECT in_distance_m || '|' || (in_device IS NOT NULL) || '|' || source || '|' || (late_min > 0) FROM center_staff_shifts WHERE staff_id='{t_sid}'").split("|")
        assert int(row[0]) < 100 and row[1:] == ["true", "self", "true"], row      # morning starts 00:00 → late
        assert sql(f"SELECT count(*) FROM center_staff_devices WHERE user_id='{t_uid}' AND status='approved' AND auto_approved") == "1"
        # the location itself is never stored
        assert sql("SELECT count(*) FROM information_schema.columns WHERE table_name='center_staff_shifts' AND column_name IN ('lat','lng','latitude','longitude')") == "0"
        await me_with_code(p1)
        await p1.get_by_role("button", name="سجّلي انصرافك").click()
        await expect(p1.get_by_role("alert").filter(has_text="قبل لحظات")).to_be_visible()                     # too soon after check-in
        sql(f"SET session_replication_role = replica; UPDATE center_staff_shifts SET check_in_at = check_in_at - interval '3 hours' WHERE staff_id='{t_sid}'")
        assert sql_fails(f"UPDATE center_staff_shifts SET check_in_at = check_in_at - interval '1 hour' WHERE staff_id='{t_sid}'")   # recorded times are frozen
        await me_with_code(p1); await p1.get_by_role("button", name="سجّلي انصرافك").click()
        await expect(p1.get_by_role("status").filter(has_text="انصرفتِ")).to_be_visible()
        assert sql(f"SELECT check_out_at IS NOT NULL FROM center_staff_shifts WHERE staff_id='{t_sid}'") == "t"
        # back later the same day: a second shift is not "late" again
        sql(f"SET session_replication_role = replica; UPDATE center_staff_shifts SET check_out_at = now() - interval '2 minutes' WHERE staff_id='{t_sid}'")
        await me_with_code(p1); await p1.get_by_role("button", name="بدء دوام آخر اليوم").click()
        await p1.get_by_role("button", name="سجّلي حضورك").click()
        await expect(p1.get_by_role("status").filter(has_text="سُجّل حضورك")).to_be_visible()
        assert sql(f"SELECT string_agg(late_min::text, ',' ORDER BY check_in_at) FROM center_staff_shifts WHERE staff_id='{t_sid}'").endswith(",0")
        step("reception code required (wrong code refused); check-in only inside the zone (distance kept, location not); too-soon check-out refused; times frozen; a second shift isn't late again")

        # ---------- 2) Device 2 (laptop, outside): auto-approved, but the button stays closed; a tampered position is refused by the server
        c2, p2 = await device(b, OUTSIDE)
        await login(p2, T, tpw); await p2.wait_for_url("**/center")
        await me_with_code(p2)
        await expect(p2.get_by_text("أنتِ خارج نطاق المركز")).to_be_visible()
        btn2 = p2.get_by_role("button", name="سجّلي انصرافك")
        await expect(btn2).to_be_disabled()
        # the server checks the position itself: tamper with the request (inside on the phone → outside on the wire)
        await c2.set_geolocation({"latitude": INSIDE["latitude"], "longitude": INSIDE["longitude"], "accuracy": 15})
        await me_with_code(p2); await expect(btn2).to_be_enabled()
        async def tamper(route):
            req = route.request
            if req.method == "POST" and req.header_value and await req.header_value("next-action"):
                body = req.post_data or ""
                await route.continue_(post_data=body.replace(str(INSIDE["latitude"]), str(OUTSIDE["latitude"])))
            else: await route.continue_()
        await p2.route("**/center/me**", tamper)
        await btn2.click()
        await expect(p2.get_by_role("alert").filter(has_text="خارج نطاق المركز")).to_be_visible()
        await p2.unroute("**/center/me**")
        # indoors the GPS may be vague: the reception code is enough, and the shift is marked for review
        await c2.set_geolocation({"latitude": INSIDE["latitude"], "longitude": INSIDE["longitude"], "accuracy": 900})
        sql(f"SET session_replication_role = replica; UPDATE center_staff_shifts SET check_in_at = now() - interval '5 minutes' WHERE staff_id='{t_sid}' AND check_out_at IS NULL")
        await me_with_code(p2); await expect(p2.get_by_text("دقة الموقع ضعيفة داخل المبنى")).to_be_visible()
        await p2.get_by_role("button", name="سجّلي انصرافك").click()
        await expect(p2.get_by_role("status").filter(has_text="انصرفتِ")).to_be_visible()
        assert "out_gps_weak" in sql(f"SELECT array_to_string(flags, ',') FROM center_staff_shifts WHERE staff_id='{t_sid}' ORDER BY check_in_at DESC LIMIT 1")
        step("device 2 auto-approved; outside the zone the button is closed; a tampered position is refused; vague GPS + reception code accepted and flagged")

        # ---------- 3) Device 3: refused at login → request to the administration; approval lets her in; revoking a device logs it out
        c3, p3 = await device(b, INSIDE)
        await login(p3, T, tpw)
        await expect(p3.locator("form [role=alert]")).to_contain_text("هذا جهاز جديد على حسابك")
        assert "/login" in p3.url
        dev3 = sql(f"SELECT id FROM center_staff_devices WHERE user_id='{t_uid}' AND status='pending'")
        if ENV.get("EMAIL_ADMIN_TO") or ENV.get("OWNER_EMAIL"):   # the owner's alert needs the owner's address configured
            assert sql(f"SELECT count(*) FROM email_outbox WHERE dedupe_key='center_device:{dev3}' AND template='center_request'") == "1"
        await login(p3, T, tpw); await expect(p3.locator("form [role=alert]")).to_contain_text("بانتظار اعتماد الإدارة")
        assert sql(f"SELECT count(*) FROM center_staff_devices WHERE user_id='{t_uid}'") == "3"                # no duplicate request
        await a.goto(f"{BASE}/center/requests")
        card = a.get_by_role("article").filter(has_text=f"معلمة الدوام {R}")
        await card.get_by_role("button", name="اعتماد الجهاز").click(); await a.wait_for_url("**done=*"); assert "done=device_approve" in a.url, a.url
        await login(p3, T, tpw); await p3.wait_for_url("**/center")
        dev1 = sql(f"SELECT id FROM center_staff_devices WHERE user_id='{t_uid}' AND auto_approved ORDER BY requested_at LIMIT 1")
        await a.goto(f"{BASE}/center/requests")
        await a.locator("tr", has_text=f"#{sql(f'SELECT number FROM center_staff_devices WHERE id={chr(39)}{dev1}{chr(39)}')}").get_by_role("button", name="إيقاف").click()
        await a.wait_for_url("**done=*"); assert "done=device_revoke" in a.url, a.url
        await p1.goto(f"{BASE}/center/me"); await p1.wait_for_url("**/login**")                                 # device 1's session is gone
        await login(p1, T, tpw); await expect(p1.locator("form [role=alert]")).to_contain_text("أُوقف هذا الجهاز")
        assert sql_fails(f"UPDATE center_staff_devices SET decided_by = user_id WHERE id='{dev3}'")                 # nobody approves her own device
        step("3rd device refused at login → one request (owner emailed); approved → she logs in; revoked device's session ends at once")

        # ---------- 4) Leave and permission: request, overlap refused, decided by someone else (never herself); decision emailed
        await p3.goto(f"{BASE}/center/me")
        today = sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')")
        tomorrow = sql("SELECT to_char((now() AT TIME ZONE 'Asia/Riyadh')::date + 1,'YYYY-MM-DD')")
        f = p3.locator("form", has_text="رفع الطلب")
        await f.locator("select[name=kind]").select_option("annual")
        await f.locator("input[name=from_day]").fill(tomorrow); await f.locator("input[name=to_day]").fill(tomorrow)
        await f.locator("textarea[name=reason]").fill("مناسبة عائلية"); await f.get_by_role("button", name="رفع الطلب").click()
        await expect(f.get_by_role("status")).to_contain_text("رُفع طلبك رقم")
        await f.locator("textarea[name=reason]").fill("مرة أخرى"); await f.locator("input[name=from_day]").fill(tomorrow); await f.locator("input[name=to_day]").fill(tomorrow)
        await f.get_by_role("button", name="رفع الطلب").click(); await expect(f.get_by_role("alert")).to_contain_text("يتداخل")
        await f.locator("select[name=kind]").select_option("permission")
        await f.locator("input[name=from_day]").fill(today); await f.locator("input[name=from_time]").fill("10:00"); await f.locator("input[name=to_time]").fill("11:30")
        await f.locator("textarea[name=reason]").fill("موعد مستشفى"); await f.get_by_role("button", name="رفع الطلب").click()
        await expect(f.get_by_role("status")).to_contain_text("رُفع طلبك رقم")
        assert "مستشفى" not in sql(f"SELECT string_agg(reason_enc, ' ') FROM center_leave_requests WHERE staff_id='{t_sid}'")   # encrypted
        # the manager decides the teacher's requests; her own request is for someone else
        m1, pm = await device(b, INSIDE)
        await login(pm, M, mpw); await pm.wait_for_url("**/center")
        m_sid = sql(f"SELECT id FROM center_staff WHERE user_id=(SELECT id FROM users WHERE email='{M}')")
        # an evening shift that started yesterday is closed by a check-out after midnight (not a new check-in)
        yday0 = sql("SELECT to_char((now() AT TIME ZONE 'Asia/Riyadh')::date - 1,'YYYY-MM-DD')")
        sql(f"INSERT INTO center_staff_shifts (center_id, staff_id, day, check_in_at, source) VALUES ('{cid}', '{m_sid}', '{yday0}', now() - interval '2 hours', 'self')")
        await me_with_code(pm); await pm.get_by_role("button", name="سجّلي انصرافك").click()
        await expect(pm.get_by_role("status").filter(has_text="انصرفتِ")).to_be_visible()
        assert sql(f"SELECT count(*) || '|' || count(*) FILTER (WHERE check_out_at IS NULL) FROM center_staff_shifts WHERE staff_id='{m_sid}'") == "1|0"
        await pm.goto(f"{BASE}/center/me")
        fm = pm.locator("form", has_text="رفع الطلب")
        await fm.locator("input[name=from_day]").fill(tomorrow); await fm.locator("input[name=to_day]").fill(tomorrow)
        await fm.locator("textarea[name=reason]").fill("سفر"); await fm.get_by_role("button", name="رفع الطلب").click()
        await expect(fm.get_by_role("status")).to_contain_text("رُفع طلبك")
        await pm.goto(f"{BASE}/center/requests")
        await expect(pm.get_by_role("article").filter(has_text=f"مديرة الدوام {R}").get_by_text("طلبك أنتِ")).to_be_visible()
        perm_card = pm.get_by_role("article").filter(has_text="استئذان").filter(has_text=f"معلمة الدوام {R}")
        await expect(perm_card).to_contain_text("موعد مستشفى")
        await perm_card.locator("input[name=note]").fill("بالتوفيق"); await perm_card.get_by_role("button", name="اعتماد").click()
        await pm.wait_for_url("**done=leave_approved")
        m_req = sql(f"SELECT l.id FROM center_leave_requests l JOIN center_staff cs ON cs.id = l.staff_id JOIN users u ON u.id = cs.user_id WHERE u.email='{M}'")
        assert sql_fails(f"UPDATE center_leave_requests SET status='approved', decided_by=(SELECT id FROM users WHERE email='{M}'), decided_at=now() WHERE id='{m_req}'")
        perm_id = sql(f"SELECT id FROM center_leave_requests WHERE staff_id='{t_sid}' AND kind='permission'")
        mail = json.loads(sql(f"SELECT params FROM email_outbox WHERE dedupe_key='center_leave_decision:{perm_id}'"))
        assert mail["decision"] == "اعتُمد" and "note" not in mail and dec(mail["note_enc"]) == "بالتوفيق"   # the note travels encrypted
        assert sql_fails(f"UPDATE center_leave_requests SET status='rejected' WHERE id='{perm_id}'")              # a decision is final
        await a.goto(f"{BASE}/center/requests")
        await a.get_by_role("article").filter(has_text=f"مديرة الدوام {R}").get_by_role("button", name="رفض").click()
        await a.wait_for_url("**done=leave_rejected")
        await p3.goto(f"{BASE}/center/me"); await expect(p3.get_by_text("ملاحظة الإدارة: بالتوفيق")).to_be_visible()
        step("leave + permission requested (reason encrypted); overlap refused; the manager decides others, never herself (also in the DB); decision final and emailed")

        # ---------- 5) Timesheet: totals, a correction needs a reason, open shift closed by the administration, payroll export
        yday = sql("SELECT to_char((now() AT TIME ZONE 'Asia/Riyadh')::date - 1,'YYYY-MM-DD')")
        month = today[:7]
        await a.goto(f"{BASE}/center/timesheet?month={month}")
        trow = a.locator("tr", has_text=f"معلمة الدوام {R}")
        await expect(trow).to_contain_text("1 /")                                                              # 1 day present
        await trow.get_by_role("link").click(); await a.wait_for_url("**staff=*")
        if yday[:7] == month:
            yrow = a.locator("tr", has_text=yday)
            await expect(yrow.get_by_text("غائبة")).to_be_visible()
            await yrow.get_by_text("إضافة دوام").click()
            await yrow.locator("input[name=in_time]").fill("08:00"); await yrow.locator("input[name=out_time]").fill("12:00")
            await yrow.locator("input[name=reason]").fill("تعطل جوالها"); await yrow.get_by_role("button", name="حفظ").click()
            await a.wait_for_url("**done=fixed")
            await expect(a.locator("tr", has_text=yday).get_by_text("تصحيح إداري")).to_be_visible()
            ev = sql(f"SELECT e.note_enc FROM center_staff_shift_events e JOIN center_staff_shifts s ON s.id = e.shift_id WHERE s.staff_id='{t_sid}' AND e.kind='correction_add'")
            assert dec(ev) == "تعطل جوالها"
        # an open shift (forgotten check-out) closed by the administration; a correction without a reason is refused
        sql(f"SET session_replication_role = replica; UPDATE center_staff_shifts SET check_in_at = now() - interval '26 hours', check_out_at = now() - interval '25 hours' WHERE staff_id='{m_sid}'")
        sql(f"""INSERT INTO center_staff_shifts (center_id, staff_id, day, check_in_at, source) VALUES ('{cid}', '{m_sid}', '{today}', now() - interval '30 minutes', 'self')""")
        await a.goto(f"{BASE}/center/timesheet?month={month}&staff={m_sid}")
        trow2 = a.locator("tr", has_text=today)
        await trow2.get_by_role("button", name="تسجيل الانصراف").click(); await expect(a.locator("main [role=alert]")).to_contain_text("سبب التصحيح")
        out_t = sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh' - interval '5 minutes','HH24:MI')")
        fo = a.locator("tr", has_text=today).locator("form", has=a.get_by_role("button", name="تسجيل الانصراف"))
        await fo.locator("input[name=out_time]").fill(out_t); await fo.locator("input[name=reason]").fill("نسيت تسجيل الانصراف")
        await fo.get_by_role("button", name="تسجيل الانصراف").click(); await a.wait_for_url("**done=fixed")
        assert sql(f"SELECT count(*) FROM center_staff_shifts WHERE staff_id='{m_sid}' AND check_out_at IS NULL AND cancelled_at IS NULL") == "0"
        # overlapping a recorded shift is refused (hours would count twice)
        fa = a.locator("tr", has_text=today).locator("details", has_text="إضافة دوام")
        await fa.locator("summary").click()
        in_t = sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh' - interval '20 minutes','HH24:MI')")
        await fa.locator("input[name=in_time]").fill(in_t); await fa.locator("input[name=reason]").fill("تجربة تداخل")
        await fa.get_by_role("button", name="حفظ").click(); await expect(a.locator("main [role=alert]")).to_contain_text("يتداخل")
        # the manager can't correct her own record
        await pm.goto(f"{BASE}/center/timesheet?month={month}&staff={m_sid}")
        mrow = pm.locator("tr", has_text=today).locator("details", has_text="إضافة دوام")
        await mrow.locator("summary").click(); await mrow.locator("input[name=in_time]").fill("01:00")
        await mrow.locator("input[name=reason]").fill("تجربة"); await mrow.get_by_role("button", name="حفظ").click()
        await expect(pm.locator("main [role=alert]")).to_contain_text("لنفسك")
        # payroll export (Excel-ready CSV)
        resp = await a.request.get(f"{BASE}/center/timesheet/export?month={month}")
        body = (await resp.body()).decode("utf-8")
        assert resp.status == 200 and body.startswith("﻿") and "الساعات الفعلية" in body and f"معلمة الدوام {R}" in body
        await a.screenshot(path="/tmp/s_timesheet.png", full_page=True)
        step("timesheet: totals and day detail; corrections need a reason (kept encrypted); open shift closed; no self-correction; payroll CSV")

        # ---------- 6) Nothing is deletable; history is append-only
        for tbl in ["center_staff_devices", "center_staff_shifts", "center_staff_shift_events", "center_leave_requests"]:
            assert sql(f"SELECT count(*) FROM pg_trigger WHERE tgname LIKE '{tbl.replace('center_leave_requests','center_leave')}_no_delete'") == "1", tbl
            assert sql_fails(f"DELETE FROM {tbl} WHERE true"), tbl
        assert sql_fails("UPDATE center_staff_shift_events SET kind='check_in'")
        step("devices, shifts, events and leave are never deleted; events never rewritten")
        await b.close()
    print("\nALL STAFF CHECKS PASSED")

asyncio.run(main())
