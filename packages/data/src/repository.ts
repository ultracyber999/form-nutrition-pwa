import { getFoodDiscoveryService, type FoodDiscoveryResult, type FoodSearchIndex } from './food-search';
import type {
  CoachReview,
  DailyCheckin,
  DiaryDay,
  ExportBundle,
  FoodEntry,
  FoodVersion,
  Goal,
  MealTemplate,
  Measurement,
  NutrientProfile,
  NutritionPlan,
  Profile,
  Recipe,
  RecipeIngredient,
  RecipeIngredientMeasurement,
  WorkoutSession,
  HistoryArchive,
  LocalIdentity,
  CanonicalWorkoutSession,
  CanonicalWorkoutStore,
  LiveState,
  WorkoutTemplate,
  WorkoutTemplateExercise
} from '@form/contracts';
import { adaptiveStoreSchema, deloadPlanSchema, temporaryTrainingAdjustmentSchema, trainingProgramSchema, trainingProgramStoreSchema, type TrainingProgramStore, type TrainingProgram, type ProgramAssignment, type TemporaryTrainingAdjustment, type AdaptiveStore, type DeloadPlan, type AdaptiveNotificationRecord, historyArchiveSchema, localIdentitySchema, workoutsSchema, workoutSessionSchema, workoutTemplateSchema, exportBundleSchema, foodEntrySchema, measurementSchema, dailyCheckinSchema, diaryDaySchema, nutritionPlanSchema, profileSchema, goalSchema, foodVersionSchema, mealTemplateSchema, recipeSchema, coachReviewSchema, canonicalWorkoutStoreSchema, canonicalWorkoutSessionSchema, liveStateSchema } from '@form/contracts';
import { calculateConsumed, compareDates, deriveCarbTargetG, todayInTimeZone, validatePlanTargets, canonicalFromLegacyWorkout, canonicalFromArchiveSession, legacyFromCanonicalWorkout, repairCanonicalWorkoutInvariants, repairCanonicalBarMassInvariantDeep } from '@form/domain';
import { canCorrectEntryPortion, dateRange, foodMicronutrientsPerBasis, foodPortionMicronutrients, latestRecipeVersions, nutritionInsights, recipePortionSnapshot } from '@form/domain';
import { builtinFoods } from '@form/test-data';
import type { Table } from 'dexie';
import { FormDatabase, allEntityTables, type OutboxOperation } from './db';
import { newUuid } from './id';

export type Clock = () => Date;
const defaultClock: Clock = () => new Date();
const iso = (date: Date) => date.toISOString();

export class RepositoryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RepositoryError';
    this.code = code;
  }
}

export type AddFoodEntryInput = {
  localDate: string;
  mealType: FoodEntry['mealType'];
  foodVersionId: string;
  quantity: number;
  unit: 'g' | 'serving';
};

export type ManualEntryInput = {
  localDate: string;
  mealType: FoodEntry['mealType'];
  label: string;
  nutrients: NutrientProfile;
};

type RecipeInput = Omit<Recipe, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'version' | 'revision'>;

export type DiaryRecipeInput = Pick<Recipe, 'name' | 'yieldG' | 'servingCount'> & {
  previousVersionId?: string;
  /** Omit to carry the selected revision's ingredients forward unchanged. */
  ingredients?: Array<{
    entryId: string;
    expectedVersion: number;
    quantityG: number;
    measurement: RecipeIngredientMeasurement;
    preparationState: FoodVersion['preparationState'];
  }>;
};

export type OnboardingInput = {
  profile: Omit<Profile, 'id' | 'createdAt' | 'updatedAt'>;
  goal: Omit<Goal, 'id' | 'createdAt' | 'updatedAt' | 'status'> & { status?: Goal['status'] };
  plan: Omit<NutritionPlan, 'id' | 'carbG' | 'createdAt' | 'policyVersion'> & { carbG?: number; policyVersion?: string };
};

export type ImportPreview = {
  valid: boolean;
  errors: string[];
  counts: Record<string, number>;
  duplicates: Record<string, number>;
  bytes: number;
};

async function inTransaction<T>(db: FormDatabase, tables: Table[], work: () => Promise<T>): Promise<T> {
  const scoped=[...new Set([...tables,db.meta,db.outbox])];
  return db.transaction('rw', scoped, work);
}

function stableStringify(value:unknown):string{
 if(value===null||typeof value!=='object')return JSON.stringify(value);
 if(Array.isArray(value))return `[${value.map((item)=>stableStringify(item)).join(',')}]`;
 const row=value as Record<string,unknown>;
 return `{${Object.keys(row).sort().map((key)=>`${JSON.stringify(key)}:${stableStringify(row[key])}`).join(',')}}`;
}
async function sha256Text(text:string):Promise<string>{
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
 return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}


function stableJson(value: unknown): string {
 if(Array.isArray(value))return `[${value.map(stableJson).join(',')}]`;
 if(value&&typeof value==='object')return `{${Object.keys(value as Record<string,unknown>).sort().map(key=>`${JSON.stringify(key)}:${stableJson((value as Record<string,unknown>)[key])}`).join(',')}}`;
 return JSON.stringify(value);
}

function parseRow<T>(schema: { safeParse: (value: unknown) => { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> }; data?: T } }, row: T, code: string): T {
  const result = schema.safeParse(row);
  if (!result.success) {
    const details = result.error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ') ?? 'invalid record';
    throw new RepositoryError(code, details);
  }
  return row;
}

type CatalogVerification = {normalizedSha256?:string;gzipSha256?:string;manifestSha256?:string;rowCount?:number;provider?:string;license?:string;sourceVersions?:string[];minMacroKnown?:Partial<Record<keyof NutrientProfile,number>>;maxQuarantined?:number};

// Single-pass streaming scan: lines are consumed one at a time without materializing
// a lines array, so transient line strings are garbage-collectible during parsing.
// The jsonl string itself stays scoped to this function and becomes collectible before
// the database transaction begins.
async function parseAndValidateCatalogPackage(jsonl: string, verification: CatalogVerification|undefined): Promise<{valid:FoodVersion[];quarantine:Array<Record<string,unknown>>;provider:string;rowCount:number}> {
  const valid:FoodVersion[]=[];
  const quarantine:Array<Record<string,unknown>>=[];
  const seen=new Set<string>();
  const seenIds=new Set<string>();
  let rowCount=0;
  let lineStart=0;
  let index=0;
  const flushLine=(line:string)=>{
    if(!line)return;
    rowCount+=1;
    const itemIndex=index++;
    let raw:unknown;
    try{raw=JSON.parse(line);}catch{quarantine.push({index:itemIndex,error:'malformed_json'});return;}
    const parsed=foodVersionSchema.safeParse(raw);
    if(!parsed.success){quarantine.push({index:itemIndex,error:'schema_invalid'});return;}
    const food=parsed.data;
    const duplicateKey=typeof food.source.externalId==='string'&&food.source.externalId.length>0?[food.source.provider,food.sourceVersion??'unversioned',food.source.externalId].join('|'):[food.source.provider,food.sourceVersion??'unversioned','fallback',food.name.toLocaleLowerCase('he-IL'),food.brand??''].join('|');
    if(seenIds.has(food.id))quarantine.push({index:itemIndex,id:food.id,error:'duplicate_id_in_package'});
    else if(seen.has(duplicateKey))quarantine.push({index:itemIndex,id:food.id,error:'duplicate_in_package'});
    else{seen.add(duplicateKey);seenIds.add(food.id);valid.push(food);}
  };
  for(;;){
    const newline=jsonl.indexOf('\n',lineStart);
    if(newline<0){flushLine(jsonl.slice(lineStart));break;}
    flushLine(jsonl.slice(lineStart,newline));
    lineStart=newline+1;
    if(rowCount>100_000)throw new RepositoryError('catalog-package-too-large','Catalog package exceeds 100000 rows');
  }
  if(valid.length===0)throw new RepositoryError('empty-catalog-package','Catalog package contains no valid food rows');
  const provider=valid[0]?.source.provider;
  if(!provider||valid.some((row)=>row.source.provider!==provider))throw new RepositoryError('mixed-provider-package','Catalog package must contain one provider per activation');
  if(verification){
    if(verification.provider&&provider!==verification.provider)throw new RepositoryError('catalog-provider-mismatch','Catalog package provider does not match its trusted manifest');
    if(verification.license&&valid.some((row)=>row.source.license!==verification.license))throw new RepositoryError('catalog-license-mismatch','Catalog package license does not match its trusted manifest');
    if(verification.rowCount!==undefined&&valid.length!==verification.rowCount)throw new RepositoryError('catalog-row-count-mismatch','Catalog package row count does not match its trusted manifest');
    if(verification.normalizedSha256){
      const exactText=jsonl.endsWith('\n')?jsonl:`${jsonl}\n`;
      if(await sha256Text(exactText)!==verification.normalizedSha256)throw new RepositoryError('catalog-content-hash-mismatch','Catalog package content hash does not match its trusted manifest');
    }
    if(verification.sourceVersions){
      const actual=[...new Set(valid.map((row)=>row.sourceVersion??''))].sort();
      const expected=[...verification.sourceVersions].sort();
      if(actual.length!==expected.length||actual.some((value,position)=>value!==expected[position]))throw new RepositoryError('catalog-release-mismatch','Catalog package source releases do not match its trusted manifest');
    }
    if(verification.minMacroKnown){
      for(const [key,minimum] of Object.entries(verification.minMacroKnown) as Array<[keyof NutrientProfile,number]>){
        const actual=valid.filter((row)=>typeof row.nutrients[key]==='number').length;
        if(actual<minimum)throw new RepositoryError('catalog-catastrophic-macro-loss','Catalog package fails the trusted macro-availability gate');
      }
    }
  }
  return {valid,quarantine,provider,rowCount};
}

function compactFoodForSearch(food: FoodVersion): FoodVersion {
  const compact: FoodVersion = {
    id: food.id,
    foodId: food.foodId,
    source: food.source,
    name: food.name,
    brand: food.brand,
    aliases: food.source.provider === 'usda-fdc' ? [] : food.aliases,
    preparationState: food.preparationState,
    basis: food.basis,
    nutrients: food.nutrients,
    servingGrams: food.servingGrams,
    version: food.version,
    createdAt: food.createdAt,
    updatedAt: food.updatedAt,
    ...(food.gtin !== undefined ? { gtin: food.gtin } : {}),
    ...(food.localizedNames !== undefined ? { localizedNames: food.localizedNames } : {}),
    ...(food.qualityIssues !== undefined ? { qualityIssues: food.qualityIssues } : {}),
    ...(food.sourcePublicationDate !== undefined ? { sourcePublicationDate: food.sourcePublicationDate } : {}),
    ...(food.sourceRelease !== undefined ? { sourceRelease: food.sourceRelease } : {}),
    ...(food.category !== undefined ? { category: food.category } : {}),
    ...(food.energySelection !== undefined ? { energySelection: food.energySelection } : {}),
    ...(food.projection !== undefined ? { projection: food.projection } : {}),
    ...(food.sourceVersion !== undefined ? { sourceVersion: food.sourceVersion } : {})
  };
  return compact;
}

export class FormRepository {
  private timezone = 'Asia/Jerusalem';
  private foodSearchIndex:FoodSearchIndex|null=null;
  private allFoodsCache:FoodVersion[]|null=null;
  private catalogCacheEpoch = 0;
  private readonly catalogChannel: BroadcastChannel | null;

  constructor(
    readonly db: FormDatabase = new FormDatabase(),
    private readonly clock: Clock = defaultClock
  ) {
    this.catalogChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(`form-catalog-${db.name}`);
    this.catalogChannel?.addEventListener('message', (event) => {
      if ((event as MessageEvent<{type?:unknown}>).data?.type === 'catalog-invalidated') this.invalidateCatalogCache(false);
    });
  }

  setTimeZone(timezone: string): void {
    this.timezone = timezone;
  }

  getTimeZone(): string {
    return this.timezone;
  }

  private now(): string {
    return iso(this.clock());
  }

  async initializeCatalog(): Promise<void> {
    const seeded = await this.db.meta.get('catalog-seeded-v1');
    if (seeded) return;
    await inTransaction(this.db, [this.db.foodVersions, this.db.meta], async () => {
      for (const food of builtinFoods) {
        const existing = await this.db.foodVersions.get(food.id);
        if (!existing) await this.db.foodVersions.add(food);
      }
      await this.db.meta.put({ key: 'catalog-seeded-v1', value: true });
    });
    this.invalidateCatalogCache();
  }

  private async queueOutbox(operation: Omit<OutboxOperation, 'mutationId' | 'createdAt' | 'sentAt' | 'localSequence'>): Promise<void> {
    const key='nivne-sync-local-sequence-v1';
    const row=await this.db.meta.get(key);
    const current=typeof row?.value==='number'&&Number.isSafeInteger(row.value)&&row.value>=0?row.value:0;
    const localSequence=current+1;
    await this.db.meta.put({key,value:localSequence});
    const serverRevision=await this.serverRevision(operation.entityType,operation.entityId);
    await this.db.outbox.add({
      mutationId: newUuid(),
      localSequence,
      createdAt: this.now(),
      sentAt: null,
      ...operation,
      baseVersion: serverRevision
    });
  }

  async createOnboarding(input: OnboardingInput): Promise<{ profile: Profile; goal: Goal; plan: NutritionPlan }> {
    const now = this.now();
    const carbG = input.plan.carbG ?? deriveCarbTargetG(input.plan.kcal, input.plan.proteinG, input.plan.fatG);
    const plan: NutritionPlan = {
      ...input.plan,
      id: newUuid(),
      carbG,
      policyVersion: input.plan.policyVersion ?? 'form-plan-v1',
      createdAt: now
    };
    const validationErrors = validatePlanTargets(plan);
    if (validationErrors.length) throw new RepositoryError('invalid-plan', validationErrors.join('; '));
    const profile: Profile = { ...input.profile, id: newUuid(), createdAt: now, updatedAt: now };
    const goal: Goal = { ...input.goal, status: input.goal.status ?? 'active', id: newUuid(), createdAt: now, updatedAt: now };
    parseRow(profileSchema, profile, 'invalid-profile');
    parseRow(goalSchema, goal, 'invalid-goal');
    parseRow(nutritionPlanSchema, plan, 'invalid-plan');
    await inTransaction(this.db, [this.db.profiles, this.db.goals, this.db.nutritionPlans, this.db.outbox], async () => {
      if ((await this.db.nutritionPlans.where('effectiveFrom').equals(plan.effectiveFrom).count()) > 0) {
        throw new RepositoryError('duplicate-plan-date', 'A plan already exists for this effective date');
      }
      await this.db.profiles.put(profile);
      await this.db.goals.add(goal);
      await this.db.nutritionPlans.add(plan);
      await this.queueOutbox({ entityType: 'profile', entityId: profile.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(profile) });
      await this.queueOutbox({ entityType: 'goal', entityId: goal.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(goal) });
      await this.queueOutbox({ entityType: 'nutritionPlan', entityId: plan.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(plan) });
    });
    return { profile, goal, plan };
  }

  async getProfile(): Promise<Profile | null> {
    return (await this.db.profiles.toCollection().first()) ?? null;
  }

  async getActiveGoal(): Promise<Goal | null> {
    return (await this.db.goals.where('status').equals('active').first()) ?? null;
  }

  async getCurrentGoal(): Promise<Goal | null> {
    return (await this.db.goals.orderBy('effectiveFrom').reverse().first()) ?? null;
  }

  async listPlans(): Promise<NutritionPlan[]> {
    return this.db.nutritionPlans.orderBy('effectiveFrom').toArray();
  }

  async createPlanRevision(input: Omit<NutritionPlan, 'id' | 'createdAt' | 'carbG'> & { carbG?: number }, options: { allowHistoricalCorrection?: boolean; expectedLatestPlanId?: string; idempotencyKey?: string } = {}): Promise<NutritionPlan> {
    const now = this.now();
    const plan: NutritionPlan = {
      ...input,
      id: newUuid(),
      carbG: input.carbG ?? deriveCarbTargetG(input.kcal, input.proteinG, input.fatG),
      createdAt: now
    };
    const validationErrors = validatePlanTargets(plan);
    if (validationErrors.length) throw new RepositoryError('invalid-plan', validationErrors.join('; '));
    parseRow(nutritionPlanSchema, plan, 'invalid-plan');
    const profile = await this.getProfile();
    const zone = profile?.timezone ?? this.timezone;
    const today = todayInTimeZone(zone, this.clock());
    if (compareDates(plan.effectiveFrom, today) < 0 && !options.allowHistoricalCorrection) {
      throw new RepositoryError('historical-plan-revision', 'Historical plan corrections require the explicit correction workflow');
    }
    if (options.allowHistoricalCorrection && !plan.reason?.startsWith('historical-correction:')) {
      throw new RepositoryError('historical-correction-reason-required', 'Historical corrections require a reason beginning with historical-correction:');
    }
    let idempotentExisting: NutritionPlan | null = null;
    await inTransaction(this.db, [this.db.nutritionPlans, this.db.outbox], async () => {
      if ((await this.db.nutritionPlans.where('effectiveFrom').equals(plan.effectiveFrom).count()) > 0) {
        // A2 idempotency: an identical reconfirmation for the same effective date and
        // targets is a no-op returning the existing plan, never a duplicate error.
        const existing = await this.db.nutritionPlans.where('effectiveFrom').equals(plan.effectiveFrom).first();
        if (existing && options.idempotencyKey && existing.reason?.includes(options.idempotencyKey) && existing.kcal === plan.kcal) {
          idempotentExisting = existing;
          return;
        }
        throw new RepositoryError('duplicate-plan-date', 'A plan already exists for this effective date');
      }
      // A2 atomic expected-revision: the proposal basis must still be the latest plan —
      // a stale proposal (target changed in another tab/session since review) is rejected
      // inside the same transaction that would write the revision.
      if (options.expectedLatestPlanId) {
        const latest = (await this.db.nutritionPlans.orderBy('effectiveFrom').toArray()).at(-1);
        if (!latest || latest.id !== options.expectedLatestPlanId) {
          throw new RepositoryError('stale-plan-proposal', 'The nutrition target changed since this proposal was computed — review must be recomputed');
        }
      }
      await this.db.nutritionPlans.add(plan);
      await this.queueOutbox({ entityType: 'nutritionPlan', entityId: plan.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(plan) });
    });
    return idempotentExisting ?? plan;
  }

  invalidateCatalogCache(broadcast = true): void {
    this.catalogCacheEpoch += 1;
    this.foodSearchIndex = null;
    this.allFoodsCache = null;
    if (broadcast) this.catalogChannel?.postMessage({ type: 'catalog-invalidated' });
  }

  async listFoods(): Promise<FoodVersion[]> {
    if(this.allFoodsCache)return this.allFoodsCache;
    const epoch = this.catalogCacheEpoch;
    const activeMaps = await this.db.meta.where('key').startsWith('catalog-active-version-').toArray();
    const rows: FoodVersion[] = [];
    await this.db.foodVersions.orderBy('name').each((food) => {
      const mapping=activeMaps.find((row)=>row.key===`catalog-active-version-${food.source.provider}`)?.value as Record<string,unknown>|undefined;
      if(mapping && mapping[food.foodId]!==food.id)return;
      rows.push(compactFoodForSearch(food));
    });
    if (epoch !== this.catalogCacheEpoch) return this.listFoods();
    this.allFoodsCache=rows;
    return rows;
  }

  async getFoodVersion(id: string): Promise<FoodVersion | null> {
    const row = await this.db.foodVersions.get(id);
    return row ? foodVersionSchema.parse(row) : null;
  }

  async searchFoods(query: string): Promise<FoodVersion[]> {
    const normalize = (value: string) => value.toLocaleLowerCase('he-IL').replace(/[׳'"’`.,()\-\s]+/g, '');
    const needle = normalize(query.trim());
    const foods = await this.listFoods();
    if (!needle) return foods.slice(0, 30);
    this.foodSearchIndex??=getFoodDiscoveryService(foods);
    return this.foodSearchIndex.search(query,30);
  }

  async discoverFoods(query: string, limit = 30): Promise<FoodDiscoveryResult> {
    const foods = await this.listFoods();
    this.foodSearchIndex ??= getFoodDiscoveryService(foods);
    return this.foodSearchIndex.discover(query, limit);
  }

  async verifiedActiveCatalogPackage(provider: string): Promise<Record<string,unknown>|null> {
    const active = (await this.db.meta.get(`catalog-active-${provider}`))?.value as Record<string,unknown>|undefined;
    if (!active || active.status !== 'active' || typeof active.activeVersionFingerprint !== 'string') return null;
    const mapping = ((await this.db.meta.get(`catalog-active-version-${provider}`))?.value ?? {}) as Record<string,string>;
    if (await sha256Text(stableStringify(mapping)) !== active.activeVersionFingerprint) return null;
    return active;
  }

  async activateCatalogPackage(jsonl:string,packageId:string,verification?:{normalizedSha256?:string;gzipSha256?:string;manifestSha256?:string;rowCount?:number;provider?:string;license?:string;sourceVersions?:string[];minMacroKnown?:Partial<Record<keyof NutrientProfile,number>>;maxQuarantined?:number}):Promise<{activated:number;quarantined:number;rollbackKey:string}> {
    if(!/^[\w.-]{1,80}$/.test(packageId))throw new RepositoryError('invalid-catalog-package','Catalog package id is invalid');
    if(jsonl.length>100_000_000)throw new RepositoryError('catalog-package-too-large','Catalog package exceeds the bounded import size');
    const packageHash=await sha256Text(jsonl);
    const activeRows = await this.db.meta.where('key').startsWith('catalog-active-').toArray();
    for (const row of activeRows) {
      if (row.key.includes('catalog-active-version-')) continue;
      const active = row.value as Record<string,unknown>|undefined;
      const provider = typeof active?.provider === 'string' ? active.provider : row.key.slice('catalog-active-'.length);
      if (active?.status !== 'active' || active.packageId !== packageId || active.packageHash !== packageHash
        || typeof active.activeVersionFingerprint !== 'string') continue;
      if (verification?.provider && provider !== verification.provider) continue;
      const mapping = ((await this.db.meta.get(`catalog-active-version-${provider}`))?.value ?? {}) as Record<string,string>;
      if (await sha256Text(stableStringify(mapping)) === active.activeVersionFingerprint) {
        return {
          activated: typeof active.rowCount === 'number' ? active.rowCount : Object.keys(mapping).length,
          quarantined: typeof active.quarantined === 'number' ? active.quarantined : 0,
          rollbackKey: `catalog-rollback-${provider}-v1`
        };
      }
    }
    const parsedPackage=await parseAndValidateCatalogPackage(jsonl,verification);
    const valid=parsedPackage.valid;
    const quarantine=parsedPackage.quarantine;
    const provider=parsedPackage.provider;
    if(!['synthetic','usda-fdc','builtin-generic'].includes(provider))throw new RepositoryError('provider-not-catalog-managed','User-created, vision-derived or immutable legacy provider rows cannot be replaced by catalog activation');
    if(verification?.maxQuarantined!==undefined&&quarantine.length>verification.maxQuarantined)throw new RepositoryError('catalog-quarantine-threshold-exceeded','Catalog package exceeds the trusted quarantine threshold');
    const nextActive={} as Record<string,string>;
    for(const row of valid)nextActive[row.foodId]=row.id;
    const nextActiveStable=stableStringify(nextActive);
    const activeVersionFingerprint=await sha256Text(nextActiveStable);
    const rollbackKey=`catalog-rollback-${provider}-v1`;
    const semantic=(row:FoodVersion)=>stableStringify({name:row.name,brand:row.brand,aliases:row.aliases,preparationState:row.preparationState,basis:row.basis,nutrients:row.nutrients,servingGrams:row.servingGrams,micronutrients:row.micronutrients,gtin:row.gtin,qualityIssues:row.qualityIssues,householdServings:row.householdServings,sourcePublicationDate:row.sourcePublicationDate,sourceRelease:row.sourceRelease,category:row.category,localizedNames:row.localizedNames,energySelection:row.energySelection,projection:row.projection,source:row.source,sourceVersion:row.sourceVersion});
    let activationResult:{activated:number;quarantined:number;rollbackKey:string}|null=null;
    await inTransaction(this.db,[this.db.foodVersions,this.db.foodEntries,this.db.mealTemplates,this.db.recipes,this.db.meta],async()=>{
      const existing = await this.db.foodVersions.where('source.provider').equals(provider).toArray();
      const existingParsed=existing.map((row)=>foodVersionSchema.parse(row));
      const existingById=new Map(existingParsed.map((row)=>[row.id,row]));
      for(const row of valid){
        const prior=existingById.get(row.id);
        if(prior&&semantic(prior)!==semantic(row))throw new RepositoryError('immutable-food-version-collision','Catalog row attempted to overwrite immutable food version content');
      }
      const activeKey=`catalog-active-version-${provider}`;
      const previousActive=((await this.db.meta.get(activeKey))?.value??{}) as Record<string,string>;
      const previousActiveStable=stableStringify(previousActive);
      const activeMeta=(await this.db.meta.get(`catalog-active-${provider}`))?.value as Record<string,unknown>|undefined;
      if(activeMeta?.status==='active'&&activeMeta.packageId===packageId&&activeMeta.packageHash===packageHash
        &&activeMeta.activeVersionFingerprint===activeVersionFingerprint&&previousActiveStable===nextActiveStable){
        activationResult={activated:valid.length,quarantined:quarantine.length,rollbackKey};
        return;
      }
      await this.db.meta.put({key:rollbackKey,value:{packageId,packageHash,createdAt:this.now(),rows:existingParsed,activeVersions:previousActive}});
      // WebKit can fail to open a nextunique cursor on an empty index. Preserve every immutable
      // version pinned by diary rows, meal templates or recipes; listFoods keeps those rows historical-only.
      const referenced = new Set((await this.db.foodEntries.orderBy('foodVersionId').keys()).filter((id):id is string=>typeof id==='string'));
      for(const template of await this.db.mealTemplates.toArray())for(const item of template.items)if(item.foodVersionId)referenced.add(item.foodVersionId);
      for(const recipe of await this.db.recipes.toArray())for(const item of recipe.ingredients)if(item.foodVersionId)referenced.add(item.foodVersionId);
      const toRemove = existing.flatMap((row) => referenced.has(row.id) ? [] : [row.id]);
      const writeBatchSize = 512;
      for (let i = 0; i < toRemove.length; i += writeBatchSize) await this.db.foodVersions.bulkDelete(toRemove.slice(i, i + writeBatchSize));
      for (let i = 0; i < valid.length; i += writeBatchSize) await this.db.foodVersions.bulkPut(valid.slice(i, i + writeBatchSize));
      await this.db.meta.put({key:activeKey,value:nextActive});
      const nullNutrientCount=valid.reduce((sum,row)=>sum+Object.values(row.nutrients).filter((value)=>value===null).length,0);
      await this.db.meta.put({key:`catalog-active-${provider}`,value:{packageId,packageHash,provider,activeVersionFingerprint,normalizedSha256:verification?.normalizedSha256??null,gzipSha256:verification?.gzipSha256??null,manifestSha256:verification?.manifestSha256??null,activatedAt:this.now(),rowCount:valid.length,quarantined:quarantine.length,nullNutrientCount,sourceVersions:[...new Set(valid.map((row)=>row.sourceVersion??null))].slice(0,20),status:'active'}});
      await this.db.meta.put({key:`catalog-quarantine-${provider}-${packageId}`,value:{packageId,createdAt:this.now(),rows:quarantine.slice(0,1000),total:quarantine.length}});
      activationResult={activated:valid.length,quarantined:quarantine.length,rollbackKey};
    });
    this.invalidateCatalogCache();
    if(!activationResult)throw new RepositoryError('catalog-activation-incomplete','Catalog activation transaction did not produce a result');
    return activationResult;
  }

  async rollbackCatalogPackage(provider:string):Promise<{restored:number}> {
    let restored=0;
    await inTransaction(this.db,[this.db.foodVersions,this.db.foodEntries,this.db.mealTemplates,this.db.recipes,this.db.meta],async()=>{
      const rollback=(await this.db.meta.get(`catalog-rollback-${provider}-v1`))?.value as {packageId?:unknown;createdAt?:unknown;rows?:unknown;activeVersions?:unknown}|undefined;
      if(!rollback||typeof rollback.packageId!=='string'||typeof rollback.createdAt!=='string'||!Array.isArray(rollback.rows)||(rollback.activeVersions!==undefined&&(typeof rollback.activeVersions!=='object'||rollback.activeVersions===null||Array.isArray(rollback.activeVersions))))throw new RepositoryError('catalog-rollback-snapshot-missing','A valid catalog rollback snapshot is required; provider rows were not deleted');
      const parsedRows:FoodVersion[]=[];
      for(const row of rollback.rows){
        const parsed=foodVersionSchema.safeParse(row);
        if(!parsed.success)throw new RepositoryError('catalog-rollback-snapshot-corrupt','Catalog rollback snapshot is corrupt; provider rows were not deleted');
        parsedRows.push(parsed.data);
      }
      const active=(await this.db.meta.get(`catalog-active-${provider}`))?.value as Record<string,unknown>|undefined;
      const current=(await this.db.foodVersions.toArray()).filter((row)=>row.source.provider===provider);
      const rollbackIds=new Set(parsedRows.map((row)=>row.id));
      const referencedNow=new Set((await this.db.foodEntries.toArray()).map((row)=>row.foodVersionId).filter((id):id is string=>typeof id==='string'));
      for(const template of await this.db.mealTemplates.toArray())for(const item of template.items)if(item.foodVersionId)referencedNow.add(item.foodVersionId);
      for(const recipe of await this.db.recipes.toArray())for(const item of recipe.ingredients)if(item.foodVersionId)referencedNow.add(item.foodVersionId);
      for(const row of current)if(!referencedNow.has(row.id)&&!rollbackIds.has(row.id))await this.db.foodVersions.delete(row.id);
      if(parsedRows.length)await this.db.foodVersions.bulkPut(parsedRows);
      await this.db.meta.put({key:`catalog-active-version-${provider}`,value:(rollback.activeVersions??{}) as Record<string,string>});
      restored=parsedRows.length;
      await this.db.meta.put({key:`catalog-active-${provider}`,value:{...(active??{}),status:'rolled-back',rolledBackAt:this.now(),restoredRows:restored,rollbackPackageId:rollback.packageId}});
    });
    this.invalidateCatalogCache();
    return {restored};
  }

  async saveCustomFood(input: {
    name: string;
    brand?: string | null;
    aliases?: string[];
    preparationState: FoodVersion['preparationState'];
    basis: FoodVersion['basis'];
    nutrients: NutrientProfile;
    servingGrams?: number | null;
    source?: FoodVersion['source'];
  }): Promise<FoodVersion> {
    const now = this.now();
    const food: FoodVersion = {
      id: newUuid(),
      foodId: newUuid(),
      source: input.source ?? { id: newUuid(), provider: 'user-label', license: null, attribution: 'User-entered label/custom food', externalId: null },
      name: input.name.trim(),
      brand: input.brand ?? null,
      aliases: input.aliases ?? [],
      preparationState: input.preparationState,
      basis: input.basis,
      nutrients: input.nutrients,
      servingGrams: input.servingGrams ?? null,
      version: 1,
      createdAt: now,
      updatedAt: now
    };
    if (!food.name) throw new RepositoryError('invalid-food', 'Food name is required');
    parseRow(foodVersionSchema, food, 'invalid-food');
    await inTransaction(this.db, [this.db.foodVersions, this.db.outbox], async () => {
      await this.db.foodVersions.add(food);
      await this.queueOutbox({ entityType: 'foodVersion', entityId: food.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(food) });
    });
    this.invalidateCatalogCache();
    return food;
  }

  private async diaryRow(localDate: string, zone: string): Promise<DiaryDay> {
    const existing = await this.db.diaryDays.where('localDate').equals(localDate).first();
    if (existing) return existing;
    const now = this.now();
    const row: DiaryDay = {
      id: newUuid(),
      localDate,
      completionState: 'missing',
      completionRevision: 0,
      foodRevision: 0,
      completedAt: null,
      zone,
      createdAt: now,
      updatedAt: now
    };
    await this.db.diaryDays.add(row);
    return row;
  }

  private async invalidateDayAfterFoodMutation(localDate: string, zone: string): Promise<void> {
    const row = await this.diaryRow(localDate, zone ?? this.timezone);
    const activeCount = await this.db.foodEntries.where('localDate').equals(localDate).filter((entry) => entry.deletedAt === null).count();
    const next: DiaryDay = {
      ...row,
      completionState: activeCount > 0 ? 'partial' : 'missing',
      foodRevision: row.foodRevision + 1,
      completedAt: null,
      updatedAt: this.now()
    };
    await this.db.diaryDays.put(next);
  }

  async addFoodEntry(input: AddFoodEntryInput, zone?: string): Promise<FoodEntry> {
    const [entry] = await this.addFoodEntriesAtomic([input], zone);
    if (!entry) throw new RepositoryError('invalid-entry', 'Diary entry was not created');
    return entry;
  }

  async addFoodEntriesAtomic(inputs: AddFoodEntryInput[], zone?: string): Promise<FoodEntry[]> {
    if(inputs.length===0||inputs.length>20)throw new RepositoryError('invalid-meal-batch','Meal batch must contain 1..20 items');
    return inTransaction(this.db, [this.db.foodEntries, this.db.diaryDays, this.db.foodVersions], async () => {
      const now = this.now();
      const foods = await this.db.foodVersions.bulkGet(inputs.map((input) => input.foodVersionId));
      const entries = inputs.map((input, index): FoodEntry => {
        const food = foods[index];
        if (!food) throw new RepositoryError('food-not-found', 'Selected food no longer exists');
        const basis = input.unit === 'g' ? 'mass-grams' : 'serving-count';
        return {
          id: newUuid(), localDate: input.localDate, mealType: input.mealType,
          foodVersionId: food.id, labelSnapshot: food.name, quantity: input.quantity, unit: input.unit, basis,
          nutrientSnapshot: calculateConsumed(food, input.quantity, basis),
          micronutrientSnapshot: foodPortionMicronutrients(food, input.quantity),
          portionConfirmedAt: now,
          confidence: food.source.provider === 'user-label' ? 'verified-label' : food.source.provider === 'builtin-generic' ? 'generic-estimate' : 'provider',
          source: 'catalog', createdAt: now, updatedAt: now, deletedAt: null, version: 1
        };
      });
      await this.insertDiaryEntries(entries, zone);
      return entries;
    });
  }

  private async insertDiaryEntries(entries: FoodEntry[], zone = this.timezone) {
    for (const entry of entries) {
      parseRow(foodEntrySchema, entry, 'invalid-entry');
      await this.db.foodEntries.add(entry);
      await this.queueOutbox({ entityType: 'foodEntry', entityId: entry.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(entry) });
    }
    for (const date of new Set(entries.map((entry) => entry.localDate))) {
      await this.invalidateDayAfterFoodMutation(date, zone);
    }
  }

  async addManualEntry(input: ManualEntryInput, zone?: string): Promise<FoodEntry> {
    const now = this.now();
    const entry: FoodEntry = {
      id: newUuid(),
      localDate: input.localDate,
      mealType: input.mealType,
      foodVersionId: null,
      labelSnapshot: input.label.trim(),
      quantity: 1,
      unit: 'total',
      basis: 'consumed-total',
      nutrientSnapshot: input.nutrients,
      confidence: 'manual-estimate',
      source: 'manual',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      version: 1
    };
    if (!entry.labelSnapshot) throw new RepositoryError('invalid-entry', 'Manual entry label is required');
    parseRow(foodEntrySchema, entry, 'invalid-entry');
    await inTransaction(this.db, [this.db.foodEntries, this.db.diaryDays, this.db.outbox], async () => {
      await this.db.foodEntries.add(entry);
      await this.invalidateDayAfterFoodMutation(input.localDate, zone ?? this.timezone);
      await this.queueOutbox({ entityType: 'foodEntry', entityId: entry.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(entry) });
    });
    return entry;
  }

  async entriesForDate(localDate: string): Promise<FoodEntry[]> {
    return this.db.foodEntries.where('localDate').equals(localDate).sortBy('createdAt');
  }

  async listFoodEntries(): Promise<FoodEntry[]> {
    return this.db.foodEntries.orderBy('localDate').toArray();
  }

  async listDiaryDays(): Promise<DiaryDay[]> {
    return this.db.diaryDays.orderBy('localDate').toArray();
  }

  async getNutritionInsights(asOf: string) {
    const [start = asOf] = dateRange(asOf, 7);
    return this.db.transaction('r', [this.db.foodEntries, this.db.diaryDays, this.db.foodVersions], async () => {
      const [entries, diaryDays] = await Promise.all([
        this.db.foodEntries.where('localDate').between(start, asOf, true, true).toArray(),
        this.db.diaryDays.where('localDate').between(start, asOf, true, true).toArray()
      ]);
      const legacy = entries.flatMap((entry) => entry.deletedAt === null && !entry.micronutrientSnapshot
        && entry.foodVersionId && entry.basis !== 'consumed-total' ? [{ entry, foodId: entry.foodVersionId }] : []);
      const ids = [...new Set(legacy.map(({ foodId }) => foodId))];
      const foods = new Map((await this.db.foodVersions.bulkGet(ids)).flatMap((food) => food ? [[food.id, food] as const] : []));
      for (const { entry, foodId } of legacy) {
        const food = foods.get(foodId);
        const requiredBasis = entry.basis === 'mass-grams' ? 'per-100g' : 'per-serving';
        // Older rows have no micronutrient snapshot. Only their exact pinned food can supply one.
        if (food?.basis === requiredBasis) entry.micronutrientSnapshot = foodPortionMicronutrients(food, entry.quantity);
      }
      return nutritionInsights(asOf, entries, diaryDays);
    });
  }

  async updateProfile(patch: Partial<Pick<Profile, 'locale' | 'timezone' | 'unitPreference' | 'heightCm'>>): Promise<Profile> {
    const existing = await this.getProfile();
    if (!existing) throw new RepositoryError('profile-not-found', 'Profile not found');
    const next = { ...existing, ...patch, updatedAt: this.now() };
    parseRow(profileSchema, next, 'invalid-profile');
    await this.db.profiles.put(next);
    return next;
  }

  async updateGoal(patch: Partial<Pick<Goal, 'type' | 'baselineKg' | 'targetKg' | 'status'>>): Promise<Goal> {
    const existing = await this.getCurrentGoal();
    if (!existing) throw new RepositoryError('goal-not-found', 'Goal not found');
    const next = { ...existing, ...patch, updatedAt: this.now() };
    parseRow(goalSchema, next, 'invalid-goal');
    await this.db.goals.put(next);
    return next;
  }

  async correctFoodPortion(id: string, expectedVersion: number, quantity: number, zone?: string): Promise<FoodEntry> {
    return this.updateFoodEntry(id, { expectedVersion, quantity }, zone);
  }

  async updateFoodEntry(id: string, patch: { quantity?: number; mealType?: FoodEntry['mealType']; localDate?: string; expectedVersion?: number }, zone?: string): Promise<FoodEntry> {
    const result = await inTransaction(this.db, [this.db.foodEntries, this.db.diaryDays, this.db.foodVersions, this.db.recipes], async () => {
      const existing = await this.db.foodEntries.get(id);
      if (!existing || existing.deletedAt !== null) throw new RepositoryError('entry-not-found', 'Food entry not found');
      if (patch.expectedVersion !== undefined && existing.version !== patch.expectedVersion) {
        throw new RepositoryError('stale-entry', 'Food entry changed after it was selected');
      }
      const quantityChanged = patch.quantity !== undefined && patch.quantity !== existing.quantity;
      if (quantityChanged && !canCorrectEntryPortion(existing)) {
        throw new RepositoryError('uneditable-portion', 'This entry has no original portion basis');
      }
      if (!quantityChanged && (patch.mealType ?? existing.mealType) === existing.mealType
        && (patch.localDate ?? existing.localDate) === existing.localDate) return existing;
      const next: FoodEntry = {
        ...existing,
        quantity: patch.quantity ?? existing.quantity,
        mealType: patch.mealType ?? existing.mealType,
        localDate: patch.localDate ?? existing.localDate,
        updatedAt: this.now(),
        version: existing.version + 1
      };
      if (quantityChanged && existing.recipeVersionId) {
        const recipe = await this.db.recipes.get(existing.recipeVersionId);
        if (!recipe) throw new RepositoryError('recipe-not-found', 'Original recipe version is missing');
        Object.assign(next, recipePortionSnapshot(recipe, existing.unit === 'g' ? { grams: next.quantity } : { servings: next.quantity }));
      } else if (quantityChanged && existing.foodVersionId) {
        const food = await this.db.foodVersions.get(existing.foodVersionId);
        if (!food) throw new RepositoryError('food-not-found', 'Food version missing');
        next.nutrientSnapshot = calculateConsumed(food, next.quantity, next.basis);
        next.micronutrientSnapshot = foodPortionMicronutrients(food, next.quantity);
      }
      if (quantityChanged) next.portionConfirmedAt = next.updatedAt;
      parseRow(foodEntrySchema, next, 'invalid-entry');
      await this.db.foodEntries.put(next);
      await this.invalidateDayAfterFoodMutation(existing.localDate, zone ?? this.timezone);
      if (next.localDate !== existing.localDate) await this.invalidateDayAfterFoodMutation(next.localDate, zone ?? this.timezone);
      await this.queueOutbox({ entityType: 'foodEntry', entityId: id, operation: 'update', baseVersion: existing.version, schemaVersion: 1, payloadJson: JSON.stringify(next) });
      return next;
    });
    return result;
  }

  async deleteFoodEntry(id: string, zone?: string): Promise<void> {
    await inTransaction(this.db, [this.db.foodEntries, this.db.diaryDays, this.db.outbox], async () => {
      const existing = await this.db.foodEntries.get(id);
      if (!existing || existing.deletedAt !== null) throw new RepositoryError('entry-not-found', 'Food entry not found');
      const next = { ...existing, deletedAt: this.now(), updatedAt: this.now(), version: existing.version + 1 };
      await this.db.foodEntries.put(next);
      await this.invalidateDayAfterFoodMutation(existing.localDate, zone ?? this.timezone);
      await this.queueOutbox({ entityType: 'foodEntry', entityId: id, operation: 'delete', baseVersion: existing.version, schemaVersion: 1, payloadJson: JSON.stringify(next) });
    });
  }

  async undoDeleteFoodEntry(id: string, zone?: string): Promise<void> {
    await inTransaction(this.db, [this.db.foodEntries, this.db.diaryDays, this.db.outbox], async () => {
      const existing = await this.db.foodEntries.get(id);
      if (!existing || existing.deletedAt === null) throw new RepositoryError('entry-not-deleted', 'Food entry is not deleted');
      const next = { ...existing, deletedAt: null, updatedAt: this.now(), version: existing.version + 1 };
      await this.db.foodEntries.put(next);
      await this.invalidateDayAfterFoodMutation(existing.localDate, zone ?? this.timezone);
      await this.queueOutbox({ entityType: 'foodEntry', entityId: id, operation: 'update', baseVersion: existing.version, schemaVersion: 1, payloadJson: JSON.stringify(next) });
    });
  }

  async markDayComplete(localDate: string, zone?: string): Promise<DiaryDay> {
    const result = await inTransaction(this.db, [this.db.diaryDays, this.db.foodEntries, this.db.outbox], async () => {
      const row = await this.diaryRow(localDate, zone ?? this.timezone);
      const count = await this.db.foodEntries.where('localDate').equals(localDate).filter((entry) => entry.deletedAt === null).count();
      if (count === 0) throw new RepositoryError('empty-day', 'An empty day cannot be marked complete');
      const next: DiaryDay = {
        ...row,
        completionState: 'complete',
        completionRevision: row.foodRevision,
        completedAt: this.now(),
        updatedAt: this.now()
      };
      await this.db.diaryDays.put(next);
      await this.queueOutbox({ entityType: 'diaryDay', entityId: row.id, operation: 'update', baseVersion: row.completionRevision, schemaVersion: 1, payloadJson: JSON.stringify(next) });
      return next;
    });
    return result;
  }

  async diaryDay(localDate: string): Promise<DiaryDay | null> {
    return (await this.db.diaryDays.where('localDate').equals(localDate).first()) ?? null;
  }

  async saveMeasurement(input: Omit<Measurement, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'version' | 'preferred'> & { preferred?: boolean }): Promise<Measurement> {
    const now = this.now();
    const row: Measurement = {
      ...input,
      id: newUuid(),
      preferred: input.preferred ?? true,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      version: 1
    };
    parseRow(measurementSchema, row, 'invalid-measurement');
    await inTransaction(this.db, [this.db.measurements, this.db.outbox], async () => {
      if (row.preferred) {
        const sameDay = await this.db.measurements.where('[type+localDate]').equals([row.type, row.localDate]).toArray();
        for (const existing of sameDay) {
          if (existing.preferred) {
            const demoted = { ...existing, preferred: false, updatedAt: now, version: existing.version + 1 };
            await this.db.measurements.put(demoted);
            await this.queueOutbox({ entityType: 'measurement', entityId: existing.id, operation: 'update', baseVersion: existing.version, schemaVersion: 1, payloadJson: JSON.stringify(demoted) });
          }
        }
      }
      await this.db.measurements.add(row);
      await this.queueOutbox({ entityType: 'measurement', entityId: row.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(row) });
    });
    return row;
  }

  async listMeasurements(): Promise<Measurement[]> {
    return this.db.measurements.orderBy('localDate').toArray();
  }

  async saveCheckin(input: Omit<DailyCheckin, 'id' | 'createdAt' | 'updatedAt' | 'version'>): Promise<DailyCheckin> {
    const now = this.now();
    const existing = await this.db.dailyCheckins.where('localDate').equals(input.localDate).first();
    const row: DailyCheckin = existing
      ? { ...existing, ...input, updatedAt: now, version: existing.version + 1 }
      : { ...input, id: newUuid(), createdAt: now, updatedAt: now, version: 1 };
    parseRow(dailyCheckinSchema, row, 'invalid-checkin');
    await inTransaction(this.db, [this.db.dailyCheckins, this.db.outbox], async () => {
      await this.db.dailyCheckins.put(row);
      await this.queueOutbox({ entityType: 'dailyCheckin', entityId: row.id, operation: existing ? 'update' : 'create', baseVersion: existing?.version ?? 0, schemaVersion: 1, payloadJson: JSON.stringify(row) });
    });
    return row;
  }

  async saveDailyCheckinBundle(input: Omit<DailyCheckin, 'id' | 'createdAt' | 'updatedAt' | 'version'>, measurements: Array<Omit<Measurement, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'version' | 'preferred'> & { preferred?: boolean }> = []): Promise<{ checkin: DailyCheckin; measurements: Measurement[] }> {
    const now = this.now();
    const existing = await this.db.dailyCheckins.where('localDate').equals(input.localDate).first();
    const checkin: DailyCheckin = existing
      ? { ...existing, ...input, updatedAt: now, version: existing.version + 1 }
      : { ...input, id: newUuid(), createdAt: now, updatedAt: now, version: 1 };
    parseRow(dailyCheckinSchema, checkin, 'invalid-checkin');
    const rows: Measurement[] = measurements.map((measurement) => parseRow(measurementSchema, {
      ...measurement,
      id: newUuid(),
      preferred: measurement.preferred ?? true,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      version: 1
    }, 'invalid-measurement'));
    await inTransaction(this.db, [this.db.dailyCheckins, this.db.measurements, this.db.outbox], async () => {
      for (const row of rows) {
        if (row.preferred) {
          const sameDay = await this.db.measurements.where('[type+localDate]').equals([row.type, row.localDate]).toArray();
          for (const prior of sameDay) {
            if (prior.preferred) {
              const demoted = { ...prior, preferred: false, updatedAt: now, version: prior.version + 1 };
              await this.db.measurements.put(demoted);
              await this.queueOutbox({ entityType: 'measurement', entityId: prior.id, operation: 'update', baseVersion: prior.version, schemaVersion: 1, payloadJson: JSON.stringify(demoted) });
            }
          }
        }
        await this.db.measurements.add(row);
        await this.queueOutbox({ entityType: 'measurement', entityId: row.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(row) });
      }
      await this.db.dailyCheckins.put(checkin);
      await this.queueOutbox({ entityType: 'dailyCheckin', entityId: checkin.id, operation: existing ? 'update' : 'create', baseVersion: existing?.version ?? 0, schemaVersion: 1, payloadJson: JSON.stringify(checkin) });
    });
    return { checkin, measurements: rows };
  }

  async checkinForDate(localDate: string): Promise<DailyCheckin | null> {
    return (await this.db.dailyCheckins.where('localDate').equals(localDate).first()) ?? null;
  }

  async listCheckins(): Promise<DailyCheckin[]> {
    return this.db.dailyCheckins.orderBy('localDate').toArray();
  }

  async saveTemplateFromEntries(name: string, entryIds: string[]): Promise<MealTemplate> {
    const entries = (await this.db.foodEntries.bulkGet(entryIds)).filter((entry): entry is FoodEntry => entry !== undefined && entry.deletedAt === null);
    if (!entries.length) throw new RepositoryError('empty-template', 'Template requires at least one active entry');
    const now = this.now();
    const template: MealTemplate = {
      id: newUuid(),
      name: name.trim(),
      items: entries.map((entry, sortOrder) => ({
        id: newUuid(),
        foodVersionId: entry.foodVersionId,
        labelSnapshot: entry.labelSnapshot,
        quantity: entry.quantity,
        unit: entry.unit,
        basis: entry.basis,
        nutrientSnapshot: entry.nutrientSnapshot,
        ...(entry.micronutrientSnapshot ? { micronutrientSnapshot: entry.micronutrientSnapshot } : {}),
        ...(entry.recipeVersionId ? { recipeVersionId: entry.recipeVersionId } : {}),
        sortOrder
      })),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      version: 1
    };
    if (!template.name) throw new RepositoryError('invalid-template', 'Template name is required');
    parseRow(mealTemplateSchema, template, 'invalid-template');
    await inTransaction(this.db, [this.db.mealTemplates, this.db.outbox], async () => {
      await this.db.mealTemplates.add(template);
      await this.queueOutbox({ entityType: 'mealTemplate', entityId: template.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(template) });
    });
    return template;
  }

  async listTemplates(): Promise<MealTemplate[]> {
    return (await this.db.mealTemplates.orderBy('name').toArray()).filter((template) => template.deletedAt === null);
  }

  async addTemplateToDiary(templateId: string, localDate: string, mealType: FoodEntry['mealType'], zone?: string): Promise<FoodEntry[]> {
    return inTransaction(this.db, [this.db.foodEntries, this.db.diaryDays, this.db.mealTemplates], async () => {
      const template = await this.db.mealTemplates.get(templateId);
      if (!template || template.deletedAt !== null) throw new RepositoryError('template-not-found', 'Template not found');
      const entries = this.repeatedEntries(template.items, localDate, mealType);
      await this.insertDiaryEntries(entries, zone);
      return entries;
    });
  }

  private repeatedEntries(
    items: Array<Pick<FoodEntry, 'foodVersionId' | 'labelSnapshot' | 'quantity' | 'unit' | 'basis' | 'nutrientSnapshot'
      | 'micronutrientSnapshot' | 'recipeVersionId'> & Partial<Pick<FoodEntry, 'confidence'>>>,
    localDate: string, mealType: FoodEntry['mealType']
  ): FoodEntry[] {
    const now = this.now();
    return items.map((item) => ({
      id: newUuid(), localDate, mealType, foodVersionId: item.foodVersionId, labelSnapshot: item.labelSnapshot,
      quantity: item.quantity, unit: item.unit, basis: item.basis, nutrientSnapshot: item.nutrientSnapshot,
      ...(item.micronutrientSnapshot ? { micronutrientSnapshot: item.micronutrientSnapshot } : {}),
      ...(item.recipeVersionId ? { recipeVersionId: item.recipeVersionId } : {}),
      confidence: item.confidence ?? 'generic-estimate', source: 'template', createdAt: now, updatedAt: now, deletedAt: null, version: 1
    }));
  }

  async repeatMeal(input: {
    sourceDate: string;
    localDate: string;
    mealType: FoodEntry['mealType'];
    expectedEntries: Array<Pick<FoodEntry, 'id' | 'version'>>;
  }, zone?: string): Promise<FoodEntry[]> {
    const { sourceDate, localDate, mealType, expectedEntries } = input;
    if (compareDates(sourceDate, localDate) >= 0) {
      throw new RepositoryError('invalid-repeat-date', 'Select a meal from a previous day');
    }
    return inTransaction(this.db, [this.db.foodEntries, this.db.diaryDays], async () => {
      const source = (await this.entriesForDate(sourceDate))
        .filter((entry) => entry.deletedAt === null && entry.mealType === mealType);
      const versions = new Map(expectedEntries.map((entry) => [entry.id, entry.version]));
      if (!source.length || source.length !== versions.size || source.some((entry) => versions.get(entry.id) !== entry.version)) {
        throw new RepositoryError('stale-meal', 'The source meal changed after it was selected');
      }
      const entries = this.repeatedEntries(source, localDate, mealType);
      await this.insertDiaryEntries(entries, zone);
      return entries;
    });
  }

  private async insertRecipeVersion(recipe: RecipeInput, previous?: Recipe): Promise<Recipe> {
    const id = newUuid();
    const now = this.now();
    const recipeId = previous?.revision?.recipeId ?? previous?.id ?? id;
    const row: Recipe = {
      ...recipe, name: recipe.name.trim(), id, createdAt: now, updatedAt: now, deletedAt: null, version: 1,
      revision: { recipeId, number: (previous?.revision?.number ?? (previous ? 1 : 0)) + 1, previousVersionId: previous?.id ?? null }
    };
    parseRow(recipeSchema, row, 'invalid-recipe');
    await this.db.recipes.add(row);
    await this.queueOutbox({ entityType: 'recipe', entityId: row.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(row) });
    return row;
  }

  async saveRecipe(recipe: RecipeInput): Promise<Recipe> {
    return inTransaction(this.db, [this.db.recipes], () => this.insertRecipeVersion(recipe));
  }

  async saveRecipeFromEntries(input: DiaryRecipeInput): Promise<Recipe> {
    return inTransaction(this.db, [this.db.recipes, this.db.foodEntries, this.db.foodVersions], async () => {
      let previous: Recipe | undefined;
      if (input.previousVersionId) {
        previous = await this.db.recipes.get(input.previousVersionId);
        if (!previous || previous.deletedAt !== null) throw new RepositoryError('recipe-not-found', 'Recipe version not found');
        const versions = await this.listRecipeVersions(previous.revision?.recipeId ?? previous.id);
        if (versions[0]?.id !== previous.id) throw new RepositoryError('stale-recipe', 'Recipe has a newer version');
      }

      let ingredients = previous?.ingredients ?? [];
      if (input.ingredients !== undefined) {
        const sources = await this.db.foodEntries.bulkGet(input.ingredients.map(({ entryId }) => entryId));
        const foods = await this.db.foodVersions.bulkGet(sources.map((entry) => entry?.foodVersionId ?? ''));
        ingredients = input.ingredients.map((draft, sortOrder): RecipeIngredient => {
          const entry = sources[sortOrder];
          const food = foods[sortOrder];
          if (!entry || entry.version !== draft.expectedVersion || entry.deletedAt !== null) {
            throw new RepositoryError('stale-entry', 'Recipe ingredient changed after it was selected');
          }
          if (!food || food.basis !== 'per-100g' || entry.basis !== 'mass-grams') {
            throw new RepositoryError('invalid-ingredient', 'Ingredients require a pinned per-100g food and gram measurement');
          }
          return {
            id: newUuid(), foodVersionId: food.id, labelSnapshot: entry.labelSnapshot, quantityG: draft.quantityG, sortOrder,
            measurement: draft.measurement, preparationState: draft.preparationState,
            nutrientPreparationState: food.preparationState, nutrientSnapshotPer100g: food.nutrients,
            micronutrientsPer100g: foodMicronutrientsPerBasis(food)
          };
        });
      }
      return this.insertRecipeVersion({ name: input.name, servingCount: input.servingCount, yieldG: input.yieldG, ingredients }, previous);
    });
  }

  async listRecipes(): Promise<Recipe[]> {
    return latestRecipeVersions(await this.db.recipes.toArray()).sort((a, b) => a.name.localeCompare(b.name));
  }

  async listRecipeVersions(recipeId: string): Promise<Recipe[]> {
    return (await this.db.recipes.filter((recipe) => recipe.deletedAt === null && (recipe.revision?.recipeId ?? recipe.id) === recipeId).toArray())
      .sort((a, b) => (b.revision?.number ?? 1) - (a.revision?.number ?? 1) || b.id.localeCompare(a.id));
  }

  async addRecipePortionToDiary(recipeId: string, localDate: string, mealType: FoodEntry['mealType'], portion: { grams?: number; servings?: number }, zone?: string): Promise<FoodEntry> {
    return inTransaction(this.db, [this.db.recipes, this.db.foodEntries, this.db.diaryDays], async () => {
      const recipe = await this.db.recipes.get(recipeId);
      if (!recipe || recipe.deletedAt !== null) throw new RepositoryError('recipe-not-found', 'Recipe not found');
      const quantity = portion.grams ?? portion.servings;
      if (quantity === undefined) throw new RepositoryError('invalid-portion', 'Portion requires grams or servings');
      const now = this.now();
      const entry: FoodEntry = {
        id: newUuid(), localDate, mealType, foodVersionId: null, recipeVersionId: recipe.id, labelSnapshot: recipe.name,
        quantity, unit: portion.grams !== undefined ? 'g' : 'serving', basis: 'consumed-total',
        ...recipePortionSnapshot(recipe, portion), portionConfirmedAt: now,
        confidence: 'manual-estimate', source: 'recipe', createdAt: now, updatedAt: now, deletedAt: null, version: 1
      };
      await this.insertDiaryEntries([entry], zone);
      return entry;
    });
  }

  async saveCoachReview(review: CoachReview): Promise<void> {
    parseRow(coachReviewSchema, review, 'invalid-coach-review');
    await inTransaction(this.db, [this.db.coachReviews, this.db.outbox], async () => {
      await this.db.coachReviews.add(review);
      await this.queueOutbox({ entityType: 'coachReview', entityId: review.id, operation: 'create', baseVersion: 0, schemaVersion: 1, payloadJson: JSON.stringify(review) });
    });
  }

  async listCoachReviews(): Promise<CoachReview[]> {
    return this.db.coachReviews.orderBy('asOfDate').reverse().toArray();
  }

  async getLocalIdentity(): Promise<LocalIdentity|null> {
    return localIdentitySchema.nullable().parse((await this.db.meta.get('nivne-identity-v1'))?.value ?? null);
  }
  async saveLocalIdentity(value:LocalIdentity|null):Promise<void>{
    await this.db.meta.put({key:'nivne-identity-v1',value:localIdentitySchema.nullable().parse(value)});
  }
  async getHistoryArchive():Promise<HistoryArchive|null>{
    return historyArchiveSchema.nullable().parse((await this.db.meta.get('nivne-history-v1'))?.value ?? null);
  }
  async saveHistoryArchive(value:HistoryArchive, identity?:LocalIdentity):Promise<void>{
    const archive=historyArchiveSchema.parse(value);
    const validIdentity=identity===undefined?undefined:localIdentitySchema.parse(identity);
    await inTransaction(this.db,[this.db.meta],async()=>{
      const previousArchive=await this.getHistoryArchive();
      await this.db.meta.put({key:'nivne-history-undo-v1',value:{archive:previousArchive}});
      await this.db.meta.put({key:'nivne-history-v1',value:archive});
      if(validIdentity!==undefined)await this.db.meta.put({key:'nivne-identity-v1',value:validIdentity});
    });
  }

  async hasHistoryUndo():Promise<boolean>{
    return (await this.db.meta.get('nivne-history-undo-v1'))!==undefined;
  }
  async undoHistoryImport():Promise<boolean>{
    return inTransaction(this.db,[this.db.meta],async()=>{
      const row=await this.db.meta.get('nivne-history-undo-v1');
      if(!row)return false;
      const previous=row.value as {archive:unknown};
      const archive=historyArchiveSchema.nullable().parse(previous.archive);
      await this.db.meta.put({key:'nivne-history-v1',value:archive});
      // Do not revert identity edits made after import.
      await this.db.meta.delete('nivne-history-undo-v1');
      return true;
    });
  }

  private async readLegacyWorkouts(): Promise<WorkoutSession[]> {
    const row = await this.db.meta.get('workouts-v1');
    return workoutsSchema.parse(row?.value ?? []);
  }

  async listWorkoutTemplates(): Promise<WorkoutTemplate[]> {
    return (await this.db.workoutTemplates.orderBy('name').toArray()).filter((row) => row.deletedAt === null);
  }

  async saveWorkoutTemplate(input: { id?: string; name: string; exercises: WorkoutTemplateExercise[] }): Promise<WorkoutTemplate> {
    const existing = input.id ? await this.db.workoutTemplates.get(input.id) : undefined;
    const now = this.now();
    const template = workoutTemplateSchema.parse({
      id: input.id ?? newUuid(),
      name: input.name,
      exercises: input.exercises,
      version: existing ? existing.version + 1 : 1,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null
    });
    await inTransaction(this.db, [this.db.workoutTemplates, this.db.outbox], async () => {
      await this.db.workoutTemplates.put(template);
      await this.queueOutbox({ entityType: 'workoutTemplate', entityId: template.id, operation: existing ? 'update' : 'create', baseVersion: existing?.version ?? 0, schemaVersion: 1, payloadJson: JSON.stringify(template) });
    });
    return template;
  }

  async deleteWorkoutTemplate(id: string): Promise<void> {
    const existing = await this.db.workoutTemplates.get(id);
    if (!existing || existing.deletedAt !== null) return;
    const next = workoutTemplateSchema.parse({ ...existing, deletedAt: this.now(), updatedAt: this.now(), version: existing.version + 1 });
    await inTransaction(this.db, [this.db.workoutTemplates, this.db.outbox], async () => {
      await this.db.workoutTemplates.put(next);
      await this.queueOutbox({ entityType: 'workoutTemplate', entityId: id, operation: 'delete', baseVersion: existing.version, schemaVersion: 1, payloadJson: JSON.stringify(next) });
    });
  }

  templateExercisesFromCanonical(session: CanonicalWorkoutSession): WorkoutTemplateExercise[] {
    return session.exercises.map((exercise) => ({
      displayNameHe: exercise.displayNameHe,
      displayNameEn: exercise.displayNameEn,
      equipment: exercise.equipment,
      loadBasis: exercise.loadBasis,
      loadUnit: exercise.loadUnit,
      targetSets: Math.max(1, Math.min(20, exercise.sets.filter((set) => set.kind !== 'warmup').length || 3))
    }));
  }

  async createCanonicalWorkoutFromTemplate(templateId: string, localDate: string): Promise<CanonicalWorkoutSession> {
    const template = await this.db.workoutTemplates.get(templateId);
    if (!template || template.deletedAt !== null) throw new RepositoryError('template-not-found', 'workout template not found');
    const prov = { source: 'manual' as const, sourceId: template.id, raw: null, confidence: 'explicit' as const };
    return this.createCanonicalWorkout({
      legacySourceId: null,
      localDate,
      timezone: this.timezone,
      title: template.name,
      phase: 'unknown',
      status: 'draft',
      startedAt: null,
      completedAt: null,
      exercises: template.exercises.map((exercise, index) => ({
        id: newUuid(), ordinal: index + 1, displayNameHe: exercise.displayNameHe, displayNameEn: exercise.displayNameEn,
        aliases: [], movementPattern: null, muscleTags: [], variant: null, equipment: exercise.equipment,
        equipmentConfirmed: exercise.equipment.trim().length > 0, loadBasis: exercise.loadBasis, loadUnit: exercise.loadUnit,
        sets: [], provenance: prov
      })),
      notes: '', provenance: prov
    });
  }

  async listWorkouts(): Promise<WorkoutSession[]> {
    await this.migrateLegacyWorkoutsToCanonical();
    const [legacy, store] = await Promise.all([this.readLegacyWorkouts(), this.readCanonicalStore()]);
    const projected = store.sessions.map((session) => legacyFromCanonicalWorkout(session)).filter((session): session is WorkoutSession => session !== null);
    const represented = new Set<string>();
    for (const session of store.sessions) {
      represented.add(session.id);
      if (session.legacySourceId) represented.add(session.legacySourceId);
    }
    return workoutsSchema.parse([...legacy.filter((session) => !represented.has(session.id)), ...projected]);
  }

  async saveWorkout(session: WorkoutSession): Promise<void> {
    const valid = workoutSessionSchema.parse(session);
    await inTransaction(this.db, [this.db.meta], async () => {
      const rows = await this.readLegacyWorkouts();
      await this.db.meta.put({key:'workouts-v1',value:workoutsSchema.parse([...rows.filter(s=>s.id!==valid.id),valid])});
      await this.upsertCanonicalFromLegacy(valid, true);
    });
  }

  async deleteWorkout(id: string): Promise<void> {
    await inTransaction(this.db,[this.db.meta],async()=>{
      await this.db.meta.put({key:'workouts-v1',value:(await this.readLegacyWorkouts()).filter(s=>s.id!==id)});
      const store=await this.readCanonicalStore();
      await this.db.meta.put({key:'nivne-canonical-workouts-v1',value:{...store,sessions:store.sessions.filter(session=>session.legacySourceId!==id&&session.id!==id)}});
    });
  }

  async mergeWorkouts(incoming: WorkoutSession[]): Promise<number> {
    const valid = workoutsSchema.parse(incoming);
    return inTransaction(this.db,[this.db.meta],async()=>{
      const rows=await this.readLegacyWorkouts();
      const ids=new Set(rows.map(s=>s.id));
      const added=valid.filter(s=>!ids.has(s.id));
      if(added.length){
        await this.db.meta.put({key:'workouts-v1',value:workoutsSchema.parse([...rows,...added])});
        for(const row of added)await this.upsertCanonicalFromLegacy(row,false);
      }
      return added.length;
    });
  }

  private async upsertCanonicalFromLegacy(row: WorkoutSession, overwriteEdited: boolean): Promise<void> {
    const converted=canonicalFromLegacyWorkout(row,this.timezone);
    const store=await this.readCanonicalStore();
    const index=store.sessions.findIndex(session=>session.id===converted.id||session.legacySourceId===row.id);
    const sessions=store.sessions.slice();
    if(index>=0){
      const existing=sessions[index];
      if(!existing)return;
      if(existing.revision>0&&!overwriteEdited)return;
      sessions[index]={...converted,revision:existing.revision,createdAt:existing.createdAt,updatedAt:this.now()};
    }else sessions.push(converted);
    await this.db.meta.put({key:'nivne-canonical-workouts-v1',value:canonicalWorkoutStoreSchema.parse({...store,sessions})});
  }

  private async readCanonicalStore(): Promise<CanonicalWorkoutStore> {
    const row = await this.db.meta.get('nivne-canonical-workouts-v1');
    const store=canonicalWorkoutStoreSchema.parse(repairCanonicalBarMassInvariantDeep(row?.value ?? { format:'nivne-canonical-workouts', schemaVersion:1, sessions:[] }));
    return {...store,sessions:store.sessions.map((session)=>repairCanonicalWorkoutInvariants(repairCanonicalBarMassInvariantDeep(session)))};
  }

  async getAdaptiveStore(): Promise<AdaptiveStore> {
    const row = await this.db.meta.get('nivne-adaptive-store-v1');
    return adaptiveStoreSchema.parse(row?.value ?? { format: 'nivne-adaptive-store', schemaVersion: 1, deloadPlans: [], notifications: [], preferences: { weekStartDay: 0, notificationsEnabled: true, baselinePolicyVersion: 'adaptive-baseline-v1' }, updatedAt: this.now() });
  }

  async saveAdaptiveStore(store: AdaptiveStore): Promise<void> {
    const validated = adaptiveStoreSchema.parse({ ...store, updatedAt: this.now() });
    await this.db.meta.put({ key: 'nivne-adaptive-store-v1', value: validated });
  }

  async saveDeloadPlan(plan: DeloadPlan): Promise<void> {
    await inTransaction(this.db, [this.db.meta], async () => {
      const store = await this.getAdaptiveStore();
      const index = store.deloadPlans.findIndex((row) => row.id === plan.id);
      const plans = [...store.deloadPlans];
      if (index >= 0) plans[index] = plan; else plans.push(plan);
      await this.saveAdaptiveStore({ ...store, deloadPlans: plans });
    });
  }

  async applyAdaptiveNotification(notification: AdaptiveNotificationRecord): Promise<void> {
    await inTransaction(this.db, [this.db.meta], async () => {
      const store = await this.getAdaptiveStore();
      const index = store.notifications.findIndex((row) => row.id === notification.id);
      const notifications = [...store.notifications];
      if (index >= 0) notifications[index] = notification; else notifications.push(notification);
      await this.saveAdaptiveStore({ ...store, notifications: notifications.slice(-1000) });
    });
  }

  async getTrainingProgramStore(): Promise<TrainingProgramStore> {
    const row = await this.db.meta.get('nivne-training-programs-v1');
    return trainingProgramStoreSchema.parse(row?.value ?? { format: 'nivne-training-programs', schemaVersion: 1, programs: [], assignments: [], adjustments: [], activeProgramId: null });
  }

  async saveTrainingProgramStore(store: TrainingProgramStore): Promise<void> {
    const validated = trainingProgramStoreSchema.parse(store);
    await this.db.meta.put({ key: 'nivne-training-programs-v1', value: validated });
  }

  // TP-06 persistence invariants enforced transactionally:
  // - exactly one active program in ACTUAL STATES (activation atomically archives the previous active)
  // - currentVersion must reference an existing version
  // - historical versions are immutable: any pre-existing version must be byte-identical
  // - optimistic stale-tab rejection via expectedUpdatedAt
  async saveTrainingProgram(program: TrainingProgram, expectedUpdatedAt?: string): Promise<void> {
    await inTransaction(this.db, [this.db.meta], async () => {
      const store = await this.getTrainingProgramStore();
      const index = store.programs.findIndex((row) => row.id === program.id);
      const existing = index >= 0 ? store.programs[index] : undefined;
      if (existing && expectedUpdatedAt !== undefined && existing.updatedAt !== expectedUpdatedAt) {
        throw new RepositoryError('stale-program-revision', 'the program changed since it was loaded; refresh and retry — no partial write occurred');
      }
      program = trainingProgramSchema.parse(program);
      if (!program.versions.some((row) => row.version === program.currentVersion)) {
        throw new RepositoryError('invalid-current-version', 'currentVersion does not reference an existing program version');
      }
      if (existing) {
        for (const priorVersion of existing.versions) {
          const incoming = program.versions.find((row) => row.version === priorVersion.version);
          if (!incoming) throw new RepositoryError('immutable-version-removed', `version ${priorVersion.version} was removed — historical versions are immutable`);
          if (JSON.stringify(incoming) !== JSON.stringify(priorVersion)) {
            throw new RepositoryError('immutable-version-modified', `version ${priorVersion.version} content changed — historical versions are immutable`);
          }
        }
      }
      const programs = store.programs.map((row) => {
        if (row.id === program.id) return program;
        // Atomic deactivation: exactly one active program in actual states.
        if (program.state === 'active' && row.state === 'active') return { ...row, state: 'archived' as const, updatedAt: this.now() };
        return row;
      });
      if (index < 0) programs.push(program);
      const activeProgramId = programs.find((row) => row.state === 'active')?.id ?? null;
      await this.saveTrainingProgramStore({ ...store, programs, activeProgramId });
    });
  }

  async saveProgramAssignment(assignment: ProgramAssignment): Promise<void> {
    await inTransaction(this.db, [this.db.meta], async () => {
      const store = await this.getTrainingProgramStore();
      // Valid associations only: program, version and training day must exist.
      const program = store.programs.find((row) => row.id === assignment.programId);
      if (!program) throw new RepositoryError('assignment-program-missing', 'program not found for assignment');
      const version = program.versions.find((row) => row.version === assignment.programVersion);
      if (!version) throw new RepositoryError('assignment-version-missing', `program version ${assignment.programVersion} not found — refusing to invent associations`);
      if (assignment.trainingDayId !== null && !version.trainingDays.some((row) => row.id === assignment.trainingDayId)) {
        throw new RepositoryError('assignment-day-missing', 'training day not found in the recorded program version');
      }
      // Idempotency: an assignment for the same session is an update, never a duplicate.
      const duplicate = store.assignments.find((row) => row.id !== assignment.id && row.canonicalSessionId !== null && row.canonicalSessionId === assignment.canonicalSessionId && assignment.canonicalSessionId !== null);
      if (duplicate) throw new RepositoryError('assignment-duplicate-session', 'an assignment already exists for this session');
      const index = store.assignments.findIndex((row) => row.id === assignment.id);
      const assignments = [...store.assignments];
      if (index >= 0) assignments[index] = assignment; else assignments.push(assignment);
      await this.saveTrainingProgramStore({ ...store, assignments });
    });
  }

  async saveTemporaryAdjustment(adjustment: TemporaryTrainingAdjustment): Promise<void> {
    await inTransaction(this.db, [this.db.meta], async () => {
      const store = await this.getTrainingProgramStore();
      const index = store.adjustments.findIndex((row) => row.id === adjustment.id);
      const adjustments = [...store.adjustments];
      if (index >= 0) adjustments[index] = adjustment; else adjustments.push(adjustment);
      await this.saveTrainingProgramStore({ ...store, adjustments });
    });
  }

  async migrateLegacyWorkoutsToCanonical(): Promise<{ migrated: number; alreadyMigrated: boolean }> {
    return inTransaction(this.db,[this.db.meta],async()=>{
      const legacy = await this.readLegacyWorkouts();
      const priorStore=await this.readCanonicalStore();
      if(!(await this.db.meta.get('nivne-canonical-migration-backup-v1')))await this.db.meta.put({key:'nivne-canonical-migration-backup-v1',value:{legacy,canonical:priorStore,createdAt:this.now()}});
      const priorMarker=(await this.db.meta.get('nivne-canonical-migration-v1'))?.value as {legacyHashes?:Record<string,string>}|undefined;
      const hashes:Record<string,string>={...(priorMarker?.legacyHashes??{})};
      const sessions=priorStore.sessions.slice();
      let migrated=0;
      for(const row of legacy){
        const converted=canonicalFromLegacyWorkout(row,this.timezone);
        const rowHash=stableJson(row);
        const index=sessions.findIndex(session=>session.id===converted.id||session.legacySourceId===row.id);
        if(index<0){sessions.push(converted);migrated+=1;hashes[row.id]=rowHash;continue;}
        const existing=sessions[index];
        if(!existing)continue;
        const unchanged=hashes[row.id]===rowHash||stableJson(existing)===stableJson({...converted,revision:existing.revision,createdAt:existing.createdAt,updatedAt:existing.updatedAt});
        if(!unchanged&&existing.revision===0){sessions[index]={...converted,createdAt:existing.createdAt,updatedAt:existing.updatedAt};migrated+=1;}
        hashes[row.id]=rowHash;
      }
      const store = canonicalWorkoutStoreSchema.parse({ format:'nivne-canonical-workouts', schemaVersion:1, sessions });
      await this.db.meta.put({ key:'nivne-canonical-workouts-v1', value:store });
      await this.db.meta.put({ key:'nivne-canonical-migration-v1', value:{ schemaVersion:1, migratedAt:this.now(), sourceKey:'workouts-v1', migratedCount:sessions.length, incremental:true, legacyHashes:hashes } });
      return { migrated, alreadyMigrated: migrated===0 };
    });
  }


  async rollbackCanonicalMigration(): Promise<boolean> {
    return inTransaction(this.db,[this.db.meta],async()=>{
      const backup=await this.db.meta.get('nivne-canonical-migration-backup-v1');
      if(!backup)return false;
      const value=backup.value as {legacy:WorkoutSession[];canonical:CanonicalWorkoutStore};
      await this.db.meta.put({key:'workouts-v1',value:workoutsSchema.parse(value.legacy)});
      await this.db.meta.put({key:'nivne-canonical-workouts-v1',value:canonicalWorkoutStoreSchema.parse(value.canonical)});
      await this.db.meta.delete('nivne-canonical-migration-v1');
      return true;
    });
  }

  async listCanonicalWorkouts(options: { includeArchive?: boolean } = {}): Promise<CanonicalWorkoutSession[]> {
    await this.migrateLegacyWorkoutsToCanonical();
    const store = await this.readCanonicalStore();
    const native = store.sessions;
    if (!options.includeArchive) return native;
    const archive = await this.getHistoryArchive();
    return [...native, ...(archive?.sessions.map((session) => canonicalFromArchiveSession(session, this.timezone)) ?? [])]
      .sort((a,b)=>a.localDate.localeCompare(b.localDate)||a.startedAt?.localeCompare(b.startedAt ?? '') || a.id.localeCompare(b.id));
  }

  async getCanonicalWorkout(id: string): Promise<CanonicalWorkoutSession | null> {
    const store = await this.readCanonicalStore();
    return store.sessions.find((session) => session.id === id) ?? null;
  }

  async createCanonicalWorkout(input: Omit<CanonicalWorkoutSession,'schemaVersion'|'id'|'revision'|'createdAt'|'updatedAt'> & { id?: string }): Promise<CanonicalWorkoutSession> {
    const now = this.now();
    const session = canonicalWorkoutSessionSchema.parse(repairCanonicalWorkoutInvariants(repairCanonicalBarMassInvariantDeep({ ...input, schemaVersion:1, id:input.id ?? newUuid(), revision:0, createdAt:now, updatedAt:now })));
    await inTransaction(this.db,[this.db.meta],async()=>{
      await this.migrateLegacyWorkoutsToCanonical();
      const store = await this.readCanonicalStore();
      if (store.sessions.some((row) => row.id === session.id)) throw new RepositoryError('duplicate-workout-id', 'workout id already exists');
      await this.db.meta.put({ key:'nivne-canonical-workouts-v1', value:{ ...store, sessions:[...store.sessions, session] } });
      await this.queueOutbox({ entityType:'canonicalWorkout', entityId:session.id, operation:'create', baseVersion:0, schemaVersion:1, payloadJson:JSON.stringify(session) });
    });
    return session;
  }

  async saveCanonicalWorkout(session: CanonicalWorkoutSession, expectedRevision: number): Promise<CanonicalWorkoutSession> {
    return inTransaction(this.db,[this.db.meta],async()=>{
      await this.migrateLegacyWorkoutsToCanonical();
      const store = await this.readCanonicalStore();
      const index = store.sessions.findIndex((row) => row.id === session.id);
      if (index < 0) throw new RepositoryError('workout-not-found', 'canonical workout not found');
      const existing = store.sessions[index];
      if (!existing) throw new RepositoryError('workout-not-found', 'canonical workout not found');
      if (existing.revision !== expectedRevision) throw new RepositoryError('stale-workout-revision', `expected revision ${expectedRevision}, current revision ${existing.revision}`);
      const next = canonicalWorkoutSessionSchema.parse(repairCanonicalWorkoutInvariants(repairCanonicalBarMassInvariantDeep({ ...session, revision: existing.revision + 1, createdAt: existing.createdAt, updatedAt: this.now() })));
      const sessions = store.sessions.slice();
      sessions[index] = next;
      await this.db.meta.put({ key:'nivne-canonical-workouts-v1', value:{ ...store, sessions } });
      await this.queueOutbox({ entityType:'canonicalWorkout', entityId:next.id, operation:'update', baseVersion:existing.revision, schemaVersion:1, payloadJson:JSON.stringify(next) });
      return next;
    });
  }

  async getLiveState(): Promise<LiveState | null> {
    const row = await this.db.meta.get('nivne-live-state-v1');
    return row?.value ? liveStateSchema.parse(repairCanonicalBarMassInvariantDeep(row.value)) : null;
  }

  async saveLiveState(state: LiveState): Promise<void> {
    await this.db.meta.put({ key:'nivne-live-state-v1', value:liveStateSchema.parse(state) });
  }

  async saveCanonicalWorkoutAndLiveState(session: CanonicalWorkoutSession, expectedRevision: number, liveState: LiveState): Promise<CanonicalWorkoutSession> {
    return inTransaction(this.db,[this.db.meta],async()=>{
      await this.migrateLegacyWorkoutsToCanonical();
      const store = await this.readCanonicalStore();
      const index = store.sessions.findIndex((row) => row.id === session.id);
      if (index < 0) throw new RepositoryError('workout-not-found', 'canonical workout not found');
      const existing = store.sessions[index];
      if (!existing) throw new RepositoryError('workout-not-found', 'canonical workout not found');
      if (existing.revision !== expectedRevision) throw new RepositoryError('stale-workout-revision', `expected revision ${expectedRevision}, current revision ${existing.revision}`);
      const next = canonicalWorkoutSessionSchema.parse(repairCanonicalWorkoutInvariants(repairCanonicalBarMassInvariantDeep({ ...session, revision: existing.revision + 1, createdAt: existing.createdAt, updatedAt: this.now() })));
      const sessions = store.sessions.slice();
      sessions[index] = next;
      await this.db.meta.put({ key:'nivne-canonical-workouts-v1', value:{ ...store, sessions } });
      await this.db.meta.put({ key:'nivne-live-state-v1', value:liveStateSchema.parse({ ...liveState, updatedAt:this.now() }) });
      return next;
    });
  }

  // TP-03/04: workout completion and assignment completion persist atomically in one
  // transaction. If the workout write fails (revision conflict, validation), the
  // assignment is never marked completed — no torn state.
  async completeCanonicalWorkoutWithAssignment(
    session: CanonicalWorkoutSession,
    expectedRevision: number,
    liveState: LiveState,
    assignmentUpdate: ProgramAssignment | null
  ): Promise<CanonicalWorkoutSession> {
    return inTransaction(this.db, [this.db.meta], async () => {
      await this.migrateLegacyWorkoutsToCanonical();
      const store = await this.readCanonicalStore();
      const index = store.sessions.findIndex((row) => row.id === session.id);
      if (index < 0) throw new RepositoryError('workout-not-found', 'canonical workout not found');
      const existing = store.sessions[index];
      if (!existing) throw new RepositoryError('workout-not-found', 'canonical workout not found');
      if (existing.revision !== expectedRevision) throw new RepositoryError('stale-workout-revision', `expected revision ${expectedRevision}, current revision ${existing.revision}`);
      const next = canonicalWorkoutSessionSchema.parse(repairCanonicalWorkoutInvariants(repairCanonicalBarMassInvariantDeep({ ...session, revision: existing.revision + 1, createdAt: existing.createdAt, updatedAt: this.now() })));
      const sessions = store.sessions.slice();
      sessions[index] = next;
      await this.db.meta.put({ key: 'nivne-canonical-workouts-v1', value: { ...store, sessions } });
      await this.db.meta.put({ key: 'nivne-live-state-v1', value: liveStateSchema.parse({ ...liveState, updatedAt: this.now() }) });
      if (assignmentUpdate) {
        const programStore = await this.getTrainingProgramStore();
        const existingAssignment = programStore.assignments.find((row) => row.id === assignmentUpdate.id);
        if (!existingAssignment) throw new RepositoryError('assignment-not-found', 'program assignment not found — refusing to invent associations');
        if (existingAssignment.canonicalSessionId !== session.id) throw new RepositoryError('assignment-session-mismatch', 'assignment does not belong to this session');
        const assignments = programStore.assignments.map((row) => row.id === assignmentUpdate.id ? assignmentUpdate : row);
        await this.db.meta.put({ key: 'nivne-training-programs-v1', value: trainingProgramStoreSchema.parse({ ...programStore, assignments }) });
      }
      return next;
    });
  }

  // F-03: atomic deload confirmation — plan, overlay and lifecycle evidence commit
  // together or not at all. Idempotent by plan id: re-confirming the same decision is a no-op.
  async confirmDeloadAtomically(
    plan: DeloadPlan,
    adjustment: TemporaryTrainingAdjustment | null
  ): Promise<{ idempotent: boolean }> {
    return inTransaction(this.db, [this.db.meta], async () => {
      const adaptiveStore = await this.getAdaptiveStore();
      if (adaptiveStore.deloadPlans.some((row) => row.id === plan.id)) return { idempotent: true };
      const validatedPlan = deloadPlanSchema.parse(plan);
      const programStore = await this.getTrainingProgramStore();
      if (adjustment) {
        const validatedAdjustment = temporaryTrainingAdjustmentSchema.parse(adjustment);
        const program = programStore.programs.find((row) => row.id === validatedAdjustment.programId);
        if (!program) throw new RepositoryError('deload-program-missing', 'deload overlay references a missing program');
        if (program.currentVersion !== validatedAdjustment.sourceProgramVersion && !program.versions.some((row) => row.version === validatedAdjustment.sourceProgramVersion)) {
          throw new RepositoryError('deload-version-missing', 'deload overlay references a program version that does not exist');
        }
        const nextStore = trainingProgramStoreSchema.parse({ ...programStore, adjustments: [...programStore.adjustments, validatedAdjustment] });
        await this.db.meta.put({ key: 'nivne-training-programs-v1', value: nextStore });
      }
      const nextAdaptive = adaptiveStoreSchema.parse({ ...adaptiveStore, deloadPlans: [...adaptiveStore.deloadPlans, validatedPlan] });
      await this.db.meta.put({ key: 'nivne-adaptive-store-v1', value: nextAdaptive });
      return { idempotent: false };
    });
  }

  async exportBundle(): Promise<ExportBundle> {
    await this.migrateLegacyWorkoutsToCanonical();
    // Transactionally consistent snapshot: every table is read inside one Dexie
    // read transaction so a concurrent write cannot produce a torn backup.
    const snapshotTables = [this.db.profiles, this.db.goals, this.db.nutritionPlans, this.db.foodVersions, this.db.foodEntries, this.db.diaryDays, this.db.measurements, this.db.dailyCheckins, this.db.mealTemplates, this.db.workoutTemplates, this.db.recipes, this.db.coachReviews, this.db.meta];
    const [profile, goal, nutritionPlans, foodVersions, foodEntries, diaryDays, measurements, dailyCheckins, mealTemplates, workoutTemplates, recipes, coachReviews, workouts, historyArchive, localIdentity, canonicalWorkouts, liveState, adaptiveStore, trainingProgramStore] = await inTransaction(this.db, snapshotTables, () => Promise.all([
      this.getProfile(),
      this.getCurrentGoal(),
      this.db.nutritionPlans.toArray(),
      this.db.foodVersions.toArray(),
      this.db.foodEntries.toArray(),
      this.db.diaryDays.toArray(),
      this.db.measurements.toArray(),
      this.db.dailyCheckins.toArray(),
      this.db.mealTemplates.toArray(),
      this.db.workoutTemplates.toArray(),
      this.db.recipes.toArray(),
      this.db.coachReviews.toArray(),
      this.listWorkouts(),
      this.getHistoryArchive(),
      this.getLocalIdentity(),
      this.readCanonicalStore(),
      this.getLiveState(),
      this.getAdaptiveStore(),
      this.getTrainingProgramStore()
    ]));
    const referencedFoodIds = new Set<string>();
    for (const entry of foodEntries) if (entry.foodVersionId) referencedFoodIds.add(entry.foodVersionId);
    for (const template of mealTemplates) for (const item of template.items) if (item.foodVersionId) referencedFoodIds.add(item.foodVersionId);
    for (const recipe of recipes) for (const item of recipe.ingredients) if (item.foodVersionId) referencedFoodIds.add(item.foodVersionId);
    const reproducibleProviders = new Set(['usda-fdc']);
    const portableFoodVersions = foodVersions.filter((food) => !reproducibleProviders.has(food.source.provider) || referencedFoodIds.has(food.id));
    const catalogPackages = [];
    for (const provider of reproducibleProviders) {
      const active = (await this.db.meta.get(`catalog-active-${provider}`))?.value as Record<string,unknown>|undefined;
      if (active?.status === 'active' && typeof active.packageId === 'string' && typeof active.packageHash === 'string') {
        catalogPackages.push({
          provider,
          packageId: active.packageId,
          packageHash: active.packageHash,
          ...(typeof active.normalizedSha256 === 'string' ? { normalizedSha256: active.normalizedSha256 } : {}),
          ...(typeof active.gzipSha256 === 'string' ? { gzipSha256: active.gzipSha256 } : {}),
          ...(typeof active.manifestSha256 === 'string' ? { manifestSha256: active.manifestSha256 } : {}),
          sourceVersions: Array.isArray(active.sourceVersions) ? active.sourceVersions.filter((value): value is string => typeof value === 'string') : [],
          restoration: 'reinstall-verified-package' as const
        });
      }
    }
    const bundle: ExportBundle = {
      format: 'form-export',
      schemaVersion: 2,
      exportedAt: this.now(),
      profile,
      goal,
      nutritionPlans,
      foodVersions: portableFoodVersions,
      foodEntries,
      diaryDays,
      measurements,
      dailyCheckins,
      mealTemplates,
      workoutTemplates,
      recipes,
      coachReviews,
      workouts,
      historyArchive,
      localIdentity,
      canonicalWorkouts,
      liveState,
      catalogPackages,
      adaptiveStore,
      trainingProgramStore
    };
    return exportBundleSchema.parse(bundle);
  }

  async previewImport(text: string): Promise<ImportPreview> {
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > 20 * 1024 * 1024) return { valid: false, errors: ['file exceeds 20MB limit'], counts: {}, duplicates: {}, bytes };
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { valid: false, errors: ['invalid JSON'], counts: {}, duplicates: {}, bytes };
    }
    const result = exportBundleSchema.safeParse(parsed);
    if (!result.success) return { valid: false, errors: result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`), counts: {}, duplicates: {}, bytes };
    const bundle = result.data;
    const counts: Record<string, number> = {
      nutritionPlans: bundle.nutritionPlans.length,
      foodVersions: bundle.foodVersions.length,
      foodEntries: bundle.foodEntries.length,
      diaryDays: bundle.diaryDays.length,
      measurements: bundle.measurements.length,
      dailyCheckins: bundle.dailyCheckins.length,
      mealTemplates: bundle.mealTemplates.length,
      recipes: bundle.recipes.length,
      coachReviews: bundle.coachReviews.length,
      workouts: bundle.workouts?.length ?? 0,
      historyArchive: bundle.historyArchive?.sessions.length ?? 0,
      localIdentity: bundle.localIdentity ? 1 : 0,
      canonicalWorkouts: bundle.canonicalWorkouts?.sessions.length ?? 0,
      liveState: bundle.liveState ? 1 : 0
    };
    const duplicates: Record<string, number> = {};
    const checks: Array<[string, string[]]> = [
      ['nutritionPlans', bundle.nutritionPlans.map((row) => row.id)],
      ['foodVersions', bundle.foodVersions.map((row) => row.id)],
      ['foodEntries', bundle.foodEntries.map((row) => row.id)],
      ['diaryDays', bundle.diaryDays.map((row) => row.id)],
      ['measurements', bundle.measurements.map((row) => row.id)],
      ['dailyCheckins', bundle.dailyCheckins.map((row) => row.id)],
      ['mealTemplates', bundle.mealTemplates.map((row) => row.id)],
      ['workoutTemplates', (bundle.workoutTemplates ?? []).map((row) => row.id)],
      ['recipes', bundle.recipes.map((row) => row.id)],
      ['coachReviews', bundle.coachReviews.map((row) => row.id)]
    ];
    for (const [tableName, ids] of checks) {
      const table = this.db.table(tableName);
      const existing = await table.bulkGet(ids);
      duplicates[tableName] = existing.filter(Boolean).length;
    }
    const workoutIds = new Set((await this.listWorkouts()).map(s=>s.id));
    duplicates.workouts = bundle.workouts?.filter(s=>workoutIds.has(s.id)).length ?? 0;
    return { valid: true, errors: [], counts, duplicates, bytes };
  }

  // Invariant: status "active" with a valid fingerprint implies every mapped immutable row
  // physically exists. A replace-all import can remove unreferenced catalog rows while the
  // catalog metadata keys survive in the meta table, so reconcile atomically in the same
  // transaction: incomplete catalogs become degraded (never silently "active"), and stale
  // rollback snapshots whose rows may no longer exist are discarded.
  private async reconcileCatalogMetadataAfterReplaceImport(): Promise<void> {
    const rows = await this.db.meta.where('key').startsWith('catalog-active-').toArray();
    for (const row of rows) {
      if (row.key.startsWith('catalog-active-version-')) continue;
      const active = row.value as Record<string,unknown>|undefined;
      if (!active || active.status !== 'active') continue;
      const provider = typeof active.provider === 'string' ? active.provider : row.key.slice('catalog-active-'.length);
      const mapping = ((await this.db.meta.get(`catalog-active-version-${provider}`))?.value ?? {}) as Record<string,string>;
      const ids = Object.values(mapping);
      if (!ids.length) continue;
      const existing = await this.db.foodVersions.bulkGet(ids);
      const missing = existing.reduce((count, value) => count + (value === undefined ? 1 : 0), 0);
      if (missing > 0) {
        await this.db.meta.put({ key: row.key, value: { ...active, status: 'degraded', degradedAt: this.now(), missingRows: missing, degradationCause: 'replace-all-import' } });
        await this.db.meta.delete(`catalog-rollback-${provider}-v1`);
      }
    }
  }

  async importBundle(text: string, mode: 'merge-skip-duplicates' | 'replace-all'): Promise<{ backup: ExportBundle; counts: Record<string, number> }> {
    const preview = await this.previewImport(text);
    if (!preview.valid) throw new RepositoryError('invalid-import', preview.errors.join('; '));
    const bundle = exportBundleSchema.parse(repairCanonicalBarMassInvariantDeep(JSON.parse(text)));
    const backup = await this.exportBundle();
    const tables = allEntityTables.map((name) => this.db.table(name));
    await inTransaction(this.db, [...tables, this.db.meta], async () => {
      await this.db.meta.put({ key: 'last-pre-import-backup', value: backup });
      if (mode === 'replace-all') {
        for (const table of tables) await table.clear();
      }
      const putRows = async (tableName: string, rows: Array<{ id: string }>) => {
        const table = this.db.table(tableName);
        if (mode === 'replace-all') {
          await table.bulkPut(rows);
        } else {
          const existing = await table.bulkGet(rows.map((row) => row.id));
          const missing = rows.filter((_, index) => existing[index] === undefined);
          await table.bulkPut(missing);
        }
      };
      if (bundle.profile) await putRows('profiles', [bundle.profile]);
      if (bundle.goal) await putRows('goals', [bundle.goal]);
      await putRows('nutritionPlans', bundle.nutritionPlans);
      await putRows('foodVersions', bundle.foodVersions);
      await putRows('foodEntries', bundle.foodEntries);
      await putRows('diaryDays', bundle.diaryDays);
      await putRows('measurements', bundle.measurements);
      await putRows('dailyCheckins', bundle.dailyCheckins);
      await putRows('mealTemplates', bundle.mealTemplates);
      if(bundle.workoutTemplates!==undefined)await putRows('workoutTemplates', bundle.workoutTemplates);
      await putRows('recipes', bundle.recipes);
      await putRows('coachReviews', bundle.coachReviews);
      // Missing fields in older backups preserve independently recorded local data.
      if(bundle.historyArchive!==undefined&&(mode==='replace-all'||!(await this.getHistoryArchive())))await this.db.meta.put({key:'nivne-history-v1',value:bundle.historyArchive});
      if(bundle.localIdentity!==undefined&&(mode==='replace-all'||!(await this.getLocalIdentity())))await this.db.meta.put({key:'nivne-identity-v1',value:bundle.localIdentity});
      if(bundle.canonicalWorkouts!==undefined){
        if(mode==='replace-all')await this.db.meta.put({key:'nivne-canonical-workouts-v1',value:bundle.canonicalWorkouts});
        else{
          const existing=await this.readCanonicalStore();
          const ids=new Set(existing.sessions.map(session=>session.id));
          await this.db.meta.put({key:'nivne-canonical-workouts-v1',value:canonicalWorkoutStoreSchema.parse({...existing,sessions:[...existing.sessions,...bundle.canonicalWorkouts.sessions.filter(session=>!ids.has(session.id))]})});
        }
      }
      if(bundle.liveState&&(mode==='replace-all'||!(await this.getLiveState())))await this.db.meta.put({key:'nivne-live-state-v1',value:bundle.liveState});
      if(bundle.adaptiveStore!==undefined&&(mode==='replace-all'||(await this.getAdaptiveStore()).deloadPlans.length===0))await this.db.meta.put({key:'nivne-adaptive-store-v1',value:adaptiveStoreSchema.parse(bundle.adaptiveStore)});
      if(bundle.trainingProgramStore!==undefined&&(mode==='replace-all'||(await this.getTrainingProgramStore()).programs.length===0)){
        const incomingStore=trainingProgramStoreSchema.parse(bundle.trainingProgramStore);
        // TP-06: backup import validates program invariants — corrupt backups are rejected
        // atomically rather than restored into a broken state.
        const activePrograms=incomingStore.programs.filter((row)=>row.state==='active');
        if(activePrograms.length>1)throw new RepositoryError('invalid-backup-multiple-active-programs','backup contains multiple active programs');
        for(const incomingProgram of incomingStore.programs){
          if(!incomingProgram.versions.some((row)=>row.version===incomingProgram.currentVersion))throw new RepositoryError('invalid-backup-version-reference',`program ${incomingProgram.id} currentVersion has no matching version snapshot`);
        }
        for(const incomingAssignment of incomingStore.assignments){
          const owner=incomingStore.programs.find((row)=>row.id===incomingAssignment.programId);
          const ownerVersion=owner?.versions.find((row)=>row.version===incomingAssignment.programVersion);
          if(!ownerVersion)throw new RepositoryError('invalid-backup-association','backup assignment references a missing program or version');
          if(incomingAssignment.trainingDayId!==null&&!ownerVersion.trainingDays.some((row)=>row.id===incomingAssignment.trainingDayId))throw new RepositoryError('invalid-backup-association','backup assignment references a missing training day');
        }
        const reconciledActiveId=activePrograms[0]?.id??null;
        await this.db.meta.put({key:'nivne-training-programs-v1',value:{...incomingStore,activeProgramId:reconciledActiveId}});
      }
      if(bundle.historyArchive!==undefined&&mode==='replace-all')await this.db.meta.delete('nivne-history-undo-v1');
      // Older nutrition-only backups do not erase independently recorded workouts.
      if (bundle.workouts !== undefined) {
        if (mode === 'replace-all') await this.db.meta.put({key:'workouts-v1',value:bundle.workouts});
        else {
          const rows = await this.readLegacyWorkouts();
          const ids = new Set(rows.map(s=>s.id));
          await this.db.meta.put({key:'workouts-v1',value:workoutsSchema.parse([...rows,...bundle.workouts.filter(s=>!ids.has(s.id))])});
        }
      }
      if (mode === 'replace-all') await this.reconcileCatalogMetadataAfterReplaceImport();
    });
    this.invalidateCatalogCache();
    return { backup, counts: preview.counts };
  }

  async previewLegacyImport(text: string): Promise<{ report: import('./legacyMigration').LegacyMigrationResult['report']; valid: boolean; errors: string[] }> {
    try {
      const { buildLegacyMigration, parseLegacyJson } = await import('./legacyMigration');
      const migration = buildLegacyMigration(parseLegacyJson(text));
      return { report: migration.report, valid: true, errors: [] };
    } catch (error) {
      return {
        report: { days: 0, entries: 0, customFoods: 0, measurements: 0, checkins: 0, skippedEmptyCompletionMarkers: 0, warnings: [], dateRange: null },
        valid: false,
        errors: [error instanceof Error ? error.message : 'Unknown legacy import error']
      };
    }
  }

  async importLegacy(text: string, mode: 'merge-skip-duplicates' | 'replace-all'): Promise<{ report: import('./legacyMigration').LegacyMigrationResult['report']; backup: ExportBundle }> {
    const { buildLegacyMigration, parseLegacyJson } = await import('./legacyMigration');
    const migration = buildLegacyMigration(parseLegacyJson(text));
    const result = await this.importBundle(JSON.stringify(migration.bundle), mode);
    return { report: migration.report, backup: result.backup };
  }

  async getLastPreImportBackup(): Promise<ExportBundle | null> {
    const row = await this.db.meta.get('last-pre-import-backup');
    const result = exportBundleSchema.safeParse(row?.value);
    return result.success ? result.data : null;
  }


  async ensureSyncAccountBinding(accountId: string): Promise<{accountId:string;generation:string}> {
    if(!/^[0-9a-fA-F-]{36}$/.test(accountId))throw new RepositoryError('invalid-account','Sync account identity is invalid');
    return inTransaction(this.db,[this.db.meta],async()=>{
      const accountKey='nivne-sync-owner-account-v1',generationKey='nivne-sync-owner-generation-v1';
      const existing=await this.db.meta.get(accountKey);
      if(existing&&existing.value!==accountId)throw new RepositoryError('account-switch-requires-explicit-reset','Local data is bound to a different sync account; no data was mixed');
      if(!existing)await this.db.meta.put({key:accountKey,value:accountId});
      const generationRow=await this.db.meta.get(generationKey);
      if(typeof generationRow?.value==='string'&&generationRow.value.length>=8)return{accountId,generation:generationRow.value};
      const generation=newUuid();
      await this.db.meta.put({key:generationKey,value:generation});
      return{accountId,generation};
    });
  }

  private async assertSyncAccountBinding(binding:{accountId:string;generation:string}|undefined,accountId:string):Promise<void>{
    if(!binding)return;
    const account=(await this.db.meta.get('nivne-sync-owner-account-v1'))?.value;
    const generation=(await this.db.meta.get('nivne-sync-owner-generation-v1'))?.value;
    if(account!==binding.accountId||account!==accountId)throw new RepositoryError('account-switch-requires-explicit-reset','Local data is bound to a different sync account; no data was mixed');
    if(generation!==binding.generation)throw new RepositoryError('sync-generation-changed','Sync account generation changed during synchronization; acknowledgement was discarded');
  }

  private async serverRevision(entityType:string,entityId:string):Promise<number>{
    const acknowledged=await this.db.meta.get(`nivne-sync-ack-version-${entityType}:${entityId}`);
    const row=await this.db.meta.get(`nivne-sync-server-version-${entityType}:${entityId}`);
    if(typeof acknowledged?.value==='number'&&Number.isSafeInteger(acknowledged.value)&&acknowledged.value>0)return acknowledged.value;
    return typeof row?.value==='number'&&Number.isSafeInteger(row.value)&&row.value>0?row.value:0;
  }

  async getSyncCursor(accountId: string): Promise<string> {
    const row=await this.db.meta.get(`nivne-sync-pull-cursor-${accountId}`);
    return typeof row?.value==='string'&&/^\d+$/.test(row.value)?row.value:'0';
  }

  async resetSyncAccountIsolation(): Promise<void> {
    const tables=[...allEntityTables.map((name)=>this.db.table(name)),this.db.outbox,this.db.meta];
    await inTransaction(this.db,tables,async()=>{
      let rows=await this.db.outbox.count();
      for(const table of allEntityTables.map((name)=>this.db.table(name)))rows+=await table.count();
      const canonical=await this.db.meta.get('nivne-canonical-workouts-v1');
      const live=await this.db.meta.get('nivne-live-state-v1');
      if(rows>0||canonical||live)throw new RepositoryError('reset-requires-empty-local-data','Sync account binding cannot be reset while local data or pending operations exist');
      const keys=(await this.db.meta.toArray()).map((row)=>row.key).filter((key)=>key.startsWith('nivne-sync-'));
      for(const key of keys)await this.db.meta.delete(key);
    });
  }

  async listPendingSyncOperations(binding?:{accountId:string;generation:string}): Promise<OutboxOperation[]> {
    if(binding)await this.assertSyncAccountBinding(binding,binding.accountId);
    return (await this.db.outbox.orderBy('localSequence').toArray()).filter((row) => row.sentAt === null).sort((a, b) => a.localSequence - b.localSequence);
  }

  async markSyncOperationSent(mutationId: string, binding:{accountId:string;generation:string}, acknowledgement:{action:string;remoteVersion:number|null}): Promise<void> {
    if(!['applied','no-op','duplicate'].includes(acknowledgement.action))throw new RepositoryError('invalid-sync-acknowledgement','Only applied, duplicate or no-op receipts may acknowledge a mutation');
    if(!Number.isSafeInteger(acknowledgement.remoteVersion)||(acknowledgement.remoteVersion??0)<1)throw new RepositoryError('invalid-sync-acknowledgement','Synchronization receipt did not include a positive server revision');
    await inTransaction(this.db, [this.db.outbox,this.db.meta], async () => {
      await this.assertSyncAccountBinding(binding,binding.accountId);
      const row = await this.db.outbox.get(mutationId);
      if(!row||row.sentAt!==null)throw new RepositoryError('sync-acknowledgement-mismatch','Synchronization receipt does not match a pending local mutation');
      await this.db.outbox.put({ ...row, sentAt: this.now() });
      const ackKey=`nivne-sync-ack-version-${row.entityType}:${row.entityId}`;
      const knownAck=(await this.db.meta.get(ackKey))?.value;
      if(typeof knownAck==='number'&&knownAck>(acknowledgement.remoteVersion??0))throw new RepositoryError('stale-sync-acknowledgement','Synchronization receipt is older than the acknowledged server revision');
      await this.db.meta.put({key:ackKey,value:acknowledgement.remoteVersion});
      const next=(await this.db.outbox.toArray()).filter((item)=>item.sentAt===null&&item.entityType===row.entityType&&item.entityId===row.entityId).sort((a,b)=>a.localSequence-b.localSequence)[0];
      if(next)await this.db.outbox.put({...next,baseVersion:acknowledgement.remoteVersion??next.baseVersion});
    });
  }

  async listSyncConflicts(): Promise<Array<Record<string, unknown>>> {
    const rows=(await this.db.meta.get('nivne-sync-local-conflicts-v1'))?.value;
    return Array.isArray(rows)?rows.filter((row):row is Record<string,unknown>=>Boolean(row&&typeof row==='object'&&!Array.isArray(row)&&(row as {resolvedAt?:unknown}).resolvedAt===undefined)):[];
  }

  private validatePulledRows(rows: Array<{entity_type:string;entity_id:string;version:number;schema_version:number;payload:unknown;deleted_at:string|null;change_sequence:number}>): Array<{entity_type:string;entity_id:string;version:number;schema_version:number;payload:unknown;deleted_at:string|null;change_sequence:number}> {
    const allowed=new Set(['profile','goal','nutritionPlan','foodVersion','foodEntry','diaryDay','measurement','dailyCheckin','mealTemplate','workoutTemplate','recipe','coachReview','canonicalWorkout','liveState']);
    const invalid=rows.some((row)=>
      typeof row?.entity_type!=='string'||!allowed.has(row.entity_type)||
      typeof row.entity_id!=='string'||row.entity_id.length<1||row.entity_id.length>120||
      !Number.isSafeInteger(row.version)||row.version<1||
      row.schema_version!==1||
      !Number.isSafeInteger(row.change_sequence)||row.change_sequence<0||
      (row.deleted_at!==null&&(typeof row.deleted_at!=='string'||Number.isNaN(Date.parse(row.deleted_at))))||
      row.payload===undefined
    );
    if(invalid)throw new RepositoryError('invalid-sync-page','Pulled sync rows are malformed');
    return [...rows].sort((a,b)=>a.change_sequence-b.change_sequence);
  }

  private async applyPulledRowsInTransaction(rows: Array<{entity_type:string;entity_id:string;version:number;schema_version:number;payload:unknown;deleted_at:string|null;change_sequence:number}>, accountId:string, options:{advanceCursor:boolean;binding?:{accountId:string;generation:string}|undefined;forceApply?:boolean}): Promise<{applied:number;conflicts:number;cursor:string}> {
    const ordered=this.validatePulledRows(rows);
    const accountKey='nivne-sync-owner-account-v1',generationKey='nivne-sync-owner-generation-v1';
    const existingAccount=await this.db.meta.get(accountKey);
    if(existingAccount&&existingAccount.value!==accountId)throw new RepositoryError('account-switch-requires-explicit-reset','Pulled data belongs to a different account; local data was not mixed');
    if(!existingAccount)await this.db.meta.put({key:accountKey,value:accountId});
    const generationRow=await this.db.meta.get(generationKey);
    if(options.binding){
      if(options.binding.accountId!==accountId||generationRow?.value!==options.binding.generation)throw new RepositoryError('sync-generation-changed','Sync account generation changed during pull; page was not applied');
    }else if(typeof generationRow?.value!=='string')await this.db.meta.put({key:generationKey,value:newUuid()});
    let applied=0,conflicts=0;
    const schemas:Record<string,{safeParse:(value:unknown)=>{success:boolean;data?:unknown}}>={
      profile:profileSchema,goal:goalSchema,nutritionPlan:nutritionPlanSchema,foodVersion:foodVersionSchema,foodEntry:foodEntrySchema,diaryDay:diaryDaySchema,measurement:measurementSchema,dailyCheckin:dailyCheckinSchema,mealTemplate:mealTemplateSchema,workoutTemplate:workoutTemplateSchema,recipe:recipeSchema,coachReview:coachReviewSchema
    };
    const tableNames:Record<string,string>={profile:'profiles',goal:'goals',nutritionPlan:'nutritionPlans',foodVersion:'foodVersions',foodEntry:'foodEntries',diaryDay:'diaryDays',measurement:'measurements',dailyCheckin:'dailyCheckins',mealTemplate:'mealTemplates',workoutTemplate:'workoutTemplates',recipe:'recipes',coachReview:'coachReviews'};
    const pending=await this.db.outbox.toArray();
    const pendingKeys=new Set(pending.filter((row)=>row.sentAt===null).map((row)=>`${row.entityType}:${row.entityId}`));
    const conflictRows=(await this.db.meta.get('nivne-sync-local-conflicts-v1'))?.value;
    const conflictList=(Array.isArray(conflictRows)?conflictRows:[]) as Array<Record<string,unknown>>;
    for(const row of ordered){
      const key=`${row.entity_type}:${row.entity_id}`;
      const versionKey=`nivne-sync-server-version-${key}`;
      const currentServerVersion=(await this.db.meta.get(versionKey))?.value;
      const knownVersion=typeof currentServerVersion==='number'&&Number.isSafeInteger(currentServerVersion)?currentServerVersion:0;
      if(row.version<knownVersion)continue;
      const seenKey=`nivne-sync-server-content-${key}`;
      const seenRaw=(await this.db.meta.get(seenKey))?.value;
      const incomingStable=stableStringify({payload:row.payload,deletedAt:row.deleted_at});
      if(row.version===knownVersion&&!options.forceApply){
        if(seenRaw!==undefined){
          if(stableStringify(seenRaw)!==incomingStable)throw new RepositoryError('conflicting-same-version-remote-content','Same remote version contains different content; local state was not overwritten');
          continue;
        }
      }
      if(pendingKeys.has(key)){
        conflicts+=1;
        if(!conflictList.some((item)=>typeof item==='object'&&item!==null&&(item as {key?:unknown}).key===key&&(item as {remoteVersion?:unknown}).remoteVersion===row.version))conflictList.push({conflictId:`${key}:${row.version}:${row.change_sequence}`,key,entityType:row.entity_type,entityId:row.entity_id,remoteVersion:row.version,remotePayload:row.payload,deletedAt:row.deleted_at,changeSequence:row.change_sequence,createdAt:this.now()});
        continue;
      }
      if(row.deleted_at!==null){
        if(row.entity_type==='canonicalWorkout'){
          const store=await this.readCanonicalStore();
          await this.db.meta.put({key:'nivne-canonical-workouts-v1',value:{...store,sessions:store.sessions.filter((session)=>session.id!==row.entity_id)}});
        }else if(row.entity_type==='liveState'){
          await this.db.meta.delete('nivne-live-state-v1');
        }else{
          const tableName=tableNames[row.entity_type];if(tableName)await this.db.table(tableName).delete(row.entity_id);
        }
        await this.db.meta.put({key:versionKey,value:row.version});await this.db.meta.put({key:seenKey,value:{payload:row.payload,deletedAt:row.deleted_at}});
        applied+=1;continue;
      }
      if(row.entity_type==='canonicalWorkout'){
        const parsed=canonicalWorkoutSessionSchema.safeParse(row.payload);if(!parsed.success)throw new RepositoryError('invalid-pulled-entity',`Invalid canonicalWorkout ${row.entity_id}`);
        if(parsed.data.id!==row.entity_id)throw new RepositoryError('invalid-pulled-entity','Canonical workout envelope id does not match payload id');
        const store=await this.readCanonicalStore();
        const index=store.sessions.findIndex((session)=>session.id===parsed.data.id);
        const existing=index>=0?store.sessions[index]:undefined;
        if(existing&&existing.revision>parsed.data.revision)continue;
        const sessions=[...store.sessions];if(index>=0)sessions[index]=parsed.data;else sessions.push(parsed.data);
        await this.db.meta.put({key:'nivne-canonical-workouts-v1',value:canonicalWorkoutStoreSchema.parse({...store,sessions})});await this.db.meta.put({key:versionKey,value:row.version});await this.db.meta.put({key:seenKey,value:{payload:row.payload,deletedAt:row.deleted_at}});applied+=1;continue;
      }
      if(row.entity_type==='liveState'){
        const parsed=liveStateSchema.safeParse(row.payload);if(!parsed.success)throw new RepositoryError('invalid-pulled-entity','Invalid liveState');
        await this.db.meta.put({key:'nivne-live-state-v1',value:parsed.data});await this.db.meta.put({key:versionKey,value:row.version});await this.db.meta.put({key:seenKey,value:{payload:row.payload,deletedAt:row.deleted_at}});applied+=1;continue;
      }
      const schema=schemas[row.entity_type],tableName=tableNames[row.entity_type];
      if(!schema||!tableName)throw new RepositoryError('unsupported-pulled-entity',`Unsupported entity type ${row.entity_type}`);
      const parsed=schema.safeParse(row.payload);if(!parsed.success||!parsed.data)throw new RepositoryError('invalid-pulled-entity',`Invalid ${row.entity_type} ${row.entity_id}`);
      if((parsed.data as {id?:unknown}).id!==undefined&&(parsed.data as {id?:unknown}).id!==row.entity_id)throw new RepositoryError('invalid-pulled-entity',`${row.entity_type} envelope id does not match payload id`);
      await this.db.table(tableName).put(parsed.data as never);await this.db.meta.put({key:versionKey,value:row.version});await this.db.meta.put({key:seenKey,value:{payload:row.payload,deletedAt:row.deleted_at}});applied+=1;
    }
    await this.db.meta.put({key:'nivne-sync-local-conflicts-v1',value:conflictList});
    let cursor='';
    if(options.advanceCursor&&ordered.length){
      const cursorKey=`nivne-sync-pull-cursor-${accountId}`;
      const existingCursorRaw=(await this.db.meta.get(cursorKey))?.value;
      const existingCursor=typeof existingCursorRaw==='string'&&/^\d+$/.test(existingCursorRaw)?Number(existingCursorRaw):0;
      const pageCursor=Math.max(...ordered.map((row)=>row.change_sequence));
      const nextCursor=Math.max(existingCursor,pageCursor);
      await this.db.meta.put({key:cursorKey,value:String(nextCursor)});
      cursor=String(nextCursor);
    }
    return {applied,conflicts,cursor};
  }

  async resolveSyncConflict(key:string,resolution:'local'|'remote',accountId:string,remoteVersionSelection?:number):Promise<void>{
    if(!/^[0-9a-fA-F-]{36}$/.test(accountId))throw new RepositoryError('invalid-account','Sync account identity is invalid');
    const readConflict=async()=>{
      const rows=((await this.db.meta.get('nivne-sync-local-conflicts-v1'))?.value??[]) as Array<Record<string,unknown>>;
      const candidates=rows.filter((row)=>row.key===key&&row.resolvedAt===undefined);
      const conflict=remoteVersionSelection===undefined?candidates[0]:candidates.find((row)=>row.remoteVersion===remoteVersionSelection);
      if(!conflict)throw new RepositoryError('conflict-not-found','Synchronization conflict not found or already resolved');
      if(candidates.length>1&&remoteVersionSelection===undefined)throw new RepositoryError('conflict-version-required','Multiple remote versions exist; exact conflict selection is required');
      if(candidates.some((row)=>typeof row.remoteVersion==='number'&&row.remoteVersion>Number(conflict.remoteVersion)))throw new RepositoryError('conflict-superseded','A newer remote conflict exists; reconfirm the exact version before resolving');
      const entityType=String(conflict.entityType),entityId=String(conflict.entityId),remoteVersion=Number(conflict.remoteVersion);
      if(!entityType||!entityId||key!==`${entityType}:${entityId}`||!Number.isSafeInteger(remoteVersion)||remoteVersion<0)throw new RepositoryError('invalid-conflict','Stored synchronization conflict is malformed');
      return{rows,conflict,entityType,entityId,remoteVersion};
    };
    if(resolution==='local'){
      await inTransaction(this.db,[this.db.outbox,this.db.meta],async()=>{
        const {rows,conflict,entityType,entityId,remoteVersion}=await readConflict();
        const pending=(await this.db.outbox.toArray()).filter((row)=>row.sentAt===null&&row.entityType===entityType&&row.entityId===entityId).sort((a,b)=>a.localSequence-b.localSequence);
        const latest=pending[0];
        if(!latest)throw new RepositoryError('local-operation-missing','No pending local operation remains for the selected conflict');
        await this.db.outbox.put({...latest,baseVersion:remoteVersion});
        await this.db.meta.put({key:'nivne-sync-local-conflicts-v1',value:rows.map((row)=>row===conflict?{...row,resolvedAt:this.now(),resolution:'local-rebased'}:row)});
      });
      return;
    }
    const tables=allEntityTables.map((name)=>this.db.table(name));
    await inTransaction(this.db,[...tables,this.db.outbox,this.db.meta],async()=>{
      const {rows,conflict,entityType,entityId,remoteVersion}=await readConflict();
      for(const row of (await this.db.outbox.toArray()).filter((item)=>item.sentAt===null&&item.entityType===entityType&&item.entityId===entityId))await this.db.outbox.delete(row.mutationId);
      await this.applyPulledRowsInTransaction([{entity_type:entityType,entity_id:entityId,version:remoteVersion,schema_version:1,payload:conflict.remotePayload,deleted_at:typeof conflict.deletedAt==='string'?conflict.deletedAt:null,change_sequence:typeof conflict.changeSequence==='number'&&Number.isSafeInteger(conflict.changeSequence)?conflict.changeSequence:0}],accountId,{advanceCursor:false,forceApply:true});
      await this.db.meta.put({key:'nivne-sync-local-conflicts-v1',value:rows.map((row)=>row===conflict?{...row,resolvedAt:this.now(),resolution:'remote-accepted'}:row)});
    });
    this.invalidateCatalogCache();
  }

  async applyPulledEntities(rows: Array<{entity_type:string;entity_id:string;version:number;schema_version:number;payload:unknown;deleted_at:string|null;change_sequence:number}>, accountId: string, binding?:{accountId:string;generation:string}): Promise<{applied:number;conflicts:number;cursor:string}> {
    if(!/^[0-9a-fA-F-]{36}$/.test(accountId))throw new RepositoryError('invalid-account','Sync account identity is invalid');
    const ordered=this.validatePulledRows(rows);
    const tables=allEntityTables.map((name)=>this.db.table(name));
    let result={applied:0,conflicts:0,cursor:''};
    await inTransaction(this.db,[...tables,this.db.meta,this.db.outbox],async()=>{
      result=await this.applyPulledRowsInTransaction(ordered,accountId,{advanceCursor:true,binding});
    });
    this.invalidateCatalogCache();
    return result;
  }

  async clearLocalData(): Promise<void> {
    const tables = [...allEntityTables.map((name) => this.db.table(name)), this.db.outbox, this.db.meta];
    await inTransaction(this.db, tables, async () => {
      for (const table of tables) await table.clear();
    });
    this.invalidateCatalogCache();
  }

  async tableCounts(): Promise<Record<string, number>> {
    const entries = await Promise.all(allEntityTables.map(async (name) => [name, await this.db.table(name).count()] as const));
    return Object.fromEntries(entries);
  }
}
