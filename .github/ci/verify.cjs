const assert = require('node:assert/strict');
const fs = require('node:fs');

function checkCatalog(catalog, games) {
  assert.equal(catalog.version, 1);
  assert.equal(catalog.hallLogin, games.includes('holdem'));
  const ports = {rento:3001, holdem:3000};
  assert.deepEqual(catalog.games.map(g=>[g.id,g.port]),games.map(id=>[id,ports[id]]));
}
function get(path, tls, post=false) {
  const lib = require(tls?'node:https':'node:http');
  const options = {host:'127.0.0.1',port:process.env.PORT,path,method:post?'POST':'GET',
    headers:{'Content-Type':'application/json'},rejectUnauthorized:false,signal:AbortSignal.timeout(4000)};
  return new Promise((resolve,reject)=>{
    const req = lib.request(options,res=>{
      let raw='';
      res.on('data',chunk=>raw+=chunk);
      res.on('error',reject);
      res.on('end',()=>{
        try {resolve([res.statusCode,JSON.parse(raw)])} catch {reject(Error('Non-JSON response on '+path))}
      });
    });
    req.on('error',reject);
    req.end(post?'{}':undefined);
  });
}
async function verify([service,roles,tls,sha]) {
  const secure = tls==='https';
  const hall = service==='rento';
  assert.equal(fs.readFileSync('/app/server/dist/deploy-revision','utf8').trim(),sha);
  const [status,health] = await get(hall?'/healthz':'/api/health',secure);
  assert.equal(status,200);
  assert.equal(health.ok,true);
  assert(Number.isInteger(health.rooms));
  if (hall) {
    assert(Number.isInteger(health.maps));
    const [code,catalog] = await get('/api/games',secure);
    assert.equal(code,200);
    checkCatalog(catalog,roles.split(','));
    console.log('Catalog OK:',roles,'SSO:',catalog.hallLogin);
  } else {
    assert(Number.isInteger(health.players));
    // An invalid ticket must fail as BAD_TICKET. OFFLINE means SSO has no signing key.
    const [code,body] = await get('/api/hall/exchange',secure,true);
    assert.equal(code,401);
    assert.equal(body.code,'BAD_TICKET');
    console.log('Poker health and ticket validation OK');
  }
}
if (require.main===module || process.argv[1]==='-') verify(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={checkCatalog};
