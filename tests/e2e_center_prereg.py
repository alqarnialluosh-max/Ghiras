"""Public site as a gateway: in-person (Taif centre, pre-registration) or remote. Pre-registration → admin list →
child registered with the family's details, request linked. Plain app on :3000."""
import asyncio, base64, random, subprocess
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

async def main():
    sql("UPDATE centers SET archived_at = now() WHERE archived_at IS NULL")
    admin = sql("SELECT id FROM users WHERE email='admin@ghiras.test'")
    cid = sql(f"INSERT INTO centers (name, phone, workdays, created_by) VALUES ('مركز التسجيل {R}', '0127000000', '{{0,1,2,3,4,5,6}}', '{admin}') RETURNING id").splitlines()[0]
    sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to) VALUES ('{cid}', 'الزهور', 'morning', 2, 7)")
    sql(f"INSERT INTO center_classes (center_id, name, period, age_from, age_to) VALUES ('{cid}', 'القمر', 'evening', 2, 9)")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        v = await (await b.new_context(viewport={"width": 390, "height": 860}, is_mobile=True)).new_page()

        # ---------- 1) The home page offers both ways; the centre page explains it; online still works
        await v.goto(f"{BASE}/")
        await expect(v.get_by_role("link", name="حضورياً في مركز الطائف")).to_be_visible()
        await expect(v.get_by_role("link", name="عن بُعد من المنزل")).to_be_visible()
        await expect(v.get_by_role("heading", name="حضورياً في مركز غِراس — الطائف")).to_be_visible()
        await expect(v.locator("#pricing")).to_be_attached()                                                   # remote plans still there
        await v.get_by_role("link", name="تعرّف على المركز وسجّل مبدئياً").click(); await v.wait_for_url("**/taif")
        await expect(v.get_by_role("heading", name="مركز غِراس", exact=True)).to_be_visible()
        body = await v.locator("main").inner_text()
        assert "روضة" not in body and "تقوية" not in body                                                       # licensing-safe wording
        assert "عيد الفطر" in body
        step("home page: in-person (Taif centre) and remote side by side; centre page with licensing-safe wording")

        # ---------- 2) Pre-registration: validation, saved encrypted, duplicate recognised, owner alerted
        f = v.locator("#register form")
        await f.get_by_role("button", name="سجّل اهتمامك").click()
        await expect(f.get_by_role("alert")).to_contain_text("راجع الحقول")
        await f.locator("#f-guardian_name").fill(f"أبو سلمان {R}"); await f.locator("#f-phone").fill("0557771234")
        await f.locator("#f-child_name").fill(f"سلمان {R}"); await f.locator("#f-birth_date").fill("2021-06-01")
        await f.locator("input[name=gender][value=m]").check(); await f.locator("input[name=period][value=both]").check()
        await f.locator("#f-district").fill("الحوية"); await f.locator("#f-notes").fill("يحب الرسم")
        await f.get_by_role("button", name="سجّل اهتمامك").click()
        await expect(f.get_by_role("alert")).to_contain_text("راجع")                                            # consent missing
        await f.locator("input[name=consent]").check(); await f.locator("input[name=policies]").check(); await f.get_by_role("button", name="سجّل اهتمامك").click()
        await expect(v.get_by_role("status")).to_contain_text(f"سُجّل طلب سلمان {R}")
        row = sql(f"SELECT id || '|' || phone_enc || '|' || COALESCE(notes_enc,'') || '|' || status FROM center_preregistrations WHERE child_name='سلمان {R}'").split("|")
        reg_id = row[0]
        assert dec(row[1]) == "966557771234" and dec(row[2]) == "يحب الرسم" and row[3] == "new"
        assert "0557771234" not in sql(f"SELECT row_to_json(r)::text FROM center_preregistrations r WHERE id='{reg_id}'")
        await v.reload(); f = v.locator("#register form")
        await f.locator("#f-guardian_name").fill(f"أبو سلمان {R}"); await f.locator("#f-phone").fill("0557771234")
        await f.locator("#f-child_name").fill(f"سلمان {R}"); await f.locator("#f-birth_date").fill("2021-06-01")
        await f.locator("input[name=gender][value=m]").check(); await f.locator("input[name=period][value=morning]").check()
        await f.locator("input[name=consent]").check(); await f.locator("input[name=policies]").check(); await f.get_by_role("button", name="سجّل اهتمامك").click()
        await expect(v.get_by_role("status")).to_contain_text("مسجل لدينا مسبقاً")
        assert sql(f"SELECT count(*) FROM center_preregistrations WHERE child_name='سلمان {R}'") == "1"
        # too old / bot field
        await v.reload(); f = v.locator("#register form")
        await f.locator("#f-guardian_name").fill("ولي"); await f.locator("#f-phone").fill("0557771235")
        await f.locator("#f-child_name").fill("كبير السن"); await f.locator("#f-birth_date").fill("2012-01-01")
        await f.locator("input[name=gender][value=m]").check(); await f.locator("input[name=period][value=evening]").check()
        await f.locator("input[name=consent]").check(); await f.locator("input[name=policies]").check(); await f.get_by_role("button", name="سجّل اهتمامك").click()
        await expect(f.get_by_role("alert")).to_contain_text("ما دون العاشرة")
        if ENV.get("EMAIL_ADMIN_TO") or ENV.get("OWNER_EMAIL"):
            assert sql(f"SELECT count(*) FROM email_outbox WHERE dedupe_key='center_prereg:{reg_id}'") == "1"
        for col, val in [("child_name", "'x'"), ("email", "'a@b.c'"), ("period", "'morning'"), ("district", "'x'"), ("phone_hash", "'x'")]:
            assert sql_fails(f"UPDATE center_preregistrations SET {col}={val} WHERE id='{reg_id}'"), col      # kept as submitted
        assert sql_fails(f"INSERT INTO center_preregistrations (guardian_name, phone_enc, phone_hash, child_name, birth_date, gender, period) SELECT guardian_name, phone_enc, phone_hash, 'سلـمان {R}', birth_date, gender, period FROM center_preregistrations WHERE id='{reg_id}'")   # one open request per phone + child
        assert sql_fails(f"DELETE FROM center_preregistrations WHERE id='{reg_id}'")
        step("pre-registration: validation + consent, encrypted phone/notes, duplicate recognised, age range, never edited or deleted")

        # ---------- 3) Management: list, mark contacted, register the child from it (prefilled), request linked
        a = await (await b.new_context(viewport={"width": 1366, "height": 900})).new_page()
        await a.goto(f"{BASE}/login"); await a.fill("#f-email", "admin@ghiras.test"); await a.fill("#f-password", "AdminPass12345")
        await a.click("button[type=submit]"); await a.wait_for_url("**/admin")
        await a.goto(f"{BASE}/center"); await expect(a.get_by_text("تسجيل مبدئي جديد").or_(a.get_by_text("تسجيلات مبدئية جديدة"))).to_be_visible()
        await a.goto(f"{BASE}/center/registrations")
        card = a.get_by_role("article").filter(has_text=f"سلمان {R}")
        await expect(card).to_contain_text("0557771234"); await expect(card).to_contain_text("الفترتان")
        await card.locator("input[name=note]").fill("اتصلت بالأب، ينتظر الرسوم"); await card.get_by_role("button", name="تم التواصل").click()
        await a.wait_for_url("**done=status_contacted")
        card = a.get_by_role("article").filter(has_text=f"سلمان {R}")
        await card.get_by_role("link", name="تسجيل في المركز").click(); await a.wait_for_url("**/center/children?from=*")
        d = a.locator("details", has_text="تسجيل طفل من الطلب المبدئي")
        await expect(d.locator("#f-full_name")).to_have_value(f"سلمان {R}")
        await expect(d.locator("#f-g_phone")).to_have_value("0557771234")
        await d.locator("select[name=morning_class]").select_option(label="الزهور"); await d.locator("select[name=evening_class]").select_option(label="القمر")
        await d.locator("button:has-text('تسجيل الطفل')").click(); await a.wait_for_url("**done=created")
        kid = a.url.split("/children/")[1].split("?")[0]
        assert sql(f"SELECT status || '|' || (child_id = '{kid}') FROM center_preregistrations WHERE id='{reg_id}'") == "enrolled|true"
        assert sql(f"SELECT string_agg(status, ',' ORDER BY id) FROM center_prereg_events WHERE prereg_id='{reg_id}'") == "new,contacted,enrolled"
        await a.goto(f"{BASE}/center/registrations?status=enrolled")
        await expect(a.get_by_role("article").filter(has_text=f"سلمان {R}").get_by_role("link", name="ملف الطفل")).to_be_visible()
        assert sql_fails(f"UPDATE center_preregistrations SET status='new', child_id=NULL WHERE id='{reg_id}'")   # enrolled is final
        await a.screenshot(path="/tmp/s_prereg.png", full_page=True)
        step("management: request listed with contact links, marked contacted (note kept), child registered from it prefilled and linked")
        await b.close()
    print("\nALL PRE-REGISTRATION CHECKS PASSED")

asyncio.run(main())
