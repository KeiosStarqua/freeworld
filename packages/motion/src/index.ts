// Public surface for client movement prediction, route planning and motion
// validation. P13 imports from here; no scene/main edits are required for P06.
export * from './constants.ts'
export * from './world.ts'
export * from './collision.ts'
export * from './nav.ts'
export {
  OPEN, stewarded, fullBudget, restOpen, spendMovement, spendAction,
  reconcileStewarded, actionTarget, actionInteraction, currentPlayer,
  homeOf, validateSpatialIntent, publicStateShape,
} from './rules.ts'
export {
  MotionPredictor, PREDICTION_SPEED_HUNDREDTHS_PER_SEC, simulatePrediction,
} from './prediction.ts'
export type {
  OpenProfile, StewardedProfile, Profile, Budget, Anchor, PlayerMotionState,
  MotionState, StewardedState, GameAction, IntentAction, SpatialIntent,
  GameLike, SpatialValidation, InteractionTag,
} from './rules.ts'
export type {
  CommittedAnchor, AdvanceResult, RetryableIntent, RejectedRecord,
} from './prediction.ts'
