// Local-only Firestore-shaped adapter for the demo. No network.
const KEY="pixel-ferias-demo-v1";
const read=()=>JSON.parse(localStorage.getItem(KEY)||"{}");
const ref=(path)=>({path,id:path.split("/").at(-1)});
export const collection=(base,...parts)=>ref([base.path||"",...parts].filter(Boolean).join("/"));
export const doc=(base,...parts)=>ref([base.path||"",...(parts.length?parts:[crypto.randomUUID()])].filter(Boolean).join("/"));
const snap=(r,data)=>({id:r.id,exists:()=>Object.hasOwn(data,r.path),data:()=>structuredClone(data[r.path])});
export const getDocsFromServer=async r=>{const data=read();return {docs:Object.keys(data).filter(k=>k.startsWith(r.path+"/")&&k.split("/").length===r.path.split("/").length+1).map(k=>snap(ref(k),data))}};
export const serverTimestamp=()=>({seconds:Math.floor(Date.now()/1000)});
export async function runTransaction(db,fn){const data=read();const tx={get:async r=>snap(r,data),set:(r,v,o)=>{data[r.path]=o?.merge?{...data[r.path],...v}:v},update:(r,v)=>{if(!Object.hasOwn(data,r.path))throw Error("Documento inexistente");data[r.path]={...data[r.path],...v}}};const result=await fn(tx);localStorage.setItem(KEY,JSON.stringify(data));return result;}
