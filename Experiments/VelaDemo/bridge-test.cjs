const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let builds=0,received=[],messages=[],chart,nativeSpecs=new Map(),readyGate=null;
let frames=[],manualFrames=true;
const advanceFrame=()=>{const pending=frames;frames=[];for(const cb of pending)cb()};
class FakeChart {
  constructor(_,options,deps){this.feed=deps.dataFeed;builds++;this.options=options;this.handles=[];this.data={registerProvider:(_,p)=>{this.provider=p}};this.renderer={onCrosshairMove:fn=>{this.crosshair=fn;return ()=>{}},onClick:fn=>{this.click=fn;return ()=>{}},setExternalCrosshair:time=>{this.externalCrosshair=time},get:k=>k==='drawingsInteractive'?this.drawingsInteractive:undefined,set:(k,v)=>{if(k==='scalePriceOnly')this.scale=v;if(k==='drawingsInteractive')this.drawingsInteractive=v;if(k==='paneResize')this.paneResize=v},applyConfig:c=>{this.config=c;this.configWrites=(this.configWrites||0)+1}};this.events={};this.document={version:1,drawings:[]};this.drawings={getTool:()=>this.tool??null,getMode:()=>this.mode??null,toolDefaults:()=>this.defaults||{},setToolDefaults:d=>{this.defaults=d},setTool:t=>{this.tool=t;this.toolWrites=(this.toolWrites||0)+1},setMode:m=>{this.mode=m},undo(){},redo(){},clear(){},toJSON:()=>this.document,fromJSON:d=>{this.document=d}};chart=this}
  registerEngine(){this.pineRegistrations=(this.pineRegistrations||0)+1}
  on(event,fn){
    let listeners=this.listeners?.[event];
    if(!listeners){
      this.listeners??={};
      this.listeners[event]=listeners=new Set();
      this.events[event]=(...args)=>{for(const listener of listeners)listener(...args)};
    }
    listeners.add(fn);
    return ()=>listeners.delete(fn);
  }
  emit(event){this.events[event]?.()}
  get market(){return {bars:this.requested??this.options.bars}}
  getVisibleRange(){return this.range||{from:this.rows[0].time,to:this.rows.at(-1).time}}
  setVisibleRange(range){this.range=range;this.events['viewport:changed']?.(range)}
  async setMarket({bars,symbol,timeframe,force,visibleRange}){
    this.requested=bars;
    if(force){
      this.unsubscribe?.();
      if(symbol!==this.options.symbol&&this.options.drawings.clearOnSymbolChange)
        this.document={version:1,drawings:[]};
      this.options={...this.options,symbol,timeframe,bars,visibleRange};this.range=visibleRange;
      await this.ready();
      return;
    }
    if(bars<this.rows.length)this.rows=this.rows.slice(-bars);
    while(this.rows.length<bars){
      const ticker=this.options.symbol.slice(3),first=this.rows[0].time;
      const page=await this.provider.getBars(ticker,this.options.timeframe,{to:first,limit:Math.min(10000,bars-this.rows.length)+1});
      const older=page.filter(b=>b.time<first);
      if(!older.length)break;
      this.rows=[...older,...this.rows];
    }
    this.events['history:complete']?.({barsLoaded:this.rows.length,oldestTime:this.rows[0].time,reason:this.rows.length===bars?'depth':'genesis'});
  }
  historyComplete(){return Promise.resolve()}
  async ready(){
    if(readyGate)await readyGate;
    const ticker=this.options.symbol.slice(3);
    this.rows=await this.provider.getBars(ticker,this.options.timeframe,{limit:this.options.bars});
    this.unsubscribe=this.provider.subscribe(ticker,this.options.timeframe,b=>{
      received.push(b);
      // Match pinned Vela applyBar/reviseClosedBar: tail/new bar calls native
      // onBars synchronously; a closed-bar revision does not notify natives.
      const index=this.rows.findIndex(row=>row.time===b.time);
      if(index>=0&&index<this.rows.length-1){this.rows[index]=b;return}
      if(index===this.rows.length-1&&index>=0)this.rows[index]=b;
      else if(index<0&&b.time>(this.rows.at(-1)?.time??-Infinity))this.rows.push(b);
      else return;
      for(const h of this.handles)h.instance?.onBars();
    });
  }
  addIndicator(source,opts){
    const h={id:opts.id,title:opts.title,language:'pine',on(){},remove:()=>{this.handles=this.handles.filter(x=>x!==h)}};
    this.handles.push(h);return h;
  }
  addNativeIndicator(type,opts){
    const spec=nativeSpecs.get(type);assert.ok(spec);
    const instance=spec.create();const id=type==='vpvr'?'generated-vpvr-id':type;
    const h={id,title:spec.title,nativeType:type,inputs:opts?.inputs,on(){},instance,remove:()=>{instance.stop();this.handles=this.handles.filter(x=>x!==h)}};
    this.handles.push(h);
    instance.start({id,bars:()=>this.rows,emit:out=>{h.output=out;h.emissions=(h.emissions||0)+1}});
    return h;
  }
  indicators(){return this.handles}
  setTheme(){}
  destroy(){this.unsubscribe?.();for(const h of [...this.handles])h.remove()}
}
const makeElement=()=>({children:[],style:{},replaceChildren(...children){this.children=children},append(...children){this.children.push(...children)}});
const fields=new Map(),panel={hidden:true,style:{setProperty(){}},querySelector(key){if(!fields.has(key))fields.set(key,makeElement());return fields.get(key)}};
const touchHandlers=new Map(),windowHandlers=new Map();
const plot={addEventListener(type,fn){if(!touchHandlers.has(type))touchHandlers.set(type,[]);touchHandlers.get(type).push(fn)},querySelector(){return null},getBoundingClientRect(){return {left:0,right:390,top:0,width:390}}};
const ctx=vm.createContext({window:{webkit:{messageHandlers:{qihuiVela:{postMessage:m=>messages.push(m)}}},addEventListener(type,fn){if(!windowHandlers.has(type))windowHandlers.set(type,[]);windowHandlers.get(type).push(fn)}},
  document:{body:{style:{}},createElement:()=>makeElement(),getElementById:id=>id==='qihui-ohlc'?panel:plot},Vela:{Vela:FakeChart,BarStore:class{},MultiProviderFeed:class{constructor(store){this.store=store}},registerNativeIndicator:s=>nativeSpecs.set(s.type,s),stableSeriesId:o=>o.instanceId+'.'+o.title},VelaPinets:{PineWorkerEngine:class{}},setTimeout,clearTimeout,performance,requestAnimationFrame:cb=>{if(manualFrames){frames.push(cb);return frames.length}cb();return 0}});
vm.runInContext(fs.readFileSync('ChartAssets/Vela/bridge.js','utf8'),ctx);
const bar=(time,close)=>({time,open:3200,high:Math.max(3200,close),low:Math.min(3200,close),close,volume:100});
const wait=()=>new Promise(r=>setImmediate(r));
(async()=>{
 let p={symbol:'CZCE.MA701',timeframe:'15',bars:[bar(1700000000000,3200),bar(1700000900000,3201)],studies:[],tick:1,dark:true,up:'#ff0000',down:'#00ff00',background:'#111111',compactDetail:true};
 // Acknowledgement must wait for actual chart initialization.
 let release;
 readyGate=new Promise(resolve=>{release=resolve});
 let applied=false;
 const application=ctx.window.qihuiUpdate(p).then(result=>{applied=result});
 await wait();
 assert.equal(builds,1);assert.equal(applied,false);
 release();await application;readyGate=null;
 assert.equal(applied,true);
 assert.equal(builds,1);assert.equal(chart.rows.length,2);assert.equal(chart.pineRegistrations,undefined);assert.equal(chart.options.drawings.toolbar,true);
 // Restore the pinned Vela public release momentum and scroll easing;
 // no navigation gesture intercepts the normal chart input.
 assert.equal(chart.options.animations.pan,true);
 assert.equal(chart.options.animations.scroll,true);
 assert.equal(chart.options.animations.zoom,undefined);
 assert.equal(chart.options.animations.intro,false);
 assert.equal(chart.options.animations.liveBar,false);
 // Candle update completed before deferred study initialization; newest requested
 // study list wins if selection changes between the two frames.
 const probeStudy={id:'deferred-test',title:'Deferred test',source:'plot(close)',placement:'overlay'};
 await ctx.window.qihuiUpdate({...p,studies:[probeStudy]});
 assert.equal(chart.handles.length,0);
 advanceFrame();assert.equal(chart.handles.length,0);
 advanceFrame();assert.equal(chart.handles[0].id,probeStudy.id);assert.equal(chart.pineRegistrations,1);
 await ctx.window.qihuiUpdate(p);assert.equal(chart.handles.length,0);
 manualFrames=false;
  const initialFeed=chart.feed;assert.ok(initialFeed.store);
 // Real bridge listeners must not request navigation for any chart gesture.
 const finger=(x,y,identifier=1)=>({clientX:x,clientY:y,identifier});
 const touch=(type,touches,changedTouches=[],timeStamp=performance.now())=>{for(const handler of touchHandlers.get(type)||[])handler({touches,changedTouches,timeStamp})};
 const countSwipes=()=>messages.filter(m=>m.type==='swipe').length;
 const initialSwipes=countSwipes();
 function gesture(points){
   touch('touchstart',[finger(...points[0])]);
   for(const point of points.slice(1,-1))touch('touchmove',[finger(...point)]);
   touch('touchend',[],[finger(...points.at(-1))]);
 }
 gesture([[100,200],[130,202],[135,80],[120,20]]);
 gesture([[100,200],[125,160],[175,70]]);
 gesture([[100,200],[101,170],[100,135]]);
 touch('touchstart',[finger(100,200)]);
 touch('touchstart',[finger(100,200),finger(150,200,2)]);
 touch('touchmove',[finger(100,20)]);
 touch('touchend',[],[finger(100,20)]);
 assert.equal(countSwipes(),initialSwipes);
 gesture([[100,220],[102,200],[108,140],[112,80]]);
 gesture([[100,80],[102,100],[108,150],[112,220]]);
 assert.equal(countSwipes(),initialSwipes,'Both deliberate vertical directions stay on the same contract');
 chart.drawings.setTool('trendline');
 gesture([[100,220],[100,200],[100,80]]);
 assert.equal(countSwipes(),initialSwipes);
 chart.drawings.setTool(null);chart.toolWrites=0;
 // Even deliberate or delayed input cannot request a page change.
 const base=performance.now();
 touch('touchstart',[finger(100,220)],[],base);
 touch('touchmove',[finger(100,180)],[],base+50);
 touch('touchend',[],[finger(100,80)],base+800);
 assert.equal(countSwipes(),initialSwipes);
 touch('touchstart',[finger(100,220)],[],base+1000);
 touch('touchmove',[finger(100,180)],[],base+1050);
 touch('touchend',[],[finger(100,80)],base+1450);
 assert.equal(countSwipes(),initialSwipes);
 vm.runInContext('detailPointerX=null',ctx);
 assert.equal(chart.config.candles.bodyVisible,true);
 assert.equal(chart.config.candles.bodyUpVisible,true);
 assert.equal(chart.config.candles.bodyDownVisible,true);
 for(const hollow of [false,true]) for(const downHollow of [false,true]){
   const c=vm.runInContext(`candleCosmetics({hollow:${hollow},downHollow:${downHollow},up:"#ff0000",down:"#00ff00"})`,ctx);
   assert.equal(c.bodyVisible,!(hollow&&downHollow));
   assert.equal(c.bodyUpVisible,!hollow);assert.equal(c.bodyDownVisible,!downHollow);
   assert.equal(c.borderVisible,hollow||downHollow);assert.equal(c.wickUpColor,p.up);assert.equal(c.wickDownColor,p.down);
 }
 assert.equal(chart.config.layout.background,p.background);
 assert.equal(chart.config.priceScale.borderColor,p.background);
 assert.equal(chart.config.grid.vertLines.color,chart.config.grid.horzLines.color);
 assert.equal(chart.config.grid.vertLines.color,'#161616');
 assert.equal(vm.runInContext("detailTheme({compactDetail:true,dark:true,appearanceMode:'wenhua',background:'#151515'}).gridColor",ctx),'#251515');
 assert.equal(vm.runInContext("detailTheme({compactDetail:true,dark:false,appearanceMode:'light',background:'#ffffff'}).gridColor",ctx),'#f2f2f2');
 for(const compactDetail of [true,false]){
   const navy=vm.runInContext("detailTheme({compactDetail:"+compactDetail+",dark:true,appearanceMode:'navy',background:'#131c2d',up:'#df4778',down:'#65c9af'})",ctx);
   assert.equal(navy.background,'#131c2d');assert.equal(navy.gridColor,'#182233');
   assert.equal(navy.ui.tokens['surface-overlay'],'#192438');
   assert.equal(navy.upColor,'#df4778');assert.equal(navy.downColor,'#65c9af');
 }
 assert.equal(vm.runInContext("chartBodyClass({compactDetail:true,appearanceMode:'navy'})",ctx),'qihui-detail qihui-navy');
 assert.equal(vm.runInContext("chartBodyClass({compactDetail:true,appearanceMode:'dark'})",ctx),'qihui-detail');
 assert.equal(vm.runInContext("chartBodyClass({compactDetail:false,appearanceMode:'navy'})",ctx),'qihui-navy');
 assert.equal(vm.runInContext("chartBodyClass({compactDetail:false,appearanceMode:'light'})",ctx),'');
 const paneCSS=fs.readFileSync('ChartAssets/Vela/index.html','utf8');
 // Theme-independent suppression of ordinary pane hover controls; only restore chips can receive touches.
 assert.ok(paneCSS.includes('#chart div:has(> button.vela-pc-btn):not(:has(> button.vela-pc-on)){display:none!important}'));
 assert.ok(paneCSS.includes('#chart div:has(> button.vela-pc-on){background:transparent!important;pointer-events:none!important}'));
 assert.ok(paneCSS.includes('#chart div:has(> button.vela-pc-on)>button.vela-pc-btn:not(.vela-pc-on){visibility:hidden!important;pointer-events:none!important}'));
 assert.ok(paneCSS.includes('#chart button.vela-pc-on{pointer-events:auto!important}'));
 for(const [appearanceMode,dark,background,expected] of [
   ['dark',true,'#111318','#16181d'],
   ['dark',true,'#000000','#050505'],
   ['light',false,'#ffffff','#f2f2f2'],
   ['wenhua',true,'#151515','#251515'],
   ['navy',true,'#131c2d','#182233']
 ]) {
   assert.equal(vm.runInContext('quietGridColor('+JSON.stringify({appearanceMode,dark,background})+')',ctx),expected);
 }
 assert.equal(chart.config.grid.vertLines.visible,false);
 assert.equal(chart.config.grid.horzLines.visible,true);
 assert.equal(chart.config.priceScale.indicatorValueLabels,false);
 assert.equal(chart.config.priceScale.indicatorNameLabels,false);
 assert.equal(chart.config.priceScale.priceLabel,true);
 assert.equal(chart.config.priceScale.currentPriceLine,true);
 assert.equal(panel.hidden,true);
 chart.crosshair({paneKind:'price',ohlc:bar(1700000000000,3201),time:1700000000000});
 assert.equal(panel.hidden,false);assert.equal(fields.get('[data-value="close"]').textContent,'3201');
 assert.equal(fields.get('time').textContent,'11/15 06:13');
 assert.equal(panel.style.left,'8px');
 const extra=fields.get('[data-indicators]');
 assert.equal(extra.children.length,0);
 chart.crosshair({paneKind:'price',ohlc:bar(1700000000000,3201),qihuiPlots:[
   {title:'EMA',indicatorTitle:'MA',value:3200.25,color:'#ff0000'},
   {title:'趋势基线',indicatorTitle:'BRT',value:3198.5,color:'#00ff00'},
   {title:'EMA',indicatorTitle:'MA',value:3200.25,color:'#ff0000'},
   {title:'invalid',value:NaN}
 ]});
 assert.equal(extra.children.length,4);
 assert.deepEqual(extra.children.map(e=>e.textContent),['EMA','3200.25','趋势基线','3198.5']);
 assert.equal(extra.children[1].style.color,'#ff0000');
 assert.equal(extra.children[3].style.color,'#00ff00');
 vm.runInContext('detailPointerX=20',ctx);chart.crosshair({paneKind:'price',ohlc:bar(1700000000000,3201)});
 assert.equal(panel.style.left,'auto');assert.equal(panel.style.right,'72px');
 assert.equal(extra.children.length,0,'no stale values after cursor moves');
 chart.crosshair({paneKind:null,ohlc:null});assert.equal(panel.hidden,true);
 const price=chart.options.formatters.price;
 const fmt=(v,mode='price',surface='priceAxis')=>price(Number(v),{mode,surface,fallback:()=>v});
 assert.equal(fmt('3206.00'),'3206');
 assert.equal(fmt('782.68'),'782.68');
 assert.equal(fmt('3208.10'),'3208.1');
 assert.equal(fmt('4.34'),'4.34');
 assert.equal(fmt('-3.20'),'-3.2');
 assert.equal(fmt('2.00','percent'),'2.00');
 assert.equal(fmt('4.00','price','legend'),'4.00');
 p={...p,drawingPersistence:true,drawingToolbar:false,hostAttribution:true,drawingCommand:{id:'draw-one',action:'hline'}};
 // A native command is consumed once and never repeated on ordinary ticks.
 ctx.window.qihuiUpdate(p);await wait();assert.equal(chart.tool,'hline');assert.equal(chart.toolWrites,1);
 ctx.window.qihuiUpdate(p);await wait();assert.equal(chart.toolWrites,1);
 p={...p,hollow:true};ctx.window.qihuiUpdate(p);await wait();
 assert.equal(chart.config.candles.bodyVisible,false);assert.equal(chart.config.candles.borderVisible,true);
 assert.equal(chart.config.candles.borderUpColor,p.up);assert.equal(chart.config.candles.borderDownColor,p.down);
 assert.equal(builds,1);
 p={...p,hollow:false};ctx.window.qihuiUpdate(p);await wait();
 assert.equal(chart.config.candles.bodyVisible,true);assert.equal(builds,1);
 p={...p,hollow:true,downHollow:false};await ctx.window.qihuiUpdate(p);
 assert.equal(chart.config.candles.bodyUpVisible,false);assert.equal(chart.config.candles.bodyDownVisible,true);assert.equal(builds,1);
 p={...p,hollow:false,downHollow:true};await ctx.window.qihuiUpdate(p);
 assert.equal(chart.config.candles.bodyUpVisible,true);assert.equal(chart.config.candles.bodyDownVisible,false);assert.equal(builds,1);
 p={...p,downHollow:false};await ctx.window.qihuiUpdate(p);assert.equal(chart.config.candles.borderVisible,false);
 p={...p,bars:[p.bars[0],bar(p.bars[1].time,3210)]};
 let fullStart=received.length;
 ctx.window.qihuiUpdate(p);await wait();assert.deepEqual(received.slice(fullStart),p.bars);assert.equal(chart.rows.at(-1).close,3210);
 p={...p,bars:[...p.bars,bar(1700001800000,3208)]};
 fullStart=received.length;
 ctx.window.qihuiUpdate(p);await wait();assert.deepEqual(received.slice(fullStart),p.bars);assert.equal(chart.rows.at(-1).close,3208);
 const appearanceWrites=chart.configWrites;
 p={...p,studies:[{id:'brt',title:'BRT',source:'//@version=6\nindicator("BRT")\nplot(close)',placement:'attached'}]};
 ctx.window.qihuiUpdate(p);await wait();assert.equal(chart.handles.length,1);assert.equal(chart.scale,true);assert.equal(builds,1);assert.equal(chart.configWrites,appearanceWrites);
 const retained=chart.handles[0];
 p={...p,studies:p.studies.map(s=>Object.fromEntries(Object.entries(s).reverse()))};
 ctx.window.qihuiUpdate(p);await wait();assert.equal(chart.handles[0],retained);assert.equal(chart.configWrites,appearanceWrites);
 p={...p,studies:[]};ctx.window.qihuiUpdate(p);await wait();assert.equal(chart.handles.length,0);assert.equal(chart.scale,false);
 // VPVR's title and generated id must not cause removal as auto volume.
 for(const type of ['supertrend','average-directional-index','rate-of-change','vpvr'])
   nativeSpecs.set(type,{title:type==='vpvr'?'Visible Range Volume Profile':type,create:()=>({start(){},stop(){},onBars(){}})});
 const newStudies=['supertrend','average-directional-index','rate-of-change','vpvr'].map(type=>({id:type,title:type,source:'',placement:'overlay',nativeType:type,inputJSON:'{"length":12,"rows":24}'}));
 p={...p,studies:newStudies};await ctx.window.qihuiUpdate(p);
 assert.equal(chart.handles.length,4);
 assert.equal(chart.handles.find(h=>h.nativeType==='vpvr').inputs.rows,24);
 assert.equal(chart.handles.find(h=>h.nativeType==='rate-of-change').inputs.length,12);
 const stable=chart.handles.slice();await ctx.window.qihuiUpdate(p);
 assert.ok(stable.every(h=>chart.handles.includes(h)));
 p={...p,studies:[]};await ctx.window.qihuiUpdate(p);assert.equal(chart.handles.length,0);
 for(const action of ['parallelchannel','datepricerange','position','fibretracement','text']){
   p={...p,drawingCommand:{id:'new-'+action,action}};
   await ctx.window.qihuiUpdate(p);assert.equal(chart.tool,action);
 }
 assert.equal(chart.defaults.position.props.showLossSize,false);
 assert.equal(chart.defaults.position.props.showPrices,true);
 p={...p,drawingCommand:{id:'new-cancel',action:'cancel'}};
 await ctx.window.qihuiUpdate(p);assert.equal(chart.tool,null);
 // Unsupported cross-period data never reaches the native gateway.
 const other=[];
 const off=chart.provider.subscribe(p.symbol,'60',b=>other.push(b));
 await assert.rejects(chart.provider.getBars(p.symbol,'60',{limit:2}),/当前周期/);
 await assert.rejects(chart.provider.getBars('OTHER',p.timeframe,{limit:2}),/当前合约/);
 assert.equal(other.length,0);off();
 assert.equal(messages.filter(m=>m.type.startsWith('secondary')).length,0);
 // Owner requires a fixed SDK window: a request before its oldest bar
 // must return only genuine local overlap, never initiate native history IO.
 const oldest=p.bars[0].time,earlier=oldest-900000;
 const countHistory=()=>messages.filter(m=>m.type==='history').length;
 const historyBefore=countHistory();
 assert.equal((await chart.provider.getBars(p.symbol,p.timeframe,{from:earlier,to:oldest,limit:2})).map(b=>b.time).join(','),String(oldest));
 assert.equal((await chart.provider.getBars(p.symbol,p.timeframe,{to:earlier,limit:2})).length,0);
 assert.equal(countHistory(),historyBefore);
 assert.equal(vm.runInContext('current.bars[0].time',ctx),oldest);
 const q={...p,symbol:'SHFE.ag2702',bars:[],drawingToolbar:false,drawingPersistence:false};
 await ctx.window.qihuiUpdate(q);
 await ctx.window.qihuiUpdate({...q,bars:[bar(oldest,5000)]});
 assert.equal(builds,2);assert.equal(chart.rows[0].close,5000);assert.equal(chart.options.drawings.toolbar,false);
 assert.notEqual(chart.feed,initialFeed);assert.notEqual(chart.feed.store,initialFeed.store);
 await assert.rejects(chart.provider.getBars(p.symbol,p.timeframe,{limit:2}),/当前合约/);
 assert.equal((await chart.provider.getBars(q.symbol,q.timeframe,{limit:100})).length,1);
 assert.equal(countHistory(),historyBefore);
 // Official drawings are saved on create/edit/delete/undo and restored per symbol.
 const document={version:1,drawings:[{id:'line1',type:'trendline'}]};
 const live={...p,drawingPersistence:true,drawingDocument:JSON.stringify(document)};
 ctx.window.qihuiUpdate(live);await wait();
 assert.equal(chart.document.drawings[0].id,'line1');
 const previousChart=chart;
 chart.document={version:1,drawings:[{id:'line2'}]};chart.emit('drawing:edited');
 const saved=messages.filter(x=>x.type==='drawings').at(-1);
 assert.equal(saved.symbol,p.symbol);assert.equal(JSON.parse(saved.document).drawings[0].id,'line2');
 ctx.window.qihuiUpdate({...live,timeframe:'30',drawingDocument:saved.document});await wait();
 assert.equal(chart,previousChart);
 assert.equal(chart.market.bars,live.bars.length);
 assert.equal(chart.document.drawings[0].id,'line2');
 let saveCount=messages.filter(x=>x.type==='drawings').length;
 previousChart.emit('drawing:history');
 assert.equal(messages.filter(x=>x.type==='drawings').length,++saveCount);
 ctx.window.qihuiUpdate({...q,bars:[bar(oldest,5000)]});await wait();
 assert.equal(chart.document.drawings.length,0);chart.emit('drawing:created');
 assert.equal(messages.filter(x=>x.type==='drawings').length,saveCount);
 assert.equal(messages.filter(x=>x.type==='error').length,0);
 // Consecutive submissions without native confirmation.
 const firstUpdate=ctx.window.qihuiUpdate({...q,bars:[bar(oldest,5010)]});
 assert.equal(chart.rows.at(-1).close,5010,'full live snapshot must reach native subscription synchronously');
 const secondUpdate=ctx.window.qihuiUpdateTail([q.symbol,q.timeframe],bar(oldest,5011));
 assert.equal(chart.rows.at(-1).close,5011,'forming-bar update must reach native subscription synchronously');
 const thirdUpdate=ctx.window.qihuiUpdateTail([q.symbol,q.timeframe],bar(oldest,5012));
 assert.equal(chart.rows.at(-1).close,5012,'no promise queue between source and native subscription');
 await Promise.all([firstUpdate,secondUpdate,thirdUpdate]);
 assert.equal(chart.rows.at(-1).close,5012);
 await assert.rejects(ctx.window.qihuiUpdateTail(['wrong',q.timeframe],bar(oldest,9999)),/基准失效/);
 assert.equal(chart.rows.at(-1).close,5012);
 assert.equal(messages.filter(x=>x.type==='applied').length,0);
 // A single native 1500-row initialization and a 200-row right viewport.
 const tape=Array.from({length:1500},(_,i)=>bar(1700000000000+i*300000,3200+i%20));
 const pagePayload={...q,symbol:'CZCE.MA701',timeframe:'5',bars:tape,initialVisibleBars:200,drawingPersistence:false,viewportProbe:true};
 const beforeWindow=countHistory();
 await ctx.window.qihuiUpdate(pagePayload);
 const pager=chart;
 assert.equal(pager.rows.length,1500);
 assert.equal(pager.options.bars,1500);
 assert.equal(vm.runInContext('visibleRange(current).from',ctx),tape.at(-200).time);
 assert.equal(vm.runInContext('visibleRange(current).to',ctx),tape.at(-1).time);
 for(let pan=0;pan<10;pan++){
   pager.events['viewport:changed']?.({from:pager.rows.at(-200).time,to:pager.rows.at(-1).time});
   pager.events['viewport:changed']?.({from:pager.rows[0].time,to:pager.rows[199].time});
   await wait();
   assert.equal(chart,pager);assert.equal(pager.rows.length,1500);
   assert.equal(countHistory(),beforeWindow);
 }
 assert.equal((await pager.provider.getBars(pagePayload.symbol,pagePayload.timeframe,{to:tape[0].time-1,limit:1500})).length,0);
 assert.equal(countHistory(),beforeWindow);
 // Exercise the immersive bridge state; only explicit buttons own return.
 const immersive={...pagePayload,symbol:'SHFE.rb2705',drawingPersistence:true,
   immersiveNavigation:true,drawingDocument:null,drawingCommand:null};
 await ctx.window.qihuiUpdate(immersive);
 const owner=chart;
 assert.equal(owner.drawingsInteractive,false);assert.equal(owner.paneResize,true);
 const backs=()=>messages.filter(m=>m.type==='back').length;
 const backCount=backs();
 const beforeHeldVertical=countSwipes();
 touch('touchstart',[finger(100,220)]);
 await new Promise(r=>setTimeout(r,280));
 touch('touchmove',[finger(100,190)]);
 touch('touchend',[],[finger(100,80)]);
 assert.equal(countSwipes(),beforeHeldVertical,'Held vertical movement must not turn contract page');
 gesture([[5,200],[22,201],[100,201]]);
 gesture([[90,200],[120,201],[190,201]]);
 assert.equal(backs(),backCount,'WebKit never navigates back');
 const canvas={tagName:'CANVAS',style:{touchAction:'none'},getBoundingClientRect(){return {left:0,right:390,top:0,bottom:622,height:622,width:390}}};
 function pointer(type,x,y,id=1){
   let stopped=false;
   const e={type,pointerId:id,pointerType:'touch',target:canvas,clientX:x,clientY:y,
     preventDefault(){},stopImmediatePropagation(){stopped=true}};
   for(const handler of touchHandlers.get(type)||[]){handler(e);if(stopped)break}
   return stopped;
 }
 const originalSwipes=countSwipes();
 assert.equal(ctx.window.qihuiNativeSwipe,undefined,'No web navigation arbitration API');
 assert.equal((touchHandlers.get('qihui-input-region')||[]).length,0,'No renderer ownership hook');
 pointer('pointerdown',100,200);
 pointer('pointermove',110,140);
 pointer('pointerup',110,110);
 pointer('pointerdown',100,200);
 pointer('pointerdown',130,200,2);
 pointer('pointerup',100,80);
 pointer('pointerup',130,200,2);
 pointer('pointerdown',100,200);
 pointer('pointercancel',100,80);
 const panes=[{id:'price',order:0,heightWeight:2},{id:'macd',order:1,heightWeight:1},{id:'roc',order:2,heightWeight:1}];
 owner.panes={supported:true,list:()=>panes,setHeightWeight:(id,w)=>{panes.find(p=>p.id===id).heightWeight=w}};
 const savedPaneCount=messages.filter(m=>m.type==='paneWeights').length;
 owner.emit('pane:changed'); // Native pane creation establishes the initial layout.
 assert.equal(messages.filter(m=>m.type==='paneWeights').length,savedPaneCount);
 assert.equal((touchHandlers.get('pointerup')||[]).length,0,'No custom pane touch release tracking');
 assert.equal((touchHandlers.get('pointercancel')||[]).length,0,'No custom pane cancellation tracking');
 panes[0].heightWeight=2.8;panes[1].heightWeight=.2;owner.emit('pane:changed');
 assert.equal(messages.filter(m=>m.type==='paneWeights').length,savedPaneCount+1);
 assert.deepEqual(Array.from(messages.filter(m=>m.type==='paneWeights').at(-1).weights),[2.8,.2,1]);
 owner.emit('pane:changed');
 assert.equal(messages.filter(m=>m.type==='paneWeights').length,savedPaneCount+1,'Unchanged native layout event is not saved');
 await ctx.window.qihuiUpdate({...immersive,paneResizeEnabled:false});
 assert.equal(owner.paneResize,false,'User can lock native pane resizing');
 assert.equal(chart,owner,'Locking pane resize does not rebuild chart');
 assert.deepEqual(panes.map(p=>p.heightWeight),[2.8,.2,1],'Lock preserves existing pane heights');
 await ctx.window.qihuiUpdate({...immersive,paneResizeEnabled:true});
 assert.equal(owner.paneResize,true,'User can unlock native pane resizing');
 assert.equal(chart,owner);
 assert.equal(countSwipes(),originalSwipes,'Web bridge never recognizes or emits a contract swipe');
 await ctx.window.qihuiUpdate({...immersive,drawingCommand:{id:'immersive-draw',action:'hline'}});
 assert.equal(owner.drawingsInteractive,true);assert.equal(owner.tool,'hline');
 gesture([[5,200],[30,200],[100,200]]);
 assert.equal(backs(),backCount);
 pointer('pointerdown',100,200);
 assert.equal(pointer('pointermove',105,201),false,'Drawing is not buffered');
 pointer('pointerup',105,201);
 owner.document={version:1,drawings:[{id:'kept-line',type:'hline'}]};
 owner.emit('drawing:created');await wait();
 assert.equal(owner.drawingsInteractive,false);assert.equal(owner.tool,null);
 assert.equal(owner.document.drawings[0].id,'kept-line');
 assert.equal(JSON.parse(messages.filter(m=>m.type==='drawings').at(-1).document).drawings[0].id,'kept-line');
 await ctx.window.qihuiUpdate({...immersive,drawingCommand:{id:'immersive-edit',action:'edit'}});
 assert.equal(owner.drawingsInteractive,true);
 await ctx.window.qihuiUpdate({...immersive,drawingCommand:{id:'immersive-browse',action:'cancel'}});
 assert.equal(owner.drawingsInteractive,false);assert.equal(chart,owner);
 assert.equal(messages.filter(x=>x.type==='drawingInput').length,0,'Retired input arbitration must not reappear');
 const originalWindow=[bar(oldest,3200),bar(oldest+900000,3210),bar(oldest+1800000,3220),bar(oldest+2700000,3230)];
 const rolling={...q,symbol:'SHFE.cu2702',bars:originalWindow};
 await ctx.window.qihuiUpdate(rolling);
 const corrected={...originalWindow[1],closeInterest:700};
 const opened=bar(oldest+3600000,3240);
 const start=received.length;
 await ctx.window.qihuiUpdate({...rolling,bars:[corrected,originalWindow[2],originalWindow[3],opened]});
 assert.deepEqual(received.slice(start),[corrected,originalWindow[2],originalWindow[3],opened]);
 assert.equal(chart.rows.at(-1).close,opened.close);
 assert.equal(chart.rows.find(b=>b.time===corrected.time).closeInterest,700);
 // An earlier authoritative full frame must reload through official setMarket,
 // not silently preserve a newer old tail or fabricate a replacement price.
 const resetRows=originalWindow.slice(0,2);
 await ctx.window.qihuiUpdate({...rolling,bars:resetRows});
 assert.equal(chart.rows.at(-1).time,resetRows.at(-1).time);
 const selection={...rolling,symbol:'SHFE.cu2703',linkedSelection:true,historyLimit:0};
 await ctx.window.qihuiUpdate(selection);
 const linked=chart;
 linked.click({time:selection.bars[0].time});
 assert.equal(messages.filter(m=>m.type==='crosshair').at(-1).time,selection.bars[0].time);
 const eventCount=messages.filter(m=>m.type==='crosshair').length;
 await ctx.window.qihuiExternalCrosshair(selection.bars[0].time);
 assert.equal(linked.externalCrosshair,selection.bars[0].time);
 assert.equal(messages.filter(m=>m.type==='crosshair').length,eventCount,'External cursor does not echo');
 await ctx.window.qihuiExternalCrosshair(null);assert.equal(linked.externalCrosshair,null);
 {
 // Save Vela's actual range only during a two-contact distance change.
 const zoomRows=Array.from({length:300},(_,i)=>bar(oldest+i*900000+(i>=150?86400000:0),3200+i));
 const live={...selection,symbol:'CZCE.SR2705',sourceKey:'SR/2705/15',linkedSelection:false,
   bars:zoomRows,rememberLiveZoom:true,zoomActive:true,initialVisibleBars:200};
 await ctx.window.qihuiUpdate(live);
 const zoomMessages=()=>messages.filter(m=>m.type==='liveZoom');
 const saved=zoomMessages().length;
 const range=(from,to)=>chart.events['viewport:changed']?.({from:zoomRows[from].time,to:zoomRows[to].time});
 const contact=(map,type,id,x,y=300)=>{for(const fn of map.get(type)||[])fn({pointerType:'touch',pointerId:id,isPrimary:id===1,clientX:x,clientY:y})};
 const down=(id,x)=>contact(touchHandlers,'pointerdown',id,x);
 const move=(id,x)=>contact(windowHandlers,'pointermove',id,x);
 const up=id=>contact(windowHandlers,'pointerup',id,0);
 range(50,249);
 assert.equal(zoomMessages().length,saved,'Programmatic viewport/pan must not save');
 down(1,100);move(1,150);range(40,239);up(1);
 assert.equal(zoomMessages().length,saved,'Single-finger pan must not save');
 down(1,100);down(2,200);move(2,260);range(220,299);
 assert.equal(zoomMessages().at(-1).count,80);
 assert.equal(zoomMessages().at(-1).sourceKey,live.sourceKey);
 up(1);up(2);
 range(210,289);
 assert.equal(zoomMessages().length,saved+1,'Released pinch must not save pan');
 await ctx.window.qihuiUpdate({...live,zoomActive:false});
 down(1,100);down(2,200);move(2,280);range(259,299);up(1);up(2);
 assert.equal(zoomMessages().length,saved+1,'Inactive neighbor must not save');
 await ctx.window.qihuiUpdate({...live,initialVisibleBars:80});
 assert.equal(chart.range.from,zoomRows[220].time);
 assert.equal(chart.range.to,zoomRows[299].time);
 assert.equal(zoomMessages().length,saved+1,'Restoration must not save');
 const next={...live,symbol:'SHFE.cu2705',sourceKey:'CU/2705/15',initialVisibleBars:80};
 await ctx.window.qihuiUpdate(next);
 assert.equal(chart.options.visibleRange.from,zoomRows[220].time);
 assert.equal(chart.options.visibleRange.to,zoomRows[299].time);
 assert.equal(chart.rows.length,300);
 await ctx.window.qihuiUpdate({...next,sourceKey:'replay',rememberLiveZoom:false,zoomActive:false,initialVisibleBars:100});
 down(1,100);down(2,200);move(2,280);range(280,299);up(1);up(2);
 assert.equal(zoomMessages().length,saved+1,'Replay must not save');
 }
 console.log('Native snapshot provider: tail, append, studies, fixed-window no backfill, coalescing, stale contract, source genesis and immersive gestures passed');
})().catch(e=>{console.error(e);process.exitCode=1});
