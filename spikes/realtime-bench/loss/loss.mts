// two helpers, 60 pkt/s each way with immediate echo, + reliable; kernel drops a share of UDP on lo
import { HelperProcess } from '../../../src/main/realtime/helperProcess.ts';
const bin='services/realtime-helper/target/release/realtime-helper';
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const mk=(agent:string)=>{const s:any={agent,states:[],rel:[],un:0,rtt:[],relDelay:[]};
 s.h=new HelperProcess(bin,{onLog(){},onExit(){},onEvent(_:any,e:any){if(e.event==='state')s.states.push([e.state,performance.now()]);else s.stats=e;},
  onData(_:any,k:number,b:Uint8Array){const v=Buffer.from(b);if(k===1){if(v[0]===0){v[0]=1;s.h.send(1,1,v);s.un++;}else s.rtt.push(performance.now()-v.readDoubleLE(8));}else{s.rel.push(v.readUInt32LE(0));s.relDelay.push(performance.now()-v.readDoubleLE(8));}}});return s;};
const a=mk('uhA'),b=mk('uhB');
for(const p of [a,b])p.addr=await p.h.request(1,'open',{agent:p.agent,scope:'m'});
await Promise.all([a.h.request(1,'connect',{peer:{agent:'uhB',endpoint:b.addr}}),b.h.request(1,'connect',{peer:{agent:'uhA',endpoint:a.addr}})]);
while(!(a.states.length&&b.states.length))await wait(20);await wait(500);
const N=60*20;const t0=performance.now();
for(let i=0;i<N;i++){const d=t0+i*1000/60-performance.now();if(d>0)await wait(d);
 const v=Buffer.alloc(800);v.writeDoubleLE(performance.now(),8);a.h.send(1,1,v);
 if(i%6===0){const r=Buffer.alloc(64);r.writeUInt32LE(i/6,0);r.writeDoubleLE(performance.now(),8);a.h.send(1,2,r);}}
await wait(1500);
const q=(x:number[],p:number)=>+[...x].sort((m,n)=>m-n)[Math.min(x.length-1,Math.floor(x.length*p))].toFixed(1);
const out:any={sent:N,oneWayLossPct:+(100*(N-b.un)/N).toFixed(1),rtt50:q(a.rtt,.5),rtt99:q(a.rtt,.99),reliable:b.rel.length+'/'+N/6,ordered:b.rel.every((x:number,i:number)=>x===i),relOneWay50:q(b.relDelay,.5),relOneWay99:q(b.relDelay,.99),relMax:q(b.relDelay,1)};
const s0=performance.now();const n=a.states.length;await a.h.request(1,'sever');
while(a.states.at(-1)[0]!=='connected'||a.states.length===n)await wait(5);out.reconnectMs=Math.round(performance.now()-s0);
console.log(process.argv[2],JSON.stringify(out));a.h.stop();b.h.stop();setTimeout(()=>process.exit(0),400);
