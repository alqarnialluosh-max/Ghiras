import asyncio, sys
sys.path.insert(0, "/home/claude/ghiras/tests/redteam3")
from common import *
from playwright.async_api import async_playwright
st = load()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        rc = await login(b, st["RC"]["email"], st["RC"]["pw"])
        for k in ["k1", "k2", "k3", "k5"]: print(k, result((await call(rc, "manual", st[k]))[1])[:50])
        present = ["k1", "k2", "k3", "k5", "k8", "k10", "k12", "k14"]
        await rc.goto(f"{BASE}/center/attendance"); await rc.wait_for_load_state("networkidle")
        scan = rc.locator("#scan")
        for k in present:   # 8 present children scanned back-to-back, as a scanner types
            await scan.type(f"https://ghirasedu.site/k/{st[k+'tok']}", delay=0); await scan.press("Enter")
        await asyncio.sleep(6)
        cards = rc.get_by_role("region", name="تسليم الطفل")
        names = [ (await cards.nth(i).locator("p").first.inner_text()) for i in range(await cards.count())]
        print("pickup cards shown after 8 scans:", len(names), names)
        # 15 scans with no pause -> queue cap
        for i in range(15):
            await scan.fill(f"https://ghirasedu.site/k/{st['k1tok']}"); await scan.press("Enter")
        await asyncio.sleep(1)
        print("queue-cap alerts:", await rc.get_by_text("انتظري لحظة").count())
        await asyncio.sleep(6)
        cards = rc.get_by_role("region", name="تسليم الطفل")
        print("cards after k1 x15:", [ (await cards.nth(i).locator("p").first.inner_text()) for i in range(await cards.count())])
        # stale duplicate card: pick k1 in the top card, then click in another k1 card
        k1cards = cards.filter(has_text=f"طفل k1 {st['R']}")
        n = await k1cards.count(); print("k1 cards:", n)
        if n >= 2:
            await k1cards.nth(0).locator("button", has_text="ولي k1").click(); await asyncio.sleep(2)
            k1cards = rc.get_by_role("region", name="تسليم الطفل").filter(has_text=f"طفل k1 {st['R']}")
            print("k1 cards left after pickup:", await k1cards.count())
            if await k1cards.count():
                await k1cards.nth(0).locator("button", has_text="ولي k1").click(); await asyncio.sleep(2)
                print("stale card click ->", (await rc.locator("[role=alert]").all_inner_texts())[:2])
        await rc.screenshot(path="/tmp/rt3_station.png", full_page=True)
        await b.close()
asyncio.run(main())
