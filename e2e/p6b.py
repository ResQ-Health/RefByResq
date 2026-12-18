import re
import asyncio, re
from playwright.async_api import async_playwright
B='http://localhost:4173'
res=[]
def ok(n,c,e=''): res.append((n,bool(c),e))
async def nav(pg, path):
    await pg.evaluate("(p)=>{history.pushState({usr:null,key:'t'+Date.now(),idx:999},'',p);dispatchEvent(new PopStateEvent('popstate',{state:history.state}))}", path)
    await pg.wait_for_timeout(700)
async def text(pg): return await pg.locator('body').inner_text()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':390,'height':844}); pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(B+'/sign-in'); await pg.locator('#phone').fill('0803 000 0000'); await pg.get_by_role('button', name='Continue', exact=True).click()
        await pg.wait_for_url('**/sign-in/code'); await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/home')
        # first-use guide in empty scenario
        await pg.evaluate("localStorage.setItem('rbr_mock_scenario','empty')"); await nav(pg,'/settings'); await pg.evaluate("location.reload()"); await pg.wait_for_timeout(1500)
        await nav(pg,'/home'); t=await text(pg); ok('first-use guide', 'How it works' in t and 'Before your first referral' in t, t[:200])
        await pg.screenshot(path='e2e/out/f6-guide.png', full_page=True)
        await pg.evaluate("localStorage.setItem('rbr_mock_scenario','normal')"); await pg.evaluate("location.reload()"); await pg.wait_for_timeout(1500)
        # keyboard-only patient step
        await nav(pg,'/refer'); await pg.wait_for_url('**/patient'); await pg.wait_for_timeout(500)
        seen=[]
        for _ in range(14):
            await pg.keyboard.press('Tab')
            seen.append(await pg.evaluate("(document.activeElement.getAttribute('aria-label')||document.activeElement.labels?.[0]?.innerText||document.activeElement.innerText||'').trim().slice(0,30)"))
        ok('keyboard reaches every patient field', all(any(x.startswith(k) for x in seen) for k in ['Choose someone','First name','Last name','Female','Day','Month','Year','Country code','Phone','Email','Address']), seen)
        await pg.keyboard.press('Shift+Tab')
        vis = await pg.evaluate("document.activeElement.tagName + '.' + document.activeElement.className + ' ' + getComputedStyle(document.activeElement).outlineStyle + '|' + getComputedStyle(document.activeElement).boxShadow + ' ' + (document.activeElement.matches(':focus-visible'))")
        ok('focus is visible', 'none|none' not in vis, vis); print(seen)
        await pg.get_by_label('First name').focus(); await pg.keyboard.type('Halima'); await pg.get_by_label('Last name').focus(); await pg.keyboard.type('Bello')
        await pg.keyboard.press('Tab'); await pg.keyboard.press('Space')  # Female
        await pg.get_by_label('Day').fill('12'); await pg.get_by_label('Month').fill('01'); await pg.get_by_label('Year').fill('1968')
        await pg.locator('input[type=tel]').focus(); await pg.keyboard.type('0803 000 0014'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(500)
        ok('Enter continues from the keyboard', pg.url.endswith('/request'), pg.url)
        # body parts for mammogram
        await pg.locator('.scan-card').first.locator('.select-btn').first.click(); await pg.wait_for_timeout(250); await pg.locator('dialog[open]').get_by_role('option', name='Mammography', exact=True).click(); await pg.wait_for_timeout(250); await pg.get_by_role('button', name='Choose').click(); await pg.wait_for_timeout(300)
        opts = await pg.locator('dialog[open] .pick-check b').all_inner_texts()
        ok('mammogram shows breast only', [o.strip() for o in opts]==['Breast'] and await pg.locator('dialog[open]').get_by_role('button', name='Show all body parts').count()==1, opts)
        await pg.keyboard.press('Escape')
        # repeat warning: CT chest without contrast for Halima
        await pg.locator('.scan-card').first.locator('.select-btn').first.click(); await pg.wait_for_timeout(250); await pg.locator('dialog[open]').get_by_role('option', name='CT Scan (Computed Tomography)', exact=True).click(); await pg.wait_for_timeout(250); await pg.get_by_role('button', name='Choose').click(); await pg.locator('dialog[open]').get_by_text('Chest', exact=True).click(); await pg.locator('dialog[open]').get_by_role('button', name=re.compile('^Done')).click()
        await pg.get_by_role('button', name='Without', exact=True).click()
        await pg.get_by_label('Reason for the scan').fill('Persistent cough and weight loss.')
        rows = pg.locator('.q-row'); await pg.wait_for_timeout(300)
        for i in range(await rows.count()): await rows.nth(i).get_by_role('button', name='No', exact=True).click()
        await pg.get_by_role('button', name='Next: Booking').click(); await pg.wait_for_url('**/centre'); await pg.get_by_role('button', name=re.compile('^Next')).click(); await pg.wait_for_url('**/review'); await pg.wait_for_timeout(500)
        ok('repeat warning on review', 'Check this is not a repeat' in await text(pg))
        await pg.screenshot(path='e2e/out/f6-repeat.png')
        ok('no page errors', not errs, errs[:3])
        await b.close()
    for n,c,e in res: print('PASS' if c else 'FAIL', n, '' if c else e)
asyncio.run(main())
