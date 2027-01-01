// The only remote requests are public, credential-free downloads from the
// owner's dedicated indicator-library branch. Market data remains local.
const root = 'https://raw.githubusercontent.com/huangenxu-prog/FuturesWeb/indicator-library/indicator-library/';
export const bundled = [
  {id:'brt', title:'BRT', file:'brt.pine', placement:'overlay', local:true},
  {id:'vzt', title:'Value Zone Trend', file:'vzt.pine', placement:'overlay', local:true},
];
const entries = new Map(bundled.map(item=>[item.id,item]));
const sources = new Map();
export const indicators = () => [...entries.values()];
export const findIndicator = id => entries.get(id);

async function remoteText(name, maxBytes){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),5000);
  try{
    const res=await fetch(root+name,{credentials:'omit',referrerPolicy:'no-referrer',
      redirect:'error',cache:'no-store',signal:controller.signal});
    if(!res.ok)throw Error('指标库 HTTP '+res.status);
    const length=Number(res.headers.get('content-length'));
    if(length>maxBytes)throw Error('指标文件过大');
    const reader=res.body.getReader(), parts=[];
    let size=0;
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        if(size>maxBytes){await reader.cancel();throw Error('指标文件过大')}
        parts.push(value);
      }
    }finally{reader.releaseLock()}
    const data=new Uint8Array(size);let offset=0;
    for(const part of parts){data.set(part,offset);offset+=part.byteLength}
    return {data,text:new TextDecoder('utf-8',{fatal:true}).decode(data)};
  }finally{clearTimeout(timer)}
}

export async function refreshLibrary(){
  const {text}=await remoteText('manifest.json',65536);
  const manifest=JSON.parse(text);
  if(manifest.version!==1||!Array.isArray(manifest.indicators)||manifest.indicators.length>100)throw Error('指标目录格式异常');
  const next=new Map(bundled.map(item=>[item.id,item]));
  const seen=new Set();
  for(const entry of manifest.indicators){
    if(!entry||typeof entry.id!=='string'||!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(entry.id)||
       typeof entry.title!=='string'||!entry.title.trim()||entry.title.length>80||
       entry.placement!=='overlay'||entry.file!==entry.id+'.pine'||
       typeof entry.sha256!=='string'||!/^[0-9a-f]{64}$/.test(entry.sha256)||seen.has(entry.id))
      throw Error('指标目录条目异常');
    seen.add(entry.id);
    next.set(entry.id,{id:entry.id,title:entry.title,file:entry.file,placement:'overlay',
      sha256:entry.sha256,local:false});
  }
  entries.clear();
  for(const [id,entry] of next)entries.set(id,entry);
  return indicators();
}

async function localSource(item){
  const res=await fetch(item.file,{cache:'no-store',redirect:'error'});
  if(!res.ok)throw Error(item.title+' 源码缺失');
  return res.text();
}
export async function readStudy(id){
  const entry=entries.get(id);
  if(!entry)throw Error('指标已下架');
  const fallback=bundled.find(item=>item.id===id);
  let source;
  if(entry.local)source=await localSource(entry);
  else{
    const key=id+':'+entry.sha256;
    if(sources.has(key))source=sources.get(key);
    else try{
      const result=await remoteText(entry.file,524288);
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',result.data)),
        n=>n.toString(16).padStart(2,'0')).join('');
      if(digest!==entry.sha256||!result.text.trim())throw Error('指标文件校验失败');
      source=result.text;
      sources.set(key,source);
    }catch(e){
      if(!fallback)throw Error('远程指标暂不可用，请选择本地指标');
      source=await localSource(fallback);
    }
  }
  return {id:entry.id,title:entry.title,source,placement:'overlay'};
}
export async function readBundled(id){
  const entry=bundled.find(item=>item.id===id)??bundled[0];
  return {id:entry.id,title:entry.title,source:await localSource(entry),placement:'overlay'};
}
