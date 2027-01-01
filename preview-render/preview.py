import json,math,random,time,datetime,urllib.parse
from pathlib import Path
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
ROOT=Path(__file__).parent/'web'
PRODUCTS=[('DCE.v','PVC（演示）','v2705'),('CZCE.SR','白糖','SR705'),('CZCE.SH','烧碱','SH703'),('DCE.jm','焦煤','jm2705'),('DCE.m','豆粕','m2705')]
prices=[5438,5893,1492,1114,2882]
CAT=[{'id':p,'name':name,'exchange':p.split('.')[0]} for p,name,c in PRODUCTS]
ROWS=[dict(code=p.split('.')[0]+'.'+c,month='2705',last=price,settlement=price-80,opening=price-76,highest=price+5,lowest=price-130,priceTick=1,volumeMultiple=5) for (p,name,c),price in zip(PRODUCTS,prices)]
# Deterministic, fictitious illustration series. This is not live or historical exchange data.
def series(symbol,period):
 rng=random.Random(57)
 n=1500
 idx=next((i for i,r in enumerate(ROWS) if r['code']==symbol),0)
 offset=prices[idx]-5438
 points=[(0,5265),(24,5200),(41,5138),(53,5150),(68,5215),(78,5200),(94,5280),(104,5250),(120,5305),(137,5280),(147,5335),(158,5310),(170,5380),(180,5350),(199,5438)]
 def val(i):
  for (a,x),(b,y) in zip(points,points[1:]):
   if a<=i<=b:return x+(y-x)*(i-a)/(b-a)
  return points[-1][1]
 end=int(datetime.datetime(2026,12,31,15,0,tzinfo=datetime.timezone(datetime.timedelta(hours=8))).timestamp())
 out=[]
 prev=5260+offset
 for i in range(n):
  k=i-(n-200)
  base=val(k) if k>=0 else 5200+65*math.sin(i/67)+35*math.sin(i/19)
  c=round(base+offset+12*math.sin(i*1.39)+rng.uniform(-4,4))
  if i==n-1:c=prices[idx]
  o=round(prev+rng.uniform(-4,4));h=max(o,c)+rng.randint(2,10);l=min(o,c)-rng.randint(2,10)
  out.append(dict(time=end-(n-1-i)*period,open=o,high=h,low=l,close=c,volume=round(2500+abs(c-o)*110+rng.uniform(0,1300))))
  prev=c
 return out
class Handler(SimpleHTTPRequestHandler):
 protocol_version='HTTP/1.1'
 def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(ROOT),**kwargs)
 def log_message(self,*args):pass
 def js(self,obj):
  body=json.dumps(obj,ensure_ascii=False).encode()
  self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
 def sse(self,obj):
  self.send_response(200);self.send_header('Content-Type','text/event-stream');self.send_header('Cache-Control','no-cache');self.send_header('Connection','keep-alive');self.end_headers()
  try:
   self.wfile.write(('data: '+json.dumps(obj)+'\n\n').encode());self.wfile.flush()
   while True:time.sleep(10);self.wfile.write(b': demo\n\n');self.wfile.flush()
  except (BrokenPipeError,ConnectionResetError):pass
 def do_GET(self):
  u=urllib.parse.urlparse(self.path);q=urllib.parse.parse_qs(u.query)
  if u.path=='/qihui-market/v1/catalog':return self.js(CAT)
  if u.path=='/qihui-market/v1/contracts':
   p=q.get('product',[''])[0]
   return self.js([r for r,(product,*_) in zip(ROWS,PRODUCTS) if product==p])
  if u.path.startswith('/qihui-market/v1/stream/'):
   symbol=q.get('symbol',[''])[0]
   row=next((r for r in ROWS if r['code']==symbol),None)
   if not row:self.send_error(400);return
   if u.path.endswith('/quote'):return self.sse(row)
   period=int(q.get('period',['900'])[0]);return self.sse(dict(symbol=symbol,period=period,bars=series(symbol,period)))
  if u.path.startswith('/qihui-web/'):
   self.path=u.path.removeprefix('/qihui-web') or '/'
   return super().do_GET()
  self.send_error(404)
if __name__=='__main__':
 print('demo preview only; no market account, no live connections',flush=True)
 ThreadingHTTPServer(('127.0.0.1',18777),Handler).serve_forever()
