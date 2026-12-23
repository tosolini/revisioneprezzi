import { useEffect, useMemo, useState } from 'react'
import { formatItCurrency, formatItPercent } from '../utils/formatters'

export interface WorksSalTolItem {
  tol_code: string
  amount?: number | null
  amount_base_net?: number | null
  cumulative_amount?: number | null
  weight_percent?: number | null
}

export interface WorksSalCmeEntry {
  cme_item_id: string
  item_code?: string
  description?: string
  unit?: string | null
  tol_code?: string
  unit_price_base?: number
  quantity_period?: number | null
  quantity_cumulative?: number | null
  amount_base_period?: number | null
}

export interface CmeCatalogItem {
  id: string
  line_no: number
  item_code: string
  description: string
  unit?: string | null
  quantity_planned: number
  unit_price_base: number
  amount_base: number
  tol_code: string
}

export interface WorksSalTolBreakdown {
  mode: 'cme_items' | 'amounts' | 'weights'
  accounting_mode?: 'incremental' | 'cumulative'
  is_manual_estimate?: boolean
  total_net_amount?: number | null
  safety_costs_sal?: number | null
  cumulative_safety_costs?: number | null
  cumulative_sal_cpx?: number | null
  cme_entries?: WorksSalCmeEntry[]
  items: WorksSalTolItem[]
}

export interface ProjectTolOption {
  code: string
  short_description?: string
  weight_percent: number
}

export interface PreviousSalStats {
  prevSalAmountSum: number
  prevSafetyCostsSum: number
  prevBaseNetByTol: Record<string, number>
  prevQtyByCmeId: Record<string, number>
}

export function buildDefaultTolBreakdown(
  projectTols: ProjectTolOption[],
  mode: 'cme_items' | 'amounts' | 'weights' = 'amounts',
): WorksSalTolBreakdown {
  return {
    mode,
    accounting_mode: 'incremental',
    is_manual_estimate: mode === 'weights',
    cme_entries: [],
    items: projectTols.map(t => ({
      tol_code: t.code,
      amount: mode === 'amounts' ? 0 : null,
      amount_base_net: mode === 'amounts' ? 0 : null,
      weight_percent: mode === 'weights' ? t.weight_percent : 0,
    })),
  }
}

export function syncBreakdownWithProjectTols(
  current: WorksSalTolBreakdown | undefined,
  projectTols: ProjectTolOption[],
): WorksSalTolBreakdown {
  if (!current) return buildDefaultTolBreakdown(projectTols, 'amounts')
  const byCode = new Map<string, WorksSalTolItem>()
  for (const it of current.items || []) {
    byCode.set(it.tol_code, it)
  }
  const mode: 'cme_items' | 'amounts' | 'weights' =
    current.mode === 'cme_items'
      ? 'cme_items'
      : current.mode === 'weights'
        ? 'weights'
        : 'amounts'
  return {
    mode,
    accounting_mode: current.accounting_mode || 'incremental',
    is_manual_estimate: mode === 'weights',
    total_net_amount: current.total_net_amount ?? null,
    safety_costs_sal: current.safety_costs_sal ?? null,
    cumulative_safety_costs: current.cumulative_safety_costs ?? null,
    cumulative_sal_cpx: current.cumulative_sal_cpx ?? null,
    cme_entries: Array.isArray(current.cme_entries) ? current.cme_entries : [],
    items: projectTols.map(t => {
      const existing = byCode.get(t.code)
      const amtVal = existing?.amount_base_net ?? existing?.amount ?? 0
      return {
        tol_code: t.code,
        amount: mode === 'weights' ? null : amtVal,
        amount_base_net: mode === 'weights' ? null : amtVal,
        cumulative_amount: existing?.cumulative_amount ?? null,
        weight_percent: existing?.weight_percent ?? (mode === 'weights' ? t.weight_percent : 0),
      }
    }),
  }
}

export function computeNormalizedAmountsWeights(items: WorksSalTolItem[]): Map<string, number> {
  const total = items.reduce(
    (s, it) => s + Math.max(0, Number(it.amount_base_net ?? it.amount) || 0),
    0,
  )
  const map = new Map<string, number>()
  if (total <= 0) {
    items.forEach(it => map.set(it.tol_code, 0))
    return map
  }
  let maxCode = items[0]?.tol_code || ''
  let maxAmt = -1
  let sum = 0
  for (const it of items) {
    const amt = Math.max(0, Number(it.amount_base_net ?? it.amount) || 0)
    const w = Number(((amt / total) * 100).toFixed(4))
    map.set(it.tol_code, w)
    sum += w
    if (amt > maxAmt) {
      maxAmt = amt
      maxCode = it.tol_code
    }
  }
  if (maxCode && Math.abs(100 - sum) > 0) {
    map.set(maxCode, Number(((map.get(maxCode) || 0) + (100 - sum)).toFixed(4)))
  }
  return map
}

export function isTolBreakdownValid(
  breakdown: WorksSalTolBreakdown | undefined,
  projectTols: ProjectTolOption[],
): boolean {
  if (projectTols.length === 0) return false
  const synced = syncBreakdownWithProjectTols(breakdown, projectTols)
  if (synced.mode === 'cme_items') {
    const entries = synced.cme_entries || []
    const validEntries = entries.some(
      e => (Number(e.quantity_period) || 0) > 0 || (Number(e.amount_base_period) || 0) > 0,
    )
    const totalAmt = synced.items.reduce(
      (s, it) => s + (Number(it.amount_base_net ?? it.amount) || 0),
      0,
    )
    return validEntries || totalAmt > 0
  }
  if (synced.mode === 'amounts') {
    const totalAmt = synced.items.reduce(
      (s, it) => s + (Number(it.amount_base_net ?? it.amount) || 0),
      0,
    )
    const hasNegative = synced.items.some(
      it => (Number(it.amount_base_net ?? it.amount) || 0) < 0,
    )
    return !hasNegative && totalAmt > 0
  }
  const totalWt = synced.items.reduce((s, it) => s + (Number(it.weight_percent) || 0), 0)
  const hasPositive = synced.items.some(it => (Number(it.weight_percent) || 0) > 0)
  const hasOutOfRange = synced.items.some(it => {
    const w = Number(it.weight_percent) || 0
    return w < 0 || w > 100
  })
  return !hasOutOfRange && hasPositive && Math.abs(totalWt - 100) <= 0.05
}

interface SalTolBreakdownInputProps {
  caseId?: string
  variantId?: string | null
  projectTols: ProjectTolOption[]
  value: WorksSalTolBreakdown | undefined
  onChange: (next: WorksSalTolBreakdown) => void
  disabled?: boolean
  accountingMode?: 'incremental' | 'cumulative'
  onAccountingModeChange?: (mode: 'incremental' | 'cumulative') => void
  safetyCostsSal?: number | null
  onSafetyCostsSalChange?: (val: number | null) => void
  tenderDiscountPercent?: number | null
  declaredSalCpx?: number | null
  onApplyExpectedSalCpx?: (expected: number) => void
  previousStats?: PreviousSalStats
}

export default function SalTolBreakdownInput({
  caseId,
  variantId,
  projectTols,
  value,
  onChange,
  disabled = false,
  accountingMode,
  onAccountingModeChange,
  safetyCostsSal,
  onSafetyCostsSalChange,
  tenderDiscountPercent = 0,
  declaredSalCpx,
  onApplyExpectedSalCpx,
  previousStats,
}: SalTolBreakdownInputProps) {
  const [cmeCatalog, setCmeCatalog] = useState<CmeCatalogItem[]>([])
  const [cmeLoaded, setCmeLoaded] = useState(false)

  useEffect(() => {
    if (!caseId) {
      setCmeCatalog([])
      setCmeLoaded(true)
      return
    }
    const qs = variantId ? `?variant_id=${encodeURIComponent(variantId)}` : ''
    fetch(`/api/v1/cases/${caseId}/works-cme${qs}`)
      .then(r => (r.ok ? r.json() : null))
      .then(body => {
        if (body && Array.isArray(body.items)) {
          setCmeCatalog(body.items as CmeCatalogItem[])
        }
      })
      .catch(() => {})
      .finally(() => setCmeLoaded(true))
  }, [caseId, variantId])

  const synced = syncBreakdownWithProjectTols(value, projectTols)
  const mode = synced.mode
  const effAccountingMode = accountingMode || synced.accounting_mode || 'incremental'
  const prevQtyMap = previousStats?.prevQtyByCmeId || {}
  const prevTolAmtMap = previousStats?.prevBaseNetByTol || {}
  const prevSafetySum = previousStats?.prevSafetyCostsSum || 0

  const normWeights = useMemo(
    () =>
      mode === 'weights'
        ? new Map(synced.items.map(it => [it.tol_code, Number(it.weight_percent) || 0]))
        : computeNormalizedAmountsWeights(synced.items),
    [mode, synced.items],
  )

  const totalNetAmt = synced.items.reduce(
    (s, it) => s + Math.max(0, Number(it.amount_base_net ?? it.amount) || 0),
    0,
  )
  const totalWt = synced.items.reduce(
    (s, it) => s + Math.max(0, Number(it.weight_percent) || 0),
    0,
  )
  const valid = isTolBreakdownValid(synced, projectTols)

  if (projectTols.length === 0) {
    return (
      <div
        style={{
          padding: '10px 12px',
          borderRadius: 8,
          background: '#fffbeb',
          border: '1px solid #fde68a',
          fontSize: 12,
          color: '#92400e',
        }}
      >
        Seleziona prima le TOL del progetto al Passo 2 per ripartire le lavorazioni rendicontate nel SAL (Tabella C).
      </div>
    )
  }

  const switchMode = (nextMode: 'cme_items' | 'amounts' | 'weights') => {
    if (disabled || nextMode === mode) return
    if (nextMode === 'weights') {
      const weightsNow =
        mode !== 'weights' && totalNetAmt > 0 ? computeNormalizedAmountsWeights(synced.items) : null
      onChange({
        ...synced,
        mode: 'weights',
        is_manual_estimate: true,
        total_net_amount: null,
        items: projectTols.map(t => ({
          tol_code: t.code,
          amount: null,
          amount_base_net: null,
          weight_percent: weightsNow
            ? (weightsNow.get(t.code) ?? 0)
            : (synced.items.find(i => i.tol_code === t.code)?.weight_percent ?? t.weight_percent),
        })),
      })
      return
    }
    if (nextMode === 'cme_items') {
      onChange({
        ...synced,
        mode: 'cme_items',
        is_manual_estimate: false,
      })
      return
    }
    onChange({
      ...synced,
      mode: 'amounts',
      is_manual_estimate: false,
      total_net_amount: totalNetAmt > 0 ? totalNetAmt : null,
      items: projectTols.map(t => {
        const cur = synced.items.find(i => i.tol_code === t.code)
        const a = cur?.amount_base_net ?? cur?.amount ?? 0
        return {
          tol_code: t.code,
          amount: a,
          amount_base_net: a,
          cumulative_amount: cur?.cumulative_amount ?? null,
          weight_percent: cur?.weight_percent ?? t.weight_percent,
        }
      }),
    })
  }

  const handleUseProjectWeights = () => {
    if (disabled || cmeCatalog.length > 0) return
    const confirmed = window.confirm(
      'Attenzione (Tabella C, p. 1, lett. d-e): l’indice specifico ISSAL deve essere calcolato sulle sole lavorazioni effettivamente rendicontate nel SAL ai prezzi a base di gara al netto della sicurezza.\n\nVuoi comunque copiare i pesi globali di progetto come stima manuale provvisoria?',
    )
    if (!confirmed) return
    onChange({
      ...synced,
      mode: 'weights',
      is_manual_estimate: true,
      total_net_amount: null,
      items: projectTols.map(t => ({
        tol_code: t.code,
        amount: null,
        amount_base_net: null,
        weight_percent: t.weight_percent,
      })),
    })
  }

  const handleItemChange = (tolCode: string, rawVal: string) => {
    if (disabled) return
    const num = rawVal === '' ? 0 : Math.max(0, parseFloat(rawVal) || 0)
    const nextItems = synced.items.map(it => {
      if (it.tol_code !== tolCode) return it
      if (mode === 'amounts') {
        if (effAccountingMode === 'cumulative') {
          const prev = prevTolAmtMap[tolCode] || 0
          const periodAmt = Math.max(0, Number((num - prev).toFixed(2)))
          return {
            ...it,
            cumulative_amount: num,
            amount: periodAmt,
            amount_base_net: periodAmt,
          }
        }
        return {
          ...it,
          amount: num,
          amount_base_net: num,
          cumulative_amount: Number(((prevTolAmtMap[tolCode] || 0) + num).toFixed(2)),
        }
      }
      return { ...it, weight_percent: Math.min(100, num) }
    })
    if (mode === 'amounts') {
      const wMap = computeNormalizedAmountsWeights(nextItems)
      const tot = nextItems.reduce(
        (s, it) => s + Math.max(0, Number(it.amount_base_net ?? it.amount) || 0),
        0,
      )
      onChange({
        ...synced,
        mode: 'amounts',
        accounting_mode: effAccountingMode,
        is_manual_estimate: false,
        total_net_amount: Number(tot.toFixed(2)),
        items: nextItems.map(it => ({ ...it, weight_percent: wMap.get(it.tol_code) ?? 0 })),
      })
    } else {
      onChange({
        ...synced,
        mode: 'weights',
        is_manual_estimate: true,
        total_net_amount: null,
        items: nextItems,
      })
    }
  }

  const handleCmeQtyChange = (cmeItem: CmeCatalogItem, rawVal: string) => {
    if (disabled) return
    const num = rawVal === '' ? 0 : Math.max(0, parseFloat(rawVal) || 0)
    const prevQ = prevQtyMap[cmeItem.id] || 0
    const qPeriod =
      effAccountingMode === 'cumulative' ? Math.max(0, Number((num - prevQ).toFixed(4))) : num
    const qCum =
      effAccountingMode === 'cumulative' ? num : Number((prevQ + qPeriod).toFixed(4))
    const amtPeriod = Number((qPeriod * cmeItem.unit_price_base).toFixed(2))

    const existingEntries = [...(synced.cme_entries || [])]
    const idx = existingEntries.findIndex(e => e.cme_item_id === cmeItem.id)
    const nextEntry: WorksSalCmeEntry = {
      cme_item_id: cmeItem.id,
      item_code: cmeItem.item_code,
      description: cmeItem.description,
      unit: cmeItem.unit,
      tol_code: cmeItem.tol_code,
      unit_price_base: cmeItem.unit_price_base,
      quantity_period: qPeriod,
      quantity_cumulative: qCum,
      amount_base_period: amtPeriod,
    }
    if (idx >= 0) {
      existingEntries[idx] = nextEntry
    } else {
      existingEntries.push(nextEntry)
    }

    const tolTotals = new Map<string, number>()
    projectTols.forEach(p => tolTotals.set(p.code, 0))
    for (const ce of existingEntries) {
      const tCode = ce.tol_code || ''
      const a = Number(ce.amount_base_period || 0)
      tolTotals.set(tCode, Number(((tolTotals.get(tCode) || 0) + a).toFixed(2)))
    }
    const rawItems: WorksSalTolItem[] = projectTols.map(p => {
      const amt = tolTotals.get(p.code) || 0
      return {
        tol_code: p.code,
        amount: amt,
        amount_base_net: amt,
        cumulative_amount: Number(((prevTolAmtMap[p.code] || 0) + amt).toFixed(2)),
        weight_percent: 0,
      }
    })
    const wMap = computeNormalizedAmountsWeights(rawItems)
    const tot = rawItems.reduce((s, it) => s + (it.amount_base_net || 0), 0)
    onChange({
      ...synced,
      mode: 'cme_items',
      accounting_mode: effAccountingMode,
      is_manual_estimate: false,
      total_net_amount: Number(tot.toFixed(2)),
      cme_entries: existingEntries,
      items: rawItems.map(it => ({ ...it, weight_percent: wMap.get(it.tol_code) ?? 0 })),
    })
  }

  const discount = Number(tenderDiscountPercent ?? 0)
  const safetyPeriodVal =
    safetyCostsSal !== undefined && safetyCostsSal !== null
      ? Number(safetyCostsSal)
      : Number(synced.safety_costs_sal ?? 0)
  const worksContractNet = Number((totalNetAmt * (1 - discount / 100)).toFixed(2))
  const expectedSalCpx = Number((worksContractNet + safetyPeriodVal).toFixed(2))
  const hasDeclared = declaredSalCpx !== undefined && declaredSalCpx !== null && declaredSalCpx > 0
  const deltaSal = hasDeclared ? Number((Number(declaredSalCpx) - expectedSalCpx).toFixed(2)) : null

  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: 10,
        border: '1px solid var(--color-border-info)',
        background: 'var(--color-bg-card)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary)' }}>
            Ripartizione TOL rendicontate nel SAL (netto costi sicurezza · Tabella C lett. d–e)
          </div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>
            Inserisci solo le lavorazioni effettivamente eseguite nel periodo SAL (0 per le TOL non rendicontate), ai prezzi a base di gara e al netto della sicurezza.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(cmeCatalog.length > 0 || mode === 'cme_items') && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => switchMode('cme_items')}
              style={{
                padding: '4px 9px',
                borderRadius: 7,
                fontSize: 11,
                fontWeight: 700,
                cursor: disabled ? 'not-allowed' : 'pointer',
                border: mode === 'cme_items' ? '1.5px solid var(--color-primary)' : '1px solid var(--color-border)',
                background: mode === 'cme_items' ? 'var(--color-bg-info)' : 'var(--color-bg-muted)',
                color: mode === 'cme_items' ? 'var(--color-text-info)' : 'var(--color-text-secondary)',
              }}
            >
              Voci CME ({cmeCatalog.length})
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => switchMode('amounts')}
            style={{
              padding: '4px 9px',
              borderRadius: 7,
              fontSize: 11,
              fontWeight: 700,
              cursor: disabled ? 'not-allowed' : 'pointer',
              border: mode === 'amounts' ? '1.5px solid var(--color-primary)' : '1px solid var(--color-border)',
              background: mode === 'amounts' ? 'var(--color-bg-info)' : 'var(--color-bg-muted)',
              color: mode === 'amounts' ? 'var(--color-text-info)' : 'var(--color-text-secondary)',
            }}
          >
            Importi TOL (€)
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => switchMode('weights')}
            style={{
              padding: '4px 9px',
              borderRadius: 7,
              fontSize: 11,
              fontWeight: 700,
              cursor: disabled ? 'not-allowed' : 'pointer',
              border: mode === 'weights' ? '1.5px solid var(--color-border-warning, #f59e0b)' : '1px solid var(--color-border)',
              background: mode === 'weights' ? 'var(--color-bg-warning, #fffbeb)' : 'var(--color-bg-muted)',
              color: mode === 'weights' ? 'var(--color-text-warning, #92400e)' : 'var(--color-text-secondary)',
            }}
          >
            Stima manuale (%)
          </button>
          {cmeCatalog.length === 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={handleUseProjectWeights}
              style={{
                padding: '4px 9px',
                borderRadius: 7,
                fontSize: 11,
                fontWeight: 600,
                cursor: disabled ? 'not-allowed' : 'pointer',
                border: '1px solid var(--color-border)',
                background: 'var(--color-bg-card)',
                color: 'var(--color-text-secondary)',
              }}
            >
              Copia pesi progetto (stima manuale)
            </button>
          )}
        </div>
      </div>

      {onAccountingModeChange && mode !== 'weights' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 11.5, padding: '6px 8px', borderRadius: 8, background: 'var(--color-bg-muted)' }}>
          <span style={{ fontWeight: 700, color: 'var(--color-text-secondary)' }}>Modalità contabile SAL:</span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="radio"
              checked={effAccountingMode === 'incremental'}
              disabled={disabled}
              onChange={() => onAccountingModeChange('incremental')}
            />
            Incrementale (solo periodo x)
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="radio"
              checked={effAccountingMode === 'cumulative'}
              disabled={disabled}
              onChange={() => onAccountingModeChange('cumulative')}
            />
            Cumulativa (a tutto il SAL, detrae automaticamente i SAL precedenti)
          </label>
        </div>
      )}

      {mode === 'weights' && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--color-bg-warning, #fffbeb)',
            border: '1px solid var(--color-border-warning, #f59e0b)',
            color: 'var(--color-text-warning, #92400e)',
            fontSize: 11.5,
            lineHeight: 1.45,
          }}
        >
          <strong>Stima manuale (non analitica):</strong> stai inserendo direttamente percentuali senza voci CME né importi per TOL. Questa scelta è contrassegnata come stima manuale e segnalata nei prospetti e nel Report PDF (Tabella C p. 1 lett. e richiede valori ai prezzi a base di gara al netto della sicurezza).
        </div>
      )}

      {mode === 'cme_items' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {!cmeLoaded ? (
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Caricamento voci CME...</div>
          ) : cmeCatalog.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--color-text-warning, #92400e)', padding: 8, background: '#fffbeb', borderRadius: 8 }}>
              Nessuna voce CME configurata sulla pratica: importa il CME al Passo 2 oppure utilizza &quot;Importi TOL (€)&quot;.
            </div>
          ) : (
            <div style={{ overflowX: 'auto', maxHeight: 260, overflowY: 'auto', border: '1px solid var(--color-border-subtle, #e2e8f0)', borderRadius: 8 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
                <thead>
                  <tr style={{ background: 'var(--color-bg-muted)', textAlign: 'left' }}>
                    <th style={{ padding: '5px 8px' }}>Cod. / Voce CME</th>
                    <th style={{ padding: '5px 8px' }}>TOL</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>P.U. base</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Prog. CME</th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Già SAL prec.</th>
                    <th style={{ padding: '5px 8px', width: 105 }}>
                      {effAccountingMode === 'cumulative' ? 'Q.tà cumul.' : 'Q.tà periodo'}
                    </th>
                    <th style={{ padding: '5px 8px', textAlign: 'right' }}>Importo periodo</th>
                  </tr>
                </thead>
                <tbody>
                  {cmeCatalog.map(item => {
                    const entry = (synced.cme_entries || []).find(e => e.cme_item_id === item.id)
                    const prevQ = prevQtyMap[item.id] || 0
                    const displayQty =
                      effAccountingMode === 'cumulative'
                        ? (entry?.quantity_cumulative ?? prevQ)
                        : (entry?.quantity_period ?? 0)
                    const periodAmt = entry?.amount_base_period ?? 0
                    return (
                      <tr key={item.id} style={{ borderTop: '1px solid var(--color-border-lighter)' }}>
                        <td style={{ padding: '5px 8px' }}>
                          <div style={{ fontWeight: 700, fontFamily: 'ui-monospace, monospace' }}>{item.item_code}</div>
                          <div style={{ fontSize: 10.5, color: 'var(--color-text-secondary)' }}>{item.description}</div>
                        </td>
                        <td style={{ padding: '5px 8px', fontWeight: 700 }}>{item.tol_code}</td>
                        <td style={{ padding: '5px 8px', textAlign: 'right' }}>{formatItCurrency(item.unit_price_base)}</td>
                        <td style={{ padding: '5px 8px', textAlign: 'right' }}>{item.quantity_planned} {item.unit || ''}</td>
                        <td style={{ padding: '5px 8px', textAlign: 'right', color: 'var(--color-text-muted)' }}>{prevQ}</td>
                        <td style={{ padding: '5px 8px' }}>
                          <input
                            type="number"
                            min={effAccountingMode === 'cumulative' ? prevQ : 0}
                            step="0.01"
                            disabled={disabled}
                            value={displayQty}
                            onChange={e => handleCmeQtyChange(item, e.target.value)}
                            style={{
                              width: '100%',
                              padding: '4px 6px',
                              borderRadius: 6,
                              border: '1px solid var(--color-border)',
                              background: 'var(--color-bg-input)',
                              textAlign: 'right',
                              fontFamily: 'ui-monospace, monospace',
                              fontSize: 12,
                            }}
                          />
                        </td>
                        <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700 }}>
                          {formatItCurrency(periodAmt)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {projectTols.map(proj => {
            const item = synced.items.find(i => i.tol_code === proj.code)
            const w = normWeights.get(proj.code) ?? 0
            const prevAmt = prevTolAmtMap[proj.code] || 0
            const inputVal =
              mode === 'amounts'
                ? effAccountingMode === 'cumulative'
                  ? (item?.cumulative_amount ?? prevAmt)
                  : (item?.amount_base_net ?? item?.amount ?? 0)
                : (item?.weight_percent ?? 0)
            return (
              <div
                key={proj.code}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(160px, 1fr) 150px 76px',
                  gap: 10,
                  alignItems: 'center',
                  padding: '6px 8px',
                  borderRadius: 8,
                  background: 'var(--color-bg-muted)',
                  fontSize: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 700, color: 'var(--color-primary)' }}>
                      {proj.code}
                    </span>
                    <span style={{ fontSize: 10.5, color: 'var(--color-text-muted)' }}>
                      (prog. {formatItPercent(proj.weight_percent, { maxDecimals: 2 })})
                    </span>
                    {mode === 'amounts' && effAccountingMode === 'cumulative' && prevAmt > 0 && (
                      <span style={{ fontSize: 10.5, color: 'var(--color-text-muted)' }}>
                        · prec. {formatItCurrency(prevAmt)}
                      </span>
                    )}
                  </div>
                  {proj.short_description && (
                    <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {proj.short_description}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    type="number"
                    step="0.01"
                    min={mode === 'amounts' && effAccountingMode === 'cumulative' ? prevAmt : 0}
                    max={mode === 'weights' ? 100 : undefined}
                    disabled={disabled}
                    value={inputVal}
                    aria-label={`${proj.code} ${mode === 'amounts' ? 'importo netto SAL' : 'peso % SAL'}`}
                    onChange={e => handleItemChange(proj.code, e.target.value)}
                    style={{
                      width: '100%',
                      padding: '5px 8px',
                      borderRadius: 7,
                      border: '1px solid var(--color-border)',
                      background: 'var(--color-bg-input)',
                      color: 'var(--color-text-primary)',
                      fontSize: 12.5,
                      fontFamily: 'ui-monospace, monospace',
                      textAlign: 'right',
                      boxSizing: 'border-box',
                    }}
                  />
                  <span style={{ fontSize: 11, color: 'var(--color-text-muted)', minWidth: 12 }}>
                    {mode === 'amounts' ? '€' : '%'}
                  </span>
                </div>
                <div style={{ textAlign: 'right', fontFamily: 'ui-monospace, monospace', fontWeight: 700, fontSize: 12, color: w > 0 ? 'var(--color-text-primary)' : 'var(--color-text-muted)' }}>
                  {formatItPercent(w, { maxDecimals: 2 })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {mode !== 'weights' && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--color-bg-muted)',
            border: '1px solid var(--color-border-subtle, #e2e8f0)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: 11.5,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {onSafetyCostsSalChange && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <span>{effAccountingMode === 'cumulative' ? 'Sicurezza SAL cumulati (€):' : 'Oneri sicurezza SAL (€):'}</span>
                <input
                  type="number"
                  min={effAccountingMode === 'cumulative' ? prevSafetySum : 0}
                  step="0.01"
                  disabled={disabled}
                  value={
                    effAccountingMode === 'cumulative'
                      ? (synced.cumulative_safety_costs ?? Number((prevSafetySum + safetyPeriodVal).toFixed(2)))
                      : (safetyCostsSal ?? synced.safety_costs_sal ?? '')
                  }
                  onChange={e => {
                    const v = e.target.value === '' ? null : Math.max(0, parseFloat(e.target.value) || 0)
                    if (effAccountingMode === 'cumulative') {
                      const periodSafe = v === null ? null : Math.max(0, Number((v - prevSafetySum).toFixed(2)))
                      onSafetyCostsSalChange(periodSafe)
                      onChange({ ...synced, cumulative_safety_costs: v, safety_costs_sal: periodSafe })
                    } else {
                      onSafetyCostsSalChange(v)
                      onChange({ ...synced, safety_costs_sal: v })
                    }
                  }}
                  style={{ width: 115, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', textAlign: 'right' }}
                />
              </label>
            )}
            <span>
              Lavori base gara: <strong>{formatItCurrency(totalNetAmt)}</strong> × (1 − {discount}%) ={' '}
              <strong>{formatItCurrency(worksContractNet)}</strong> + Sicurezza <strong>{formatItCurrency(safetyPeriodVal)}</strong> ={' '}
              <strong>Atteso SAL_cp,x {formatItCurrency(expectedSalCpx)}</strong>
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            {hasDeclared ? (
              <span style={{ color: Math.abs(deltaSal || 0) > 1 ? 'var(--color-text-warning, #92400e)' : 'var(--color-text-success, #15803d)', fontWeight: 600 }}>
                SAL_cp,x dichiarato: {formatItCurrency(declaredSalCpx)} · Scostamento Δ: {formatItCurrency(deltaSal, { signed: true })}
              </span>
            ) : (
              <span style={{ color: 'var(--color-text-muted)' }}>Verifica quadratura con SAL_cp,x</span>
            )}
            {onApplyExpectedSalCpx && expectedSalCpx > 0 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onApplyExpectedSalCpx(expectedSalCpx)}
                style={{
                  padding: '3px 9px',
                  borderRadius: 6,
                  border: '1px solid var(--color-border-info, #3b82f6)',
                  background: 'var(--color-bg-info)',
                  color: 'var(--color-text-info)',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: disabled ? 'not-allowed' : 'pointer',
                }}
              >
                Applica {formatItCurrency(expectedSalCpx)} come SAL_cp,x
              </button>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingTop: 4, borderTop: '1px solid var(--color-border-lighter)', fontSize: 11.5 }}>
        <span style={{ color: 'var(--color-text-muted)' }}>
          {mode !== 'weights'
            ? `Totale lavorazioni nette periodo (base gara): ${formatItCurrency(totalNetAmt)}`
            : 'Le quote con 0% sono escluse da ISSAL.'}
        </span>
        <span
          style={{
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: 999,
            background: valid ? 'var(--color-bg-success)' : 'var(--color-bg-error)',
            color: valid ? 'var(--color-text-success)' : 'var(--color-text-error)',
          }}
        >
          {mode !== 'weights'
            ? (valid ? '✓ Pesi SAL normalizzati al 100%' : '⚠️ Inserisci almeno un importo o quantità > 0')
            : (valid ? `✓ Somma pesi: ${formatItPercent(totalWt, { decimals: 1 })}` : `⚠️ Somma attuale: ${formatItPercent(totalWt, { decimals: 1 })} (richiesto 100%)`)}
        </span>
      </div>
    </div>
  )
}

export function tabellaCActivationText(
  status: string | null | undefined,
  projVarPct?: number | null,
  salVarPct?: number | null,
): string {
  const pStr = projVarPct != null ? formatItPercent(projVarPct, { decimals: 2, signed: true }) : '—'
  const sStr = salVarPct != null ? formatItPercent(salVarPct, { decimals: 2, signed: true }) : '—'
  switch (status) {
    case 'activated_increase':
      return `Attivata in aumento (IS progetto ${pStr} ≥ +3% e ISSAL ${sStr} ≥ +3%)`
    case 'activated_decrease':
      return `Attivata in diminuzione (IS progetto ${pStr} ≤ -3% e ISSAL ${sStr} ≤ -3%)`
    case 'project_not_exceeded':
      return `Non attiva: indice di progetto ${pStr} entro ±3% (anche se ISSAL è ${sStr} — Tabella C, p. 2)`
    case 'sign_mismatch':
      return `Non attiva: segni discordi tra indice di progetto (${pStr}) e indice SAL (${sStr})`
    case 'sal_not_exceeded':
      return `Non attiva: indice di progetto oltre soglia (${pStr}), ma ISSAL del SAL (${sStr}) entro ±3%`
    default:
      return ''
  }
}
