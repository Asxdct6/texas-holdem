import test from 'node:test';
import assert from 'node:assert/strict';
import {plan} from './plan.mjs';
const second = {id:'node2',games:['rento']};
test('retain primary, match roles and allow a targeted redeploy',()=>{
  const nodes = [second,{id:'node3',games:['holdem']}];
  const r = plan('rento',nodes).include;
  assert.deepEqual(r.map(n=>n.id),['primary','node2']);
  assert.equal(r[1].config,'NODE2_DEPLOY');
  assert.equal(r[1].games,'rento');
  assert.deepEqual(plan('holdem',nodes,'node3').include.map(n=>n.id),['node3']);
  assert.equal(plan('holdem',[]).include.length,1);
});
test('invalid configurations fail before connection',()=>{
  for(const bad of [{id:'primary'},{id:'a;id'},{games:['typo']},{games:['rento','rento']}])
    assert.throws(()=>plan('rento',[{...second,...bad}]));
  assert.throws(()=>plan('rento',[second,second]));
  assert.throws(()=>plan('holdem',[second],'node2'));
});
import checks from './verify.cjs';
test('detect stale or incorrect game lists, ports and disabled SSO',()=>{
  const games = [{id:'rento',port:3001},{id:'holdem',port:3000}];
  const catalog = {version:1,hallLogin:true,games};
  const roles = ['rento','holdem'];
  checks.checkCatalog(catalog,roles);
  checks.checkCatalog({...catalog,hallLogin:false,games:games.slice(0,1)},['rento']);
  for(const bad of [{error:'Not found'},{games:[]},{games:[games[0],games[0]]},{hallLogin:false},{version:0}])
    assert.throws(()=>checks.checkCatalog(bad.error?bad:{...catalog,...bad},roles));
});
