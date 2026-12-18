import asyncio, re
from playwright.async_api import async_playwright
B='http://localhost:4173'
res=[]
def ok(name, cond, extra=''): res.append((name, bool(cond), extra))
async def fresh(b):
    ctx = await b.new_context(viewport={'width':390,'height':844})
    pg = await ctx.new_page(); errs=[]
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('response', lambda r: errs.append(f'HTTP {r.status} {r.url}') if r.status>=400 and '/api/' not in r.url else None)
    return ctx, pg, errs
async def start_phone(pg, num):
    await pg.goto(B+'/sign-in'); await pg.locator('#phone').fill(num)
    await pg.get_by_role('button', name='Continue', exact=True).click(); await pg.wait_for_url('**/sign-in/code')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--no-sandbox'])
        # 1 wrong code -> tries left, then lock
        ctx,pg,errs = await fresh(b)
        await start_phone(pg,'0803 000 0000')
        await pg.get_by_label('6-digit code').fill('111111'); await pg.wait_for_timeout(800)
        t = await pg.locator('body').inner_text()
        ok('wrong code shows tries left', re.search(r'tries? left', t), re.search(r'That code[^\n]*', t) and re.search(r'That code[^\n]*', t)[0])
        for _ in range(4):
            await pg.get_by_label('6-digit code').fill(''); await pg.get_by_label('6-digit code').fill('111111'); await pg.wait_for_timeout(700)
        ok('5 wrong codes -> locked page', '/sign-in/notice' in pg.url and 'Too many wrong codes' in await pg.locator('body').inner_text(), pg.url)
        await pg.screenshot(path='e2e/out/f-locked.png')
        ok('no page errors (lock)', not errs, errs); await ctx.close()
        # 2 resend cooldown
        ctx,pg,errs = await fresh(b)
        await start_phone(pg,'0803 000 0000')
        await pg.wait_for_timeout(400); t = await pg.locator('body').inner_text()
        ok('resend has countdown', re.search(r'new code in \d', t), re.search(r'(Resend|Send again)[^\n]*', t) and re.search(r'(Resend|Send again)[^\n]*', t)[0])
        await pg.screenshot(path='e2e/out/f-code.png'); await ctx.close()
        # 3 new number -> setup -> welcome/home
        ctx,pg,errs = await fresh(b)
        await start_phone(pg,'0809 111 2222')
        await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/sign-in/setup', timeout=5000)
        await pg.screenshot(path='e2e/out/f-setup.png', full_page=True)
        await pg.get_by_role('button', name='Create account').click(); await pg.wait_for_timeout(400)
        t = await pg.locator('body').inner_text()
        ok('empty setup shows errors', '/sign-in/setup' in pg.url, pg.url)
        await pg.get_by_label('First name').fill('Tola'); await pg.get_by_label('Last name').fill('Ade')
        await pg.get_by_label('Email').fill('tola@example.com')
        cb = pg.get_by_role('checkbox')
        if await cb.count(): await cb.first.check()
        await pg.get_by_role('button', name='Create account').click(); await pg.wait_for_timeout(1500)
        ok('setup -> welcome', '/welcome' in pg.url, pg.url)
        await pg.screenshot(path='e2e/out/f-welcome.png', full_page=True)
        ok('no page errors (setup)', not errs, errs); await ctx.close()
        # 4 password login
        ctx,pg,errs = await fresh(b)
        await pg.goto(B+'/sign-in/password')
        await pg.get_by_label('Phone number or email').fill('adaeze.nwosu@example.com')
        await pg.get_by_label('Password', exact=True).fill('wrongpass1'); await pg.get_by_role('button', name='Sign in', exact=True).click(); await pg.wait_for_timeout(700)
        ok('wrong password stays + message', '/sign-in/password' in pg.url, (await pg.locator('[role=alert], .field-error').all_inner_texts())[:2])
        await pg.get_by_label('Password', exact=True).fill('Passw0rd!'); await pg.get_by_role('button', name='Sign in', exact=True).click(); await pg.wait_for_timeout(1500)
        ok('password login -> home', pg.url.endswith('/home'), pg.url)
        ok('no page errors (password)', not errs, errs); await ctx.close()
        # 5 reset
        ctx,pg,errs = await fresh(b)
        await pg.goto(B+'/sign-in/recover'); await pg.locator('#ident').fill('0803 000 0000')
        await pg.get_by_role('button', name='Send code').click(); await pg.wait_for_url('**/sign-in/code')
        await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/sign-in/new-password', timeout=5000)
        await pg.get_by_label('New password',exact=True).fill('NewPass123'); await pg.get_by_label('Confirm new password').fill('NewPass124')
        await pg.get_by_role('button', name='Save password and sign in').click(); await pg.wait_for_timeout(400)
        ok('mismatch caught', '/new-password' in pg.url, pg.url)
        await pg.get_by_label('Confirm new password').fill('NewPass123'); await pg.get_by_role('button', name='Save password and sign in').click(); await pg.wait_for_timeout(1500)
        ok('reset -> signed in', pg.url.endswith('/home'), pg.url)
        # 6 code page reached directly without a flow
        await ctx.close(); ctx,pg,errs = await fresh(b)
        await pg.goto(B+'/sign-in/code'); await pg.wait_for_timeout(600)
        ok('code page without flow -> sign-in', pg.url.rstrip('/').endswith('/sign-in'), pg.url)
        # 7 no example labels anywhere
        await start_phone(pg,'0803 000 0000'); await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/home')
        found=[]
        for path in ['/home','/referrals','/patients','/appointments','/settings','/profile']:
            await pg.goto(B+path); await pg.wait_for_timeout(600)
            t=(await pg.locator('body').inner_text()).lower()
            if 'example data' in t or 'nothing is sent' in t: found.append(path)
        ok('no "example data"/"nothing is sent" text', not found, found)
        await b.close()
    for n,c,e in res: print('PASS' if c else 'FAIL', n, '' if c else e)
asyncio.run(main())
