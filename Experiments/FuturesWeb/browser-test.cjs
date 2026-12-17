// Test-only HTTP fixture. Real production browser assets and Web host; no live gateway.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_CORE);
const root=path.resolve(process.argv[2]);
const browserName=process.env.VELA_BROWSER||'chromium';
const artifacts=path.resolve(process.env.WEB_TEST_ARTIFACTS||'/tmp/qihui-web-test');
fs.mkdirSync(artifacts,{recursive:true});
const product={id:'DCE.p',name:'棕榈油',exchange:'DCE'};
const product2={id:'DCE.jm',name:'焦煤',exchange:'DCE'};
const symbols=['DCE.p2705','DCE.jm2705'];
const contracts=symbols.map((code,i)=>({code,month:'2705',last:8200+i*1000,settlement:8150+i*1000,opening:8170+i*1000,highest:8250+i*1000,lowest:8100+i*1000,priceTick:2,volumeMultiple:10}));
const periods=[300,900,1800,3600,86400];
const subscriptions=[];
const sockets=new Set();
const write=(res,payload)=>res.write('data: '+JSON.stringify(payload)+'\n\n');
function barsFor(symbol,period){
 const n=period===86400?145:1500,shift=symbol===symbols[0]?0:1000;
 return Array.from({length:n},(_,i)=>{
  const close=Math.round(8000+shift+i*.22+Math.sin(i/9)*42+Math.sin(i/43)*75),open=close+Math.round(Math.sin(i/3)*8);
  return {time:1700000000+i*period,open,high:Math.max(open,close)+8,low:Math.min(open,close)-8,close,volume:100+i%17};
 });
}
function json(res,data){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.pine':'text/plain; charset=utf-8'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/qihui-market/v1/catalog')return json(res,[product,product2]);
 if(url.pathname==='/qihui-market/v1/contracts')return json(res,contracts.filter(r=>r.code.startsWith(url.searchParams.get('product'))));
 if(url.pathname==='/qihui-market/v1/stream/quote'||url.pathname==='/qihui-market/v1/stream/klines'){
  const symbol=url.searchParams.get('symbol'),row=contracts.find(r=>r.code===symbol);
  if(!row){res.writeHead(400).end();return}
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});res.flushHeaders();
  sockets.add(res);res.on('close',()=>sockets.delete(res));
  if(url.pathname.endsWith('/quote')){write(res,row);return}
  const period=Number(url.searchParams.get('period'));
  const record={symbol,period,count:url.searchParams.get('count'),delta:url.searchParams.get('delta'),intraday:url.searchParams.get('intraday'),res,bars:barsFor(symbol,period)};
  subscriptions.push(record);write(res,{symbol,period,bars:record.bars});return;
 }
 if(!url.pathname.startsWith('/qihui-web/')){res.writeHead(404).end();return}
 const relative=url.pathname.slice('/qihui-web/'.length)||'index.html';
 const file=path.resolve(root,relative);
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return}
 res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});
 fs.createReadStream(file).pipe(res);
});
async function until(fn,label,ms=30000){
 const end=Date.now()+ms;
 while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,80))}
 throw Error(label);
}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await ({chromium,webkit})[browserName].launch({headless:true});
 let page;
 const errors=[];
 try{
  page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')console.log('BROWSER_CONSOLE',m.text())});
  await page.goto('http://127.0.0.1:'+server.address().port+'/qihui-web/');
  await page.getByText('选择合约',{exact:true}).waitFor();
  assert.deepEqual(await page.locator('nav button').evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.period))),periods);
  assert.equal(await page.locator('nav button[aria-pressed=true]').getAttribute('data-period'),'900');
  assert.equal(await page.locator('#quote').innerText().then(s=>/成交量/.test(s)),false);
  await page.locator('#query').fill('p2705');
  await page.locator('#results button').filter({hasText:'DCE.p2705'}).click();
  const frame=page.frames().find(f=>f.url().endsWith('/chart/index.html'));
  assert.ok(frame,'Real chart iframe missing');
  const ready=async(symbol,period)=>{
   const tf=period===86400?'1D':String(period/60);
   await until(()=>frame.evaluate(({symbol,tf})=>typeof chart!=='undefined'&&!!chart&&current?.symbol===symbol&&current?.timeframe===tf&&chart.market.timeframe===tf&&chart.inspect().indicators.some(i=>i.id==='brt'&&i.tables>0)&&chart.inspect().indicators.some(i=>i.id==='macd')&&chart.panes.list().length===2,{symbol,tf}),'Actual BRT/MACD render missing: '+symbol+' '+period,45000);
   const state=await frame.evaluate(()=>({count:current.bars.length,ids:chart.indicators().map(x=>x.id).sort(),panes:chart.panes.list().map(p=>p.heightWeight),range:chart.getVisibleRange(),last:current.bars.at(-1).close,theme:chart.renderer.getConfig().layout.background}));
   assert.equal(state.count,period===86400?145:1500);
   assert.deepEqual(state.ids,['brt','macd']);assert.equal(state.panes.length,2);
   assert.ok(state.range&&state.range.to>state.range.from);
   assert.equal(state.theme,'#151515');
   const last=subscriptions.at(-1);assert.equal(last.symbol,symbol);assert.equal(last.period,period);assert.equal(last.count,'1500');assert.equal(last.delta,'true');assert.equal(last.intraday,'false');
   console.log('WEB_ACTUAL_CHART',symbol,period,JSON.stringify(state));
  };
  await ready(symbols[0],900);
  // Observe real worker model on subsequent market changes; no fixture engine.
  await frame.evaluate(()=>{
   window.webModels=[];
   const original=VelaPinets.PineWorkerEngine.prototype.execute;
   VelaPinets.PineWorkerEngine.prototype.execute=function(req,handlers){
    return original.call(this,req,{...handlers,onModel(model){
     const series=model.series||[];
     window.webModels.push({titles:series.map(s=>s.title),finite:series.map(s=>[s.title,(s.points||[]).filter(p=>Number.isFinite(p.value)).length]),gradients:(model.fills||[]).flatMap(f=>f.gradient||[]).filter(g=>g&&Number.isFinite(g.topValue)&&Number.isFinite(g.bottomValue)&&g.topValue!==g.bottomValue).length,tables:(model.tables||[]).length});
     handlers.onModel(model);
    }});
   };
  });
  for(const period of [300,1800,3600,86400]){
   await page.locator('nav button[data-period="'+period+'"]').click();
   await ready(symbols[0],period);
  }
  await until(()=>frame.evaluate(()=>webModels.some(m=>m.tables>0&&m.gradients>0&&m.titles.includes('趋势基线'))&&webModels.some(m=>m.gradients>0&&m.finite.some(([t,n])=>t==='MACD'&&n>0)&&m.finite.some(([t,n])=>t==='DIF'&&n>0)&&m.finite.some(([t,n])=>t==='DEA'&&n>0))),'Real Pine gradient/table/series output missing',45000);
  console.log('WEB_PINE_MODELS',JSON.stringify(await frame.evaluate(()=>webModels.slice(-8))));
  await page.locator('nav button[data-period="900"]').click();await ready(symbols[0],900);
  const sub=subscriptions.at(-1),tail=sub.bars.at(-1),updated={...tail,close:tail.close+2,high:Math.max(tail.high,tail.close+2)};
  write(sub.res,{symbol:sub.symbol,period:sub.period,bar:updated});
  await until(()=>frame.evaluate(v=>current.bars.at(-1).close===v,updated.close),'Same-bar SSE not applied');
  const next={...updated,time:updated.time+900,close:updated.close+2,high:Math.max(updated.high,updated.close+2)};
  write(sub.res,{symbol:sub.symbol,period:sub.period,bar:next});
  await until(()=>frame.evaluate(t=>current.bars.length===1500&&current.bars.at(-1).time===t,next.time*1000),'New-bar SSE not applied or window not retained');
  await page.screenshot({path:path.join(artifacts,browserName+'-detail.png')});
  await page.locator('#query').fill('jm2705');await page.locator('#results button').filter({hasText:'DCE.jm2705'}).click();
  await ready(symbols[1],900);
  const switched=subscriptions.at(-1);
  switched.res.end();
  await until(()=>subscriptions.at(-1)!==switched&&subscriptions.at(-1).symbol===symbols[1],'EventSource reconnect not received');
  await ready(symbols[1],900);
  assert.deepEqual(errors,[],'Uncaught browser errors');
  const status=await page.locator('#connection').innerText();
  assert.equal(status,'行情已连接');
  console.log('FUTURES_WEB_BROWSER_SMOKE_OK',browserName);
 }catch(e){
  if(page){await page.screenshot({path:path.join(artifacts,browserName+'-failure.png')}).catch(()=>{});console.log('PAGE_STATUS',await page.locator('#connection').innerText().catch(()=>''),await page.locator('#notice').innerText().catch(()=>''))}
  console.log('PAGE_ERRORS',JSON.stringify(errors));throw e;
 }finally{
  await browser.close();
  for(const res of sockets)res.destroy();
  await new Promise(r=>server.close(r));
 }
})().catch(e=>{console.error(e);process.exitCode=1});
