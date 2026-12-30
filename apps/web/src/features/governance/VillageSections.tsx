import { useState } from 'react'
import { selectors } from '@freeworld/game-runtime'
import type { RuntimeVillagePolicy } from '@freeworld/game-runtime'
import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'

const ROLES = ['Member', 'Builder', 'Steward', 'Visitor']
const PROJECT_DEFS = ['bridge', 'well', 'mill', 'communal_workshop', 'watchtower', 'community_hall']

function parseBundle(text: string): Record<string, number> | null {
  const out: Record<string, number> = {}
  for (const part of text.split(/[,\n]+/)) {
    const entry = part.trim()
    if (!entry) continue
    const match = /^([a-z0-9_-]+)\s*[:=]\s*(\d+)$/i.exec(entry)
    if (!match) return null
    const qty = Number(match[2])
    if (!Number.isFinite(qty) || qty < 1) return null
    out[match[1]] = qty
  }
  return Object.keys(out).length ? out : null
}

function bundleText(items: Record<string, number> | undefined): string {
  return Object.entries(items || {})
    .map(([item, qty]) => `${item}:${qty}`)
    .join(', ')
}

// Authoritative village/governance/project and party controls, rendered inside VillagePanel.
export function VillageGovernance() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const villages = selectors.selectVillages(state)
  const target = selectors.selectTargetTile(state)
  const tx = target.tile?.[0] ?? 0
  const tz = target.tile?.[1] ?? 8
  const [selectedId, setSelectedId] = useState('')
  const [foundId, setFoundId] = useState(`v${tx}_${tz}`.replace(/-/g, 'm'))
  const [foundName, setFoundName] = useState('Village')
  const [foundW, setFoundW] = useState('3')
  const [foundH, setFoundH] = useState('3')
  const [targetPk, setTargetPk] = useState('')
  const [role, setRole] = useState('Member')
  const [itemsText, setItemsText] = useState('wood:1')
  const [bundleTextValue, setBundleTextValue] = useState('wood:1')
  const [approver, setApprover] = useState('')
  const [expandX, setExpandX] = useState(String(tx + 1))
  const [expandZ, setExpandZ] = useState(String(tz))
  const [expandW, setExpandW] = useState('1')
  const [expandH, setExpandH] = useState('1')
  const [projectId, setProjectId] = useState('p1')
  const [projectDef, setProjectDef] = useState('well')
  const [projectX, setProjectX] = useState(String(tx + 1))
  const [projectZ, setProjectZ] = useState(String(tz + 1))
  const [projectRequired, setProjectRequired] = useState('wood:4, stone:2')
  const [activeProject, setActiveProject] = useState('')
  const [blockReason, setBlockReason] = useState('Blocked')
  const [policy, setPolicy] = useState<RuntimeVillagePolicy>({
    admission_open: true,
    visitor_harvest: false,
    visitor_build: false,
    visitor_storage: false,
    visitor_door: false,
    steward_recovery_ticks: 1000,
  })
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  const list = villages.villages
  const selected = list.find((v) => v.id === selectedId) ?? list[0] ?? null
  const villageId = selected?.id ?? ''
  const projectIdValue = activeProject || selected?.projects[0]?.id || ''
  const bundle = (text: string) => {
    const parsed = parseBundle(text)
    if (!parsed) runtime.notice(runtime.errText({ code: 'INVALID_INPUT' }))
    return parsed
  }
  return (
    <section aria-label={tr('village.title')} data-testid="village-governance">
      <h2>{tr('village.title')}</h2>
      <h3>{tr('village.found')}</h3>
      <div className="fw-pair">
        <label>
          {tr('village.id')}
          <input value={foundId} onChange={(e) => setFoundId(e.target.value)} autoComplete="off" />
        </label>
        <label>
          {tr('village.name')}
          <input
            value={foundName}
            onChange={(e) => setFoundName(e.target.value)}
            autoComplete="off"
          />
        </label>
      </div>
      <div className="fw-pair">
        <label>
          {tr('village.x')}
          <input type="number" value={tx} readOnly aria-label={tr('village.x')} />
        </label>
        <label>
          {tr('village.z')}
          <input type="number" value={tz} readOnly aria-label={tr('village.z')} />
        </label>
        <label>
          {tr('village.width')}
          <input type="number" min={1} value={foundW} onChange={(e) => setFoundW(e.target.value)} />
        </label>
        <label>
          {tr('village.height')}
          <input type="number" min={1} value={foundH} onChange={(e) => setFoundH(e.target.value)} />
        </label>
      </div>
      <div className="fw-buttons">
        <button
          type="button"
          onClick={() =>
            run(() =>
              runtime.commands.foundVillage({
                id: foundId.trim(),
                name: foundName.trim(),
                x: tx,
                z: tz,
                w: Number(foundW),
                h: Number(foundH),
              }),
            )
          }
        >
          {tr('village.found')}
        </button>
      </div>
      {list.length ? (
        <>
          <label>
            {tr('village.id')}
            <select
              value={villageId}
              onChange={(e) => {
                setSelectedId(e.target.value)
                setActiveProject('')
              }}
            >
              {list.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name || v.id} · {v.id}
                </option>
              ))}
            </select>
          </label>
          {selected ? (
            <div className="fw-row">
              <div>
                <b>
                  {selected.name} ({selected.id}) · {selected.myRole}
                </b>
                <small>
                  owner {selected.owner ? selectors.selectWho(state, selected.owner) : '—'} ·{' '}
                  {tr('village.treasury')}: {bundleText(selected.treasury) || '—'}
                </small>
                <small>
                  {tr('village.members')}:{' '}
                  {Object.entries(selected.roles || {})
                    .map(([pk, r]) => `${selectors.selectWho(state, pk)} (${r})`)
                    .join(', ')}
                </small>
                {(selected.membership_requests || []).length ? (
                  <small>
                    {tr('village.pendingRequests')}:{' '}
                    {(selected.membership_requests || [])
                      .map((pk) => selectors.selectWho(state, pk))
                      .join(', ')}
                  </small>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="fw-buttons">
            <button
              type="button"
              onClick={() => run(() => runtime.commands.joinVillage(villageId))}
            >
              {tr('village.join')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.requestVillage(villageId))}
            >
              {tr('village.request')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.leaveVillage(villageId))}
            >
              {tr('village.leave')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.acceptVillageOwner(villageId))}
            >
              {tr('village.acceptOwner')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.cancelVillageOwner(villageId))}
            >
              {tr('village.cancelOwner')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.recoverVillage(villageId))}
            >
              {tr('village.recover')}
            </button>
          </div>
          <label>
            {tr('village.target')}
            <input
              value={targetPk}
              onChange={(e) => setTargetPk(e.target.value)}
              autoComplete="off"
              placeholder="64-char public key"
            />
          </label>
          <div className="fw-pair">
            <label>
              {tr('village.role')}
              <select value={role} onChange={(e) => setRole(e.target.value)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() =>
                run(() => runtime.commands.approveVillage(villageId, targetPk.trim(), role))
              }
            >
              {tr('village.approve')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.rejectVillage(villageId, targetPk.trim()))}
            >
              {tr('village.reject')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.inviteVillage(villageId, targetPk.trim()))}
            >
              {tr('village.invite')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() =>
                run(() => runtime.commands.setVillageRole(villageId, targetPk.trim(), role))
              }
            >
              {tr('village.setRole')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => run(() => runtime.commands.kickVillage(villageId, targetPk.trim()))}
            >
              {tr('village.kick')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() =>
                run(() => runtime.commands.proposeVillageOwner(villageId, targetPk.trim()))
              }
            >
              {tr('village.proposeOwner')}
            </button>
          </div>
          <div className="fw-pair">
            <label>
              {tr('village.expand')} X
              <input type="number" value={expandX} onChange={(e) => setExpandX(e.target.value)} />
            </label>
            <label>
              {tr('village.z')}
              <input type="number" value={expandZ} onChange={(e) => setExpandZ(e.target.value)} />
            </label>
            <label>
              {tr('village.width')}
              <input
                type="number"
                min={1}
                value={expandW}
                onChange={(e) => setExpandW(e.target.value)}
              />
            </label>
            <label>
              {tr('village.height')}
              <input
                type="number"
                min={1}
                value={expandH}
                onChange={(e) => setExpandH(e.target.value)}
              />
            </label>
            <button
              type="button"
              onClick={() =>
                run(() =>
                  runtime.commands.expandVillage(
                    villageId,
                    Number(expandX),
                    Number(expandZ),
                    Number(expandW),
                    Number(expandH),
                  ),
                )
              }
            >
              {tr('village.expand')}
            </button>
          </div>
          <div className="fw-pair">
            <label>
              {tr('village.items')}
              <input value={itemsText} onChange={(e) => setItemsText(e.target.value)} />
            </label>
            <label>
              {tr('village.approver')}
              <input
                value={approver}
                onChange={(e) => setApprover(e.target.value)}
                autoComplete="off"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const b = bundle(itemsText)
                if (b) run(() => runtime.commands.depositVillage(villageId, b))
              }}
            >
              {tr('village.deposit')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() => {
                const b = bundle(itemsText)
                if (b)
                  run(() => runtime.commands.withdrawVillage(villageId, b, approver.trim() || null))
              }}
            >
              {tr('village.withdraw')}
            </button>
          </div>
          <h3>{tr('village.policy')}</h3>
          <label>
            <input
              type="checkbox"
              checked={policy.admission_open}
              onChange={(e) => setPolicy({ ...policy, admission_open: e.target.checked })}
            />{' '}
            {tr('village.policyOpen')}
          </label>
          <label>
            <input
              type="checkbox"
              checked={policy.visitor_harvest}
              onChange={(e) => setPolicy({ ...policy, visitor_harvest: e.target.checked })}
            />{' '}
            {tr('village.visitorHarvest')}
          </label>
          <label>
            <input
              type="checkbox"
              checked={policy.visitor_build}
              onChange={(e) => setPolicy({ ...policy, visitor_build: e.target.checked })}
            />{' '}
            {tr('village.visitorBuild')}
          </label>
          <label>
            <input
              type="checkbox"
              checked={policy.visitor_storage}
              onChange={(e) => setPolicy({ ...policy, visitor_storage: e.target.checked })}
            />{' '}
            {tr('village.visitorStorage')}
          </label>
          <label>
            <input
              type="checkbox"
              checked={policy.visitor_door}
              onChange={(e) => setPolicy({ ...policy, visitor_door: e.target.checked })}
            />{' '}
            {tr('village.visitorDoor')}
          </label>
          <label>
            {tr('village.recoveryTicks')}
            <input
              type="number"
              min={1}
              value={policy.steward_recovery_ticks}
              onChange={(e) =>
                setPolicy({ ...policy, steward_recovery_ticks: Number(e.target.value) })
              }
            />
          </label>
          <div className="fw-buttons">
            <button
              type="button"
              onClick={() => run(() => runtime.commands.setVillagePolicy(villageId, policy))}
            >
              {tr('village.savePolicy')}
            </button>
          </div>
          <h3>{tr('village.projects')}</h3>
          {(selected?.projects || []).map((project) => (
            <div className="fw-row" key={project.id}>
              <div>
                <b>
                  {project.id} · {project.definition_id} · {project.status}
                </b>
                <small>
                  {bundleText(project.funded) || '—'} / {bundleText(project.required) || '—'}
                  {project.blocked_reason ? ` · ${project.blocked_reason}` : ''}
                </small>
              </div>
              <button type="button" onClick={() => setActiveProject(project.id)}>
                {project.id}
              </button>
            </div>
          ))}
          <div className="fw-pair">
            <label>
              {tr('village.projectId')}
              <input
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label>
              {tr('village.projectDefinition')}
              <select value={projectDef} onChange={(e) => setProjectDef(e.target.value)}>
                {PROJECT_DEFS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr('village.x')}
              <input type="number" value={projectX} onChange={(e) => setProjectX(e.target.value)} />
            </label>
            <label>
              {tr('village.z')}
              <input type="number" value={projectZ} onChange={(e) => setProjectZ(e.target.value)} />
            </label>
            <label>
              {tr('village.required')}
              <input value={projectRequired} onChange={(e) => setProjectRequired(e.target.value)} />
            </label>
            <button
              type="button"
              onClick={() => {
                const req = parseBundle(projectRequired)
                if (!req) runtime.notice(runtime.errText({ code: 'INVALID_INPUT' }))
                else
                  run(() =>
                    runtime.commands.createVillageProject(villageId, {
                      id: projectId.trim(),
                      definition: projectDef,
                      x: Number(projectX),
                      z: Number(projectZ),
                      required: req,
                    }),
                  )
              }}
            >
              {tr('village.createProject')}
            </button>
          </div>
          <div className="fw-pair">
            <label>
              {tr('village.projectId')}
              <input
                value={projectIdValue}
                onChange={(e) => setActiveProject(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label>
              {tr('village.items')}
              <input value={bundleTextValue} onChange={(e) => setBundleTextValue(e.target.value)} />
            </label>
            <button
              type="button"
              onClick={() => {
                const b = bundle(bundleTextValue)
                if (b)
                  run(() =>
                    runtime.commands.contributeVillageProject(villageId, projectIdValue.trim(), b),
                  )
              }}
            >
              {tr('village.contribute')}
            </button>
            <button
              type="button"
              onClick={() =>
                run(() => runtime.commands.completeVillageProject(villageId, projectIdValue.trim()))
              }
            >
              {tr('village.completeProject')}
            </button>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() =>
                run(() => runtime.commands.cancelVillageProject(villageId, projectIdValue.trim()))
              }
            >
              {tr('village.cancelProject')}
            </button>
          </div>
          <div className="fw-pair">
            <label>
              {tr('village.blockReason')}
              <input value={blockReason} onChange={(e) => setBlockReason(e.target.value)} />
            </label>
            <button
              type="button"
              className="fw-btn-alt"
              onClick={() =>
                run(() =>
                  runtime.commands.blockVillageProject(
                    villageId,
                    projectIdValue.trim(),
                    blockReason.trim(),
                  ),
                )
              }
            >
              {tr('village.block')}
            </button>
          </div>
        </>
      ) : (
        <p>
          <small>{tr('village.title')}</small>
        </p>
      )}
    </section>
  )
}

export function PartySection() {
  const runtime = useRuntime()
  const state = useRuntimeStore((s) => s)
  const parties = selectors.selectParties(state)
  const [partyId, setPartyId] = useState('p1')
  const [capacity, setCapacity] = useState('4')
  const [targetPk, setTargetPk] = useState('')
  const tr = (key: string, params: Record<string, unknown> = {}) => runtime.tr(key, params)
  const run = (fn: () => Promise<unknown>) => {
    Promise.resolve(fn()).catch((error: unknown) => runtime.notice(runtime.errText(error)))
  }
  const selectedId = parties.myPartyId || parties.parties[0]?.id || partyId
  return (
    <section aria-label={tr('party.title')} data-testid="party-section">
      <h2>{tr('party.title')}</h2>
      <div className="fw-pair">
        <label>
          {tr('party.id')}
          <input value={partyId} onChange={(e) => setPartyId(e.target.value)} autoComplete="off" />
        </label>
        <label>
          {tr('party.capacity')}
          <input
            type="number"
            min={4}
            max={8}
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
          />
        </label>
        <button
          type="button"
          onClick={() => run(() => runtime.commands.createParty(partyId.trim(), Number(capacity)))}
        >
          {tr('party.create')}
        </button>
      </div>
      {parties.parties.map((party) => (
        <div className="fw-row" key={party.id}>
          <div>
            <b>
              {party.id} · {party.leader ? selectors.selectWho(state, party.leader) : ''}
            </b>
            <small>
              {tr('party.members')}:{' '}
              {(party.members || []).map((pk) => selectors.selectWho(state, pk)).join(', ')} ·{' '}
              {tr('party.invited')}:{' '}
              {(party.invited || []).map((pk) => selectors.selectWho(state, pk)).join(', ')}
            </small>
          </div>
        </div>
      ))}
      <div className="fw-pair">
        <label>
          {tr('party.id')}
          <input value={selectedId} readOnly aria-label={tr('party.id')} />
        </label>
        <label>
          {tr('village.target')}
          <input
            value={targetPk}
            onChange={(e) => setTargetPk(e.target.value)}
            autoComplete="off"
          />
        </label>
      </div>
      <div className="fw-buttons">
        <button
          type="button"
          onClick={() => run(() => runtime.commands.inviteParty(selectedId, targetPk.trim()))}
        >
          {tr('party.invite')}
        </button>
        <button type="button" onClick={() => run(() => runtime.commands.acceptParty(selectedId))}>
          {tr('party.accept')}
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => run(() => runtime.commands.kickParty(targetPk.trim()))}
        >
          {tr('party.kick')}
        </button>
        <button
          type="button"
          className="fw-btn-alt"
          onClick={() => run(() => runtime.commands.leaveParty())}
        >
          {tr('party.leave')}
        </button>
      </div>
    </section>
  )
}
