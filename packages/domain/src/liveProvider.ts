import {
  liveParsedCorrectionSchema, liveParsedDropSchema, liveParsedSelectExerciseSchema, liveParsedSetSchema, liveProposalSchema,
  type CanonicalExercise, type LiveProposal
} from '@form/contracts';
import { parseLiveInput, type LiveContext, type LiveParseResult } from './canonicalTraining';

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

export const MAX_WORKOUT_REPORT = 300;

/** Context for shorthand comes from the last recorded, unambiguous single segment. */
export function workoutReportContext(exercise: CanonicalExercise | null): LiveContext {
  const set = exercise?.sets.at(-1);
  const segment = set?.segments.length === 1 && set.status !== 'cancelled' ? set.segments[0] : undefined;
  if (!segment || segment.loadValue === null || segment.loadApproximate || segment.basisDisputed
      || segment.loadUnit === 'bodyweight' || segment.loadBasis === 'unknown' || segment.loadBasis === 'unknown_cable_basis') return {};
  return {
    loadValue: segment.loadValue, loadUnit: segment.loadUnit, loadBasis: segment.loadBasis,
    sidesPerformed: segment.sidesPerformed
  };
}

function validReps(reps: number | null, status: 'unknown' | 'exact' | 'approximate') {
  return (status === 'unknown') === (reps === null);
}

function validSetFacts(parsed: Extract<LiveParseResult, { kind: 'set' | 'drop' }>): boolean {
  if (parsed.failure && parsed.rir !== null && parsed.rir > 0) return false;
  if (parsed.kind === 'drop') return parsed.segments.every((segment) => validReps(segment.fullReps, segment.repStatus));
  if (!validReps(parsed.fullReps, parsed.repStatus)) return false;
  return (parsed.countedFractionalReps ?? 0) === 0 || parsed.fullReps !== null;
}

/** Validate parser output before displaying a proposal or a read-only command. */
export function parseWorkoutTool(text: string, context: LiveContext = {}): LiveParseResult {
  if (text.length > MAX_WORKOUT_REPORT) return { kind: 'unsupported', reason: 'bounded_workout_report' };
  const parsed = parseLiveInput(text, context);
  const invalid = { kind: 'unsupported', reason: 'invalid_workout_facts' } as const;
  const input = text.trim().replace(/\s+/g, ' ');
  switch (parsed.kind) {
    case 'set':
      return liveParsedSetSchema.safeParse(parsed).success && validSetFacts(parsed) ? parsed : invalid;
    case 'drop':
      return liveParsedDropSchema.safeParse(parsed).success && validSetFacts(parsed) ? parsed : invalid;
    case 'correction':
      return /^(?:(?:רגע|תיקון|correct)\s+)?(?:(?:(?:סט|set)\s*\d+|בסט (?:הקודם|האחרון)|the last set)\s*)?(?:היה|was)\s*\d+\s*(?:לא|not)\s*\d+[.!]?$/i.test(input)
        && liveParsedCorrectionSchema.safeParse(parsed).success ? parsed : invalid;
    case 'undo':
      return /^(?:בטל(?:ו)?\s+(?:(?:את\s+)?(?:ה)?סט\s+)?(?:ה)?אחרון|undo\s+(?:the\s+)?last(?: set)?)$/i.test(input) ? parsed : invalid;
    case 'select_exercise':
      return liveParsedSelectExerciseSchema.safeParse(parsed).success ? parsed : invalid;
    default:
      return parsed;
  }
}

/** A provider can rephrase a set, but only the independently parsed report supplies its facts. */
export function validateWorkoutRephrasing(source: string, candidate: string): boolean {
  const original = parseWorkoutTool(source);
  const proposed = parseWorkoutTool(candidate);
  if (original.kind !== 'set' && original.kind !== 'drop') return false;
  if (proposed.kind !== original.kind) return false;
  const { raw: sourceText, ...sourceFacts } = original;
  const { raw: candidateText, ...candidateFacts } = proposed;
  return sourceText.length > 0 && candidateText.length > 0 && JSON.stringify(sourceFacts) === JSON.stringify(candidateFacts);
}

/** Validate untrusted proposal structure and internal consistency. */
export function validateUntrustedLiveProposal(value: unknown): LiveProposal {
  const proposal = liveProposalSchema.parse(value);
  if (proposal.status !== 'pending') throw new Error('only pending proposals may be validated');
  if ((proposal.intent === 'log_set' || proposal.intent === 'log_drop_group') && !validSetFacts(proposal.payload.parsed)) {
    throw new Error('invalid workout facts');
  }
  return proposal;
}

/** Validate persistence against the exact pending proposal and active workout. */
export function validateLiveProposalForPersistence(
  value: unknown,
  session: { id: string; revision: number; exercises: Array<{ id: string }> },
  liveState: { activeSessionId: string | null; pendingProposal: LiveProposal | null; messages: Array<{ proposalId: string | null; receipt: string | null }> },
  authorization: { ownerConfirmed: boolean }
): LiveProposal {
  if (!authorization.ownerConfirmed) throw new Error('proposal persistence requires explicit owner confirmation');
  const proposal = validateUntrustedLiveProposal(value);
  if (liveState.activeSessionId !== session.id || proposal.sessionId !== session.id) throw new Error('proposal does not match the active session identity');
  if (proposal.expectedRevision !== session.revision) throw new Error('proposal revision is stale');
  if (liveState.messages.some((message) => message.proposalId === proposal.proposalId && message.receipt !== null)) throw new Error('proposal was already applied');
  if (proposal.intent === 'clarify' || proposal.intent === 'unsupported' || proposal.intent === 'query_session') throw new Error('proposal is read-only');
  const needsTarget = proposal.intent === 'log_set' || proposal.intent === 'log_drop_group' || proposal.intent === 'correct_set';
  if (needsTarget && !session.exercises.some((exercise) => exercise.id === proposal.targetExerciseId)) {
    throw new Error('proposal target exercise is not present in the active session');
  }
  if (!needsTarget && proposal.targetExerciseId !== null) throw new Error('unexpected target exercise identity');
  const pending = liveProposalSchema.safeParse(liveState.pendingProposal);
  if (!pending.success || JSON.stringify(pending.data) !== JSON.stringify(proposal)) throw new Error('proposal does not match the pending review');
  return proposal;
}

/** Truthful no-provider implementation: it never analyzes or fabricates a proposal. */
export const disabledLiveProvider: LiveProviderAdapter = {
  providerId: 'disabled-no-configured-provider',
  capabilities: () => ({ text: false, image: false, configured: false }),
  proposeText: () => Promise.reject(new Error('no authorized live provider is configured'))
};
