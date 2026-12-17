import { describe, it, expect } from 'vitest';
import { classicSpecs, classicDescriptor } from '../src/core/native-indicators/classics';
import { Canvas2dBackend } from '../src/renderers/native/backend/Canvas2dBackend';
import { isLineLikeSeries } from '../src/core/model/series';
import type { NativeIndicatorContext, NativeIndicatorOutput } from '../src/core/native-indicators/NativeIndicator';

describe('Qihui native moving average presentation', () => {
    it('emits period-aware legend/series titles and width for every app average', () => {
        const spec = classicSpecs.find(s => s.type === 'moving-average')!;
        const d = classicDescriptor(spec);
        const bars = Array.from({length:200}, (_,i) => ({time:i*60000,open:100+i,high:101+i,low:99+i,close:100+i}));
        for (const [kind, label] of [['SMA','MA50'],['EMA','EMA50'],['WMA','WMA50'],['HMA','HMA50'],['DEMA','DEMA50'],['TEMA','TEMA50'],['RMA (SMMA)','RMA50']]) {
            const inputs = {...d.defaultInputs(), maType:kind!, length:50};
            const raw = spec.compute(bars, inputs);
            expect(raw.shortTitle).toBe(label);
            expect(raw.plots[0]!.title).toBe(label);
            expect(raw.plots[0]!.width).toBe(1);
            expect(Number.isFinite(raw.plots[0]!.values.at(-1))).toBe(true);
            const result: NativeIndicatorOutput[] = [];
            const instance = d.create();
            const ctx: NativeIndicatorContext = {id:'ma-test',symbol:'TEST',timeframe:'1',live:false,bars:()=>bars,data:undefined as never,emit:o=>result.push(o),pushData:()=>{},setStatus:()=>{}};
            instance.start(ctx,{...inputs,lineWidth:2.5,lineStyle:'dashed'});
            const model=result.at(-1)!;
            expect(model.shortTitle).toBe(label);
            const series=model.series![0]!;
            expect(isLineLikeSeries(series)).toBe(true);
            if (isLineLikeSeries(series)) {
                expect(series.style.width).toBe(2.5);
                expect(series.style.lineStyle).toBe('dashed');
                expect(series.points.map(p=>p.time)).toEqual(bars.map(b=>b.time));
                expect(series.points.map(p=>p.value)).toEqual(raw.plots[0]!.values.map(v=>Number.isFinite(v)?v:null));
            }
            instance.stop();
        }
    });
    it('strokes contiguous same-color runs once, breaks at gaps and color changes, and retains index offset', () => {
        const strokes: {color:string,points:number[][]}[]=[];
        let points:number[][]=[];
        const ctx={strokeStyle:'',lineWidth:0,lineJoin:'',lineCap:'',save(){},restore(){},setLineDash(){},
            beginPath(){points=[]},moveTo(x:number,y:number){points.push([x,y])},lineTo(x:number,y:number){points.push([x,y])},
            stroke(){strokes.push({color:this.strokeStyle,points:[...points]})}};
        const series={style:{color:'white',width:1,lineStyle:'solid'},points:[{value:1},{value:2},{value:3},{value:null},{value:4},{value:5,color:'red'},{value:6,color:'red'},{value:7}]};
        const coords={logicalToX:(i:number)=>i*10,priceToY:(v:number)=>v*2};
        (Canvas2dBackend.prototype as unknown as {drawAveragePath(...args:unknown[]):void}).drawAveragePath(ctx,series,{scale:{},bounds:{}},coords,2,9,2);
        expect(strokes).toEqual([{color:'white',points:[[20,2],[30,4],[40,6]]},{color:'red',points:[[60,8],[70,10],[80,12]]},{color:'white',points:[[80,12],[90,14]]}]);
        expect(ctx.lineJoin).toBe('round');
        expect(ctx.lineCap).toBe('round');
    });
});
