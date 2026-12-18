import asyncio
from playwright.async_api import async_playwright
B='http://localhost:4173'
async def codein(page):
    await page.locator('#phone').fill('0803 000 0000')
    await page.get_by_role('button', name='Continue', exact=True).click(); await page.wait_for_url('**/sign-in/code')
    await page.get_by_label('6-digit code').fill('123456')
async def signin(page, path='/home'):
    await page.goto(B+'/sign-in?next='+path)
    await codein(page)
    await page.wait_for_url(lambda u: '/sign-in' not in u, timeout=15000)
    await page.wait_for_timeout(300)
async def main():
    out=[]
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--no-sandbox'])
        phone = dict(viewport={'width':390,'height':844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        # 1 open redirect
        ctx = await b.new_context(**phone); pg = await ctx.new_page()
        await pg.goto(B+'/sign-in?next=%2F%2Fevil.example%2Fx')
        await codein(pg); await pg.wait_for_url(lambda u: '/sign-in' not in u, timeout=15000); await pg.wait_for_timeout(300)
        out.append(f'1 open redirect -> {pg.url}')
        # 2 deep link while signed out, then back after sign-in
        await ctx.clear_cookies(); await pg.evaluate('localStorage.clear()')
        await pg.goto(B+'/settings'); await pg.wait_for_timeout(500)
        out.append(f'2 signed-out deep link -> {pg.url.replace(B,"")}')
        await codein(pg); await pg.wait_for_url(lambda u: '/sign-in' not in u, timeout=15000); await pg.wait_for_timeout(300)
        out.append(f'  after sign-in -> {pg.url.replace(B,"")}')
        # 3 offline scenario: banner
        await pg.evaluate("localStorage.setItem('rbr_mock_scenario','offline')")
        await pg.reload(); await pg.wait_for_timeout(2500)
        await pg.locator('.system-banners').wait_for(timeout=10000); txt = await pg.locator('.system-banners').inner_text()
        out.append(f'3 offline -> banners: {txt.strip()!r}')
        await pg.screenshot(path='e2e/out/e-offline.png')
        # 4 session expired: server 401 -> signed out with reason
        await pg.evaluate("localStorage.setItem('rbr_mock_scenario','session-expired')")
        await pg.reload(); await pg.wait_for_timeout(1500)
        out.append(f'4 401 -> {pg.url.replace(B,"")}; token left: {await pg.evaluate("localStorage.getItem(\'resq_token\')")}')
        await pg.screenshot(path='e2e/out/e-expired.png')
        await pg.evaluate("localStorage.setItem('rbr_mock_scenario','normal')")
        # 5 sign-out wipes PHI keys, keeps theme
        await signin(pg)
        await pg.evaluate("localStorage.setItem('resq_referral_drafts_x','[1]'); localStorage.setItem('rbr_theme','dark')")
        await pg.goto(B+'/more'); await pg.get_by_role('button', name='Sign out').click(); await pg.wait_for_timeout(400)
        keys = await pg.evaluate('Object.keys(localStorage)')
        out.append(f'5 sign out -> {pg.url.replace(B,"")}; keys left: {keys}')
        await pg.wait_for_timeout(1200); keys = await pg.evaluate('Object.keys(localStorage)')
        out.append(f'   after the session check settles, signed out and no patient or profile data left: {"/sign-in" in pg.url and not any(k.startswith("resq_") for k in keys)}')
        # 6 expired token in storage on start
        await pg.evaluate("""() => { const b=o=>btoa(JSON.stringify(o)).replace(/=+$/,''); localStorage.setItem('resq_token', b({a:1})+'.'+b({exp: Math.floor(Date.now()/1000)-10})+'.s'); localStorage.setItem('resq_user', JSON.stringify({id:'1',email:'a@b.c'})); }""")
        await pg.goto(B+'/home'); await pg.wait_for_timeout(800)
        out.append(f'6 expired token on start -> {pg.url.replace(B,"")}')
        # 7 handoff with bad code: code removed from URL, friendly error
        await pg.goto(B+'/auth/handoff?code=bad'); await pg.wait_for_timeout(1500)
        out.append(f'7 bad handoff -> url {pg.url.replace(B,"")}; text: {(await pg.locator("h2").first.inner_text())!r}')
        # 8 not found
        await signin(pg)
        await pg.goto(B+'/nope'); await pg.wait_for_timeout(500)
        out.append(f'8 404 -> {(await pg.locator("h2").first.inner_text())!r}')
        # 9 old dashboard link
        await pg.goto(B+'/clinician/dashboard/reports/'); await pg.wait_for_timeout(500)
        out.append(f'9 legacy link -> {pg.url.replace(B,"")}')
        await ctx.close()
        # 10 idle lock with a fake clock
        ctx = await b.new_context(**phone); pg = await ctx.new_page()
        await pg.clock.install()
        await signin(pg)
        await pg.clock.fast_forward('16:00')
        await pg.wait_for_timeout(300)
        locked = await pg.get_by_role('dialog', name='Still there?').count()
        blurred = await pg.locator('main.privacy-blur').count()
        out.append(f'10 idle 16 min -> lock shown: {locked==1}, content blurred: {blurred==1}')
        await pg.screenshot(path='e2e/out/e-lock.png')
        await pg.get_by_role('button', name='Continue as Dr Nwosu').click(); await pg.wait_for_timeout(300)
        out.append(f'   continue -> lock gone: {await pg.get_by_role("dialog", name="Still there?").count()==0}')
        await ctx.close()
        # 11 iOS install guide
        ctx = await b.new_context(**phone, user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'); pg = await ctx.new_page()
        await signin(pg)
        await pg.get_by_role('button', name='How to install').click(); await pg.wait_for_timeout(500)
        out.append(f'11 iOS install guide open: {await pg.get_by_role("dialog", name="Add to your Home Screen").count()==1}')
        await pg.screenshot(path='e2e/out/e-ios.png')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
        out.append(f'   Esc closes: {await pg.locator("dialog[open]").count()==0}')
        # 12 keyboard hides tab bar: focus a field (select on settings)
        await pg.goto(B+'/settings'); await pg.wait_for_timeout(500)
        await pg.locator('#scenario').focus(); await pg.wait_for_timeout(300)
        out.append(f'12 field focused -> tab bar hidden: {await pg.locator(".shell.kb-open").count()==1}')
        await ctx.close(); await b.close()
    print('\n'.join(out))
asyncio.run(main())
