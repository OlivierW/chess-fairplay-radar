// Per opponent: merge their checked games and apply the Radar's own verdict().
const fs=require('fs');
const h=fs.readFileSync(require('path').join(__dirname,'../../index.html'),'utf8');
const src=h.slice(h.indexOf("const SF_URL="),h.indexOf("async function runCheck")).replace("const engine=new Engine();let busy=false;","");
const {merge,sum,verdict,blank}=new Function(src+';return {merge,sum,verdict,blank};')();
const seen=new Set(),by={};
for(const f of fs.readdirSync('.').filter(f=>/^res_\d\.jsonl$/.test(f)))
  for(const l of fs.readFileSync(f,'utf8').trim().split('\n').filter(Boolean)){const r=JSON.parse(l);if(r.err||seen.has(r.id))continue;seen.add(r.id);
    const o=by[r.opp]||={th:blank(),me:blank(),rating:r.rating,n:0};o.th=merge(o.th,r.th);o.me=merge(o.me,r.me);o.n++}
const out={};for(const [u,o] of Object.entries(by)){const v=verdict(sum(o.th),sum(o.me),o.rating);out[u]={level:v.level,games:o.n}}
fs.writeFileSync('levels.json',JSON.stringify(out));console.log('opponents',Object.keys(out).length,'games',seen.size);
