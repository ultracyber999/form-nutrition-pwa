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

/** Truthful no-provider implementation: it never analyzes or fabricates a proposal. */
export const disabledLiveProvider: LiveProviderAdapter = {
  providerId: 'disabled-no-configured-provider',
  capabilities: () => ({ text: false, image: false, configured: false }),
  proposeText: () => Promise.reject(new Error('no authorized live provider is configured'))
};
