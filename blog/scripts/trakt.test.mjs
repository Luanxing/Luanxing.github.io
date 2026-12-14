import assert from 'node:assert/strict';
import {collect,sync} from './trakt.mjs';
const film = id => ({ids:{trakt:id,slug:'film-'+id},title:'Title '+id, runtime:102,images:{poster:['walter-r2.trakt.tv/images/test.webp']}});
const view = (id, watched_at) => ({movie:film(id), watched_at});
const fake = url => {
  if (url.pathname.includes('/comments/') || url.pathname.endsWith('/ratings/shows')) return Response.json([]);
  const ratings = url.pathname.includes('/ratings/');
  const page = url.searchParams.get('page');
  const batch = ratings ? [1,2,4].map(id=>({movie:film(id),rating:8})) :
    page === '1' ? [view(2,'2026-12-13T14:59:59Z'),view(3,'2026-12-15T00:00:00Z')] :
    [view(1,'2026-12-13T15:00:00Z'),view(1,'2026-12-14T16:00:00Z')];
  return Response.json(batch,{headers:{'X-Pagination-Page-Count':ratings?'1':'2'}});
};
const result = await collect('test','key',fake);
assert.deepEqual(result,[{type:'movie',title:'Title 1',slug:'film-1',date:'2026-12-15',minutes:102,score:8,poster:'https://walter-r2.trakt.tv/images/test.webp'}]);
assert.deepEqual(await collect('test','key',url=>url.pathname.includes('/ratings/')?Response.json([]):fake(url)),[]);
await assert.rejects(collect('test','key',()=>new Response(null,{status:403})),/HTTP 403/);
await assert.rejects(collect('','key',fake),/Configure/);

const show = film(1);
const episode = (number, watched_at) => ({show, episode:{season:1,number}, watched_at});
const review = (comment, extra={}) => ({type:'show',show,
  comment:{comment,created_at:'2026-12-15T02:00:00Z',...extra}});
const api = {
  'ratings/movies': [{movie:film(1),rating:7}],
  'ratings/shows': [{show,rating:8}],
  'history/movies': [view(1,'2026-12-13T15:00:00Z')],
  'history/episodes': [
    episode(1,'2026-12-14T12:00:00Z'), episode(7,'2026-12-14T11:59:00Z'),
    {...episode(2,'2026-12-15T12:00:00Z'),show:film(3)}],
  'comments/all/shows': [review('reply',{parent_id:9}),review('old',{created_at:'2026-01-01'}),
    review('private',{private:true}), {...review('episode'),type:'episode'},
    review('short review',{spoiler:true})],
  'comments/all/movies': []
};
const mockSync = () => collect('test','key',url=>Response.json(api[url.pathname.split('/test/')[1]]));
const entries = await mockSync();
assert.equal(entries.length,2);
assert.equal(entries[0].latest,'S01E01');
assert.equal(entries[0].score,8);
assert.equal(entries[0].review,'short review');
assert.equal(entries[0].spoiler,true);
assert.equal(entries[1].score,7);
assert.equal(entries[1].review,undefined);
api['ratings/shows'] = [];
assert.deepEqual(await mockSync(),[entries[1]]);

const profile = {username:'test_user', ids:{slug:'test-user'}, private:false};
const mock = url => {
  if (url.pathname === '/users/test-user') return Response.json(profile);
  assert.ok(url.pathname.startsWith('/users/test-user/'));
  return fake(url);
};
assert.deepEqual(await sync('@Test_User','key',mock),result);
assert.deepEqual(await sync('test-user','key',mock),result);
await assert.rejects(sync('test_user','key',()=>Response.json({...profile,username:'other'})),/mismatch/);
await assert.rejects(sync('test_user','key',()=>new Response(null,{status:404})),/HTTP 404/);
