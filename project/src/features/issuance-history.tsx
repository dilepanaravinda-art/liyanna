"use client";
import {useEffect,useRef,useState} from 'react';
import {issuanceHistory,issuanceError,type IssuanceSummary,type IssuanceCursor} from '../cloud/invoice-issuance';
import {InvoiceIssuancePanel} from './invoice-issuance';

export function IssuanceHistory({businessId}:{businessId:string}){
 const [records,setRecords]=useState<IssuanceSummary[]>([]),[cursor,setCursor]=useState<IssuanceCursor|null>(null);
 const [selected,setSelected]=useState<IssuanceSummary|null>(null),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const generation=useRef(0);
 useEffect(()=>{generation.current++;setRecords([]);setCursor(null);setSelected(null);setLoaded(false);setBusy(false);setError('');return()=>{generation.current++;};},[businessId]);
 async function load(more=false){
  if(busy||(more&&!cursor))return;
  const operation=++generation.current;setBusy(true);setError('');
  if(!more){setSelected(null);setRecords([]);setLoaded(false);setCursor(null);}
  try{const page=await issuanceHistory(businessId,more?cursor:null);if(operation===generation.current){setRecords(current=>more?[...current,...page.records.filter(r=>!current.some(c=>c.id===r.id))]:page.records);setCursor(page.nextCursor);setLoaded(true);}}
  catch(error){if(operation===generation.current)setError(issuanceError(error));}
  finally{if(operation===generation.current)setBusy(false);}
 }
 return <section aria-label="Issued invoice history" style={{marginTop:24}}>
  <h3>Issued invoice history</h3>
  <p>Find retained issuance records even when their working draft is removed. Open a record to check its current status, download its snapshot or record a void.</p>
  <button type="button" className="btn" disabled={busy} onClick={()=>void load()}>Load issued invoice history</button>
  {loaded&&!records.length&&<p>No issued invoice records.</p>}
  <ul>{records.map(record=><li key={record.id} style={{marginTop:8}}>{record.documentNumber} · Revision {record.documentRevision} · {record.status} · {record.issuedAt}{' '}<button type="button" className="btn" disabled={busy} onClick={()=>setSelected(record)}>Open issuance {record.documentNumber}</button></li>)}</ul>
  {cursor&&<button type="button" className="btn" disabled={busy} onClick={()=>void load(true)}>Load older issued invoices</button>}
  {selected&&<InvoiceIssuancePanel key={selected.id} businessId={businessId} preparationId={selected.preparationId} documentId={selected.documentId} documentNumber={selected.documentNumber}/>}
  {busy&&<p role="status">Loading issuance history…</p>}{error&&<p role="alert">{error}</p>}
 </section>;
}
