const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path').posix;

function setup() {
 const files=new Map(),prefs=new Map(),requests=[];let serial=0;
 const context={TextDecoder,TextEncoder,Uint8Array,ArrayBuffer,AbortController,FormData,Blob,URL,atob,btoa,setTimeout,clearTimeout,
  PathUtils:{join:(...parts)=>{if(parts.slice(1).some(p=>p.includes('/')))throw Error('PathUtils requires separate path components');return path.join(...parts);},parent:path.dirname,tempDir:'/tmp'},
  IOUtils:{read:async p=>{if(!files.has(p))throw Error('missing '+p);return files.get(p)},writeUTF8:async(p,t)=>files.set(p,new TextEncoder().encode(t)),
   write:async(p,b)=>files.set(p,b),makeDirectory:async()=>{},remove:async()=>{},exists:async p=>files.has(p),copy:async()=>{}},
  Zotero:{Prefs:{get:k=>prefs.get(k),set:(k,v)=>prefs.set(k,v)},debug:()=>{},logError:()=>{},getMainWindow:()=>({AbortController,FormData,Blob}),
   Attachments:{importFromFile:async opts=>{const target='/storage/'+(++serial)+'/'+path.basename(opts.file);files.set(target,files.get(opts.file));
    return {key:'R'+serial,getFilePath:async()=>target,addTag:()=>{},saveTx:async()=>{},eraseTx:async()=>files.delete(target)};}},
   Items:{get:()=>null}},
  fetch:async(url,options)=>{requests.push({url,options});throw Error('unexpected network request')}
 };
 vm.createContext(context);
 for(const name of ['prompts.js','docflow.js','workflow.js','document.js','layout.js','paddleocr.js','ocr-sources.js','translation.js','collation.js','preferences.js'])vm.runInContext(fs.readFileSync(name,'utf8'),context,{filename:name});
 const m=context.DocFlow,d=context.OCRFlowDocument;
 const withTimeout=m.withTimeout;
 m.withTimeout=run=>run();m.refreshParseQueueDialog=()=>{};
 const write=(p,text)=>files.set(p,new TextEncoder().encode(text));
 const pref=(name,value)=>prefs.set('extensions.docflow.'+name,value);
 const attachment={id:1,key:'PDFKEY',libraryID:1,attachmentFilename:'scan.png',getFilePath:async()=>'/scan.png',isPDFAttachment:()=>false,getField:()=> 'scan.png'};
 return {context,m,d,files,prefs,pref,write,attachment,requests,withTimeout};
}
const block=(type,text,index=0,bbox=[0,0,100,20])=>({type,index,bbox,lines:[{spans:[{content:text}]}]});

test('MinerU restores discarded footnotes, repeated page labels, captions, tables and original page boundaries',()=>{
 const {d}=setup();
 const doc=d.fromMineru({pdf_info:[
  {page_size:[600,800],preproc_blocks:[block('text','第一段①。'),{type:'image',index:1,bbox:[0,40,200,200],blocks:[
   {type:'image_body',lines:[{spans:[{image_path:'images/figure.png'}]}]},block('image_caption','图一：说明')]}],
   discarded_blocks:[block('page_footnote','① 第一页注文'),block('page_number','ix')]},
  {page_size:[600,800],preproc_blocks:[block('text','后文①结束')],discarded_blocks:[block('page_footnote','① 第二页注文')]},
  {page_size:[600,800],preproc_blocks:[block('text','继续叙述。')],discarded_blocks:[]}
 ]});
 const text=d.render(doc);
 assert(text.includes('第一段[^1]。'));assert(text.includes('后文[^2]结束<!--ocrflow-page:3-->继续叙述。'));
 assert(text.includes('[^1]: 第一页注文'));assert(text.includes('[^2]: 第二页注文'));
 assert(text.includes('图一：说明'));assert(text.includes('![](images/figure.png)'));assert.equal(doc.pages[0].printed,'ix');
 assert.equal(doc.blocks.find(b=>b.text.startsWith('后文')).fragments.length,2);
 assert(doc.changes.some(c=>c.kind==='恢复注文输出'));assert(doc.changes.some(c=>c.kind==='跨页接段'));
});

test('shared footnote markers map to one definition while enumeration without a note remains unchanged',()=>{
 const {d}=setup();const doc=d.fromMineru({pdf_info:[{preproc_blocks:[block('text','甲②乙③丙④')],discarded_blocks:[block('page_footnote','②③ 同一书目')]}]});
 assert(d.render(doc).includes('甲[^1]乙[^1]丙④'));assert.equal(doc.blocks.filter(b=>b.type==='footnote').length,1);
});

test('explicit cross-page merge links take precedence over punctuation but never merge a heading',()=>{
 const {d}=setup(),doc=d.fromMineru({pdf_info:[{preproc_blocks:[block('text','First.')],discarded_blocks:[]},{preproc_blocks:[block('text','Continuation')],discarded_blocks:[]}]},0,
  {pdfData:[[{block_position:'0-0',index:0}],[{block_position:'1-0',index:0}]],mergeConnections:[{blocks:['0-0','1-0']}]});
 assert.equal(d.visible(doc).length,1);assert(d.render(doc).includes('First.<!--ocrflow-page:2-->Continuation'));
});

test('self-hosted MinerU middle JSON v2 keeps pages, structure, geometry and continuations',()=>{
 const {d}=setup(),t=(text)=>[{type:'text',content:text}];
 const legacy={pdf_info:[{preproc_blocks:[]}]};assert.equal(d.mineruLayoutPayload(legacy),legacy);assert.equal(d.mineruLayoutPayload({pages:[]}),null);
 const payload=d.mineruLayoutPayload({schema:'docvortex.middle',schema_version:'2.0',extensions:{docvortex_layout:{pages:[{page_idx:0,width_pt:400,height_pt:600},{page_idx:1,width_pt:400,height_pt:600}]}},pages:[
  {page_idx:0,blocks:[
   {type:'header',index:0,bbox:[.1,.01,.9,.03],content:t('Running head')},
   {type:'doc_title',index:1,bbox:[.1,.1,.9,.2],content:t('Book Title'),level:1},
   {type:'text',index:2,bbox:[.1,.25,.9,.4],content:[...t('Mass '),{type:'equation_inline',content:'E=mc^2'},...t(' and the first\nline')]},
   {type:'text',index:3,bbox:[.1,.45,.9,.5],content:t('which goes on'),continues_prev:true},
   {type:'equation',index:4,bbox:[.1,.55,.9,.6],content:'x^2'},
   {type:'chart',index:5,bbox:[.1,.6,.9,.8],content:[{type:'chart_body',index:5,bbox:[.1,.6,.9,.8],image_path:'images/chart.jpg',content:''},{type:'chart_caption',index:6,bbox:[.1,.8,.9,.82],content:t('Figure 1. Growth')}]},
   {type:'text',index:7,bbox:[.1,.85,.9,.9],content:t('Continued across')},
   {type:'page_footnote',index:8,bbox:[.1,.92,.9,.95],content:t('1 A note')},
   {type:'page_number',index:9,bbox:[.45,.96,.55,.98],content:t('7')}]},
  {page_idx:1,blocks:[
   {type:'aside_text',index:0,bbox:[.95,.1,.98,.12],content:t('2')},
   {type:'text',index:1,bbox:[.1,.1,.9,.2],content:t('the page.'),continues_prev:true},
   {type:'paragraph_title',index:2,bbox:[.1,.25,.9,.3],content:t('Chapter One'),level:2},
   {type:'table',index:3,bbox:[.1,.35,.9,.6],content:[{type:'table_caption',index:3,bbox:[.1,.32,.9,.34],content:t('Table 1')},{type:'table_body',index:4,bbox:[.1,.35,.9,.6],content:'<table><tr><td>A</td></tr></table>'}]},
   {type:'code',index:5,guess_lang:'python',bbox:[.1,.65,.9,.7],content:[{type:'code_body',index:5,bbox:[.1,.65,.9,.7],content:'print(1)'}]}]}
 ]});
 const doc=d.fromMineru(payload),text=d.render(doc);
 assert.deepEqual(Array.from(doc.pages,p=>[p.page,p.printed]),[[1,'7'],[2,null]]);
 assert(text.startsWith('<!--ocrflow-page:1 printed:7-->'));assert(text.includes('<!--ocrflow-page:2-->'));
 assert(!text.includes('Running head'));assert(text.includes('# Book Title'));assert(text.includes('## Chapter One'));
 assert(text.includes('Mass $E=mc^2$ and the first line which goes on'),'in-page continuation joins one paragraph');
 assert(text.includes('Continued across<!--ocrflow-page:2--> the page.'),'cross-page continuation joins one paragraph');
 assert(text.includes('$$\nx^2\n$$'));assert(text.includes('![](images/chart.jpg)'));assert(text.includes('Figure 1. Growth'));
 assert(text.includes('<table><tr><td>A</td></tr></table>'));assert(text.includes('Table 1'));assert(text.includes('```python\nprint(1)\n```'));
 assert(text.includes('[^1]: A note'));
 assert.deepEqual(Array.from(doc.blocks.find(b=>b.type==='heading').fragments[0].rect),[40,60,360,120]);
 assert.deepEqual(Array.from(doc.layout[0].size),[400,600]);assert(doc.layout[1].regions.some(r=>r.type==='table'&&r.text.includes('<table>')));
});

test('cross-page paragraphs join across margin notes and adjacent-page tables without losing them',()=>{
 const {d}=setup(),t=text=>[{type:'text',content:text}],page=(idx,blocks)=>({page_idx:idx,blocks});
 const middle=pages=>d.fromMineru(d.mineruLayoutPayload({schema:'docvortex.middle',pages}));
 let doc=middle([page(0,[{type:'text',index:0,content:t('A sentence broken')},{type:'aside_text',index:1,content:t('Our colonial opinions')}]),
  page(1,[{type:'text',index:0,content:t('by the page.'),continues_prev:true}])]),text=d.render(doc);
 assert(text.includes('A sentence broken<!--ocrflow-page:2--> by the page.'));assert(text.includes('Our colonial opinions'));
 doc=middle([page(0,[{type:'text',index:0,content:t('帝国主义者不得不')}]),
  page(1,[{type:'table',index:0,content:[{type:'table_body',index:0,content:'<table><tr><td>表</td></tr></table>'}]},{type:'text',index:1,content:t('讓許多国家独立。'),continues_prev:true},{type:'text',index:2,content:t('另一段。')}])]);text=d.render(doc);
 assert(text.includes('帝国主义者不得不<!--ocrflow-page:2-->讓許多国家独立。'));assert(text.indexOf('<table>')>text.indexOf('独立。'));assert(text.indexOf('另一段。')>text.indexOf('<table>'));
 doc=middle([page(0,[{type:'text',index:0,content:t('Before the plate')}]),page(1,[{type:'image',index:0,content:[{type:'image_body',index:0,image_path:'images/plate.jpg',content:''}]}]),
  page(2,[{type:'text',index:0,content:t('after the plate.'),continues_prev:true}])]);
 assert.equal(d.visible(doc).filter(b=>b.type==='paragraph').length,2,'a whole page between parts keeps them apart');
 doc=d.fromMineru({pdf_info:[{preproc_blocks:[block('text','an unfinished')],discarded_blocks:[block('aside_text','12')]},{preproc_blocks:[block('text','clause ends here.')],discarded_blocks:[]}]});
 assert(d.render(doc).includes('an unfinished<!--ocrflow-page:2--> clause ends here.'));
});

test('Paddle official blocks and self-hosted parsing_res_list both retain captions, geometry and raw content',()=>{
 const {d}=setup();
 for(const prunedResult of [{blocks:[{label:'text',content:'正文',bbox:[1,2,3,4]},{label:'figure_title',content:'图注'}]},
  {width:100,height:200,parsing_res_list:[{block_label:'text',block_content:'正文',block_bbox:[1,2,3,4]},{block_label:'figure_title',block_content:'图注'}]}]){
  const doc=d.fromPaddle([{prunedResult}]);assert.equal(doc.blocks[0].text,'正文');assert.equal(doc.blocks[1].type,'caption');assert.deepEqual(Array.from(doc.blocks[0].fragments[0].rect),[1,2,3,4]);
 }
});

test('dual-source validation treats local/cloud as the same engine and compares AI model identity across providers',()=>{
 const {context}=setup(),s=context.OCRFlowSources,p=[{id:'a',llmModel:'Vision-X',llmModel2:'Vision-Y'},{id:'b',llmModel:'Vision-X',llmModel2:'PaddleOCR-VL-1.6'}];
 assert(!s.valid('mineru-local','mineru-cloud',p));assert(!s.valid('paddle-local','paddle-cloud',p));
 assert(s.valid('paddle-local','mineru-cloud',p));assert(s.valid('mineru-cloud','ai:a:1',p));
 assert(!s.valid('ai:a:1','ai:b:1',p));assert(s.valid('ai:a:1','ai:a:2',p));assert(!s.valid('paddle-cloud','ai:b:2',p));
});

test('settings snapshot retains both selected services and refuses invalid dual-source tasks before any upload',async()=>{
 const s=setup();s.pref('collationEnabled',true);s.pref('collationA','mineru-cloud');s.pref('collationB','paddle-local');
 s.pref('paddle.local.url','http://first');const settings=s.m.getSettings();s.pref('paddle.local.url','http://changed');
 assert.equal(settings.readerB.paddleSettings.baseURL,'http://first');assert.equal(settings.readerA.collationEnabled,false);
 s.pref('collationB','mineru-local');assert.throws(()=>s.m.getSettings(),/双引擎不能相同/);assert.equal(s.requests.length,0);
});

test('self-hosted Paddle uses the full parsing endpoint and preserves response and image bytes',async()=>{
 const s=setup();s.write('/scan.png','image');s.pref('paddle.local.url','http://local');
 s.context.fetch=async(url,options)=>{
  assert.equal(url,'http://local/layout-parsing');assert.equal(JSON.parse(options.body).fileType,1);
  return {ok:true,json:async()=>({errorCode:0,result:{layoutParsingResults:[{prunedResult:{parsing_res_list:[{block_label:'text',block_content:'正文'}]},markdown:{text:'正文\n\n![](images/f.png)',images:{'images/f.png':btoa('image')}}}]}})};
 };
 const result=await s.m.parseWithPaddle(s.attachment,{parserService:'paddle-local'});
 assert(result.markdownText.includes('正文'));assert(result.markdownText.includes('docflow-image://img-1'));
 assert.equal(result.embeddedImages[0].bytes.length,5);assert(result.rawFiles[0].text.includes('parsing_res_list'));
});

test('official Paddle uploads multipart, polls its job and consumes the JSONL result without sending credentials to result hosts',async()=>{
 const s=setup();s.write('/scan.png','image');s.pref('paddle.cloud.token','test-token');
 const calls=[];
 s.context.fetch=async(url,options)=>{
  calls.push(url);
  if(url.endsWith('/jobs')){assert(options.body instanceof FormData);assert.equal(options.body.get('model'),'PaddleOCR-VL-1.6');return {ok:true,json:async()=>({code:0,data:{jobId:'job-1'}})};}
  if(url.endsWith('/jobs/job-1'))return {ok:true,json:async()=>({code:0,data:{state:'done',resultUrl:{jsonUrl:'https://results.example/output'}}})};
  assert.equal(options.headers,undefined);
  return {ok:true,text:async()=>JSON.stringify({result:{layoutParsingResults:[{prunedResult:{blocks:[{label:'text',content:'正文'}]},markdown:{text:'正文'}}]}})};
 };
 const result=await s.m.parseWithPaddle(s.attachment,{parserService:'paddle-cloud'});
 assert(result.markdownText.includes('正文'));assert.equal(calls.length,3);assert(result.rawFiles[0].name.endsWith('.jsonl'));
});

test('Paddle recovery reuses completed slices and polls an existing job without reading or uploading the PDF',async()=>{
 const s=setup();s.pref('paddle.cloud.token','fixture-token');const calls=[];let checkpoints=0;
 const page=text=>({prunedResult:{blocks:[{label:'text',content:text}]},markdown:{text}});
 const first=page('First.'),second=page('Second.');
 const paddleState={parts:[{name:'first.pdf',count:1,pages:[first],rawText:JSON.stringify({result:{layoutParsingResults:[first]}})},
  {name:'second.pdf',count:1,jobID:'existing-job'}]};
 s.context.fetch=async(url,options)=>{
  calls.push({url,options});
  if(url.endsWith('/jobs/existing-job'))return {ok:true,json:async()=>({code:0,data:{state:'done',resultUrl:{jsonUrl:'https://results.invalid/existing'}}})};
  assert.equal(url,'https://results.invalid/existing');return {ok:true,text:async()=>JSON.stringify({result:{layoutParsingResults:[second]}})};
 };
 s.context.IOUtils.read=async()=>{throw Error('A recovered job must use its recorded upload');};
 const result=await s.m.parseWithPaddle(s.attachment,{parserService:'paddle-cloud'},{paddleState,checkpoint:async()=>checkpoints++});
 assert(result.markdownText.includes('First.'));assert(result.markdownText.includes('Second.'));
 assert.equal(calls.length,2);assert(calls.every(call=>call.options.method!=='POST'));assert(checkpoints>0);
});

test('direct Paddle document calls share slots, cancel queued work and release capacity after failure',async()=>{
 const s=setup();s.write('/scan.png','image');let release,active=0,peak=0,calls=0;
 const gate=new Promise(resolve=>release=resolve),controller=new AbortController(),statuses=[];
 s.m.paddleRequest=async()=>{
  const index=++calls;peak=Math.max(peak,++active);
  try{
   await gate;if(index===1)throw Error('controlled failure');
   return {result:{layoutParsingResults:[{prunedResult:{blocks:[{label:'text',content:'正文'}]},markdown:{text:'正文'}}]}};
  }finally{active--;}
 };
 const settings={parserService:'paddle-local',paddleSettings:{mode:'local',baseURL:'https://paddle.invalid'}};
 const runs=Array.from({length:4},(_value,index)=>s.m.parseWithPaddle({...s.attachment,id:index+1},settings,{
  signal:index===2?controller.signal:undefined,onStatus:status=>statuses.push(status)
 }));
 const completed=Promise.allSettled(runs);
 try{
  for(let i=0;i<20;i++)await Promise.resolve();
  assert.equal(calls,2);assert(statuses.some(status=>status.phase==='等待识别名额'));
  controller.abort();
 }finally{release();}
 const results=await completed;assert.equal(peak,2);assert.equal(calls,3);
 assert.equal(results[0].status,'rejected');assert.equal(results[2].reason.name,'AbortError');
 assert.equal(results[3].status,'fulfilled');assert.equal(s.m.paddleDocumentPools.size,0);
});

test('translation batches bind by paragraph IDs, retry missing IDs and preserve protected formula/image anchors',async()=>{
 const s=setup(),settings={workKind:'translate',contextWindow:32768,outputTokens:8192,translateLanguage:'中文',translateChunkSize:20000};
 const units=s.m.translationUnits('First $x$ paragraph.\n\nSecond ![图](docflow-image://img-1) paragraph.',settings);
 assert.equal(units.length,2);assert(!JSON.stringify(units.map(u=>u.text)).includes('docflow-image'));
 const items=units.map(u=>({id:u.id+'.0',text:u.fragments[0]}));
 s.m.requestDocumentAI=async()=>JSON.stringify([{id:items[1].id,text:'译二 '+items[1].text},{id:items[0].id,text:'译一 '+items[0].text}]);
 const out=await s.m.translateAlignedBatch(items,settings);assert(out[0].startsWith('译一'));assert(out[1].startsWith('译二'));
 s.m.requestDocumentAI=async()=>JSON.stringify([{id:items[0].id,text:'missing formula'}]);
 const missing=await s.m.translateAlignedBatch(items,settings);assert.equal(missing[0],null);assert.equal(missing[1],null);
 s.m.requestDocumentAI=async()=>JSON.stringify([{id:items[0].id,text:items[0].text},{id:items[0].id,text:items[0].text}]);
 await assert.rejects(()=>s.m.translateAlignedBatch(items,settings),/重复/);
});

test('cached date ordinals are sent as English dates while footnotes remain protected in batch and single retries',async()=>{
 const s=setup(),items=[
  {id:'p1.0',text:'On 31 ⟦K0⟧ March, the committee met.',unit:{protectedParts:['$^{st}$']}},
  {id:'p2.0',text:'On 31 ⟦K0⟧ May, the committee met. ⟦K1⟧',unit:{protectedParts:['$^{st}$','$^{7}$']}}
 ];
 s.m.requestDocumentAI=async messages=>{
  if(messages[0].content.includes('Input is a JSON array')){
   const input=JSON.parse(messages[1].content);
   assert.equal(input[0].text,'On 31st March, the committee met.');
   assert.equal(input[1].text,'On 31st May, the committee met. ⟦K1⟧');
   return JSON.stringify([{id:'p1.0',text:'委员会于3月31日开会。'},{id:'p2.0',text:'委员会于5月31日开会。⟦K1⟧'}]);
  }
  assert.equal(messages[1].content,'On 31st May, the committee met. ⟦K1⟧');
  return '委员会于5月31日开会。⟦K1⟧';
 };
 const result=await s.m.requestAlignedTranslationBatch(items,{translateLanguage:'中文'});
 assert.deepEqual(Array.from(result),['委员会于3月31日开会。','委员会于5月31日开会。⟦K1⟧']);
 assert.equal(await s.m.translateAlignedParagraph(items[1],{translateLanguage:'中文'}),'委员会于5月31日开会。⟦K1⟧');
 assert.equal(items[1].text,'On 31 ⟦K0⟧ May, the committee met. ⟦K1⟧');
 s.m.requestDocumentAI=async()=> '委员会于5月31日开会。';
 assert.equal(await s.m.translateAlignedParagraph(items[1],{translateLanguage:'中文'}),null);
});

test('date ordinal normalization leaves formulas, note numbers and non-date superscripts protected',()=>{
 const s=setup();
 for(const [day,suffix] of [[1,'st'],[2,'nd'],[3,'rd'],[4,'th'],[11,'th'],[12,'th'],[13,'th'],[21,'st'],[22,'nd'],[23,'rd'],[31,'st']]){
  const input={id:'p1.0',text:`On ${day} ⟦K0⟧ January.`,unit:{protectedParts:[`$^{${suffix}}$`]}};
  assert.equal(s.m.alignedTranslationInput(input).text,`On ${day}${suffix} January.`);
 }
 for(const [text,protectedPart] of [
  ['On 31 ⟦K0⟧ March.','$^{7}$'],['On 32 ⟦K0⟧ March.','$^{nd}$'],['On 11 ⟦K0⟧ March.','$^{st}$'],
  ['Value 1 ⟦K0⟧ plus x.','$^{st}$'],['On 1 ⟦K0⟧ March.','$x^2$']
 ]){
  const input={id:'p1.0',text,unit:{protectedParts:[protectedPart]}};
  assert.equal(s.m.alignedTranslationInput(input),input);
 }
});

test('runtime bilingual translation saves one pair per paragraph while requesting multiple paragraphs together',async()=>{
 const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.'});
 s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 let batches=[],saved;
 s.m.requestDocumentAI=async messages=>{const batch=JSON.parse(messages[1].content);batches.push(batch);return JSON.stringify([...batch].reverse().map(x=>({id:x.id,text:'译 '+x.text})));};
 s.m.saveTranslationAsMarkdownAttachment=async value=>{saved=value};
 const task={settings:{workKind:'translate',contextWindow:32768,outputTokens:8192,translateLanguage:'中文',translateChunkSize:20000,outputFormat:'html',translationMode:'bilingual'},controller:new AbortController(),mineruSource:{},parentItem:{}};
 await s.m.runTranslationTask(task);
 assert.equal(batches.length,1);assert.equal(batches[0].length,3);assert.equal(saved.pairs.length,3);assert(saved.pairs[1].translated.includes('Second'));
});

test('full-text translation is skipped when the source is already in the target language',async()=>{
 const english='The committee reviewed the proposal and the budget for the next year, and it was agreed that the plan is ready for this phase. '.repeat(12);
 const chinese='委员会审议了明年的预算方案，并认为该计划已经可以进入下一阶段。'.repeat(12)+'\n\nSmith, J. The history of the archive. Journal of Studies.';
 for (const [markdown,language] of [[english,'English'],[chinese,'中文'],['今日は会議の資料を確認しました。次の段階に進みます。'.repeat(12),'日本語']]) {
  const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown});
  s.m.requestDocumentAI=async()=>{throw new Error('must not translate');};s.m.saveTranslationAsMarkdownAttachment=async()=>{throw new Error('must not save');};
  const task={settings:{workKind:'translate',contextWindow:32768,outputTokens:8192,translateLanguage:language},controller:new AbortController(),mineruSource:{},parentItem:{}};
  assert.equal(await s.m.runTranslationTask(task),'原文已是'+language+'，无需翻译');assert(task.translationSkipped);
 }
 const s=setup();
 assert.equal(s.m.detectDocumentLanguage(english),'en');assert.equal(s.m.detectDocumentLanguage(chinese),'zh');
 assert.equal(s.m.detectDocumentLanguage('Der Ausschuss hat den Plan und die Kosten geprüft, und das ist nicht von der Hand zu weisen. '.repeat(10)),'de');
 assert.equal(s.m.detectDocumentLanguage('Short note.'),null,'too little text never skips');
 assert.equal(s.m.detectDocumentLanguage(english.slice(0,600)+'委员会审议了明年的预算方案。'.repeat(10)),null,'mixed documents are translated');
 assert.equal(s.m.translationLanguageCode('繁體中文'),null,'unknown targets never skip');
});

test('missing one translated paragraph retries only that paragraph and never shifts later pairs',async()=>{
 const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'One.\n\nTwo.\n\nThree.'});
 s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});let counts=[],saved;
 s.m.requestDocumentAI=async messages=>{let batch=JSON.parse(messages[1].content);counts.push(batch.map(i=>i.id));return JSON.stringify(batch.filter((_,index)=>counts.length>1||index!==1));};
 s.m.saveTranslationAsMarkdownAttachment=async value=>saved=value;
 await s.m.runTranslationTask({settings:{workKind:'translate',contextWindow:32768,outputTokens:8192,translateLanguage:'中文',outputFormat:'html',translationMode:'bilingual'},controller:new AbortController(),mineruSource:{},parentItem:{}});
 assert.deepEqual(counts,[['p1.0','p2.0','p3.0'],['p2.0']]);assert.equal(saved.pairs[2].source,'Three.');
});

test('content reports include punctuation differences and applying a confirmed correction preserves the source fragments',()=>{
 const {d,m}=setup(),a=d.fromPaddle([{prunedResult:{blocks:[{label:'text',content:'甲，乙。'}]}}]),b=d.fromPaddle([{prunedResult:{blocks:[{label:'text',content:'甲；乙。'}]}}]);
 const collation=d.compare(a,b);assert.equal(collation.findings.length,1);assert.equal(collation.findings[0].difference.before,'，');
 const finding=collation.findings[0],fragment=JSON.stringify(a.blocks[0].fragments);
 m.applyCollationDecision({document:a},finding,[{id:a.blocks[0].id,before:a.blocks[0].text,after:b.blocks[0].text}],'原图');
 assert.equal(JSON.stringify(a.blocks[0].fragments),fragment);assert(m.documentReport(a).includes('甲，乙。'));assert(m.documentReport(a).includes('甲；乙。'));
 assert.throws(()=>m.applyCollationDecision({document:a},finding,[],''),/已经处理/);
});

test('HTML footnotes use separate source/target anchors, shared-note references remain unique, and raw/structure/reports are saved',async()=>{
 const s=setup(),doc=s.d.fromPaddle([{prunedResult:{blocks:[{label:'text',content:'正文。'}]}}]);
 const counts=new Map(),first=s.m.renderFootnotes('Text[^1] and again[^1]','source',counts),note=s.m.renderFootnotes('[^1]: 注文','source',counts);
 assert(first.includes('source-ref-1-2'));assert(first.includes('href="#source-note-1"'));assert(note.includes('id="source-note-1"'));
 const imported=await s.m.saveDocumentAttachment({libraryID:1,title:'test',markdown:'正文。',tag:'#DocFlow-Parse'});
 await s.m.saveDocumentData(imported,{document:doc,rawFiles:[{name:'layout.json',text:'raw'}]});
 const root=path.join(path.dirname(await imported.getFilePath()),'_ocrflow');
 assert(s.files.has(root+'/document.json'));assert(s.files.has(root+'/changes.html'));assert.equal(new TextDecoder().decode(s.files.get(root+'/raw/engine-a/0-layout.json')),'raw');
});

test('B failure preserves A and a missing-page result never claims complete coverage',async()=>{
 const s=setup(),doc=s.d.fromPaddle([{prunedResult:{blocks:[{label:'text',content:'A'}]}}]);
 s.m.parseAttachmentWithMineru=async()=>{throw Error('B failed')};
 const task={attachment:s.attachment,settings:{collationA:'mineru-cloud',collationB:'paddle-local'},parsedResult:{document:doc},controller:new AbortController()};
 await s.m.prepareCollation(task);assert.equal(task.parsedResult.document,doc);assert.equal(task.parsedResult.collation.status,'failed');
 const missing=s.d.compare(doc,s.d.create('other'));assert.equal(missing.comparedPages,0);assert.deepEqual(Array.from(missing.missingPages),[1]);
});

test('long paragraphs split internally but remain one bilingual row; note definition prefixes and code are preserved',async()=>{
 const s=setup(),settings={workKind:'translate',contextWindow:4096,outputTokens:1024,translateLanguage:'中文'};
 const text='word '.repeat(1600),units=s.m.translationUnits(text+'\n\n[^1]: 注文。\n\n```\n[^2]: literal\n```',settings);
 assert(units[0].fragments.length>1);assert.equal(units[0].fragments.join(''),text.trim());assert.equal(units[1].prefix,'[^1]: ');
 assert.equal(units[2].translated[0],units[2].fragments[0]);
 const html=s.m.renderFootnotes('```\n[^2]: literal\n```\n\n`[^1]`\n\nText[^3]\n\n[^3]: Note','doc');
 assert(html.includes('<code>[^1]</code>'));assert(!html.includes('doc-note-2'));assert(html.includes('value="3"'));
});

test('structure persistence does not replace image-1 inside image-10',async()=>{
 const s=setup(),doc=s.d.create('test');
 s.d.add(doc,'figure','![](docflow-image://img-1) ![](docflow-image://img-10)',1);
 const images=Array.from({length:10},(_,i)=>({marker:'docflow-image://img-'+(i+1),fileName:'f.png',mimeType:'image/png',bytes:new Uint8Array([1])}));
 const item={getFilePath:async()=>'/storage/test/doc.md'};
 await s.m.saveDocumentData(item,{document:doc,embeddedImages:images});
 const stored=JSON.parse(new TextDecoder().decode(s.files.get('/storage/test/_ocrflow/document.json')));
 assert.equal(stored.blocks[0].text,'![](images/image-1.png) ![](images/image-10.png)');
});

test('a plain-text table fallback survives structure rebuilding and publication metadata is not turned into a footnote',()=>{
 const {d}=setup(),doc=d.fromMineru({pdf_info:[{preproc_blocks:[block('table','A B C')],discarded_blocks:[block('page_footnote','收稿日期：2020年')]}]});
 assert(d.render(doc).includes('A B C'));assert(d.render(doc).includes('收稿日期'));assert.equal(doc.blocks.filter(b=>b.type==='footnote').length,0);
});

test('retrying stored collation calls only B and keeps the existing A document',async()=>{
 const s=setup(),a=s.d.fromPaddle([{prunedResult:{blocks:[{label:'text',content:'A。'}]}}]),b=s.d.fromPaddle([{prunedResult:{blocks:[{label:'text',content:'B。'}]}}]);
 const calls=[];s.m.parseAttachmentWithMineru=async(_a,settings)=>{calls.push(settings.parserService);return {document:b,markdownText:'B。'}};
 const review={document:a,original:s.attachment,root:'/review',collation:{status:'failed',sources:['mineru-cloud','paddle-local']}};
 await s.m.retryCollationReview(review,new AbortController().signal);
 assert.deepEqual(calls,['paddle-local']);assert.equal(review.document,a);assert.equal(review.collation.findings.length,1);
 assert(s.files.has('/review/collation.json'));
});

test('canceling an aligned translation before the response prevents saving',async()=>{
 const s=setup(),controller=new AbortController();let saved=false;
 s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'One.'});
 s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 s.m.requestDocumentAI=async messages=>{controller.abort();return messages[1].content};
 s.m.saveTranslationAsMarkdownAttachment=async()=>{saved=true};
 await assert.rejects(()=>s.m.runTranslationTask({settings:{workKind:'translate',contextWindow:32768,translateLanguage:'中文'},controller,mineruSource:{},parentItem:{}}));
 assert.equal(saved,false);
});

test('page-by-page AI Markdown footnotes are renumbered without duplicate IDs or swallowing code examples',()=>{
 const {d,m}=setup();
 const markdown='<!-- 第 1 页 -->\n\nFirst[^1].\n\n[^1]: First note.\n\n<!-- 第 2 页 -->\n\nSecond[^1].\n\n[^1]: Second note.\n\n```\n[^1]: example\n```';
 const doc=d.fromMarkdown(markdown,'ai',text=>m.splitTranslationBlocks(text)),result=d.render(doc);
 assert(result.includes('First[^1].'));assert(result.includes('Second[^2].'));assert(result.includes('[^2]: Second note.'));
 assert(result.includes('```\n[^1]: example\n```'));assert.equal(doc.blocks.filter(b=>b.type==='footnote').length,2);
});

test('manual text collation cannot replace a source figure with a different reader image marker',()=>{
 const {d,m}=setup(),doc=d.create('mineru'),source=d.add(doc,'figure','![](images/image-1.png)',1);
 const finding={status:'pending',blockIDs:[source.id]};
 assert.throws(()=>m.applyCollationDecision({document:doc},finding,[{id:source.id,before:source.text,after:'![](docflow-image://img-2)'}],'原图'),/保留底稿的图片引用/);
 assert.equal(source.text,'![](images/image-1.png)');assert.equal(finding.status,'pending');
});

test('reader render numbering is ignored and adopting B preserves A footnote references',()=>{
 const {d,m}=setup(),a=d.create('a'),b=d.create('b');
 a.pages=[{page:1}];b.pages=[{page:1}];d.add(a,'paragraph','Text[^17].',1);d.add(b,'paragraph','Text[^16].',1);
 assert.equal(d.compare(a,b).findings.length,0);
 assert.equal(m.collationSuggestion({a:'Text[^17].',b:'Corrected[^16].'}),'Corrected[^17].');
 assert.equal(m.collationSuggestion({a:'Text[^17].',b:'Corrected.'}),null);
});

test('bare layout image references resolve to known image bytes without changing raw source or captions',async()=>{
 const s=setup(),name='layout-image.jpg',raw=`![插图](${name})\n\n文件名 ${name} 保留在图注中`;
 const document=s.d.fromPaddle([{prunedResult:{parsing_res_list:[{block_label:'image',block_content:`<img src="${name}">`}]}}]);
 const result={markdownText:raw,document,embeddedImages:[{entryName:'paper/images/'+name,fileName:name,marker:'docflow-image://img-1',mimeType:'image/jpeg',bytes:new Uint8Array([1,2,3])}]};
 s.m.finalizeDocument(result,'mineru');
 assert(result.markdownText.includes('![插图](docflow-image://img-1)'));assert(result.markdownText.includes('文件名 '+name));
 assert(result.document.blocks[0].text.includes('src="docflow-image://img-1"'));assert(result.document.blocks[0].rawText.includes(name));assert.equal(result.rawFiles[0].text,raw);
 const saved=await s.m.saveDocumentAttachment({libraryID:1,title:'Image test',markdown:result.markdownText,images:result.embeddedImages,format:'md',tag:'#DocFlow-Parse'});
 const path=await saved.getFilePath();assert(new TextDecoder().decode(s.files.get(path)).includes('images/image-1.jpg'));
 assert(s.files.get('/storage/1/images/image-1.jpg').length===3);
});
test('ambiguous image basenames are not silently bound to an unrelated page resource',()=>{
 const s=setup(),result={markdownText:'![](same.jpg)',embeddedImages:[{fileName:'one/same.jpg',marker:'docflow-image://img-1'},{fileName:'two/same.jpg',marker:'docflow-image://img-2'}]};
 s.m.normalizeResultImages(result);assert.equal(result.markdownText,'![](same.jpg)');
});
function aiReviewFixture(){
 const s=setup(),document=s.d.fromPaddle([{prunedResult:{parsing_res_list:[{block_label:'text',block_content:'原文[^1] $x$ ![](docflow-image://img-1)'}]}}]);
 const finding={id:'d1',page:1,blockIDs:[document.blocks[0].id],a:document.blocks[0].text,b:'对照识别',status:'pending'};
 const settings={modelID:'vision:2',model:'vision-review',providerName:'Test vision',apiBaseURL:'https://controlled.invalid',contextWindow:32768};
 const task={attachment:s.attachment,settings:{collationAI:settings},parsedResult:{document,collation:{status:'ready',findings:[finding]}},controller:new AbortController()};
 s.m.collationPageImage=async()=> 'data:image/png;base64,aW1hZ2U=';
 const reply=text=>JSON.stringify([{id:'d1',verdict:'b',reason:'原图该字笔画支持此读法',edits:[{id:document.blocks[0].id,text:text||document.blocks[0].text.replace('原文','修正')}]}]);
 return {...s,task,finding,settings,reply};
}
test('AI review sends both readings and source image, retains advice and raw reply, and never rewrites the source',async()=>{
 const s=aiReviewFixture(),before=s.task.parsedResult.document.blocks[0].text;
 s.m.requestDocumentAI=async(messages,settings)=>{assert.equal(settings.modelID,'vision:2');assert(messages[1].content[0].text.includes('对照识别'));assert(messages[1].content[1].image_url.url.startsWith('data:image/'));return s.reply();};
 await s.m.reviewCollationWithAI(s.task);
 assert.equal(s.task.parsedResult.document.blocks[0].text,before);assert.equal(s.finding.status,'pending');assert.equal(s.finding.ai.verdict,'b');
 assert.equal(s.task.parsedResult.collation.ai.status,'completed');assert(s.task.parsedResult.collation.ai.runs[0].raw.includes('修正'));
 assert.equal(s.m.collationAISuggestion({document:s.task.parsedResult.document},s.finding)[0].after,before.replace('原文','修正'));
});
test('AI suggestions that lose images or footnotes fail without altering either engine result',async()=>{
 const s=aiReviewFixture(),before=JSON.stringify(s.task.parsedResult.document);
 s.m.requestDocumentAI=async()=>s.reply('修正');await s.m.reviewCollationWithAI(s.task);
 assert.equal(s.task.parsedResult.collation.status,'ready');assert.equal(s.task.parsedResult.collation.ai.status,'failed');assert.equal(s.finding.status,'pending');
 assert.equal(JSON.stringify(s.task.parsedResult.document),before);assert.equal(s.m.collationAISuggestion({document:s.task.parsedResult.document},s.finding),null);
});
test('AI retry processes failed advice without rerunning OCR or erasing completed comparison',async()=>{
 const s=aiReviewFixture();s.m.requestDocumentAI=async()=>{throw Error('controlled timeout')};await s.m.reviewCollationWithAI(s.task);
 const review={source:{id:1},original:s.attachment,document:s.task.parsedResult.document,collation:s.task.parsedResult.collation,root:'/review'};
 let saved=0;s.m.saveCollationReview=async()=>{saved++;return {attachment:{id:2,getFilePath:async()=>'/review2/file.md'}}};
 s.m.getCollationAISettings=()=>s.settings;s.m.parseAttachmentWithMineru=async()=>{throw Error('OCR must not rerun')};
 s.m.requestDocumentAI=async()=>s.reply();await s.m.retryCollationAIReview(review,new AbortController().signal);
 assert.equal(review.collation.ai.status,'completed');assert(s.files.has('/review/collation.json'));assert.equal(saved,1);assert.equal(review.source.id,2);assert.equal(review.document.blocks[0].text,s.finding.a.replace('原文','修正'));
});
test('AI model is snapshotted independently from recognition sources and disabled mode adds no AI configuration',()=>{
 const s=setup();s.pref('llmProviders',JSON.stringify([{id:'vision',llmApiBaseURL:'https://controlled.invalid',llmModel:'a-model',llmModel2:'review-model'}]));
 s.pref('collationEnabled',true);s.pref('collationA','mineru-cloud');s.pref('collationB','paddle-local');
 let settings=s.m.getSettings();assert.equal(settings.collationAI,undefined);
 s.pref('collationAIEnabled',true);s.pref('collationAIModel','vision:2');settings=s.m.getSettings();
 s.pref('collationAIModel','vision:1');assert.equal(settings.collationAI.model,'review-model');assert.equal(settings.readerA.parserService,'mineru');
});
test('automatic AI collation saves a new edition, preserves base A and reuses the correction after a save failure',async()=>{
 const s=aiReviewFixture();s.task.settings.collationAIEnabled=true;s.m.requestDocumentAI=async()=>s.reply();await s.m.reviewCollationWithAI(s.task);
 const baseDocument=JSON.stringify(s.task.parsedResult.document),base={attachment:{key:'BASE',id:10}};let attempts=0,corrected;
 s.m.parentForDocument=()=>null;
 s.m.saveResultAsMarkdownAttachment=async options=>{attempts++;assert.equal(options.titleSuffix,' · AI 校勘');corrected=options.parsedResult;if(attempts===1)throw Error('controlled save failure');return {attachment:{id:11,key:'CORRECTED'}}};
 await assert.rejects(s.m.saveAutomaticCollation(s.task,base),/controlled save failure/);
 assert.equal(JSON.stringify(s.task.parsedResult.document),baseDocument);assert(s.task.aiCorrectedResult);
 const saved=await s.m.saveAutomaticCollation(s.task,base);assert.equal(saved.attachment.id,11);assert.equal(attempts,2);
 assert.equal(corrected.collation.baseAttachmentKey,'BASE');assert.equal(corrected.collation.ai.applied,1);assert.equal(corrected.collation.findings[0].confirmedBy,'ai');assert(corrected.document.blocks[0].text.startsWith('修正'));
 assert.equal(s.task.aiCorrectedResult,null);
 const finding=corrected.collation.findings[0],block=corrected.document.blocks[0];
 s.m.applyCollationDecision(corrected,finding,[{id:block.id,before:block.text,after:block.text.replace('修正','人工修正')}],'人工核图');
 assert.equal(finding.confirmedBy,'manual');assert.equal(finding.decisions.length,2);assert(block.text.startsWith('人工修正'));
});
test('automatic AI collation keeps uncertain readings and invalid protected references unchanged',async()=>{
 for(const reply of [s=>JSON.stringify([{id:'d1',verdict:'uncertain',reason:'原图不清',edits:[]}]),s=>s.reply('遗漏引用')]) {
  const s=aiReviewFixture(),before=JSON.stringify(s.task.parsedResult.document);s.m.requestDocumentAI=async()=>reply(s);await s.m.reviewCollationWithAI(s.task);
  assert.equal(s.m.applyAICollation({document:s.task.parsedResult.document,collation:s.task.parsedResult.collation}),0);assert.equal(JSON.stringify(s.task.parsedResult.document),before);assert.equal(s.finding.status,'pending');
 }
});
test('uncertain and unknown AI response identities do not become unchecked replacements',async()=>{
 const s=aiReviewFixture();s.m.requestDocumentAI=async()=>JSON.stringify([{id:'d1',verdict:'uncertain',reason:'原图不清晰',edits:[]}]);
 await s.m.reviewCollationWithAI(s.task);assert.equal(s.m.collationAISuggestion({document:s.task.parsedResult.document},s.finding),null);assert.equal(s.finding.status,'pending');
 const t=aiReviewFixture();t.m.requestDocumentAI=async()=>JSON.stringify([{id:'unknown',verdict:'a',reason:'x',edits:[]}]);await t.m.reviewCollationWithAI(t.task);assert.equal(t.task.parsedResult.collation.ai.status,'failed');
});


test('Paddle keeps one figure when layout uses a bare name and markdown resource uses images directory',()=>{
 const s=setup(),doc=s.d.fromPaddle([{prunedResult:{parsing_res_list:[{block_label:'image',block_content:'![](figure.png)'}]},markdown:{images:{'images/figure.png':'bytes'}}}]);
 assert.equal(doc.blocks.filter(block=>block.type==='figure').length,1);
});


test('MinerU ZIP resolves a unique bare image name to its images directory and refuses ambiguous names',async()=>{
 const s=setup();let reads=[];s.m.readZipEntryBytes=async(_zip,_dir,name)=>{reads.push(name);return new Uint8Array([1,2]);};
 const options={resourceURL:'figure.png',markdownEntryName:'full.md',zipReader:{},tempDir:'/tmp',embeddedByEntry:new Map(),addEmbedded:(entryName,_mime,bytes)=>({entryName,bytes})};
 const image=await s.m.resolveArchiveImageReference({...options,entryMap:new Map([['images/figure.png','images/figure.png']])});assert.equal(image.entryName,'images/figure.png');assert.equal(reads.length,1);
 const ambiguous=await s.m.resolveArchiveImageReference({...options,entryMap:new Map([['a/figure.png','a/figure.png'],['b/figure.png','b/figure.png']])});assert.equal(ambiguous,null);assert.equal(reads.length,1);
});

test('dual OCR with AI disabled never calls an additional model',async()=>{
 const s=setup(),document=s.d.fromPaddle([{prunedResult:{parsing_res_list:[{block_label:'text',block_content:'甲'}]}}]);
 s.m.parseAttachmentWithMineru=async()=>({document:s.d.fromPaddle([{prunedResult:{parsing_res_list:[{block_label:'text',block_content:'乙'}]}}]),markdownText:'乙'});
 s.m.requestDocumentAI=async()=>{throw Error('AI must not be called')};
 const task={attachment:s.attachment,settings:{collationA:'mineru-cloud',collationB:'paddle-local',collationAIEnabled:false},parsedResult:{document},controller:new AbortController()};
 await s.m.prepareCollation(task);assert.equal(task.parsedResult.collation.status,'ready');assert.equal(task.parsedResult.collation.ai,undefined);
});
test('AI advice image anchors are persisted using the same image paths as the document',async()=>{
 const s=aiReviewFixture();s.m.requestDocumentAI=async()=>s.reply();await s.m.reviewCollationWithAI(s.task);
 s.task.parsedResult.embeddedImages=[{marker:'docflow-image://img-1',fileName:'original.png',mimeType:'image/png',bytes:new Uint8Array([1])}];
 await s.m.saveDocumentData({getFilePath:async()=>'/out/full.md'},s.task.parsedResult);
 const stored=JSON.parse(new TextDecoder().decode(s.files.get('/out/_ocrflow/collation.json')));
 assert(stored.findings[0].ai.edits[0].text.includes('images/image-1.png'));
 assert(!stored.findings[0].ai.edits[0].text.includes('docflow-image://'));
 assert(stored.ai.runs[0].raw.includes('docflow-image://'),'original AI response is preserved without rewriting');
});

test('review opens a source-specific window and brings it forward',async()=>{
 const s=setup(),source={id:8,getFilePath:async()=>'/review/book.html'};let args,focused=0;
 s.m.collectDocumentTasks=()=>[{source}];s.context.Zotero.Items.getByLibraryAndKey=()=>s.attachment;
 s.write('/review/_ocrflow/document.json',JSON.stringify({source:{libraryID:1,key:'PDFKEY'}}));
 s.write('/review/_ocrflow/collation.json',JSON.stringify({status:'ready',findings:[]}));
 const reviewWindow={focus:()=>focused++};s.context.Zotero.getMainWindow=()=>({openDialog:(...options)=>{args=options;return reviewWindow;}});
 assert.equal(await s.m.openCollationReview({selectedItems:[source]}),reviewWindow);
 assert.equal(focused,1);assert.equal(args[1],'ocrflow-collation-8');assert.equal(args[3].review.source,source);
});

test('collation page images reuse the open PDF reader without selecting its tab again',async()=>{
 const s=setup();let opens=0,renders=0;
 const canvas={getContext:()=>({}),toDataURL:()=> 'data:image/png;base64,YQ=='};
 const view={initializedPromise:Promise.resolve(),_iframeWindow:{Object,document:{createElement:()=>canvas}}};
 const reader={itemID:1,_initPromise:Promise.resolve(),_internalReader:{_primaryView:view}};
 s.context.Zotero.Reader={_readers:[reader],open:async()=>{opens++;return reader;}};
 s.m.outline={getReaderApp:()=>({pdfDocument:{getPage:async()=>({getViewport:()=>({width:600,height:800}),render:()=>{renders++;return {promise:Promise.resolve()};}})}})};
 const attachment={id:1,isPDFAttachment:()=>true};
 assert.equal(await s.m.collationPageImage(attachment,1),'data:image/png;base64,YQ==');
 assert.equal(opens,0);assert.equal(renders,1);assert.equal(canvas.width,0);
 reader._isTabClosed=true;await s.m.collationPageImage(attachment,1);assert.equal(opens,1);
 s.context.Zotero.Reader.open=async()=>undefined;
 await assert.rejects(()=>s.m.collationPageImage(attachment,1),/请先打开此 PDF/);
});

test('image timeout is visible, retry keeps edits, and same-page findings reuse the image',async()=>{
 const s=setup(),finding={page:1},review={original:s.attachment,collation:{findings:[finding]}};
 const nodes=new Map(['image','image-status','retry-image','edits','reason','checked'].map(id=>[id,{textContent:'',value:'人工草稿',checked:false}]));
 const context={window:{arguments:[{plugin:s.m,review}],addEventListener:()=>{}},document:{getElementById:id=>nodes.get(id)}};
 vm.createContext(context);vm.runInContext(fs.readFileSync('collation-dialog.js','utf8'),context);
 const dialog=context.OCRFlowCollationDialog;let expire,calls=0;
 s.context.setTimeout=(fn,ms)=>{assert.equal(ms,30000);expire=fn;return 1;};s.context.clearTimeout=()=>{};
 s.m.withTimeout=s.withTimeout;s.m.collationPageImage=()=>{calls++;return new Promise(()=>{});};
 const loading=dialog.loadImage(finding);assert.match(nodes.get('image-status').textContent,/正在加载/);
 await Promise.resolve();expire();await loading;
 assert.match(nodes.get('image-status').textContent,/超时.*重试/);assert.equal(nodes.get('retry-image').hidden,false);assert.equal(dialog.loadedPage,null);
 s.m.collationPageImage=async()=>{calls++;return 'data:image/png;base64,YQ==';};
 await dialog.loadImage(finding);assert.equal(dialog.loadedPage,1);assert.equal(nodes.get('edits').value,'人工草稿');assert.equal(nodes.get('checked').checked,false);
 review.collation.findings[0]={page:1};await dialog.loadImage(dialog.current());
 assert.equal(calls,2);assert.equal(nodes.get('retry-image').hidden,true);
});

test('paused aligned translation exposes the API error and retries missing paragraphs with saved model settings',async()=>{
 const s=setup();vm.runInContext(fs.readFileSync('task-sidebar.js','utf8'),s.context);const sidebar=s.context.OCRFlowTaskSidebar;sidebar.init(s.m);s.m.sidebar=sidebar;sidebar.views.set({},{});
 s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'First.\n\nSecond.'});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 const settings={workKind:'translate',model:'old',apiBaseURL:'https://controlled.invalid/v1',contextWindow:32768,translateLanguage:'中文',translateChunkSize:30,translateConcurrency:1,translateRetryCount:0};
 const task={kind:'translate',settings,controller:new AbortController(),mineruSource:{},parentItem:{}};
 let paused;const waiting=new Promise(resolve=>paused=resolve),calls=[];let saved;
 s.m.refreshParseQueueDialog=()=>{if(task.decision)paused();};
 s.context.fetch=async(_url,options)=>{const payload=JSON.parse(options.body),items=JSON.parse(payload.messages[1].content);calls.push({model:payload.model,ids:items.map(i=>i.id)});
  if(payload.model==='old'&&items.some(i=>i.id==='p2.0'))return {ok:false,status:429,text:async()=> 'controlled rate limit'};
  return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(items.map(i=>({id:i.id,text:'译 '+i.text})))}}]})};};
 s.m.saveTranslationAsMarkdownAttachment=async value=>saved=value;
 const running=s.m.runAlignedTranslationTask(task);await waiting;
 assert.match(task.decision.options.failures[0].error,/429.*controlled rate limit/);assert.equal(task.decision.options.savable,1);assert.match(task.detail,/翻译已暂停/);
 assert.equal(sidebar.stepState(task,{state:'running'}),'waiting');
 s.m.getTranslationSettings=()=>({...settings,model:'new'});s.m.resolveTaskDecision(task,'retry');await running;
 assert.equal(calls.filter(c=>c.ids.includes('p1.0')).length,1);assert.equal(calls.at(-1).model,'new');assert.equal(saved.translationData.length,2);assert(saved.translationData.every(p=>p.complete));
});

test('zero completed translation cannot save and invalid retry settings leave the decision available',async()=>{
 const s=setup();vm.runInContext(fs.readFileSync('task-sidebar.js','utf8'),s.context);const sidebar=s.context.OCRFlowTaskSidebar;sidebar.init(s.m);s.m.sidebar=sidebar;sidebar.views.set({},{});
 const task={kind:'translate',settings:{translateLanguage:'中文'},controller:new AbortController()};
 const waiting=s.m.requestTaskDecision(task,{completed:1,savable:0,total:2,failures:[{error:'401 invalid key'}]});
 assert.throws(()=>s.m.resolveTaskDecision(task,'save'),/尚无完整译段/);assert(task.decision);
 s.m.getTranslationSettings=()=>{throw Error('invalid model settings');};assert.throws(()=>s.m.resolveTaskDecision(task,'retry'),/invalid model settings/);assert(task.decision);
 s.m.getTranslationSettings=()=>({translateLanguage:'English'});assert.throws(()=>s.m.resolveTaskDecision(task,'retry'),/语言已改变/);assert(task.decision);
 task.controller.abort();await assert.rejects(waiting);assert.equal(task.decision,null);
});

test('HTTP 429 respects Retry-After and retries without showing the stale source-reading phase',async()=>{
 const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'First.\n\nSecond.'});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 const task={settings:{workKind:'translate',model:'controlled',apiBaseURL:'https://controlled.invalid/v1',contextWindow:32768,translateLanguage:'中文',translateRetryCount:1},controller:new AbortController(),mineruSource:{},parentItem:{}};
 const phases=[],waits=[];let calls=0,saved;
 s.m.refreshParseQueueDialog=()=>phases.push(task.detail);s.m.delayParsePoll=async(ms,{signal})=>{signal.throwIfAborted();waits.push(ms);};
 s.context.fetch=async(_url,options)=>{calls++;if(calls===1)return {ok:false,status:429,headers:{get:()=> '7'},text:async()=> 'inference exceeds tpm/rpm limit'};
 const items=JSON.parse(JSON.parse(options.body).messages[1].content);return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(items)}}]})};};
 s.m.saveTranslationAsMarkdownAttachment=async value=>saved=value;
 await s.m.runAlignedTranslationTask(task);assert.equal(calls,2);assert.equal(waits.length,1);assert(waits[0]>6900&&waits[0]<=7000);
 assert(phases.some(text=>text.includes('正在请求模型翻译')));assert(phases.some(text=>text.includes('服务限流（HTTP 429）')));assert(saved.translationData.every(pair=>pair.complete));
});

test('translation can be canceled during rate-limit cooldown without another request or save',async()=>{
 const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'First.'});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 const task={settings:{workKind:'translate',model:'controlled',apiBaseURL:'https://controlled.invalid/v1',contextWindow:32768,translateLanguage:'中文',translateRetryCount:1},controller:new AbortController(),mineruSource:{},parentItem:{}};
 let waiting,calls=0;const paused=new Promise(resolve=>waiting=resolve);
 s.m.refreshParseQueueDialog=()=>{if(task.detail?.includes('服务限流'))waiting();};
 s.context.fetch=async()=>{calls++;return {ok:false,status:429,text:async()=> 'rate limit'};};
 s.m.saveTranslationAsMarkdownAttachment=async()=>{throw Error('must not save');};
 const running=s.m.runAlignedTranslationTask(task);await paused;task.controller.abort();await assert.rejects(running);assert.equal(calls,1);
});

test('paragraph batch sizes respect the configured model output budget',async()=>{
 const s=setup(),text=Array.from({length:40},(_,i)=>`Paragraph ${i}: historical text with details.`).join('\n\n');
 s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:text});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 let batches=0;s.m.requestDocumentAI=async messages=>{const items=JSON.parse(messages[1].content);assert(items.reduce((sum,item)=>sum+s.m.estimateAITokens(JSON.stringify(item)),0)<=512);batches++;return JSON.stringify(items);};
 s.m.saveTranslationAsMarkdownAttachment=async value=>assert.equal(value.translationData.length,40);
 await s.m.runAlignedTranslationTask({settings:{workKind:'translate',outputTokens:512,contextWindow:32768,translateLanguage:'中文'},controller:new AbortController(),mineruSource:{},parentItem:{}});
 assert(batches>1);
});

test('exhausted rate-limit retries pause later batches instead of sending the entire document',async()=>{
 const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'First.\n\nSecond.\n\nThird.'});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});let calls=0;
 s.m.requestDocumentAI=async()=>{calls++;const error=Error('429 rate limit');error.status=429;throw error;};
 s.m.requestTaskDecision=async(_task,options)=>{assert.equal(options.failures.length,3);assert.match(options.failures[1].error,/暂未请求/);return 'discard';};
 await assert.rejects(()=>s.m.runAlignedTranslationTask({settings:{workKind:'translate',translateChunkSize:30,translateRetryCount:0,contextWindow:32768,translateLanguage:'中文',translateConcurrency:1},controller:new AbortController(),mineruSource:{},parentItem:{}}),/429/);
 assert.equal(calls,1);
});

test('cross-page prose is one translation unit while actual paragraphs keep their own page sources',()=>{
 const s=setup(),settings={workKind:'translate',contextWindow:32768};
 const units=s.m.translationUnits('<!--ocrflow-page:1-->\n\nThe argument continues\n\n<!--ocrflow-page:2-->\n\non the next page.\n\nA separate paragraph.\n\n<!--ocrflow-page:3-->\n\nAnother paragraph.',settings);
 assert.equal(units.length,3);assert.equal(units[0].source,'The argument continues on the next page.');assert.deepEqual(Array.from(units[0].pages),[1,2]);assert.equal(units[0].page,1);
 assert.equal(units[1].page,2);assert.deepEqual(Array.from(units[1].pages),[2]);assert.equal(units[2].page,3);
 const inline=s.m.translationUnits('<!--ocrflow-page:2-->\n\nFirst<!--ocrflow-page:3-->second<!--ocrflow-page:4-->third.',settings);
 assert.equal(inline[0].source,'First second third.');assert.deepEqual(Array.from(inline[0].pages),[2,3,4]);assert.equal(inline[0].page,2);
});

test('page joins handle Chinese and Arabic spacing without merging headings, lists, notes or complete paragraphs',()=>{
 const s=setup(),settings={workKind:'translate',contextWindow:32768};
 const units=s.m.translationUnits('<!--ocrflow-page:1-->\n\n这是跨页的\n\n<!--ocrflow-page:2-->\n\n同一段正文。',settings);
 assert.equal(units[0].source,'这是跨页的同一段正文。');
 const arabic=s.m.translationUnits('<!--ocrflow-page:1-->\n\nتاريخ الجزائر\n\n<!--ocrflow-page:2-->\n\nفي القديم والحديث.',settings);
 assert.equal(arabic.length,1);assert.equal(arabic[0].source,'تاريخ الجزائر في القديم والحديث.');
 for(const next of ['# New chapter','- New list item','[^1]: Footnote','| Table |','![Figure](image.png)','```js\ncode\n```']) {
  assert.equal(s.m.translationUnits('<!--ocrflow-page:1-->\n\nUnfinished text\n\n<!--ocrflow-page:2-->\n\n'+next,settings).length,2);
 }
 assert.equal(s.m.translationUnits('<!--ocrflow-page:1-->\n\nComplete paragraph.\n\n<!--ocrflow-page:2-->\n\nAnother paragraph.',settings).length,2);
 assert.equal(s.m.translationUnits('Two real paragraphs\n\nwithout any page boundary',settings).length,2);
 assert.equal(s.m.translationUnits('<!--ocrflow-page:1-->\n\nUnfinished\n\n<!--ocrflow-page:3-->\n\nmissing page in between',settings).length,2);
});

test('bilingual translation sends a cross-page paragraph together and displays all source pages',async()=>{
 const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'<!--ocrflow-page:1-->\n\nA continuous argument\n\n<!--ocrflow-page:2-->\n\nacross the page boundary.'});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 let input,saved;s.m.requestDocumentAI=async messages=>{input=JSON.parse(messages[1].content);return JSON.stringify(input.map(item=>({...item,text:'跨页段落的完整译文。'})));};
 s.m.saveTranslationAsMarkdownAttachment=async value=>{saved=value;return s.m.saveDocumentAttachment({libraryID:1,title:'跨页翻译',markdown:value.translatedText,format:'html',pairs:value.pairs});};
 await s.m.runAlignedTranslationTask({settings:{workKind:'translate',contextWindow:32768,translateLanguage:'中文',outputFormat:'html',translationMode:'bilingual'},controller:new AbortController(),mineruSource:{},parentItem:{}});
 assert.equal(input.length,1);assert.equal(input[0].text,'A continuous argument across the page boundary.');assert.equal(saved.pairs.length,1);assert.deepEqual(Array.from(saved.pairs[0].pages),[1,2]);
 const output=[...s.files.entries()].find(([name])=>name.startsWith('/storage/')&&name.endsWith('.html'));
 assert(new TextDecoder().decode(output[1]).includes('原文第 1、2 页'));
});

test('OpenRouter MiMo translation requests strict JSON schema and validates paragraph IDs and protected tokens',async()=>{
 const s=setup(),settings={apiBaseURL:'https://openrouter.ai/api/v1',apiKey:'test-only',model:'xiaomi/mimo-v2.6-flash',workKind:'translate',contextWindow:1048576,outputTokens:131072,translateLanguage:'中文',translateRequestParams:{provider:{order:['controlled-provider']}}};
 let sent;
 s.context.fetch=async(_url,options)=>{
  sent=JSON.parse(options.body);
  return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({'p2.0':'第二段','p1.0':'第一段 ⟦K0⟧'})}}]})};
 };
 const items=[{id:'p1.0',text:'First ⟦K0⟧'},{id:'p2.0',text:'Second'}];
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch(items,settings)),['第一段 ⟦K0⟧','第二段']);
 assert.equal(sent.response_format.type,'json_schema');assert.equal(sent.response_format.json_schema.strict,true);
 assert.equal(sent.reasoning.enabled,false);assert.equal(s.m.translationBatchBudget(settings),4096);
 const schema=sent.response_format.json_schema.schema;assert.equal(schema.type,'object');assert.deepEqual(schema.required,['p1.0','p2.0']);
 assert.deepEqual(schema.properties,{'p1.0':{type:'string'},'p2.0':{type:'string'}});
 assert.equal(sent.provider.require_parameters,true);assert.deepEqual(sent.provider.order,['controlled-provider']);
 assert.equal(settings.translateRequestParams.provider.require_parameters,undefined,'Saved request settings are not mutated');
 await s.m.translateAlignedBatch(items,{...settings,translateChunkSize:1024,translateRequestParams:{reasoning:{enabled:true}}});
 assert.equal(sent.reasoning.enabled,true,'Explicit user reasoning settings take precedence');
 assert.equal(s.m.translationBatchBudget({...settings,translateChunkSize:1024}),1024);
 s.m.requestDocumentAI=async()=>JSON.stringify({translations:[{id:'p1.0',text:'Token removed'},{id:'p2.0',text:'第二段'}]});
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch(items,settings)),[null,'第二段']);
 s.m.requestDocumentAI=async()=>JSON.stringify({translations:[{id:'other',text:'wrong'}]});
 await assert.rejects(s.m.translateAlignedBatch(items,settings),/未知段落 ID/);
});

test('translation format errors expose parse details while legacy JSON arrays remain accepted',async()=>{
 const s=setup(),items=[{id:'p1.0',text:'First'}],settings={translateLanguage:'中文'};
 s.m.requestDocumentAI=async()=> 'Here is the translation: [{"id":"p1.0","text":"第一段"}]';
 await assert.rejects(s.m.requestAlignedTranslationBatch(items,settings),error=>error.name==='TranslationResponseFormatError'&&error.responseText.includes('Here is the translation')&&error.message.includes('JSON 无效')&&error.message.includes('返回开头')&&error.message.includes('Here is the translation'));
 s.m.requestDocumentAI=async()=> '```json\n[{"id":"p1.0","text":"第一段"}]\n```';
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch(items,settings)),['第一段']);
 s.m.requestDocumentAI=async()=> '[null]';await assert.rejects(s.m.translateAlignedBatch(items,settings),/条目或 ID 无效/);
});

test('malformed multi-paragraph responses split down to single paragraphs with quoted Markdown fallback',async()=>{
 const s=setup(),calls=[];
 const units=['First ⟦K0⟧','Second','Third'].map((text,index)=>({id:'p'+(index+1)+'.0',text,unit:{translated:[null]},index:0}));
 s.m.requestDocumentAI=async messages=>{
  calls.push(messages);
  if(messages[0].content.includes('Input is a JSON array')){
   const input=JSON.parse(messages[1].content);
   if(input.length===1&&input[0].id==='p3.0')return JSON.stringify([{id:'p3.0',text:'第三段'}]);
   return '[{"id":"p1.0","text":"译文中有"未转义引号""}]';
  }
  return messages[1].content.includes('First')?'第一段“引号”\n第二行 ⟦K0⟧':'第二段';
 };
 const result=await s.m.translateAlignedBatch(units,{translateLanguage:'中文'},new AbortController().signal);
 assert.deepEqual(Array.from(result),['第一段“引号”\n第二行 ⟦K0⟧','第二段','第三段']);
 assert.deepEqual(units.map(item=>item.unit.translated[0]),Array.from(result));
 const count=calls.length;
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch(units,{translateLanguage:'中文'})),Array.from(result));
 assert.equal(calls.length,count,'Already completed paragraphs never request translation again');
});

test('a failed split retains successful sub-batches and retry only requests the unfinished paragraphs',async()=>{
 const s=setup(),calls=[],items=['p1.0','p2.0'].map(id=>({id,text:id,unit:{translated:[null]},index:0}));
 let interrupted=true;
 s.m.requestDocumentAI=async messages=>{
  const input=JSON.parse(messages[1].content);calls.push(input.map(item=>item.id));
  if(input.length>1)return 'invalid JSON';
  if(input[0].id==='p2.0'&&interrupted){const error=new Error('rate limited');error.status=429;throw error;}
  return JSON.stringify(input.map(item=>({...item,text:'译 '+item.id})));
 };
 await assert.rejects(s.m.translateAlignedBatch(items,{translateLanguage:'中文'}),error=>error.status===429);
 assert.equal(items[0].unit.translated[0],'译 p1.0');assert.equal(items[1].unit.translated[0],null);
 interrupted=false;
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch(items,{translateLanguage:'中文'})),['译 p1.0','译 p2.0']);
 assert.deepEqual(calls,[['p1.0','p2.0'],['p1.0'],['p2.0'],['p2.0']]);
});

test('single-paragraph fallback preserves anchor checks and rejects JSON wrappers',async()=>{
 const s=setup(),item={id:'p321.0',text:'Text ⟦K0⟧'};let calls=0;
 s.m.requestDocumentAI=async()=>++calls===1?'invalid JSON':'译文没有标记';
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch([item],{translateLanguage:'中文'})),[null]);
 s.m.requestDocumentAI=async messages=>messages[0].content.includes('Input is a JSON array')?'invalid JSON':'Here is [{"id":"p321.0","text":"译文 ⟦K0⟧"}]';
 await assert.rejects(s.m.translateAlignedBatch([item],{translateLanguage:'中文'}),/仍返回 JSON 包装/);
});

test('repeated top-margin headings are treated as running headers while the real chapter heading is retained',()=>{
 const s=setup(),doc=s.d.create('mineru');
 doc.pages=[1,2,3,4].map(page=>({page,size:[600,800]}));
 const title=s.d.add(doc,'heading','INTRODUCTION',1,[100,220,450,240]);
 s.d.add(doc,'paragraph','Germany expanded. He was',1,[50,600,550,740]);
 const header=s.d.add(doc,'heading','INTRODUCTION',2,[100,70,450,84]);
 s.d.add(doc,'paragraph','reluctant to intervene.',2,[50,100,550,300]);
 s.d.add(doc,'header','INTRODUCTION',3,[100,72,450,86]);
 s.d.add(doc,'paragraph','A separate paragraph.',3,[50,100,550,300]);
 s.d.add(doc,'heading','INTRODUCTION',4,[100,71,450,85]);
 s.d.add(doc,'paragraph','Another paragraph.',4,[50,100,550,300]);
 const markdown=s.d.render(doc),paragraphs=s.m.translationParagraphs(markdown,doc);
 assert.equal(paragraphs.filter(p=>p.text==='## INTRODUCTION').length,1);
 assert(paragraphs.some(p=>p.text==='Germany expanded. He was reluctant to intervene.'&&p.pages.join(',')==='1,2'));
 assert.equal(header.type,'heading','Reading old metadata does not modify the stored source');
 const legacy=JSON.parse(JSON.stringify(doc));
 legacy.layout=legacy.pages.map(page=>({page:page.page,size:page.size,regions:legacy.blocks.filter(b=>b.fragments[0].page===page.page).map(b=>({text:b.text,rect:b.fragments[0].rect}))}));
 legacy.pages.forEach(page=>delete page.size);legacy.blocks.forEach(block=>block.fragments[0].rect=null);
 assert(s.m.translationParagraphs(markdown,legacy).some(p=>p.text==='Germany expanded. He was reluctant to intervene.'));
 s.d.prepare(doc);assert.equal(header.type,'header');assert.equal(title.type,'heading');
 assert(s.d.visible(doc).some(b=>b.text.includes('He was<!--ocrflow-page:2--> reluctant')));
});

test('a first chapter title in the top margin remains visible and a genuine next chapter blocks joining',()=>{
 const s=setup(),doc=s.d.create('mineru');doc.pages=[1,2,3].map(page=>({page,size:[600,800]}));
 for(const page of [1,2,3])s.d.add(doc,'heading','CHAPTER ONE',page,[100,60,450,80]);
 const headers=s.d.runningHeaders(doc);assert.equal(headers.length,2);assert(!headers.includes(doc.blocks[0]));
 const markdown='<!--ocrflow-page:1-->\n\nAn unfinished sentence\n\n<!--ocrflow-page:2-->\n\n## A DIFFERENT CHAPTER\n\nA new paragraph.';
 assert.equal(s.m.translationParagraphs(markdown,doc).length,3);
});

test('a long cross-page paragraph stays together even when MiMo batches use a smaller soft limit',()=>{
 const s=setup(),settings={apiBaseURL:'https://openrouter.ai/api/v1',model:'xiaomi/mimo-v2.6-flash',workKind:'translate',contextWindow:1048576,outputTokens:16384,translateLanguage:'中文'};
 const text='First part '.repeat(400)+'<!--ocrflow-page:2-->'+ 'continued part '.repeat(300);
 const units=s.m.translationUnits('<!--ocrflow-page:1-->'+text,settings);
 assert.equal(units.length,1);assert.equal(units[0].fragments.length,1);assert(units[0].source.length>4096);
 assert.deepEqual(Array.from(units[0].pages),[1,2]);assert.equal(s.m.translationBatchBudget(settings),4096);
});

test('platform-neutral response decoding accepts ID-bearing variants and rejects mismatched IDs',()=>{
 const s=setup(),items=[{id:'p1.0',text:'First ⟦K0⟧'},{id:'p2.0',text:'Second'}];
 for(const output of [[{id:'p2.0',text:'第二段'},{id:'p1.0',text:'第一段 ⟦K0⟧'}],{translations:[{id:'p1.0',text:'第一段 ⟦K0⟧'},{id:'p2.0',text:'第二段'}]},{'p2.0':'第二段','p1.0':'第一段 ⟦K0⟧'}]){
  assert.deepEqual(Array.from(s.m.parseAlignedTranslationResponse(JSON.stringify(output),items)),['第一段 ⟦K0⟧','第二段']);
 }
 assert.deepEqual(Array.from(s.m.parseAlignedTranslationResponse('{"id":"p1.0","text":"第一段 ⟦K0⟧"}',items)),['第一段 ⟦K0⟧',null]);
 assert.throws(()=>s.m.parseAlignedTranslationResponse('{"wrong":"错位"}',items),error=>error.name==='TranslationResponseFormatError');
});

test('persistent content errors in one split do not prevent the sibling paragraph from translating',async()=>{
 const s=setup(),items=['p1.0','p2.0'].map(id=>({id,text:id,unit:{translated:[null]},index:0}));
 s.m.requestDocumentAI=async messages=>{
  if(!messages[0].content.includes('Input is a JSON array'))return 'Still {"id":"p1.0","text":"bad JSON"';
  const input=JSON.parse(messages[1].content);
  return input.length===1&&input[0].id==='p2.0'?JSON.stringify([{id:'p2.0',text:'第二段'}]):'bad JSON';
 };
 const output=await s.m.translateAlignedBatch(items,{translateLanguage:'中文'},new AbortController().signal);
 assert.deepEqual(Array.from(output),[null,'第二段']);assert.equal(items[1].unit.translated[0],'第二段');
 assert(items[0].error.includes('JSON'));
});

test('output truncation splits the request and single-paragraph JSON fallback remains ID-checked',async()=>{
 const s=setup(),calls=[];
 s.m.requestDocumentAI=async messages=>{
  const input=JSON.parse(messages[1].content);calls.push(input.length);
  if(input.length>1)throw s.m.aiOutputLimitError({max_tokens:8},{usage:{completion_tokens:8}});
  return JSON.stringify({id:input[0].id,text:'译 '+input[0].id});
 };
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch([{id:'p1.0',text:'First'},{id:'p2.0',text:'Second'}],{})),['译 p1.0','译 p2.0']);
 assert.deepEqual(calls,[2,1,1]);
 s.m.requestDocumentAI=async messages=>messages[0].content.includes('Input is a JSON array')?'bad JSON':'{"p1.0":"单段译文 ⟦K0⟧"}';
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch([{id:'p1.0',text:'First ⟦K0⟧'}],{})),['单段译文 ⟦K0⟧']);
});

test('provider refusal and filtering cannot be mistaken for a successful translation body',async()=>{
 const s=setup(),settings={apiBaseURL:'https://controlled.invalid/v1',model:'test-model',workKind:'translate',contextWindow:32768};
 for(const choice of [{finish_reason:'content_filter',message:{content:'{"p1.0":"not a translation"}'}},{finish_reason:'error',message:{content:'partial text'}},{finish_reason:'stop',message:{content:'body text',refusal:'Provider refused this response'}}]){
  s.context.fetch=async()=>({ok:true,json:async()=>({choices:[choice]})});
  await assert.rejects(s.m.requestDocumentAI([{role:'user',content:'Translate'}],settings),/未完成回复|Provider refused/);
 }
});

test('bilingual cross-page paragraphs display their full source range after a page was already introduced',async()=>{
 const s=setup();
 const item=await s.m.saveDocumentAttachment({libraryID:1,title:'Cross-page range',markdown:'译文',format:'html',pairs:[{id:'p1',source:'Earlier paragraph.',translated:'前段。',page:22,pages:[22]},{id:'p2',source:'He was reluctant.',translated:'他不愿意。',page:22,pages:[22,23]}]});
 const html=new TextDecoder().decode(s.files.get(await item.getFilePath()));
 assert.equal((html.match(/class="page-label"/g)||[]).length,2);
 assert(html.includes('来源原文第 22、23 页'));assert.equal((html.match(/class="source-range"/g)||[]).length,1);
});

const echoTranslation=async(_url,options)=>{const payload=JSON.parse(options.body),items=JSON.parse(payload.messages[1].content);
 const content=payload.response_format?.type==='json_schema'?JSON.stringify(Object.fromEntries(items.map(item=>[item.id,'译 '+item.text]))):JSON.stringify(items.map(item=>({...item,text:'译 '+item.text})));
 return {ok:true,json:async()=>({choices:[{message:{content}}]})};};

test('an unreadable document.json is ignored instead of failing the translation',async()=>{
 const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/doc/source.md',markdown:'First.\n\nSecond.'});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 s.write('/doc/_ocrflow/document.json','{bad');
 const task={settings:{workKind:'translate',model:'controlled',apiBaseURL:'https://controlled.invalid/v1',contextWindow:32768,translateLanguage:'中文'},controller:new AbortController(),mineruSource:{},parentItem:{}};
 let saved;s.context.fetch=echoTranslation;s.m.saveTranslationAsMarkdownAttachment=async value=>saved=value;
 await s.m.runAlignedTranslationTask(task);assert(saved.translationData.every(pair=>pair.complete));
});

test('a cached translation keyed by the legacy budget field keeps its progress and rebuilds only when the paragraph budget changes',async()=>{
 const s=setup(),settings={workKind:'translate',model:'xiaomi/mimo-v2.6-flash',apiBaseURL:'https://openrouter.ai/api/v1',contextWindow:65536,translateLanguage:'中文'};
 const paragraphBudget=s.m.translationParagraphBudget(settings);assert.notEqual(paragraphBudget,s.m.translationBatchBudget(settings));
 const units=s.m.translationUnits('One.\n\nTwo.',settings);units[0].translated[0]='一。';
 let reads=0,requested=[];s.m.readSourceMarkdown=async()=>{reads++;return {filePath:'/source.md',markdown:'One.\n\nTwo.'};};s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 s.context.fetch=async(url,options)=>{requested.push(...JSON.parse(JSON.parse(options.body).messages[1].content).map(item=>item.id));return echoTranslation(url,options);};
 s.m.saveTranslationAsMarkdownAttachment=async()=>{};
 const task={settings,controller:new AbortController(),mineruSource:{},parentItem:{},translation:{language:'中文',budget:paragraphBudget,units,images:[]}};
 await s.m.runAlignedTranslationTask(task);assert.equal(reads,0);assert.deepEqual(requested,['p2.0']);assert.equal(task.translation.units[0].translated[0],'一。');
 task.translation={language:'中文',paragraphBudget:paragraphBudget+1,units,images:[]};
 await s.m.runAlignedTranslationTask(task);assert.equal(reads,1);assert.equal(task.translation.paragraphBudget,paragraphBudget);
});

test('persistent format errors stay within 3N requests and an exhausted quota stops splitting',async()=>{
 const s=setup(),make=()=>Array.from({length:8},(_v,i)=>({id:`p${i+1}.0`,text:`Text ${i} ⟦K0⟧`,unit:{translated:[null]},index:0}));let calls=0;
 s.m.requestDocumentAI=async()=>{calls++;return 'invalid JSON';};
 assert.deepEqual(Array.from(await s.m.translateAlignedBatch(make(),{translateLanguage:'中文'})),Array(8).fill(null));
 assert.equal(calls,23);
 calls=0;await assert.rejects(s.m.translateAlignedBatch(make(),{translateLanguage:'中文'},undefined,{left:2}),error=>error.name==='TranslationQuotaError');
 assert.equal(calls,2);
});

test('single-paragraph fallback keeps JSON-like source text and unwraps only known single-value wrappers',async()=>{
 const s=setup(),run=async(source,reply)=>{s.m.requestDocumentAI=async messages=>messages[0].content.includes('Input is a JSON array')?'invalid JSON':reply;
  return (await s.m.translateAlignedBatch([{id:'p1.0',text:source}],{translateLanguage:'中文'}))[0];};
 assert.equal(await run('[1, 2]','[1, 2]'),'[1, 2]');
 assert.equal(await run('{"name":"x"}','{"name":"x"}'),'{"name":"x"}');
 assert.equal(await run('Use "id": 5 here','使用 "id": 5'),'使用 "id": 5');
 assert.equal(await run('Hello','{"translation":"你好"}'),'你好');
 assert.equal(await run('Hello','```markdown\n你好\n```'),'你好');
 await assert.rejects(run('Hello','{"zh":"你好"}'),/仍返回 JSON 包装/);
});

test('running headers are dropped only near the top of a page while a matching body heading is kept',()=>{
 const s=setup(),doc=s.d.create('mineru');
 doc.pages=[1,2,3,4].map(page=>({page,size:[600,800]}));
 s.d.add(doc,'heading','INTRODUCTION',1,[100,220,450,240]);s.d.add(doc,'paragraph','Opening paragraph.',1,[50,300,550,400]);
 s.d.add(doc,'heading','INTRODUCTION',2,[100,70,450,84]);s.d.add(doc,'paragraph','Page two text.',2,[50,100,550,300]);
 s.d.add(doc,'heading','INTRODUCTION',3,[100,70,450,84]);s.d.add(doc,'paragraph','Page three first.',3,[50,100,550,200]);
 s.d.add(doc,'paragraph','Page three second.',3,[50,210,550,300]);s.d.add(doc,'heading','INTRODUCTION',3,[100,400,450,414]);
 s.d.add(doc,'paragraph','4',4,[290,40,310,50]);s.d.add(doc,'heading','INTRODUCTION',4,[100,70,450,84]);s.d.add(doc,'paragraph','Page four text.',4,[50,100,550,300]);
 const paragraphs=s.m.translationParagraphs(s.d.render(doc),doc),headings=paragraphs.filter(p=>p.text==='## INTRODUCTION');
 assert.deepEqual(Array.from(headings,p=>p.page),[1,3]);
});

test('the OpenRouter MiMo check matches only the exact model on openrouter.ai',()=>{
 const s=setup(),check=(apiBaseURL,model)=>s.m.isOpenRouterMiMo({apiBaseURL,model});
 assert.equal(check('https://openrouter.ai/api/v1','xiaomi/mimo-v2.6-flash'),true);
 assert.equal(check('https://openrouter.ai/api/v1','xiaomi/mimo-v2.6-flash:free'),false);
 assert.equal(check('https://example.com/openrouter.ai','xiaomi/mimo-v2.6-flash'),false);
 assert.equal(check('not a url','xiaomi/mimo-v2.6-flash'),false);
});

test('an error finish reason reports the per-choice error message',async()=>{
 const s=setup();
 s.context.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'error',error:{message:'upstream timeout'},message:{content:''}}]})});
 await assert.rejects(s.m.sendDocumentAI([{role:'user',content:'x'}],{apiBaseURL:'https://controlled.invalid/v1',model:'m'}),/upstream timeout/);
});

test('transient 5xx and connection failures back off briefly before retrying while format errors retry at once',async()=>{
 const run=async failures=>{
  const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown:'First.'});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
  const task={settings:{workKind:'translate',model:'controlled',apiBaseURL:'https://controlled.invalid/v1',contextWindow:32768,translateLanguage:'中文',translateRetryCount:2},controller:new AbortController(),mineruSource:{},parentItem:{}};
  const waits=[],phases=[];let calls=0;
  s.m.refreshParseQueueDialog=()=>phases.push(task.detail);s.m.delayParsePoll=async(ms,{signal})=>{signal.throwIfAborted();waits.push(ms);};
  s.context.fetch=async(url,options)=>{const failure=failures[calls++];if(failure)return failure();return echoTranslation(url,options);};
  s.m.saveTranslationAsMarkdownAttachment=async()=>{};
  await s.m.runAlignedTranslationTask(task);return {waits,phases,calls};
 };
 const unavailable=()=>({ok:false,status:503,headers:{get:()=>null},text:async()=>'overloaded'});
 const offline=()=>{throw new TypeError('NetworkError when attempting to fetch resource.');};
 let result=await run([unavailable,offline]);
 assert.deepEqual(result.waits,[2000,4000]);assert.equal(result.calls,3);assert(result.phases.some(text=>text.includes('服务暂时不可用')));
 const capped=()=>({ok:false,status:503,headers:{get:()=> '3600'},text:async()=>'maintenance'});
 assert.deepEqual((await run([capped])).waits,[60000]);
 const malformed=()=>({ok:true,json:async()=>({choices:[{message:{content:'not json'}}]})});
 assert.deepEqual((await run([malformed])).waits,[]);
});

const isolationSetup=(markdown,retryCount)=>{
 const s=setup();s.m.readSourceMarkdown=async()=>({filePath:'/source.md',markdown});s.m.inlineStoredImagesInMarkdownAttachment=async({markdownText})=>({markdownText,embeddedImages:[]});
 const task={settings:{workKind:'translate',model:'controlled',apiBaseURL:'https://controlled.invalid/v1',contextWindow:32768,translateLanguage:'中文',translateRetryCount:retryCount},controller:new AbortController(),mineruSource:{},parentItem:{}};
 const calls=[];let reply=()=> 'not json';
 s.m.delayParsePoll=async()=>{};s.m.saveTranslationAsMarkdownAttachment=async value=>task.saved=value;
 s.context.fetch=async(_url,options)=>{const messages=JSON.parse(options.body).messages,batch=messages[0].content.includes('Input is a JSON array');
  calls.push(batch?JSON.parse(messages[1].content).map(item=>item.id):'single');
  return {ok:true,json:async()=>({choices:[{message:{content:reply(batch,messages[1].content)}}]})};};
 return {s,task,calls,setReply:fn=>reply=fn};
};

test('paragraphs that failed on their own skip batching on later automatic retries and are re-batched after a manual retry',async()=>{
 const markdown=Array.from({length:8},(_v,i)=>`Paragraph ${i+1} uses \`code${i}\`.`).join('\n\n');
 const {s,task,calls,setReply}=isolationSetup(markdown,2);let decisions=0;
 s.m.requestTaskDecision=async()=>{decisions++;setReply((batch,content)=>batch?JSON.stringify(JSON.parse(content).map(item=>({...item,text:'译 '+item.text}))):'not json');return 'retry';};
 await s.m.runAlignedTranslationTask(task);
 assert.equal(decisions,1);
 assert.equal(calls.length,40,'23 requests in the first attempt, then 8 single requests in each of the two automatic retries, then one batch');
 assert(calls.slice(23,39).every(call=>call==='single'));
 assert.equal(calls[39].length,8,'a manual retry gives every paragraph a fresh batch attempt');
 assert(task.saved.translationData.every(pair=>pair.complete));
});

test('an isolated paragraph that succeeds on a later automatic retry is saved without another batch request',async()=>{
 const {s,task,calls,setReply}=isolationSetup('First `a`.\n\nSecond `b`.',1);
 s.m.requestTaskDecision=async()=>{throw new Error('no decision expected');};
 setReply((batch,content)=>{if(calls.length<=5)return 'not json';return '译 '+content;});
 await s.m.runAlignedTranslationTask(task);
 assert.equal(calls.length,7);assert.deepEqual(calls.slice(5),['single','single']);
 assert(task.saved.translationData.every(pair=>pair.complete));
});

test('legacy MiMo caches with a batch budget retain completed translations when resumed',async()=>{
 const {s,task,calls,setReply}=isolationSetup('One.\n\nTwo.',0);
 Object.assign(task.settings,{apiBaseURL:'https://openrouter.ai/api/v1',model:'xiaomi/mimo-v2.6-flash'});
 const units=s.m.translationUnits('One.\n\nTwo.',task.settings);units[0].translated[0]='一。';
 task.translation={language:'中文',budget:4096,units,images:[]};
 assert(s.m.translationParagraphBudget(task.settings)>4096);
 s.m.readSourceMarkdown=async()=>{throw new Error('A legacy cache must keep its existing units');};
 setReply((batch,content)=>JSON.stringify(JSON.parse(content).map(item=>({...item,text:'译 '+item.text}))));
 await s.m.runAlignedTranslationTask(task);
 assert.equal(task.translation.units,units);
 assert.deepEqual(calls,[['p2.0']]);
 assert.equal(task.saved.translationData[0].translated,'一。');
 assert(task.saved.translationData.every(pair=>pair.complete));
});

test('single-paragraph fallback preserves JSON business IDs and rejects wrong protocol IDs for prose',async()=>{
 const s=setup(),run=async(source,reply)=>{
  s.m.requestDocumentAI=async messages=>messages[0].content.includes('Input is a JSON array')?'invalid JSON':reply;
  return (await s.m.translateAlignedBatch([{id:'p1.0',text:source}],{translateLanguage:'中文'}))[0];
 };
 for(const [source,reply] of [
  ['{"id":"record-1","text":"Hello"}','{"id":"record-1","text":"你好"}'],
  ['[{"id":"record-1","text":"Hello"}]','[{"id":"record-1","text":"你好"}]'],
  ['{"translations":[{"id":"record-1","text":"Hello"}]}','{"translations":[{"id":"record-1","text":"你好"}]}'],
  ['{"id":"p1.0","text":"Hello ⟦K0⟧"}','{"id":"p1.0","text":"你好 ⟦K0⟧"}']
 ]) assert.equal(await run(source,reply),reply);
 for(const reply of ['{"id":"wrong","text":"你好"}','[{"id":"wrong","text":"你好"}]']){
  await assert.rejects(run('Hello',reply),/重复或未知段落 ID/);
 }
 assert.equal(await run('Hello','{"id":"p1.0","text":"你好"}'),'你好');
});

test('a file its service cannot read fails alone and never blocks the rest of the queue',async()=>{
 const {m}=setup(),file=(id,name)=>({id,attachmentFilename:name,getField:()=>name,getTags:()=>[],isPDFAttachment:()=>name.endsWith('.pdf')});
 const files=new Map([file(1,'a.png'),file(2,'b.pdf'),file(3,'c.png')].map(item=>[item.id,item])),parsed=[];
 m.openParseQueueDialog=()=>{};m.runOrganizeTask=task=>m.runParseTask(task);
 m.parseAttachmentWithMineru=async attachment=>{parsed.push(attachment.id);throw Error('stop after dispatch');};
 const settings={parserService:'marker',markerSettings:{apiType:'local',baseURL:'http://marker.invalid'},defaultServices:{}};
 m.parseQueue=[{id:1,kind:'organize',attachment:files.get(1),settings:{...settings},state:'queued'}];m.parseQueueNextID=2;
 await m.enqueueDocumentTasks('parse',[{attachment:files.get(3)},{attachment:files.get(2)}],settings);
 for(let i=0;i<20&&m.parseQueue.some(task=>task.state!=='failed');i++)await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(parsed,[2]);
 assert.deepEqual(Array.from(m.parseQueue,task=>task.state),['failed','failed','failed']);
 assert.match(m.parseQueue[0].error,/不支持此文件格式：png/);assert.match(m.parseQueue[1].error,/不支持此文件格式：png/);assert.equal(m.parseQueue[2].error,'stop after dispatch');
});

test('images a converter did not return become text while readable images and the body are kept',async()=>{
 const {m,write,attachment,context}=setup(),save=result=>m.saveDocumentAttachment({libraryID:1,parentItem:null,title:'x',markdown:result.markdownText,images:result.embeddedImages,tag:'#DocFlow-Parse'});
 write('/docs/notes.md','# 笔记\n\n![有图](images/a.png)\n\n![缺图](images/b.png)\n\n![](https://example.invalid/c.png)');write('/docs/images/a.png','png');
 const notes=await m.parseAttachmentWithMineru({...attachment,attachmentFilename:'notes.md',getFilePath:async()=>'/docs/notes.md'},{parserService:'mineru',apiMode:'cloud',defaultServices:{}});
 assert.equal(notes.embeddedImages.length,1);assert(notes.markdownText.includes('[图片缺失：缺图]'));assert.equal(notes.warning,'已保存正文，有 1 张图片无法读取');await save(notes);
 write('/docs/report.docx','docx');
 context.OCRFlowMarkItDown={connect:async()=>({mode:'mcp'}),convert:async()=>'正文\n\n![图一](data:image/png;base64...)\n\n![](Picture1.jpg)\n\n![完整](data:image/png;base64,AAAA)'};
 const report=await m.parseWithMarkItDown({...attachment,attachmentFilename:'report.docx',getFilePath:async()=>'/docs/report.docx'},{markitdownBaseURL:'http://markitdown.invalid'},{});
 assert.equal(report.embeddedImages.length,1);assert(report.markdownText.includes('[图片缺失：图一]\n\n[图片缺失]'));assert.equal(report.warning,'已保存正文，有 2 张图片无法读取');await save(report);
});

const load=(s,...names)=>{for(const name of names)vm.runInContext(fs.readFileSync(name,'utf8'),s.context,{filename:name});};
const translateSettings={workKind:'translate',contextWindow:32768,translateLanguage:'English',summaryRequestParams:{},translateRequestParams:{}};

test('a translated document does not block translating another document of the same parent',()=>{
 const s=setup(),items=new Map(),file=(id,name,tags,relatedItems)=>items.set(id,{id,key:'K'+id,libraryID:1,parentItemID:10,attachmentFilename:name,getTags:()=>tags.map(tag=>({tag})),relatedItems,isAttachment:()=>true,isRegularItem:()=>false,getField:()=>name});
 items.set(10,{id:10,isRegularItem:()=>true,getAttachments:()=>[1,2,3,4,5]});
 file(1,'a.pdf',[],['K3']);file(2,'b.pdf',[],['K4']);file(3,'a.md',['#DocFlow-Parse'],['K1']);file(4,'b.md',['#DocFlow-Parse'],['K2']);file(5,'a-zh.md',['#DocFlow-Translation'],['K3']);
 s.context.Zotero.Items={get:id=>items.get(id),getByLibraryAndKey:(_library,key)=>[...items.values()].find(item=>item.key===key)};
 assert.deepEqual(Array.from(s.m.collectTranslateTasks([items.get(10)]),task=>task.source.id),[4]);
 assert.equal(s.m.collectTranslateTasks([items.get(1)]).length,0);
});

test('local MinerU Office and HTML files use the server protocol and resume their existing task',async()=>{
 const s=setup();s.write('/a.docx','x');s.write('/a.html','<p>网页</p>');
 for(const name of ['a.docx','a.html']) {
  const urls=[];let sent=null;
  s.m.requestMineruJSON=async({url,method='GET'})=>{urls.push(method+' '+url);return /health/.test(url)?{features:{task_output_formats:['default']}}:{status:'running',files:[]};};
  s.m.parseAttachmentWithLocalTasks=async(getBytes,fileName,_settings,context)=>{sent={fileName,jobID:context.jobID,text:new TextDecoder().decode(await getBytes())};return {markdownText:'ok'};};
  const settings={parserService:'mineru',explicitService:true,apiMode:'local-v1',apiBaseURL:'http://local'};
  await s.m.parseAttachmentWithMineru({...s.attachment,attachmentFilename:name,getFilePath:async()=>'/'+name},settings,{jobID:'OLD'});
  assert.deepEqual(urls,['GET http://local/v1/health']);assert.deepEqual(sent,{fileName:name,jobID:'OLD',text:name==='a.docx'?'x':'<p>网页</p>'});
 }
});

test('PaddleOCR submits again after an incomplete result and waits without limit when the limit is 0',async()=>{
 const s=setup(),state={};s.write('/scan.png','x');let posts=0,polls=0,now=0;
 s.context.Date={now:()=>now};s.m.delayParsePoll=async()=>{now+=10*3600000;};
 s.m.paddleRequest=async(url,options)=>{
  if(options.method==='POST')return {data:{jobId:'J'+(++posts)}};
  if(/\/jobs\//.test(url))return {data:++polls<3?{state:'running'}:{state:'done',resultUrl:{jsonUrl:'http://result'}}};
  return {text:async()=>''};
 };
 const settings={parserService:'paddle-cloud',localJobTimeoutMS:0,paddleSettings:{baseURL:'http://paddle',token:'t',model:'m'}};
 for(const expected of [1,2]){await assert.rejects(s.m.parseWithPaddle(s.attachment,settings,{paddleState:state}),/页数不完整/);assert.equal(posts,expected);}
});

test('generating an outline again restarts a task that was waiting for recognition',()=>{
 const s=setup();load(s,'outline.js');const outline=s.context.DocFlowOutline,attachment={id:1,getField:()=>'x'};outline.init(s.m);s.m.getLLMSettings=()=>({});
 s.m.parseQueue=[{id:1,kind:'outline',attachment,state:'waiting',needsRecognition:true,requiredParseID:9,error:'需要识别'}];
 const task=outline.enqueue(attachment,true);
 assert.equal(task.state,'queued');assert.equal(task.requiredParseID,undefined);assert.equal(task.needsRecognition,undefined);assert.equal(s.m.parseQueue.length,1);
});

test('merging cloud pieces keeps explicit paragraph continuations',()=>{
 const s=setup();load(s,'recognition.js');
 const piece=start=>{const document=s.d.fromMineru({pdf_info:[{preproc_blocks:[block('text','First.')]},{preproc_blocks:[block('text','Continuation.')]}]},0,
  {pdfData:[[{block_position:'0-0',index:0}],[{block_position:'1-0',index:0}]],mergeConnections:[{blocks:['0-0','1-0']}]});
  return {start,end:start+2,index:start/2,result:{document,markdownText:s.d.render(document)}};};
 const text=s.m.mergeCloudParts([piece(0),piece(2)],4).markdownText;
 assert(text.includes('First.<!--ocrflow-page:2-->Continuation.'));assert(text.includes('First.<!--ocrflow-page:4-->Continuation.'));
});

test('a cloud task retried right after cancellation does not inherit the aborted poller',async()=>{
 const s=setup();load(s,'recognition.js');const m=s.m,states=['running','running','done'];
 m.requestMineruJSON=async({signal})=>{signal.throwIfAborted();return {code:0,data:{extract_result:[{data_id:'d1',state:states.shift()||'done',full_zip_url:'u'}]}};};
 m.downloadParseResultZip=async()=>new Uint8Array();m.extractNoteContentFromMineruZip=async()=>({markdownText:'ok'});
 const part={dataID:'d1',batchID:'B',uploaded:true,start:0,end:1,state:'running'},settings={apiBaseURL:'http://cloud',pollIntervalMS:60};
 const queue=controller=>m.queueCloudPart(part,settings,{signal:controller.signal,cloudState:{}},()=>{});
 const canceled=new AbortController(),first=assert.rejects(queue(canceled));await new Promise(resolve=>setTimeout(resolve,20));canceled.abort();await first;
 assert.equal((await queue(new AbortController())).markdownText,'ok');
 await new Promise(resolve=>setTimeout(resolve,70));assert.equal(m.cloudPollers.size,0);
});

test('rendered links keep query strings, titles and balanced parentheses',()=>{
 const {m}=setup();
 assert.equal(m.renderInlineMarkdown('[x](https://a.example/?a=1&b=2 "T")'),'<a href="https://a.example/?a=1&amp;b=2" title="T">x</a>');
 assert.equal(m.renderInlineMarkdown('([x](https://a.example/A_(b)))'),'(<a href="https://a.example/A_(b)">x</a>)');
 assert.equal(m.renderInlineMarkdown('[x](y"onclick=z)'),'<a href="y&quot;onclick=z">x</a>');
 assert.equal(m.renderInlineMarkdown('![a&b](images/a.png?x=1&y=2)'),'<img src="images/a.png?x=1&amp;y=2" alt="a&amp;b" />');
});

test('images inside code survive translation and long paragraphs rejoin with their whitespace',()=>{
 const {m}=setup();
 for(const source of ['```html\n<img src="a.png">\n```','See `![a](b.png)` here']) {
  const unit=m.translationUnits(source,translateSettings)[0];
  assert.equal(m.joinTranslatedFragments({fragments:unit.fragments,translated:unit.fragments}).replace(/⟦K(\d+)⟧/g,(_match,index)=>unit.protectedParts[Number(index)]),source);
 }
 const join=(fragments,translated)=>m.joinTranslatedFragments({fragments,translated});
 assert.equal(join(['一句。','二句。'],['One.','Two.']),'One. Two.');
 assert.equal(join(['One. ','Two.'],['一句。','二句。']),'一句。二句。');
 assert.equal(join(['| a |\n','| b |'],['| x |','| y |']),'| x |\n| y |');
 assert.equal(join(['only '],['only ']),'only ');assert.equal(join([],[]),'');
});

test('saving a bilingual translation encodes only the images each paragraph uses',async()=>{
 const {m,files}=setup();let encoded=0;const encode=m.bytesToBase64;m.bytesToBase64=function(bytes){encoded++;return encode.call(this,bytes);};
 const images=Array.from({length:12},(_,index)=>({marker:'docflow-image://img-'+(index+1),fileName:index+'.png',mimeType:'image/png',bytes:Uint8Array.of(index+1)}));
 const pairs=Array.from({length:50},(_,index)=>({id:'p'+index,source:'text',translated:index===11?'![](docflow-image://img-12)':'译文'}));
 await m.saveDocumentAttachment({libraryID:1,parentItem:null,title:'x',markdown:'![](docflow-image://img-12)',images,format:'html',imageMode:'inline',tag:'#DocFlow-Translation',pairs});
 assert.equal(encoded,2);assert([...files].some(([path,bytes])=>path.startsWith('/storage/')&&new TextDecoder().decode(bytes).includes('src="data:image/png;base64,DA=="')));
 await assert.rejects(m.saveDocumentAttachment({libraryID:1,title:'x',markdown:'no image',images:[{fileName:'lost.png'}],tag:'#DocFlow-Parse'}),/图片数据缺失：lost\.png/);
});

test('Base64 helpers give the same result with and without the built-in conversion',()=>{
 const s=setup(),bytes=Uint8Array.from({length:70000},(_value,index)=>index*7),plain={length:bytes.length,subarray:(start,end)=>bytes.subarray(start,end)};
 const text=s.m.bytesToBase64(plain);assert.equal(s.m.bytesToBase64(bytes),text);assert.equal(text,Buffer.from(bytes).toString('base64'));
 assert.deepEqual(Buffer.from(s.m.base64ToBytes(text)),Buffer.from(bytes));
 s.context.Uint8Array=class extends Uint8Array {};s.context.Uint8Array.fromBase64=undefined;
 assert.deepEqual(Buffer.from(s.m.base64ToBytes(text)),Buffer.from(bytes));
});

test('outline page texts leave memory after saving unless a reader shows the document',async()=>{
 const s=setup();load(s,'outline.js');const outline=s.context.DocFlowOutline,attachment={id:1,libraryID:1,key:'A'};outline.renderReader=()=>{};
 s.context.Zotero.DataDirectory={dir:'/data'};s.context.IOUtils.readUTF8=async path=>new TextDecoder().decode(s.files.get(path));
 const data={pages:['第一页'],headings:[],outline:[{title:'章'}]};
 await outline.save(attachment,data);assert.equal(outline.cache.size,0);
 assert.equal((await outline.load(attachment)).outline[0].title,'章');
 outline.readers.set({}, {reader:{_item:attachment}});await outline.save(attachment,data);assert.equal(outline.cache.size,1);
});

test('task records share waiting saves and save large progress less often but state changes promptly',async()=>{
 const s=setup(),delays=[];s.context.setTimeout=(_run,delay)=>delays.push(delay);s.context.clearTimeout=()=>{};load(s,'task-recovery.js');
 const recovery=s.context.OCRFlowTaskRecovery;let written=0;s.context.Zotero.DataDirectory={dir:'/data'};
 s.context.IOUtils.getChildren=async()=>[];s.context.IOUtils.writeUTF8=async path=>{if(path.endsWith('task.json'))written++;};
 const task={id:1,kind:'parse',state:'running',settings:{},detail:'a',parts:Array.from({length:90},()=>'x'.repeat(50000))};
 Object.assign(s.m,{parseQueue:[task],config:{state:'unlocked'}});
 Object.assign(recovery,{owner:s.m,directory:'/data/t',path:'/data/t/q',indexPath:'/data/t/i',tasksDirectory:'/data/t/tasks',stored:new Map(),caches:new Map(),loaded:true});
 const first=recovery.flush();await new Promise(setImmediate);task.detail='b';
 await Promise.all([first,...Array.from({length:5},()=>recovery.flush())]);assert(written<=2);
 task.detail='c';recovery.schedule();assert(delays.at(-1)>20000&&delays.at(-1)<=60000);
 recovery.schedule();assert.equal(delays.length,1);
 task.state='canceled';recovery.schedule();assert.equal(delays.at(-1),5000);assert.equal(delays.length,2);
});
