// Runs the Radar's own engine check (code taken verbatim from index.html) on a shard of jobs.
const fs=require('fs');
const [,,shard,nshard,depth]=process.argv;
global.Chess=require('chess.js').Chess;
const h=fs.readFileSync(require('path').join(__dirname,'../../index.html'),'utf8');
const src=h.slice(h.indexOf("const SF_URL="),h.indexOf("async function runCheck")).replace("const engine=new Engine();let busy=false;","");
const sf=require('stockfish/src/stockfish.js')();
const api=new Function('engineHolder',src+';return {Engine,checkGame,merge,sum,verdict,band,blank};')();
const engine=Object.create(api.Engine.prototype);
engine.w={postMessage:m=>sf.postMessage(m)};
sf.onmessage=l=>engine.h&&engine.h(String(l));
global.engine=engine;
// checkGame refers to `engine` lexically; rebuild it with engine in scope
const run=new Function('engine','Chess',src.replace(/class Engine\{[\s\S]*?\n\}\n/,'')+';return checkGame;')(engine,global.Chess);
const jobs=JSON.parse(fs.readFileSync('jobs.json','utf8')).filter((_,i)=>i%+nshard==+shard);
const out=fs.createWriteStream(`res_${shard}.jsonl`,{flags:'a'});
const done=new Set((fs.existsSync(`res_${shard}.jsonl`)?fs.readFileSync(`res_${shard}.jsonl`,'utf8').trim().split('\n').filter(Boolean):[]).map(l=>JSON.parse(l).id));
(async()=>{
  await engine.cmd('uci','uciok');sf.postMessage('setoption name MultiPV value 3');await engine.cmd('isready','readyok');
  let i=0;for(const j of jobs){ if(done.has(j.id))continue;
    try{const r=await run({pgn:j.pgn,side:j.side,tcStr:j.tcStr},+depth,()=>{});out.write(JSON.stringify({id:j.id,opp:j.opp,rating:j.rating,th:r.them,me:r.me})+'\n')}
    catch(e){out.write(JSON.stringify({id:j.id,opp:j.opp,err:String(e)})+'\n')}
    if(++i%50==0)console.log(shard,i,new Date().toISOString());
  }
  out.end(()=>process.exit(0));
})();
