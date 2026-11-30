const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path').posix;
function setup({markdown='![Publisher](../IMAGES/logo_editeur.png)',mode='rest'}={}){
 const png=Uint8Array.from([137,80,78,71]),entries=new Map([['OEBPS/IMAGES/logo_editeur.png',png],['OEBPS/Artwork/logo_editeur.png',Uint8Array.from([1,2,3])]]),files=new Map([['/storage/BOOK/book.epub',Uint8Array.from([80,75])]]),reads=[],controller=new AbortController();let closed=0,removed=0;
 const zip={open(){},close(){closed++},findEntries(){let i=0,names=[...entries.keys()];return {hasMore:()=>i<names.length,getNext:()=>names[i++]}},extract(name,file){if(!entries.has(name))throw Error('ZIP entry missing');files.set(file.path,entries.get(name))}};
 const win={AbortController,FormData,Blob,fetch:async()=>({ok:true,json:async()=>({markdown})})};
 const context={Uint8Array,TextDecoder,TextEncoder,setTimeout,clearTimeout,atob,btoa,Zotero:{getMainWindow:()=>win,debug(){}},PathUtils:{join:path.join,parent:path.dirname,tempDir:'/tmp'},
  IOUtils:{read:async name=>{reads.push(name);if(!files.has(name))throw Error('file does not exist');return files.get(name)},makeDirectory:async()=>{},remove:async()=>{removed++}},
  Components:{classes:{'@mozilla.org/libjar/zip-reader;1':{createInstance:()=>zip}},interfaces:{nsIZipReader:{}}}};
 vm.createContext(context);for(const name of ['prompts.js','docflow.js','markitdown.js','workflow.js'])vm.runInContext(fs.readFileSync(name,'utf8'),context);
 const m=context.DocFlow;m.pathToNSIFile=name=>({path:name});context.OCRFlowMarkItDown.connect=async()=>({mode,endpoint:'http://mock.invalid',signal:controller.signal});context.OCRFlowMarkItDown.convert=async()=>markdown;
 const attachment={attachmentFilename:'book.epub',getFilePath:async()=>'/storage/BOOK/book.epub'};
 return {m,context,entries,reads,controller,zip,closed:()=>closed,removed:()=>removed,parse:()=>m.parseWithMarkItDown(attachment,{markitdownBaseURL:'http://mock.invalid'},{signal:controller.signal})};
}
test('whole-file EPUB conversion reads relative images from the ZIP instead of Zotero storage',async()=>{
 for(const mode of ['rest','mcp']){
  const s=setup({mode}),result=await s.parse();assert.equal(result.markdownText,'![Publisher](docflow-image://img-1)');assert.equal(result.embeddedImages[0].entryName,'OEBPS/IMAGES/logo_editeur.png');assert.deepEqual(Array.from(result.embeddedImages[0].bytes),[137,80,78,71]);
  assert(!s.reads.some(p=>p==='/storage/IMAGES/logo_editeur.png'));assert.equal(s.closed(),1);assert(s.removed()>0);
 }
});
test('EPUB Markdown and HTML reuse the same archive image and preserve inline and remote images',async()=>{
 const data='data:image/png;base64,iVBORw==',s=setup({markdown:'![A](../IMAGES/logo_editeur.png)\n<img src="../IMAGES/logo_editeur.png" alt="Publisher"/>\n![inline]('+data+')\n![remote](https://example.com/logo.png)'}),result=await s.parse();
 assert.equal(result.embeddedImages.length,2);const archived=result.embeddedImages.find(image=>image.entryName==='OEBPS/IMAGES/logo_editeur.png');assert.equal(result.markdownText.split(archived.marker).length-1,2);assert(result.embeddedImages.some(image=>image.entryName.startsWith('data:')));assert(result.markdownText.includes('https://example.com/logo.png'));
});
test('missing EPUB images become text, keep the body and valid images, and are reported once',async()=>{
 for(const mode of ['rest','mcp']){
  const s=setup({mode,markdown:'Body text\n![Logo](../IMAGES/logo_editeur.png)\n![Missing](../IMAGES/missing.png)\n![](../IMAGES/missing.png)\n<img src="../IMAGES/missing.png" alt="Cover &amp; art"/>'}),result=await s.parse();
  assert(result.markdownText.startsWith('Body text\n![Logo](docflow-image://img-1)'));assert.equal(result.embeddedImages.length,1);
  assert(result.markdownText.includes('[图片缺失：Missing]'));assert(result.markdownText.includes('\n[图片缺失]\n'));assert(result.markdownText.includes('[图片缺失：Cover &amp; art]'));
  assert(!result.markdownText.includes('missing.png'));
  assert.equal(result.warning,'已保存正文，EPUB 中有 1 张图片未找到（../IMAGES/missing.png）');assert(!('missingImages' in result));
  assert.equal(s.closed(),1);assert(!s.reads.some(p=>p.startsWith('/storage/IMAGES/')));
 }
});
test('EPUB conversion in parts replaces missing chapter images before MarkItDown and reports the original reference',async()=>{
 const s=setup({mode:'mcp'}),encode=text=>new TextEncoder().encode(text),sent=[];
 s.entries.set('META-INF/container.xml',encode('<container/>'));s.entries.set('OEBPS/content.opf',encode('<package/>'));
 s.entries.set('OEBPS/Text/c1.xhtml',encode('<img src="../IMAGES/logo_editeur.png" alt="Logo"/><img src="../Images/0.jpeg" alt=""/><img src="../Images/0.jpeg" alt="Cover"/>'));
 s.context.Zotero.getMainWindow().DOMParser=class{parseFromString(text){
  if(text==='<container/>')return {getElementsByTagNameNS:()=>[{getAttribute:()=>'OEBPS/content.opf'}]};
  if(text==='<package/>')return {getElementsByTagNameNS:(_ns,tag)=>tag==='item'?[{getAttribute:name=>({id:'c1',href:'Text/c1.xhtml'})[name]}]:tag==='itemref'?[{getAttribute:()=>'c1'}]:[]};
  const images=[...text.matchAll(/<img src="([^"]*)" alt="([^"]*)"\/>/g)].map(([,src,alt])=>({src,alt,getAttribute(name){return this[name]},setAttribute(name,value){this[name]=value}}));
  return {querySelectorAll:()=>images,body:{get innerHTML(){return images.map(image=>`<img src="${image.src}" alt="${image.alt}"/>`).join('')+'<p>Body</p>'}}};
 }};
 s.m.splitMarkItDownHTML=html=>[html];
 s.context.OCRFlowMarkItDown.convert=async(_connection,uri)=>{if(uri.startsWith('data:application/epub'))throw Object.assign(Error('too large'),{status:413});const html=Buffer.from(uri.split(',')[1],'base64').toString('utf8');sent.push(html);return html;};
 const result=await s.parse();
 assert.equal(sent.length,1);assert(sent[0].includes('<img src="docflow-image://img-1" alt="Logo"/>'));assert(sent[0].includes('[图片缺失]'));assert(sent[0].includes('[图片缺失：Cover]'));assert(!sent[0].includes('0.jpeg'));
 assert.equal(result.embeddedImages.length,1);assert.equal(result.warning,'已保存正文，EPUB 中有 1 张图片未找到（../Images/0.jpeg）');assert(result.markdownText.includes('<p>Body</p>'));
});
test('other archives keep unresolved image references unchanged',async()=>{
 const s=setup(),result=await s.m.inlineArchiveImagesInMarkdown({markdownText:'![x](missing.png)\n<img src="missing.png"/>',markdownEntryName:'',zipReader:s.zip,tempDir:'/tmp/t',entryMap:s.m.buildArchiveEntryMap(s.zip)});
 assert.equal(result.markdownText,'![x](missing.png)\n<img src="missing.png"/>');assert(!('missingImages' in result));
});

test('exclamation marks next to EPUB footnote links remain punctuation and ordinary links',async()=>{
 const s=setup({markdown:'Warning! Warning![12](part0003.xhtml#note12)\n\nAgain![13](#note13)\n\n![Publisher](../IMAGES/logo_editeur.png)'});
 const result=await s.parse();
 assert(result.markdownText.includes('Warning! Warning! [12](part0003.xhtml#note12)'));
 assert(result.markdownText.includes('Again! [13](#note13)'));
 assert.equal(result.embeddedImages.length,1);assert.equal(result.embeddedImages[0].entryName,'OEBPS/IMAGES/logo_editeur.png');
 const html=s.m.convertMarkdownToBasicHTML(result.markdownText);
 assert(html.includes('href="part0003.xhtml#note12"'));assert(!html.includes('src="part0003.xhtml#note12"'));
 assert.equal(s.closed(),1);
});

test('EPUB document-link normalization preserves image targets, link titles and remote images',async()=>{
 const s=setup({markdown:'Text![7](<text/chapter%203.html#note7> "Footnote")\n![remote](https://example.com/render.html)\n[8](part0003.xhtml#note8)'});
 const result=await s.parse();
 assert(result.markdownText.includes('Text! [7](<text/chapter%203.html#note7> "Footnote")'));
 assert(result.markdownText.includes('![remote](https://example.com/render.html)'));
 assert(result.markdownText.includes('[8](part0003.xhtml#note8)'));
 assert.equal(result.embeddedImages.length,0);assert.equal(s.closed(),0);
});
test('EPUB conversion cancellation is checked while loading images and still releases the archive',async()=>{
 const s=setup();const read=s.context.IOUtils.read;s.context.IOUtils.read=async name=>{const data=await read(name);if(name.startsWith('/tmp/'))s.controller.abort();return data};await assert.rejects(s.parse(),{name:'AbortError'});assert.equal(s.closed(),1);
});

test('missing MarkItDown settings explain the EPUB requirement before any file is read',async()=>{
 const s=setup(),file={attachmentFilename:'book.epub',getFilePath:async()=>{throw Error('Must not read file')}};
 for(const markitdownBaseURL of ['', '   '])await assert.rejects(s.m.parseWithMarkItDown(file,{markitdownBaseURL},{}),/EPUB 需要 MarkItDown，请先在识别服务中配置。/);
 assert.equal(s.reads.length,0);
 file.attachmentFilename='book.docx';await assert.rejects(s.m.parseWithMarkItDown(file,{},{}),/请先在 OCRFlow 设置中填写 MarkItDown 服务地址/);
});
