import asyncio, json, sys, collections
from playwright.async_api import async_playwright
B='http://localhost:4173'
AXE=open('./node_modules/axe-core/axe.min.js').read()
PAGES=['/welcome','/home','/referrals','/referrals?tab=drafts','/referrals/REF-EX-0004','/referrals/REF-EX-0007','/referrals/REF-EX-0004/print','/patients','/appointments','/payments','/results','/results/res_femi','/notifications','/settings','/settings/notifications','/settings/devices','/settings/phone','/settings/password','/support','/support/new','/profile','/profile/licence','/profile/signature','/more','/refer','/profile/edit','/payments?tab=earnings','/payments/bank','/centres/prov-northgate','/referrals/REF-EX-0004/print']
async def run(theme):
    out=collections.defaultdict(list)
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':390,'height':844}, color_scheme=theme)
        pg = await ctx.new_page()
        async def audit(name):
            await pg.wait_for_timeout(700)
            await pg.add_script_tag(content=AXE)
            r = await pg.evaluate("""async () => (await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] } })).violations.map(v => ({id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0,3).map(n => n.target.join(' ') + ' :: ' + (n.failureSummary||'').split('\\n')[1])}))""")
            for v in r: out[v['id']].append((name, v['impact'], v['help'], v['nodes']))
        await pg.goto(B+'/sign-in'); await pg.evaluate(f"localStorage.setItem('rbr_theme','{theme}')"); await pg.reload()
        await audit('/sign-in')
        await pg.locator('#phone').fill('0803 000 0000'); await pg.get_by_role('button', name='Continue', exact=True).click(); await pg.wait_for_url('**/sign-in/code')
        await audit('/sign-in/code')
        await pg.get_by_label('6-digit code').fill('123456'); await pg.wait_for_url('**/home')
        for path in PAGES:
            await pg.evaluate("(p)=>{history.pushState({usr:null,key:'t'+Date.now(),idx:999},'',p);dispatchEvent(new PopStateEvent('popstate',{state:history.state}))}", path)
            await audit(path)
        await b.close()
    print(f'== {theme}: {sum(len(v) for v in out.values())} page-level violations')
    for k,v in out.items():
        print(f'- {k} ({v[0][1]}): {v[0][2]} — on {len(v)} pages: {", ".join(x[0] for x in v[:6])}')
        for n in v[0][3]: print('     ', n[:220])
for t in sys.argv[1:] or ['light']: asyncio.run(run(t))
