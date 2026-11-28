export async function sanitizeImageForProvider(file:File,maxPixels=20_000_000,maxDimension=10000):Promise<string>{
 const draw=async()=>{
  if('createImageBitmap' in window){
   try{
    const bitmap=await createImageBitmap(file);
    return {width:bitmap.width,height:bitmap.height,source:bitmap,close:()=>bitmap.close()};
   }catch{/* fall through to HTMLImageElement decoding for engines with incomplete createImageBitmap support */}
  }
  return new Promise<{width:number;height:number;source:HTMLImageElement;close:()=>void}>((resolve,reject)=>{
   const url=URL.createObjectURL(file);const image=new Image();
   image.onload=()=>resolve({width:image.naturalWidth,height:image.naturalHeight,source:image,close:()=>URL.revokeObjectURL(url)});
   image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('decode_failed'));};
   image.src=url;
  });
 };
 try{
  const decoded=await draw();
  if(decoded.width*decoded.height>maxPixels||decoded.width>maxDimension||decoded.height>maxDimension){decoded.close();throw new Error('pixel_limit');}
  const scale=Math.min(1,1600/Math.max(decoded.width,decoded.height));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(decoded.width*scale));canvas.height=Math.max(1,Math.round(decoded.height*scale));
  const context=canvas.getContext('2d');if(!context){decoded.close();throw new Error('no-canvas');}
  context.drawImage(decoded.source,0,0,canvas.width,canvas.height);decoded.close();
  const output=canvas.toDataURL('image/jpeg',0.85);
  if(!output.startsWith('data:image/'))throw new Error('encode_failed');
  return output;
 }catch{throw new Error('לא ניתן לפענח ולהסיר מטא־נתונים מהתמונה בבטחה');}
}
