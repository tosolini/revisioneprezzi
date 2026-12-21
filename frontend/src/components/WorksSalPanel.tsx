import React, { useEffect, useMemo, useState } from 'react'
import { formatItCurrency, formatItNumber, formatItPercent } from '../utils/formatters'
import MonthYearPicker from './MonthYearPicker'
import SalTolBreakdownInput, {
  PreviousSalStats,
  ProjectTolOption,
  WorksSalTolBreakdown,
  buildDefaultTolBreakdown,
  isTolBreakdownValid,
  syncBreakdownWithProjectTols,
  tabellaCActivationText,
} from './SalTolBreakdownInput'
import WorksVariantsPanel, { WorksVariantItem } from './WorksVariantsPanel'
import WorksSalChart from './WorksSalChart'

export interface WorksSalItem {
  id: string
  case_id: string
  sequence_no: number
  label: string
  base_period: string
  period_start: string
  period_end: string
  months_count: number
  amount: number
  works_net_base_amount?: number | null
  safety_costs_sal?: number | null
  accounting_mode?: 'incremental' | 'cumulative' | string
  dl_activation_date?: string | null
  sal_type: 'monthly' | 'plurimensile' | string
  calculation_method?: 'tabella_b' | 'tabella_c' | string
  tol_breakdown?: WorksSalTolBreakdown | null
  variant_id?: string | null
  variant_override?: boolean
  variant_sequence_no?: number | null
  variant_label?: string | null
  variant_type?: string | null
  variant_approval_date?: string | null
  is_final: boolean
  notes?: string | null
  status: 'planned' | 'waiting_data' | 'calculated' | 'approved' | 'void' | string
  waiting_reason?: string | null
  result_id?: string | null
  snapshot_hash?: string | null
  base_value?: number | null
  comparison_value?: number | null
  revision_coefficient?: number | null
  variation_percent?: number | null
  project_comparison_value?: number | null
  project_revision_coefficient?: number | null
  project_variation_percent?: number | null
  project_threshold_exceeded?: boolean | null
  activation_status?: string | null
  threshold_percent?: number | null
  threshold_exceeded?: boolean | null
  excess_percent?: number | null
  recognition_percent?: number | null
  revision_amount?: number | null
  revision_type?: string | null
  calculated_at?: string | null
  approved_at?: string | null
  approved_by?: string | null
  void_reason?: string | null
  result?: any
}

export interface WorksSalSummary {
  case_id: string
  contract_amount?: number | null
  effective_contract_amount?: number | null
  base_works_amount?: number | null
  safety_costs_psc?: number | null
  tender_discount_percent?: number | null
  psc_allocation_method?: string | null
  project_weight_basis?: string | null
  determina_reference?: string | null
  allegato_i3_max_term_month?: string | null
  monitoring_cadence?: string | null
  has_cme_items?: boolean
  cme_items_count?: number
  award_base_period?: string | null
  effective_award_base_period?: string | null
  works_pre_tol: boolean
  works_calculation_method?: 'tabella_b' | 'tabella_c' | string
  tabella_c_motivation?: string | null
  project_tols?: ProjectTolOption[]
  variants_count?: number
  variants?: WorksVariantItem[]
  total_sal_amount: number
  progress_percent?: number | null
  exceeds_contract_amount: boolean
  total_revision_amount: number
  sals_count: number
  active_count: number
  calculated_count: number
  approved_count: number
  waiting_count: number
  planned_count: number
  void_count: number
  can_refresh_sdmx: boolean
  sdmx_query_ids: string[]
  missing_sdmx_series: string[]
}

interface WorksSalPanelProps {
  caseId: string
  summary: WorksSalSummary | null
  sals: WorksSalItem[]
  selectedSalId: string
  onSelectSal: (sal: WorksSalItem) => void | Promise<void>
  onSalsUpdated: (preferredSalId?: string) => Promise<void>
  onError: (message: string) => void
  thresholdPercent?: number | null
  legacySingleResult?: boolean
}

function nextMonthIso(ymd: string): string {
  const m = ymd.match(/^(\d{4})-(\d{2})/)
  if (!m) return ymd
  let y = parseInt(m[1], 10)
  let mo = parseInt(m[2], 10) + 1
  if (mo > 12) {
    mo = 1
    y += 1
  }
  return `${y}-${String(mo).padStart(2, '0')}-01`
}

function countMonths(startIso: string, endIso: string): number {
  const a = startIso.match(/^(\d{4})-(\d{2})/)
  const b = endIso.match(/^(\d{4})-(\d{2})/)
  if (!a || !b) return 0
  const diff = (parseInt(b[1], 10) - parseInt(a[1], 10)) * 12 + (parseInt(b[2], 10) - parseInt(a[2], 10)) + 1
  return diff > 0 ? diff : 0
}

function formatYm(iso: string | null | undefined): string {
  if (!iso) return '—'
  const m = iso.match(/^(\d{4})-(\d{2})/)
  return m ? `${m[2]}/${m[1]}` : iso
}

function salStatusLabel(status: string): string {
  switch (status) {
    case 'approved': return 'Approvata'
    case 'calculated': return 'Calcolata'
    case 'waiting_data': return 'In attesa dati'
    case 'void': return 'Annullata'
    default: return 'Pianificata'
  }
}

function salStatusBadge(status: string): React.CSSProperties {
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
    case 'waiting_data':
      return { ...base, background: 'var(--color-bg-warning, #fffbeb)', color: 'var(--color-text-warning, #92400e)' }
    case 'void':
      return { ...base, background: 'var(--color-bg-error)', color: 'var(--color-text-error)' }
    default:
      return { ...base, background: 'var(--color-border-lighter)', color: 'var(--color-text-secondary)' }
  }
}

export default function WorksSalPanel({
  caseId,
  summary,
  sals,
  selectedSalId,
  onSelectSal,
  onSalsUpdated,
  onError,
  thresholdPercent,
  legacySingleResult = false,
}: WorksSalPanelProps) {
  const [busy, setBusy] = useState(false)
  const [viewMode, setViewMode] = useState<'table' | 'chart'>('table')
  const [formOpen, setFormOpen] = useState(false)
  const [editingSal, setEditingSal] = useState<WorksSalItem | null>(null)
  const [formLabel, setFormLabel] = useState('')
  const [formStart, setFormStart] = useState('')
  const [formEnd, setFormEnd] = useState('')
  const [formAmount, setFormAmount] = useState('')
  const [formAccountingMode, setFormAccountingMode] = useState<'incremental' | 'cumulative'>('incremental')
  const [formCumulativeAmount, setFormCumulativeAmount] = useState('')
  const [formSafetyCostsSal, setFormSafetyCostsSal] = useState<number | null>(null)
  const [formDlActivationDate, setFormDlActivationDate] = useState('')
  const [formTolBreakdown, setFormTolBreakdown] = useState<WorksSalTolBreakdown | undefined>(undefined)
  const [formVariantChoice, setFormVariantChoice] = useState<string>('auto')
  const [formIsFinal, setFormIsFinal] = useState(false)
  const [formNotes, setFormNotes] = useState('')
  const [refreshingSdmx, setRefreshingSdmx] = useState(false)
  const [feedbackMsg, setFeedbackMsg] = useState<{ status: 'done' | 'error'; text: string } | null>(null)

  const [approveTarget, setApproveTarget] = useState<WorksSalItem | null>(null)
  const [approveName, setApproveName] = useState('')
  const [reopenTarget, setReopenTarget] = useState<WorksSalItem | null>(null)
  const [reopenMotivation, setReopenMotivation] = useState('')
  const [voidTarget, setVoidTarget] = useState<WorksSalItem | null>(null)
  const [voidReason, setVoidReason] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setApproveTarget(null)
        setReopenTarget(null)
        setVoidTarget(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const activeSals = useMemo(() => sals.filter(s => s.status !== 'void'), [sals])
  const chartableCount = useMemo(
    () => activeSals.filter(s => (s.status === 'calculated' || s.status === 'approved') && s.comparison_value != null).length,
    [activeSals],
  )
  const awardBase = summary?.effective_award_base_period || summary?.award_base_period || ''
  const isTabellaC = !summary?.works_pre_tol && summary?.works_calculation_method === 'tabella_c'
  const projectTols = useMemo<ProjectTolOption[]>(
    () => Array.isArray(summary?.project_tols) ? summary.project_tols : [],
    [summary?.project_tols],
  )
  const previousSalStats = useMemo<PreviousSalStats>(() => {
    const prior = activeSals.filter(s => !editingSal || s.sequence_no < editingSal.sequence_no)
    const prevBaseNetByTol: Record<string, number> = {}
    const prevQtyByCmeId: Record<string, number> = {}
    let prevSalAmountSum = 0
    let prevSafetyCostsSum = 0
    for (const ps of prior) {
      prevSalAmountSum = Number((prevSalAmountSum + (ps.amount || 0)).toFixed(2))
      prevSafetyCostsSum = Number((prevSafetyCostsSum + (ps.safety_costs_sal || 0)).toFixed(2))
      const tb = ps.tol_breakdown as unknown as {
        items?: Array<{ tol_code?: string; amount_base_net?: number | null; amount?: number | null }>
        cme_entries?: Array<{ cme_item_id?: string; quantity_period?: number | null }>
      } | null
      for (const it of tb?.items || []) {
        const amt = it.amount_base_net ?? it.amount
        if (it.tol_code && amt != null) {
          prevBaseNetByTol[it.tol_code] = Number(((prevBaseNetByTol[it.tol_code] || 0) + amt).toFixed(2))
        }
      }
      for (const ce of tb?.cme_entries || []) {
        if (ce.cme_item_id && ce.quantity_period != null) {
          prevQtyByCmeId[ce.cme_item_id] = Number(
            ((prevQtyByCmeId[ce.cme_item_id] || 0) + ce.quantity_period).toFixed(4),
          )
        }
      }
    }
    return { prevSalAmountSum, prevSafetyCostsSum, prevBaseNetByTol, prevQtyByCmeId }
  }, [activeSals, editingSal])
  const variants = useMemo<WorksVariantItem[]>(
    () => Array.isArray(summary?.variants) ? summary.variants : [],
    [summary?.variants],
  )
  const sortedVariants = useMemo(
    () => [...variants].sort((a, b) => a.approval_date.localeCompare(b.approval_date) || a.sequence_no - b.sequence_no),
    [variants],
  )
  const autoResolvedVariant = useMemo(() => {
    if (!formStart || sortedVariants.length === 0) return null
    let matched: WorksVariantItem | null = null
    for (const v of sortedVariants) {
      if (v.approval_date.slice(0, 10) <= formStart.slice(0, 10)) matched = v
    }
    return matched
  }, [formStart, sortedVariants])
  const selectedVariantObj = useMemo(() => {
    if (formVariantChoice === 'auto') return autoResolvedVariant
    if (formVariantChoice === 'origin') return null
    return variants.find(v => v.id === formVariantChoice) || null
  }, [formVariantChoice, autoResolvedVariant, variants])
  const effectiveFormTols = useMemo<ProjectTolOption[]>(() => {
    if (!selectedVariantObj) return projectTols
    if (Array.isArray(selectedVariantObj.tols_enriched) && selectedVariantObj.tols_enriched.length > 0) {
      return selectedVariantObj.tols_enriched.map(t => ({
        code: t.code,
        short_description: t.short_description,
        weight_percent: t.weight_percent,
      }))
    }
    return (selectedVariantObj.tol_selections || []).map(t => ({
      code: t.code,
      weight_percent: t.weight,
    }))
  }, [selectedVariantObj, projectTols])

  useEffect(() => {
    if (!formOpen || !isTabellaC) return
    setFormTolBreakdown(prev => syncBreakdownWithProjectTols(prev, effectiveFormTols))
  }, [formOpen, isTabellaC, effectiveFormTols])

  const openNewForm = () => {
    const nextSeq = sals.reduce((max, s) => Math.max(max, s.sequence_no), 0) + 1
    const lastActive = activeSals[activeSals.length - 1]
    const defaultStart = lastActive ? nextMonthIso(lastActive.period_end) : awardBase
    const contractAmt = summary?.effective_contract_amount ?? summary?.contract_amount ?? 0
    const remaining = contractAmt > 0 ? Math.max(0, Number((contractAmt - (summary?.total_sal_amount ?? 0)).toFixed(2))) : 0

    let defaultAutoTols = projectTols
    if (defaultStart && sortedVariants.length > 0) {
      let autoV: WorksVariantItem | null = null
      for (const v of sortedVariants) {
        if (v.approval_date.slice(0, 10) <= defaultStart.slice(0, 10)) autoV = v
      }
      if (autoV?.tols_enriched?.length) {
        defaultAutoTols = autoV.tols_enriched.map(t => ({
          code: t.code,
          short_description: t.short_description,
          weight_percent: t.weight_percent,
        }))
      }
    }

    setEditingSal(null)
    setFormLabel(`SAL #${nextSeq}`)
    setFormStart(defaultStart)
    setFormEnd(defaultStart)
    setFormAmount(remaining > 0 ? String(remaining) : '')
    setFormAccountingMode('incremental')
    setFormCumulativeAmount(remaining > 0 ? String(Number(((summary?.total_sal_amount ?? 0) + remaining).toFixed(2))) : '')
    setFormSafetyCostsSal(null)
    setFormDlActivationDate('')
    setFormVariantChoice('auto')
    setFormTolBreakdown(
      isTabellaC
        ? buildDefaultTolBreakdown(defaultAutoTols, summary?.has_cme_items ? 'cme_items' : 'amounts')
        : undefined,
    )
    setFormIsFinal(false)
    setFormNotes('')
    setFormOpen(true)
  }

  const openEditForm = (sal: WorksSalItem) => {
    setEditingSal(sal)
    setFormLabel(sal.label)
    setFormStart(sal.period_start)
    setFormEnd(sal.period_end)
    setFormAmount(String(sal.amount))
    const accMode = sal.accounting_mode === 'cumulative' ? 'cumulative' : 'incremental'
    setFormAccountingMode(accMode)
    const priorSum = activeSals
      .filter(s => s.sequence_no < sal.sequence_no)
      .reduce((sum, s) => sum + (s.amount || 0), 0)
    setFormCumulativeAmount(String(Number((priorSum + sal.amount).toFixed(2))))
    setFormSafetyCostsSal(sal.safety_costs_sal ?? null)
    setFormDlActivationDate(sal.dl_activation_date ? sal.dl_activation_date.slice(0, 10) : '')
    setFormVariantChoice(
      sal.variant_override
        ? (sal.variant_id || 'origin')
        : 'auto',
    )
    const targetVar = sal.variant_id ? variants.find(v => v.id === sal.variant_id) : null
    const editTols = targetVar?.tols_enriched?.length
      ? targetVar.tols_enriched.map(t => ({ code: t.code, short_description: t.short_description, weight_percent: t.weight_percent }))
      : projectTols
    setFormTolBreakdown(
      isTabellaC
        ? syncBreakdownWithProjectTols(sal.tol_breakdown || undefined, editTols)
        : undefined,
    )
    setFormIsFinal(sal.is_final)
    setFormNotes(sal.notes || '')
    setFormOpen(true)
  }

  const overlapWarning = useMemo(() => {
    if (!formOpen || !formStart || !formEnd || formEnd < formStart) return null
    const overlapping = activeSals.filter(s => {
      if (editingSal && s.id === editingSal.id) return false
      return !(formEnd < s.period_start || formStart > s.period_end)
    })
    if (overlapping.length === 0) return null
    return `Attenzione: il periodo si sovrappone con ${overlapping.map(s => `${s.label} (${formatYm(s.period_start)}–${formatYm(s.period_end)})`).join(', ')}.`
  }, [formOpen, formStart, formEnd, activeSals, editingSal])

  const monthsCount = formStart && formEnd && formEnd >= formStart ? countMonths(formStart, formEnd) : 0
  const effPeriodFromCum =
    formAccountingMode === 'cumulative' && formCumulativeAmount.trim() !== ''
      ? Number(((parseFloat(formCumulativeAmount) || 0) - previousSalStats.prevSalAmountSum).toFixed(2))
      : null
  const amountOk =
    formAccountingMode === 'cumulative'
      ? (effPeriodFromCum ?? 0) > 0
      : (parseFloat(formAmount) || 0) > 0
  const formValid =
    !!formStart &&
    !!formEnd &&
    (!awardBase || formStart >= awardBase) &&
    formEnd >= formStart &&
    amountOk &&
    (!isTabellaC || isTolBreakdownValid(formTolBreakdown, effectiveFormTols))

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formValid || busy) return
    setBusy(true)
    setFeedbackMsg(null)
    try {
      const payload: Record<string, unknown> = {
        label: formLabel.trim() || undefined,
        period_start: formStart,
        period_end: formEnd,
        accounting_mode: formAccountingMode,
        safety_costs_sal: formSafetyCostsSal,
        dl_activation_date: formDlActivationDate.trim() || null,
        is_final: formIsFinal,
        notes: formNotes.trim() || null,
        auto_calculate: true,
      }
      if (formAccountingMode === 'cumulative') {
        payload.cumulative_amount = parseFloat(formCumulativeAmount)
        if ((effPeriodFromCum ?? 0) > 0) payload.amount = effPeriodFromCum
      } else {
        payload.amount = parseFloat(formAmount)
      }
      if (formVariantChoice === 'auto') {
        payload.variant_override = false
        payload.variant_id = null
      } else if (formVariantChoice === 'origin') {
        payload.variant_override = true
        payload.variant_id = null
      } else {
        payload.variant_override = true
        payload.variant_id = formVariantChoice
      }
      if (isTabellaC) {
        payload.tol_breakdown = syncBreakdownWithProjectTols(formTolBreakdown, effectiveFormTols)
      }
      const url = editingSal
        ? `/api/v1/cases/${caseId}/works-sals/${editingSal.id}`
        : `/api/v1/cases/${caseId}/works-sals`
      const method = editingSal ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.detail || 'Errore salvataggio SAL')
      setFormOpen(false)
      setEditingSal(null)
      if (body.status === 'waiting_data') {
        setFeedbackMsg({
          status: 'error',
          text: body.reason || 'SAL salvata in attesa di dati ISTAT definitivi.',
        })
      } else {
        setFeedbackMsg({
          status: 'done',
          text: `${body.sal?.label || 'SAL'} calcolata con successo.`,
        })
      }
      await onSalsUpdated(body.sal?.id)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Errore salvataggio SAL')
    } finally {
      setBusy(false)
    }
  }

  const handleCalculateSingle = async (sal: WorksSalItem) => {
    if (busy) return
    setBusy(true)
    setFeedbackMsg(null)
    try {
      const res = await fetch(`/api/v1/cases/${caseId}/works-sals/${sal.id}/calculate`, {
        method: 'POST',
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.detail || 'Errore calcolo SAL')
      if (body.status === 'waiting_data') {
        setFeedbackMsg({
          status: 'error',
          text: body.reason || 'Dati ISTAT mancanti per il periodo selezionato.',
        })
      } else {
        setFeedbackMsg({ status: 'done', text: `${sal.label} ricalcolata.` })
      }
      await onSalsUpdated(sal.id)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Errore calcolo SAL')
    } finally {
      setBusy(false)
    }
  }

  const handleRecalculateAll = async () => {
    if (busy) return
    setBusy(true)
    setFeedbackMsg(null)
    try {
      const res = await fetch(`/api/v1/cases/${caseId}/works-sals/recalculate-all`, {
        method: 'POST',
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.detail || 'Errore ricalcolo SAL')
      setFeedbackMsg({
        status: body.waiting_data > 0 && body.calculated === 0 ? 'error' : 'done',
        text: `Ricalcolo completato: ${body.calculated} calcolate, ${body.waiting_data} in attesa dati.`,
      })
      await onSalsUpdated(selectedSalId || undefined)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Errore ricalcolo SAL')
    } finally {
      setBusy(false)
    }
  }

  const pollImportJob = async (jobId: string): Promise<Record<string, any>> => {
    const deadline = Date.now() + 15 * 60 * 1000
    while (Date.now() < deadline) {
      await new Promise<void>(r => setTimeout(r, 2500))
      const res = await fetch(`/api/v1/indices/import-jobs/${encodeURIComponent(jobId)}`)
      if (!res.ok) throw new Error('Errore nel controllo import ISTAT')
      const job = await res.json()
      if (job?.status === 'done') return job
      if (job?.status === 'error') throw new Error(job?.error || 'Errore importazione ISTAT')
    }
    throw new Error('Timeout aggiornamento ISTAT')
  }

  const handleRefreshSdmxAndRecalc = async () => {
    if (!summary?.can_refresh_sdmx || refreshingSdmx || busy) return
    setRefreshingSdmx(true)
    setFeedbackMsg(null)
    try {
      let totalAdded = 0
      let totalUpdated = 0
      for (const qid of summary.sdmx_query_ids) {
        const res = await fetch(`/api/v1/indices/saved-queries/${encodeURIComponent(qid)}/run`, {
          method: 'POST',
        })
        if (!res.ok) throw new Error('Errore avvio scarico dati ISTAT')
        const body = await res.json()
        const jobId = String(body?.job_id ?? '')
        if (!jobId) throw new Error('job_id mancante')
        const job = await pollImportJob(jobId)
        const details = job?.result?.details
        totalAdded += Number(details?.added ?? 0) || 0
        totalUpdated += Number(details?.updated ?? 0) || 0
      }
      const recalcRes = await fetch(`/api/v1/cases/${caseId}/works-sals/recalculate-all`, {
        method: 'POST',
      })
      const recalcBody = await recalcRes.json().catch(() => ({}))
      setFeedbackMsg({
        status: recalcBody.waiting_data > 0 && recalcBody.calculated === 0 ? 'error' : 'done',
        text: `Indici ISTAT aggiornati (${totalAdded} aggiunte, ${totalUpdated} aggiornate) · ${recalcBody.calculated ?? 0} SAL calcolate, ${recalcBody.waiting_data ?? 0} in attesa dati.`,
      })
      await onSalsUpdated(selectedSalId || undefined)
    } catch (err) {
      setFeedbackMsg({
        status: 'error',
        text: err instanceof Error ? err.message : 'Errore aggiornamento indici ISTAT',
      })
    } finally {
      setRefreshingSdmx(false)
    }
  }

  const handleDelete = async (sal: WorksSalItem) => {
    if (busy || !confirm(`Eliminare definitivamente "${sal.label}"?`)) return
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/cases/${caseId}/works-sals/${sal.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.detail || 'Errore eliminazione SAL')
      }
      await onSalsUpdated()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Errore eliminazione SAL')
    } finally {
      setBusy(false)
    }
  }

  const handleMigrateLegacy = async () => {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/cases/${caseId}/works-sals/migrate-legacy`, { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.detail || 'Errore conversione SAL')
      setFeedbackMsg({ status: 'done', text: 'Pratica convertita alla gestione multi-SAL.' })
      await onSalsUpdated(body.sals?.[0]?.id)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Errore conversione SAL')
    } finally {
      setBusy(false)
    }
  }

  if (legacySingleResult && sals.length === 0) {
    return (
      <div
        className="no-print"
        style={{
          marginBottom: 16,
          padding: '16px 18px',
          borderRadius: 12,
          border: '1.5px solid var(--color-border-info)',
          background: 'var(--color-bg-info)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ fontSize: 13, color: 'var(--color-text-info)', lineHeight: 1.45, maxWidth: 680 }}>
          <strong>Pratica lavori precedente al refactor multi-SAL:</strong> il calcolo esistente rimane consultabile qui sotto. Puoi convertirlo ora nella nuova gestione multi-SAL (Tabella B) per aggiungere nuovi stati di avanzamento.
        </div>
        <button
          type="button"
          onClick={() => void handleMigrateLegacy()}
          disabled={busy}
          style={{
            padding: '8px 14px',
            borderRadius: 8,
            border: 'none',
            background: 'var(--color-primary)',
            color: 'var(--color-primary-text)',
            fontSize: 12.5,
            fontWeight: 700,
            cursor: busy ? 'not-allowed' : 'pointer',
          }}
        >
          {busy ? 'Conversione…' : 'Converti in gestione multi-SAL'}
        </button>
      </div>
    )
  }

  const progressPct = summary?.progress_percent != null ? Math.min(100, Math.max(0, summary.progress_percent)) : null

  return (
    <div
      className="no-print"
      style={{
        padding: '18px 20px',
        borderRadius: 12,
        border: '1px solid var(--color-border-light)',
        background: 'var(--color-bg-muted)',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      {/* Intestazione e pulsanti */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 800, fontSize: 16, color: 'var(--color-text-primary)' }}>
              Stati di Avanzamento Lavori (SAL) Revisionali
            </div>
            {isTabellaC && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'var(--color-bg-info)',
                  border: '1px solid var(--color-border-info)',
                  color: 'var(--color-text-info)',
                }}
              >
                Metodologia alternativa · Tabella C (Art. 5, c. 5)
              </span>
            )}
          </div>
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
            {isTabellaC
              ? `Base 100 a ${formatYm(awardBase)} · verifica attivazione su IS progetto (tutte le TOL) e liquidazione su ISSAL specifico (sole TOL del SAL netto sicurezza).`
              : `Base 100 al mese di aggiudicazione (${formatYm(awardBase)}) · ogni SAL applica la media (o il valore mensile) sul proprio periodo di lavorazione.`}
          </div>
          {isTabellaC && summary?.tabella_c_motivation && (
            <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary)', marginTop: 3 }}>
              <strong>Determina a contrarre:</strong> {summary.tabella_c_motivation}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {summary && summary.waiting_count > 0 && summary.can_refresh_sdmx && (
            <button
              type="button"
              disabled={refreshingSdmx || busy}
              onClick={() => void handleRefreshSdmxAndRecalc()}
              style={{
                padding: '7px 12px',
                borderRadius: 8,
                border: '1px solid var(--color-border)',
                background: 'var(--color-bg-card)',
                color: 'var(--color-text-primary)',
                cursor: refreshingSdmx || busy ? 'not-allowed' : 'pointer',
                fontSize: 12,
                fontWeight: 600,
                opacity: refreshingSdmx || busy ? 0.6 : 1,
              }}
            >
              {refreshingSdmx ? 'Aggiornamento…' : '⟳ Aggiorna ISTAT e ricalcola'}
            </button>
          )}
          {activeSals.some(s => s.status !== 'approved') && (
            <button
              type="button"
              disabled={busy || refreshingSdmx}
              onClick={() => void handleRecalculateAll()}
              style={{
                padding: '7px 12px',
                borderRadius: 8,
                border: '1px solid var(--color-border)',
                background: 'var(--color-bg-card)',
                color: 'var(--color-text-primary)',
                cursor: busy || refreshingSdmx ? 'not-allowed' : 'pointer',
                fontSize: 12,
                fontWeight: 600,
                opacity: busy || refreshingSdmx ? 0.6 : 1,
              }}
            >
              Ricalcola tutte
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={openNewForm}
            style={{
              padding: '7px 14px',
              borderRadius: 8,
              border: 'none',
              background: 'var(--color-primary)',
              color: 'var(--color-primary-text)',
              cursor: busy ? 'not-allowed' : 'pointer',
              fontSize: 12.5,
              fontWeight: 700,
            }}
          >
            + Aggiungi SAL
          </button>
        </div>
      </div>

      {/* KPI Riepilogo Cumulato */}
      {summary && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 10,
          }}
        >
          <div style={{ background: 'var(--color-bg-card)', borderRadius: 10, padding: '10px 14px', border: '1px solid var(--color-border-light)' }}>
            <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
              {summary.effective_contract_amount != null && summary.contract_amount != null && Math.abs(summary.effective_contract_amount - summary.contract_amount) > 0.01
                ? 'Importo Contrattuale (post-variante)'
                : 'Importo Contrattuale'}
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--color-text-primary)' }}>
              {(summary.effective_contract_amount ?? summary.contract_amount) != null
                ? formatItCurrency(summary.effective_contract_amount ?? summary.contract_amount ?? 0)
                : '—'}
            </div>
            {summary.effective_contract_amount != null && summary.contract_amount != null && Math.abs(summary.effective_contract_amount - summary.contract_amount) > 0.01 && (
              <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)', marginTop: 2 }}>
                Originario: {formatItCurrency(summary.contract_amount)}
              </div>
            )}
          </div>
          <div style={{ background: 'var(--color-bg-card)', borderRadius: 10, padding: '10px 14px', border: '1px solid var(--color-border-light)' }}>
            <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
              Totale SAL Lavorati ({summary.active_count} SAL)
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--color-text-info)' }}>
              {formatItCurrency(summary.total_sal_amount)}
            </div>
            {progressPct != null && (
              <div style={{ marginTop: 4 }}>
                <div style={{ height: 5, borderRadius: 999, background: 'var(--color-border-lighter)', overflow: 'hidden' }}>
                  <div style={{ width: `${progressPct}%`, height: '100%', background: summary.exceeds_contract_amount ? '#f59e0b' : 'var(--color-primary)' }} />
                </div>
                <div style={{ fontSize: 10.5, color: summary.exceeds_contract_amount ? '#92400e' : 'var(--color-text-muted)', marginTop: 2 }}>
                  Avanzamento: {formatItPercent(summary.progress_percent ?? 0, { decimals: 1 })}
                  {summary.exceeds_contract_amount ? ' (supera importo contrattuale)' : ''}
                </div>
              </div>
            )}
          </div>
          <div style={{ background: 'var(--color-bg-card)', borderRadius: 10, padding: '10px 14px', border: '1px solid var(--color-border-light)' }}>
            <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Totale Revisione Maturata (SAL_rp)</div>
            <div
              style={{
                fontSize: 17,
                fontWeight: 800,
                color:
                  summary.total_revision_amount > 0
                    ? 'var(--color-text-revision-down)'
                    : summary.total_revision_amount < 0
                    ? 'var(--color-text-revision-up)'
                    : 'var(--color-text-primary)',
              }}
            >
              {summary.calculated_count + summary.approved_count > 0
                ? formatItCurrency(summary.total_revision_amount, { signed: true })
                : '—'}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)', marginTop: 2 }}>
              {summary.approved_count} approvate · {summary.calculated_count} calcolate · {summary.waiting_count} attesa dati
            </div>
          </div>
        </div>
      )}

      {/* Registro Varianti in corso d'opera (Art. 7 Allegato II.2-bis) */}
      {summary && !summary.works_pre_tol && (
        <WorksVariantsPanel
          caseId={caseId}
          awardBasePeriod={awardBase}
          contractAmount={summary.contract_amount}
          effectiveContractAmount={summary.effective_contract_amount}
          worksMethod={isTabellaC ? 'tabella_c' : 'tabella_b'}
          projectTols={projectTols}
          variants={variants}
          onUpdated={async () => {
            await onSalsUpdated(selectedSalId || undefined)
          }}
          onError={onError}
        />
      )}

      {/* Form Aggiungi / Modifica SAL */}
      {formOpen && (
        <form
          onSubmit={handleSaveForm}
          style={{
            background: 'var(--color-bg-card)',
            border: '1.5px solid var(--color-primary)',
            borderRadius: 10,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>
              {editingSal ? `Modifica ${editingSal.label}` : 'Nuova SAL revisionale'}
            </strong>
            {monthsCount > 0 && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: 'var(--color-bg-info)',
                  color: 'var(--color-text-info)',
                }}
              >
                {isTabellaC
                  ? (monthsCount === 1
                      ? 'SAL mensile (1 mese · Tabella C: IS progetto + ISSAL)'
                      : `SAL plurimensile (${monthsCount} mesi · Tabella C: media Base 100)`)
                  : (monthsCount === 1
                      ? 'SAL mensile (1 mese · Tabella B punto 6.a)'
                      : `SAL plurimensile (${monthsCount} mesi · Media Base 100 · Tabella B punto 6.b)`)}
              </span>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Etichetta SAL
              </label>
              <input
                type="text"
                value={formLabel}
                onChange={e => setFormLabel(e.target.value)}
                placeholder="es. SAL #1"
                style={{
                  width: '100%', padding: '9px 11px', borderRadius: 8, border: '1.5px solid var(--color-border)',
                  background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', fontSize: 13, boxSizing: 'border-box',
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                {formAccountingMode === 'cumulative'
                  ? 'Importo progressivo cumulato a tutto il SAL (€)'
                  : 'Importo SAL maturato (SAL_cp,x €)'}
              </label>
              {formAccountingMode === 'cumulative' ? (
                <>
                  <input
                    type="number"
                    step="0.01"
                    min={Number((previousSalStats.prevSalAmountSum + 0.01).toFixed(2))}
                    required
                    value={formCumulativeAmount}
                    onChange={e => {
                      const v = e.target.value
                      setFormCumulativeAmount(v)
                      const delta = Number(((parseFloat(v) || 0) - previousSalStats.prevSalAmountSum).toFixed(2))
                      if (delta > 0) setFormAmount(String(delta))
                    }}
                    placeholder="es. 250000,00"
                    style={{
                      width: '100%', padding: '9px 11px', borderRadius: 8, border: '1.5px solid var(--color-border)',
                      background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', fontSize: 13, boxSizing: 'border-box',
                    }}
                  />
                  <div style={{ fontSize: 10.5, color: 'var(--color-text-info)', marginTop: 3 }}>
                    SAL prec.: {formatItCurrency(previousSalStats.prevSalAmountSum)} · Quota periodo SAL_cp,x calcolata:{' '}
                    <strong>{formatItCurrency(effPeriodFromCum)}</strong>
                  </div>
                </>
              ) : (
                <>
                  <input
                    type="number"
                    step="0.01"
                    min={0.01}
                    required
                    value={formAmount}
                    onChange={e => {
                      setFormAmount(e.target.value)
                      const tot = Number((previousSalStats.prevSalAmountSum + (parseFloat(e.target.value) || 0)).toFixed(2))
                      setFormCumulativeAmount(String(tot))
                    }}
                    placeholder="es. 120000,00"
                    style={{
                      width: '100%', padding: '9px 11px', borderRadius: 8, border: '1.5px solid var(--color-border)',
                      background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', fontSize: 13, boxSizing: 'border-box',
                    }}
                  />
                  <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)', marginTop: 3 }}>
                    Comprensivo degli oneri di sicurezza e al lordo di recuperi/trattenute (Tab. B, p. 2 lett. b).
                  </div>
                </>
              )}
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Mese inizio lavorazione
              </label>
              <MonthYearPicker value={formStart} onChange={setFormStart} id="works-sal-start" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Mese fine lavorazione
              </label>
              <MonthYearPicker value={formEnd} onChange={setFormEnd} id="works-sal-end" />
            </div>
          </div>

          {awardBase && formStart && formStart < awardBase && (
            <div style={{ fontSize: 12, color: 'var(--color-text-error)', fontWeight: 600 }}>
              Il mese inizio SAL non può precedere il mese di aggiudicazione ({formatYm(awardBase)}).
            </div>
          )}
          {formStart && formEnd && formEnd < formStart && (
            <div style={{ fontSize: 12, color: 'var(--color-text-error)', fontWeight: 600 }}>
              Il mese fine SAL deve essere uguale o successivo al mese inizio.
            </div>
          )}
          {overlapWarning && (
            <div style={{ fontSize: 12, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', padding: '7px 10px', borderRadius: 8 }}>
              {overlapWarning}
            </div>
          )}

          {variants.length > 0 && (
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                Indice sintetico applicabile (Art. 7 Varianti)
              </label>
              <select
                value={formVariantChoice}
                onChange={e => setFormVariantChoice(e.target.value)}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--color-border)',
                  background: 'var(--color-bg-input)',
                  color: 'var(--color-text-primary)',
                  fontSize: 12.5,
                }}
              >
                <option value="auto">
                  Automatico per data SAL (applica: {autoResolvedVariant ? `${autoResolvedVariant.label} · appr. ${autoResolvedVariant.approval_date.slice(0, 10)}` : 'Configurazione originaria'})
                </option>
                <option value="origin">Forza: Configurazione originaria (Aggiudicazione)</option>
                {sortedVariants.map(v => (
                  <option key={v.id} value={v.id}>
                    Forza: {v.label} ({v.variant_type === 'qualitative' ? 'Qualitativa' : 'Quantitativa'} · appr. {v.approval_date.slice(0, 10)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {isTabellaC && (
            <>
              <SalTolBreakdownInput
                caseId={caseId}
                variantId={selectedVariantObj?.id}
                projectTols={effectiveFormTols}
                value={formTolBreakdown}
                onChange={setFormTolBreakdown}
                disabled={busy}
                accountingMode={formAccountingMode}
                onAccountingModeChange={nextMode => {
                  setFormAccountingMode(nextMode)
                  if (nextMode === 'cumulative' && formAmount) {
                    const cum = Number((previousSalStats.prevSalAmountSum + (parseFloat(formAmount) || 0)).toFixed(2))
                    setFormCumulativeAmount(String(cum))
                  }
                }}
                safetyCostsSal={formSafetyCostsSal}
                onSafetyCostsSalChange={setFormSafetyCostsSal}
                tenderDiscountPercent={
                  selectedVariantObj?.new_tender_discount_percent ?? summary?.tender_discount_percent ?? 0
                }
                declaredSalCpx={
                  formAccountingMode === 'cumulative'
                    ? (effPeriodFromCum ?? undefined)
                    : (parseFloat(formAmount) || undefined)
                }
                onApplyExpectedSalCpx={expected => {
                  setFormAccountingMode(prev => {
                    if (prev === 'cumulative') {
                      const cum = Number((previousSalStats.prevSalAmountSum + expected).toFixed(2))
                      setFormCumulativeAmount(String(cum))
                    }
                    return prev
                  })
                  setFormAmount(String(expected))
                }}
                previousStats={previousSalStats}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
                <label style={{ fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                  Data accertamento DL attivazione clausola (Art. 5 c. 2):
                </label>
                <input
                  type="date"
                  value={formDlActivationDate}
                  onChange={e => setFormDlActivationDate(e.target.value)}
                  style={{
                    padding: '5px 8px',
                    borderRadius: 7,
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg-input)',
                    fontSize: 12,
                  }}
                />
              </div>
            </>
          )}

          <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={formIsFinal} onChange={e => setFormIsFinal(e.target.checked)} />
              SAL Finale / Conto Finale
            </label>
            <input
              type="text"
              value={formNotes}
              onChange={e => setFormNotes(e.target.value)}
              placeholder="Note opzionali (es. riferimento certificato di pagamento)"
              style={{
                flex: 1, minWidth: 220, padding: '7px 10px', borderRadius: 8, border: '1px solid var(--color-border)',
                background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', fontSize: 12,
              }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              onClick={() => { setFormOpen(false); setEditingSal(null) }}
              style={{
                padding: '7px 14px', borderRadius: 8, border: '1px solid var(--color-border)',
                background: 'var(--color-bg-card)', color: 'var(--color-text-secondary)', cursor: 'pointer', fontSize: 12.5,
              }}
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={!formValid || busy}
              style={{
                padding: '7px 16px', borderRadius: 8, border: 'none',
                background: formValid ? 'var(--color-primary)' : 'var(--color-bg-hover)',
                color: formValid ? 'var(--color-primary-text)' : 'var(--color-text-light)',
                cursor: !formValid || busy ? 'not-allowed' : 'pointer',
                fontSize: 12.5, fontWeight: 700,
              }}
            >
              {busy ? 'Calcolo…' : editingSal ? 'Salva e ricalcola' : 'Inserisci e calcola SAL'}
            </button>
          </div>
        </form>
      )}

      {feedbackMsg && (
        <div
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            fontSize: 12,
            background: feedbackMsg.status === 'done' ? 'var(--color-bg-success)' : 'var(--color-bg-error)',
            color: feedbackMsg.status === 'done' ? 'var(--color-text-success)' : 'var(--color-text-error)',
            whiteSpace: 'pre-wrap',
          }}
        >
          {feedbackMsg.text}
        </div>
      )}

      {/* Selettore Tabella / Grafico Multi-SAL */}
      {chartableCount > 0 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <div
            role="tablist"
            aria-label="Modalità visualizzazione SAL"
            style={{
              display: 'inline-flex',
              padding: 2,
              borderRadius: 8,
              background: 'var(--color-bg-card)',
              border: '1px solid var(--color-border-light)',
              gap: 2,
            }}
          >
            {(['table', 'chart'] as const).map(mode => {
              const active = viewMode === mode
              return (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setViewMode(mode)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    border: 'none',
                    background: active ? 'var(--color-bg-info)' : 'transparent',
                    color: active ? 'var(--color-primary)' : 'var(--color-text-muted)',
                  }}
                >
                  {mode === 'table' ? 'Tabella SAL' : 'Grafico Multi-SAL'}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {viewMode === 'chart' && chartableCount > 0 ? (
        <WorksSalChart
          sals={sals}
          awardBasePeriod={awardBase}
          thresholdPercent={thresholdPercent}
          selectedSalId={selectedSalId}
          onSelectSal={onSelectSal}
        />
      ) : (
        <div
          style={{
            background: 'var(--color-bg-card)',
            borderRadius: 8,
            border: '1px solid var(--color-border-light)',
            overflowX: 'auto',
          }}
        >
          {sals.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: 13, color: 'var(--color-text-muted)' }}>
              Nessuna SAL ancora inserita. Clicca <strong>+ Aggiungi SAL</strong> per definire il primo periodo di lavorazione e calcolare la revisione prezzi.
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: 'var(--color-bg-offset)', color: 'var(--color-text-muted)', textAlign: 'left' }}>
                  <th style={{ padding: '8px 10px' }}>#</th>
                  <th style={{ padding: '8px 10px' }}>SAL</th>
                  <th style={{ padding: '8px 10px' }}>Periodo lavorazione</th>
                  <th style={{ padding: '8px 10px' }}>Stato</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Importo SAL_cp (€)</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>{isTabellaC ? 'ISSAL_px (IS)' : 'IS_px'}</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>{isTabellaC ? 'Coeff. SAL (Prog.)' : 'Coeff. (Var. %)'}</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>SAL_rp (€)</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Azioni</th>
                </tr>
              </thead>
              <tbody>
                {sals.map(sal => {
                  const isSel = sal.id === selectedSalId
                  return (
                    <tr
                      key={sal.id}
                      onClick={() => void onSelectSal(sal)}
                      style={{
                        borderTop: '1px solid var(--color-border-light)',
                        cursor: 'pointer',
                        background: isSel ? 'var(--color-bg-info)' : 'transparent',
                        opacity: sal.status === 'void' ? 0.55 : 1,
                      }}
                    >
                      <td style={{ padding: '8px 10px', fontWeight: isSel ? 700 : 500 }}>#{sal.sequence_no}</td>
                      <td style={{ padding: '8px 10px', fontWeight: 600 }}>
                        {sal.label}
                        {sal.is_final && (
                          <span style={{ marginLeft: 6, fontSize: 10, padding: '1px 5px', borderRadius: 4, background: 'var(--color-bg-offset)', border: '1px solid var(--color-border-light)' }}>
                            Finale
                          </span>
                        )}
                        {(sal.variant_label || variants.length > 0) && (
                          <span
                            style={{
                              display: 'block',
                              marginTop: 2,
                              fontSize: 10.5,
                              fontWeight: 600,
                              color: sal.variant_label ? 'var(--color-primary)' : 'var(--color-text-muted)',
                            }}
                          >
                            {sal.variant_label ? `${sal.variant_label}${sal.variant_override ? ' (forzata)' : ''}` : 'Originario'}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 10px', fontFamily: 'monospace' }}>
                        {sal.period_start === sal.period_end
                          ? formatYm(sal.period_start)
                          : `${formatYm(sal.period_start)} → ${formatYm(sal.period_end)}`}
                        <span style={{ display: 'block', fontSize: 10.5, fontFamily: 'inherit', color: 'var(--color-text-muted)' }}>
                          {sal.months_count === 1 ? 'Mensile (1 mese)' : `Plurimensile (${sal.months_count} mesi)`}
                        </span>
                      </td>
                      <td style={{ padding: '8px 10px' }}>
                        <span style={salStatusBadge(sal.status)}>{salStatusLabel(sal.status)}</span>
                      </td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                        {formatItCurrency(sal.amount)}
                      </td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'monospace' }}>
                        {sal.comparison_value != null ? formatItNumber(sal.comparison_value, { decimals: 4 }) : '—'}
                        {sal.project_comparison_value != null && (
                          <span style={{ display: 'block', fontSize: 10.5, color: 'var(--color-text-muted)' }}>
                            IS: {formatItNumber(sal.project_comparison_value, { decimals: 4 })}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                        {sal.variation_percent != null
                          ? `${sal.revision_coefficient != null ? formatItNumber(sal.revision_coefficient, { decimals: 4 }) + ' · ' : ''}${formatItPercent(sal.variation_percent, { decimals: 2, signed: true })}`
                          : '—'}
                        {sal.project_variation_percent != null && (
                          <span
                            title={tabellaCActivationText(sal.activation_status, sal.project_variation_percent, sal.variation_percent)}
                            style={{ display: 'block', fontSize: 10.5, fontFamily: 'inherit', fontWeight: 500, color: 'var(--color-text-muted)' }}
                          >
                            Prog.: {formatItPercent(sal.project_variation_percent, { decimals: 2, signed: true })}
                            {sal.activation_status && !sal.activation_status.startsWith('activated_') ? ' (non attivata)' : ''}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700 }}>
                        {sal.revision_amount != null ? formatItCurrency(sal.revision_amount, { signed: true }) : '—'}
                      </td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          {sal.status !== 'approved' && sal.status !== 'void' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleCalculateSingle(sal)}
                                disabled={busy}
                                style={actionBtnStyle}
                              >
                                Calcola
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditForm(sal)}
                                disabled={busy}
                                style={actionBtnStyle}
                              >
                                Modifica
                              </button>
                            </>
                          )}
                          {sal.status === 'calculated' && (
                            <button
                              type="button"
                              onClick={() => { setApproveName(''); setApproveTarget(sal) }}
                              disabled={busy}
                              style={{ ...actionBtnStyle, background: 'var(--color-bg-success)', color: 'var(--color-text-success)', borderColor: 'transparent' }}
                            >
                              Approva
                            </button>
                          )}
                          {sal.status === 'approved' && (
                            <button
                              type="button"
                              onClick={() => { setReopenMotivation(''); setReopenTarget(sal) }}
                              disabled={busy}
                              style={actionBtnStyle}
                            >
                              Riapri
                            </button>
                          )}
                          {sal.status !== 'approved' && sal.status !== 'void' && (
                            <button
                              type="button"
                              onClick={() => { setVoidReason(''); setVoidTarget(sal) }}
                              disabled={busy}
                              style={actionBtnStyle}
                            >
                              Annulla
                            </button>
                          )}
                          {sal.status !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(sal)}
                              disabled={busy}
                              style={{ ...actionBtnStyle, color: 'var(--color-text-error)' }}
                            >
                              Elimina
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Modale Approva */}
      {approveTarget && (
        <div style={modalBackdropStyle}>
          <div style={modalCardStyle}>
            <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Approva {approveTarget.label}</h3>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 4 }}>Approvato da (RUP / DL)</label>
            <input
              autoFocus
              value={approveName}
              onChange={e => setApproveName(e.target.value)}
              style={modalInputStyle}
            />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button type="button" onClick={() => setApproveTarget(null)} style={actionBtnStyle}>Annulla</button>
              <button
                type="button"
                disabled={!approveName.trim() || busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    const res = await fetch(`/api/v1/cases/${caseId}/works-sals/${approveTarget.id}/approve`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ approved_by: approveName.trim() }),
                    })
                    if (!res.ok) throw new Error('Errore approvazione SAL')
                    const idToKeep = approveTarget.id
                    setApproveTarget(null)
                    await onSalsUpdated(idToKeep)
                  } catch (err) {
                    onError(err instanceof Error ? err.message : 'Errore approvazione')
                  } finally {
                    setBusy(false)
                  }
                }}
                style={{ ...actionBtnStyle, background: 'var(--color-bg-success)', color: 'var(--color-text-success)', borderColor: 'transparent' }}
              >
                Approva
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale Riapri */}
      {reopenTarget && (
        <div style={modalBackdropStyle}>
          <div style={modalCardStyle}>
            <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Riapri {reopenTarget.label}</h3>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 4 }}>Motivazione (obbligatoria)</label>
            <input
              autoFocus
              value={reopenMotivation}
              onChange={e => setReopenMotivation(e.target.value)}
              style={modalInputStyle}
            />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button type="button" onClick={() => setReopenTarget(null)} style={actionBtnStyle}>Annulla</button>
              <button
                type="button"
                disabled={!reopenMotivation.trim() || busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    const res = await fetch(`/api/v1/cases/${caseId}/works-sals/${reopenTarget.id}/reopen`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ motivation: reopenMotivation.trim() }),
                    })
                    if (!res.ok) throw new Error('Errore riapertura SAL')
                    const idToKeep = reopenTarget.id
                    setReopenTarget(null)
                    await onSalsUpdated(idToKeep)
                  } catch (err) {
                    onError(err instanceof Error ? err.message : 'Errore riapertura')
                  } finally {
                    setBusy(false)
                  }
                }}
                style={{ ...actionBtnStyle, background: 'var(--color-primary)', color: 'var(--color-primary-text)', borderColor: 'transparent' }}
              >
                Riapri
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale Annulla SAL (void) */}
      {voidTarget && (
        <div style={modalBackdropStyle}>
          <div style={modalCardStyle}>
            <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Annulla {voidTarget.label}</h3>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 4 }}>Motivo annullamento</label>
            <input
              autoFocus
              value={voidReason}
              onChange={e => setVoidReason(e.target.value)}
              style={modalInputStyle}
            />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button type="button" onClick={() => setVoidTarget(null)} style={actionBtnStyle}>Chiudi</button>
              <button
                type="button"
                disabled={!voidReason.trim() || busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    const res = await fetch(`/api/v1/cases/${caseId}/works-sals/${voidTarget.id}/void`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ reason: voidReason.trim() }),
                    })
                    if (!res.ok) throw new Error('Errore annullamento SAL')
                    setVoidTarget(null)
                    await onSalsUpdated()
                  } catch (err) {
                    onError(err instanceof Error ? err.message : 'Errore annullamento')
                  } finally {
                    setBusy(false)
                  }
                }}
                style={{ ...actionBtnStyle, background: 'var(--color-bg-error)', color: 'var(--color-text-error)', borderColor: 'transparent' }}
              >
                Conferma annullamento
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const actionBtnStyle: React.CSSProperties = {
  padding: '4px 8px',
  borderRadius: 6,
  border: '1px solid var(--color-border)',
  background: 'var(--color-bg-card)',
  color: 'var(--color-text-secondary)',
  cursor: 'pointer',
  fontSize: 11,
  fontWeight: 600,
}

const modalBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(0,0,0,0.35)',
  backdropFilter: 'blur(6px)',
  WebkitBackdropFilter: 'blur(6px)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 1000,
}

const modalCardStyle: React.CSSProperties = {
  background: 'var(--color-bg-card)',
  padding: 24,
  borderRadius: 12,
  width: 380,
  maxWidth: '92vw',
  boxShadow: '0 4px 20px var(--color-shadow)',
}

const modalInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid var(--color-border)',
  background: 'var(--color-bg-input)',
  color: 'var(--color-text-primary)',
  boxSizing: 'border-box',
}
