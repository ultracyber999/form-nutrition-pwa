import { liveProposalSchema, type LiveProposal } from '@form/contracts';

export type LiveProviderCapabilities = {
  text: boolean;
  image: boolean;
  configured: boolean;
};
export type LiveProviderContext = {
  activeExerciseName: string | null;
  recentMessages: string[];
  timezone: string;
};
export interface LiveProviderAdapter {
  readonly providerId: string;
  capabilities(): LiveProviderCapabilities;
  proposeText(input: string, context: LiveProviderContext, signal?: AbortSignal): Promise<unknown>;
  proposeImage?(imageBytes: Uint8Array, context: LiveProviderContext, signal?: AbortSignal): Promise<unknown>;
}

const allowedPayloadKeys = new Set(['parsed']);
/** Validate untrusted provider output before it may even become a user-facing proposal. */
export function validateUntrustedLiveProposal(value: unknown): LiveProposal {
  const proposal = liveProposalSchema.parse(value);
  if (proposal.status !== 'pending') throw new Error('provider proposal must start pending');
  if (!['select_exercise','log_set','log_drop_group','correct_set','undo_last','query_session','finish_session','clarify','unsupported'].includes(proposal.intent)) throw new Error('unsupported provider intent');
  for (const key of Object.keys(proposal.payload)) if (!allowedPayloadKeys.has(key)) throw new Error(`provider payload key not allowed: ${key}`);
  if (JSON.stringify(proposal.payload).length > 12000) throw new Error('provider payload exceeds bounded context');
  return proposal;
}


/** Validate the complete persistence boundary after explicit owner confirmation. */
export function validateLiveProposalForPersistence(value: unknown, session: {id:string;revision:number;exercises:Array<{id:string}>}, liveState: {activeSessionId:string|null;messages:Array<{proposalId:string|null;receipt:string|null}>}, authorization: {ownerConfirmed:boolean}): LiveProposal {
 const proposal=liveProposalSchema.parse(value);
 validateUntrustedLiveProposal(proposal);
 if(!authorization.ownerConfirmed)throw new Error('proposal persistence requires explicit owner confirmation');
 if(proposal.status!=='pending')throw new Error('only pending proposals may be applied');
 if(liveState.activeSessionId!==session.id||proposal.sessionId!==session.id)throw new Error('proposal does not match the active session identity');
 if(proposal.expectedRevision!==session.revision)throw new Error('proposal revision is stale');
 if(liveState.messages.some(message=>message.proposalId===proposal.proposalId&&message.receipt!==null))throw new Error('proposal was already applied');
 if(['log_set','log_drop_group','correct_set'].includes(proposal.intent)){
  if(!proposal.targetExerciseId)throw new Error('proposal missing target exercise identity');
  if(!session.exercises.some(exercise=>exercise.id===proposal.targetExerciseId))throw new Error('proposal target exercise is not present in the active session');
 }
 if(['select_exercise','undo_last','query_session','finish_session','clarify','unsupported'].includes(proposal.intent)&&proposal.targetExerciseId!==null)throw new Error('unexpected target exercise identity');
 return proposal;
}

/** Truthful no-provider implementation: it never analyzes or fabricates a proposal. */
export const disabledLiveProvider: LiveProviderAdapter = {
  providerId: 'disabled-no-configured-provider',
  capabilities: () => ({ text: false, image: false, configured: false }),
  proposeText: () => Promise.reject(new Error('no authorized live provider is configured'))
};
