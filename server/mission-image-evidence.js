/** Bounded image-container validation before publishing provider output.
 * Verifies dimensions and complete JPEG / PNG framing, rather than accepting a
 * magic byte signature. The configured renderer remains the execution authority. */
export function inspectMissionImage(bytes,mime){
  if(!(bytes instanceof Uint8Array)||bytes.length<64||bytes.length>6*1024*1024)throw new Error('Invalid image size');
  const u16=p=>(bytes[p]<<8)|bytes[p+1],u32=p=>((bytes[p]*0x1000000)+(bytes[p+1]<<16)+(bytes[p+2]<<8)+bytes[p+3])>>>0;
  if(mime==='image/jpeg'){
    if(u16(0)!==0xffd8||u16(bytes.length-2)!==0xffd9)throw new Error('Incomplete JPEG');
    let position=2,width=0,height=0,scan=false,quantization=false,entropy=0;
    while(position<bytes.length-2){
      if(bytes[position++]!==0xff)throw new Error('Invalid JPEG marker');
      while(bytes[position]===0xff)position++;
      const marker=bytes[position++];
      if(marker===0xd9)break;
      if(marker===0||marker===0xd8||marker>=0xd0&&marker<=0xd7)throw new Error('Invalid JPEG segment');
      if(marker===0x01)continue;
      if(position+2>bytes.length)throw new Error('Truncated JPEG');
      const length=u16(position);if(length<2||position+length>bytes.length-2)throw new Error('Truncated JPEG segment');
      if(marker===0xdb)quantization=true;
      if([0xc0,0xc1,0xc2].includes(marker)){if(length<8)throw new Error('Invalid JPEG frame');height=u16(position+3);width=u16(position+5);}
      position+=length;
      if(marker===0xda){
        if(!width||!height||!quantization)throw new Error('JPEG scan has no frame');
        scan=true;const start=position;
        while(position<bytes.length-1){
          if(bytes[position]===0xff){const following=bytes[position+1];if(following===0||following>=0xd0&&following<=0xd7){position+=2;continue;}break;}position++;
        }
        entropy+=position-start;
      }
    }
    if(!scan||entropy<16||!width||!height||width>4096||height>4096)throw new Error('Invalid JPEG image');
    return {width,height,format:'jpeg'};
  }
  if(mime==='image/png'){
    if(bytes.slice(0,8).join(',')!=='137,80,78,71,13,10,26,10')throw new Error('Invalid PNG signature');
    let offset=8,width=0,height=0,dataBytes=0,ended=false;
    const table=Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
    while(offset+12<=bytes.length){
      const length=u32(offset),end=offset+12+length;if(end>bytes.length)throw new Error('Truncated PNG chunk');
      const type=String.fromCharCode(...bytes.slice(offset+4,offset+8));
      let crc=0xffffffff;for(let i=offset+4;i<offset+8+length;i++)crc=table[(crc^bytes[i])&255]^(crc>>>8);
      if(((crc^0xffffffff)>>>0)!==u32(offset+8+length))throw new Error('PNG checksum mismatch');
      if(offset===8&&type!=='IHDR')throw new Error('PNG missing header');
      if(type==='IHDR'){if(offset!==8||length!==13)throw new Error('Invalid PNG header');width=u32(offset+8);height=u32(offset+12);if(![1,2,4,8,16].includes(bytes[offset+16])||![0,2,3,4,6].includes(bytes[offset+17])||bytes[offset+18]!==0||bytes[offset+19]!==0||bytes[offset+20]>1)throw new Error('Unsupported PNG header');}
      if(type==='IDAT')dataBytes+=length;
      if(type==='IEND'){if(length!==0||end!==bytes.length)throw new Error('Invalid PNG end');ended=true;break;}
      offset=end;
    }
    if(!ended||!dataBytes||!width||!height||width>4096||height>4096)throw new Error('Incomplete PNG');
    return {width,height,format:'png'};
  }
  throw new Error('Unsupported image type');
}
