// Pull up to 20 recent rated games (same time class as in the research sample) for this shard's opponents.
// One request at a time, as Chess.com asks.
const fs=require('fs');
const [,,shard,nshard]=process.argv;
const UA='chess-fairplay-radar research (github.com/OlivierW/chess-fairplay-radar)';
const opps=JSON.parse(fs.readFileSync(__dirname+'/opponents.json','utf8')).filter((_,i)=>i%+nshard==+shard);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(url){
  for(let k=0;k<6;k++){
    try{const r=await fetch(url,{headers:{'User-Agent':UA}});
      if(r.status===429){await sleep(5000*(k+1));continue}
      if(r.status===404||r.status===410)return null;
      if(!r.ok){await sleep(2000);continue}
      return await r.json();
    }catch(e){await sleep(2000)}
  }
  return null;
}
(async()=>{
  const out=[];
  for(const [i,o] of opps.entries()){
    const a=await get(`https://api.chess.com/pub/player/${encodeURIComponent(o.u)}/games/archives`);
    const urls=(a?.archives||[]).slice(-6).reverse();let got=[];
    for(const url of urls){
      const m=await get(url);if(!m)continue;
      const gs=(m.games||[]).filter(g=>g.rated&&g.rules==='chess'&&g.time_class===o.tc&&g.pgn).reverse();
      for(const g of gs){
        const side=g.white.username.toLowerCase()===o.u?'white':'black',oth=side==='white'?'black':'white';
        got.push({u:o.u,id:g.url,pgn:g.pgn,side,tcStr:g.time_control,rating:g[side].rating,oppRating:g[oth].rating,
          result:g[side].result,end:g.end_time,acc:g.accuracies?g.accuracies[side]:null});
        if(got.length>=20)break;
      }
      if(got.length>=20)break;
    }
    out.push(...got);
    if(i%10==0)console.log(`fetch ${shard}: ${i+1}/${opps.length} players, ${out.length} games`);
  }
  fs.writeFileSync(`games_${shard}.json`,JSON.stringify(out));
  console.log(`fetch ${shard} done: ${out.length} games for ${opps.length} players`);
})();
