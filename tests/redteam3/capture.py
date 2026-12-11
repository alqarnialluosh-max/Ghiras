import asyncio, sys
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
from playwright.async_api import async_playwright
st = load()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        g = await (await b.new_context()).new_page()
        async def h(route):
            rq = route.request
            if rq.method == "POST": print(rq.headers); import re; print(re.findall(r"name=\"([^\"]*)\"", rq.post_data)); await route.abort(); return
            await route.continue_()
        await g.route("**/absence/**", h)
        await g.goto(f"{BASE}/absence/{st['k4ntok']}"); await g.wait_for_load_state("networkidle"); await asyncio.sleep(2)
        print(await g.locator("main").inner_text())
        await g.locator("label", has_text="مرض").click(); await g.fill("#r-text", "abc")
        await g.click("button:has-text('إرسال')"); await asyncio.sleep(2)
        await b.close()
asyncio.run(main())
