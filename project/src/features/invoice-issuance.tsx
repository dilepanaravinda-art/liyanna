"use client";
import {useEffect,useRef,useState} from 'react';
import {invoiceIssuance,issuanceError,type InvoiceIssuance} from '../cloud/invoice-issuance';
import {downloadFile} from '../storage/backup';

export function InvoiceIssuancePanel({businessId,preparationId,documentId,documentNumber}:{businessId:string;preparationId:string;documentId:string;documentNumber:string}){
 const [value,setValue]=useState<InvoiceIssuance|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [confirmed,setConfirmed]=useState(false),[reason,setReason]=useState('');
 const generation=useRef(0);
 useEffect(()=>{generation.current++;setValue(null);setConfirmed(false);setReason('');setError('');setBusy(false);return()=>{generation.current++;};},[businessId,preparationId,documentId]);
 async function run(action:'read'|'issue'|'void'){
  if(busy||(action!=='read'&&!confirmed))return;
  const operation=++generation.current;setBusy(true);setError('');setConfirmed(false);
  try{const result=await invoiceIssuance({businessId,preparationId,documentId,action,confirmed,issuanceId:value?.record?.id,reason});if(operation===generation.current){setValue(result);setReason('');}}
  catch(error){if(operation===generation.current){setValue(null);setError(issuanceError(error));}}
  finally{if(operation===generation.current)setBusy(false);}
 }
 return <div role="group" aria-label={`Invoice issuance ${documentNumber}`} style={{marginTop:16}}>
  <h4>Invoice issuance</h4>
  <p>Status: <strong>{value?.status==='not_issued'?'Not issued':value?.status||'Not checked'}</strong>. Issuance records the approved cloud revision permanently. Later edits remain working drafts; corrections need a new invoice and number.</p>
  <p>Issuance does not send the invoice to the customer or post accounting entries.</p>
  <button type="button" className="btn" disabled={busy} onClick={()=>void run('read')}>Check issuance {documentNumber}</button>
  {value?.status==='not_issued'&&<>
   <label style={{display:'block',marginTop:8}}><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm issuance of this approved invoice revision as an immutable record.</label>
   <button type="button" className="btn" disabled={busy||!confirmed} onClick={()=>void run('issue')}>Issue approved snapshot {documentNumber}</button>
  </>}
  {value?.record&&<>
   <p>Issued {value.record.documentNumber} · Revision {value.record.documentRevision} · {value.record.issuedAt} · {value.record.event.currency} {value.record.event.total}</p>
   <button type="button" className="btn" disabled={busy} onClick={()=>downloadFile(JSON.stringify({schemaVersion:'liyanna.issued-invoice.v1',...value}),`liyanna-issued-invoice-${value.record!.id}.json`)}>Download issued record {documentNumber}</button>
   {value.status==='issued'&&<>
    <label style={{display:'block',marginTop:8}}>Reason for voiding<input aria-label={`Reason for voiding ${documentNumber}`} value={reason} disabled={busy} maxLength={500} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
    <label style={{display:'block'}}><input type="checkbox" disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm voiding this issuance while retaining its original record and reason.</label>
    <button type="button" className="btn" disabled={busy||!confirmed||reason.trim().length<3} onClick={()=>void run('void')}>Void issued record {documentNumber}</button>
   </>}
   {value.record.void&&<p>Voided · {value.record.void.voidedAt} · {value.record.void.reason}. This does not reverse a financial entry.</p>}
  </>}
  {busy&&<p role="status">Checking invoice issuance…</p>}{error&&<p role="alert">{error}</p>}
 </div>;
}
