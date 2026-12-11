const fs=require('fs'),vm=require('vm');
const ctx={}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname+'/../backend/Astro.gs','utf8'),ctx);
let seed=42; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648; return seed/2147483648;};
const out=[];
for(let i=0;i<300;i++){
  const t=Date.UTC(1920,0,1)+rnd()*(Date.UTC(2030,0,1)-Date.UTC(1920,0,1));
  const lat=-60+rnd()*125, lng=-180+rnd()*360;
  const r=ctx.computeRadix(new Date(t),lat,lng);
  out.push({t,lat,lng,p:Object.fromEntries(Object.entries(r.points).map(([k,v])=>[k,v.lon])),h:r.houses.map(x=>x.lon),sys:r.houseSystem});
}
fs.writeFileSync(__dirname+'/cases.json',JSON.stringify(out));
