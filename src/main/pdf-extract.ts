import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-serverless';

export async function extractPdf(file:string,signal:AbortSignal) {
  signal.throwIfAborted();
  const bytes=new Uint8Array(await readFile(file,{signal}));
  const task=getDocument({data:bytes,useSystemFonts:false,disableFontFace:true,useWasm:false});
  const timer=setTimeout(()=>void task.destroy().catch(()=>{}),10000);
  const cancel=()=>{void task.destroy().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  try {
    const pdf=await task.promise,out:string[]=[];
    let chars=0;
    for(let i=1;i<=Math.min(pdf.numPages,32)&&chars<50000;i++){
      signal.throwIfAborted();
      const page=await pdf.getPage(i),text=await page.getTextContent();
      const line=text.items.map(item=>'str' in item?item.str+(item.hasEOL?'\n':' '):'').join('');
      chars+=line.length;out.push('第 '+i+' 页\n'+line);page.cleanup();
    }
    return out.join('\n').slice(0,50000);
  }finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);await task.destroy().catch(()=>{});}
}
