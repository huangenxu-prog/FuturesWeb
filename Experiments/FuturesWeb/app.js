// Web-only host. The official browser EventSource owns SSE parsing/reconnect.
import {indicators,findIndicator,refreshLibrary,readStudy,readBundled} from './indicator-library.js';
const el=id=>document.getElementById(id);
const api=(route,params={})=>'../qihui-market/v1/'+route+'?'+new URLSearchParams(params);
async function json(route,params){const r=await fetch(api(route,params),{cache:'no-store',redirect:'error'});if(!r.ok)throw Error('行情接口 HTTP '+r.status);return r.json()}
const fixedPeriods=[300,900,1800,3600,86400];
let period=900,catalog=[],active=null,quoteSource=null,candleSource=null,searchRevision=0,viewRevision=0,snapshotRevision=0;
const frame=el('chart');
const frameReady=new Promise((resolve,reject)=>{const ready=()=>{if(typeof frame.contentWindow.qihuiUpdate==='function')resolve(frame.contentWindow);else reject(Error('图表资源未加载'))};if(typeof frame.contentWindow.qihuiUpdate==='function')ready();else frame.addEventListener('load',ready,{once:true})});
const readPref=(key,fallback)=>{try{return localStorage.getItem(key)??fallback}catch{return fallback}};
const savePref=(key,value)=>{try{localStorage.setItem(key,value)}catch{}};
const mainKey='qihui.web.main-indicator.v1';
const savedMain=readPref(mainKey,'brt');
const initialId=findIndicator(savedMain)?savedMain:'brt';
let mainStudy=null,mainRevision=0,appliedRevision=0,manualSelection=false;
const initialMain=readBundled(initialId).then(study=>{if(!mainStudy)mainStudy=study;return study});
const macdSource=fetch('macd.pine',{cache:'no-store',redirect:'error'}).then(r=>{if(!r.ok)throw Error('MACD 流焰源码缺失');return r.text()});
initialMain.catch(()=>{});macdSource.catch(()=>{});frameReady.catch(()=>{});
const status=s=>el('connection').textContent=s;
function notice(s){el('notice').textContent=s;el('notice').hidden=!s}
function showError(e){status('行情异常');notice(String(e?.message||e))}
function clearQuote(){for(const id of ['last','change','open','high','low']){el(id).textContent='—';el(id).className=''}}
function fmt(v){return typeof v==='number'&&Number.isFinite(v)?String(v):'—'}
function applyQuote(row){el('last').textContent=fmt(row.last);el('open').textContent=fmt(row.opening);el('high').textContent=fmt(row.highest);el('low').textContent=fmt(row.lowest);const d=typeof row.last==='number'&&typeof row.settlement==='number'&&row.settlement>0?row.last-row.settlement:null;const color=d===null||d===0?'':d>0?'up':'down';el('last').className=color;el('change').className=color;el('change').textContent=d===null?'—':(d>0?'+':'')+Number(d.toFixed(6))+'  '+(d>0?'+':'')+(d/row.settlement*100).toFixed(2)+'%';if(active){active.priceTick=row.priceTick??active.priceTick;active.volumeMultiple=row.volumeMultiple??active.volumeMultiple}}
function choices(items){const target=el('results');target.replaceChildren();for(const item of items){const b=document.createElement('button');b.type='button';b.textContent=item.label;b.addEventListener('click',item.action);target.append(b)}target.hidden=!items.length}
const productCode=p=>p.id.split('.').at(-1).toLowerCase();
function matchesProduct(p,q){return p.name.includes(q)||p.id.toLowerCase().includes(q)||productCode(p)===q}
async function listContracts(p,q='',revision=++searchRevision){const rows=await json('contracts',{product:p.id});if(revision!==searchRevision)return;const filtered=rows.filter(r=>!q||r.code.toLowerCase().includes(q)||r.code.toLowerCase().split('.').at(-1)===q);choices(filtered.map(r=>({label:p.name+'  '+r.code,action:()=>select(p,r)})));if(!filtered.length)choices([{label:'未找到该真实合约',action:()=>{}}])}
async function search(){const revision=++searchRevision,q=el('query').value.trim().toLowerCase();if(!q){choices([]);return}try{const bare=q.split('.').at(-1),prefix=bare.match(/^[a-z]+(?=\d)/)?.[0];const exactProduct=prefix?catalog.find(p=>productCode(p)===prefix&&(!q.includes('.')||q.startsWith(p.exchange.toLowerCase()+'.'))):null;if(exactProduct)return await listContracts(exactProduct,q,revision);choices(catalog.filter(p=>matchesProduct(p,q)).map(p=>({label:p.name+'  '+p.id,action:()=>listContracts(p).catch(showError)})))}catch(e){if(revision===searchRevision)showError(e)}}
el('query').addEventListener('input',search);el('search').addEventListener('submit',e=>{e.preventDefault();void search()});document.addEventListener('pointerdown',e=>{if(!el('search').contains(e.target))choices([])});
function wireBar(b){return {...b,time:b.time*1000}}
function studies(main,macd){return [main,{id:'macd',title:'MACD 流焰',source:macd,placement:'pane'}]}
function renderIndicatorOptions(){
  const picker=el('main-indicator');
  const chosen=mainStudy?.id??initialId;
  const desired=picker.value;
  picker.replaceChildren();
  for(const item of indicators()){
    const option=document.createElement('option');option.value=item.id;option.textContent=item.title;picker.append(option);
  }
  picker.value=(findIndicator(desired)&&manualSelection)?desired:findIndicator(chosen)?chosen:'brt';
}
async function chooseMain(id,manual=true){
  if(manual)manualSelection=true;
  const revision=++mainRevision;
  el('indicator-message').textContent='';
  try{
    // Load and verify the selected Pine before replacing the existing overlay.
    const next=await readStudy(id);
    if(revision!==mainRevision)return;
    mainStudy=next;appliedRevision=revision;el('main-indicator').value=id;savePref(mainKey,id);
    if(!active)return;
    const symbol=active.code,requested=period,marketRevision=viewRevision;
    const timeframe=requested===86400?'1D':String(requested/60);
    const [host,macd]=await Promise.all([frameReady,macdSource]);
    if(revision!==mainRevision||marketRevision!==viewRevision||symbol!==active?.code)return;
    await host.qihuiWebSetStudies([symbol,timeframe],studies(next,macd),revision);
  }catch(err){
    if(revision!==mainRevision)return;
    el('main-indicator').value=mainStudy?.id??initialId;
    el('indicator-message').textContent=String(err?.message||err);
  }
}
el('main-indicator').value=initialId;
el('main-indicator').addEventListener('change',e=>void chooseMain(e.target.value));
// Network availability cannot delay catalog, charts or local BRT/VZT.
void refreshLibrary().then(()=>{
  renderIndicatorOptions();
  if(!manualSelection&&findIndicator(savedMain))void chooseMain(savedMain,false);
}).catch(()=>{});

// Favorites are only contract identifiers and labels in this browser's own
// localStorage; no quote cache, account, credentials or server side sync.
const favoriteKey='qihui.web.favorites.v1';
const sideKey='qihui.web.favorites-open.v1';
let favorites=[];
try{
  const data=JSON.parse(readPref(favoriteKey,'[]'));
  if(Array.isArray(data))favorites=data.filter(item=>item&&typeof item.product==='string'&&
    typeof item.code==='string'&&typeof item.label==='string').slice(0,200);
}catch{}
function setFavoritesOpen(open){
  el('favorites').hidden=!open;el('favorites-toggle').setAttribute('aria-expanded',String(open));
  savePref(sideKey,String(open));
}
setFavoritesOpen(readPref(sideKey,'true')!=='false');
el('favorites-toggle').addEventListener('click',()=>setFavoritesOpen(el('favorites').hidden));
el('favorites-collapse').addEventListener('click',()=>setFavoritesOpen(false));
function updateStar(){
  const button=el('favorite-star');
  const added=!!active&&favorites.some(f=>f.code===active.code);
  button.disabled=!active;button.textContent=added?'★':'☆';
  button.setAttribute('aria-pressed',String(added));button.setAttribute('aria-label',added?'移出自选':'添加自选');
}
function persistFavorites(){savePref(favoriteKey,JSON.stringify(favorites));renderFavorites();updateStar()}
function removeFavorite(code){favorites=favorites.filter(f=>f.code!==code);persistFavorites()}
el('favorite-star').addEventListener('click',()=>{
  if(!active)return;
  if(favorites.some(f=>f.code===active.code)){removeFavorite(active.code);return}
  if(favorites.length>=200){el('favorite-message').textContent='自选已达200个';return}
  favorites.push({product:active.productId,code:active.code,label:active.name+' '+active.code.split('.').at(-1)});
  el('favorite-message').textContent='';persistFavorites();
});
function renderFavorites(){
  const list=el('favorite-list');list.replaceChildren();
  if(!favorites.length){el('favorite-message').textContent='点击合约旁的星标添加';return}
  for(const f of favorites){
    const row=document.createElement('div');
    row.className='favorite-row'+(active?.code===f.code?' selected':'');
    const selectButton=document.createElement('button');
    selectButton.className='favorite-contract';selectButton.textContent=f.label;selectButton.title=f.code;
    selectButton.addEventListener('click',()=>void selectFavorite(f));
    const remove=document.createElement('button');
    remove.className='favorite-remove';remove.textContent='×';remove.setAttribute('aria-label','移出 '+f.label);
    remove.addEventListener('click',()=>removeFavorite(f.code));
    row.append(selectButton,remove);list.append(row);
  }
}
async function selectFavorite(f){
  const revision=++searchRevision;
  el('favorite-message').textContent='';
  const product=catalog.find(p=>p.id===f.product);
  if(!product){el('favorite-message').textContent='合约暂不可用';return}
  try{
    const rows=await json('contracts',{product:product.id});
    if(revision!==searchRevision)return;
    const row=rows.find(r=>r.code===f.code);
    if(!row){el('favorite-message').textContent='合约已失效或到期';return}
    await select(product,row);
  }catch{if(revision===searchRevision)el('favorite-message').textContent='获取自选合约失败'}
}
renderFavorites();updateStar();
function openQuote(symbol){quoteSource?.close();const s=new EventSource(api('stream/quote',{symbol}));quoteSource=s;s.onmessage=e=>{if(quoteSource!==s||active?.code!==symbol)return;try{const row=JSON.parse(e.data);if(row.code===symbol)applyQuote(row)}catch(err){showError(err)}};s.onerror=()=>{if(quoteSource===s)clearQuote()}}
async function select(p,row){++searchRevision;choices([]);active={...row,name:p.name,productId:p.id};renderFavorites();updateStar();el('query').value=row.code;el('contract').textContent=p.name+' '+row.code.split('.').at(-1);clearQuote();applyQuote(row);openQuote(row.code);await openCandles()}
async function openCandles(){
 const revision=++viewRevision; candleSource?.close();candleSource=null;if(!active)return;
 const symbol=active.code,requested=period,timeframe=requested===86400?'1D':String(requested/60);
 status('正在获取行情');notice('正在获取行情');
 try{
 const [host,initial,macd]=await Promise.all([frameReady,initialMain,macdSource]);if(revision!==viewRevision)return;
 const s=new EventSource(api('stream/klines',{symbol,period:requested,count:1500,intraday:false,delta:true}));candleSource=s;
 let hasSnapshot=false;
 s.onopen=()=>{if(candleSource===s){hasSnapshot=false;status('正在获取行情');notice('正在获取行情')}};
 s.onmessage=async e=>{
 if(revision!==viewRevision||candleSource!==s)return;
 try{const msg=JSON.parse(e.data);
 if(msg.symbol!==symbol||msg.period!==requested)throw Error('行情身份不一致');
 if(Array.isArray(msg.bars)&&!msg.bar){
 if(!msg.bars.length)throw Error('当前合约暂无K线');
 hasSnapshot=true;
 const ok=await host.qihuiUpdate({symbol,timeframe,bars:msg.bars.map(wireBar),studies:studies(mainStudy??initial,macd),webStudyRevision:appliedRevision,tick:active.priceTick??null,multiplier:active.volumeMultiple??null,dark:true,hollow:true,downHollow:false,up:'#FF0000',down:'#00FCFC',background:'#151515',appearanceMode:'wenhua',compactDetail:true,drawingToolbar:false,drawingPersistence:false,initialVisibleBars:200,rememberLiveZoom:false,hostAttribution:false,paneWeights:[4,1],paneResizeEnabled:false,sourceKey:symbol+':'+requested+':'+(++snapshotRevision)});
 if(revision===viewRevision&&ok){status('行情已连接');notice('')}
 }else if(msg.bar&&!msg.bars&&hasSnapshot){await host.qihuiUpdateTail([symbol,timeframe],wireBar(msg.bar))}
 else throw Error('K线增量基准缺失');
 }catch(err){if(revision===viewRevision&&candleSource===s){s.close();showError(err)}}
 };
 s.onerror=()=>{if(candleSource===s){hasSnapshot=false;status('行情重连中');notice('行情重连中')}};
 }catch(e){if(revision===viewRevision)showError(e)}
}
for(const b of document.querySelectorAll('nav button[data-period]'))b.addEventListener('click',()=>{const next=Number(b.dataset.period);if(!fixedPeriods.includes(next)||period===next)return;period=next;for(const x of document.querySelectorAll('nav button[data-period]'))x.setAttribute('aria-pressed',String(x===b));void openCandles()});
window.addEventListener('message',e=>{if(e.origin===location.origin&&e.source===frame.contentWindow&&e.data?.qihuiWeb===true&&e.data.type==='error')showError(e.data.message)});
window.addEventListener('pagehide',()=>{quoteSource?.close();candleSource?.close()});
try{catalog=await json('catalog');status('选择合约')}catch(e){showError(e)}
