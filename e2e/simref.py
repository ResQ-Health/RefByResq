import asyncio, re
from playwright.async_api import async_playwright
B='http://localhost:4180'; res=[]
def ok(n,c,e=''): res.append((n,bool(c),e))
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--no-sandbox'])
    pg=await (await b.new_context(viewport={'width':390,'height':844})).new_page(); miss=[]; errs=[]
    pg.on('console',lambda m: miss.append(m.text) if '[sim-live]' in m.text else None)
    pg.on('pageerror',lambda e: errs.append(str(e)))
    await pg.goto(B+'/sign-in'); await pg.locator('#phone').fill('0803 000 0000'); await pg.get_by_role('button',name='Continue',exact=True).click()
    await pg.wait_for_url('**/sign-in/code'); await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/home')
    await pg.goto(B+'/refer'); await pg.wait_for_url('**/patient'); await pg.wait_for_timeout(500)
    await pg.get_by_role('button', name='Next: Request').click(); await pg.wait_for_timeout(300)
    t=await pg.locator('body').inner_text()
    ok('live: email required on patient step', 'email' in t.lower() and 'Enter' in t)
    await pg.get_by_label('First name').fill('Grace'); await pg.get_by_label('Last name').fill('Okon')
    await pg.get_by_role('button', name='Female').click()
    await pg.get_by_label('Day').fill('10'); await pg.get_by_label('Month').fill('04'); await pg.get_by_label('Year').fill('1992')
    await pg.locator('input[type=tel]').fill('0810 222 3344')
    em=pg.get_by_label(re.compile('^Email'))
    if await em.count(): await em.first.fill('grace.okon@gmail.com')
    await pg.get_by_role('button', name='Next: Request').click(); await pg.wait_for_url('**/request')
    ok('live: one scan only', await pg.get_by_role('button', name='Add another scan').count()==0)
    await pg.locator('.scan-card').first.locator('.select-btn').first.click(); await pg.wait_for_timeout(250); await pg.locator('dialog[open]').get_by_role('option', name='X-Ray', exact=True).click(); await pg.wait_for_timeout(250)
    await pg.get_by_role('button', name='Choose').click(); await pg.wait_for_timeout(300)
    await pg.locator('dialog[open]').get_by_label('Search body parts').fill('chest'); await pg.locator('dialog[open]').get_by_role('option', name='Chest', exact=True).click()
    await pg.get_by_label('Reason for the scan').fill('Cough for 6 weeks with weight loss and night sweats.')
    for _ in range(3):
      if '/review' in pg.url: break
      await pg.get_by_role('button', name=re.compile('^Next')).click(); await pg.wait_for_timeout(700)
    ok('live: centre step skipped, at review', '/review' in pg.url, pg.url)
    if await pg.locator('.check-card input').count(): await pg.locator('.check-card input').first.check()
    await pg.get_by_role('button', name='Send referral').click(); await pg.wait_for_url('**/sent', timeout=8000)
    ok('live: referral sent', '/sent' in pg.url)
    await pg.get_by_role('link', name='View referral').click(); await pg.wait_for_timeout(1200)
    ok('live: referral page shows patient', 'Grace Okon' in await pg.locator('body').inner_text())
    await pg.screenshot(path='e2e/out/simref-detail.png', full_page=True)
    ok('live: no calls to missing endpoints', not miss, miss[:4]); ok('no errors', not errs, errs[:2])
    await b.close()
  for n,c,e in res: print('PASS' if c else 'FAIL', n, '' if c else e)
asyncio.run(main())
