/**
 * Dependency-free regression harness: node tests/preflight.cjs.
 * Executes the production function/script text in isolated VM contexts with mock
 * fetch/DOM/image implementations. It never signs in or changes cloud files.
 * Rust format! escapes are unwrapped when extracting embedded browser scripts;
 * the mutation script is read from src/changes.js and assembled as changes.rs does;
 * UI logic is taken from the "#region" blocks in src/inventory.js and src/thumbnails.js.
 * Update these extraction points if that code moves.
 * Mock image tests cover fallback/control flow, not native WebView codec behavior.
 */
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=name=>fs.readFileSync(path.join(__dirname,'../src',name),'utf8');
/** Production text between "// #region name" and "// #endregion name". */
function region(file,name){
 const text=source(file),start=text.indexOf('// #region '+name+'\n'),end=text.indexOf('// #endregion '+name);
 assert(start>=0&&end>start,`Missing region ${name} in ${file}`);
 return text.slice(start,end);
}
/** The first raw string in a Rust file, with format! brace escapes removed. */
const embedded=file=>source(file).match(/r#"([\s\S]*?)"#/)[1].replaceAll('{{','{').replaceAll('}}','}');

const check=vm.runInNewContext('('+source('preflight.js')+')');
const scanned={id:'libfile_legacy',file_id:'file_original',name:'icon.png',bytes:271828,parent:'libdir_root',modified:'2026-01-15T08:30:45.123456Z'};
const current={id:scanned.id,file_id:scanned.file_id,name:scanned.name,file_size_bytes:scanned.bytes,parent_directory_id:scanned.parent,access_kind:'owned',updated_at:null};
assert.equal(check(scanned,current),null,'Legacy null timestamp must not block an unchanged file');
assert.equal(check(scanned,{...current,updated_at:'2026-01-15T08:30:45.123456+00:00'}),null,'Equivalent timestamp formats');
assert.equal(check(scanned,{...current,updated_at:'2026-01-16T08:30:45Z'}),'modified time');
assert.equal(check(scanned,{...current,file_size_bytes:999}),'size');
assert.equal(check(scanned,{...current,name:'renamed.png'}),'name');
assert.equal(check(scanned,{...current,parent_directory_id:'libdir_other'}),'folder');
assert.equal(check(scanned,{...current,file_id:'file_new_version'}),'file version');
assert.equal(check(scanned,{...current,access_kind:'shared'}),'ownership');
assert.equal(check(scanned,{...current,id:'libfile_different'}),'identity');
assert.equal(check(scanned,{...current,library_artifact_type:'site'}),'item type');
assert.equal(check({...scanned,bytes:null},{...current,file_size_bytes:undefined}),null);
assert.equal(check(scanned,{...current,file_size_bytes:undefined}),'size');
console.log('Preflight checks passed, including changed artifact type and unavailable sizes.');

// Execute the actual mutation script (src/changes.js) against a simulated service.
/** Assemble the script the way changes.rs does: preflight first, request data last. */
const withReader=name=>source(name).replace('__READ_JSON__',()=>source('read_json.js'));
const changeScript=args=>withReader('changes.js').replace('__PREFLIGHT__',()=>source('preflight.js')).replace('__ARGS__',()=>JSON.stringify(args));
/**
 * A Library with a Trash listing of 50-item pages. Options describe how the service behaves:
 * whether Trash honours an ID or name filter, what a trashed file's own node returns, how
 * many Trash reads pass before a new entry becomes visible, and how many other files sit in
 * Trash ahead of it. `state` counts every kind of request so cost can be asserted.
 */
function libraryService(options={}){
 const opt={supportsId:false,supportsName:false,refuseId:false,nodeAfter:'missing',visibleAfter:0,deleteStatus:200,deleteWorks:true,others:0,staleStamp:false,startTrashed:false,...options};
 const state={mutations:0,node:0,by_id:0,by_name:0,walk:0};
 let trashed=opt.startTrashed,stamp=opt.startTrashed?'2026-11-01T00:00:00Z':null,trashReads=0;
 const others=Array.from({length:opt.others},(_,i)=>({id:'libfile_other_'+i,name:'other-'+i+'.png',trashed_at:'2026-01-01T00:00:00Z'}));
 const entry=()=>({...current,trashed_at:stamp});
 const reply=(status,body)=>new Response(JSON.stringify(body),{status});
 const fetch=async(url,request={})=>{
  const method=request.method||'GET';
  assert.equal(request.headers.Authorization,'test');
  if(method==='DELETE'){
   state.mutations++;assert.match(url,/soft_delete=true/,'Only a soft delete is ever requested');
   if(opt.deleteWorks){trashed=true;stamp=opt.staleStamp?'2020-01-01T00:00:00Z':new Date().toISOString();trashReads=0;}
   return reply(opt.deleteStatus,{});
  }
  if(url.endsWith('/restore')){assert.equal(method,'POST');state.mutations++;trashed=false;stamp=null;return reply(200,{});}
  if(method==='POST'){
   assert.equal(request.headers['X-GPT-File-Browser'],'1');
   const q=JSON.parse(request.body);
   assert.equal(q.limit,50);assert.equal(q.trashed_only,true);assert.equal(q.include_hidden_files,true);
   const kind=q.allowlist_ids?'by_id':q.q!==undefined?'by_name':'walk';state[kind]++;
   const visible=trashed&&(opt.startTrashed||trashReads++>=opt.visibleAfter);
   const listing=visible?[...others,entry()]:others;
   const page=i=>({items:listing.slice(i*50,i*50+50),cursor:(i+1)*50<listing.length?String(i+1):null});
   if(kind==='by_id'){
    assert.deepEqual(q.allowlist_ids,[scanned.id]);
    if(opt.refuseId)return reply(422,{detail:'unknown field'});
    return reply(200,opt.supportsId?{items:visible?[entry()]:[],cursor:null}:page(0));
   }
   if(kind==='by_name'){
    assert.equal(q.q,scanned.name);
    return reply(200,opt.supportsName?{items:visible?[entry()]:[],cursor:null}:page(0));
   }
   return reply(200,page(q.cursor===null?0:Number(q.cursor)));
  }
  state.node++;
  if(opt.startTrashed && state.mutations && state.node<=opt.restoreLag)return reply(404,{});
  if(!trashed)return reply(200,opt.missingState?current:{...current,trashed_at:null});
  return opt.nodeAfter==='trashed'?reply(200,entry()):reply(404,{});
 };
 return {fetch,state};
}
async function change(action,options,lookup){
 const service=libraryService(options);
 const script=changeScript({file:scanned,action,authorization:'test',lookup});
 const result=await vm.runInNewContext(script,{location:{origin:'https://chatgpt.com'},URLSearchParams,TextDecoder,AbortSignal,setTimeout:fn=>fn(),fetch:service.fetch});
 return {result,...service.state};
}
(async()=>{
 // Execute the actual split phases against one shared service. A sent receipt
 // releases request capacity, but only independent positive readback is success.
 for(const opt of [{supportsId:true},{supportsId:true,visibleAfter:Infinity},{supportsId:true,lostResponse:true}]){
  const service=libraryService(opt);
  const fetch=async(url,request)=>{
   const response=await service.fetch(url,request);
   if(opt.lostResponse&&request?.method==='DELETE')throw Error('response lost');
   return response;
  };
  const run=extra=>vm.runInNewContext(changeScript({file:scanned,action:'trash',authorization:'test',lookup:{by_id:true,node:false},...extra}),{location:{origin:'https://chatgpt.com'},URLSearchParams,TextDecoder,AbortSignal,setTimeout:fn=>fn(),fetch});
  const sent=await run({phase:'send'});
  assert.equal(sent.status,'sent');assert.equal(service.state.mutations,1);
  assert.equal(service.state.node,1);assert.equal(service.state.by_id+service.state.by_name+service.state.walk,0,'Sending must not wait for readback');
  if(opt.lostResponse)assert.equal(sent.mutation_status,null);
  const verified=await run({phase:'verify',sent:sent.sent,mutation_status:sent.mutation_status});
  assert.equal(verified.status,opt.visibleAfter===Infinity?'uncertain':'verified');
  assert.equal(service.state.mutations,1,'Verification must never repeat the mutation');
 }
 const hints=o=>JSON.parse(JSON.stringify(o));
 // A trashed file's node is gone and Trash is large. With an ID filter the file is
 // confirmed in one Trash request instead of one per 50 trashed files.
 let r=await change('trash',{supportsId:true,others:5000});
 assert.equal(r.result.status,'verified');assert.equal(r.mutations,1);
 assert.deepEqual([r.node,r.by_id,r.by_name,r.walk],[2,1,0,0],'First file: node read, then one filtered Trash request');
 assert.deepEqual(hints(r.result.lookup),{by_id:true,by_name:null,node:false});
 assert.equal(r.result.node.id,scanned.id);
 // What it learned makes the next file cost three requests however large Trash is.
 r=await change('trash',{supportsId:true,others:5000},{by_id:true,by_name:null,node:false});
 assert.equal(r.result.status,'verified');assert.equal(r.mutations,1);
 assert.deepEqual([r.node,r.by_id,r.by_name,r.walk],[1,1,0,0],'Later files: preflight, one mutation, one Trash request');
 // The listing can lag behind the request: a proven lookup is polled, not abandoned.
 r=await change('trash',{supportsId:true,others:5000,visibleAfter:2},{by_id:true,by_name:null,node:false});
 assert.equal(r.result.status,'verified');assert.deepEqual([r.by_id,r.walk,r.mutations],[3,0,1]);
 // A refused filter is dropped at once and the other one is used.
 r=await change('trash',{refuseId:true,supportsName:true,others:200});
 assert.equal(r.result.status,'verified');assert.deepEqual([r.by_id,r.by_name,r.walk,r.mutations],[1,1,0,1]);
 assert.deepEqual(hints(r.result.lookup),{by_id:false,by_name:true,node:false});
 // Filters the service ignores: the full listing still confirms the file (page 3 of Trash),
 // and both lookups are recorded as unusable...
 r=await change('trash',{others:120});
 assert.equal(r.result.status,'verified');assert.equal(r.mutations,1);assert.equal(r.walk,3);
 assert.deepEqual(hints(r.result.lookup),{by_id:false,by_name:false,node:false});
 assert.equal(r.by_id,1,'An ID filter that returns other files is recognised as ignored');
 // ...so later files send no filtered requests: only the node read and the full listing.
 r=await change('trash',{others:120},{by_id:false,by_name:false,node:false});
 assert.equal(r.result.status,'verified');
 assert.deepEqual([r.node,r.by_id,r.by_name,r.walk,r.mutations],[2,0,0,3,1],'No extra requests once a lookup is known not to work');
 // Delayed visibility with only the full listing available: readback is retried, the mutation is not.
 r=await change('trash',{visibleAfter:1},{by_id:false,by_name:false,node:false});
 assert.equal(r.result.status,'verified');assert.deepEqual([r.walk,r.mutations],[2,1]);
 // A quick result stamped before this request is not evidence that this request worked.
 r=await change('trash',{supportsId:true,staleStamp:true});
 assert.equal(r.result.status,'uncertain','An old full-list result cannot confirm a new request');
 assert(r.walk>=1,'Stale quick evidence must fall through to the full listing');
 assert.equal(r.mutations,1);
 r=await change('trash',{nodeAfter:'trashed',staleStamp:true});
 assert.equal(r.result.status,'uncertain','An old node cannot confirm a new request');
 assert.equal(r.mutations,1);
 // Where the node itself shows the trashed state, no Trash request is needed at all.
 r=await change('trash',{nodeAfter:'trashed',others:5000});
 assert.equal(r.result.status,'verified');assert.deepEqual([r.node,r.by_id,r.by_name,r.walk,r.mutations],[2,0,0,0,1]);
 assert.equal(r.result.lookup.node,true);
 // Outcomes other than success are unchanged: a rejected request is a failure...
 r=await change('trash',{supportsId:true,supportsName:true,deleteWorks:false,deleteStatus:403});
 assert.equal(r.result.status,'failed');assert.match(r.result.message,/Service rejected the change \(HTTP 403\)/);assert.equal(r.mutations,1);
 r=await change('trash',{deleteWorks:false,deleteStatus:403,missingState:true});
 assert.equal(r.result.status,'uncertain','Missing readback state cannot prove a failed change');
 assert.equal(r.mutations,1);
 // ...and a request whose effect cannot be seen anywhere stays uncertain, never retried.
 r=await change('trash',{supportsId:true,visibleAfter:Infinity});
 assert.equal(r.result.status,'uncertain');assert.match(r.result.message,/could not be verified \(HTTP 200\)/);assert.equal(r.mutations,1);
 // Hints cannot manufacture a success: with every shortcut claimed to work, nothing visible is still uncertain.
 r=await change('trash',{visibleAfter:Infinity},{by_id:true,by_name:true,node:true});
 assert.equal(r.result.status,'uncertain');assert.equal(r.mutations,1);
 // A file that cannot be read beforehand is a plain failure: nothing was sent.
 const offline=await vm.runInNewContext(changeScript({file:scanned,action:'trash',authorization:'test'}),{location:{origin:'https://chatgpt.com'},URLSearchParams,TextDecoder,AbortSignal,setTimeout:fn=>fn(),fetch:async()=>{throw Error('offline')}});
 assert.equal(offline.status,'failed');assert.match(offline.message,/Nothing was sent/);
 const requests=[];
 const nowSite=await vm.runInNewContext(changeScript({file:scanned,action:'trash',phase:'send',authorization:'test'}),{
  location:{origin:'https://chatgpt.com'},URLSearchParams,TextDecoder,AbortSignal,
  fetch:async(url,request)=>{requests.push(request.method);return Response.json({...current,library_artifact_type:'site'})}
 });
 assert.deepEqual(requests,['GET']);assert.equal(nowSite.status,'failed');assert.match(nowSite.message,/item type/);
 console.log('Trash verification checks passed: one-request lookup, learned hints, lag, refused/ignored filters, stale evidence, single mutation.');

 // Restore: the file is located in Trash with one request where a filter works.
 r=await change('restore',{supportsId:true,startTrashed:true,others:5000});
 assert.equal(r.result.status,'verified');assert.deepEqual([r.by_id,r.walk,r.mutations],[1,0,1]);
 r=await change('restore',{supportsId:true,startTrashed:true,restoreLag:2});
 assert.equal(r.result.status,'verified');assert.equal(r.node,3);assert.equal(r.mutations,1);
 r=await change('restore',{supportsId:true,startTrashed:true,restoreLag:Infinity});
 assert.equal(r.result.status,'uncertain');assert.equal(r.node,3);assert.equal(r.mutations,1);
 assert.match(r.result.message,/Library/);
 // Without a usable filter, restore still reads Trash to the end; failures there send nothing.
 const restoreScript=changeScript({file:scanned,action:'restore',authorization:'test'});
 for(const mode of ['large','missing-cursor','repeated-cursor','exhausted','malformed-item']){
  let reads=0,mutations=0;
  const result=await vm.runInNewContext(restoreScript,{location:{origin:'https://chatgpt.com'},URLSearchParams,TextDecoder,AbortSignal,setTimeout:fn=>fn(),fetch:async(url,options)=>{
   let body,status=200;
   if(url.endsWith('/restore')){mutations++;body={};}
   else if(options.method==='POST'){
    const q=JSON.parse(options.body);assert.equal(q.limit,50);
    // This service ignores the ID and name filters and answers with an ordinary page.
    if(q.allowlist_ids||q.q!==undefined)body={items:Array.from({length:50},(_,i)=>({id:'libfile_unrelated_'+i})),cursor:'more'};
    else {
     reads++;const matched=mode==='large'&&reads===101;
     body={items:matched?[{...current,trashed_at:'2026-11-14T21:43:00Z'}]:Array.from({length:50},(_,i)=>({id:'libfile_other_'+reads+'_'+i})),cursor:matched?null:(mode==='repeated-cursor'?'same':String(reads))};
     if(mode==='missing-cursor')delete body.cursor;
     if(mode==='malformed-item')body={items:[{...current,trashed_at:'2026-11-14T21:43:00Z'},null],cursor:null};
    }
   }else body={...current,trashed_at:null};
   return new Response(JSON.stringify(body),{status});
  }});
  if(mode==='large'){assert.equal(result.status,'verified');assert.equal(reads,101);assert.equal(mutations,1);assert.deepEqual(hints(result.lookup),{by_id:false,by_name:false,node:null});}
  else {assert.equal(result.status,'failed');assert.equal(mutations,0);if(mode==='exhausted'){assert.equal(reads,1000);assert.match(result.message,/too large to check/);}}
 }
 console.log('Restore checks passed: one-request lookup, large Trash, malformed/repeated/exhausted pagination.');
})().catch(e=>{console.error(e);process.exitCode=1;});

// Execute the actual listing fetch: bounded retry, slim rows, and preserved validation shape.
(async()=>{
 const template=withReader('listing.js');
 const fields=['id','name','file_size_bytes','trashed_at'];
 const run=async(replies,args={})=>{
  let calls=0;const waits=[];
  const script=template.replace('__ARGS__',()=>JSON.stringify({url:'https://chatgpt.com/backend-api/files/library/nodes',authorization:'test',account:'acct',fields,...args}));
  const result=await vm.runInNewContext(script,{location:{origin:'https://chatgpt.com'},TextDecoder,AbortSignal,clearTimeout,setTimeout:(fn,ms)=>{if(ms<30000){waits.push(ms);fn();}return 0;},fetch:async(url,options)=>{
   assert.equal(options.method,args.body?'POST':'GET');if(args.body){assert.deepEqual(JSON.parse(options.body),args.body);assert.equal(options.headers['Content-Type'],'application/json');}assert.equal(options.headers.Authorization,'test');assert.equal(options.headers['ChatGPT-Account-ID'],'acct');
   const reply=replies[Math.min(calls++,replies.length-1)];
   assert.equal(options.headers['X-GPT-File-Browser'],'1');
   return new Response(reply.text??JSON.stringify(reply.body),{status:reply.status,headers:reply.retryAfter?{'retry-after':reply.retryAfter}:{}});
  }});
  return {result,calls,waits};
 };
 const page={items:[{id:'libfile_a',name:'a.png',file_size_bytes:5,trashed_at:null,thumbnail:{url:'private'},owner:{email:'x'}},null],cursor:'next',site_projects:[1,2]};
 // Throttling is retried with backoff, then the page is reduced to the listed fields only.
 let r=await run([{status:429,retryAfter:'2'},{status:503},{status:200,body:page}]);
 assert.equal(r.calls,3);assert.deepEqual(r.waits,[2000,1000],'Retry-After is honoured, otherwise exponential backoff');
 assert.equal(r.result.status,200);
 assert.deepEqual(JSON.parse(JSON.stringify(r.result.body)),{items:[{id:'libfile_a',name:'a.png',file_size_bytes:5,trashed_at:null},null],cursor:'next'});
 // A persistent gateway error is reported after three retries rather than looping.
 r=await run([{status:502,body:{detail:'bad gateway'}}]);
 assert.equal(r.calls,4);assert.equal(r.result.status,502);
 // Other statuses are never retried, and a non-JSON error page still reports its status.
 r=await run([{status:403,text:'<html>challenge</html>'}]);
 assert.equal(r.calls,1);assert.equal(r.result.status,403);assert.equal(r.result.body,null);
 r=await run([{status:422,body:{detail:'limit too large'}}]);
 assert.equal(r.calls,1);assert.equal(r.result.status,422);
 // The slim copy must not invent pagination evidence the service did not send.
 r=await run([{status:200,body:{items:[]}}]);
 assert.equal(JSON.parse(JSON.stringify(r.result.body)).cursor,undefined,'A missing cursor stays missing');
 r=await run([{status:200,body:{items:'unexpected',cursor:null}}]);
 assert.equal(r.result.body.items,'unexpected','Unexpected shapes pass through for native validation');
 // Usage replies are not listings and are returned unchanged.
 r=await run([{status:200,body:{used_bytes:1,allowed_bytes:2}}],{fields:null});
 assert.deepEqual(JSON.parse(JSON.stringify(r.result.body)),{used_bytes:1,allowed_bytes:2});
 await assert.rejects(run([{status:200,text:'x'.repeat(2097153)}]),/too large/);
 await assert.rejects(vm.runInNewContext(template.replace('__ARGS__','{}'),{location:{origin:'https://example.test'}}),/Sign-in required/);
 await assert.rejects(run([{status:200,text:'é'.repeat(1048577)}]),/too large/);
 const trashBody={limit:50,cursor:null,include_hidden_files:true,trashed_only:true};
 r=await run([{status:429,retryAfter:'-8'},{status:200,body:page}],{url:'https://chatgpt.com/backend-api/files/library',body:trashBody});
 assert.deepEqual(r.waits,[500]);assert.equal(r.result.body.items[0].thumbnail,undefined);
 const postBody={limit:50,cursor:'next',include_hidden_files:true,trashed_only:false};
 r=await run([{status:503},{status:200,body:page}],{url:'https://chatgpt.com/backend-api/files/library',body:postBody});
 assert.equal(r.calls,2);assert.equal(r.result.status,200);assert.equal(r.result.body.items[0].id,'libfile_a');
 console.log('Listing fetch checks passed: GET/POST, exact read-only body, bounded retry, slim rows, validation shape.');
})().catch(e=>{console.error(e);process.exitCode=1;});

// Check that the read-only comparison uses the same bounded reader and cannot
// recapture its own requests. Only aggregate results leave the browser script.
(async()=>{
 const a={url:'https://chatgpt.com/backend-api/files/library/nodes',authorization:'test'};
 const script=withReader('listing_probe.js').replace('__PROBE_ARGS__',()=>JSON.stringify(a));
 const result=await vm.runInNewContext(script,{location:{origin:'https://chatgpt.com'},URL,TextDecoder,AbortSignal,performance,
  fetch:async(url,request)=>{
   assert.equal(request.headers['X-GPT-File-Browser'],'1');
   const items=url.includes('include_files=false')?[]:[current];
   return Response.json({items,cursor:null});
  }
 });
 assert.equal(result.baseline.files,1);assert.equal(result.file_comparison.changed,0);
 assert.equal(result.repeat_comparison.missing,0);
 assert(!JSON.stringify(result).includes(current.name));
 console.log('Read-only comparison returns matching aggregates.');
})().catch(e=>{console.error(e);process.exitCode=1;});

// Thumbnail callbacks must target the exact visible revision. No DOM scans
// or network requests are available in this harness.
{
 const hooks={row:[],before:[],after:[]},sent=[],window={addEventListener(){}};
 const box=()=>({dataset:{},classList:{add(){}},setAttribute(){},replaceChildren(img){this.image=img}});
 let intersect;
 const context=vm.createContext({window,renderHooks:hooks,viewMode:'files',stores:{files:{busy:false,complete:true}},
  document:{body:{append(){}},createElement:box,addEventListener(){}},$:()=>({}),send:cmd=>sent.push(cmd),
  IntersectionObserver:class {constructor(cb){intersect=cb} observe(){} unobserve(){} disconnect(){}},
  setTimeout,clearTimeout});
 vm.runInContext(source('thumbnails.js'),context);
 const original=box(),replacement=box(),f={id:'libfile_preview',name:'a.png',modified:'v1',mime:'image/png'};
 hooks.row[0](original,f);
 const visible=target=>intersect([{target,isIntersecting:true}]);
 visible(original);
 for(const before of hooks.before)before();
 hooks.row[0](replacement,{...f,modified:'v2'});
 visible(original);visible(replacement);
 assert.equal(sent.length,2);
 window.showPreview({...f,epoch:0,data:'old'});
 assert(!original.image&&!replacement.image);
 window.showPreview({...f,modified:'v2',epoch:0,data:'new'});
 assert.equal(replacement.image.src,'new');
 window.clearPreviews();
 visible(replacement);
 assert.equal(sent.length,2,'An entry from a previous epoch cannot restart loading');
 console.log('Thumbnail revision, detached row and epoch checks passed.');
}

// Hover lifecycle: opening, leaving during fetch, and cached re-entry.
{
 const handlers={},elements=[],sent=[],before=[];let timer;
 function element(){return {style:{},dataset:{},hidden:false,children:[],setAttribute(){},append(...v){this.children.push(...v)},replaceChildren(...v){this.children=v},getBoundingClientRect(){return {left:370,right:402,top:360,width:500,height:400}}};}
 const context=vm.createContext({document:{body:{append(){}},createElement(){const el=element();elements.push(el);return el;},addEventListener(n,f){handlers[n]=f}},window:{addEventListener(){}},innerWidth:1280,innerHeight:720,previewEpoch:0,previewKey:r=>JSON.stringify([r.id,r.modified||'']),send:v=>sent.push(v),renderHooks:{before},setTimeout:fn=>{timer=fn;return 1},clearTimeout:()=>{timer=null}});
 vm.runInContext(region('thumbnails.js','hover'),context);
 const box={...element(),isConnected:true,dataset:{id:'libfile_hover',name:'icon.png',modified:'',key:'["libfile_hover",""]'},closest(){return this},contains(other){return other===this}};
 handlers.pointerover({target:box});timer();assert.equal(JSON.parse(sent[0].slice(10)).full,true);
 const panel=elements[0];assert.equal(panel.id,'hover-preview');assert.equal(panel.hidden,false);
 handlers.pointerout({target:box,relatedTarget:null});assert.equal(panel.hidden,true);
 vm.runInContext('showHoverPreview({epoch:0,id:"libfile_hover",modified:null,data:"data:image/png;base64,test"})',context);
 assert.equal(panel.hidden,true,'Late image response must not reopen dismissed popup');
 handlers.pointerover({target:box});timer();assert.equal(panel.hidden,false);assert.equal(sent.length,1,'Cache avoids a repeated image request');
 assert.equal(panel.children[0].src,'data:image/png;base64,test');
 handlers.scroll();assert.equal(panel.hidden,true);
 vm.runInContext('hoverCache.clear()',context);
 handlers.pointerover({target:box});timer();const beforeBusy=sent.length;
 vm.runInContext('showHoverPreview({epoch:0,id:"libfile_hover",modified:null,data:null,retry:true})',context);
 assert.equal(vm.runInContext('hoverCache.size',context),0,'Busy response must not be cached as unavailable');
 timer();assert.equal(sent.length,beforeBusy+1,'A visible hover retries after capacity is released');
 handlers.pointerout({target:box,relatedTarget:null});
 vm.runInContext('showHoverPreview({epoch:0,id:"libfile_hover",modified:null,data:null,retry:true})',context);
 const beforeLeave=sent.length;timer();assert.equal(sent.length,beforeLeave,'No retry after leaving the thumbnail');
 // Retries are bounded: a load that keeps failing is eventually shown as unavailable.
 handlers.pointerover({target:box});timer();
 for(let i=0;i<10;i++){vm.runInContext('showHoverPreview({epoch:0,id:"libfile_hover",modified:null,data:null,retry:true})',context);timer();}
 vm.runInContext('showHoverPreview({epoch:0,id:"libfile_hover",modified:null,data:null,retry:true})',context);
 assert.equal(vm.runInContext('hoverCache.get(\'["libfile_hover",""]\')',context),null,'Retries stop after the limit');
 // The table announces a rebuild through its hook, which must dismiss the overlay.
 handlers.pointerover({target:box});timer();assert.equal(panel.hidden,false);
 assert.equal(before.length,1);before[0]();assert.equal(panel.hidden,true);

 console.log('Hover lifecycle checks passed: load, pointer leave, late response, cache, scroll dismissal, bounded retry.');
}

// Range selection follows the full sorted/filtered collection, across pages.
{
 const selected=new Set();const context=vm.createContext({selected});vm.runInContext(region('inventory.js','selection'),context);
 context.files=Array.from({length:110},(_,i)=>({id:String(i),action_blocked:i===50}));
 vm.runInContext('selectRange(files,"1",true,false);selectRange(files,"105",true,true)',context);
 assert.equal(selected.size,104);assert(!selected.has('50'));assert(selected.has('105'));
 vm.runInContext('selectRange(files,"100",false,true)',context);assert(!selected.has('100'));assert(selected.has('105'));
 vm.runInContext('selectRange(files.slice(106),"109",true,true)',context);assert(selected.has('109'));
 console.log('Shift-click checks passed: range, cross-page, deselection, blocked files, missing anchor.');
}

// Execute the actual image loader: a failed thumbnail must fall back to JPG content.
(async()=>{
 const template=embedded('preview.rs');
 for(const broken of ['http','network','decode']){
  const calls=[];let decoded=0;
  class ImageStub {naturalWidth=640;naturalHeight=480;set src(v){queueMicrotask(()=>{decoded++;if(broken==='decode'&&decoded===1)this.onerror();else this.onload();});}}
  class URLStub extends URL {static createObjectURL(){return 'blob:test'}static revokeObjectURL(){}}
  const script=template.replace('{args}',JSON.stringify({id:'libfile_jpg',name:'photo.JPG',mime:'application/octet-stream',bytes:5000000,full:false,authorization:'test'}));
  const data=await vm.runInNewContext(script,{location:{origin:'https://chatgpt.com'},URL:URLStub,Blob,AbortSignal,Image:ImageStub,setTimeout,clearTimeout,document:{createElement(){return {getContext(){return {drawImage(){}}},toDataURL(){return 'data:image/png;base64,decoded'}}}},fetch:async(url)=>{
   calls.push(url);
   if(url.includes('/thumbnail_url'))return {ok:true,json:async()=>({thumbnail_url:'https://chatgpt.com/thumb.jpg'})};
   if(url.includes('/content_url'))return {ok:true,json:async()=>({content_url:'https://chatgpt.com/original.jpg'})};
   if(url.endsWith('thumb.jpg')){if(broken==='network')throw Error('network');if(broken==='http')return {ok:false,headers:{get(){return null}}};}
   let read=false;return {ok:true,headers:{get(k){return k==='content-type'?'image/jpeg':null}},body:{getReader(){return {read:async()=>read?{done:true}:(read=true,{done:false,value:new Uint8Array([255,216,255])}),cancel:async()=>{}}}}};
  }});
  assert.equal(data,'data:image/png;base64,decoded');assert(calls.some(c=>c.endsWith('original.jpg')));
 }
 console.log('JPG fallback checks passed: HTTP failure, network error, decode failure, larger original.');
})().catch(e=>{console.error(e);process.exitCode=1;});

// Queue updates hide confirmed IDs and remove selection immediately, without dropping rows.
// The same context then exercises whole-collection filtering, sorting, and its cache.
{
 const selected=new Set(['a','b','next']);let rendered=0;
 const inputs={findfiles:'',typefilter:'all',folderfilter:''};
 const context=vm.createContext({window:{},selected,renderFiles(){rendered++},$:id=>({value:inputs[id]})});
 vm.runInContext('let selectionAnchor="a";'+region('inventory.js','queue'),context);
 context.window.showQueue({ids:['a','b'],batches:1,files:2});
 assert.deepEqual([...selected],['next']);assert.equal(vm.runInContext('selectionAnchor',context),null);
 assert.equal(vm.runInContext('reservedIds.has("a")',context),true);
 context.window.showQueue({ids:[],batches:0,files:0});
 assert.equal(vm.runInContext('reservedIds.size',context),0);assert.deepEqual([...selected],['next']);assert.equal(rendered,2);

 vm.runInContext(region('inventory.js','format'),context);
 vm.runInContext(region('inventory.js','summary'),context);
 const row=(id,name,extra={})=>({id,name,mime:'',parent:'',folder:false,bytes:null,modified:null,...extra});
 vm.runInContext('let viewMode="files",sortKey="name",sortDirection=1;const stores={files:{rows:new Map(),version:0},trash:{rows:new Map(),version:0}};function load(view,rows){stores[view].rows=new Map(rows.map(r=>[r.id,prepare(r)]));stores[view].version++}'+region('inventory.js','filter'),context);
 const ids=()=>vm.runInContext('filteredFiles().map(f=>f.id).join(",")',context);
 context.rows=[row('a','A'),row('next','Next')];vm.runInContext('load("files",rows)',context);
 context.window.showQueue({ids:['a'],batches:1,files:1});
 assert.equal(ids(),'next');
 context.window.showQueue({ids:[],batches:0,files:0});
 assert.equal(ids(),'a,next');

 // Natural name order, numeric size order, parsed dates; unknown values always sort last.
 context.rows=[row('f10','file10.txt',{bytes:5,modified:'2026-03-01T00:00:00Z'}),row('f2','File2.txt',{bytes:900,modified:'2026-01-01T00:00:00+00:00'}),row('none','zeta.bin'),row('dir','Folder',{folder:true})];
 vm.runInContext('load("files",rows)',context);
 assert.equal(ids(),'f2,f10,none','Folders are not listed; names sort naturally');
 vm.runInContext('sortKey="bytes";sortDirection=-1',context);assert.equal(ids(),'f2,f10,none');
 vm.runInContext('sortDirection=1',context);assert.equal(ids(),'f10,f2,none','Unknown size stays last in both directions');
 vm.runInContext('sortKey="modified";sortDirection=-1',context);assert.equal(ids(),'f10,f2,none');
 // The result is reused until something it depends on changes.
 assert.equal(vm.runInContext('filteredFiles()===filteredFiles()',context),true,'Unchanged inputs reuse the sorted result');
 context.before=vm.runInContext('filteredFiles()',context);
 inputs.findfiles='FILE2';assert.equal(ids(),'f2','Search is case-insensitive');
 inputs.findfiles='';inputs.typefilter='document';assert.equal(ids(),'f10,f2');
 inputs.typefilter='all';
 assert.equal(ids(),'f10,f2,none');
 assert.equal(vm.runInContext('filteredFiles()===before',context),true,'Clearing filters restores the cached order');
 const summary=()=>vm.runInContext('totals(stores.files)',context);
 const initial=summary();
 assert.equal(initial.files,3);assert.equal(initial.folders,1);assert.equal(initial.bytes,905);
 assert.equal(summary(),initial);
 inputs.findfiles='file';
 context.window.showQueue({ids:['f10'],batches:1,files:1});
 assert.equal(ids(),'f2');assert.equal(summary(),initial,'Reservations do not change inventory totals');
 context.window.showQueue({ids:[],batches:0,files:0});
 assert.equal(ids(),'f10,f2');
 inputs.findfiles='';assert.equal(ids(),'f10,f2,none');
 vm.runInContext('stores.files.rows.delete("f10");stores.files.version++',context);
 assert.equal(ids(),'f2,none');assert.equal(summary().bytes,900);assert.equal(summary().files,2);
 assert.equal(vm.runInContext('whenText({_time:null})',context),'Unknown');
 assert.equal(vm.runInContext('whenText({_time:0})',context),new Date(0).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}));
 // Folder filters include descendants and tolerate cyclic parent links.
 context.rows=[row('d1','Top',{folder:true,parent:'d3'}),row('d2','Inner',{folder:true,parent:'d1'}),row('d3','Loop',{folder:true,parent:'d2'}),row('x','x.txt',{parent:'d2'}),row('y','y.txt',{parent:'dz'}),row('z','z.txt',{parent:''})];
 vm.runInContext('load("files",rows);sortKey="name";sortDirection=1',context);
 inputs.folderfilter='d1';assert.equal(ids(),'x');
 inputs.folderfilter='d2';assert.equal(ids(),'x');
 inputs.folderfilter='';assert.equal(ids(),'x,y,z');
 // Trash is a separate store and ignores the Files folder filter.
 context.rows=[row('t','trashed.txt',{parent:'gone'})];inputs.folderfilter='d1';
 vm.runInContext('load("trash",rows);viewMode="trash"',context);assert.equal(ids(),'t');
 console.log('Queue UI and filter checks passed: unselection, hidden rows, sorting, search, folders, cache reuse.');

 const text=n=>vm.runInContext(`bytesText(${n})`,context);
 assert.equal(text(null),'Unknown');assert.equal(text(0),'0 B');assert.equal(text(999),'999 B');
 assert.equal(text(1536),(1.5).toLocaleString()+' KB');assert.equal(text(461.15*2**20),'461 MB');
 assert.equal(text(96.34*2**30),(96.3).toLocaleString()+' GB');assert.equal(text(1016*2**20),(0.99).toLocaleString()+' GB','No four-digit values');
 const kind=(name,mime='')=>vm.runInContext(`fileKind(${JSON.stringify({name,mime})})`,context);
 assert.equal(kind('a.CSV'),'sheet');assert.equal(kind('clip.mp4'),'video');assert.equal(kind('x','audio/mpeg'),'audio');
 assert.equal(kind('photo','image/png'),'image');assert.equal(kind('b.tar.gz'),'archive');assert.equal(kind('notes.md'),'document');assert.equal(kind('blob.bin'),'other');
 console.log('Formatting checks passed: byte sizes and file kinds.');
}

// Controlled-latency benchmark of production per-file scripts, with no network access.
// Rust tests enforce the scheduler cap; this checks that overlapping scripts retain
// their independent preflight, single mutation, and positive readback sequence.
(async()=>{
 async function benchmark(concurrency){
  const files=Array.from({length:8},(_,i)=>({...scanned,id:'libfile_parallel_'+i,file_id:'file_fixture_'+i,name:'fixture-'+i+'.txt'}));
  const states=new Map(files.map(f=>[f.id,{file:f,events:[],trashed:false}]));
  let next=0,active=0,peak=0;
  const fetch=async(url,req={})=>{
   await new Promise(resolve=>setTimeout(resolve,20));
   const method=req.method||'GET';
   const id=method==='POST'?JSON.parse(req.body).allowlist_ids[0]:decodeURIComponent(url.match(/\/files\/(libfile_[^/?]+)/)[1]);
   const state=states.get(id);assert(state);const f=state.file;
   const node={...current,id:f.id,file_id:f.file_id,name:f.name,trashed_at:state.trashed?new Date().toISOString():null};
   if(method==='DELETE'){
    assert.deepEqual(state.events,['preflight']);state.events.push('delete');state.trashed=true;
    return {status:200,json:async()=>({})};
   }
   if(method==='POST'){
    assert(state.trashed);state.events.push('verify');
    return Response.json({items:[node],cursor:null});
   }
   state.events.push('preflight');return Response.json(node);
  };
  const start=performance.now();
  await Promise.all(Array.from({length:concurrency},async()=>{
   while(next<files.length){
    const file=files[next++];active++;peak=Math.max(peak,active);
    const result=await vm.runInNewContext(changeScript({file,action:'trash',authorization:'test',lookup:{by_id:true,by_name:false,node:false}}),{location:{origin:'https://chatgpt.com'},URLSearchParams,TextDecoder,AbortSignal,Date,setTimeout,fetch});
    active--;assert.equal(result.status,'verified');assert.equal(result.node.id,file.id);
   }
  }));
  for(const state of states.values())assert.deepEqual(state.events,['preflight','delete','verify']);
  assert(peak<=concurrency);return {ms:Math.round(performance.now()-start),peak};
 }
 const serial=await benchmark(1),parallel=await benchmark(4);assert.equal(parallel.peak,4);
 console.log(`Checked deletion pipeline (mock network): serial ${serial.ms} ms, four in flight ${parallel.ms} ms; every file preflighted, sent once, and verified.`);
})().catch(e=>{console.error(e);process.exitCode=1;});

// Progress must not turn a sent request into success or release its reservation.
{
 const nodes=new Map(),made=[];
 const element=()=>{const el={style:{},append(){},replaceChildren(){},remove(){}};made.push(el);return el;};
 const $=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)};
 const reservedIds=new Set(['libfile_fixture']);
 const context=vm.createContext({window:{},document:{createDocumentFragment:element,createElement:element,getElementById:()=>null},$,reservedIds,reservedVersion:0,jobActive:false,queuedBatchCount:0,queuedFileCount:0,viewMode:'files',stores:{files:{rows:new Map()}},requestRender(){},updateActions(){}});
 vm.runInContext(region('inventory.js','batch_progress'),context);
 const data={id:1,action:'trash',active:true,offset:0,verified:0,attention:0,skipped:0,remaining:1,requests_sent:1,awaiting_confirmation:1,outcomes:[],confirmation_rows:[{id:'libfile_fixture',name:'fixture.png',verifying:true}]};
 $('job-list').hidden=true;
 context.window.showJob(data);
 assert(reservedIds.has('libfile_fixture'));
 assert.match($('job-text').textContent,/1 request sent.*0 confirmed in Trash/);
 assert.equal($('job-bar').style.width,'0%');assert.equal($('job-toggle').hidden,false);
 // A long backlog arrives as a bounded list plus a count, drawn as one summary row.
 made.length=0;context.window.showJob({...data,awaiting_confirmation:2000,confirmation_rows_more:1999});
 assert.equal(made.length,0,'Collapsed details must not allocate any DOM rows');
 $('job-list').hidden=false;
 vm.runInContext('paintJobDetails()',context);
 assert(made.some(el=>/^and 1.?999 more$/.test(el.textContent||'')),'The uncounted backlog is summarised');
 assert(made.length<20,'Drawing cost does not grow with the backlog');
 assert(reservedIds.has('libfile_fixture'));
 context.window.showJob({...data,active:false,verified:1,remaining:0,awaiting_confirmation:0,confirmation_rows:[],outcomes:[{id:'libfile_fixture',name:'fixture.png',status:'verified',message:'Verified'}]});
 assert(!reservedIds.has('libfile_fixture'));assert.equal($('job-bar').style.width,'100%');
 assert.equal(context.reservedVersion,0,'A verified removal from the source leaves the visible order intact');
 console.log('Split progress checks passed: sent is pending, verified releases reservations.');
}

// Exercise the complete inventory script with both views and a minimal local DOM.
{
 const nodes=new Map(),commands=[];
 const element=()=>({
  dataset:{},style:{},value:'',rows:[],children:[],classList:{toggle(){}},
  addEventListener(){},setAttribute(){},focus(){},remove(){},close(){this.open=false},showModal(){this.open=true},
  append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items}
 });
 const get=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)};
 get('typefilter').value='all';
 get('job-list').hidden=true;
 const window={},document={getElementById:get,createElement:element,createDocumentFragment:element,
  addEventListener(){},querySelectorAll(){return []}};
 const context=vm.createContext({window,document,send:cmd=>commands.push(cmd),Option:class {},
  ResizeObserver:class {observe(){}},performance,setTimeout,clearTimeout});
 const run=code=>vm.runInContext(code,context);
 run(source('inventory.js'));
 const diagnostic={status:200,method:'GET',path:'/files',schema:'shape'};
 window.appendEvidence(diagnostic);
 const entry=get('list').children[0];
 entry.onclick();
 window.appendEvidence(diagnostic);
 assert.equal(get('list').children[0],entry);
 assert.equal(get('detail').textContent,'shape');
 assert.equal(get('count').textContent,'2');
 window.showEvidence([]);
 assert(get('save').disabled && !get('count').textContent);
 assert.notEqual(get('detail').textContent,'shape');
 run('stores.files.busy=true');
 get('nav-trash').onclick();
 assert(!commands.includes('load_trash'),'Switching views must not start a conflicting listing');
 assert.equal(get('scanall').disabled,true);
 run('selected.add("fixture");startScan()');
 assert(run('selected.has("fixture")'),'Blocked scan preserves selection');
 run('stores.files.busy=false;stores.trash.busy=true');
 get('nav-files').onclick();
 assert.equal(get('scanall').disabled,true);
 get('findfiles').value='prior search';
 window.showReview({nonce:123,action:'trash',files:[{name:'prior.txt',bytes:null}]});
 assert.match(get('review-total').textContent,/unknown size/);
 window.showJob({id:1,action:'trash',active:true,offset:0,verified:1,attention:0,skipped:0,remaining:1,
  outcomes:[{name:'prior.txt',status:'verified',id:'prior',message:'ok'}]});
 assert.equal(get('job-list').children.length,0);
 get('job-toggle').onclick();
 assert(get('job-list').children.length,'Expanding must show results received while collapsed');
 run('stores.files.rows.set("prior",{id:"prior"});stores.trash.rows.set("other",{id:"other"})');
 window.invalidateContext();
 assert.equal(get('findfiles').value,'');
 assert.equal(get('review-dialog').open,false);
 assert.equal(get('review-files').children.length,0);
 assert.equal(get('job-list').children.length,0);
 assert.equal(get('job').hidden,true);
 assert(run('!jobActive && !job && !stores.files.rows.size && !stores.trash.rows.size && !selected.size'));
 assert.equal(get('scanall').disabled,false);
 const header=get('selectfiltered');
 run(`for (const id of ['a','b','blocked']) {
   stores.files.rows.set(id,prepare({id,name:id,mime:'text/plain',bytes:1,action_blocked:id==='blocked'}));
 } stores.files.version++;
 selectRange(filteredFiles(),'a',true,false);paintSelection()`);
 assert(header.indeterminate && !header.checked && !header.disabled);
 run('selectRange(filteredFiles(),"b",true,true);paintSelection()');
 assert(header.checked && !header.indeterminate,'Blocked rows do not prevent select-all');
 get('findfiles').value='blocked';
 run('paintSelection()');
 assert(header.disabled && !header.checked && !header.indeterminate,'Hidden selections do not count');
 run('selected.clear();paintSelection()');
 assert(header.disabled,'No selectable rows even with empty selection');
 get('findfiles').value='';
 run('stores.files.rows.delete("b");stores.files.version++;selectRange(filteredFiles(),"a",true,false);paintSelection()');
 assert(header.checked && !header.disabled,'New snapshot must discard the previous selection index');
 // Simulate the actual native order: queue first, destination/source patches, then outcome.
 const item=(id,bytes,extra={})=>({id,name:id,bytes,mime:'text/plain',parent:'',...extra});
 const patch=(view,upsert,remove=[])=>window.patchView({view,upsert,remove});
 window.showInventory({complete:true,busy:false,rows:[item('a',2),item('b',null),item('c',3)]});
 run('reservedIds=new Set(["b","c"]);reservedVersion++;selected.clear()');
 const initialOrder=run('filteredFiles()'),folderVersion=run('stores.files.folderVersion');
 assert.equal(run('totals(stores.files).unknown'),1);
 patch('trash',[item('b',null)]);
 patch('files',[],['b']);
 const result=(id,status,offset)=>window.showJob({id:2,action:'trash',active:!offset,offset,verified:1,attention:0,skipped:offset,remaining:1-offset,
  outcomes:[{id,name:id,status,message:'done'}]});
 result('b','verified',0);
 assert.equal(run('filteredFiles()'),initialOrder);
 assert.equal(run('totals(stores.files).unknown'),0);
 assert.equal(run('totals(stores.files).bytes'),5);
 assert.equal(run('totals(stores.trash).unknown'),1);
 result('c','skipped',1);
 assert.equal(run('filteredFiles().length'),2,'Skipped rows become visible again');
 assert.equal(run('jobOutcomes.length'),2);
 patch('files',[item('a',8),item('a',9)]);
 assert.equal(run('totals(stores.files).bytes'),12);
 assert.equal(run('stores.files.folderVersion'),folderVersion);
 patch('files',[item('dir',null,{folder:true})]);
 assert.equal(run('totals(stores.files).folders'),1);
 assert.equal(run('stores.files.folderVersion'),folderVersion+1);
 run('selected.add("a");selectionAnchor="a"');
 patch('files',[item('a',9,{action_blocked:true,native_only:true})]);
 assert(run('!selected.size && selectionAnchor === null'));
 window.invalidateContext();
 assert.equal(run('jobOutcomes.length'),0);
 window.showInventory({complete:true,busy:false,rows:[item('queued',4)]});
 window.showQueue({ids:['queued'],files:1,batches:1});
 assert(get('empty-action').hidden && /in the queue/.test(get('empty-title').textContent));
 window.invalidateContext();
 console.log('Inventory shell checks passed: conflicting listings, review sizes and sign-in reset.');
}
