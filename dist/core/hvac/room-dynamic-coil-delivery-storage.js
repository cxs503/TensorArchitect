/** WP-012: read-only verification of a dedicated, immutable staged CSV snapshot. */
export async function assertDynamicCoilStoredFile(storage,file){
 if(typeof storage?.readBytes!=='function')throw new TypeError('stored byte reader required');
 const expected=new TextEncoder().encode(file.content),actual=await storage.readBytes(file.name);
 if(!(actual instanceof Uint8Array)||actual.length!==expected.length)throw new RangeError('stored file bytes differ '+file.name);
 for(let i=0;i<expected.length;i++)if(actual[i]!==expected[i])throw new RangeError('stored file bytes differ '+file.name);
}

export async function assertDynamicCoilStoredInventory(storage,files){
 if(typeof storage?.listNames!=='function')throw new TypeError('stored file inventory required');
 const expected=files.map(f=>f.name).sort(),actual=await storage.listNames();
 if(!Array.isArray(actual)||actual.length!==expected.length||actual.some(n=>typeof n!=='string'))throw new RangeError('stored file inventory differs');
 const sorted=[...actual].sort();
 if(sorted.some((n,i)=>n!==expected[i])||new Set(sorted).size!==sorted.length)throw new RangeError('stored file inventory differs');
}
