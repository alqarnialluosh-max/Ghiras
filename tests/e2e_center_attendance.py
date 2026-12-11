"""Centre phase 3 — attendance: barcode-scanner station (incl. a scanner typing under an Arabic keyboard layout),
pickup only by allowed contacts, manual absence + guardian notice, automatic absence after the cutoff (cron),
guardian's reason via the emailed link, late arrival, holidays, append-only events. Plain app on :3000."""
import asyncio, base64, json, random, re, subprocess, urllib.request
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.async_api import async_playwright, expect

BASE = "http://localhost:3000"
R = random.randint(10000, 99999)
ENV = dict(l.strip().split("=", 1) for l in open(".env.local") if "=" in l and not l.startswith("#"))
KEY = base64.b64decode(ENV["ENCRYPTION_KEY"].strip('"'))
def step(m): print("✓", m, flush=True)
def sql(q):
    r = subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()
def sql_fails(q): return subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True).returncode != 0
def dec(payload):
    v, iv, tag, ct = payload.split("."); b = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    return AESGCM(KEY).decrypt(b(iv), b(ct) + b(tag), None).decode()
def enc(text):
    import os
    iv = os.urandom(12); ct = AESGCM(KEY).encrypt(iv, text.encode(), None)
    b = lambda x: base64.urlsafe_b64encode(x).decode().rstrip("=")
    return f"v1.{b(iv)}.{b(ct[-16:])}.{b(ct[:-16])}"
def sha(t): import hashlib; return hashlib.sha256(t.encode()).hexdigest()
def cron():
    urllib.request.urlopen(urllib.request.Request(BASE + "/api/cron/jobs", method="POST", headers={"x-cron-key": ENV["HASH_SECRET"].strip('"')})).read()

# what a US-layout scanner produces when Windows/macOS is set to the Arabic keyboard
AR = {"q":"ض","w":"ص","e":"ث","r":"ق","t":"ف","y":"غ","u":"ع","i":"ه","o":"خ","p":"ح","[":"ج","]":"د","a":"ش","s":"س","d":"ي","f":"ب",
      "g":"ل","h":"ا","j":"ت","k":"ن","l":"م",";":"ك","'":"ط","z":"ئ","x":"ء","c":"ؤ","v":"ر","b":"لا","n":"ى","m":"ة",",":"و",".":"ز","/":"ظ","`":"ذ",
      "Q":"َ","W":"ً","E":"ُ","R":"ٌ","T":"لإ","Y":"إ","U":"‘","I":"÷","O":"×","P":"؛","A":"ِ","S":"ٍ","D":"]","F":"[","G":"لأ","H":"أ","J":"ـ","K":"،",
      "L":"/","Z":"~","X":"ْ","C":"}","V":"{","B":"لآ","N":"آ","M":"’"}
def arabic_layout(s): return "".join(AR.get(ch, ch) for ch in s)

async def login(b, email, pw, home):
    p = await (await b.new_context(viewport={"width": 1280, "height": 900})).new_page()
    await p.goto(f"{BASE}/login"); await p.fill("#f-email", email); await p.fill("#f-password", pw)
    await p.click("button[type=submit]"); await p.wait_for_url(f"**{home}")
    return p

async def main():
    now_min = int(sql("SELECT extract(hour from now() AT TIME ZONE 'Asia/Riyadh')*60 + extract(minute from now() AT TIME ZONE 'Asia/Riyadh')"))
    # the class runs in whichever period is on now: morning 00:00–11:59, evening 12:00–23:58
    if now_min < 10 or 11 * 60 + 20 <= now_min <= 12 * 60 + 20 or now_min > 23 * 60 + 45:
        print("(not run within ~20 minutes of noon or midnight Riyadh time — the period would change mid-test)"); raise SystemExit(2)
    P = "morning" if now_min < 12 * 60 else "evening"
    SEL, CUT, CUT_EARLY = (("morning_class", "absence_cutoff", "00:01") if P == "morning" else ("evening_class", "evening_cutoff", "12:01"))
    sql("UPDATE centers SET archived_at = now() WHERE archived_at IS NULL")
    admin = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
    cid = sql(f"""INSERT INTO centers (name, phone, morning_start, morning_end, evening_start, evening_end, absence_cutoff, evening_cutoff, workdays, created_by)
                  VALUES ('مركز الحضور {R}', '0127000000', '00:00', '11:59', '12:00', '23:58', '11:58', '23:57', '{{0,1,2,3,4,5,6}}', '{admin}') RETURNING id""").splitlines()[0]
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await login(b, "admin@ghiras.test", "AdminPass12345", "/admin")
        await a.goto(f"{BASE}/center/staff")
        box = a.locator("details", has_text="إضافة موظفة")
        async def staff(name, email, level):
            if await box.get_attribute("open") is None: await box.locator("summary").click()
            await box.locator("#f-full_name").fill(name); await box.locator("#f-email").fill(email)
            await box.locator(f"input[name=staff_role][value={level}]").check(); await box.locator("#f-job_title").fill("موظفة")
            await box.locator("button:has-text('إضافة الموظفة')").click(); await expect(box.get_by_role("status")).to_contain_text(f"أُضيفت {name}")
            return (await box.get_by_role("status").inner_text()).split("كلمة المرور المؤقتة:")[1].split("·")[0].strip()
        tpw = await staff(f"معلمة الزهور {R}", f"c3t{R}@test.sa", "center_teacher")
        rpw = await staff(f"استقبال الحضور {R}", f"c3r{R}@test.sa", "reception")
        tid = sql(f"SELECT cs.id FROM center_staff cs JOIN users u ON u.id = cs.user_id WHERE u.email='c3t{R}@test.sa'")
        klass = sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to, teacher_id) VALUES ('{cid}', 'الزهور', '{P}', 2, 7, '{tid}') RETURNING id").splitlines()[0]
        async def child(name, guardian, phone, email):
            await a.goto(f"{BASE}/center/children")
            d = a.locator("details", has_text="تسجيل طفل")
            if await d.get_attribute("open") is None: await d.locator("summary").click()
            await d.locator("#f-full_name").fill(name); await d.locator("#f-birth_date").fill("2021-03-03")
            await d.locator("select[name=gender]").select_option("m"); await d.locator(f"select[name={SEL}]").select_option(label="الزهور")
            await d.locator("#f-g_full_name").fill(guardian); await d.locator("#g-rel").fill("الأم"); await d.locator("#f-g_phone").fill(phone)
            if email: await d.locator("#f-g_email").fill(email)
            await d.locator("button:has-text('تسجيل الطفل')").click(); await a.wait_for_url("**done=created")
            return a.url.split("/children/")[1].split("?")[0]
        ka = await child(f"عبدالله {R}", f"أم عبدالله {R}", "0550000001", f"ga{R}@test.sa")
        kb = await child(f"بدر {R}", f"أم بدر {R}", "0550000002", f"gb{R}@test.sa")
        kc = await child(f"جود {R}", f"أم جود {R}", "0550000003", None)
        kd = await child(f"دانة {R}", f"أم دانة {R}", "0550000004", f"gd{R}@test.sa")
        # a bracelet whose token is awkward for the Arabic layout: "gh" types the same as "b" (لا), Shift+L types "/"
        tok_e = (f"ghLx{R}Wgh_L-" + "q" * 22)[:22]
        ke = sql(f"""INSERT INTO center_children (center_id, class_id, full_name, birth_date, gender, created_by)
                     VALUES ('{cid}', '{klass}', 'إياد {R}', '2021-05-05', 'm', '{admin}') RETURNING id""").splitlines()[0]
        sql(f"INSERT INTO center_bracelets (child_id, token_hash, token_enc, issued_by) VALUES ('{ke}', '{sha(tok_e)}', '{enc(tok_e)}', '{admin}')")
        sql(f"SET session_replication_role = replica; UPDATE center_children SET created_at = now() - interval '1 day' WHERE id IN ('{ka}','{kb}','{kc}','{kd}','{ke}')")
        await a.goto(f"{BASE}/center/children/{ka}")
        d = a.locator("details", has_text="إضافة شخص"); await d.locator("summary").click()
        await d.locator("#f-g_full_name").fill(f"سائق {R}"); await d.locator("#g-rel").fill("السائق"); await d.locator("#f-g_phone").fill("0550000009")
        await d.locator("button:has-text('إضافة')").last.click(); await expect(d.get_by_role("status")).to_contain_text("أُضيف")
        await a.locator("button:has-text('إصدار سوار')").click(); await a.wait_for_url("**done=bracelet_issued")
        tok_a = dec(sql(f"SELECT token_enc FROM center_bracelets WHERE child_id='{ka}' AND revoked_at IS NULL"))
        step("setup: centre (open now), class with teacher, reception, five children (one guardian without email), bracelets + driver")

        # ---------- 1) Station: scanner arrival; Arabic-layout scanner → pickup list; only allowed contacts; then 'already out'
        r = await login(b, f"c3r{R}@test.sa", rpw, "/center")
        await r.goto(f"{BASE}/center/attendance")
        scan = r.locator("#scan")
        await expect(scan).to_be_focused()
        await scan.fill(f"https://ghirasedu.site/k/{tok_a}"); await scan.press("Enter")
        await expect(r.get_by_text("سُجّل الحضور")).to_be_visible()
        assert sql(f"SELECT status || '|' || check_in_method || '|' || late FROM center_attendance WHERE child_id='{ka}'") == "present|scanner|false"
        await scan.fill(arabic_layout(f"https://ghirasedu.site/k/{tok_a}")); await scan.press("Enter")
        card = r.get_by_role("region", name="تسليم الطفل")
        await expect(card.get_by_text("من يستلمه")).to_be_visible()
        await expect(card.locator("button", has_text=f"سائق {R}")).to_be_visible()
        await card.get_by_text("شخص غير موجود في القائمة").click()
        await expect(card.get_by_text("لا تسلّمي الطفل لشخص غير مخوّل")).to_be_visible()
        await expect(card.locator("button:has-text('تسجيل تسليم استثنائي')")).to_have_count(0)     # reception can't override
        await card.locator("button", has_text=f"سائق {R}").click()
        await expect(r.get_by_text("تم التسليم وسُجّل الانصراف")).to_be_visible()
        assert sql(f"SELECT g.full_name FROM center_attendance a JOIN center_child_contacts g ON g.id = a.pickup_contact WHERE a.child_id='{ka}'") == f"سائق {R}"
        await scan.fill(tok_a); await scan.press("Enter")
        await expect(r.get_by_text("سُجّل انصرافه")).to_be_visible()
        await scan.fill("hello world"); await scan.press("Enter"); await expect(r.get_by_text("لم يُقرأ الرمز")).to_be_visible()
        await scan.fill(f"https://evil.example/k/{tok_a}"); await scan.press("Enter"); await expect(r.get_by_text("لم يُقرأ الرمز").first).to_be_visible()
        await scan.fill(arabic_layout(f"https://ghirasedu.site/k/{tok_e}")); await scan.press("Enter")
        await expect(r.get_by_role("status").filter(has_text=f"إياد {R}")).to_contain_text("سُجّل الحضور")
        assert sql(f"SELECT status FROM center_attendance WHERE child_id='{ke}'") == "present"
        # three bracelets scanned back-to-back (faster than the server answers) are all recorded, in order
        await scan.fill(tok_e); await scan.press("Enter"); await scan.fill(tok_a); await scan.press("Enter"); await scan.fill("junk"); await scan.press("Enter")
        await expect(r.get_by_role("region", name="تسليم الطفل")).to_have_count(1)
        await expect(r.get_by_text("لم يُقرأ الرمز").first).to_be_visible()
        # re-reading the same bracelet keeps ONE card for that child; our host with :443 is fine
        for _ in range(3): await scan.fill(f"https://ghirasedu.site:443/k/{tok_e}"); await scan.press("Enter")
        await expect(r.get_by_text("جارٍ التسجيل")).to_have_count(0)
        await expect(r.get_by_role("region", name="تسليم الطفل")).to_have_count(1)
        # anything that isn't our own site's bracelet link is refused, whichever way it is written
        for bad in [f"evil.example/k/{tok_e}", f"//evil.example/k/{tok_e}", f"https:evil.example/k/{tok_e}",
                    arabic_layout(f"https://evil.example/k/{tok_e}"), f"https://ghirasedu.site.evil.example/k/{tok_e}"]:
            n0 = sql(f"SELECT count(*) FROM center_scans s JOIN center_bracelets b ON b.id = s.bracelet_id WHERE b.child_id='{ke}'")
            await scan.fill(bad); await scan.press("Enter"); await expect(r.get_by_role("alert").filter(has_text="لم يُقرأ الرمز")).to_be_visible()
            assert sql(f"SELECT count(*) FROM center_scans s JOIN center_bracelets b ON b.id = s.bracelet_id WHERE b.child_id='{ke}'") == n0, bad
        step("station: scanner check-in; Arabic layout read (incl. لا/gh and Shift+L tokens); pickup only to listed contacts; repeat → already out; junk/other sites refused; rapid scans queued, none lost")

        # ---------- 2) Manual absence with note → guardian notified by email with a reply link
        await r.goto(f"{BASE}/center/attendance")
        row = r.locator("tr", has_text=f"بدر {R}")
        await row.locator("button:has-text('غياب')").click()
        await row.locator("input[placeholder='ملاحظة (اختياري)']").fill("اتصلت الأم صباحاً")
        await row.locator("button:has-text('تأكيد الغياب')").click(); await expect(row.get_by_text("سُجّل الغياب وأُرسل إشعار لولي الأمر")).to_be_visible()
        await expect(row.get_by_text("أُرسل إشعار، بانتظار الرد")).to_be_visible()
        att_b = sql(f"SELECT id FROM center_attendance WHERE child_id='{kb}'")
        assert sql(f"SELECT emailed FROM center_absence_notices WHERE attendance_id='{att_b}'") == "t"
        params = json.loads(sql(f"SELECT params FROM email_outbox WHERE dedupe_key='center_absence:{att_b}'"))
        assert "link" not in params and "/absence/" not in json.dumps(params)              # the permanent outbox keeps no working link
        params["link"] = dec(params["link_enc"])
        assert params["child"] == "بدر" and "/absence/" in params["link"]
        step("manual absence (with note) → absence email queued to the guardian; the reply link is stored encrypted")

        # ---------- 3) Automatic absence after the cutoff (cron); no email → staff told to call
        sql(f"UPDATE centers SET {CUT} = '{CUT_EARLY}' WHERE id='{cid}'")
        kn = sql(f"""INSERT INTO center_children (center_id, class_id, full_name, birth_date, gender, created_by)
                     VALUES ('{cid}', '{klass}', 'طفل جديد {R}', '2021-02-02', 'f', '{admin}') RETURNING id""").splitlines()[0]
        cron()
        assert sql(f"SELECT count(*) FROM center_attendance WHERE child_id='{kn}'") == "0"                                  # registered today after the cutoff
        assert sql(f"SELECT status || '|' || auto_absent FROM center_attendance WHERE child_id='{kc}'") == "absent|true"
        assert sql(f"SELECT emailed FROM center_absence_notices n JOIN center_attendance a ON a.id = n.attendance_id WHERE a.child_id='{kc}'") == "f"
        cron(); assert sql(f"SELECT count(*) FROM center_attendance WHERE child_id='{kc}'") == "1"                          # idempotent
        assert sql(f"SELECT count(*) FROM center_attendance WHERE child_id='{ka}'") == "1"                                  # present child untouched
        await r.goto(f"{BASE}/center/attendance")
        await expect(r.locator("tr", has_text=f"جود {R}").get_by_text("لا يوجد بريد — اتصلي بولي الأمر")).to_be_visible()
        assert sql(f"SELECT status FROM center_attendance WHERE child_id='{kd}'") == "absent"
        step("automatic absence after the cutoff (idempotent, present children untouched, not for a child registered after the cutoff); no email → call")

        # ---------- 4) Guardian replies through the link (once); staff see the reason; stored encrypted
        g = await (await b.new_context()).new_page()
        link = params["link"].replace("https://ghirasedu.site", BASE)
        await g.goto(link); await expect(g.get_by_text(f"غياب بدر يوم")).to_be_visible()
        await g.locator("label", has_text="مرض").click(); await g.fill("#r-text", "حرارة خفيفة")
        await g.click("button:has-text('إرسال')"); await expect(g.get_by_text("وصلنا ردك")).to_be_visible()
        raw = sql(f"SELECT reason_enc FROM center_absence_notices WHERE attendance_id='{att_b}'")
        assert "حرارة" not in raw and dec(raw) == "حرارة خفيفة"
        await r.reload(); await expect(r.locator("tr", has_text=f"بدر {R}").get_by_text("السبب: مرض", exact=True)).to_be_visible()   # reception: category only
        await a.goto(f"{BASE}/center/attendance"); await expect(a.locator("tr", has_text=f"بدر {R}").get_by_text("السبب: مرض: حرارة خفيفة")).to_be_visible()
        await g.goto(link); await expect(g.get_by_text("وصلنا ردك. شكراً لك.")).to_be_visible(); await expect(g.get_by_text("بدر")).to_have_count(0)
        await g.goto(f"{BASE}/absence/AAAAAAAAAAAAAAAAAAAAAA"); await expect(g.get_by_text("الرابط غير صالح")).to_be_visible()
        step("guardian gives the reason once (no account); stored encrypted; details only for the administration; answered link reveals nothing; bad link refused")

        # ---------- 5) Late arrival turns an absence into 'present (late)'; teacher sees her class register
        row = r.locator("tr", has_text=f"جود {R}")
        await row.locator("button:has-text('وصل متأخراً')").click(); await expect(row.get_by_text("سُجّل الحضور (متأخر)")).to_be_visible()
        assert sql(f"SELECT status || '|' || late FROM center_attendance WHERE child_id='{kc}'") == "present|true"
        att_d = sql(f"SELECT id FROM center_attendance WHERE child_id='{kd}'")
        link_d = dec(json.loads(sql(f"SELECT params FROM email_outbox WHERE dedupe_key='center_absence:{att_d}'"))["link_enc"]).replace("https://ghirasedu.site", BASE)
        row = r.locator("tr", has_text=f"دانة {R}")
        await row.locator("button:has-text('وصل متأخراً')").click(); await expect(row.get_by_text("سُجّل الحضور (متأخر)")).to_be_visible()
        await g.goto(link_d); await expect(g.get_by_text("سُجّل حضور طفلك بعد ذلك")).to_be_visible()
        # a child inside the centre can't be withdrawn until handed over
        await a.goto(f"{BASE}/center/children/{kd}")
        wf = a.locator("form", has_text="انسحاب الطفل")
        await wf.locator("#f-reason").fill("انتقال الأسرة"); await wf.locator("button:has-text('تسجيل الانسحاب')").click()
        await expect(wf.get_by_role("alert")).to_contain_text("الطفل حاضر الآن في المركز"); assert sql(f"SELECT left_on IS NULL FROM center_children WHERE id='{kd}'") == "t"
        await a.goto(f"{BASE}/center/attendance?day=2026-02-31"); await expect(a.get_by_text("(اليوم)")).to_be_visible()   # impossible date → today
        t = await login(b, f"c3t{R}@test.sa", tpw, "/center")
        await t.goto(f"{BASE}/center/attendance")
        await expect(t.locator("tr", has_text=f"جود {R}").get_by_text("متأخر")).to_be_visible()
        await t.screenshot(path="/tmp/s_attendance.png", full_page=True)
        step("late arrival → present (late); its absence link then asks nothing; can't withdraw a child who is inside; bad ?day= safe; teacher sees her class")

        # ---------- 6) Holiday → no automatic absence; history is append-only
        await a.goto(f"{BASE}/center/attendance")
        today = sql("SELECT to_char(now() AT TIME ZONE 'Asia/Riyadh','YYYY-MM-DD')")
        hf = a.locator("form", has=a.get_by_role("button", name="إضافة إجازة"))
        await hf.locator("input[name=day]").fill(today); await hf.locator("input[name=title]").fill("يوم تجربة")
        await hf.get_by_role("button", name="إضافة إجازة").click(); await a.wait_for_url("**done=holiday_added")
        await expect(a.get_by_text("يوم إجازة")).to_be_visible()
        kd2 = sql(f"""INSERT INTO center_children (center_id, class_id, full_name, birth_date, gender, created_by)
                     VALUES ('{cid}', '{klass}', 'طفل الإجازة {R}', '2021-01-01', 'f', '{admin}') RETURNING id""").splitlines()[0]
        sql(f"SET session_replication_role = replica; UPDATE center_children SET created_at = now() - interval '1 day' WHERE id='{kd2}'")
        cron(); assert sql(f"SELECT count(*) FROM center_attendance WHERE child_id='{kd2}'") == "0"
        await a.reload()
        row = a.locator("tr", has_text=f"طفل الإجازة {R}")
        await row.locator("button:has-text('حضور')").click(); await expect(row.get_by_text("اليوم ليس يوم دوام")).to_be_visible()
        assert sql(f"SELECT count(*) FROM center_attendance WHERE child_id='{kd2}'") == "0"
        assert int(sql(f"SELECT count(*) FROM center_attendance_events e JOIN center_attendance a ON a.id = e.attendance_id WHERE a.center_id='{cid}'")) >= 6
        for tbl in ["center_attendance", "center_attendance_events", "center_absence_notices", "center_holidays"]:
            assert sql_fails(f"DELETE FROM {tbl}"), tbl
            assert sql(f"SELECT count(*) FROM pg_trigger WHERE tgname = '{tbl}_no_delete'") == "1", tbl       # blocked by the rule, not only by FKs
        assert sql_fails(f"UPDATE center_absence_notices SET reason_kind='other' WHERE attendance_id='{att_b}'")            # a reply stays as given
        step("holiday: no automatic absence and no check-in/absence by hand; events append-only; nothing deletable; a reply can't be altered")
        await b.close()
    print("\nALL ATTENDANCE CHECKS PASSED")

asyncio.run(main())
