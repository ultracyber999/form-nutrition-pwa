import {describe,expect,it} from 'vitest';
import {validateUntrustedLiveProposal,validateLiveProposalForPersistence,disabledLiveProvider} from './liveProvider';
const parsedSet={kind:'set' as const,loadValue:20,loadApproximate:false,loadUnit:'kg' as const,unitExplicit:true,loadBasis:'external_load' as const,sidesPerformed:1 as const,failure:false,rir:null,targetSetOrdinal:null,inheritedLoad:false,raw:'20 קילו 8 חזרות',fullReps:8,repStatus:'exact' as const,countedFractionalReps:null,partialRepsCount:null,partialRepFraction:null};
const base={schemaVersion:1 as const,proposalId:'11111111-1111-4111-8111-111111111111',requestId:'11111111-1111-4111-8111-111111111112',sessionId:'11111111-1111-4111-8111-111111111113',targetExerciseId:'11111111-1111-4111-8111-111111111114',expectedRevision:0,intent:'log_set' as const,summaryHe:'x',clarificationHe:null,payload:{parsed:parsedSet},createdAt:'2026-01-01T00:00:00Z',status:'pending' as const};
const session={id:base.sessionId,revision:0,exercises:[{id:base.targetExerciseId}]};
const live={activeSessionId:base.sessionId,messages:[{proposalId:null,receipt:null}]};
describe('untrusted live provider boundary',()=>{
 it('accepts only bounded typed pending proposals',()=>{expect(validateUntrustedLiveProposal(base).proposalId).toBe(base.proposalId);});
 it('rejects privileged or arbitrary payload keys such as delete-history instructions',()=>{expect(()=>validateUntrustedLiveProposal({...base,payload:{parsed:parsedSet,deleteHistory:true,toolCall:'x'}})).toThrow();});
 it('rejects non-pending output malformed schema and wrong typed payload',()=>{expect(()=>validateUntrustedLiveProposal({...base,status:'confirmed'})).toThrow();expect(()=>validateUntrustedLiveProposal({})).toThrow();expect(()=>validateUntrustedLiveProposal({...base,payload:{parsed:{kind:'set'}}})).toThrow();});
 it('validates session exercise revision owner authorization and idempotency before persistence',()=>{
  expect(validateLiveProposalForPersistence(base,session,live,{ownerConfirmed:true}).proposalId).toBe(base.proposalId);
  expect(()=>validateLiveProposalForPersistence(base,session,live,{ownerConfirmed:false})).toThrow('explicit owner confirmation');
  expect(()=>validateLiveProposalForPersistence({...base,expectedRevision:1},session,live,{ownerConfirmed:true})).toThrow('stale');
  expect(()=>validateLiveProposalForPersistence({...base,targetExerciseId:'11111111-1111-4111-8111-111111111115'},session,live,{ownerConfirmed:true})).toThrow('target exercise');
  expect(()=>validateLiveProposalForPersistence(base,session,{...live,messages:[{proposalId:base.proposalId,receipt:'saved'}]},{ownerConfirmed:true})).toThrow('already applied');
  expect(()=>validateLiveProposalForPersistence(base,session,{...live,activeSessionId:null},{ownerConfirmed:true})).toThrow('active session');
 });
 it('disabled provider is truthful and never fabricates analysis',async()=>{expect(disabledLiveProvider.capabilities()).toEqual({text:false,image:false,configured:false});await expect(disabledLiveProvider.proposeText('20×8',{activeExerciseName:null,recentMessages:[],timezone:'Asia/Jerusalem'})).rejects.toThrow('no authorized');});
});
