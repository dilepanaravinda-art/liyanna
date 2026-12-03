import {describe,it,expect,vi,beforeEach} from 'vitest';
import {rpc} from './client';
import {reviewApproval,approvalError} from './finbase-approval';
vi.mock('./client',()=>({rpc:vi.fn()}));
const businessId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',preparationId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const input={businessId,preparationId,action:'read' as const};
const saved={businessId,preparationId,status:'unapproved',history:[],postingAuthorized:false,issuanceVerified:false};
beforeEach(()=>vi.mocked(rpc).mockReset());
describe('owner review approval RPC boundary',()=>{
 it('requires explicit confirmation before mutation',async()=>{
  for(const action of ['approve','revoke'] as const)await expect(reviewApproval({...input,action})).rejects.toThrow(/confirmation_required/);
  expect(rpc).not.toHaveBeenCalled();
 });
 it('validates identity before any request and sends the exact scope',async()=>{
  await expect(reviewApproval({...input,businessId:'invalid'})).rejects.toThrow();expect(rpc).not.toHaveBeenCalled();
  vi.mocked(rpc).mockResolvedValue(saved);expect(await reviewApproval(input)).toEqual(saved);
  expect(rpc).toHaveBeenCalledWith('liyanna_finbase_review_approval',{p_business:businessId,p_preparation:preparationId,p_action:'read',p_confirmed:false});
 });
 it('rejects different business and preparation IDs',async()=>{
  for(const bad of [{...saved,businessId:crypto.randomUUID()},{...saved,preparationId:crypto.randomUUID()}]){
   vi.mocked(rpc).mockResolvedValue(bad);await expect(reviewApproval(input)).rejects.toThrow(/scope_mismatch/);
  }
 });
 it('rejects posting/issuance claims and unbounded or malformed history',async()=>{
  for(const bad of [{...saved,postingAuthorized:true},{...saved,issuanceVerified:true},{...saved,status:'issued'},{...saved,history:[{}]},{...saved,token:'unexpected'}]){
   vi.mocked(rpc).mockResolvedValue(bad);await expect(reviewApproval(input)).rejects.toThrow();
  }
 });
 it('sends confirmed owner consent without client-supplied actor or snapshot',async()=>{
  vi.mocked(rpc).mockResolvedValue(saved);await reviewApproval({...input,action:'approve',confirmed:true});
  expect(rpc).toHaveBeenCalledWith('liyanna_finbase_review_approval',{p_business:businessId,p_preparation:preparationId,p_action:'approve',p_confirmed:true});
 });
 it('hides provider details and explains stale/revoked approvals',()=>{
  expect(approvalError(Error('SQL password=private'))).not.toContain('private');
  expect(approvalError(Error('review_approval_stale'))).toContain('changed');
  expect(approvalError(Error('review_approval_revoked'))).toContain('permanently revoked');
 });
});
