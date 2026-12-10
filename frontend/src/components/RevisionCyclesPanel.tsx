import React, { useEffect, useMemo, useState } from 'react'
import { cycleStatusLabel } from './utils'
import { formatItCurrency, formatItPercent } from '../utils/formatters'
import CycleVariationChart from './CycleVariationChart'
import CalculationResultSection from './CalculationResultSection'

export interface PlanReadinessItem {
  series_id: string
  name?: string
  status: string
  query_id?: string | null
  blocking?: boolean
}

export interface RevisionPlanSummary {
  id?: string
  frequency: string
  status?: string
  readiness?: PlanReadinessItem[]
  series?: Array<{ series_id: string; sdmx_query_id?: string | null }>
}

export interface RevisionCycleItem {
  id: string
  sequence_no: number
  base_period: string
  comparison_period: string
  amount: number | null
  status: string
  result_id?: string | null
  variation_percent?: number | null
  revision_amount?: number | null
  calculated_at?: string | null
  approved_at?: string | null
  approved_by?: string | null
  void_reason?: string | null
}

interface RevisionCyclesPanelProps {
  caseId: string
  planData: RevisionPlanSummary
  cycles: RevisionCycleItem[]
  selectedCycleId: string
  onSelectCycle: (cycle: RevisionCycleItem) => void | Promise<void>
  cycleAmount: number
  onChangeCycleAmount: (amount: number) => void
  onCyclesUpdated: () => Promise<void>
  onReportUpdated: (reportData: any) => void
  onError: (message: string) => void
  showRecalculateAll?: boolean
  thresholdPercent?: number | null
  reportData?: any
  reportLoading?: boolean
  onScrollToReport?: () => void
}

type CycleFilter = 'all' | 'past' | 'future'

const FREQ_LABELS: Record<string, string> = {
  monthly: 'Mensile',
  quarterly: 'Trimestrale',
  semiannual: 'Semestrale',
  annual: 'Annuale',
}

function currentYearMonth(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  return `${y}-${m}`
}

function getCycleHorizon(cycle: RevisionCycleItem, nowYm: string): 'past' | 'current' | 'future' {
  const compYm = (cycle.comparison_period || '').slice(0, 7)
  if (!compYm) return 'future'
  if (compYm < nowYm) return 'past'
  if (compYm === nowYm) return 'current'
  return 'future'
}

function statusBadgeStyle(status: string): React.CSSProperties {
  const base: React.CSSProperties = {
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 600,
    whiteSpace: 'nowrap',
  }
  switch (status) {
    case 'approved':
      return { ...base, background: 'var(--color-bg-success)', color: 'var(--color-text-success)' }
    case 'calculated':
      return { ...base, background: 'var(--color-bg-info)', color: 'var(--color-text-info)' }
    case 'void':
      return { ...base, background: 'var(--color-bg-error)', color: 'var(--color-text-error)' }
    default:
      return { ...base, background: 'var(--color-border-lighter)', color: 'var(--color-text-secondary)' }
  }
}

function horizonBadgeStyle(horizon: 'past' | 'current' | 'future'): React.CSSProperties {
  const base: React.CSSProperties = {
    display: 'inline-block',
    padding: '2px 7px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 600,
    whiteSpace: 'nowrap',
  }
  if (horizon === 'past') {
    return { ...base, background: 'var(--color-border-lighter)', color: 'var(--color-text-muted)' }
  }
  if (horizon === 'current') {
    return { ...base, background: 'var(--color-bg-info)', color: 'var(--color-text-info)' }
  }
  return { ...base, background: 'var(--color-bg-card)', color: 'var(--color-text-light)', border: '1px solid var(--color-border)' }
}

const horizonLabel = (h: 'past' | 'current' | 'future') =>
  h === 'past' ? 'Passato' : h === 'current' ? 'Corrente' : 'Futuro'

export default function RevisionCyclesPanel({
  caseId,
  planData,
  cycles,
  selectedCycleId,
  onSelectCycle,
  cycleAmount,
  onChangeCycleAmount,
  onCyclesUpdated,
  onReportUpdated,
  onError,
  showRecalculateAll = true,
  thresholdPercent,
  reportData,
  reportLoading = false,
  onScrollToReport,
}: RevisionCyclesPanelProps) {
  const [filter, setFilter] = useState<CycleFilter>('all')
  const [viewMode, setViewMode] = useState<'table' | 'chart'>('table')
  const [cycleBusy, setCycleBusy] = useState(false)
  const [approveModalOpen, setApproveModalOpen] = useState(false)
  const [approveName, setApproveName] = useState('')
  const [reopenModalOpen, setReopenModalOpen] = useState(false)
  const [reopenMotivation, setReopenMotivation] = useState('')
  const [recalcModalOpen, setRecalcModalOpen] = useState(false)
  const [recalcResult, setRecalcResult] = useState<{ calculated: number; waiting: number; skipped: number } | null>(null)
  const [refreshingData, setRefreshingData] = useState(false)
  const [refreshMsg, setRefreshMsg] = useState<{ status: 'done' | 'error'; text: string } | null>(null)
  const [resultModalCycleId, setResultModalCycleId] = useState<string | null>(null)

  useEffect(() => {
    if (!resultModalCycleId) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setResultModalCycleId(null)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [resultModalCycleId])

  const openCycleResultModal = (cycle: RevisionCycleItem) => {
    setResultModalCycleId(cycle.id)
    void onSelectCycle(cycle)
  }

  const sdmxRefreshInfo = useMemo(() => {
    const readiness = planData.readiness || []
    if (readiness.length > 0) {
      const missing = readiness.filter(r => !r.query_id)
      const queryIds = Array.from(new Set(readiness.map(r => r.query_id).filter((q): q is string => !!q)))
      return {
        canRefresh: queryIds.length > 0 && missing.length === 0,
        queryIds,
        missingSeries: missing.map(m => m.series_id),
      }
    }
    const seriesList = planData.series || []
    const queryIds = Array.from(new Set(seriesList.map(s => s.sdmx_query_id).filter((q): q is string => !!q)))
    const missing = seriesList.filter(s => !s.sdmx_query_id).map(s => s.series_id)
    return {
      canRefresh: seriesList.length > 0 && missing.length === 0 && queryIds.length > 0,
      queryIds,
      missingSeries: missing,
    }
  }, [planData])

  const nowYm = useMemo(() => currentYearMonth(), [])

  const summary = useMemo(() => {
    let calculatedCount = 0
    let pastCount = 0
    let futureCount = 0
    let totalRevision = 0
    for (const c of cycles) {
      const isDone = c.status === 'calculated' || c.status === 'approved'
      if (isDone) {
        calculatedCount += 1
        if (typeof c.revision_amount === 'number' && Number.isFinite(c.revision_amount)) {
          totalRevision += c.revision_amount
        }
      }
      const h = getCycleHorizon(c, nowYm)
      if (h === 'past' || h === 'current' || isDone) {
        pastCount += 1
      } else {
        futureCount += 1
      }
    }
    return { calculatedCount, pastCount, futureCount, totalRevision }
  }, [cycles, nowYm])

  const filteredCycles = useMemo(() => {
    if (filter === 'all') return cycles
    return cycles.filter(c => {
      const isDone = c.status === 'calculated' || c.status === 'approved'
      const h = getCycleHorizon(c, nowYm)
      if (filter === 'past') return h === 'past' || h === 'current' || isDone
      return h === 'future' && !isDone
    })
  }, [cycles, filter, nowYm])

  const selectedCycle = cycles.find(c => c.id === selectedCycleId) || null
  const freqLabel = FREQ_LABELS[planData.frequency] || planData.frequency

  const handleCalculateSelected = async () => {
    if (!selectedCycleId) return
    setCycleBusy(true)
    try {
      const res = await fetch(`/api/v1/cases/${caseId}/cycles/${selectedCycleId}/calculate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: cycleAmount }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.detail || 'Errore calcolo')
      await onCyclesUpdated()
      if (j.status === 'waiting_data') {
        setRefreshMsg({
          status: 'error',
          text: j.reason || 'Dati ISTAT mancanti per il periodo selezionato.',
        })
      } else {
        setRefreshMsg(null)
      }
      const rr = await fetch(`/api/v1/report/v2/cases/${caseId}?cycle=${selectedCycleId}`)
      if (rr.ok) onReportUpdated(await rr.json())
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Errore')
    } finally {
      setCycleBusy(false)
    }
  }

  const handleRecalculateAll = async () => {
    setCycleBusy(true)
    try {
      const res = await fetch(`/api/v1/cases/${caseId}/cycles/recalculate-all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: cycleAmount || undefined }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.detail || 'Errore')
      setRecalcResult({ calculated: j.calculated, waiting: j.waiting, skipped: j.skipped })
      setRecalcModalOpen(true)
      await onCyclesUpdated()
      if (selectedCycleId) {
        const rr = await fetch(`/api/v1/report/v2/cases/${caseId}?cycle=${selectedCycleId}`)
        if (rr.ok) onReportUpdated(await rr.json())
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Errore')
    } finally {
      setCycleBusy(false)
    }
  }

  const pollImportJob = async (jobId: string): Promise<Record<string, any>> => {
    const deadline = Date.now() + 15 * 60 * 1000
    while (Date.now() < deadline) {
      await new Promise<void>(r => setTimeout(r, 2500))
      const res = await fetch(`/api/v1/indices/import-jobs/${encodeURIComponent(jobId)}`)
      if (!res.ok) throw new Error('Errore nel controllo dell\'import ISTAT')
      const job = await res.json()
      if (job?.status === 'done') return job
      if (job?.status === 'error') throw new Error(job?.error || 'Errore importazione ISTAT')
    }
    throw new Error('Tempo scaduto: ISTAT non ha risposto entro 15 minuti.')
  }

  const handleRefreshIstatData = async () => {
    if (!sdmxRefreshInfo.canRefresh || refreshingData) return
    setRefreshingData(true)
    setRefreshMsg(null)
    try {
      let totalAdded = 0
      let totalUpdated = 0
      for (const qid of sdmxRefreshInfo.queryIds) {
        const res = await fetch(`/api/v1/indices/saved-queries/${encodeURIComponent(qid)}/run`, {
          method: 'POST',
        })
        if (!res.ok) {
          let detail = await res.text()
          try {
            const j = JSON.parse(detail)
            if (j?.detail) detail = j.detail
          } catch { /* ignore */ }
          throw new Error(detail || 'Errore avvio scarico dati ISTAT')
        }
        const body = await res.json()
        const jobId = String(body?.job_id ?? '')
        if (!jobId) throw new Error('job_id mancante')
        const job = await pollImportJob(jobId)
        const details = job?.result?.details
        totalAdded += Number(details?.added ?? 0) || 0
        totalUpdated += Number(details?.updated ?? 0) || 0
      }
      await onCyclesUpdated()

      if (selectedCycleId && cycleAmount > 0) {
        const calcRes = await fetch(`/api/v1/cases/${caseId}/cycles/${selectedCycleId}/calculate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: cycleAmount }),
        })
        const calcJson = await calcRes.json()
        if (!calcRes.ok) {
          throw new Error(calcJson.detail || 'Errore ricalcolo dopo aggiornamento')
        }
        await onCyclesUpdated()
        const rr = await fetch(`/api/v1/report/v2/cases/${caseId}?cycle=${selectedCycleId}`)
        if (rr.ok) onReportUpdated(await rr.json())

        if (calcJson.status === 'calculated') {
          setRefreshMsg({
            status: 'done',
            text: `Dati ISTAT aggiornati (${totalAdded} aggiunte, ${totalUpdated} aggiornate) e ciclo ricalcolato.`,
          })
        } else {
          setRefreshMsg({
            status: 'error',
            text: `Dati ISTAT aggiornati (${totalAdded} aggiunte, ${totalUpdated} aggiornate), ma il ciclo non è calcolabile: ${calcJson.reason || 'dati mancanti per i periodi richiesti.'}`,
          })
        }
      } else {
        setRefreshMsg({
          status: 'done',
          text: `Dati ISTAT aggiornati (${totalAdded} aggiunte, ${totalUpdated} aggiornate). Inserisci l'importo del periodo e clicca Calcola.`,
        })
      }
    } catch (e) {
      setRefreshMsg({
        status: 'error',
        text: e instanceof Error ? e.message : 'Errore aggiornamento dati ISTAT',
      })
    } finally {
      setRefreshingData(false)
    }
  }

  return (
    <div
      className="no-print"
      style={{
        marginTop: 24,
        padding: '16px 18px',
        borderRadius: 10,
        border: '1px solid var(--color-border-light)',
        background: 'var(--color-bg-muted)',
      }}
    >
      {/* Intestazione */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>
            Cicli di revisione ({freqLabel})
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
            {cycles.length} totali · {summary.calculatedCount} calcolati/approvati · Totale revisione maturata:{' '}
            <strong style={{ color: 'var(--color-text-primary)' }}>
              {summary.calculatedCount > 0 ? formatItCurrency(summary.totalRevision, { signed: true }) : '—'}
            </strong>
          </div>
        </div>
        {showRecalculateAll && (
          <button
            disabled={cycleBusy}
            onClick={handleRecalculateAll}
            style={{
              padding: '6px 12px',
              borderRadius: 8,
              border: '1px solid var(--color-border)',
              background: 'var(--color-bg-card)',
              color: 'var(--color-text-primary)',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600,
              opacity: cycleBusy ? 0.6 : 1,
            }}
          >
            Calcola tutti i cicli disponibili
          </button>
        )}
      </div>

      {/* Controlli ciclo selezionato */}
      <div
        style={{
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          flexWrap: 'wrap',
          padding: '10px 12px',
          borderRadius: 8,
          background: 'var(--color-bg-card)',
          border: '1px solid var(--color-border-light)',
          marginBottom: 12,
        }}
      >
        <select
          value={selectedCycleId}
          onChange={e => {
            const c = cycles.find(x => x.id === e.target.value)
            if (c) void onSelectCycle(c)
          }}
          style={{
            padding: '6px 10px',
            borderRadius: 8,
            border: '1px solid var(--color-border)',
            background: 'var(--color-bg-input)',
            color: 'var(--color-text-primary)',
            fontSize: 12,
          }}
        >
          {cycles.map(c => (
            <option key={c.id} value={c.id}>
              #{c.sequence_no} — {c.comparison_period?.slice(0, 7)} ({cycleStatusLabel(c.status)})
            </option>
          ))}
        </select>

        {selectedCycle && (
          <>
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
              Stato: <strong>{cycleStatusLabel(selectedCycle.status)}</strong>
            </span>
            {selectedCycle.status !== 'approved' && (
              <>
                <label style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Importo periodo €</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={cycleAmount || ''}
                  onChange={e => onChangeCycleAmount(parseFloat(e.target.value) || 0)}
                  style={{
                    width: 120,
                    padding: '6px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg-input)',
                    color: 'var(--color-text-primary)',
                    fontSize: 12,
                  }}
                />
                <button
                  disabled={cycleBusy || refreshingData}
                  onClick={handleCalculateSelected}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 8,
                    background: 'var(--color-primary)',
                    color: 'var(--color-primary-text)',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: 12,
                    fontWeight: 600,
                    opacity: (cycleBusy || refreshingData) ? 0.6 : 1,
                  }}
                >
                  Calcola
                </button>
                {selectedCycle.status === 'waiting_data' && (
                  sdmxRefreshInfo.canRefresh ? (
                    <button
                      type="button"
                      disabled={refreshingData || cycleBusy}
                      onClick={handleRefreshIstatData}
                      title="Scarica gli ultimi indici ISTAT tramite le query SDMX registrate"
                      style={{
                        padding: '6px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--color-border)',
                        background: 'var(--color-bg-card)',
                        color: 'var(--color-text-primary)',
                        cursor: (refreshingData || cycleBusy) ? 'not-allowed' : 'pointer',
                        fontSize: 12,
                        fontWeight: 600,
                        opacity: (refreshingData || cycleBusy) ? 0.6 : 1,
                      }}
                    >
                      {refreshingData ? 'Aggiornamento…' : 'Aggiorna'}
                    </button>
                  ) : (
                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                      Query SDMX non registrata{sdmxRefreshInfo.missingSeries.length > 0 ? ` (${sdmxRefreshInfo.missingSeries.join(', ')})` : ''}: scarico automatico non disponibile.
                    </span>
                  )
                )}
              </>
            )}
            {selectedCycle.status === 'calculated' && (
              <button
                disabled={cycleBusy}
                onClick={() => {
                  setApproveName('')
                  setApproveModalOpen(true)
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: 8,
                  background: 'var(--color-bg-success)',
                  color: 'var(--color-text-success)',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                Approva
              </button>
            )}
            {selectedCycle.status === 'approved' && (
              <button
                disabled={cycleBusy}
                onClick={() => {
                  setReopenMotivation('')
                  setReopenModalOpen(true)
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: 8,
                  background: 'var(--color-bg-card)',
                  color: 'var(--color-text-secondary)',
                  border: '1px solid var(--color-border)',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                Riapri
              </button>
            )}
          </>
        )}
      </div>

      {refreshMsg && (
        <div
          style={{
            marginBottom: 12,
            padding: '8px 12px',
            borderRadius: 8,
            fontSize: 12,
            background: refreshMsg.status === 'done' ? 'var(--color-bg-success)' : 'var(--color-bg-error)',
            color: refreshMsg.status === 'done' ? 'var(--color-text-success)' : 'var(--color-text-error)',
          }}
        >
          {refreshMsg.text}
        </div>
      )}

      {/* Selettore vista Tabella / Andamento (solo cicli mensili con almeno 2 cicli calcolati) */}
      {(() => {
        const chartableCount = cycles.filter(c => c.variation_percent != null).length
        const canShowChart = planData.frequency === 'monthly' && chartableCount >= 2
        const effectiveView = canShowChart ? viewMode : 'table'
        return (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
              {effectiveView === 'table' ? (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(
                    [
                      { key: 'all', label: `Tutti (${cycles.length})` },
                      { key: 'past', label: `Passati / Calcolati (${summary.pastCount})` },
                      { key: 'future', label: `Futuri / Pianificati (${summary.futureCount})` },
                    ] as const
                  ).map(tab => {
                    const active = filter === tab.key
                    return (
                      <button
                        key={tab.key}
                        onClick={() => setFilter(tab.key)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                          border: active ? '1px solid var(--color-primary)' : '1px solid var(--color-border)',
                          background: active ? 'var(--color-primary)' : 'var(--color-bg-card)',
                          color: active ? 'var(--color-primary-text)' : 'var(--color-text-secondary)',
                        }}
                      >
                        {tab.label}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                  Andamento variazioni mensili ({chartableCount} cicli calcolati)
                </div>
              )}

              {canShowChart && (
                <div
                  role="tablist"
                  aria-label="Modalità visualizzazione cicli"
                  style={{
                    display: 'inline-flex',
                    padding: 2,
                    borderRadius: 8,
                    background: 'var(--color-bg-muted)',
                    border: '1px solid var(--color-border-light)',
                    gap: 2,
                  }}
                >
                  {(
                    [
                      { key: 'table', label: 'Tabella' },
                      { key: 'chart', label: 'Andamento' },
                    ] as const
                  ).map(t => {
                    const active = effectiveView === t.key
                    return (
                      <button
                        key={t.key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setViewMode(t.key)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 6,
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                          border: 'none',
                          background: active ? 'var(--color-bg-card)' : 'transparent',
                          color: active ? 'var(--color-primary)' : 'var(--color-text-muted)',
                          boxShadow: active ? '0 1px 2px var(--color-shadow)' : 'none',
                        }}
                      >
                        {t.label}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {effectiveView === 'chart' ? (
              <CycleVariationChart
                cycles={cycles}
                thresholdPercent={thresholdPercent}
                selectedCycleId={selectedCycleId}
                onSelectCycle={openCycleResultModal}
              />
            ) : (
              <div
                style={{
                  background: 'var(--color-bg-card)',
                  borderRadius: 8,
                  border: '1px solid var(--color-border-light)',
                  overflowX: 'auto',
                  maxHeight: 360,
                  overflowY: 'auto',
                }}
              >
        {filteredCycles.length === 0 ? (
          <div style={{ padding: 16, fontSize: 12, color: 'var(--color-text-light)', textAlign: 'center', fontStyle: 'italic' }}>
            Nessun ciclo in questa vista.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ background: 'var(--color-bg-muted)', color: 'var(--color-text-muted)', textAlign: 'left' }}>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>#</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Periodo base</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Confronto</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Orizzonte</th>
                <th style={{ padding: '8px 10px', fontWeight: 600 }}>Stato</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Importo (€)</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Var. %</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Revisione (€)</th>
                <th style={{ padding: '8px 10px', fontWeight: 600, textAlign: 'right' }}>Dettaglio</th>
              </tr>
            </thead>
            <tbody>
              {filteredCycles.map(c => {
                const isSelected = c.id === selectedCycleId
                const horizon = getCycleHorizon(c, nowYm)
                return (
                  <tr
                    key={c.id}
                    onClick={() => openCycleResultModal(c)}
                    style={{
                      borderTop: '1px solid var(--color-border-light)',
                      cursor: 'pointer',
                      background: isSelected ? 'var(--color-bg-info)' : 'transparent',
                    }}
                  >
                    <td style={{ padding: '8px 10px', fontWeight: isSelected ? 700 : 500 }}>#{c.sequence_no}</td>
                    <td style={{ padding: '8px 10px', fontFamily: 'monospace' }}>{c.base_period?.slice(0, 7) || '—'}</td>
                    <td style={{ padding: '8px 10px', fontFamily: 'monospace', fontWeight: 600 }}>{c.comparison_period?.slice(0, 7) || '—'}</td>
                    <td style={{ padding: '8px 10px' }}>
                      <span style={horizonBadgeStyle(horizon)}>{horizonLabel(horizon)}</span>
                    </td>
                    <td style={{ padding: '8px 10px' }}>
                      <span style={statusBadgeStyle(c.status)}>{cycleStatusLabel(c.status)}</span>
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                      {c.amount != null ? formatItCurrency(c.amount) : '—'}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: c.variation_percent != null ? 600 : 400 }}>
                      {c.variation_percent != null ? formatItPercent(c.variation_percent, { decimals: 2, signed: true }) : '—'}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: c.revision_amount != null ? 700 : 400 }}>
                      {c.revision_amount != null ? formatItCurrency(c.revision_amount, { signed: true }) : '—'}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation()
                          openCycleResultModal(c)
                        }}
                        title={isSelected ? 'Mostra Risultato Calcolo del ciclo attivo' : 'Apri Risultato Calcolo del ciclo'}
                        style={{
                          padding: '3px 8px',
                          borderRadius: 6,
                          border: '1px solid var(--color-border)',
                          background: isSelected ? 'var(--color-primary)' : 'var(--color-bg-card)',
                          color: isSelected ? 'var(--color-primary-text)' : 'var(--color-text-secondary)',
                          cursor: 'pointer',
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        {isSelected ? 'Attivo' : 'Apri'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
              </div>
            )}
          </>
        )
      })()}

      {approveModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, width: 360, boxShadow: '0 4px 20px var(--color-shadow)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Approva ciclo</h3>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 4 }}>Approvato da</label>
            <input
              autoFocus
              value={approveName}
              onChange={e => setApproveName(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button onClick={() => setApproveModalOpen(false)} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer' }}>Annulla</button>
              <button
                disabled={!approveName.trim() || cycleBusy}
                onClick={async () => {
                  setCycleBusy(true)
                  try {
                    await fetch(`/api/v1/cases/${caseId}/cycles/${selectedCycleId}/approve`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ approved_by: approveName.trim() }),
                    })
                    setApproveModalOpen(false)
                    await onCyclesUpdated()
                  } catch (e) {
                    onError(e instanceof Error ? e.message : 'Errore')
                  } finally {
                    setCycleBusy(false)
                  }
                }}
                style={{ padding: '6px 12px', borderRadius: 8, background: 'var(--color-bg-success)', color: 'var(--color-text-success)', border: 'none', cursor: 'pointer', fontWeight: 600, opacity: (!approveName.trim() || cycleBusy) ? 0.6 : 1 }}
              >Approva</button>
            </div>
          </div>
        </div>
      )}

      {reopenModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, width: 400, boxShadow: '0 4px 20px var(--color-shadow)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Riapri ciclo</h3>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 4 }}>Motivazione</label>
            <textarea
              autoFocus
              value={reopenMotivation}
              onChange={e => setReopenMotivation(e.target.value)}
              rows={3}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button onClick={() => setReopenModalOpen(false)} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer' }}>Annulla</button>
              <button
                disabled={!reopenMotivation.trim() || cycleBusy}
                onClick={async () => {
                  setCycleBusy(true)
                  try {
                    await fetch(`/api/v1/cases/${caseId}/cycles/${selectedCycleId}/reopen`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ motivation: reopenMotivation.trim() }),
                    })
                    setReopenModalOpen(false)
                    await onCyclesUpdated()
                  } catch (e) {
                    onError(e instanceof Error ? e.message : 'Errore')
                  } finally {
                    setCycleBusy(false)
                  }
                }}
                style={{ padding: '6px 12px', borderRadius: 8, background: 'var(--color-bg-card)', color: 'var(--color-text-secondary)', border: '1px solid var(--color-border)', cursor: 'pointer', fontWeight: 600, opacity: (!reopenMotivation.trim() || cycleBusy) ? 0.6 : 1 }}
              >Riapri</button>
            </div>
          </div>
        </div>
      )}

      {recalcModalOpen && recalcResult && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, width: 360, boxShadow: '0 4px 20px var(--color-shadow)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Ricalcolo complessivo</h3>
            <ul style={{ margin: '0 0 16px', paddingLeft: 18, fontSize: 13, color: 'var(--color-text-primary)' }}>
              <li>Cicli calcolati: <strong>{recalcResult.calculated}</strong></li>
              <li>In attesa dati: <strong>{recalcResult.waiting}</strong></li>
              <li>Saltati: <strong>{recalcResult.skipped}</strong></li>
            </ul>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button onClick={() => setRecalcModalOpen(false)} style={{ padding: '6px 12px', borderRadius: 8, background: 'var(--color-primary)', color: 'var(--color-primary-text)', border: 'none', cursor: 'pointer', fontWeight: 600 }}>OK</button>
            </div>
          </div>
        </div>
      )}

      {resultModalCycleId && (() => {
        const modalCycle = cycles.find(c => c.id === resultModalCycleId)
        if (!modalCycle) return null
        const calcSection = Array.isArray(reportData?.sections)
          ? reportData.sections.find((s: any) => s.title === 'Risultato Calcolo')
          : null

        return (
          <div
            onClick={() => setResultModalCycleId(null)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.4)',
              backdropFilter: 'blur(6px)',
              WebkitBackdropFilter: 'blur(6px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 16,
              zIndex: 1000,
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cycle-result-modal-title"
              onClick={e => e.stopPropagation()}
              style={{
                background: 'var(--color-bg-card)',
                borderRadius: 14,
                width: '100%',
                maxWidth: 820,
                maxHeight: '88vh',
                display: 'flex',
                flexDirection: 'column',
                boxShadow: '0 12px 36px rgba(0,0,0,0.22)',
                border: '1px solid var(--color-border-light)',
                overflow: 'hidden',
              }}
            >
              {/* Modal Header */}
              <div
                style={{
                  padding: '16px 22px',
                  borderBottom: '1px solid var(--color-border-lighter)',
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <h3 id="cycle-result-modal-title" style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                      Risultato Calcolo — Ciclo #{modalCycle.sequence_no}
                    </h3>
                    <span style={statusBadgeStyle(modalCycle.status)}>
                      {cycleStatusLabel(modalCycle.status)}
                    </span>
                  </div>
                  <div style={{ marginTop: 4, fontSize: 12.5, color: 'var(--color-text-muted)', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                    <span>
                      Periodo: <strong style={{ color: 'var(--color-text-secondary)', fontFamily: 'monospace' }}>{modalCycle.base_period?.slice(0, 7) || '—'} → {modalCycle.comparison_period?.slice(0, 7) || '—'}</strong>
                    </span>
                    <span>
                      Importo periodo: <strong style={{ color: 'var(--color-text-secondary)' }}>{modalCycle.amount != null ? formatItCurrency(modalCycle.amount) : '—'}</strong>
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setResultModalCycleId(null)}
                  aria-label="Chiudi finestra"
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    border: '1px solid var(--color-border-light)',
                    background: 'var(--color-bg-card)',
                    color: 'var(--color-text-muted)',
                    fontSize: 18,
                    lineHeight: 1,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  ×
                </button>
              </div>

              {/* Modal Body */}
              <div style={{ padding: '20px 22px', overflowY: 'auto', flex: 1 }}>
                {reportLoading ? (
                  <div aria-busy="true" style={{ textAlign: 'center', padding: '36px 0', color: 'var(--color-text-muted)', fontSize: 13 }}>
                    Caricamento risultato calcolo...
                  </div>
                ) : calcSection ? (
                  <CalculationResultSection data={calcSection.data} embedded />
                ) : (
                  <div style={{ background: 'var(--color-bg-info)', border: '1px solid #bfdbfe', borderRadius: 8, padding: 16 }}>
                    <p style={{ color: 'var(--color-text-info)', margin: 0, fontSize: 13.5 }}>
                      Risultato del calcolo non ancora disponibile per questo ciclo.
                    </p>
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div
                style={{
                  padding: '12px 22px',
                  borderTop: '1px solid var(--color-border-lighter)',
                  background: 'var(--color-bg-muted)',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                {onScrollToReport && (
                  <button
                    type="button"
                    onClick={() => {
                      setResultModalCycleId(null)
                      onScrollToReport()
                    }}
                    style={{
                      padding: '7px 14px',
                      borderRadius: 8,
                      border: '1px solid var(--color-border)',
                      background: 'var(--color-bg-card)',
                      color: 'var(--color-text-secondary)',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Vai al report completo
                  </button>
                )}
                <button
                  type="button"
                  autoFocus
                  onClick={() => setResultModalCycleId(null)}
                  style={{
                    padding: '7px 16px',
                    borderRadius: 8,
                    border: 'none',
                    background: 'var(--color-primary)',
                    color: 'var(--color-primary-text)',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Chiudi
                </button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
