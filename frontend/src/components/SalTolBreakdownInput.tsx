import { formatItCurrency, formatItPercent } from '../utils/formatters'

export interface WorksSalTolItem {
  tol_code: string
  amount?: number | null
  weight_percent?: number | null
}

export interface WorksSalTolBreakdown {
  mode: 'amounts' | 'weights'
  total_net_amount?: number | null
  items: WorksSalTolItem[]
}

export interface ProjectTolOption {
  code: string
  short_description?: string
  weight_percent: number
}

export function buildDefaultTolBreakdown(
  projectTols: ProjectTolOption[],
  mode: 'amounts' | 'weights' = 'amounts',
): WorksSalTolBreakdown {
  return {
    mode,
    items: projectTols.map(t => ({
      tol_code: t.code,
      amount: mode === 'amounts' ? 0 : null,
      weight_percent: t.weight_percent,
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
  const mode = current.mode === 'weights' ? 'weights' : 'amounts'
  return {
    mode,
    total_net_amount: current.total_net_amount ?? null,
    items: projectTols.map(t => {
      const existing = byCode.get(t.code)
      return {
        tol_code: t.code,
        amount: mode === 'amounts' ? (existing?.amount ?? 0) : null,
        weight_percent: existing?.weight_percent ?? (mode === 'weights' ? t.weight_percent : 0),
      }
    }),
  }
}

export function computeNormalizedAmountsWeights(items: WorksSalTolItem[]): Map<string, number> {
  const total = items.reduce((s, it) => s + Math.max(0, Number(it.amount) || 0), 0)
  const map = new Map<string, number>()
  if (total <= 0) {
    items.forEach(it => map.set(it.tol_code, 0))
    return map
  }
  let maxCode = items[0]?.tol_code || ''
  let maxAmt = -1
  let sum = 0
  for (const it of items) {
    const amt = Math.max(0, Number(it.amount) || 0)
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
  if (synced.mode === 'amounts') {
    const totalAmt = synced.items.reduce((s, it) => s + (Number(it.amount) || 0), 0)
    const hasNegative = synced.items.some(it => (Number(it.amount) || 0) < 0)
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
  projectTols: ProjectTolOption[]
  value: WorksSalTolBreakdown | undefined
  onChange: (next: WorksSalTolBreakdown) => void
  disabled?: boolean
}

export default function SalTolBreakdownInput({
  projectTols,
  value,
  onChange,
  disabled = false,
}: SalTolBreakdownInputProps) {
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

  const synced = syncBreakdownWithProjectTols(value, projectTols)
  const mode = synced.mode
  const normWeights = mode === 'amounts'
    ? computeNormalizedAmountsWeights(synced.items)
    : new Map(synced.items.map(it => [it.tol_code, Number(it.weight_percent) || 0]))

  const totalNetAmt = synced.items.reduce((s, it) => s + Math.max(0, Number(it.amount) || 0), 0)
  const totalWt = synced.items.reduce((s, it) => s + Math.max(0, Number(it.weight_percent) || 0), 0)
  const valid = isTolBreakdownValid(synced, projectTols)

  const switchMode = (nextMode: 'amounts' | 'weights') => {
    if (disabled || nextMode === mode) return
    if (nextMode === 'weights') {
      const weightsNow = mode === 'amounts' && totalNetAmt > 0
        ? computeNormalizedAmountsWeights(synced.items)
        : null
      onChange({
        mode: 'weights',
        total_net_amount: null,
        items: projectTols.map(t => ({
          tol_code: t.code,
          amount: null,
          weight_percent: weightsNow ? (weightsNow.get(t.code) ?? 0) : (synced.items.find(i => i.tol_code === t.code)?.weight_percent ?? t.weight_percent),
        })),
      })
    } else {
      onChange({
        mode: 'amounts',
        total_net_amount: totalNetAmt > 0 ? totalNetAmt : null,
        items: projectTols.map(t => ({
          tol_code: t.code,
          amount: synced.items.find(i => i.tol_code === t.code)?.amount ?? 0,
          weight_percent: synced.items.find(i => i.tol_code === t.code)?.weight_percent ?? t.weight_percent,
        })),
      })
    }
  }

  const handleUseProjectWeights = () => {
    if (disabled) return
    onChange({
      mode: 'weights',
      total_net_amount: null,
      items: projectTols.map(t => ({
        tol_code: t.code,
        amount: null,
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
        return { ...it, amount: num }
      }
      return { ...it, weight_percent: Math.min(100, num) }
    })
    if (mode === 'amounts') {
      const wMap = computeNormalizedAmountsWeights(nextItems)
      const tot = nextItems.reduce((s, it) => s + Math.max(0, Number(it.amount) || 0), 0)
      onChange({
        mode: 'amounts',
        total_net_amount: Number(tot.toFixed(2)),
        items: nextItems.map(it => ({ ...it, weight_percent: wMap.get(it.tol_code) ?? 0 })),
      })
    } else {
      onChange({
        mode: 'weights',
        total_net_amount: null,
        items: nextItems,
      })
    }
  }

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
            Inserisci solo le lavorazioni effettivamente eseguite nel periodo SAL (0 per le TOL non rendicontate), a base di gara e senza sicurezza.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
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
            Importi (€)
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
              border: mode === 'weights' ? '1.5px solid var(--color-primary)' : '1px solid var(--color-border)',
              background: mode === 'weights' ? 'var(--color-bg-info)' : 'var(--color-bg-muted)',
              color: mode === 'weights' ? 'var(--color-text-info)' : 'var(--color-text-secondary)',
            }}
          >
            Pesi (%)
          </button>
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
            Usa pesi progetto
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {projectTols.map(proj => {
          const item = synced.items.find(i => i.tol_code === proj.code)
          const w = normWeights.get(proj.code) ?? 0
          const inputVal = mode === 'amounts' ? (item?.amount ?? 0) : (item?.weight_percent ?? 0)
          return (
            <div
              key={proj.code}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(160px, 1fr) 130px 76px',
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
                  step={mode === 'amounts' ? '0.01' : '0.01'}
                  min={0}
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

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingTop: 4, borderTop: '1px solid var(--color-border-lighter)', fontSize: 11.5 }}>
        <span style={{ color: 'var(--color-text-muted)' }}>
          {mode === 'amounts'
            ? `Totale lavorazioni nette SAL: ${formatItCurrency(totalNetAmt)}`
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
          {mode === 'amounts'
            ? (valid ? '✓ Pesi SAL normalizzati al 100%' : '⚠️ Inserisci almeno un importo > 0')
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
