import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {createHash} from "node:crypto";

// Synthetic Auth responses exercise the browser UI without user credentials.
// These are not live Supabase authentication or cross-device sync tests.
test("sign in, setup, save/reopen, download PDF and sign out", async ({ page }) => {
 const user = { id: "96e0bfb7-515e-4ff5-99bb-9ce9dac95983", aud: "authenticated", role: "authenticated", email: "trial@example.invalid", created_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} };
 const jwt = [btoa(JSON.stringify({alg:"HS256",typ:"JWT"})),btoa(JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})), "test"].join(".");
 let destination:any=null;let reviewReceipt:any=null;let approval:any=null;let issuance:any=null;let recordsBackup:any=null;
 await page.route("https://liyanna-browser-test.supabase.co/**", async route => {
   const path = new URL(route.request().url()).pathname;
   if(path.endsWith('/rpc/liyanna_finbase_destination')) {
     const input=route.request().postDataJSON();
     if(!destination)destination={businessId:input.p_business,revision:0,status:'not_saved',config:null,postingAuthorized:false,updatedAt:null};
     if(input.p_action!=='read') {
       if(input.p_expected!==destination.revision)return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({code:'40001',message:'destination_revision_conflict'})});
       destination={...destination,revision:destination.revision+1,status:input.p_action==='save'?'draft':'revoked',config:input.p_config??destination.config,updatedAt:new Date().toISOString()};
     }
     return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(destination)});
   }
   if(path.endsWith('/rpc/liyanna_records_backup')) {
    const input=route.request().postDataJSON();
    if(input.p_action==='create'&&!recordsBackup){
     const names=['liyanna_businesses','liyanna_customers','liyanna_documents','liyanna_finbase_destinations','liyanna_finbase_destination_audit','liyanna_finbase_review_preparations','liyanna_finbase_review_approvals','liyanna_invoice_issuances','liyanna_invoice_voids'];
     const tables=Object.fromEntries(names.map(name=>[name,name==='liyanna_businesses'?[{id:input.p_business}]:[]]));
     const tableCounts=Object.fromEntries(names.map(name=>[name,tables[name].length]));
     const canonical=JSON.stringify({schemaVersion:'liyanna.cloud-records.v1',businessId:input.p_business,sourceRevision:1,capturedAt:new Date().toISOString(),restoreMode:'isolated-only',postingAuthorized:false,tables,tableCounts,dispatchArchive:{installed:false,dispatches:[],attempts:[]},excluded:['authentication','credentials']});
     recordsBackup={businessId:input.p_business,metadata:{id:crypto.randomUUID(),createdAt:new Date().toISOString(),createdBy:user.id,sourceRevision:1,sha256:createHash('sha256').update(canonical).digest('hex'),bytes:Buffer.byteLength(canonical),tableCounts},canonical,postingAuthorized:false};
    }
    const body=input.p_action==='list'?{businessId:input.p_business,backups:recordsBackup?[recordsBackup.metadata]:[],postingAuthorized:false}:input.p_action==='create'?{...recordsBackup,canonical:null}:recordsBackup;
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
   }
   if(path.endsWith('/rpc/liyanna_invoice_issuance_history')) {
    const input=route.request().postDataJSON(),record=issuance?.record;
    const records=record?[{id:record.id,preparationId:record.preparationId,documentId:record.documentId,documentNumber:record.documentNumber,documentRevision:record.documentRevision,issuedAt:record.issuedAt,status:issuance.status}]:[];
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({businessId:input.p_business,records,nextCursor:null,postingAuthorized:false})});
   }
   if(path.endsWith('/rpc/liyanna_invoice_issuance')) {
    const input=route.request().postDataJSON();
    if(!issuance)issuance={businessId:input.p_business,preparationId:input.p_preparation,documentId:reviewReceipt.event.documentId,status:'not_issued',record:null,postingAuthorized:false,customerDeliveryVerified:false};
    if(input.p_action==='issue'){
     expect(input.p_confirmed).toBe(true);expect(approval.status).toBe('approved');
     const event=reviewReceipt.event;
     const sourceCanonical=JSON.stringify({id:event.documentId,businessId:input.p_business,business:{id:input.p_business},number:event.documentNumber,revision:event.revision,type:'invoice',currency:event.currency,issueDate:event.issuedOn});
     if(!issuance.record)issuance={...issuance,status:'issued',record:{id:crypto.randomUUID(),preparationId:input.p_preparation,approvalId:approval.history[0].id,documentId:event.documentId,documentNumber:event.documentNumber,documentRevision:event.revision,sourceCanonical,sourceSha256:createHash('sha256').update(sourceCanonical).digest('hex'),event,destinationRevision:reviewReceipt.destinationRevision,destination:reviewReceipt.destination,issuedBy:user.id,issuedAt:new Date().toISOString(),void:null}};
    }
    if(input.p_action==='void'){
     expect(input.p_confirmed).toBe(true);expect(input.p_issuance).toBe(issuance.record.id);
     issuance={...issuance,status:'voided',record:{...issuance.record,void:{id:crypto.randomUUID(),reason:input.p_reason,voidedBy:user.id,voidedAt:new Date().toISOString()}}};
    }
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(issuance)});
   }
   if(path.endsWith('/rpc/liyanna_finbase_review_approval')) {
    const input=route.request().postDataJSON();
    if(!approval)approval={businessId:input.p_business,preparationId:input.p_preparation,status:'unapproved',history:[],postingAuthorized:false,issuanceVerified:false};
    if(input.p_action!=='read'){
     expect(input.p_confirmed).toBe(true);
     const action=input.p_action==='approve'?'approved':'revoked';
     approval={...approval,status:action,history:[...approval.history,{id:crypto.randomUUID(),action,actorId:user.id,recordedAt:new Date().toISOString()}]};
    }
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(approval)});
   }
   if(path.endsWith('/rpc/liyanna_finbase_review')) {
    const input=route.request().postDataJSON();
    if(input.p_action==='read')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({businessId:input.p_business,postingAuthorized:false,receipts:reviewReceipt?[reviewReceipt]:[]})});
    const duplicate=Boolean(reviewReceipt);
    if(!reviewReceipt){const id=crypto.randomUUID();reviewReceipt={id,destinationRevision:input.p_destination_revision,destination:destination.config,preparedAt:new Date().toISOString(),event:{schemaVersion:'1.0',eventId:id,occurredAt:new Date().toISOString(),tenantId:input.p_business,businessId:input.p_business,source:'liyanna',documentId:input.p_document,documentNumber:'INV-REVIEW-TEST',customerRef:input.p_customer,currency:'LKR',issuedOn:'2026-11-19',dueOn:null,total:'125.50',taxTotal:'0.00',revision:input.p_document_revision}};}
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({businessId:input.p_business,postingAuthorized:false,duplicate,receipt:reviewReceipt})});
   }
   const body = path.endsWith("/token") ? { access_token:jwt,refresh_token:"synthetic-refresh",expires_in:3600,token_type:"bearer",user }
     : path.endsWith("/user") ? user : path.includes("/rest/v1/") ? [] : {};
   await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(body)});
 });
 await page.goto("/");
 await page.getByLabel("Email", {exact:true}).fill(user.email);
 await page.getByLabel("Password", {exact:true}).fill("synthetic-test-password");
 await page.getByRole("button",{name:"Sign in",exact:true}).click();
 await page.getByLabel("Business name", {exact:true}).fill("Trial verification");
 await page.getByLabel("Preferred currency", {exact:true}).selectOption("LKR");
 await page.getByRole("button",{name:"Create my workspace"}).click();
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Customers',exact:true}).click();
 await page.getByRole('button',{name:'Add customer',exact:true}).first().click();
 await page.getByRole('dialog').getByLabel('Customer name',{exact:true}).fill('Trial customer');
 await page.getByRole('dialog').getByRole('button',{name:'Save changes',exact:true}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Documents',exact:true}).click();
 for (const kind of ["invoice", "quote"]) {
   await page.getByRole("button",{name:kind==="invoice"?"Create invoice":"Create quote",exact:true}).first().click();
   await page.getByLabel("Customer name", {exact:true}).fill("Trial customer");
   await page.getByLabel("Description 1", {exact:true}).fill("Service for trial customer");
   await page.getByLabel("Rate 1", {exact:true}).fill("125.50");
   await page.getByRole("button",{name:"Save draft",exact:true}).click();
   await expect(page.getByRole("main").getByText("Saved on this device", {exact:true})).toBeVisible();
   for (const [language, description] of [["en","Professional service"],["si","නිර්මාණ සේවාව"],["ta","வடிவமைப்பு சேவை"]]) {
     await page.getByLabel("Document language", {exact:true}).selectOption(language);
     await page.getByLabel("Description 1", {exact:true}).fill(description);
     const downloading = page.waitForEvent("download");
     await page.getByRole("button",{name:"Download PDF",exact:true}).click();
     const download = await downloading;
     expect(download.suggestedFilename()).toMatch(/\.pdf$/);
     const bytes = await readFile((await download.path())!);
     expect(bytes.subarray(0,5).toString()).toBe("%PDF-");
     expect(bytes.length).toBeGreaterThan(1000);
   }
   await page.getByRole("button",{name:"Back to documents",exact:true}).click();
 }
 await page.reload();
 await expect(page.getByText("Trial customer", {exact:true})).toHaveCount(2);
 await page.getByRole("navigation",{name:"Main navigation"}).getByRole("button",{name:"Integrations",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Before importing",exact:true})).toBeVisible();
 await expect(page.getByText("Issuance approval needed: 1",{exact:true})).toBeVisible();
 await expect(page.getByText("Due date missing: 1",{exact:true})).toBeVisible();
 await page.getByLabel('Destination name',{exact:true}).fill('Trial FINBASE company');
 await page.getByLabel('FINBASE company ID',{exact:true}).fill('trial-company');
 await page.getByLabel('Income mapping ID',{exact:true}).fill('services');
 const confirmation=page.getByRole('checkbox',{name:'I reviewed these destination references.',exact:false});
 const saveDestination=page.getByRole('button',{name:'Save review destination',exact:true});
 await expect(saveDestination).toBeDisabled();
 await confirmation.check();await saveDestination.click();
 await expect(page.getByText('Draft settings saved · Version 1',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Reload destination settings',exact:true}).click();
 await expect(page.getByLabel('FINBASE company ID',{exact:true})).toHaveValue('trial-company');
 // Simulate another session saving newer settings; stale writes must fail visibly.
 destination={...destination,revision:2};
 await confirmation.check();await saveDestination.click();
 await expect(page.getByRole('region',{name:'FINBASE review destination',exact:true}).getByRole('alert')).toHaveText('These settings changed in another session. Reload before saving again.');
 await page.getByRole('button',{name:'Reload destination settings',exact:true}).click();
 await expect(page.getByText('Draft settings saved · Version 2',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Reload review events',exact:true}).click();
 await page.getByLabel('Invoice for cloud review',{exact:true}).selectOption({index:1});
 await page.getByLabel('Matching customer record',{exact:true}).selectOption({index:1});
 const reviewConfirm=page.getByRole('checkbox',{name:'I reviewed this invoice and destination for staging only.',exact:true});
 const prepareReview=page.getByRole('button',{name:'Prepare cloud review event',exact:true});
 await expect(prepareReview).toBeDisabled();await reviewConfirm.check();await prepareReview.click();
 await expect(page.getByText('Cloud review event prepared. Download it for FINBASE staging review.',{exact:true})).toBeVisible();
 const reviewDownload=page.waitForEvent('download');await page.getByRole('button',{name:'Download review event INV-REVIEW-TEST',exact:true}).click();
 const reviewFile=await reviewDownload;
 const reviewEvent=JSON.parse(await readFile((await reviewFile.path())!,'utf8'));
 expect(reviewEvent.eventId).toBe(reviewReceipt.id);expect(reviewEvent.total).toBe('125.50');
 await reviewConfirm.check();await prepareReview.click();
 await expect(page.getByText('Existing review event reused. Its ID and payload are unchanged.',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Reload review events',exact:true}).click();
 await expect(page.getByRole('button',{name:'Download review event INV-REVIEW-TEST',exact:true})).toBeVisible();
 const approvalPanel=page.getByRole('group',{name:'Owner review approval INV-REVIEW-TEST',exact:true});
 await approvalPanel.getByRole('button',{name:'Check approval INV-REVIEW-TEST',exact:true}).click();
 const approve=approvalPanel.getByRole('button',{name:'Approve review INV-REVIEW-TEST',exact:true});
 await expect(approve).toBeDisabled();
 await approvalPanel.getByRole('checkbox').check();await approve.click();
 await expect(approvalPanel.getByText('approved',{exact:true})).toBeVisible();
 await expect(approvalPanel.getByRole('checkbox')).not.toBeChecked();
 await page.getByRole('button',{name:'Reload review events',exact:true}).click();
 await approvalPanel.getByRole('button',{name:'Check approval INV-REVIEW-TEST',exact:true}).click();
 await expect(approvalPanel.getByText('approved',{exact:true})).toBeVisible();
 const issuancePanel=page.getByRole('group',{name:'Invoice issuance INV-REVIEW-TEST',exact:true});
 await issuancePanel.getByRole('button',{name:'Check issuance INV-REVIEW-TEST',exact:true}).click();
 const issue=issuancePanel.getByRole('button',{name:'Issue approved snapshot INV-REVIEW-TEST',exact:true});
 await expect(issue).toBeDisabled();await issuancePanel.getByRole('checkbox').check();await issue.click();
 await expect(issuancePanel.getByText('issued',{exact:true})).toBeVisible();
 await expect(issuancePanel.getByRole('checkbox')).not.toBeChecked();
 const proofDownload=page.waitForEvent('download');
 await issuancePanel.getByRole('button',{name:'Download issued record INV-REVIEW-TEST',exact:true}).click();
 const issuedProof=JSON.parse(await readFile((await (await proofDownload).path())!,'utf8'));
 expect(issuedProof.schemaVersion).toBe('liyanna.issued-invoice.v1');expect(issuedProof.record.id).toBe(issuance.record.id);
 expect(createHash('sha256').update(issuedProof.record.sourceCanonical).digest('hex')).toBe(issuedProof.record.sourceSha256);
 const originalId=issuance.record.id,originalHash=issuance.record.sourceSha256;
 await issuancePanel.getByRole('button',{name:'Check issuance INV-REVIEW-TEST',exact:true}).click();
 await expect(issuancePanel.getByText('issued',{exact:true})).toBeVisible();
 const voidButton=issuancePanel.getByRole('button',{name:'Void issued record INV-REVIEW-TEST',exact:true});
 await expect(voidButton).toBeDisabled();
 await issuancePanel.getByLabel('Reason for voiding INV-REVIEW-TEST',{exact:true}).fill('Customer requested a replacement invoice');
 await expect(voidButton).toBeDisabled();await issuancePanel.getByRole('checkbox').check();await voidButton.click();
 await expect(issuancePanel.getByText('voided',{exact:true})).toBeVisible();
 await expect(issuancePanel.getByRole('checkbox')).toHaveCount(0);
 expect(issuance.record.id).toBe(originalId);expect(issuance.record.sourceSha256).toBe(originalHash);
 expect(issuance.record.void.reason).toBe('Customer requested a replacement invoice');
 expect(issuance.postingAuthorized).toBe(false);expect(issuance.customerDeliveryVerified).toBe(false);
 const history=page.getByRole('region',{name:'Issued invoice history',exact:true});
 await history.getByRole('button',{name:'Load issued invoice history',exact:true}).click();
 await history.getByRole('button',{name:'Open issuance INV-REVIEW-TEST',exact:true}).click();
 const historicalPanel=history.getByRole('group',{name:'Invoice issuance INV-REVIEW-TEST',exact:true});
 await historicalPanel.getByRole('button',{name:'Check issuance INV-REVIEW-TEST',exact:true}).click();
 await expect(historicalPanel.getByText('voided',{exact:true})).toBeVisible();
 await expect(historicalPanel.getByRole('button',{name:'Download issued record INV-REVIEW-TEST',exact:true})).toBeVisible();
 const revoke=approvalPanel.getByRole('button',{name:'Revoke review approval INV-REVIEW-TEST',exact:true});
 await expect(revoke).toBeDisabled();await approvalPanel.getByRole('checkbox').check();await revoke.click();
 await expect(approvalPanel.getByText('revoked',{exact:true})).toBeVisible();
 await expect(approvalPanel.getByRole('checkbox')).toHaveCount(0);
 expect(approval.history.map((entry:any)=>entry.action)).toEqual(['approved','revoked']);
 expect(approval.postingAuthorized).toBe(false);expect(approval.issuanceVerified).toBe(false);
 await page.getByRole('button',{name:'Revoke saved destination',exact:true}).click();
 await expect(page.getByText('Destination revoked · Version 3',{exact:true})).toBeVisible();
 expect(destination.postingAuthorized).toBe(false);
 const handoffDownload=page.waitForEvent("download");
 await page.getByRole("button",{name:"Download invoice snapshot",exact:true}).click();
 const handoffFile=await handoffDownload;
 const snapshot=JSON.parse(await readFile((await handoffFile.path())!,"utf8"));
 expect(snapshot.schemaVersion).toBe("liyanna.invoice-snapshot.v1");
 expect(snapshot.postingAuthorized).toBe(false);
 expect(snapshot.origin).toBe("device");
 expect(snapshot.invoices).toHaveLength(1);
 expect(snapshot.invoices[0].totals.total).toBe("125.50");
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Backup & team',exact:true}).click();
 const recordsPanel=page.getByRole('region',{name:'Cloud records backup',exact:true});
 await recordsPanel.getByRole('button',{name:'Create cloud records snapshot',exact:true}).click();
 await expect(recordsPanel.getByRole('button',{name:/Download cloud records/})).toBeVisible();
 await recordsPanel.getByRole('button',{name:'Reload cloud record backups',exact:true}).click();
 const archiveDownload=page.waitForEvent('download');await recordsPanel.getByRole('button',{name:/Download cloud records/}).click();
 const archiveFile=await archiveDownload;const archive=JSON.parse(await readFile((await archiveFile.path())!,'utf8'));
 expect(archive.schemaVersion).toBe('liyanna.cloud-records-export.v1');
 expect(createHash('sha256').update(archive.canonical).digest('hex')).toBe(archive.metadata.sha256);
 expect(JSON.parse(archive.canonical).restoreMode).toBe('isolated-only');expect(archive.postingAuthorized).toBe(false);
 await page.getByRole("button",{name:"Sign out",exact:true}).first().click();
 await expect(page.getByRole("heading",{name:"Sign in to Liyanna"})).toBeVisible();
});
