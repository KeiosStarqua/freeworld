// Public surface for client movement prediction, route planning and motion
// validation. P13 imports from here; no scene/main edits are required for P06.
export * from './constants.js'
export * from './world.js'
export {
  OPEN, stewarded, fullBudget, restOpen, spendMovement, spendAction,
  reconcileStewarded, actionTarget, actionInteraction, currentPlayer,
  homeOf, validateSpatialIntent, publicStateShape,
} from './rules.js'
export {
  MotionPredictor, PREDICTION_SPEED_HUNDREDTHS_PER_SEC, simulatePrediction,
} from './prediction.js'
