import asyncio, re
from playwright.async_api import async_playwright
B='http://localhost:4173'; res=[]
def ok(n,c,e=''): res.append((n,bool(c),e))
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--no-sandbox'])
    for w,tag,theme in [(390,'ph','light'),(1280,'dk','dark')]:
      ctx=await b.new_context(viewport={'width':w,'height':844},device_scale_factor=2,color_scheme=theme); pg=await ctx.new_page(); errs=[]
      pg.on('pageerror',lambda e: errs.append(str(e)))
      await pg.goto(B+'/sign-in'); await pg.evaluate(f"localStorage.setItem('rbr_theme','{theme}')")
      await pg.get_by_role('button',name='Continue with email').click(); await pg.wait_for_url('**/sign-in/email')
      await pg.get_by_label('Email address').fill(f'newdoc{tag}@gmail.com'); await pg.get_by_role('button',name='Send code').click()
      await pg.wait_for_url('**/sign-in/code'); await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/sign-in/setup')
      await pg.get_by_label('First name').fill('Tola'); await pg.get_by_label('Last name').fill('Bello'); await pg.locator('input[type=checkbox]').check()
      await pg.get_by_role('button',name='Create account').click(); await pg.wait_for_url('**/welcome**',timeout=8000); await pg.wait_for_timeout(900)
      t=await pg.locator('body').inner_text()
      ok(f'{tag} welcome is a message, not a form', 'Dr Tola' in t and await pg.locator('input').count()==0, t[:120])
      await pg.screenshot(path=f'e2e/out/p9-{tag}-welcome.png', full_page=True)
      await pg.get_by_role('button',name=re.compile('get started')).click(); await pg.wait_for_timeout(350)
      ok(f'{tag} rolling ResQ mark between welcome and home', await pg.locator('.welcome-go .rq-loader-mark').count()==1 and 'Setting up your space' in await pg.locator('body').inner_text())
      await pg.screenshot(path=f'e2e/out/p9-{tag}-go.png')
      await pg.wait_for_url('**/home'); await pg.wait_for_timeout(800)
      ok(f'{tag} lands on home', '/home' in pg.url)
      await pg.evaluate("(p)=>{history.pushState({usr:null,key:'t'+Date.now(),idx:999},'',p);dispatchEvent(new PopStateEvent('popstate',{state:history.state}))}", '/payments'); await pg.wait_for_timeout(1200)
      t=await pg.locator('.pay-stats').inner_text()
      ok(f'{tag} payments cards show ₦0', t.count('₦0')==2 and 'Price pending' not in t, t)
      await pg.screenshot(path=f'e2e/out/p9-{tag}-pay.png')
      await pg.reload(); await pg.wait_for_timeout(1500); ok(f'{tag} not sent back to welcome', '/welcome' not in pg.url, pg.url)
      await pg.evaluate("(p)=>{history.pushState({usr:null,key:'t'+Date.now(),idx:999},'',p);dispatchEvent(new PopStateEvent('popstate',{state:history.state}))}", '/settings'); await pg.wait_for_timeout(900)
      await pg.get_by_role('button',name='Sign out').last.click(); await pg.wait_for_timeout(1500)
      t=await pg.locator('body').inner_text()
      ok(f'{tag} no "signed out" message', 'signed out' not in t.lower(), pg.url)
      ok(f'{tag} no errors', not errs, errs[:2]); await ctx.close()
    # earnings with zero (fresh example account earnings has values; check formatting path on payments only)
    await b.close()
  for n,c,e in res: print('PASS' if c else 'FAIL', n, '' if c else e)
asyncio.run(main())
