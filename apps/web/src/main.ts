// Legacy DOM entry: bundles the imperative view that drives @freeworld/game-runtime.
// Runtime wiring (createActionAdapter, loadKeymap, createPreferences,
// stageRestore/commitRestore, validateMapImport) now lives in the
// framework-agnostic @freeworld/game-runtime package; the legacy view supplies
// the DOM ports and panel markup (dynamic element ids: 'big'; 'restore';
// 'passphrase', alongside the static #hud/#act/#bar/#panel/#passport/#welcome).
import { mountLegacyView, bootError } from './legacy/view.ts'

mountLegacyView().catch((error) => bootError(error))
