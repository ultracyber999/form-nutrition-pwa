import { z } from 'zod';
import nutrientRegistryJson from './nutrient-registry.json';

export const nutrientRegistry = nutrientRegistryJson;
export type NutrientRegistry = typeof nutrientRegistry;

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'invalid calendar date');
export const isoDateTimeSchema = z.iso.datetime({ offset: true });
export const uuidSchema = z.uuid();
export const nullableNumber = z.number().nullable();

export const nutrientDetailSchema = z.object({
  amount: z.number().min(-1000).max(100000).nullable(),
  unit: z.string().max(20),
  dataPoints: z.number().int().nonnegative().nullable().default(null),
  derivation: z.string().max(500).nullable().default(null),
  measured: z.boolean().nullable().default(null),
  sourceId: z.number().int().positive().nullable().default(null),
  sourceNumber: z.string().max(20).nullable().default(null),
  sourceName: z.string().max(160).nullable().default(null)
});
export type NutrientDetail = z.infer<typeof nutrientDetailSchema>;
export const nutrientProfileSchema = z.object({
  kcal: z.number().min(0).max(10000).nullable(),
  proteinG: z.number().min(0).max(1000).nullable(),
  carbG: z.number().min(0).max(1200).nullable(),
  fatG: z.number().min(0).max(1000).nullable(),
  fiberG: z.number().min(0).max(300).nullable()
});
export type NutrientProfile = z.infer<typeof nutrientProfileSchema>;

export const mealTypeSchema = z.enum(['breakfast', 'lunch', 'snack', 'dinner', 'other']);
export type MealType = z.infer<typeof mealTypeSchema>;

export const unitPreferenceSchema = z.enum(['metric', 'imperial']);
export const localeSchema = z.enum(['he-IL', 'en-US']);
export const themeSchema = z.enum(['dark', 'light', 'system']);

export const profileSchema = z.object({
  id: uuidSchema,
  locale: localeSchema,
  timezone: z.string().min(1).max(100),
  unitPreference: unitPreferenceSchema,
  heightCm: z.number().positive().max(260).nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});
export type Profile = z.infer<typeof profileSchema>;

export const goalSchema = z.object({
  id: uuidSchema,
  type: z.enum(['weight-loss', 'maintenance', 'weight-gain']),
  baselineKg: z.number().min(35).max(350),
  targetKg: z.number().min(35).max(350),
  effectiveFrom: isoDateSchema,
  status: z.enum(['active', 'paused', 'completed', 'archived']),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});
export type Goal = z.infer<typeof goalSchema>;

export const nutritionPlanSchema = z.object({
  id: uuidSchema,
  effectiveFrom: isoDateSchema,
  kcal: z.number().min(800).max(6000),
  proteinG: z.number().min(0).max(400),
  fatG: z.number().min(0).max(300),
  carbG: z.number().min(0).max(1000),
  fiberG: z.number().min(0).max(120),
  steps: z.number().int().min(0).max(100000).nullable(),
  waterMl: z.number().int().min(0).max(10000).nullable(),
  sleepMinutesMin: z.number().int().min(0).max(1440).nullable(),
  sleepMinutesMax: z.number().int().min(0).max(1440).nullable(),
  strengthSessionsPerWeek: z.number().int().min(0).max(14).nullable(),
  reason: z.string().max(500).nullable(),
  policyVersion: z.string().min(1).max(50),
  createdAt: isoDateTimeSchema
});
export type NutritionPlan = z.infer<typeof nutritionPlanSchema>;

export const foodSourceSchema = z.object({
  id: uuidSchema,
  provider: z.enum(['builtin-generic', 'user-label', 'user-estimate', 'open-food-facts', 'usda-fdc', 'minimax-vision', 'legacy-import', 'synthetic']),
  license: z.string().nullable(),
  attribution: z.string().nullable(),
  externalId: z.string().nullable()
});
export type FoodSource = z.infer<typeof foodSourceSchema>;

export const householdServingSchema = z.object({
  description: z.string().min(1).max(160),
  gramWeight: z.number().positive().max(5000),
  amount: z.number().positive().max(1000).nullable().default(null),
  unit: z.string().max(80).nullable().default(null)
});
export type HouseholdServing = z.infer<typeof householdServingSchema>;
export const foodVersionSchema = z.object({
  id: uuidSchema,
  foodId: uuidSchema,
  source: foodSourceSchema,
  name: z.string().min(1).max(220),
  brand: z.string().max(160).nullable(),
  aliases: z.array(z.string().min(1).max(160)).default([]),
  preparationState: z.enum(['raw', 'cooked', 'prepared', 'packaged', 'unknown']),
  basis: z.enum(['per-100g', 'per-serving', 'consumed-total']),
  nutrients: nutrientProfileSchema,
  micronutrients: z.record(z.string(), nutrientDetailSchema).optional(),
  gtin: z.string().regex(/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/).refine((value)=>!/^0+$/.test(value),'all-zero GTIN is not a valid product identifier').nullable().optional(),
  qualityIssues: z.array(z.string().min(1).max(120)).optional(),
  householdServings: z.array(householdServingSchema).optional(),
  sourcePublicationDate: z.string().max(40).nullable().optional(),
  sourceRelease: z.string().max(80).nullable().optional(),
  category: z.string().max(160).nullable().optional(),
  localizedNames: z.record(z.string(),z.string().min(1).max(160)).optional(),
  energySelection: z.object({policy:z.string().max(160),selectedFdcId:z.number().int().positive().nullable(),generalAtwaterKcal:z.number().min(0).max(10000).nullable(),specificAtwaterKcal:z.number().min(0).max(10000).nullable()}).optional(),
  projection: z.object({kind:z.literal('compact-runtime'),fullVersionId:uuidSchema,policy:z.string().min(1).max(500)}).optional(),
  servingGrams: z.number().positive().max(5000).nullable(),
  version: z.number().int().positive(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  sourceVersion: z.string().max(80).nullable().optional()
});
export type FoodVersion = z.infer<typeof foodVersionSchema>;

export const entryBasisSchema = z.enum(['mass-grams', 'serving-count', 'consumed-total']);
export const confidenceSchema = z.enum(['verified-label', 'provider', 'generic-estimate', 'manual-estimate']);

export const micronutrientKeySchema = z.enum(['calcium', 'iron', 'magnesium', 'potassium', 'sodium', 'zinc', 'vitaminD', 'vitaminC', 'vitaminB12']);
export type MicronutrientKey = z.infer<typeof micronutrientKeySchema>;

export const micronutrientSnapshotSchema = z.object({
  componentCount: z.number().int().positive(),
  values: z.partialRecord(micronutrientKeySchema, z.object({
    knownAmount: z.number().nonnegative(),
    knownComponents: z.number().int().positive()
  }))
}).refine((snapshot) => Object.values(snapshot.values).every((value) => value.knownComponents <= snapshot.componentCount), {
  message: 'Micronutrient coverage cannot exceed component count'
});
export type MicronutrientSnapshot = z.infer<typeof micronutrientSnapshotSchema>;

export const foodEntrySchema = z.object({
  id: uuidSchema,
  localDate: isoDateSchema,
  mealType: mealTypeSchema,
  foodVersionId: uuidSchema.nullable(),
  labelSnapshot: z.string().min(1).max(200),
  quantity: z.number().positive().max(5000),
  unit: z.enum(['g', 'serving', 'total']),
  basis: entryBasisSchema,
  nutrientSnapshot: nutrientProfileSchema,
  micronutrientSnapshot: micronutrientSnapshotSchema.optional(),
  recipeVersionId: uuidSchema.optional(),
  portionConfirmedAt: isoDateTimeSchema.optional(),
  confidence: confidenceSchema,
  source: z.enum(['catalog', 'custom-food', 'manual', 'recipe', 'template', 'legacy-import']),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable(),
  version: z.number().int().positive()
});
export type FoodEntry = z.infer<typeof foodEntrySchema>;

export const diaryDaySchema = z.object({
  id: uuidSchema,
  localDate: isoDateSchema,
  completionState: z.enum(['missing', 'partial', 'complete']),
  completionRevision: z.number().int().nonnegative(),
  foodRevision: z.number().int().nonnegative(),
  completedAt: isoDateTimeSchema.nullable(),
  zone: z.string().min(1).max(100),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});
export type DiaryDay = z.infer<typeof diaryDaySchema>;

export const measurementSchema = z.object({
  id: uuidSchema,
  type: z.enum(['weight', 'waist']),
  value: z.number().positive().max(500),
  unit: z.enum(['kg', 'cm']),
  measuredAt: isoDateTimeSchema,
  localDate: isoDateSchema,
  source: z.enum(['manual', 'apple-health', 'health-connect', 'legacy-import']),
  externalSampleId: z.string().nullable(),
  preferred: z.boolean(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable(),
  version: z.number().int().positive()
});
export type Measurement = z.infer<typeof measurementSchema>;

export const dailyCheckinSchema = z.object({
  id: uuidSchema,
  localDate: isoDateSchema,
  steps: z.number().int().min(0).max(100000).nullable(),
  waterMl: z.number().int().min(0).max(10000).nullable(),
  sleepMinutes: z.number().int().min(0).max(1440).nullable(),
  trainingStatus: z.enum(['strength', 'rest', 'other', 'unknown']).nullable(),
  hunger1to5: z.number().int().min(1).max(5).nullable(),
  energy1to5: z.number().int().min(1).max(5).nullable(),
  notes: z.string().max(2000).nullable(),
  concerningSymptoms: z.boolean().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  version: z.number().int().positive()
});
export type DailyCheckin = z.infer<typeof dailyCheckinSchema>;

export const mealTemplateItemSchema = z.object({
  id: uuidSchema,
  foodVersionId: uuidSchema.nullable(),
  labelSnapshot: z.string().min(1).max(200),
  quantity: z.number().positive().max(5000),
  unit: z.enum(['g', 'serving', 'total']),
  basis: entryBasisSchema,
  nutrientSnapshot: nutrientProfileSchema,
  micronutrientSnapshot: micronutrientSnapshotSchema.optional(),
  recipeVersionId: uuidSchema.optional(),
  sortOrder: z.number().int().nonnegative()
});
export type MealTemplateItem = z.infer<typeof mealTemplateItemSchema>;

export const mealTemplateSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1).max(160),
  items: z.array(mealTemplateItemSchema).min(1),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable(),
  version: z.number().int().positive()
});
export type MealTemplate = z.infer<typeof mealTemplateSchema>;

export const recipeIngredientMeasurementSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('edible') }),
  z.object({ kind: z.literal('gross'), edibleG: z.number().nonnegative().max(20000).nullable() }),
  z.object({ kind: z.literal('added-oil'), retainedG: z.number().nonnegative().max(20000).nullable() })
]);
export type RecipeIngredientMeasurement = z.infer<typeof recipeIngredientMeasurementSchema>;

export const recipeIngredientSchema = z.object({
  id: uuidSchema,
  foodVersionId: uuidSchema.nullable(),
  labelSnapshot: z.string().min(1).max(200),
  quantityG: z.number().positive().max(20000),
  nutrientSnapshotPer100g: nutrientProfileSchema,
  sortOrder: z.number().int().nonnegative(),
  /** With measurement present, quantityG is the entered weight. Legacy rows use edible grams. */
  measurement: recipeIngredientMeasurementSchema.optional(),
  preparationState: foodVersionSchema.shape.preparationState.optional(),
  nutrientPreparationState: foodVersionSchema.shape.preparationState.optional(),
  micronutrientsPer100g: micronutrientSnapshotSchema.optional()
}).refine(({ measurement, quantityG }) => {
  const adjusted = measurement?.kind === 'gross' ? measurement.edibleG :
    measurement?.kind === 'added-oil' ? measurement.retainedG : null;
  return adjusted === null || adjusted <= quantityG;
}, { message: 'Edible or retained weight cannot exceed entered weight' });
export type RecipeIngredient = z.infer<typeof recipeIngredientSchema>;

export const recipeSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1).max(160),
  ingredients: z.array(recipeIngredientSchema).min(1),
  yieldG: z.number().positive().max(20000).nullable(),
  servingCount: z.number().positive().max(100).nullable(),
  /** Separate from the row/sync version. Each revision is an independent immutable row. */
  revision: z.object({
    recipeId: uuidSchema,
    number: z.number().int().positive(),
    previousVersionId: uuidSchema.nullable()
  }).optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable(),
  version: z.number().int().positive()
}).refine((recipe) => recipe.yieldG !== null || recipe.servingCount !== null, {
  message: 'recipe requires yieldG or servingCount'
});
export type Recipe = z.infer<typeof recipeSchema>;

export const coachReviewSchema = z.object({
  id: uuidSchema,
  asOfDate: isoDateSchema,
  planId: uuidSchema.nullable(),
  policyVersion: z.string().min(1).max(50),
  inputFingerprint: z.string().min(8).max(128),
  evidenceJson: z.record(z.string(), z.unknown()),
  status: z.enum([
    'collecting-data',
    'maintain',
    'monitor',
    'review-logging-and-context',
    'consider-small-adjustment',
    'monitor-fast-loss',
    'fast-loss-review',
    'recovery-review',
    'safety-review',
    'goal-review'
  ]),
  reasonCodes: z.array(z.string().min(1).max(120)),
  suggestionJson: z.record(z.string(), z.unknown()).nullable(),
  createdAt: isoDateTimeSchema
});
export type CoachReview = z.infer<typeof coachReviewSchema>;


export const workoutSegmentSchema = z.object({
  load: z.number().min(0).max(5000).nullable(),
  reps: z.number().positive().max(300).refine(n => Number.isInteger(n * 2), 'reps must be whole or half').nullable(),
  repStatus: z.enum(['exact','approximate','unknown']).optional(),
  loadApproximate: z.boolean().optional()
});
export const workoutSetSchema = z.object({
  kind: z.enum(['warmup', 'working', 'drop']),
  segments: z.array(workoutSegmentSchema).min(1).max(10),
  note: z.string().max(500).optional(),
  failure: z.boolean().optional(),
  rir: z.number().int().min(0).max(10).nullable().optional()
}).superRefine((set, ctx) => {
  if (set.failure === true && set.rir != null && set.rir !== 0) ctx.addIssue({ code: 'custom', message: 'failure conflicts with positive RIR' });
  if ((set.kind === 'drop' && set.segments.length < 2) || (set.kind !== 'drop' && set.segments.length !== 1))
    ctx.addIssue({ code: 'custom', message: 'invalid set segment count' });
  if (set.kind === 'drop' && set.segments.some((s,i) => i > 0 && (s.load ?? 0) >= (set.segments[i-1]?.load ?? 0)))
    ctx.addIssue({ code: 'custom', message: 'drop-set loads must decrease' });
});
export const workoutExerciseSchema = z.object({
  name: z.string().trim().min(1).max(160),
  equipment: z.string().trim().min(1).max(120),
  unit: z.enum(['kg','lb']),
  multiplier: z.union([z.literal(1),z.literal(2)]),
  sets: z.array(workoutSetSchema).min(1).max(100),
  historyExerciseId: uuidSchema.optional()
});
export const workoutSessionSchema = z.object({
  id: uuidSchema,
  localDate: isoDateSchema,
  title: z.string().trim().min(1).max(160),
  phase: z.enum(['pre-cut','cut','maintenance','other']),
  notes: z.string().max(5000).default(''),
  exercises: z.array(workoutExerciseSchema).min(1).max(60),
  reported: z.object({ workingSets: z.number().int().nonnegative().max(6000).optional(), volume: z.number().nonnegative().max(1e10).optional(), notes: z.string().max(5000).optional() }).optional()
});
export type WorkoutSession = z.infer<typeof workoutSessionSchema>;
export type WorkoutExercise = z.infer<typeof workoutExerciseSchema>;
export type WorkoutSet = z.infer<typeof workoutSetSchema>;
export const workoutsSchema = z.array(workoutSessionSchema).max(3000).refine(rows => new Set(rows.map(row => row.id)).size === rows.length, 'duplicate workout IDs');
export const workoutImportSchema = z.object({format:z.literal('form-workouts'),schemaVersion:z.literal(1),sessions:workoutsSchema});


export const localIdentitySchema = z.object({
  displayName: z.string().trim().min(1).max(100),
  email: z.email().max(254).nullable()
});
export type LocalIdentity = z.infer<typeof localIdentitySchema>;
// Passthrough retains source evidence, notes and alternate interpretations unchanged.
export const archiveSegmentSchema = z.object({
  id: uuidSchema,
  weight_value: z.number().min(0).max(5000).nullable(),
  weight_unit: z.enum(['kg','lb','bodyweight']),
  weight_basis: z.enum(['machine_stack','per_side','per_hand','external_load','total_plate_load','barbell_plates_per_side','unknown_cable_basis','bodyweight']),
  two_side_multiplier: z.union([z.literal(1),z.literal(2)]).nullable(),
  reps: z.number().positive().max(300).nullable(),
  segment_role: z.enum(['primary','drop','backoff','superset_a','superset_b']),
  approximate_reps: z.boolean(),
  partial_reps_unknown: z.boolean(),
  excluded_partial_reps_count: z.number().nonnegative().nullable(),
  counted_fractional_partial_reps: z.number().nonnegative().nullable().optional(),
  failure: z.boolean(),
  independentCalculation: z.object({issues:z.array(z.string().max(100)).max(30)}).loose()
}).loose();
export const archiveExerciseSchema = z.object({
  id:uuidSchema, nameHe:z.string().min(1).max(200), nameEn:z.string().min(1).max(200),
  equipment:z.string().max(200), configuration:z.string().max(500).nullable(),
  sets:z.array(z.object({id:uuidSchema, kind:z.enum(['working','drop','backoff','superset','warmup']),segments:z.array(archiveSegmentSchema).min(1).max(20)}).loose()).min(1).max(100)
}).loose();
export const archiveSessionSchema = z.object({
  id:uuidSchema,localDate:isoDateSchema,title:z.string().min(1).max(200),
  phase:z.enum(['neutral','pre-cut','cut','maintenance','other']),
  exercises:z.array(archiveExerciseSchema).min(1).max(60)
}).loose();
export const historyArchiveSchema = z.object({
 format:z.literal('nivne-history-archive'),schemaVersion:z.literal(1),
 sessions:z.array(archiveSessionSchema).max(3000)
}).loose().superRefine((archive,ctx)=>{
 const ids=new Set<string>();
 const add=(id:string)=>{if(ids.has(id))ctx.addIssue({code:'custom',message:'duplicate archive ID'});ids.add(id);};
 for(const s of archive.sessions){add(s.id);
 for(const e of s.exercises){add(e.id);for(const t of e.sets){add(t.id);for(const p of t.segments)add(p.id);}}}
});
export type HistoryArchive=z.infer<typeof historyArchiveSchema>;
export type ArchiveSession=z.infer<typeof archiveSessionSchema>;
export type ArchiveSegment=z.infer<typeof archiveSegmentSchema>;
export const personalSetupSchema=z.object({format:z.literal('nivne-personal-setup'),schemaVersion:z.literal(1),identity:localIdentitySchema,archive:historyArchiveSchema});

export const legacyFoodSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(100),
  k: z.number().min(0).max(1000),
  p: z.number().min(0).max(100),
  c: z.number().min(0).max(100),
  f: z.number().min(0).max(100),
  fi: z.number().min(0).max(100).nullish()
});

export const legacyEntrySchema = legacyFoodSchema.extend({
  id: z.string().min(1),
  q: z.number().min(1).max(5000),
  meal: z.enum(['בוקר', 'צהריים', 'ביניים', 'ערב', 'אחר'])
});

export const legacyDaySchema = z.object({
  food: z.array(legacyEntrySchema).default([]),
  weight: z.number().positive().max(350).nullish(),
  waist: z.number().positive().max(250).nullish(),
  steps: z.number().min(0).max(100000).nullish(),
  water: z.number().min(0).max(10000).nullish(),
  sleep: z.number().min(0).max(24).nullish(),
  training: z.enum(['strength', 'rest', 'other', 'unknown']).nullish(),
  hunger: z.number().int().min(1).max(5).nullish(),
  energy: z.number().int().min(1).max(5).nullish(),
  notes: z.string().max(2000).nullish(),
  complete: z.boolean().nullish()
});

export const legacyStateSchema = z.object({
  version: z.literal(1),
  settings: z.object({
    start: z.number().min(35).max(350),
    goal: z.number().min(35).max(350),
    calories: z.number().min(1200).max(6000),
    protein: z.number().min(30).max(400),
    fat: z.number().min(25).max(250),
    fiber: z.number().min(10).max(70),
    steps: z.number().min(0).max(100000),
    water: z.number().min(0).max(10000),
    training: z.number().min(0).max(14),
    since: isoDateSchema,
    calSince: isoDateSchema
  }),
  days: z.record(isoDateSchema, legacyDaySchema),
  custom: z.array(legacyFoodSchema.extend({ id: z.string().min(1) })),
  theme: z.enum(['dark', 'light'])
});
export type LegacyState = z.infer<typeof legacyStateSchema>;

export type EntityMap = {
  profiles: Profile[];
  goals: Goal[];
  nutritionPlans: NutritionPlan[];
  foodVersions: FoodVersion[];
  foodEntries: FoodEntry[];
  diaryDays: DiaryDay[];
  measurements: Measurement[];
  dailyCheckins: DailyCheckin[];
  mealTemplates: MealTemplate[];
  recipes: Recipe[];
  coachReviews: CoachReview[];
};

// Canonical training model v1. This model preserves source uncertainty explicitly and
// intentionally does not reuse the simplified legacy workout schema.
export const canonicalLoadBasisSchema = z.enum([
  'machine_stack', 'per_side', 'per_hand', 'external_load', 'total_plate_load',
  'barbell_plates_per_side', 'unknown_cable_basis', 'bodyweight', 'unknown'
]);
export type CanonicalLoadBasis = z.infer<typeof canonicalLoadBasisSchema>;
export const repStatusSchema = z.enum(['exact', 'approximate', 'unknown']);
export const segmentRoleSchema = z.enum(['warmup', 'primary', 'drop', 'backoff', 'superset_a', 'superset_b']);
export const provenanceSchema = z.object({
  source: z.enum(['live', 'manual', 'legacy-native', 'history-archive', 'import', 'test']),
  sourceId: z.string().max(200).nullable().default(null),
  raw: z.string().max(4000).nullable().default(null),
  confidence: z.enum(['explicit', 'confirmed_context', 'inferred_candidate', 'unknown']).default('explicit')
});
export type Provenance = z.infer<typeof provenanceSchema>;
export const canonicalSegmentSchema = z.object({
  id: uuidSchema,
  role: segmentRoleSchema,
  loadValue: z.number().min(0).max(5000).nullable(),
  loadApproximate: z.boolean().default(false),
  loadUnit: z.enum(['kg', 'lb', 'bodyweight']),
  loadBasis: canonicalLoadBasisSchema,
  sidesPerformed: z.union([z.literal(1), z.literal(2)]).nullable(),
  barMassKg: z.number().min(0).max(200).nullable().default(null),
  barMassUnknown: z.boolean().default(false),
  basisDisputed: z.boolean().default(false),
  fullReps: z.number().int().min(0).max(300).nullable(),
  countedFractionalReps: z.number().min(0).max(10).nullable().default(null),
  rawReportedReps: z.string().max(200).nullable().default(null),
  repStatus: repStatusSchema,
  partialRepsCount: z.number().int().min(0).max(100).nullable().default(null),
  partialRepFraction: z.number().positive().max(1).nullable().default(null),
  unquantifiedPartialReps: z.boolean().default(false),
  failure: z.boolean().nullable().default(null),
  rir: z.number().int().min(0).max(10).nullable().default(null),
  notes: z.string().max(1000).default(''),
  provenance: provenanceSchema
}).superRefine((segment, ctx) => {
  if (segment.loadBasis === 'bodyweight' && segment.loadUnit !== 'bodyweight') ctx.addIssue({ code: 'custom', message: 'bodyweight basis requires bodyweight unit' });
  if (segment.repStatus === 'unknown' && segment.fullReps !== null) ctx.addIssue({ code: 'custom', message: 'unknown rep status cannot have exact full reps' });
  if ((segment.countedFractionalReps ?? 0) > 0 && segment.fullReps === null) ctx.addIssue({ code: 'custom', message: 'fractional reps require known full reps' });
  if (segment.loadBasis === 'barbell_plates_per_side' && segment.barMassKg === null && !segment.barMassUnknown) ctx.addIssue({ code: 'custom', message: 'barbell plate basis requires explicit bar mass or explicit unknown-bar-mass uncertainty' });
});
export type CanonicalSegment = z.infer<typeof canonicalSegmentSchema>;
export const canonicalSetSchema = z.object({
  id: uuidSchema,
  ordinal: z.number().int().positive().max(500),
  kind: z.enum(['warmup', 'working', 'drop', 'backoff', 'superset']),
  performedAt: isoDateTimeSchema.nullable().default(null),
  groupFailure: z.boolean().nullable().default(null),
  groupRir: z.number().int().min(0).max(10).nullable().default(null),
  restAfterSeconds: z.number().int().min(0).max(7200).nullable().default(null),
  status: z.enum(['complete', 'incomplete', 'cancelled']).default('complete'),
  segments: z.array(canonicalSegmentSchema).min(1).max(20),
  notes: z.string().max(1000).default(''),
  provenance: provenanceSchema
}).superRefine((set, ctx) => {
  if (set.groupFailure !== null && set.segments.some((segment) => segment.failure !== null)) ctx.addIssue({ code: 'custom', message: 'failure cannot be both group-level and segment-level' });
  if (set.groupRir !== null && set.segments.some((segment) => segment.rir !== null)) ctx.addIssue({ code: 'custom', message: 'RIR cannot be both group-level and segment-level' });
});
export type CanonicalSet = z.infer<typeof canonicalSetSchema>;
export const canonicalExerciseSchema = z.object({
  id: uuidSchema,
  ordinal: z.number().int().positive().max(200),
  displayNameHe: z.string().trim().min(1).max(200),
  displayNameEn: z.string().trim().max(200).nullable().default(null),
  aliases: z.array(z.string().trim().min(1).max(160)).default([]),
  movementPattern: z.string().max(100).nullable().default(null),
  muscleTags: z.array(z.string().max(80)).default([]),
  variant: z.string().max(200).nullable().default(null),
  equipment: z.string().trim().max(200).default(''),
  equipmentConfirmed: z.boolean().default(false),
  loadBasis: canonicalLoadBasisSchema,
  loadUnit: z.enum(['kg', 'lb', 'bodyweight']),
  sets: z.array(canonicalSetSchema).min(0).max(200),
  provenance: provenanceSchema
});
export type CanonicalExercise = z.infer<typeof canonicalExerciseSchema>;
export const canonicalWorkoutSessionSchema = z.object({
  schemaVersion: z.literal(1),
  id: uuidSchema,
  legacySourceId: z.string().max(200).nullable().default(null),
  localDate: isoDateSchema,
  timezone: z.string().min(1).max(100),
  title: z.string().trim().min(1).max(200),
  phase: z.enum(['neutral', 'pre-cut', 'cut', 'maintenance', 'other', 'unknown']),
  status: z.enum(['draft', 'active', 'completed', 'abandoned']),
  revision: z.number().int().nonnegative(),
  startedAt: isoDateTimeSchema.nullable().default(null),
  completedAt: isoDateTimeSchema.nullable().default(null),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  exercises: z.array(canonicalExerciseSchema).max(100).default([]),
  notes: z.string().max(5000).default(''),
  provenance: provenanceSchema
});
export type CanonicalWorkoutSession = z.infer<typeof canonicalWorkoutSessionSchema>;

export const workoutTemplateExerciseSchema = z.object({
  displayNameHe: z.string().trim().min(1).max(200),
  displayNameEn: z.string().trim().max(200).nullable().default(null),
  equipment: z.string().trim().max(200).default(''),
  loadBasis: canonicalLoadBasisSchema.default('unknown'),
  loadUnit: z.enum(['kg','lb','bodyweight']).default('kg'),
  targetSets: z.number().int().min(1).max(20).default(3)
}).strict();
export const workoutTemplateSchema = z.object({
  id: uuidSchema,
  name: z.string().trim().min(1).max(160),
  exercises: z.array(workoutTemplateExerciseSchema).min(1).max(40),
  version: z.number().int().positive(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable().default(null)
});
export type WorkoutTemplateExercise = z.infer<typeof workoutTemplateExerciseSchema>;
export type WorkoutTemplate = z.infer<typeof workoutTemplateSchema>;

// ——— Training Program Management (approved architectural extension) ———
// Backward-compatible: extends the existing template architecture, never replaces
// canonical workout history. Unknown prescription values remain null, never fabricated.

export const exercisePrescriptionSchema = z.object({
  id: uuidSchema,
  // Canonical identity mirrors template exercise conventions.
  displayNameHe: z.string().trim().min(1).max(200),
  displayNameEn: z.string().trim().max(200).nullable().default(null),
  equipment: z.string().trim().max(200).default(''),
  variant: z.string().trim().max(200).nullable().default(null),
  loadBasis: canonicalLoadBasisSchema.default('unknown'),
  loadUnit: z.enum(['kg','lb','bodyweight']).default('kg'),
  ordinal: z.number().int().positive().max(100),
  // Prescription targets — null means unknown, never assumed.
  targetSets: z.number().int().min(1).max(20),
  repRangeMin: z.number().int().min(1).max(100).nullable().default(null),
  repRangeMax: z.number().int().min(1).max(100).nullable().default(null),
  prescribedLoadValue: z.number().min(0).max(5000).nullable().default(null),
  targetRir: z.number().int().min(0).max(10).nullable().default(null),
  restSeconds: z.number().int().min(0).max(3600).nullable().default(null),
  equipmentIncrementKg: z.number().positive().max(100).nullable().default(null),
  progressionStrategy: z.enum(['double-progression','load-first','rep-first','manual','none']).default('double-progression'),
  techniqueNotes: z.string().max(1000).nullable().default(null)
}).strict();
export type ExercisePrescription = z.infer<typeof exercisePrescriptionSchema>;

export const trainingDaySchema = z.object({
  id: uuidSchema,
  label: z.string().trim().min(1).max(160),
  // Optional weekday preference 0-6 (0=Sunday Israeli convention); null = flexible rotation, never forced.
  preferredWeekday: z.number().int().min(0).max(6).nullable().default(null),
  templateId: uuidSchema.nullable().default(null),
  prescriptions: z.array(exercisePrescriptionSchema).max(40).default([]),
  ordinal: z.number().int().positive().max(100)
}).strict();
export type TrainingDay = z.infer<typeof trainingDaySchema>;

export const trainingProgramVersionSchema = z.object({
  // Immutable version snapshot: edits create new versions, history never rewritten.
  version: z.number().int().positive(),
  trainingDays: z.array(trainingDaySchema).min(1).max(21),
  createdAt: isoDateTimeSchema,
  changeNote: z.string().max(500).nullable().default(null)
}).strict();
export type TrainingProgramVersion = z.infer<typeof trainingProgramVersionSchema>;

export const trainingProgramSchema = z.object({
  id: uuidSchema,
  name: z.string().trim().min(1).max(160),
  state: z.enum(['draft','active','archived']),
  phase: z.enum(['neutral','pre-cut','cut','maintenance','other','unknown']).default('neutral'),
  ownerGoalNote: z.string().max(500).nullable().default(null),
  currentVersion: z.number().int().positive(),
  versions: z.array(trainingProgramVersionSchema).min(1).max(200),
  effectiveFromDate: isoDateSchema.nullable().default(null),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  deletedAt: isoDateTimeSchema.nullable().default(null)
}).strict();
export type TrainingProgram = z.infer<typeof trainingProgramSchema>;

// Assignment links a completed/started workout to the exact program version and
// training day in effect — historical associations are never invented retroactively.
export const programAssignmentSchema = z.object({
  id: uuidSchema,
  programId: uuidSchema,
  programVersion: z.number().int().positive(),
  trainingDayId: uuidSchema.nullable().default(null),
  canonicalSessionId: uuidSchema.nullable().default(null),
  localDate: isoDateSchema,
  executionState: z.enum(['planned','started','completed','skipped','substituted','unplanned']),
  // F-02/F-04: immutable execution-time evidence captured at session start/completion.
  // Once written it is never rewritten — cancelling an overlay or editing the program
  // cannot retroactively change what the athlete was actually prescribed.
  capturedPhase: z.enum(['maintenance','cut','pre-cut','neutral','unknown','other']).nullable().default(null),
  prescriptionSnapshot: z.array(z.object({
    prescriptionId: uuidSchema,
    displayNameHe: z.string().max(200),
    targetSets: z.number().int().min(1).max(20),
    prescribedLoadValue: z.number().min(0).max(5000).nullable(),
    targetRir: z.number().int().min(0).max(10).nullable(),
    repRangeMin: z.number().int().min(1).max(100).nullable(),
    repRangeMax: z.number().int().min(1).max(100).nullable(),
    overlaid: z.boolean(),
    overlayAdjustmentId: uuidSchema.nullable()
  }).strict()).nullable().default(null),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
}).strict();
export type ProgramAssignment = z.infer<typeof programAssignmentSchema>;

// Temporary adjustment overlay (deload etc.): never overwrites the source program.
export const temporaryTrainingAdjustmentSchema = z.object({
  id: uuidSchema,
  programId: uuidSchema,
  sourceProgramVersion: z.number().int().positive(),
  kind: z.enum(['deload','custom']),
  startDate: isoDateSchema,
  endDate: isoDateSchema,
  // Per-prescription adjustments keyed by source prescription id.
  adjustments: z.array(z.object({
    prescriptionId: uuidSchema,
    targetSets: z.number().int().min(1).max(20).nullable().default(null),
    prescribedLoadValue: z.number().min(0).max(5000).nullable().default(null),
    targetRir: z.number().int().min(0).max(10).nullable().default(null),
    repRangeMin: z.number().int().min(1).max(100).nullable().default(null),
    repRangeMax: z.number().int().min(1).max(100).nullable().default(null)
  }).strict()).max(200),
  state: z.enum(['scheduled','active','cancelled','completed']),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
}).strict();
export type TemporaryTrainingAdjustment = z.infer<typeof temporaryTrainingAdjustmentSchema>;

export const trainingProgramStoreSchema = z.object({
  format: z.literal('nivne-training-programs'),
  schemaVersion: z.literal(1),
  programs: z.array(trainingProgramSchema).max(100),
  assignments: z.array(programAssignmentSchema).max(5000),
  adjustments: z.array(temporaryTrainingAdjustmentSchema).max(200),
  activeProgramId: uuidSchema.nullable().default(null)
});
export type TrainingProgramStore = z.infer<typeof trainingProgramStoreSchema>;

export const canonicalWorkoutStoreSchema = z.object({
  format: z.literal('nivne-canonical-workouts'),
  schemaVersion: z.literal(1),
  sessions: z.array(canonicalWorkoutSessionSchema).max(3000)
});
export type CanonicalWorkoutStore = z.infer<typeof canonicalWorkoutStoreSchema>;

export const liveMessageSchema = z.object({
  id: uuidSchema,
  role: z.enum(['user', 'assistant', 'system']),
  text: z.string().max(4000),
  createdAt: isoDateTimeSchema,
  proposalId: uuidSchema.nullable().default(null),
  receipt: z.string().max(300).nullable().default(null)
});
export type LiveMessage = z.infer<typeof liveMessageSchema>;
const liveRepStatusSchema=z.enum(['exact','approximate','unknown']);
const liveLoadBasisSchema=z.enum(['machine_stack','per_side','per_hand','external_load','total_plate_load','barbell_plates_per_side','unknown_cable_basis','bodyweight']);
const liveParsedCommon={
 loadValue:z.number().min(0).max(5000).nullable(),
 loadApproximate:z.boolean(),
 loadUnit:z.enum(['kg','lb']),
 unitExplicit:z.boolean(),
 loadBasis:liveLoadBasisSchema,
 sidesPerformed:z.union([z.literal(1),z.literal(2),z.null()]),
 failure:z.boolean(),
 rir:z.number().int().min(0).max(10).nullable(),
 targetSetOrdinal:z.number().int().positive().max(100).nullable(),
 inheritedLoad:z.boolean(),
 raw:z.string().max(2000)
};
export const liveParsedSetSchema=z.object({
 kind:z.literal('set'),...liveParsedCommon,
 fullReps:z.number().int().min(0).max(300).nullable(),
 repStatus:liveRepStatusSchema,
 countedFractionalReps:z.number().min(0).max(10).nullable(),
 partialRepsCount:z.number().int().min(0).max(100).nullable(),
 partialRepFraction:z.number().positive().max(1).nullable()
}).strict();
export const liveParsedDropSchema=z.object({
 kind:z.literal('drop'),
 segments:z.array(z.object({loadValue:z.number().min(0).max(5000).nullable(),fullReps:z.number().int().min(0).max(300).nullable(),unitExplicit:z.boolean(),repStatus:liveRepStatusSchema}).strict()).min(2).max(20),
 loadApproximate:z.boolean(),failure:z.boolean(),rir:z.number().int().min(0).max(10).nullable(),loadUnit:z.enum(['kg','lb']),unitExplicit:z.boolean(),loadBasis:liveLoadBasisSchema,sidesPerformed:z.union([z.literal(1),z.literal(2),z.null()]),targetSetOrdinal:z.number().int().positive().max(100).nullable(),inheritedLoad:z.boolean(),raw:z.string().max(2000)
}).strict();
export const liveParsedCorrectionSchema=z.object({kind:z.literal('correction'),reps:z.number().int().min(0).max(300),target:z.literal('last'),targetSetOrdinal:z.number().int().positive().max(100).nullable().default(null)}).strict();
export const liveParsedSelectExerciseSchema=z.object({kind:z.literal('select_exercise'),exerciseName:z.string().trim().min(1).max(160),equipment:z.string().trim().max(120).nullable()}).strict();
const emptyPayloadSchema=z.object({}).strict();
const liveProposalBase={
 schemaVersion:z.literal(1),
 proposalId:uuidSchema,
 requestId:uuidSchema,
 sessionId:uuidSchema,
 targetExerciseId:uuidSchema.nullable().default(null),
 expectedRevision:z.number().int().nonnegative(),
 summaryHe:z.string().max(1000),
 clarificationHe:z.string().max(1000).nullable().default(null),
 createdAt:isoDateTimeSchema,
 status:z.enum(['pending','confirmed','cancelled','stale'])
};
export const liveProposalSchema=z.discriminatedUnion('intent',[
 z.object({...liveProposalBase,intent:z.literal('select_exercise'),payload:z.object({parsed:liveParsedSelectExerciseSchema}).strict()}).strict(),
 z.object({...liveProposalBase,intent:z.literal('log_set'),payload:z.object({parsed:liveParsedSetSchema}).strict()}).strict(),
 z.object({...liveProposalBase,intent:z.literal('log_drop_group'),payload:z.object({parsed:liveParsedDropSchema}).strict()}).strict(),
 z.object({...liveProposalBase,intent:z.literal('correct_set'),payload:z.object({parsed:liveParsedCorrectionSchema}).strict()}).strict(),
 z.object({...liveProposalBase,intent:z.literal('undo_last'),payload:emptyPayloadSchema}).strict(),
 z.object({...liveProposalBase,intent:z.literal('query_session'),payload:emptyPayloadSchema}).strict(),
 z.object({...liveProposalBase,intent:z.literal('finish_session'),payload:emptyPayloadSchema}).strict(),
 z.object({...liveProposalBase,intent:z.literal('clarify'),payload:z.object({reason:z.string().max(1000)}).strict()}).strict(),
 z.object({...liveProposalBase,intent:z.literal('unsupported'),payload:z.object({reason:z.string().max(1000)}).strict()}).strict()
]);
export type LiveProposal = z.infer<typeof liveProposalSchema>;
export const liveStateSchema = z.object({
  format: z.literal('nivne-live-state'),
  schemaVersion: z.literal(1),
  activeSessionId: uuidSchema.nullable(),
  activeExerciseId: uuidSchema.nullable(),
  messages: z.array(liveMessageSchema).max(1000).default([]),
  pendingProposal: liveProposalSchema.nullable().default(null),
  undoSnapshot: z.unknown().nullable().default(null),
  updatedAt: isoDateTimeSchema
});
export type LiveState = z.infer<typeof liveStateSchema>;

export const catalogPackageReferenceSchema = z.object({
  provider: z.string().min(1).max(80),
  packageId: z.string().min(1).max(80),
  packageHash: z.string().regex(/^[0-9a-f]{64}$/),
  normalizedSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
  gzipSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
  manifestSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
  sourceVersions: z.array(z.string().max(80)).default([]),
  restoration: z.enum(['reinstall-verified-package', 'referenced-rows-included']).default('referenced-rows-included')
});
export type CatalogPackageReference = z.infer<typeof catalogPackageReferenceSchema>;

// Adaptive training intelligence — versioned persistence contracts.
export const deloadPlanSchema = z.object({
  id: uuidSchema,
  policyVersion: z.literal('deload-v1'),
  exercises: z.array(z.object({
    groupKey: z.string().max(300),
    referenceLoadKg: z.number().nonnegative(),
    referenceSetsPerSession: z.number().int().positive(),
    proposedLoadKg: z.number().nonnegative(),
    proposedSetsPerSession: z.number().int().positive(),
    roundingAppliedKg: z.number(),
    // TP-07/08: frozen performance baseline — best exact reps at the reference load,
    // captured when the plan is confirmed. Null when no exact observation exists.
    referenceRepsAtLoad: z.number().int().positive().nullable().optional()
  }).strict()).max(100),
  durationDays: z.number().int().min(1).max(21),
  state: z.enum(['draft', 'confirmed', 'active', 'completed', 'cancelled']),
  evidenceDates: z.array(isoDateSchema).max(500),
  scheduledStartDate: isoDateSchema.nullable(),
  originalProgramSnapshot: z.unknown().nullable(),
  lifecycleEvents: z.array(z.object({
    transition: z.enum(['confirm', 'activate', 'complete', 'cancel', 'modify']),
    from: z.enum(['draft', 'confirmed', 'active', 'completed', 'cancelled']),
    to: z.enum(['draft', 'confirmed', 'active', 'completed', 'cancelled']),
    at: isoDateTimeSchema,
    actor: z.literal('owner')
  }).strict()).max(200),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
}).strict();
export type DeloadPlan = z.infer<typeof deloadPlanSchema>;

export const adaptiveNotificationSchema = z.object({
  id: uuidSchema,
  kind: z.enum(['weekly-review', 'fatigue-detected', 'deload-proposed', 'deload-completed', 'progression-available']),
  dedupeKey: z.string().max(200),
  state: z.enum(['active', 'dismissed', 'snoozed', 'resolved', 'superseded']),
  evidenceDates: z.array(isoDateSchema).max(500),
  sourceFingerprint: z.string().max(128),
  createdAt: isoDateTimeSchema,
  snoozedUntil: isoDateTimeSchema.nullable(),
  resolvedAt: isoDateTimeSchema.nullable(),
  supersededBy: uuidSchema.nullable()
}).strict();
export type AdaptiveNotificationRecord = z.infer<typeof adaptiveNotificationSchema>;

export const adaptiveStoreSchema = z.object({
  format: z.literal('nivne-adaptive-store'),
  schemaVersion: z.literal(1),
  deloadPlans: z.array(deloadPlanSchema).max(200),
  notifications: z.array(adaptiveNotificationSchema).max(1000),
  preferences: z.object({
    weekStartDay: z.union([z.literal(0), z.literal(1)]).default(0),
    notificationsEnabled: z.boolean().default(true),
    baselinePolicyVersion: z.string().max(60).default('adaptive-baseline-v1')
  }).strict(),
  updatedAt: isoDateTimeSchema
});
export type AdaptiveStore = z.infer<typeof adaptiveStoreSchema>;

export const exportBundleSchema = z.object({
  format: z.literal('form-export'),
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  exportedAt: isoDateTimeSchema,
  profile: profileSchema.nullable(),
  goal: goalSchema.nullable(),
  nutritionPlans: z.array(nutritionPlanSchema),
  foodVersions: z.array(foodVersionSchema),
  foodEntries: z.array(foodEntrySchema),
  diaryDays: z.array(diaryDaySchema),
  measurements: z.array(measurementSchema),
  dailyCheckins: z.array(dailyCheckinSchema),
  mealTemplates: z.array(mealTemplateSchema),
  workoutTemplates: z.array(workoutTemplateSchema).optional(),
  recipes: z.array(recipeSchema),
  coachReviews: z.array(coachReviewSchema),
  workouts: workoutsSchema.optional(),
  historyArchive: historyArchiveSchema.nullable().optional(),
  localIdentity: localIdentitySchema.nullable().optional(),
  canonicalWorkouts: canonicalWorkoutStoreSchema.optional(),
  liveState: liveStateSchema.nullable().optional(),
  catalogPackages: z.array(catalogPackageReferenceSchema).optional(),
  adaptiveStore: adaptiveStoreSchema.optional(),
  trainingProgramStore: trainingProgramStoreSchema.optional()
});
export type ExportBundle = z.infer<typeof exportBundleSchema>;
