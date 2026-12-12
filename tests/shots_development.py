"""Screenshots of phase 5 (run right after tests/e2e_center_development.py, which leaves its centre active)."""
import asyncio, base64, os, subprocess
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from playwright.async_api import async_playwright

BASE = "http://localhost:3000"; OUT = "/tmp/shots"; os.makedirs(OUT, exist_ok=True)
ENV = dict(l.strip().split("=", 1) for l in open(".env.local") if "=" in l and not l.startswith("#"))
KEY = base64.b64decode(ENV["ENCRYPTION_KEY"].strip('"'))
def sql(q): return subprocess.run(["psql", "-h", "/tmp", "-U", "postgres", "ghiras", "-tAc", q], capture_output=True, text=True).stdout.strip()
def dec(payload):
    v, iv, tag, ct = payload.split("."); b = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    return AESGCM(KEY).decrypt(b(iv), b(ct) + b(tag), None).decode()

async def main():
    cid = sql("SELECT id FROM centers WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 1")
    kid, tok = sql(f"""SELECT m.child_id || '|' || m.token_enc FROM center_monthly_reports m JOIN center_child_contacts g ON g.child_id = m.child_id AND g.is_primary
                       WHERE m.center_id = '{cid}' AND m.status = 'published' AND g.email IS NOT NULL LIMIT 1""").split("|")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        a = await (await b.new_context(viewport={"width": 1366, "height": 900})).new_page()
        await a.goto(f"{BASE}/login"); await a.fill("#f-email", "admin@ghiras.test"); await a.fill("#f-password", "AdminPass12345")
        await a.click("button[type=submit]"); await a.wait_for_url("**/admin")
        await a.goto(f"{BASE}/center/weekly"); await a.screenshot(path=f"{OUT}/30_weekly_sheet.png", full_page=True)
        await a.goto(f"{BASE}/center/children/{kid}/growth"); await a.screenshot(path=f"{OUT}/31_child_growth.png", full_page=True)
        await a.goto(f"{BASE}/center/monthly"); await a.screenshot(path=f"{OUT}/32_monthly_list.png", full_page=True)
        await a.goto(f"{BASE}/center/development/guide"); await a.screenshot(path=f"{OUT}/33_skills_guide.png", full_page=False)
        m = await (await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)).new_page()
        await m.goto(f"{BASE}/report/{dec(tok)}"); await m.screenshot(path=f"{OUT}/34_family_report_phone.png", full_page=True)
        await b.close()
    print("shots ok")

asyncio.run(main())
