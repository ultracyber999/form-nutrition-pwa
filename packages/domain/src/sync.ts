export type VersionedEntityPayload = {
  entityType: string;
  entityId: string;
  version: number;
  updatedAt: string;
  deletedAt?: string | null;
  payload: unknown;
  mutationId?: string;
};

export type SyncDecision =
  | { action: 'push-local'; entityType: string; entityId: string; reason: 'remote-unchanged-or-behind-base' }
  | { action: 'pull-remote'; entityType: string; entityId: string; reason: 'no-local-pending-change' }
  | { action: 'no-op'; entityType: string; entityId: string; reason: 'identical-payload' | 'remote-not-newer' }
  | { action: 'conflict'; entityType: string; entityId: string; reason: 'remote-advanced-beyond-local-base'; localMutationId: string; remoteVersion: number; baseVersion: number };

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`;
}
export function stablePayloadEqual(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

/** Deterministic conservative sync planner: never silently overwrites a remote change the local mutation did not know about. */
export function planSyncDecision(local: { entityType: string; entityId: string; baseVersion: number; payload: unknown; mutationId: string; localSequence: number } | null, remote: VersionedEntityPayload | null): SyncDecision {
  const entityType = local?.entityType ?? remote?.entityType ?? 'unknown';
  const entityId = local?.entityId ?? remote?.entityId ?? 'unknown';
  if (!local) {
    if (!remote) return { action: 'no-op', entityType, entityId, reason: 'remote-not-newer' };
    return { action: 'pull-remote', entityType, entityId, reason: 'no-local-pending-change' };
  }
  if (!remote) {
    if (local.baseVersion === 0) return { action: 'push-local', entityType, entityId, reason: 'remote-unchanged-or-behind-base' };
    return { action: 'conflict', entityType, entityId, reason: 'remote-advanced-beyond-local-base', localMutationId: local.mutationId, remoteVersion: 0, baseVersion: local.baseVersion };
  }
  if (stablePayloadEqual(local.payload, remote.payload)) return { action: 'no-op', entityType, entityId, reason: 'identical-payload' };
  if (remote.version === local.baseVersion) return { action: 'push-local', entityType, entityId, reason: 'remote-unchanged-or-behind-base' };
  return { action: 'conflict', entityType, entityId, reason: 'remote-advanced-beyond-local-base', localMutationId: local.mutationId, remoteVersion: remote.version, baseVersion: local.baseVersion };
}

export function planSyncBatch(localOperations: Array<{ entityType: string; entityId: string; baseVersion: number; payload: unknown; mutationId: string; localSequence: number }>, remoteRecords: VersionedEntityPayload[]): SyncDecision[] {
  const keys = new Set([...localOperations.map((row) => `${row.entityType}:${row.entityId}`), ...remoteRecords.map((row) => `${row.entityType}:${row.entityId}`)]);
  return [...keys].sort().map((key) => {
    const local = localOperations.filter((row) => `${row.entityType}:${row.entityId}` === key).sort((a, b) => a.localSequence - b.localSequence).at(-1) ?? null;
    const remote = remoteRecords.filter((row) => `${row.entityType}:${row.entityId}` === key).sort((a, b) => b.version - a.version || b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
    return planSyncDecision(local, remote);
  });
}
