"""Round 2: XSS + digit normalisation with no class (class A is full)."""
import asyncio, re
from playwright.async_api import async_playwright
from rt import *
from a2_scope_writes import child_fields, contact_fields, health_fields, st, U, CA
xss = '<img src=x onerror=alert(1)><script>alert(2)</script>"\'><svg/onload=alert(3)>'
def kid_of(r):
    m = re.search(r"/center/children/([0-9a-f-]{36})", r.get("redirect") or ""); return m.group(1) if m else None
async def main():
    async with async_playwright() as p:
        b = await browser(p)
        mgr = await login(b, U["mgr"]["email"], U["mgr"]["pw"], "/center")
        r = await call(mgr, "addChild", child_fields(CA, "XSS" + xss[:100], "", notes=xss, g_full_name="G" + xss[:100], g_relation="R" + xss[:30],
                       national_id="١٠٢٣٤٥٦٧٨٩", g_phone="٠٥٥١٢٣٤٥٦٧"), path="/center/children")
        x = kid_of(r); print("xss child", x, summarize(r, 80) if not x else "")
        g = sql(f"SELECT id FROM center_child_contacts WHERE child_id='{x}' AND is_primary")
        r = await call(mgr, "saveHealth", health_fields(CA, x, g, alerts=xss[:190], allergies=xss + "\n\n\n\nline2"), f"/center/children/{x}"); print("health", summarize(r, 60))
        await call(mgr, "bracelet", [("center_id", CA), ("child_id", x), ("op", "issue")], f"/center/children/{x}", False)
        await call(mgr, "bracelet", [("center_id", CA), ("child_id", x), ("op", "revoke"), ("reason", xss[:150])], f"/center/children/{x}", False)
        await call(mgr, "bracelet", [("center_id", CA), ("child_id", x), ("op", "issue")], f"/center/children/{x}", False)
        dialogs = []
        mgr.on("dialog", lambda d: (dialogs.append(d.message), asyncio.ensure_future(d.dismiss())))
        for path in [f"/center/children/{x}", "/center/children", f"/center/children/print?ids={x}"]:
            await mgr.goto(BASE + path); await mgr.wait_for_timeout(700)
            for s in await mgr.locator("summary").all():
                try: await s.click()
                except Exception: pass
            html = await mgr.content()
            print(f"{path[:40]:40} raw-tag={'<img src=x' in html or '<script>alert' in html} escaped={'&lt;img' in html}")
        print("dialogs:", dialogs)
        print("allergies stored blank lines collapsed:", "\n\n\n" not in (await mgr.content()))
        await b.close()
asyncio.run(main())
