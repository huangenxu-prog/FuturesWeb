import { describe, it, expect } from 'vitest';
import { classicSpecs, classicDescriptor } from '../src/core/native-indicators/classics';
import { rsi } from '../src/core/native-indicators/classics/math';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { InputValue } from '../src/core/model/inputs';
const out=(type:string,bars:OHLCV[],inputs:Record<string,InputValue>={})=>{
    const spec=classicSpecs.find(s=>s.type===type)!;
    return spec.compute(bars,{...classicDescriptor(spec).defaultInputs(),...inputs});
};
const bar=(time:number,open:number,high:number,low:number,close:number):OHLCV=>({time,open,high,low,close});
describe('Qihui native indicator review',()=>{
    it('uses BOLL for the native legend and leaves band values unchanged',()=>{
        const bars=Array.from({length:40},(_,i)=>bar(i*60000,100+i,101+i,99+i,100+i));
        const o=out('bollinger-bands',bars);
        expect(o.shortTitle).toBe('BOLL');
        const mid=o.plots.find(p=>p.key==='basis')!.values.at(-1)!;
        expect(mid).toBe(129.5);
        expect(o.plots.find(p=>p.key==='upper')!.values.at(-1)).toBeCloseTo(mid+2*Math.sqrt(399/12),10);
        expect(o.plots.find(p=>p.key==='lower')!.values.at(-1)).toBeCloseTo(mid-2*Math.sqrt(399/12),10);
    });
    it('treats fully flat RSI as neutral but retains one-sided extremes',()=>{
        expect(rsi(Array(30).fill(100),14).at(-1)).toBe(50);
        expect(rsi(Array.from({length:30},(_,i)=>i+100),14).at(-1)).toBe(100);
        expect(rsi(Array.from({length:30},(_,i)=>100-i),14).at(-1)).toBe(0);
    });
    it('keeps the reversal SAR outside a wide reversal bar in both directions',()=>{
        const bars=[bar(0,100,101,99,100),bar(1,105,106,104,105),bar(2,110,111,109,110),bar(3,112,113,111,112),bar(4,112,114,98,99)];
        expect(out('parabolic-sar',bars).plots[0]!.values.at(-1)).toBe(114);
        const mirror=bars.map(b=>bar(b.time,200-b.open,200-b.low,200-b.high,200-b.close));
        expect(out('parabolic-sar',mirror).plots[0]!.values.at(-1)).toBe(86);
    });
    it('uses previous observed trading period including Friday night / Monday and holidays',()=>{
        const b=(date:string,h:number,l:number,c:number)=>bar(Date.parse(date+'+08:00'),c,h,l,c);
        const bars=[
            b('2026-12-10T09:00:00',101,99,100), b('2026-12-10T09:15:00',102,98,101),
            b('2026-12-10T21:00:00',110,90,100), b('2026-12-11T09:00:00',120,95,110), b('2026-12-11T09:15:00',118,100,108),
            b('2026-12-11T21:00:00',130,105,120), b('2026-12-12T00:15:00',135,110,125), b('2026-12-14T09:00:00',140,115,130),
            b('2026-12-17T09:00:00',145,130,140), b('2026-12-17T09:15:00',147,134,145),
        ];
        const p=out('pivot-points',bars,{anchor:'Daily',qihuiTradingDay:true}).plots.find(p=>p.key==='p')!.values;
        expect(p[3]).toBeNaN(); // oldest loaded group might be partial
        expect(p[5]).toBeNaN(); // original period-start line break
        expect(p[6]).toBe(106);
        expect(p[7]).toBe(106);
        expect(p[9]).toBe(125);
    });
});
