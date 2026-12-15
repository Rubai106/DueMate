const base="http://127.0.0.1:3220";
async function login(user,pass){
  const r0=await fetch(base+"/login");const csrf=(r0.headers.get("set-cookie")??"").match(/duemate_csrf=([^;]+)/)?.[1]??"";
  const r=await fetch(base+"/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json",cookie:`duemate_csrf=${csrf}`,"x-csrf-token":decodeURIComponent(csrf),origin:base},body:JSON.stringify({username:user,password:pass})});
  const session=(r.headers.get("set-cookie")??"").split(";")[0];
  return {cookie:`${session}; duemate_csrf=${csrf}`,csrf:decodeURIComponent(csrf),status:r.status};
}
const users=[];
for(let i=0;i<20;i++) users.push(await login(i%2?"demo-staff-d1":"owner-demo","demo-d1-staff"));
console.log("logins",users.map(u=>u.status).join(","));
const paths=["/dashboard","/dashboard/queue","/dashboard/ledger","/api/invoices","/dashboard/settlement","/dashboard/promises","/api/health/ready","/"];
let lat=[],errors=0,total=0,statuses={};
const t0=performance.now();
await Promise.all(users.map(async(u,ui)=>{
  for(let n=0;n<25;n++){
    const p=paths[(ui+n)%paths.length];const s=performance.now();total++;
    try{
      const r=await fetch(base+p,{headers:{cookie:u.cookie}});
      await r.text();statuses[r.status]=(statuses[r.status]||0)+1;
      if(r.status>=500)errors++;
    }catch{errors++;}
    lat.push(performance.now()-s);
  }
}));
// writes: 20 concurrent shop creates (unique) as owner sessions
let wlat=[],werr=0;const run=Date.now();
await Promise.all(users.map(async(u,i)=>{
  const s=performance.now();
  try{
    const r=await fetch(base+"/api/shops",{method:"POST",headers:{"Content-Type":"application/json",cookie:u.cookie,"x-csrf-token":u.csrf,origin:base},body:JSON.stringify({name:`Load Shop ${run}-${i}`,phone:`0171000${String(1000+i)}`})});
    await r.text();if(r.status>=400){werr++;console.log("write",i,r.status);}
  }catch(e){werr++;}
  wlat.push(performance.now()-s);
}));
lat.sort((a,b)=>a-b);wlat.sort((a,b)=>a-b);
const pct=(a,p)=>+a[Math.min(a.length-1,Math.floor(p/100*a.length))].toFixed(1);
console.log(JSON.stringify({concurrentUsers:20,readRequests:total,readSecs:+((performance.now()-t0)/1000).toFixed(1),statuses,serverErrors:errors,p50:pct(lat,50),p95:pct(lat,95),p99:pct(lat,99),max:pct(lat,100),writes:20,writeErrors:werr,writeP95:pct(wlat,95)},null,1));
const h=await fetch(base+"/api/health/ready");console.log("health after",h.status,await h.text());
