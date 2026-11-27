import {describe,expect,it} from 'vitest';
import {validateUntrustedLiveProposal,disabledLiveProvider} from './liveProvider';
const base={schemaVersion:1 as const,proposalId:'11111111-1111-4111-8111-111111111111',requestId:'11111111-1111-4111-8111-111111111112',sessionId:'11111111-1111-4111-8111-111111111113',expectedRevision:0,intent:'log_set' as const,summaryHe:'x',clarificationHe:null,payload:{parsed:{kind:'set'}},createdAt:'2026-01-01T00:00:00Z',status:'pending' as const};
describe('untrusted live provider boundary',()=>{
 it('accepts only bounded typed pending proposals',()=>{expect(validateUntrustedLiveProposal(base).proposalId).toBe(base.proposalId);});
 it('rejects privileged or arbitrary payload keys such as delete-history instructions',()=>{expect(()=>validateUntrustedLiveProposal({...base,payload:{parsed:{},deleteHistory:true,toolCall:'x'}})).toThrow('not allowed');});
 it('rejects non-pending output and malformed schema',()=>{expect(()=>validateUntrustedLiveProposal({...base,status:'confirmed'})).toThrow();expect(()=>validateUntrustedLiveProposal({})).toThrow();});
 it('disabled provider is truthful and never fabricates analysis',async()=>{expect(disabledLiveProvider.capabilities()).toEqual({text:false,image:false,configured:false});await expect(disabledLiveProvider.proposeText('20×8',{activeExerciseName:null,recentMessages:[],timezone:'Asia/Jerusalem'})).rejects.toThrow('no authorized');});
});
