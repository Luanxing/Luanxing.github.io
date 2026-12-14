import assert from 'node:assert/strict';
import {collect} from './trakt.mjs';
const film = id => ({ids:{trakt:id,slug:'film-'+id},title:'Title '+id, runtime:102,images:{poster:['walter-r2.trakt.tv/images/test.webp']}});
const view = (id, watched_at) => ({movie:film(id), watched_at});
const fake = url => {
  const ratings = url.pathname.includes('/ratings/');
  const page = url.searchParams.get('page');
  const batch = ratings ? [1,2,4].map(id=>({movie:film(id),rating:8})) :
    page === '1' ? [view(2,'2026-12-13T14:59:59Z'),view(3,'2026-12-15T00:00:00Z')] :
    [view(1,'2026-12-13T15:00:00Z'),view(1,'2026-12-14T16:00:00Z')];
  return Response.json(batch,{headers:{'X-Pagination-Page-Count':ratings?'1':'2'}});
};
const result = await collect('test','key',fake);
assert.deepEqual(result,[{title:'Title 1',slug:'film-1',date:'2026-12-15',minutes:102,score:8,poster:'https://walter-r2.trakt.tv/images/test.webp'}]);
assert.deepEqual(await collect('test','key',url=>url.pathname.includes('/ratings/')?Response.json([]):fake(url)),[]);
await assert.rejects(collect('test','key',()=>new Response(null,{status:403})),/HTTP 403/);
await assert.rejects(collect('','key',fake),/Configure/);
