from playwright.sync_api import sync_playwright
from http.server import ThreadingHTTPServer
from threading import Thread
from preview import Handler
from pathlib import Path
server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader'])
 page=browser.new_page(viewport={'width':1600,'height':900},device_scale_factor=1.5)
 page.route('https://raw.githubusercontent.com/**',lambda route:route.abort())
 page.on('pageerror',lambda err:print('PAGE_ERROR',str(err)[:500],flush=True))
 page.goto(f'http://127.0.0.1:{server.server_port}/qihui-web/',wait_until='domcontentloaded')
 page.get_by_text('选择合约',exact=True).wait_for(timeout=10000)
 for q in ['v2705','SR705','SH703','jm2705','m2705']:
  page.locator('#query').fill(q)
  page.locator('#results button').first.click(timeout=10000)
  page.locator('#favorite-star').click(timeout=10000)
 page.locator('#favorite-list .favorite-contract').first.click(timeout=10000)
 page.locator('#main-indicator').select_option('vzt')
 page.get_by_text('行情已连接',exact=True).wait_for(timeout=30000)
 frame=page.frames[-1]
 try:
  frame.wait_for_function("typeof chart!=='undefined' && chart && chart.inspect().indicators.some(i=>i.id==='vzt') && chart.inspect().indicators.some(i=>i.id==='macd')",timeout=30000)
 except Exception as e:print('RENDER_WAIT',str(e)[:250],flush=True)
 page.wait_for_timeout(2000)
 print('status',page.locator('#connection').inner_text(), 'notice',page.locator('#notice').inner_text(),flush=True)
 print('indicator',page.locator('#main-indicator').input_value(),flush=True)
 page.screenshot(path='Qihui-r10-real-preview.png')
 print('captured',Path('Qihui-r10-real-preview.png').stat().st_size,flush=True)
 browser.close()
server.shutdown()
