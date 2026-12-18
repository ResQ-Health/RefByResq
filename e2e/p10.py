import asyncio, re
from playwright.async_api import async_playwright
B='http://localhost:4173'; res=[]
def ok(n,c,e=''): res.append((n,bool(c),e))
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--no-sandbox'])
    ctx=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2); pg=await ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e: errs.append(str(e)))
    await pg.goto(B+'/sign-in'); await pg.locator('#phone').fill('0803 000 0000'); await pg.get_by_role('button',name='Continue',exact=True).click()
    await pg.wait_for_url('**/sign-in/code'); await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/home')
    async def nav(path): await pg.evaluate("(p)=>{history.pushState({usr:null,key:'t'+Date.now(),idx:999},'',p);dispatchEvent(new PopStateEvent('popstate',{state:history.state}))}", path)
    await nav('/refer'); await pg.wait_for_url('**/patient'); await pg.wait_for_timeout(500)
    await pg.get_by_label('Day').fill('20'); await pg.wait_for_timeout(200)
    ok('month list opens on focus', await pg.locator('.combo-list').count()==1 and await pg.locator('.combo-list li').count()==12)
    await pg.screenshot(path='e2e/out/p10-month.png')
    await pg.get_by_label('Month').fill('mar'); await pg.wait_for_timeout(150)
    ok('typing filters months', await pg.locator('.combo-list li').count()==1, await pg.locator('.combo-list li').all_inner_texts())
    await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(150)
    ok('picked month shows name, focus to year', await pg.get_by_label('Month').input_value()=='March' and await pg.evaluate("document.activeElement.placeholder")=='YYYY')
    await pg.get_by_label('Year').fill('198'); await pg.wait_for_timeout(150)
    ok('year list filters', await pg.locator('.combo-list li').count()==10)
    await pg.screenshot(path='e2e/out/p10-year.png')
    await pg.locator('.combo-list li', has_text='1985').click(); await pg.wait_for_timeout(150)
    ok('year picked', await pg.get_by_label('Year').input_value()=='1985')
    await pg.get_by_label('Month').fill('11'); await pg.wait_for_timeout(100)
    ok('typed number month still works', await pg.get_by_label('Month').input_value()=='11')
    # profile edit pen
    await nav('/profile'); await pg.wait_for_timeout(900)
    ok('edit uses pen icon', await pg.locator('a:has-text("Edit details") svg').count()==1)
    ok('no errors', not errs, errs[:2]); await ctx.close(); await b.close()
  for n,c,e in res: print('PASS' if c else 'FAIL', n, '' if c else e)
asyncio.run(main())
