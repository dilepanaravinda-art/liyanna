"use client";
import {useEffect,useRef,useState} from 'react';
import {reviewApproval,approvalError,type ReviewApproval} from '../cloud/finbase-approval';

export function FinbaseApproval({businessId,preparationId,documentNumber}:{businessId:string;preparationId:string;documentNumber:string}){
 const [approval,setApproval]=useState<ReviewApproval|null>(null),[busy,setBusy]=useState(false);
 const [confirmed,setConfirmed]=useState(false),[error,setError]=useState('');
 const generation=useRef(0);
 useEffect(()=>{generation.current++;setApproval(null);setConfirmed(false);setBusy(false);setError('');return()=>{generation.current++;};},[businessId,preparationId]);
 async function run(action:'read'|'approve'|'revoke'){
  if(busy||(action!=='read'&&!confirmed))return;
  const operation=++generation.current;setBusy(true);setError('');setConfirmed(false);
  try{const result=await reviewApproval({businessId,preparationId,action,confirmed});if(operation===generation.current)setApproval(result);}
  catch(error){if(operation===generation.current){setApproval(null);setError(approvalError(error));}}
  finally{if(operation===generation.current)setBusy(false);}
 }
 return <div role="group" aria-label={`Owner review approval ${documentNumber}`} style={{marginTop:12}}>
  <p>Owner review approval: <strong>{approval?.status||'Not checked'}</strong>. This records consent for review only. Use the separate issuance action to record an issued snapshot. Accounting posting remains disabled.</p>
  <button type="button" className="btn" disabled={busy} onClick={()=>void run('read')}>Check approval {documentNumber}</button>
  {approval&&approval.status!=='revoked'&&<>
   <label style={{display:'block',marginTop:8}}><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> {approval.history.length?'I confirm permanent revocation of this review approval.':'I approve this exact cloud invoice, customer and destination for review only.'}</label>
   {!approval.history.length&&<button type="button" className="btn" disabled={busy||!confirmed||approval.status!=='unapproved'} onClick={()=>void run('approve')}>Approve review {documentNumber}</button>}
   {!!approval.history.length&&<button type="button" className="btn" disabled={busy||!confirmed} onClick={()=>void run('revoke')}>Revoke review approval {documentNumber}</button>}
  </>}
  {approval?.status==='stale'&&<p>Approval is invalid because the source, customer, owner or destination changed. Review a new invoice revision.</p>}
  {approval?.status==='revoked'&&<p>This approval remains revoked. Its history is retained.</p>}
  {!!approval?.history.length&&<ul>{approval.history.map(entry=><li key={entry.id}>{entry.action} · {entry.recordedAt}</li>)}</ul>}
  {busy&&<p role="status">Checking cloud approval…</p>}{error&&<p role="alert">{error}</p>}
 </div>;
}
