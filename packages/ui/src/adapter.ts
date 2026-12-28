// One UI action adapter. Every player action, purchase, import, restore and
// retry goes through here so consent, stale selection, identity gates and
// localized notices are enforced in one place. Ports are injected for Node
// tests (no DOM required).
import { sanitizeMapExport, validateMapImport } from '../../safety/src/index.ts'
import { buyState, cancelState, tradeExists } from './economy.ts'
import { spendingAllowed } from './machine.ts'
import { errorCodeOf, t, translateError } from './strings.ts'
import type { IdentityGate, JourneyState, SelectionGuard, SelectionToken } from './machine.ts'
import type { TradeWorld } from './economy.ts'

export interface CodedError extends Error {
  code: string
}

/** Store surface the adapter drives; the real store lives in `packages/world-client`. */
export interface AdapterStore {
  state?: { view?: ActionView | null }
  domain?: string | null
  act?(action: unknown): Promise<unknown> | unknown
  stageRestore?(file: unknown, password: unknown): Promise<StagedRestore> | StagedRestore
  commitRestore(staged: StagedRestore, options: { confirmed: true }): Promise<unknown> | unknown
  cancelRestore?(staged: StagedRestore): void
  backup(password: unknown): Promise<unknown> | unknown
  export(): unknown
  previewImport(text: string, options: { confirmed: true }): Promise<{ preview: unknown }> | { preview: unknown }
  import(text: string, options: { confirmed: true }): Promise<unknown> | unknown
}

export interface ActionView {
  game?: { history?: ReadonlyArray<readonly [string, ...unknown[]]> }
  rejected?: Record<string, unknown>
}

export interface StagedRestore {
  newPk?: string
  currentPk?: string
  outstandingClaims?: readonly unknown[]
  [key: string]: unknown
}

/** Per-call context the host supplies on every adapter call. */
export interface AdapterContext {
  locale?: string
  journey?: JourneyState | null
  gate?: IdentityGate | null
  selection?: SelectionGuard | null
  view?: ActionView | null
  world?: TradeWorld | null
  pk?: string
  pendingCount?: number
  shared?: boolean
  onProfileSwitch?(reason: string): void
}

export interface AdapterPorts {
  getContext?(): AdapterContext
  notice?(message: string): void
  announce?(message: string): void
  render?(): void
  openTab?(...args: unknown[]): void
  closeTab?(): void
  confirm?(message: string): boolean
}

export interface CreateActionAdapterOptions {
  store?: AdapterStore | null
  ports?: AdapterPorts
}

export interface ActOptions {
  requireConsent?: boolean
  consent?: boolean
  selectionToken?: SelectionToken | null
  exit?: boolean
  source?: string
  listingId?: string
}

export interface RetryableCorrection {
  actionId?: string
  retry?: { action?: unknown } | null
  [key: string]: unknown
}

export interface FailResult {
  ok: false
  code: string
  message: string
  error: unknown
}

export type ActResult =
  | { ok: true; id: string | null; label: string; action: unknown }
  | (FailResult & { id: string | null; action: unknown })

export type AdapterResult<T extends object = object> = ({ ok: true } & T) | FailResult | { ok: false; code: string; committed: false }

interface AdapterState {
  selectedListingId: string | null
  pendingImport: { text: string; preview: unknown; shared: boolean } | null
  lastActionId: string | null
  lastCorrection: RetryableCorrection | null
  stagedRestore: StagedRestore | null
  selectedTarget: { kind: string; value: unknown; token: SelectionToken } | null
}

export function coded(code: string, message?: string): CodedError {
  const err = Error(message || code) as CodedError
  err.code = code
  return err
}

export function createActionAdapter({ store, ports = {} }: CreateActionAdapterOptions = {}) {
  const getContext: () => AdapterContext = ports.getContext || (() => ({}))
  const notice = ports.notice || (() => {})
  const announce = ports.announce || (() => {})
  const render = ports.render || (() => {})
  const openTab = ports.openTab || (() => {})
  const closeTab = ports.closeTab || (() => {})
  const confirm = ports.confirm || (() => false)
  const actionsById = new Map<string, unknown>()
  const state: AdapterState = {
    selectedListingId: null,
    pendingImport: null,
    lastActionId: null,
    lastCorrection: null,
    stagedRestore: null,
    selectedTarget: null,
  }

  const locale = () => getContext().locale || 'en'

  function fail(code: string, params: Record<string, unknown> = {}, error: unknown = null): FailResult {
    const message = translateError(locale(), error || coded(code), params)
    notice(message)
    return { ok: false, code, message, error: error || null }
  }

  function guardSpend(): string | null {
    const ctx = getContext()
    if (ctx.journey && !ctx.journey.confirmedProfile)
      return 'PROFILE_CONFIRM'
    if (ctx.gate && ctx.journey && !spendingAllowed(ctx.gate, ctx.journey))
      return 'PROFILE_CONFIRM'
    if (ctx.gate && !ctx.journey && ctx.gate.status !== 'confirmed')
      return 'PROFILE_CONFIRM'
    return null
  }

  function guardSelection(token: SelectionToken | null | undefined): string | null {
    const ctx = getContext()
    if (!token) return null
    if (ctx.selection && !ctx.selection.isCurrent(token)) return 'STALE_TARGET'
    return null
  }

  function currentView(): ActionView | null {
    const ctx = getContext()
    return ctx.view || store?.state?.view || null
  }

  function recordNewAction(beforeIds: ReadonlySet<string>, action: unknown): string | null {
    const view = currentView()
    if (!view || !store) return null
    const history = view.game?.history || []
    const rejected = view.rejected || {}
    for (const [id] of history)
      if (!beforeIds.has(id)) {
        actionsById.set(id, action)
        state.lastActionId = id
        return id
      }
    for (const id of Object.keys(rejected))
      if (!beforeIds.has(id)) {
        actionsById.set(id, action)
        state.lastActionId = id
        return id
      }
    return null
  }

  function idsBefore(): Set<string> {
    const view = currentView()
    const ids = new Set<string>()
    for (const [id] of view?.game?.history || []) ids.add(id)
    for (const id of Object.keys(view?.rejected || {})) ids.add(id)
    return ids
  }

  function announcePending() {
    const ctx = getContext()
    const pending = ctx.pendingCount ?? 0
    if (!ctx.shared) return
    if (pending > 0) announce(t(locale(), 'sync.unsent', { n: pending }))
    else announce(t(locale(), 'sync.synced'))
  }

  async function act(action: unknown, options: ActOptions = {}): Promise<ActResult | FailResult> {
    if (options.requireConsent && options.consent !== true) return fail('CONSENT')
    const gateCode = guardSpend()
    if (gateCode) return fail(gateCode)
    const selectionCode = guardSelection(options.selectionToken)
    if (selectionCode) return fail(selectionCode)
    if (!store?.act) return fail('UNKNOWN', {}, coded('STORAGE', 'No store'))
    const before = idsBefore()
    try {
      const label = await store.act(action)
      const id = recordNewAction(before, action)
      const message = label ? String(label) : ''
      notice(message)
      if (options.exit) closeTab()
      if (!options.exit) render()
      announcePending()
      return { ok: true, id, label: message, action }
    } catch (error) {
      const code = errorCodeOf(error)
      const id = recordNewAction(before, action)
      const failed = fail(code, {}, error)
      return { ok: false, id, code, message: failed.message, error: failed.error, action }
    }
  }

  async function buy(listingId: string): Promise<ActResult | FailResult> {
    const ctx = getContext()
    if (!tradeExists(ctx.world, listingId)) {
      state.selectedListingId = tradeExists(ctx.world, listingId) ? listingId : null
      render()
      return fail('LISTING_CLOSED')
    }
    const stateBuy = buyState({ world: ctx.world, listingId, pk: ctx.pk })
    if (!stateBuy.enabled) return fail(stateBuy.code)
    return act({ Buy: listingId }, { source: 'listing', listingId })
  }

  async function cancelListing(listingId: string): Promise<ActResult | FailResult> {
    const ctx = getContext()
    const stateCancel = cancelState({ world: ctx.world, listingId, pk: ctx.pk })
    if (!stateCancel.enabled) return fail(stateCancel.code)
    return act({ Cancel: listingId }, { source: 'listing', listingId })
  }

  function selectListing(id: string | null | undefined): string | null {
    const ctx = getContext()
    state.selectedListingId = id && tradeExists(ctx.world, id) ? id : null
    return state.selectedListingId
  }

  function selectTarget(value: unknown, kind = 'tile'): SelectionToken {
    const ctx = getContext()
    const token = ctx.selection
      ? ctx.selection.token(kind, value)
      : { epoch: 0, kind, value }
    state.selectedTarget = { kind, value, token }
    return token
  }

  function teleport<R = undefined>(fn?: () => R): { epoch: number; result: R | undefined } {
    const ctx = getContext()
    if (ctx.selection) ctx.selection.teleport()
    state.selectedTarget = null
    state.selectedListingId = null
    const result = typeof fn === 'function' ? fn() : undefined
    return { epoch: ctx.selection?.epoch ?? 0, result }
  }

  async function retry(correction: RetryableCorrection | null | undefined, { consent = false }: { consent?: boolean } = {}) {
    if (!correction) return fail('UNKNOWN', {}, 'No correction')
    if (consent !== true) return fail('CONSENT_REQUIRED')
    const original = correction.retry?.action || actionsById.get(correction.actionId as string)
    if (!original) return fail('UNKNOWN', {}, 'No retry action')
    const gateCode = guardSpend()
    if (gateCode) return fail(gateCode)
    const result = await act(original, { consent: true, source: 'retry' })
    if (result.ok) state.lastCorrection = null
    return result
  }

  async function stageRestore(file: unknown, password: unknown) {
    if (!store) return fail('UNKNOWN', {}, 'No store')
    try {
      if (typeof store.stageRestore === 'function') {
        const staged = await store.stageRestore(file, password)
        state.stagedRestore = staged
        return { ok: true, staged }
      }
      return fail('UNKNOWN', {}, 'Restore unavailable')
    } catch (error) {
      const code = errorCodeOf(error)
      return fail(code === 'UNKNOWN' ? 'BAD_TRAVELER' : code, {}, error)
    }
  }

  async function confirmRestore(
    { confirmed = false, confirmFn = null }: { confirmed?: boolean; confirmFn?: ((message: string) => unknown) | null } = {},
  ) {
    const staged = state.stagedRestore
    if (!staged) return fail('UNKNOWN', {}, 'No staged restore')
    let accepted = confirmed === true
    if (!accepted && confirmFn) {
      const message = t(locale(), 'traveler.confirmDialog', {
        newPk: (staged.newPk || '').slice(0, 16),
        currentPk: (staged.currentPk || '').slice(0, 16),
        claims: staged.outstandingClaims?.length ?? 0,
      })
      accepted = !!confirmFn(message)
    }
    if (!accepted) return { ok: false, code: 'CONSENT_REQUIRED', committed: false }
    try {
      const result = await store!.commitRestore(staged, { confirmed: true })
      state.stagedRestore = null
      const ctx = getContext()
      if (ctx.onProfileSwitch) ctx.onProfileSwitch('restored')
      notice(t(locale(), 'traveler.restoreDone'))
      return { ok: true, committed: true, result }
    } catch (error) {
      const code = errorCodeOf(error)
      return fail(code === 'UNKNOWN' ? 'BAD_TRAVELER' : code, {}, error)
    }
  }

  function cancelRestore() {
    const staged = state.stagedRestore
    state.stagedRestore = null
    if (staged && store?.cancelRestore) store.cancelRestore(staged)
    return { ok: true, committed: false }
  }

  async function backupTraveler(password: unknown) {
    try {
      const file = await store!.backup(password)
      return { ok: true, file }
    } catch (error) {
      const code = errorCodeOf(error)
      return fail(code === 'UNKNOWN' ? 'BAD_TRAVELER' : code, {}, error)
    }
  }

  function exportMap() {
    try {
      const text = sanitizeMapExport(store!.export())
      return { ok: true, text }
    } catch (error) {
      const code = errorCodeOf(error)
      return fail(code === 'UNKNOWN' ? 'BAD_IMPORT' : code, {}, error)
    }
  }

  async function stageImport(text: string) {
    const ctx = getContext()
    try {
      validateMapImport(text, { domain: store?.domain ?? null })
      const prepared = await store!.previewImport(text, { confirmed: true })
      state.pendingImport = {
        text,
        preview: prepared.preview,
        shared: !!ctx.shared,
      }
      return { ok: true, preview: prepared.preview }
    } catch (error) {
      const code = errorCodeOf(error)
      return fail(code === 'UNKNOWN' ? 'BAD_IMPORT' : code, { reason: (error as Error).message }, error)
    }
  }

  async function confirmImport(
    { confirmed = false, consent = false, confirmFn = null }: {
      confirmed?: boolean
      consent?: boolean
      confirmFn?: ((message: string) => unknown) | null
    } = {},
  ) {
    const pending = state.pendingImport
    if (!pending) return fail('CONSENT_REQUIRED')
    let accepted = confirmed === true || consent === true
    if (!accepted && confirmFn) {
      const msg =
        pending.shared
          ? 'Merge signed history into this atlas? The merged actions will also be shared on Freenet.'
          : 'Merge signed history into this atlas?'
      accepted = !!confirmFn(msg)
    }
    if (!accepted) return { ok: false, code: 'CONSENT_REQUIRED', committed: false }
    try {
      const result = await store!.import(pending.text, { confirmed: true })
      state.pendingImport = null
      notice(t(locale(), 'worlds.importDone'))
      return { ok: true, committed: true, result }
    } catch (error) {
      const code = errorCodeOf(error)
      return fail(code === 'UNKNOWN' ? 'BAD_IMPORT' : code, { reason: (error as Error).message }, error)
    }
  }

  function announceUnsent() {
    announcePending()
  }

  function local<R>(fn: (() => R) | undefined, { renderNow = true }: { renderNow?: boolean } = {}) {
    try {
      const result = typeof fn === 'function' ? fn() : undefined
      if (renderNow) render()
      return { ok: true, result }
    } catch (error) {
      const code = errorCodeOf(error)
      return fail(code, {}, error)
    }
  }

  return {
    local,
    state,
    actionsById,
    act,
    buy,
    cancelListing,
    selectListing,
    selectTarget,
    teleport,
    retry,
    stageRestore,
    confirmRestore,
    cancelRestore,
    backupTraveler,
    exportMap,
    stageImport,
    confirmImport,
    announceUnsent,
    guardSpend,
    getActionsById: () => actionsById,
    resetProfileScoped() {
      state.selectedListingId = null
      state.pendingImport = null
      state.lastActionId = null
      state.lastCorrection = null
      state.stagedRestore = null
      state.selectedTarget = null
      actionsById.clear()
    },
  }
}

