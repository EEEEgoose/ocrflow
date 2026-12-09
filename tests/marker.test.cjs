const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {PDFDocument}=require('../vendor/pdf-lib/pdf-lib.min.js');
function setup(){
 const prefs=new Map(),calls=[];
 const inputPDF=(async()=>{const pdf=await PDFDocument.create();pdf.addPage().drawText('First page');pdf.addPage().drawText('Second page');return pdf.save();})();
 let result={success:true,output:'{0}'+'-'.repeat(48)+'\n\n# Title\n\nText[^a].\n\n![Figure](figure.png)\n\n[^a]: Footnote\n\n{1}'+'-'.repeat(48)+'\n\nSecond page.',images:{'figure.png':btoa('image')},metadata:{page_stats:[{page_id:0},{page_id:1}]}};
 const state=(status,completed=0,stage='ocr')=>({job_id:'job1',status,stage,detail:stage,progress:{completed,total:2,unit:'页'}});
 const states=[state('running',0),state('running',1),state('running',2,'structure'),state('completed',2)];
 const response=data=>({ok:true,status:200,text:async()=>JSON.stringify(data)});
 const context={TextDecoder,Uint8Array,AbortController,FormData,Blob,URL,atob,btoa,setTimeout,clearTimeout,
  Zotero:{Prefs:{get:key=>prefs.get(key)},getMainWindow:()=>({AbortController,FormData,Blob,crypto}),debug:()=>{}},IOUtils:{read:async()=>inputPDF},
  fetch:async(url,options)=>{calls.push({url,options});if(url.endsWith('/openapi.json'))return response({paths:{'/v1/parse/jobs':{post:{}}}});if(options.method==='POST')return response(state('queued'));if(options.method==='DELETE')return response(state('canceled'));if(url.endsWith('/result'))return response(result);return response(states.shift()||state('completed',2));}};
 vm.createContext(context);for(const name of ['prompts.js','docflow.js','marker.js','workflow.js','document.js','layout.js','paddleocr.js','ocr-sources.js','collation.js'])vm.runInContext(fs.readFileSync(name,'utf8'),context);
 const m=context.DocFlow;m.refreshParseQueueDialog=()=>{};m.getPDFLibrary=()=>({PDFDocument});m.delayParsePoll=async()=>{};
 const attachment={id:1,attachmentFilename:'scan.pdf',getFilePath:async()=>'/scan.pdf'};
 const settings={parserService:'marker',markerSettings:{baseURL:'http://marker.test/',token:'test-token',mode:'balanced',forceOCR:true},timeoutMS:1000};
 return {m,context,prefs,calls,attachment,settings,states,state,response,setResult:value=>result=value};
}

test('Marker uploads the whole PDF once, polls real stages and downloads one full result',async()=>{
 const s=setup(),statuses=[];const result=await s.m.parseAttachmentWithMineru(s.attachment,s.settings,{signal:new AbortController().signal,onStatus:status=>statuses.push(status)});
 const uploads=s.calls.filter(c=>c.options.method==='POST');assert.equal(uploads.length,1);assert.equal(uploads[0].url,'http://marker.test/v1/parse/jobs');const form=uploads[0].options.body;
 assert.equal(form.get('file').name,'scan.pdf');assert.equal((await PDFDocument.load(await form.get('file').arrayBuffer())).getPageCount(),2);assert.equal(form.get('paginate_output'),'true');assert.equal(form.get('force_ocr'),'true');assert.equal(form.get('mode'),'balanced');assert.equal(uploads[0].options.headers.Authorization,'Bearer test-token');
 assert(statuses.some(row=>row.jobID==='job1'&&row.pageProgress?.completed===1));assert(statuses.some(row=>row.phase==='Marker · structure'&&row.pageProgress.completed===2));assert.equal(s.calls.at(-1).url,'http://marker.test/v1/parse/jobs/job1/result');
 const queued=statuses.find(row=>row.phase==='Marker · queued');assert.equal(queued.pageProgress,null);assert.match(queued.displayText,/尚未开始识别/);assert(!queued.displayText.includes('0/2'));
 assert.deepEqual(Array.from(result.document.pages,p=>p.page),[1,2]);assert(result.markdownText.includes('docflow-image://img-1'));assert(result.markdownText.includes('[^1]: Footnote'));assert.equal(result.embeddedImages[0].bytes.length,5);assert.equal(result.rawFiles[0].name,'response.json');assert.equal(JSON.parse(result.rawFiles[0].text).metadata.page_stats.length,2);
});

test('a known job resumes without uploading or reading the original PDF again',async()=>{
 const s=setup();s.states.splice(0,s.states.length,s.state('completed',2));s.context.IOUtils.read=()=>{throw Error('must not read PDF');};
 await s.m.parseWithMarker(s.attachment,s.settings,{jobID:'job1'});assert(!s.calls.some(c=>c.options.method==='POST'));assert.equal(s.calls[0].url,'http://marker.test/v1/parse/jobs/job1');
});

test('original-layout HTML requests geometry with the same Marker job and keeps its Markdown output',async()=>{
 const s=setup();
 s.setResult({success:true,output:'Original recognized text.',images:{},layout:{children:[{bbox:[0,0,600,800],children:[{block_type:'Text',html:'<p>Original recognized text.</p>',bbox:[10,20,500,40]}]}]}});
 const result=await s.m.parseWithMarker(s.attachment,{...s.settings,outputFormat:'html'});
 assert.equal(s.calls.filter(c=>c.options.method==='POST').length,1);
 assert.equal(s.calls.find(c=>c.options.method==='POST').options.body.get('include_layout'),'true');
 assert(result.markdownText.includes('Original recognized text.'));assert.equal(result.document.layout[0].regions[0].text,'Original recognized text.');
 assert(JSON.parse(result.rawFiles[0].text).layout);
});

test('Markdown-layout HTML does not request extra Marker geometry',async()=>{
 const s=setup();await s.m.parseWithMarker(s.attachment,{...s.settings,outputFormat:'html',htmlLayout:'markdown'});
 assert.equal(s.calls.find(c=>c.options.method==='POST').options.body.get('include_layout'),null);
});
test('temporary polling and result download outages reconnect without reuploading',async()=>{
 const s=setup(),fetch=s.context.fetch,statuses=[];let pollFailures=0,resultFailures=0;
 s.context.fetch=async(url,options)=>{
  if(options.method!=='POST'&&!url.endsWith('/result')&&pollFailures++===0)throw new TypeError('NetworkError when attempting to fetch resource.');
  if(url.endsWith('/result')&&resultFailures++===0)return {ok:false,status:503,text:async()=> 'restarting'};
  return fetch(url,options);
 };
 const result=await s.m.parseWithMarker(s.attachment,s.settings,{onStatus:row=>statuses.push(row)});
 assert(result.markdownText);assert.equal(s.calls.filter(row=>row.options.method==='POST').length,1);assert.equal(statuses.filter(row=>row.phase==='Marker · reconnecting').length,2);assert(statuses.filter(row=>row.phase==='Marker · reconnecting').every(row=>row.jobID==='job1'));
});
test('a persistent outage retains the original task for continuation and never submits another upload',async()=>{
 const s=setup(),fetch=s.context.fetch,statuses=[];let attempts=0;
 s.context.fetch=async(url,options)=>{if(options.method==='POST')return fetch(url,options);attempts++;throw new TypeError('NetworkError');};
 await assert.rejects(()=>s.m.parseWithMarker(s.attachment,s.settings,{onStatus:row=>statuses.push(row)}),error=>error.name==='MarkerConnectionError'&&error.message.includes('job1'));
 assert.equal(attempts,4);assert.equal(s.calls.filter(row=>row.options.method==='POST').length,1);assert.equal(statuses.filter(row=>!('markerSlots' in row)).at(-1).phase,'Marker · reconnecting');
 s.context.fetch=fetch;s.states.splice(0,s.states.length,s.state('completed',2));s.context.IOUtils.read=()=>{throw Error('must not reread PDF')};
 await s.m.parseWithMarker(s.attachment,s.settings,{jobID:'job1'});assert.equal(s.calls.filter(row=>row.options.method==='POST').length,1);
});
test('reconnecting an existing task is cancelable and does not turn cancellation into a retry',async()=>{
 const s=setup(),controller=new AbortController();let attempts=0;
 s.context.fetch=async()=>{attempts++;throw new TypeError('NetworkError')};
 s.m.delayParsePoll=async(_ms,{signal})=>{controller.abort();signal.throwIfAborted()};
 await assert.rejects(()=>s.m.parseWithMarker(s.attachment,s.settings,{jobID:'job1',signal:controller.signal}));assert.equal(attempts,1);assert.equal(s.calls.length,0);
});

test('failed jobs expose the error without downloading a partial result',async()=>{
 const s=setup();s.states.splice(0,s.states.length,{...s.state('failed',1),error:'GPU out of memory'});
 await assert.rejects(()=>s.m.parseWithMarker(s.attachment,s.settings),/GPU out of memory/);assert(!s.calls.some(c=>c.url.endsWith('/result')));
});

test('cancellation during submission retains the returned job ID and cancels that exact server task',async()=>{
 const s=setup(),controller=new AbortController();let began,release;const started=new Promise(r=>began=r),gate=new Promise(r=>release=r);const statuses=[];
 const fetch=s.context.fetch;s.context.fetch=async(url,options)=>{if(options.method==='POST'){began();await gate;}return fetch(url,options);};
 const running=s.m.parseWithMarker(s.attachment,s.settings,{signal:controller.signal,onStatus:row=>statuses.push(row)});await started;controller.abort();release();await assert.rejects(running);assert(statuses.some(row=>row.jobID==='job1'));
 await s.m.finishParseQueueCancellation({kind:'parse',started:true,settings:s.settings,cancelSettings:s.settings,cancelJobID:'job1'});
 const cancel=s.calls.find(c=>c.options.method==='DELETE');assert.equal(cancel.url,'http://marker.test/v1/parse/jobs/job1');assert.equal(s.calls.filter(c=>c.options.method==='POST').length,1);
});

test('request timeout aborts the upload; wait timeout preserves its job for continuation',async()=>{
 const s=setup();let expire,sent;const started=new Promise(r=>sent=r);s.context.setTimeout=fn=>{expire=fn;return 1;};s.context.clearTimeout=()=>{};
 s.context.fetch=async(url,options)=>{s.calls.push({url,options});sent();return new Promise((_r,reject)=>options.signal.addEventListener('abort',()=>reject(Error('aborted'))));};
 const running=s.m.parseWithMarker(s.attachment,s.settings);await started;expire();await assert.rejects(running,/超时/);assert(s.calls[0].options.signal.aborted);
 const t=setup();let clock=0;t.context.Date={now:()=>clock+=100};const reports=[];
 await assert.rejects(()=>t.m.parseWithMarker(t.attachment,{...t.settings,localJobTimeoutMS:50},{onStatus:row=>reports.push(row)}),{name:'MarkerJobWaitTimeout'});assert(reports.some(row=>row.jobID==='job1'));assert(!t.calls.some(c=>c.options.method==='DELETE'));
});

test('connection testing requires jobs API and rejects GUI addresses',async()=>{
 const s=setup();const result=await s.context.OCRFlowMarker.testConnection('http://marker.test/marker/upload','');assert.equal(result.endpoint,'http://marker.test/v1/parse/jobs');assert.equal(s.calls[0].options.body,undefined);
 s.context.fetch=async()=>({ok:true,text:async()=>'<html>Streamlit</html>'});await assert.rejects(()=>s.context.OCRFlowMarker.testConnection('http://gui.test'),/Streamlit/);
 s.context.fetch=async()=>s.response({paths:{'/marker/upload':{post:{}}}});await assert.rejects(()=>s.context.OCRFlowMarker.testConnection('http://old.test'),/任务与进度/);
});

test('Marker is an independent captured source and cannot duplicate Surya in dual OCR',()=>{
 const s=setup(),sources=s.context.OCRFlowSources;s.prefs.set('extensions.docflow.marker.url','http://original.test');const config={collationEnabled:false};s.m.captureOCRSettings(config);s.prefs.set('extensions.docflow.marker.url','http://changed.test');assert.equal(config.markerSettings.baseURL,'http://original.test');
 assert(!sources.valid('marker','marker',[]));assert(sources.valid('marker','paddle-cloud',[]));assert(!sources.valid('marker','ai:surya:1',[{id:'surya',llmModel:'datalab-to/surya-ocr-2'}]));
});

test('a missing server job is resubmitted once and can still be polled',async()=>{
 const s=setup(),fetch=s.context.fetch;let first=true;
 s.context.fetch=async(url,options)=>{if(first){first=false;return {ok:false,status:404,text:async()=> 'missing job'};}return fetch(url,options);};
 await s.m.parseWithMarker(s.attachment,s.settings,{jobID:'missing'});assert.equal(s.calls.filter(c=>c.options.method==='POST').length,1);assert(s.calls.some(c=>c.url.endsWith('/result')));
});

test('canceling during a status request aborts polling without uploading again',async()=>{
 const s=setup(),fetch=s.context.fetch,controller=new AbortController();let began;const started=new Promise(r=>began=r);
 s.context.fetch=async(url,options)=>{if(options.method==='POST')return fetch(url,options);s.calls.push({url,options});began();return new Promise((_r,reject)=>options.signal.addEventListener('abort',()=>reject(Error('poll aborted'))));};
 const running=s.m.parseWithMarker(s.attachment,s.settings,{signal:controller.signal});await started;controller.abort();await assert.rejects(running,{name:'AbortError'});assert.equal(s.calls.filter(c=>c.options.method==='POST').length,1);assert(s.calls.at(-1).options.signal.aborted);
});
test('the upload carries a client-chosen job ID reported before the request is sent',async()=>{
 const s=setup(),statuses=[];let sentAfter=null;const fetch=s.context.fetch;
 s.context.fetch=async(url,options)=>{if(options.method==='POST')sentAfter=statuses.at(-1);return fetch(url,options);};
 await s.m.parseWithMarker(s.attachment,s.settings,{onStatus:row=>statuses.push(row)});
 const id=s.calls.find(c=>c.options.method==='POST').options.body.get('job_id');
 assert.match(id,/^[a-f0-9]{32}$/);assert.equal(sentAfter.stage,'uploading');assert.equal(sentAfter.submitJobID,id);
 const t=setup(),rows=[];t.context.fetch=async(url,options)=>options.method==='POST'?{ok:false,status:400,text:async()=> 'bad'}:fetch(url,options);
 await assert.rejects(()=>t.m.parseWithMarker(t.attachment,t.settings,{onStatus:row=>rows.push(row)}),/400/);assert.equal(rows.filter(row=>!('markerSlots' in row)).at(-1).stage,'rejected');
});
test('cancelling before the upload is sent terminates without contacting the server',async()=>{
 const s=setup(),task={kind:'parse',started:true,settings:s.settings,phase:'提交 Marker 任务',stage:'submitting'};
 await s.m.finishParseQueueCancellation(task);
 assert.equal(task.state,'canceled');assert.equal(task.cancelFailed,false);assert.equal(s.calls.length,0);
});
test('an upload without a response is cancelled by its client-chosen job ID',async()=>{
 const s=setup(),id='b'.repeat(32),task={kind:'parse',started:true,settings:s.settings,phase:'提交 Marker 任务',stage:'uploading',submitJobID:id};
 await s.m.finishParseQueueCancellation(task);
 assert.equal(s.calls.find(c=>c.options.method==='DELETE').url,'http://marker.test/v1/parse/jobs/'+id);assert.equal(task.cancelFailed,false);assert.match(task.detail,/服务端任务已终止/);
});
test('a missing client-chosen job is confirmed only when the server supports client job IDs',async()=>{
 const id='c'.repeat(32),schema=fields=>({paths:{'/v1/parse/jobs':{post:{requestBody:{content:{'multipart/form-data':{schema:{$ref:'#/components/schemas/Body'}}}}}}},components:{schemas:{Body:{properties:fields}}}});
 for(const [fields,pattern] of [[{file:{},job_id:{}},/未收到完整文件/],[{file:{}},/请在 Marker 服务端检查/]]){
  const s=setup(),task={kind:'parse',started:true,settings:s.settings,phase:'提交 Marker 任务',stage:'uploading',submitJobID:id};
  s.context.fetch=async(url,options)=>{s.calls.push({url,options});return options.method==='DELETE'?{ok:false,status:404,text:async()=> 'missing'}:s.response(schema(fields));};
  await s.m.finishParseQueueCancellation(task);
  assert.equal(task.state,'canceled');assert.equal(task.cancelFailed,false,'never left in a retry loop');assert.match(task.detail,pattern);
 }
});
test('an unreachable server leaves a client-chosen job cancellation retryable',async()=>{
 const s=setup(),task={kind:'parse',started:true,settings:s.settings,phase:'提交 Marker 任务',stage:'uploading',submitJobID:'d'.repeat(32)};
 s.context.fetch=async()=>{throw new TypeError('NetworkError');};
 await s.m.finishParseQueueCancellation(task);assert.equal(task.cancelFailed,true);assert.match(task.detail,/可重试终止/);
});
test('a task stuck by an earlier version without any job ID can be terminated on retry',async()=>{
 const s=setup(),task={kind:'parse',started:true,settings:s.settings,phase:'提交 Marker 任务',stage:'submitting',cancelFailed:true,error:'提交请求未返回任务 ID，无法确认服务端是否已接收文件'};
 await s.m.finishParseQueueCancellation(task);
 assert.equal(task.state,'canceled');assert.equal(task.cancelFailed,false);assert.match(task.detail,/请在 Marker 服务端检查/);assert.equal(s.calls.length,0);
 assert(s.m.canClearParseQueueTask(task));
});
test('queued Marker status clears upload progress and retains its job ID before rendering',async()=>{
 const s=setup(),task={attachment:s.attachment,settings:s.settings,controller:new AbortController()};
 s.m.parseAttachmentWithMineru=async(_attachment,_settings,{onStatus})=>{
  onStatus({phase:'提交 Marker 任务',pageProgress:{completed:0,total:2,unit:'页'}});assert.equal(task.progress.total,2);
  s.m.setTaskStep=()=>{throw Error('controlled view closed')};
  onStatus({phase:'Marker · queued',jobID:'job1',pageProgress:null});
 };
 await assert.rejects(()=>s.m.runParseTask(task),/controlled view closed/);assert.equal(task.jobID,'job1');assert.equal(task.cancelJobID,'job1');assert.equal(task.progress,null);
});


test('dual OCR lists both Marker profiles and captures the explicitly selected connection',()=>{
 const s=setup(),sources=s.context.OCRFlowSources;
 const choices=sources.choices([]).filter(row=>row.value.startsWith('marker'));
 assert.deepEqual(Array.from(choices,row=>row.value),['marker-cloud','marker-local']);
 assert(!sources.valid('marker-cloud','marker-local',[]));assert(sources.valid('marker-cloud','mineru-local',[]));
 s.prefs.set('extensions.docflow.marker.apiType','cloud');
 s.prefs.set('extensions.docflow.marker.url','http://local.test');s.prefs.set('extensions.docflow.marker.token','local-key');
 s.prefs.set('extensions.docflow.marker.cloud.url','https://cloud.test/api/v1');s.prefs.set('extensions.docflow.marker.cloud.token','cloud-key');
 const local=s.m.sourceSettings('marker-local',{}),cloud=s.m.sourceSettings('marker-cloud',{});
 assert.equal(local.markerSettings.apiType,'local');assert.equal(local.markerSettings.baseURL,'http://local.test');assert.equal(local.markerSettings.token,'local-key');
 assert.equal(cloud.markerSettings.apiType,'cloud');assert.equal(cloud.markerSettings.baseURL,'https://cloud.test/api/v1');assert.equal(cloud.markerSettings.token,'cloud-key');
 s.prefs.set('extensions.docflow.marker.apiType','local');assert.equal(cloud.markerSettings.apiType,'cloud');
 assert.equal(s.m.sourceSettings('marker',{}).markerSettings.apiType,'local');
});

test('explicit Marker PDF defaults capture their own API regardless of the service tab mode',()=>{
 const s=setup(),branch=s.m.PREF_BRANCH;
 s.prefs.set(branch+'marker.apiType','local');s.prefs.set(branch+'marker.url','http://local.example');
 s.prefs.set(branch+'marker.cloud.url','https://cloud.example/api/v1');
 s.prefs.set(branch+'parserService','marker-cloud');
 const cloud=s.m.getSettings();assert.equal(cloud.parserService,'marker');assert.equal(cloud.markerSettings.apiType,'cloud');
 assert.equal(cloud.markerSettings.baseURL,'https://cloud.example/api/v1');
 s.prefs.set(branch+'parserService','marker-local');s.prefs.set(branch+'marker.apiType','cloud');
 const local=s.m.getSettings();assert.equal(local.parserService,'marker');assert.equal(local.markerSettings.apiType,'local');
 assert.equal(local.markerSettings.baseURL,'http://local.example');
 assert.equal(cloud.markerSettings.apiType,'cloud');
});

function partsSetup({pages=250,fail=null}={}){
 const s=setup(),jobs=new Map(),uploads=[],reads={count:0};
 s.m.delayParsePoll=async(_ms,{signal}={})=>{await new Promise(resolve=>setImmediate(resolve));signal?.throwIfAborted();};
 const pdf=(async()=>{const doc=await PDFDocument.create();for(let i=0;i<pages;i++)doc.addPage([200,200]);return doc.save();})();
 s.context.IOUtils.read=async()=>{reads.count++;return pdf;};
 s.context.fetch=async(url,options={})=>{
  s.calls.push({url,options});
  if(options.method==='POST'){
   const form=options.body,id=form.get('job_id'),count=(await PDFDocument.load(await form.get('file').arrayBuffer())).getPageCount();
   uploads.push({id,name:form.get('file').name,count});jobs.set(id,{count,polls:0});return s.response({job_id:id,status:'queued',stage:'queued',progress:{completed:0,total:0}});
  }
  const id=decodeURIComponent(url.match(/jobs\/([^/]+)/)[1]),job=jobs.get(id);
  if(!job)return {ok:false,status:404,text:async()=> 'missing'};
  if(options.method==='DELETE')return s.response({job_id:id,status:'canceled'});
  if(url.endsWith('/result'))return s.response({success:true,images:{'_page_0_Figure_1.jpeg':btoa('img-'+id)},
   output:Array.from({length:job.count},(_,page)=>`{${page}}${'-'.repeat(48)}\n\n${page?'':'![](_page_0_Figure_1.jpeg)\n\n'}Page ${page} of ${id}.`).join('\n\n'),
   layout:{children:[{bbox:[0,0,200,200],children:[{block_type:'Picture',html:'<img src="_page_0_Figure_1.jpeg">',bbox:[1,1,9,9]}]}]}});
  const status=fail?.(id,job)||(++job.polls>1?'completed':'running');
  return s.response({job_id:id,status,stage:status,error:status==='failed'?'GPU out of memory':'',progress:{completed:status==='completed'?job.count:1,total:job.count,unit:'页'}});
 };
 return {...s,uploads,reads,jobs};
}

test('Marker splits a long PDF into parts of 100 pages and merges pages, images and layout in order',async()=>{
 const s=partsSetup(),statuses=[],state={},checkpoints=[];
 const result=await s.m.parseWithMarker(s.attachment,{...s.settings,outputFormat:'html'},{markerState:state,onStatus:row=>statuses.push(row),checkpoint:async()=>checkpoints.push(JSON.stringify(state.parts?.map(part=>!!part.result)))});
 assert.deepEqual(s.uploads.map(row=>row.count),[100,100,50]);
 assert.deepEqual(s.uploads.map(row=>row.name),['scan-pages-1-100.pdf','scan-pages-101-200.pdf','scan-pages-201-250.pdf']);
 assert.equal(s.reads.count,1);assert.equal(s.calls.filter(row=>row.options.method==='DELETE').length,0);
 assert.deepEqual(Array.from(result.document.pages,page=>page.page),Array.from({length:250},(_,index)=>index+1));
 assert(result.markdownText.includes('Page 49 of '+s.uploads[2].id));
 assert.equal(result.markdownText.match(/<!--ocrflow-page:201(?:\D|$)/g).length,1);
 assert.deepEqual(Array.from(result.embeddedImages,image=>new TextDecoder().decode(image.bytes)),s.uploads.map(row=>'img-'+row.id));
 for(const n of [1,2,3])assert(result.markdownText.includes('docflow-image://img-'+n));
 assert.deepEqual(Array.from(result.document.layout,page=>page.page),[1,101,201]);
 assert.deepEqual(Array.from(result.document.layout,page=>page.regions[0].text),['![](docflow-image://img-1)','![](docflow-image://img-2)','![](docflow-image://img-3)']);
 assert.deepEqual(Array.from(result.rawFiles,file=>file.name),['part-1-response.json','part-2-response.json','part-3-response.json']);
 assert(statuses.some(row=>row.pageProgress?.completed===101&&row.pageProgress.total===250));
 assert(statuses.some(row=>row.parts?.length===3&&row.parts[0].state==='done'&&row.parts[1].state==='running'));
 assert(statuses.some(row=>/第 2\/3 部分（第 101–200 页）/.test(row.displayText||'')));
 assert(checkpoints.includes('[true,false,false]'));assert.equal(state.parts,undefined);
});

test('a resumed long Marker task keeps finished parts and continues the current job without uploading it again',async()=>{
 const s=partsSetup();let failing=true;
 s.context.fetch=(fetch=>async(url,options={})=>{const response=await fetch(url,options);
  if(failing&&options.method==='POST'&&s.uploads.length===2){failing=false;throw Object.assign(new TypeError('NetworkError'),{});}return response;})(s.context.fetch);
 const state={};
 await assert.rejects(s.m.parseWithMarker(s.attachment,{...s.settings,markerConcurrency:1},{markerState:state}),/NetworkError/);
 assert.equal(s.uploads.length,2);assert(state.parts[0].result);assert.equal(state.parts[1].jobID,undefined);assert.equal(state.parts[1].submitJobID,s.uploads[1].id);
 const result=await s.m.parseWithMarker(s.attachment,{...s.settings,markerConcurrency:1},{markerState:state,jobID:s.uploads[0].id});
 assert.deepEqual(s.uploads.map(row=>row.count),[100,100,50],'part 2 reached the server and is not uploaded again');
 assert.equal(result.document.pages.length,250);
});

test('a failed part is submitted again on retry while finished parts are reused',async()=>{
 // The server keeps a failed job failed; only the second part's first job fails.
 const s=partsSetup({fail:id=>id===s.uploads[1]?.id?'failed':null});const state={};
 await assert.rejects(s.m.parseWithMarker(s.attachment,{...s.settings,markerConcurrency:1},{markerState:state}),/GPU out of memory/);
 assert.equal(s.uploads.length,2);assert(state.parts[0].result);
 await s.m.parseWithMarker(s.attachment,{...s.settings,markerConcurrency:1},{markerState:state});
 assert.deepEqual(s.uploads.map(row=>row.count),[100,100,100,50]);assert.equal(s.uploads.filter(row=>row.count===100).length,3);
});

test('changed Marker options discard parts recognized with the old ones',async()=>{
 const s=partsSetup({pages:150}),state={};
 state.key='["old"]';state.totalPages=150;state.parts=[{index:0,start:0,end:100,result:{markdownText:'stale'}},{index:1,start:100,end:150}];
 const result=await s.m.parseWithMarker(s.attachment,{...s.settings,markerConcurrency:1},{markerState:state,jobID:'stale-job'});
 assert.deepEqual(s.uploads.map(row=>row.count),[100,50]);assert(!result.markdownText.includes('stale'));
});

test('a 100-page PDF is still uploaded once as a whole',async()=>{
 const s=partsSetup({pages:100});await s.m.parseWithMarker(s.attachment,s.settings,{markerState:{}});
 assert.deepEqual(s.uploads.map(row=>[row.count,row.name]),[[100,'scan.pdf']]);
});

test('terminating while a later part uploads cancels that part, not the finished one',async()=>{
 const s=partsSetup(),fetch=s.context.fetch;let began;const uploading=new Promise(resolve=>began=resolve);
 s.context.fetch=async(url,options={})=>{if(options.method==='POST'&&s.uploads.length===1){began(options.body.get('job_id'));await new Promise(()=>{});}return fetch(url,options);};
 const task={kind:'parse',attachment:{...s.attachment,isPDFAttachment:()=>true,getField:()=>'scan.pdf'},settings:{...s.settings,markerConcurrency:1},controller:new AbortController()};
 const running=s.m.runParseTask(task).catch(error=>error);
 const id=await uploading;assert.equal(task.stage,'uploading');assert.equal(task.submitJobID,id);assert.equal(task.jobID,null);assert(task.markerState.parts[0].result);
 task.controller.abort();
 await s.m.finishParseQueueCancellation(task);
 assert.deepEqual(s.calls.filter(call=>call.options.method==='DELETE').map(call=>call.url),['http://marker.test/v1/parse/jobs/'+id]);
});

test('long PDF parts run up to the OCR concurrency at a time and still merge in page order',async()=>{
 for(const limit of [1,2,3]){
  const s=partsSetup({pages:350});let active=0,most=0;const fetch=s.context.fetch;
  s.context.fetch=async(url,options={})=>{if(options.method==='POST'){active++;most=Math.max(most,active);}const response=await fetch(url,options);if(url.endsWith('/result'))active--;return response;};
  const statuses=[];const result=await s.m.parseWithMarker(s.attachment,{...s.settings,markerConcurrency:limit},{markerState:{},onStatus:row=>statuses.push(row)});
  assert.equal(most,limit);assert.equal(s.uploads.length,4);assert.equal(s.reads.count,1);
  assert.deepEqual(Array.from(result.document.pages,page=>page.page),Array.from({length:350},(_,index)=>index+1));
  assert(result.markdownText.indexOf('Page 0 of '+s.uploads.find(row=>row.name.endsWith('-pages-301-350.pdf')).id)>result.markdownText.indexOf('Page 99 of '+s.uploads.find(row=>row.name.endsWith('-pages-1-100.pdf')).id));
  const pages=statuses.filter(row=>row.pageProgress?.total===350).map(row=>row.pageProgress.completed);
  assert.deepEqual(pages,[...pages].sort((a,b)=>a-b),'combined page progress never goes back');
  if(limit>1)assert(statuses.some(row=>row.parts?.filter(part=>!['queued','done'].includes(part.state)).length===limit));
 }
});

test('a failing part stops the parts running beside it, and a retry continues their server jobs',async()=>{
 let hold=true;const s=partsSetup({fail:id=>id===s.uploads[0]?.id?'failed':hold?'running':null}),state={};
 await assert.rejects(s.m.parseWithMarker(s.attachment,s.settings,{markerState:state}),/GPU out of memory/);
 assert.equal(s.uploads.length,2);assert.equal(state.parts[1].jobID,s.uploads[1].id);assert.equal(state.parts[1].result,undefined);hold=false;
 const result=await s.m.parseWithMarker(s.attachment,s.settings,{markerState:state});
 assert.deepEqual(s.uploads.map(row=>row.name.replace(/^scan-pages-/,'')).sort(),['1-100.pdf','1-100.pdf','101-200.pdf','201-250.pdf'],'only the failed part is uploaded again');
 assert.equal(result.document.pages.length,250);
});

test('terminating while parts run together cancels every unfinished part',async()=>{
 const s=partsSetup({fail:()=>'running'}),fetch=s.context.fetch;let began;const both=new Promise(resolve=>began=resolve);
 s.context.fetch=async(url,options={})=>{const response=await fetch(url,options);if(options.method==='POST'&&s.uploads.length===2)began();return response;};
 const task={kind:'parse',attachment:{...s.attachment,isPDFAttachment:()=>true,getField:()=>'scan.pdf'},settings:{...s.settings},controller:new AbortController()};
 const running=s.m.runParseTask(task).catch(error=>error);
 await both;await new Promise(resolve=>setImmediate(resolve));
 task.controller.abort();await running;
 await s.m.finishParseQueueCancellation(task);
 assert.deepEqual(s.calls.filter(call=>call.options.method==='DELETE').map(call=>call.url).sort(),s.uploads.map(row=>'http://marker.test/v1/parse/jobs/'+row.id).sort());
 assert.equal(task.cancelFailed,false);
});

test('documents and long PDF parts share one OCR concurrency on the same Marker server',async()=>{
 const s=partsSetup({pages:200});let active=0,most=0;const fetch=s.context.fetch,slots=[];
 s.context.fetch=async(url,options={})=>{if(options.method==='POST'){active++;most=Math.max(most,active);}const response=await fetch(url,options);if(url.endsWith('/result'))active--;return response;};
 const settings={...s.settings,markerConcurrency:3};
 const runs=[0,1,2].map(index=>s.m.parseWithMarker({...s.attachment,id:index+1},settings,{markerState:{},onStatus:row=>{if('markerSlots' in row)slots.push(row.markerSlots);}}));
 for(const result of await Promise.all(runs))assert.equal(result.document.pages.length,200);
 assert.equal(s.uploads.length,6);assert.equal(most,3,'three books of two parts never run more than three server jobs together');
 assert.deepEqual(slots.slice(0,3),[2,2,2]);assert.equal(s.m.markerSlotPools.size,0);
});

test('the queue reserves one slot per part of a long PDF before starting other books',async()=>{
 const s=setup();s.m.resolveTaskPrerequisites=()=>true;s.m.refreshParseQueueDialog=()=>{};s.m.parseQueueWork=new Set();
 const pages={1:200,2:50,3:80,4:100,5:30},started=[],reads=[];let finish;const done=new Promise(resolve=>finish=resolve);
 s.m.countMarkerPages=async task=>{reads.push(task.attachment.id);await new Promise(resolve=>setImmediate(resolve));return pages[task.attachment.id];};
 s.m.processParseQueueTask=task=>{task.active=true;started.push(task.id);return done;};
 const settings={...s.settings,markerConcurrency:4};
 s.m.parseQueue=[1,2,3,4,5].map(id=>({id,kind:'parse',state:'queued',attachment:{id},settings}));
 s.m.dispatchParseQueue();assert.deepEqual(started,[],'no book starts before the first one is counted');
 for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(started,[1,2,3],'the 200-page book takes two slots, two more books start and two wait');
 assert.deepEqual(reads,[1,2,3],'a book is counted only when a slot could take it');
 s.m.parseQueue[0].markerSlots=1;s.m.dispatchParseQueue();
 for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(started,[1,2,3,4],'a finished part frees its slot for the next book');
 finish();
});

test('a resumed long PDF reserves slots for its unfinished parts without counting pages again',()=>{
 const s=setup();
 assert.equal(s.m.markerQueueSlots({markerState:{parts:[{result:{}},{},{},{}]}},2,true),2);
 assert.equal(s.m.markerQueueSlots({markerState:{parts:[{result:{}},{result:{}},{}]}},4,true),1);
 assert.equal(s.m.markerQueueSlots({markerPages:401},10,true),5);
 assert.equal(s.m.markerQueueSlots({markerPages:0},4,true),1);
});

test('the pages per part setting decides when and how a long PDF is split',async()=>{
 const s=partsSetup({pages:75}),settings={...s.settings,markerSettings:{...s.settings.markerSettings,partPages:30}};
 const result=await s.m.parseWithMarker(s.attachment,settings,{markerState:{}});
 assert.deepEqual(s.uploads.map(row=>row.count).sort(),[15,30,30]);
 assert.deepEqual(Array.from(result.document.pages,page=>page.page),Array.from({length:75},(_,index)=>index+1));
 const whole=partsSetup({pages:30});await whole.m.parseWithMarker(whole.attachment,settings,{markerState:{}});
 assert.deepEqual(whole.uploads.map(row=>[row.count,row.name]),[[30,'scan.pdf']]);
 assert.equal(s.m.markerQueueSlots({markerPages:100,settings:{markerSettings:{partPages:20}}},4,true),4);
 assert.equal(s.m.markerQueueSlots({markerPages:100,settings:{markerSettings:{partPages:50}}},4,true),2);
 assert.equal(s.m.markerQueueSlots({markerPages:100,settings:{}},4,true),1,'tasks queued before the setting keep 100 pages per part');
 for(const [stored,expected] of [[undefined,100],[20,20],[0,100],[5000,1000],['abc',100]]){
  s.prefs.set('extensions.docflow.marker.partPages',stored);assert.equal(s.m.getMarkerSettings('local').partPages,expected);
 }
});
