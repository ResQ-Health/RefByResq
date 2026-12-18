import asyncio, re, json, sys
from playwright.async_api import async_playwright
B=sys.argv[1] if len(sys.argv)>1 else 'http://localhost:4180'
W=int(sys.argv[2]) if len(sys.argv)>2 else 390
ROUTES=['/home','/referrals','/referrals/REF-EX-0001','/referrals/REF-EX-0001/print','/referrals/REF-EX-0001/receipt','/refer','/patients','/appointments','/payments','/payments?tab=earnings','/payments/bank','/results','/notifications','/settings','/settings/notifications','/settings/devices','/settings/phone','/settings/email','/settings/password','/profile','/profile/edit','/profile/licence','/profile/signature','/support','/support/new','/more','/centres/prov-northgate','/earnings','/clinician/dashboard/overview','/nope-404']
async def main():
  out=[]
  async with async_playwright() as p:
    b=await p.chromium.launch(args=['--no-sandbox'])
    ctx=await b.new_context(viewport={'width':W,'height':844}); pg=await ctx.new_page()
    log=[]
    pg.on('console',lambda m: log.append(('console',m.type,m.text)))
    pg.on('pageerror',lambda e: log.append(('pageerror','',str(e)[:300])))
    await pg.goto(B+'/sign-in'); await pg.locator('#phone').fill('0803 000 0000'); await pg.get_by_role('button',name='Continue',exact=True).click()
    await pg.wait_for_url('**/sign-in/code'); await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url(re.compile(r'/(home|welcome)'),timeout=10000)
    first_ids=await pg.evaluate("()=>1")
    for r in ROUTES:
      log.clear()
      await pg.evaluate("(p)=>{history.pushState({usr:null,key:'t'+Date.now(),idx:999},'',p);dispatchEvent(new PopStateEvent('popstate',{state:history.state}))}", r)
      await pg.wait_for_timeout(1600)
      body=await pg.locator('body').inner_text()
      miss=sorted({t.split('404 ')[1] for k,ty,t in log if '[sim-live]' in t})
      errs=[t for k,ty,t in log if k=='pageerror' or (ty=='error' and 'Failed to load resource' not in t)]
      flags=[w for w in ['Something went wrong','could not load',"couldn't load",'Try again','arrives when','Page not found','undefined','NaN','[object'] if w in body]
      name=re.sub(r'[^a-z0-9]+','-',r.strip('/'))[:40] or 'root'
      await pg.screenshot(path=f'e2e/out/crawl/{W}-{name}.png',full_page=True)
      out.append({'route':r,'url':pg.url.replace(B,''),'missing':miss,'errors':errs[:3],'flags':flags,'h1':(await pg.locator('h1').first.inner_text() if await pg.locator('h1').count() else '')})
    await b.close()
  print(json.dumps(out,indent=1))
asyncio.run(main())
