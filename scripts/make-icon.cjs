// Run with Electron as a one-off build tool. No additional codec packages.
const {app,nativeImage}=require('electron');
const fs=require('fs'), path=require('path');
app.setPath('userData',path.resolve('.build-cache/icon-tool'));
const source=nativeImage.createFromPath(path.resolve('build/icon.png'));
if (source.isEmpty()) throw Error('Invalid application icon');
const sizes=[16,20,24,32,40,48,64,96,128,256];
const head=Buffer.alloc(6+16*sizes.length);
head.writeUInt16LE(1,2); head.writeUInt16LE(sizes.length,4);
let offset=head.length;
const chunks=sizes.map((n,i)=>{
  const png=source.resize({width:n,height:n,quality:'best'}).toPNG();
  const pos=6+i*16;
  head[pos]=head[pos+1]=n%256;
  head.writeUInt16LE(1,pos+4); head.writeUInt16LE(32,pos+6);
  head.writeUInt32LE(png.length,pos+8);head.writeUInt32LE(offset,pos+12);
  offset+=png.length;
  if(n===96)fs.writeFileSync('src/renderer/art/workbench.png',png);
  return png;
});
fs.writeFileSync('build/icon.ico',Buffer.concat([head,...chunks]));
app.exit(0);
