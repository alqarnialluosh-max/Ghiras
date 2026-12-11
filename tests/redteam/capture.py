"""Capture one real server-action request (owner adds a staff) to learn Next's wire format."""
import asyncio, random
from playwright.async_api import async_playwright
from rt import *

async def main():
    async with async_playwright() as p:
        b = await browser(p)
        a = await login(b, *ADMIN, "/admin")
        seen = []
        a.on("request", lambda r: seen.append(r) if r.method == "POST" else None)
        await a.goto(f"{BASE}/center/staff")
        box = a.locator("details", has_text="إضافة موظفة")
        if await box.get_attribute("open") is None:
            await box.locator("summary").click()
        R = random.randint(10000, 99999)
        await box.locator("#f-full_name").fill(f"ضحية الهوية {R}")
        await box.locator("#f-email").fill(f"rt_victim{R}@test.sa")
        await box.locator("input[name=staff_role][value=worker]").check()
        await box.locator("#f-job_title").fill("عاملة")
        await box.locator("#f-national_id").fill("1234567890")
        await box.locator("button:has-text('إضافة الموظفة')").click()
        await a.wait_for_timeout(2500)
        for r in seen:
            print(r.url, dict(r.headers))
            print((r.post_data or "")[:3000])
        print(await box.get_by_role("status").inner_text())
        await b.close()

asyncio.run(main())
