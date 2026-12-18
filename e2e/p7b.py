import asyncio, re
from playwright.async_api import async_playwright
B='http://localhost:4173'
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--no-sandbox'])
    for w,h,tag in [(390,844,'ph'),(1440,900,'dk')]:
      ctx=await b.new_context(viewport={'width':w,'height':h}); pg=await ctx.new_page(); errs=[]
      pg.on('pageerror',lambda e: errs.append(str(e)))
      await pg.goto(B+'/sign-in'); await pg.locator('#phone').fill('0803 000 0000')
      await pg.get_by_role('button',name='Continue',exact=True).click(); await pg.wait_for_url('**/sign-in/code')
      await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_timeout(1500)
      for path in ['/profile','/profile/edit','/payments?tab=earnings','/settings/password','/profile/licence','/settings/phone']:
        await pg.goto(B+path); await pg.wait_for_timeout(1400)
        await pg.screenshot(path=f'e2e/out/b7-{tag}{path.replace("/","_")}.png')
      # photo upload
      await pg.goto(B+'/profile'); await pg.wait_for_timeout(1000)
      await pg.get_by_role('button',name='Add a profile photo').click(); await pg.wait_for_timeout(300)
      await pg.locator('input[type=file]').set_input_files('e2e/out/a7-ph.png'); await pg.wait_for_timeout(800)
      await pg.screenshot(path=f'e2e/out/b7-{tag}-photo.png')
      await pg.get_by_role('button',name='Use this photo').click(); await pg.wait_for_timeout(1200)
      await pg.screenshot(path=f'e2e/out/b7-{tag}-photo2.png')
      # bank flow
      await pg.goto(B+'/payments/bank'); await pg.wait_for_timeout(1200)
      await pg.get_by_role('button',name='Send code').click(); await pg.wait_for_timeout(300)
      await pg.locator('#bank-btn').click(); await pg.wait_for_timeout(800)
      await pg.get_by_role('option',name='Guaranty Trust Bank').click()
      await pg.get_by_label('Account number').fill('0123456789'); await pg.wait_for_timeout(1500)
      await pg.screenshot(path=f'e2e/out/b7-{tag}-bank1.png', full_page=True)
      await pg.get_by_role('button',name='Send code').click(); await pg.wait_for_timeout(1200)
      await pg.get_by_label('6-digit code').fill('111111'); await pg.get_by_role('button',name='Save bank account').click(); await pg.wait_for_timeout(1000)
      t=await pg.locator('body').inner_text(); print(tag,'wrong code msg', 'not right' in t)
      await pg.get_by_label('6-digit code').fill('123456'); await pg.get_by_role('button',name='Save bank account').click(); await pg.wait_for_timeout(2000)
      print(tag, 'after save', pg.url)
      await pg.screenshot(path=f'e2e/out/b7-{tag}-earn2.png')
      print(tag, errs[:3]); await ctx.close()
    await b.close()
asyncio.run(main())
