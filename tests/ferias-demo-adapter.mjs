// Local-only Firestore-shaped adapter for the demo. No network.
const KEY="pixel-ferias-demo-v2";
const read=()=>JSON.parse(localStorage.getItem(KEY)||"{}");
const ref=(path)=>({path,id:path.split("/").at(-1)});
export const collection=(base,...parts)=>ref([base.path||"",...parts].filter(Boolean).join("/"));
export const doc=(base,...parts)=>ref([base.path||"",...(parts.length?parts:[crypto.randomUUID()])].filter(Boolean).join("/"));
const snap=(r,data)=>({id:r.id,exists:()=>Object.hasOwn(data,r.path),data:()=>structuredClone(data[r.path])});
export const getDocsFromServer=async r=>{const data=read();return {docs:Object.keys(data).filter(k=>k.startsWith(r.path+"/")&&k.split("/").length===r.path.split("/").length+1).map(k=>snap(ref(k),data))}};
let lastTime=0;
export const serverTimestamp=()=>{
  lastTime=Math.max(Date.now()*1000,lastTime+1);
  return {seconds:Math.floor(lastTime/1e6),nanoseconds:lastTime%1e6*1000};
};
async function writeTransaction(fn){const data=read();const tx={get:async r=>snap(r,data),set:(r,v,o)=>{data[r.path]=o?.merge?{...data[r.path],...v}:v},delete:r=>{delete data[r.path]},update:(r,v)=>{if(!Object.hasOwn(data,r.path))throw Error("Documento inexistente");data[r.path]={...data[r.path],...v}}};const result=await fn(tx);localStorage.setItem(KEY,JSON.stringify(data));return result;}

let pending=Promise.resolve();
export function runTransaction(db,fn){
  if(globalThis.navigator?.locks)return navigator.locks.request(KEY,()=>writeTransaction(fn));
  const result=pending.then(()=>writeTransaction(fn));
  pending=result.catch(()=>{});
  return result;
}
