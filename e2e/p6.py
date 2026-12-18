import asyncio, re, sys, json
from playwright.async_api import async_playwright
B='http://localhost:4173'
res=[]
def ok(n,c,e=''): res.append((n,bool(c),e))
async def nav(pg, path):
    await pg.evaluate("(p)=>{history.pushState({usr:null,key:'t'+Date.now(),idx:999},'',p);dispatchEvent(new PopStateEvent('popstate',{state:history.state}))}", path)
    await pg.wait_for_timeout(700)
async def text(pg): return await pg.locator('body').inner_text()
async def main(theme, w, tag):
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':w,'height':844}, device_scale_factor=2, color_scheme=theme)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append('C '+m.text) if m.type=='error' else None)
        async def shot(n, full=True):
            await pg.wait_for_timeout(350); await pg.screenshot(path=f'e2e/out/f6-{tag}-{n}.png', full_page=full)
        await pg.goto(B+'/sign-in'); await pg.evaluate(f"localStorage.setItem('rbr_theme','{theme}')")
        await pg.locator('#phone').fill('0803 000 0000'); await pg.get_by_role('button', name='Continue', exact=True).click()
        await pg.wait_for_url('**/sign-in/code'); await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/home'); await pg.wait_for_timeout(600)
        await nav(pg, '/settings'); await shot('1settings')
        t=await text(pg); ok('settings hub', all(x in t for x in ['Devices','Phone','Email','Password','Notification settings'])); ok('no Your data', 'Your data' not in t)
        # devices
        await nav(pg, '/settings/devices'); await shot('2devices')
        await pg.get_by_role('button', name='Sign out', exact=True).first.click(); await pg.wait_for_timeout(300)
        await pg.locator('dialog[open]').get_by_role('button', name='Sign out').click(); await pg.wait_for_timeout(900)
        ok('one device signed out', 'Signed out of Chrome on Android' in await text(pg))
        await pg.get_by_role('button', name='Sign out of all other devices').click(); await pg.wait_for_timeout(300)
        await pg.locator('dialog[open]').get_by_role('button', name='Sign out').click(); await pg.wait_for_timeout(900)
        ok('all others signed out', 'Only this device is signed in' in await text(pg))
        # email change
        await nav(pg, '/settings/email')
        await pg.get_by_label('New email').fill('taken@example.com'); await pg.get_by_role('button', name='Send code').click(); await pg.wait_for_timeout(700)
        ok('taken email refused', 'Another account already uses that' in await text(pg))
        await pg.get_by_label('New email').fill('adaeze.new@example.com'); await pg.get_by_role('button', name='Send code').click(); await pg.wait_for_timeout(700)
        await pg.get_by_label('6-digit code').fill('111111'); await pg.get_by_role('button', name='Confirm').click(); await pg.wait_for_timeout(700)
        ok('wrong code shows tries left', 'tries left' in await text(pg))
        await shot('3code')
        await pg.get_by_label('6-digit code').fill('123456'); await pg.get_by_role('button', name='Confirm').click(); await pg.wait_for_timeout(900)
        ok('email changed', '/settings' in pg.url and 'adaeze.new@example.com' in await text(pg), pg.url)
        # phone invalid
        await nav(pg, '/settings/phone'); await pg.locator('#new-phone').fill('0803'); await pg.get_by_role('button', name='Send code').click(); await pg.wait_for_timeout(300)
        ok('short phone refused', 'too short' in await text(pg))
        # password: change
        await nav(pg, '/settings/password'); await pg.wait_for_timeout(500)
        ok('change asks current', 'Change password' in await text(pg))
        await pg.locator('input[autocomplete=current-password]').fill('nope'); await pg.get_by_label('New password', exact=True).fill('NewPassw0rd!'); await pg.get_by_label('Confirm password', exact=True).fill('NewPassw0rd!')
        await pg.get_by_role('button', name='Change password').click(); await pg.wait_for_timeout(700)
        ok('wrong current password', 'current password is not right' in await text(pg))
        await pg.locator('input[autocomplete=current-password]').fill('Passw0rd!'); await pg.get_by_role('button', name='Change password').click(); await pg.wait_for_timeout(800)
        ok('password changed', 'Password changed' in await text(pg))
        # password: reset in app
        await nav(pg, '/settings/password'); await pg.wait_for_timeout(500)
        await pg.get_by_role('button', name='Forgot your current password?').click(); await pg.wait_for_timeout(300)
        ok('reset: no channel choice, goes to phone and email', await pg.get_by_role('radio').count() == 0 and 'phone number and email' in await text(pg))
        await shot('3reset')
        await pg.get_by_role('button', name='Send code').click(); await pg.wait_for_timeout(700)
        await pg.get_by_label('6-digit code').fill('123456'); await pg.get_by_role('button', name='Continue').click(); await pg.wait_for_timeout(700)
        await pg.get_by_label('New password', exact=True).fill('Brand9NewPw!'); await pg.get_by_label('Confirm password', exact=True).fill('Brand9NewPw!')
        await pg.get_by_role('button', name='Save new password').click(); await pg.wait_for_timeout(900)
        ok('password reset in app, still signed in', 'Password reset' in await text(pg) and '/settings' in pg.url, pg.url)
        # quiet hours gone
        await nav(pg, '/settings/notifications'); ok('no quiet hours', 'Quiet hours' not in await text(pg))
        await nav(pg, '/settings/privacy'); ok('privacy page gone', 'Page not found' in await text(pg) or 'Download your data' not in await text(pg))
        # support
        await nav(pg, '/support'); await pg.get_by_label('Search answers').fill('declined'); await pg.wait_for_timeout(300)
        ok('faq search', 'A centre declined or moved the booking.' in await text(pg) and 'How does my patient book' not in await text(pg))
        await shot('5support')
        await nav(pg, '/referrals/REF-EX-0004'); await pg.get_by_role('link', name='Get help with this referral').click(); await pg.wait_for_timeout(700)
        ok('ticket prefilled with referral', await pg.locator('#t-ref').input_value() == 'REF-EX-0004')
        await pg.get_by_role('button', name='Send').click(); await pg.wait_for_timeout(300)
        ok('ticket needs title and message', 'Give it a short title' in await text(pg))
        await pg.get_by_label('Title').fill('Booking did not reach the centre'); await pg.locator('#t-msg').fill('Patient says the centre has no record of the booking.')
        await shot('6ticket')
        await pg.get_by_role('button', name='Send').click(); await pg.wait_for_timeout(1000)
        ok('ticket sent and listed', '/support' in pg.url and 'Booking did not reach the centre' in await text(pg))
        # telemetry: wait for flush
        await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        await pg.wait_for_timeout(11000)
        tel = await pg.evaluate("JSON.stringify(globalThis.__rbrTelemetry||[])")
        ok('usage events sent', '"name":"support_ticket"' in tel and '"name":"signed_in"' in tel, tel[:200])
        ok('no patient data in monitoring', not re.search(r'Halima|REF-EX|0803|example\.com|Femi', tel), re.findall(r'Halima|REF-EX|0803|example\.com|Femi', tel)[:3])
        ok('no page errors', not errs, errs[:3])
        await b.close()
    for n,c,e in res: print('PASS' if c else 'FAIL', n, '' if c else e)
t=sys.argv[1] if len(sys.argv)>1 else 'light'; w=int(sys.argv[2]) if len(sys.argv)>2 else 390
asyncio.run(main(t,w,f'{t[0]}{w}'))
