import {pathToFileURL} from 'node:url';

export function plan(service, extra, target = '') {
  const roles = ['rento','holdem'];
  if (!roles.includes(service) || !Array.isArray(extra)) throw Error('Invalid deployment plan');
  const ids = new Set(), include = [];
  for (const n of [{id:'primary',games:roles},...extra]) {
    if (typeof n?.id !== 'string' || !/^[a-z][a-z0-9_]{0,29}$/.test(n.id) || ids.has(n.id)) throw Error('Invalid or duplicate node ID');
    ids.add(n.id);
    if (!Array.isArray(n.games) || n.games.some(g=>!roles.includes(g)) || n.games.length !== new Set(n.games).size) throw Error('Invalid games for '+n.id);
    if (!n.games.includes(service) || (target && target !== n.id)) continue;
    include.push({id:n.id, games:n.games.join(','), config:n.id.toUpperCase()+'_DEPLOY'});
  }
  if (!include.length) throw Error('No matching node for '+service);
  return {include};
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const extra = process.env.DEPLOY_NODES ? JSON.parse(process.env.DEPLOY_NODES) :
    (process.env.HAS_NODE2 === 'true' ? [{id:'node2',games:['rento','holdem']}] : []);
  console.log('matrix='+JSON.stringify(plan(process.argv[2],extra,process.env.TARGET_NODE)));
}
