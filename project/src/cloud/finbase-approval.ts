import {z} from 'zod';
import {rpc} from './client';

const approvalSchema=z.object({
 businessId:z.string().uuid(),preparationId:z.string().uuid(),
 status:z.enum(['unapproved','approved','stale','revoked']),
 postingAuthorized:z.literal(false),issuanceVerified:z.literal(false),
 history:z.array(z.object({id:z.string().uuid(),action:z.enum(['approved','revoked']),actorId:z.string().uuid(),recordedAt:z.string().datetime({offset:true})})).max(2),
}).strict();
export type ReviewApproval=z.infer<typeof approvalSchema>;

export async function reviewApproval(input:{businessId:string;preparationId:string;action:'read'|'approve'|'revoke';confirmed?:boolean}){
 z.string().uuid().parse(input.businessId);z.string().uuid().parse(input.preparationId);
 z.enum(['read','approve','revoke']).parse(input.action);
 if(input.action!=='read'&&input.confirmed!==true)throw Error('approval_confirmation_required');
 const result=approvalSchema.parse(await rpc('liyanna_finbase_review_approval',{
  p_business:input.businessId,p_preparation:input.preparationId,p_action:input.action,p_confirmed:input.confirmed===true,
 }));
 if(result.businessId!==input.businessId||result.preparationId!==input.preparationId)throw Error('approval_scope_mismatch');
 return result;
}
export function approvalError(error:unknown){
 const message=error instanceof Error?error.message:'';
 if(message.includes('review_approval_stale'))return 'The invoice, customer, owner or destination changed. Sync and reload before reviewing a new invoice revision.';
 if(message.includes('review_approval_revoked'))return 'This review approval was permanently revoked. A new invoice revision needs a separate review.';
 if(message.includes('owner_required'))return 'Only the current cloud business owner can review approval.';
 if(message.includes('approval_confirmation_required'))return 'Confirm the review action before continuing.';
 return 'Approval could not be verified. Check cloud access and whether review approval is available, then reload. No issuance or accounting posting occurred.';
}
