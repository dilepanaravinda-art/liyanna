"use client";
import {useEffect,useRef,useState} from 'react';
import {listRecordsBackups,createRecordsBackup,downloadRecordsBackup,recordsBackupError,type RecordsBackupMetadata} from '../cloud/records-backup';
import {downloadFile} from '../storage/backup';
export function CloudRecordsBackup({businessId}:{businessId:string}){
 const [backups,setBackups]=useState<RecordsBackupMetadata[]>([]),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const generation=useRef(0),request=useRef<string|null>(null);
 useEffect(()=>{generation.current++;request.current=null;setBackups([]);setLoaded(false);setBusy(false);setError('');return()=>{generation.current++;};},[businessId]);
 async function run(action:'list'|'create'|'download',id?:string){
  if(busy)return;const operation=++generation.current;setBusy(true);setError('');
  try{
   if(action==='list'){const rows=await listRecordsBackups(businessId);if(operation===generation.current){setBackups(rows);setLoaded(true);}}
   else if(action==='create'){
    const key=request.current??crypto.randomUUID();request.current=key;
    const saved=await createRecordsBackup(businessId,key);
    if(operation===generation.current){request.current=null;setBackups(rows=>[saved,...rows.filter(r=>r.id!==saved.id)]);setLoaded(true);}
   }else{
    const archive=await downloadRecordsBackup(businessId,id!);
    if(operation===generation.current)downloadFile(JSON.stringify(archive),`liyanna-cloud-records-${archive.metadata.id}.json`);
   }
  }catch(error){if(operation===generation.current)setError(recordsBackupError(error));}
  finally{if(operation===generation.current)setBusy(false);}
 }
 return <section className="panel" aria-label="Cloud records backup">
  <h3>Cloud records backup</h3>
  <p>Save the cloud workspace together with review destinations, approvals, issued invoices and void history. Sync changes first. Downloaded snapshots are checked for integrity.</p>
  <p>Recovery is an administrator process in a separate empty database. These snapshots do not include sign-in accounts, team access, separately stored files or service credentials.</p>
  <div className="row wrap"><button type="button" className="btn" disabled={busy} onClick={()=>void run('create')}>{request.current?'Retry cloud snapshot':'Create cloud records snapshot'}</button><button type="button" className="btn" disabled={busy} onClick={()=>void run('list')}>Reload cloud record backups</button></div>
  {loaded&&!backups.length&&<p>No cloud record snapshots loaded.</p>}
  <ul>{backups.map(backup=><li key={backup.id} style={{marginTop:12}}>{backup.createdAt} · {(backup.bytes/1_000_000).toFixed(2)} MB<br/>Documents {backup.tableCounts.liyanna_documents} · Issued {backup.tableCounts.liyanna_invoice_issuances} · Voids {backup.tableCounts.liyanna_invoice_voids} · Review approvals {backup.tableCounts.liyanna_finbase_review_approvals}<br/><button type="button" className="btn" disabled={busy} onClick={()=>void run('download',backup.id)}>Download cloud records {backup.id.slice(0,8)}</button></li>)}</ul>
  {busy&&<p role="status">Checking cloud record backups…</p>}{error&&<p role="alert">{error}</p>}
 </section>;
}
