import React, { useMemo, useState } from 'react'
import { formatItCurrency, formatItPercent } from '../utils/formatters'
import TolSelector from './TolSelector'
import type { ProjectTolOption } from './SalTolBreakdownInput'

export interface WorksVariantTolEnriched {
  code: string
  short_description?: string
  weight_percent: number
  series_id?: string | null
  is_new?: boolean
}

export interface WorksVariantItem {
  id: string
  case_id: string
  sequence_no: number
  label: string
  variant_type: 'quantitative' | 'qualitative' | string
  approval_date: string
  approval_reference?: string | null
  new_contract_amount?: number | null
  new_base_works_amount?: number | null
  new_safety_costs_psc?: number | null
  new_tender_discount_percent?: number | null
  psc_allocation_method?: string | null
  tol_selections: Array<{
    code: string
    weight: number
    works_base_amount?: number | null
    safety_amount_psc?: number | null
    safety_incidence_percent?: number | null
  }>
  tols_enriched?: WorksVariantTolEnriched[]
  added_tol_codes?: string[]
  notes?: string | null
  is_locked: boolean
}

interface WorksVariantsPanelProps {
  caseId: string
  awardBasePeriod?: string | null
  contractAmount?: number | null
  effectiveContractAmount?: number | null
  worksMethod: 'tabella_b' | 'tabella_c'
  projectTols: ProjectTolOption[]
  variants: WorksVariantItem[]
  onUpdated: () => Promise<void>
  onError: (msg: string) => void
}

function formatDateIt(iso: string | null | undefined): string {
  if (!iso) return '—'
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso
}

export default function WorksVariantsPanel({
  caseId,
  awardBasePeriod,
  contractAmount,
  effectiveContractAmount,
  worksMethod,
  projectTols,
  variants,
  onUpdated,
  onError,
}: WorksVariantsPanelProps) {
  const [expanded, setExpanded] = useState(variants.length > 0)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<WorksVariantItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const [label, setLabel] = useState('')
  const [variantType, setVariantType] = useState<'quantitative' | 'qualitative'>('quantitative')
  const [approvalDate, setApprovalDate] = useState('')
  const [approvalRef, setApprovalRef] = useState('')
  const [newContractAmount, setNewContractAmount] = useState('')
  const [tolSelections, setTolSelections] = useState<Array<{ code: string; weight: number }>>([])
  const [notes, setNotes] = useState('')

  const prevTolsForEditing = useMemo(() => {
    if (!editing) {
      const last = variants[variants.length - 1]
      if (last) {
        return last.tol_selections.map(s => ({ code: s.code, weight: s.weight }))
      }
      return projectTols.map(t => ({ code: t.code, weight: t.weight_percent }))
    }
    const idx = variants.findIndex(v => v.id === editing.id)
    if (idx > 0) {
      return variants[idx - 1].tol_selections.map(s => ({ code: s.code, weight: s.weight }))
    }
    return projectTols.map(t => ({ code: t.code, weight: t.weight_percent }))
  }, [editing, variants, projectTols])

  const prevCodes = useMemo(() => prevTolsForEditing.map(t => t.code), [prevTolsForEditing])

  const openNewVariant = () => {
    const nextSeq = variants.reduce((m, v) => Math.max(m, v.sequence_no), 0) + 1
    const baseTols = prevTolsForEditing
    const lastDate = variants[variants.length - 1]?.approval_date || awardBasePeriod || new Date().toISOString().slice(0, 10)
    setEditing(null)
    setLabel(`Variante #${nextSeq}`)
    setVariantType('quantitative')
    setApprovalDate(lastDate.slice(0, 10))
    setApprovalRef('')
    setNewContractAmount('')
    setTolSelections(baseTols)
    setNotes('')
    setExpanded(true)
    setFormOpen(true)
    setFeedback(null)
  }

  const openEditVariant = (v: WorksVariantItem) => {
    setEditing(v)
    setLabel(v.label)
    setVariantType(v.variant_type === 'qualitative' ? 'qualitative' : 'quantitative')
    setApprovalDate(v.approval_date.slice(0, 10))
    setApprovalRef(v.approval_reference || '')
    setNewContractAmount(v.new_contract_amount != null ? String(v.new_contract_amount) : '')
    setTolSelections(v.tol_selections.map(s => ({ code: s.code, weight: s.weight })))
    setNotes(v.notes || '')
    setExpanded(true)
    setFormOpen(true)
    setFeedback(null)
  }

  const handleTypeChange = (nextType: 'quantitative' | 'qualitative') => {
    setVariantType(nextType)
    if (nextType === 'quantitative') {
      // Ferme le TOL precedenti (Art. 7 c. 1 lett. a): rimuove eventuali TOL nuove non presenti prima
      const retained = tolSelections.filter(s => prevCodes.includes(s.code))
      if (retained.length === 0) {
        setTolSelections(prevTolsForEditing)
      } else if (retained.length === prevTolsForEditing.length) {
        setTolSelections(retained)
      } else {
        setTolSelections(prevTolsForEditing)
      }
    }
  }

  const totalWeight = tolSelections.reduce((s, t) => s + (Number(t.weight) || 0), 0)
  const hasAddedNewTol = tolSelections.some(s => !prevCodes.includes(s.code))
  const hasDisallowedAddedTol = variantType === 'quantitative' && hasAddedNewTol
  const missingNewTolForQual = variantType === 'qualitative' && prevCodes.length > 0 && !hasAddedNewTol
  const missingPrevTolInTabC =
    worksMethod === 'tabella_c' && prevCodes.some(c => !tolSelections.some(s => s.code === c))
  const hasZeroWeightInTabC =
    worksMethod === 'tabella_c' && tolSelections.some(s => (Number(s.weight) || 0) <= 0)
  const dateBeforeAward = Boolean(awardBasePeriod && approvalDate && approvalDate < awardBasePeriod.slice(0, 10))

  const formValid =
    Boolean(approvalDate) &&
    !dateBeforeAward &&
    tolSelections.length > 0 &&
    Math.abs(totalWeight - 100) <= 0.05 &&
    !hasDisallowedAddedTol &&
    !missingNewTolForQual &&
    !missingPrevTolInTabC &&
    !hasZeroWeightInTabC &&
    (newContractAmount.trim() === '' || (parseFloat(newContractAmount) || 0) > 0)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formValid || busy) return
    setBusy(true)
    setFeedback(null)
    try {
      const amtVal = newContractAmount.trim() === '' ? null : parseFloat(newContractAmount)
      const payload: Record<string, unknown> = {
        label: label.trim() || undefined,
        variant_type: variantType,
        approval_date: approvalDate,
        approval_reference: approvalRef.trim() || null,
        new_contract_amount: amtVal,
        tol_selections: tolSelections,
        notes: notes.trim() || null,
      }
      if (editing && amtVal === null && editing.new_contract_amount != null) {
        payload.clear_new_contract_amount = true
      }
      const url = editing
        ? `/api/v1/cases/${caseId}/works-variants/${editing.id}`
        : `/api/v1/cases/${caseId}/works-variants`
      const res = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.detail || 'Errore salvataggio variante')
      setFormOpen(false)
      setEditing(null)
      setFeedback(
        `${body.variant?.label || 'Variante'} salvata · ${body.recalculated_count ?? 0} SAL ricalcolate` +
          ((body.waiting_count ?? 0) > 0 ? `, ${body.waiting_count} in attesa dati` : '') +
          ((body.planned_count ?? 0) > 0 ? `, ${body.planned_count} da ricalcolare` : '') +
          '. Le SAL già approvate restano ferme (Art. 7 c. 2).',
      )
      await onUpdated()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Errore salvataggio variante')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (v: WorksVariantItem) => {
    if (busy || !confirm(`Eliminare "${v.label}"? Le SAL non approvate collegate verranno riallineate.`)) return
    setBusy(true)
    setFeedback(null)
    try {
      const res = await fetch(`/api/v1/cases/${caseId}/works-variants/${v.id}`, {
        method: 'DELETE',
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.detail || 'Errore eliminazione variante')
      setFeedback('Variante eliminata e SAL non approvate riallineate.')
      await onUpdated()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Errore eliminazione variante')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      style={{
        background: 'var(--color-bg-card)',
        border: '1px solid var(--color-border-light)',
        borderRadius: 10,
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setExpanded(e => !e)}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 13.5,
              fontWeight: 700,
              color: 'var(--color-text-primary)',
            }}
          >
            <span>{expanded ? '▾' : '▸'}</span>
            <span>Varianti in corso d&apos;opera (Art. 7 Allegato II.2-bis)</span>
          </button>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 999,
              background: variants.length > 0 ? 'var(--color-bg-info)' : 'var(--color-bg-muted)',
              color: variants.length > 0 ? 'var(--color-text-info)' : 'var(--color-text-muted)',
            }}
          >
            {variants.length === 0 ? 'Nessuna variante' : `${variants.length} ${variants.length === 1 ? 'variante' : 'varianti'}`}
          </span>
          {effectiveContractAmount != null && contractAmount != null && Math.abs(effectiveContractAmount - contractAmount) > 0.01 && (
            <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
              Importo post-variante: <strong>{formatItCurrency(effectiveContractAmount)}</strong>
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={busy || projectTols.length === 0}
          onClick={openNewVariant}
          style={{
            padding: '5px 11px',
            borderRadius: 8,
            border: '1px solid var(--color-border-info)',
            background: 'var(--color-bg-info)',
            color: 'var(--color-text-info)',
            fontSize: 12,
            fontWeight: 700,
            cursor: busy || projectTols.length === 0 ? 'not-allowed' : 'pointer',
          }}
        >
          + Registra Variante
        </button>
      </div>

      {feedback && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--color-bg-success)',
            color: 'var(--color-text-success)',
            fontSize: 12,
          }}
        >
          {feedback}
        </div>
      )}

      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
            Le varianti ridefiniscono l&apos;indice sintetico a decorrere dagli stati di avanzamento successivi all&apos;approvazione (Art. 7, c. 2). Le somme già approvate sui SAL precedenti restano ferme.
          </div>

          {/* Voce Originaria */}
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 8,
              background: 'var(--color-bg-muted)',
              border: '1px solid var(--color-border-lighter)',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700 }}>0 · Configurazione originaria (Aggiudicazione)</span>
              {contractAmount != null && (
                <span style={{ fontFamily: 'monospace', fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                  {formatItCurrency(contractAmount)}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              {projectTols.map(t => (
                <span
                  key={t.code}
                  style={{
                    fontFamily: 'monospace',
                    fontSize: 11,
                    padding: '2px 7px',
                    borderRadius: 6,
                    background: 'var(--color-bg-card)',
                    border: '1px solid var(--color-border-light)',
                  }}
                >
                  {t.code}: {formatItPercent(t.weight_percent, { maxDecimals: 2 })}
                </span>
              ))}
            </div>
          </div>

          {/* Varianti registrate */}
          {variants.map(v => (
            <div
              key={v.id}
              style={{
                padding: '9px 10px',
                borderRadius: 8,
                background: 'var(--color-bg-card)',
                border: '1px solid var(--color-border-info)',
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong>{v.sequence_no} · {v.label}</strong>
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: v.variant_type === 'qualitative' ? '#f3e8ff' : 'var(--color-bg-info)',
                        color: v.variant_type === 'qualitative' ? '#6d28d9' : 'var(--color-text-info)',
                      }}
                    >
                      {v.variant_type === 'qualitative' ? 'Qualitativa (lett. b)' : 'Quantitativa (lett. a)'}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontFamily: 'monospace' }}>
                      Appr. {formatDateIt(v.approval_date)}
                    </span>
                    {v.is_locked && (
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', padding: '1px 6px', borderRadius: 999 }}>
                        SAL approvata (bloccata)
                      </span>
                    )}
                  </div>
                  {(v.approval_reference || v.new_contract_amount != null) && (
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>
                      {v.approval_reference ? `Atto: ${v.approval_reference}` : ''}
                      {v.approval_reference && v.new_contract_amount != null ? ' · ' : ''}
                      {v.new_contract_amount != null ? `Nuovo importo contrattuale: ${formatItCurrency(v.new_contract_amount)}` : ''}
                    </div>
                  )}
                </div>
                {!v.is_locked && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openEditVariant(v)}
                      style={{
                        padding: '3px 8px',
                        fontSize: 11,
                        borderRadius: 6,
                        border: '1px solid var(--color-border)',
                        background: 'var(--color-bg-card)',
                        cursor: 'pointer',
                      }}
                    >
                      Modifica
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDelete(v)}
                      style={{
                        padding: '3px 8px',
                        fontSize: 11,
                        borderRadius: 6,
                        border: '1px solid var(--color-border)',
                        background: 'var(--color-bg-card)',
                        color: 'var(--color-text-error)',
                        cursor: 'pointer',
                      }}
                    >
                      Elimina
                    </button>
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {(v.tols_enriched && v.tols_enriched.length > 0
                  ? v.tols_enriched
                  : v.tol_selections.map(s => ({ code: s.code, weight_percent: s.weight, is_new: false }))
                ).map(t => (
                  <span
                    key={t.code}
                    style={{
                      fontFamily: 'monospace',
                      fontSize: 11,
                      padding: '2px 7px',
                      borderRadius: 6,
                      background: t.is_new ? '#f3e8ff' : 'var(--color-bg-muted)',
                      border: `1px solid ${t.is_new ? '#d8b4fe' : 'var(--color-border-light)'}`,
                    }}
                  >
                    {t.code}: {formatItPercent(t.weight_percent, { maxDecimals: 2 })}
                    {t.is_new ? ' (+nuova)' : ''}
                  </span>
                ))}
              </div>
            </div>
          ))}

          {/* Form creazione / modifica Variante */}
          {formOpen && (
            <form
              onSubmit={handleSubmit}
              style={{
                padding: 14,
                borderRadius: 10,
                border: '1.5px solid var(--color-primary)',
                background: 'var(--color-bg-muted)',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <strong style={{ fontSize: 13.5 }}>
                {editing ? `Modifica ${editing.label}` : 'Nuova Variante in corso d’opera (Art. 7)'}
              </strong>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                {[
                  {
                    id: 'quantitative' as const,
                    title: 'Variante quantitativa (Art. 7, c. 1, lett. a)',
                    desc: 'Ferme le TOL esistenti: ridetermina solo i pesi percentuali.',
                  },
                  {
                    id: 'qualitative' as const,
                    title: 'Variante qualitativa (Art. 7, c. 1, lett. b)',
                    desc: 'Integra nuove TOL per nuove lavorazioni e ridetermina tutti i pesi.',
                  },
                ].map(opt => {
                  const active = variantType === opt.id
                  return (
                    <label
                      key={opt.id}
                      style={{
                        display: 'flex',
                        gap: 8,
                        alignItems: 'flex-start',
                        padding: '9px 10px',
                        borderRadius: 8,
                        border: active ? '1.5px solid var(--color-primary)' : '1px solid var(--color-border)',
                        background: active ? 'var(--color-bg-info)' : 'var(--color-bg-card)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="radio"
                        name="works_variant_type"
                        checked={active}
                        onChange={() => handleTypeChange(opt.id)}
                        style={{ marginTop: 2, accentColor: 'var(--color-primary)' }}
                      />
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 700 }}>{opt.title}</div>
                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>{opt.desc}</div>
                      </div>
                    </label>
                  )
                })}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                    Etichetta
                  </label>
                  <input
                    type="text"
                    value={label}
                    onChange={e => setLabel(e.target.value)}
                    placeholder="es. Variante #1"
                    style={{ width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', boxSizing: 'border-box', fontSize: 12.5 }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                    Data approvazione variante
                  </label>
                  <input
                    type="date"
                    required
                    value={approvalDate}
                    onChange={e => setApprovalDate(e.target.value)}
                    style={{ width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', boxSizing: 'border-box', fontSize: 12.5 }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                    Estremi atto approvazione
                  </label>
                  <input
                    type="text"
                    value={approvalRef}
                    onChange={e => setApprovalRef(e.target.value)}
                    placeholder="es. Det. n. 125/2026"
                    style={{ width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', boxSizing: 'border-box', fontSize: 12.5 }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                    Nuovo importo contrattuale (€, opz.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0.01}
                    value={newContractAmount}
                    onChange={e => setNewContractAmount(e.target.value)}
                    placeholder="lascia vuoto se invariato"
                    style={{ width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', boxSizing: 'border-box', fontSize: 12.5 }}
                  />
                </div>
              </div>

              {dateBeforeAward && (
                <div style={{ fontSize: 12, color: 'var(--color-text-error)', fontWeight: 600 }}>
                  La data di approvazione non può precedere l&apos;aggiudicazione ({formatDateIt(awardBasePeriod)}).
                </div>
              )}
              {missingNewTolForQual && (
                <div style={{ fontSize: 12, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', padding: '7px 10px', borderRadius: 8 }}>
                  <strong>Art. 7, c. 1, lett. b):</strong> per salvare una variante qualitativa seleziona almeno una nuova TOL rispetto alla configurazione precedente ({prevCodes.join(', ')}).
                </div>
              )}

              <div>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 6 }}>
                  {variantType === 'quantitative'
                    ? 'Rideterminazione pesi TOL esistenti (Art. 7, c. 1, lett. a)'
                    : 'Composizione TOL integrata e rideterminazione pesi (Art. 7, c. 1, lett. b)'}
                </div>
                <TolSelector
                  value={tolSelections}
                  onChange={setTolSelections}
                  multiSelect={true}
                  worksMethod={worksMethod}
                  forbidZeroWeight={worksMethod === 'tabella_c'}
                  restrictToCodes={variantType === 'quantitative' ? prevCodes : undefined}
                  lockExistingCodes={worksMethod === 'tabella_c'}
                />
              </div>

              <input
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Note tecniche sulla variante (opzionale)"
                style={{ width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', boxSizing: 'border-box', fontSize: 12 }}
              />

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => { setFormOpen(false); setEditing(null) }}
                  style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 12.5 }}
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  disabled={!formValid || busy}
                  style={{
                    padding: '7px 16px',
                    borderRadius: 8,
                    border: 'none',
                    background: formValid ? 'var(--color-primary)' : 'var(--color-bg-hover)',
                    color: formValid ? 'var(--color-primary-text)' : 'var(--color-text-light)',
                    cursor: !formValid || busy ? 'not-allowed' : 'pointer',
                    fontSize: 12.5,
                    fontWeight: 700,
                  }}
                >
                  {busy ? 'Salvataggio…' : editing ? 'Aggiorna variante' : 'Registra variante'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  )
}
