import assert from 'node:assert/strict';
import {collect, sync} from './trakt.mjs';
const item = id => ({ids:{trakt:id,slug:'title-'+id},title:'Title '+id,runtime:102});
const watched = '2026-12-15T12:00:00Z';
const show = item(10);
const ep = (id,number,time=watched) => ({show,episode:{ids:{trakt:id},season:3,number},watched_at:time});
const api = {
 'ratings/movies':[{movie:item(1),rating:8}],
 'ratings/shows':[{show,rating:9}],
 'ratings/episodes':[{episode:{ids:{trakt:102}},rating:6}],
 'history/movies':[
  {movie:item(1),watched_at:watched},
  {movie:item(2),watched_at:'2026-12-14T12:00:00Z'},
  {movie:item(3),watched_at:'2026-12-13T14:59:59Z'}],
 'history/episodes':[ep(101,1,'2026-12-14T11:00:00Z'),ep(102,2)],
 'comments/all/movies':[],
 'comments/all/shows':[
  {type:'show',show,comment:{comment:'review',created_at:watched}},
  {type:'episode',show,episode:{},comment:{comment:'excluded',created_at:watched}}]
};
const request = url => Response.json(api[url.pathname.split('/test/')[1]] || []);
let result = await collect('test','key',request);
assert.equal(result.length,3);
assert.equal(result.find(x=>x.slug==='title-2').score,null);
let series=result.find(x=>x.type==='show');
assert.equal(series.latest,'S03E02');
assert.equal(series.score,6);
assert.equal(series.scoreScope,'episode');
assert.equal(series.review,'review');
api['ratings/episodes']=[];
result=await collect('test','key',request);
assert.equal(result.find(x=>x.type==='show').score,9);
assert.equal(result.find(x=>x.type==='show').scoreScope,'show');
api['ratings/shows']=[];
result=await collect('test','key',request);
assert.equal(result.find(x=>x.type==='show').score,null);
assert.equal(result.find(x=>x.type==='show').scoreScope,undefined);
assert.equal(result.find(x=>x.type==='show').latest,'S03E02');
// Pagination, cutoff and latest watch deduplication with no ratings.
const paged = url => {
 if(!url.pathname.includes('/history/movies'))return Response.json([]);
 return Response.json(url.searchParams.get('page')==='1'
  ? [{movie:item(5),watched_at:'2026-12-13T15:00:00Z'}]
  : [{movie:item(5),watched_at:watched}],{headers:{'X-Pagination-Page-Count':'2'}});
};
assert.deepEqual((await collect('test','key',paged)).map(x=>[x.slug,x.date,x.score]),[['title-5','2026-12-15',null]]);
await assert.rejects(collect('test','key',()=>new Response(null,{status:403})),/HTTP 403/);
await assert.rejects(collect('','key',request),/Configure/);
const profile={username:'test_user',ids:{slug:'test-user'},private:false};
const profileRequest=url=>url.pathname==='/users/test-user'?Response.json(profile):request(new URL(url.href.replace('/test-user/','/test/')));
assert.deepEqual(await sync('@Test_User','key',profileRequest),result);
await assert.rejects(sync('test_user','key',()=>Response.json({...profile,username:'other'})),/mismatch/);
await assert.rejects(sync('test_user','key',()=>new Response(null,{status:404})),/HTTP 404/);
console.log('Unrated viewing, episode rating precedence, series fallback, cutoff, pagination and profile checks passed');
