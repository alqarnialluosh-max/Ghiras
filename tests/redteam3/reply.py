import asyncio, re
from common import *
async def reply(b, tok, kind, text, ip="1.1.1.1"):
    """Submit the real guardian form, rewriting the kind/text fields and X-Real-IP in flight."""
    ctx = await b.new_context(); g = await ctx.new_page()
    out = {}
    async def h(route):
        rq = route.request
        if rq.method == "POST":
            body = rq.post_data
            body = re.sub(r'(name="_1_kind"\r\n\r\n)[^\r]*', lambda m: m.group(1) + kind, body)
            body = re.sub(r'(name="_1_text"\r\n\r\n)[^\r]*', lambda m: m.group(1) + text.replace("\\", "\\\\"), body)
            await route.continue_(post_data=body.encode(), headers={**rq.headers, "x-real-ip": ip}); return
        await route.continue_(headers={**rq.headers, "x-real-ip": ip})
    await g.route("**/absence/**", h)
    await g.goto(f"{BASE}/absence/{tok}"); await g.wait_for_load_state("networkidle")
    if await g.locator("label", has_text="مرض").count() == 0:
        t = await g.locator("main").inner_text(); await ctx.close(); return "PAGE:" + t[-120:]
    async with g.expect_response(lambda r: r.request.method == "POST") as resp:
        await g.locator("label", has_text="مرض").click(); await g.click("button:has-text('إرسال')")
    r = await resp.value
    try: txt = result(await r.text())[:200]
    except Exception as e: txt = str(e)
    await ctx.close(); return f"{r.status} {txt}"
