// Runs the Radar's engine check (Stockfish 10, MultiPV 3) on the study player's moves only.
// Engine wrapper and PGN parser are taken verbatim from index.html; checkGame is the same logic
// except that it skips the other side's moves (halves the work).
const fs=require('fs');
const [,,file,sub,nsub,depth]=process.argv;
global.Chess=require('chess.js').Chess;
const h=fs.readFileSync(require('path').join(__dirname,'../../index.html'),'utf8');
const src=h.slice(h.indexOf("const SF_URL="),h.indexOf("async function runCheck")).replace("const engine=new Engine();let busy=false;","");
const sf=require('stockfish/src/stockfish.js')();
const api=new Function(src+';return {Engine};')();
const engine=Object.create(api.Engine.prototype);
engine.w={postMessage:m=>sf.postMessage(m)};
sf.onmessage=l=>engine.h&&engine.h(String(l));
const cg=src.match(/async function checkGame[\s\S]*?\n\}\n/)[0]
  .replace("const pv=await engine.analyse(fen,depth);","if(who==='me')continue;const pv=await engine.analyse(fen,depth);");
if(!cg.includes("if(who==='me')continue;"))throw new Error('patch failed');
const run=new Function('engine','Chess',src.replace(/async function checkGame[\s\S]*?\n\}\n/,'')+';'+cg+';return checkGame;')(engine,global.Chess);
const jobs=JSON.parse(fs.readFileSync(file,'utf8')).filter((_,i)=>i%+nsub==+sub);
const outf=`res_${require('path').basename(file,'.json')}_${sub}.jsonl`;
const out=fs.createWriteStream(outf,{flags:'a'});
(async()=>{
  await engine.cmd('uci','uciok');sf.postMessage('setoption name MultiPV value 3');await engine.cmd('isready','readyok');
  let i=0;for(const j of jobs){
    try{const r=await run({pgn:j.pgn,side:j.side,tcStr:j.tcStr},+depth,()=>{});
      const {pgn,...meta}=j;out.write(JSON.stringify({...meta,th:r.them})+'\n')}
    catch(e){out.write(JSON.stringify({id:j.id,u:j.u,err:String(e)})+'\n')}
    if(++i%100==0)console.log(outf,i,'/',jobs.length,new Date().toISOString());
  }
  out.end(()=>process.exit(0));
})();
