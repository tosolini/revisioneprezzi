import { useEffect, useState } from 'react'
import { formatItPercent } from '../utils/formatters'

interface TolOption {
  code: string
  sequence: number
  short_description: string
  is_specialized: boolean
}

export interface TolSelection {
  code: string
  weight: number
  works_base_amount?: number | null
  safety_amount_psc?: number | null
  safety_incidence_percent?: number | null
}

interface TolSelectorProps {
  value: TolSelection[]
  onChange: (selections: TolSelection[]) => void
  multiSelect?: boolean
  disabled?: boolean
  worksMethod?: 'tabella_b' | 'tabella_c'
  forbidZeroWeight?: boolean
  restrictToCodes?: string[]
  lockExistingCodes?: boolean
}

export default function TolSelector({
  value,
  onChange,
  multiSelect = false,
  disabled = false,
  worksMethod = 'tabella_b',
  forbidZeroWeight = false,
  restrictToCodes,
  lockExistingCodes = false,
}: TolSelectorProps) {
  const [tols, setTols] = useState<TolOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expandedTol, setExpandedTol] = useState<string | null>(null)
  const [tolDetails, setTolDetails] = useState<Record<string, Record<string, unknown>>>({})

  useEffect(() => {
    setLoading(true)
    fetch('/api/v1/tol/list')
      .then(r => {
        if (!r.ok) throw new Error('Errore caricamento TOL')
        return r.json() as Promise<unknown>
      })
      .then(body => {
        const list = Array.isArray(body) ? (body as TolOption[]) : []
        setTols(list)
        setError('')
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false))
  }, [])

  const handleToggleTol = (code: string) => {
    if (disabled) return
    if (restrictToCodes && !restrictToCodes.includes(code)) return
    const exists = value.find(s => s.code === code)
    if (exists) {
      if (lockExistingCodes) return
      const remaining = value.filter(s => s.code !== code)
      if (remaining.length === 0) {
        onChange([])
      } else if (remaining.length === 1) {
        onChange([{ ...remaining[0], weight: 100 }])
      } else {
        onChange(remaining)
      }
    } else {
      if (!multiSelect) {
        onChange([{ code, weight: 100 }])
      } else if (value.length === 0) {
        onChange([{ code, weight: 100 }])
      } else if (value.length === 1 && Math.abs(value[0].weight - 100) < 0.01) {
        onChange([{ ...value[0], weight: 50 }, { code, weight: 50 }])
      } else {
        const currentSum = value.reduce((sum, s) => sum + s.weight, 0)
        const remainingWeight = Math.max(0, Number((100 - currentSum).toFixed(2)))
        onChange([...value, { code, weight: remainingWeight }])
      }
    }
  }

  const handleWeightChange = (code: string, weight: number) => {
    const safeWeight = multiSelect && value.length === 1 ? 100 : (Number.isFinite(weight) ? Math.max(0, Math.min(100, weight)) : 0)
    onChange(value.map(s => (s.code === code ? { ...s, weight: safeWeight } : s)))
  }

  const handleDistributeEvenly = () => {
    if (disabled || value.length < 2) return
    const base = Math.floor(10000 / value.length) / 100
    onChange(
      value.map((s, i) => ({
        ...s,
        weight: i === 0 ? Number((100 - base * (value.length - 1)).toFixed(2)) : base,
      })),
    )
  }

  const handleViewDetails = async (code: string) => {
    if (expandedTol === code) {
      setExpandedTol(null)
      return
    }
    setExpandedTol(code)
    if (tolDetails[code]) return
    try {
      const res = await fetch(`/api/v1/tol/${encodeURIComponent(code)}`)
      const body = (await res.json()) as Record<string, unknown>
      setTolDetails(prev => ({ ...prev, [code]: body }))
    } catch {
      // silent
    }
  }

  const totalWeight = value.reduce((sum, s) => sum + s.weight, 0)
  const hasZeroWeight = (worksMethod === 'tabella_c' || forbidZeroWeight) && value.some(s => s.weight <= 0)
  const isWeightValid = Math.abs(totalWeight - 100) < 0.01 && !hasZeroWeight
  const belowFourTols = multiSelect && value.length > 1
    ? value.filter(s => s.weight > 0 && (worksMethod === 'tabella_c' ? s.weight <= 4 : s.weight < 4))
    : []
  const canExcludeBelowFour =
    worksMethod !== 'tabella_c' && belowFourTols.length > 0 && value.some(s => s.weight >= 4)
  const wasteTriggerCodes = ['TOL.4', 'TOL.9', 'TOL.10', 'TOL.18', 'TOL.19']
  const selectedWasteTriggers = value.filter(s => wasteTriggerCodes.includes(s.code))
  const hasTol20 = value.some(s => s.code === 'TOL.20')
  const tol20ExistsInCatalog = tols.some(t => t.code === 'TOL.20')

  const handleExcludeBelowFour = () => {
    if (disabled || !canExcludeBelowFour) return
    const kept = value.filter(s => s.weight >= 4)
    if (kept.length === 0) return
    if (kept.length === 1) {
      onChange([{ ...kept[0], weight: 100 }])
      return
    }
    const keptSum = kept.reduce((sum, s) => sum + s.weight, 0)
    if (keptSum <= 0) return
    const scaled = kept.map(s => ({
      ...s,
      weight: Number(((s.weight / keptSum) * 100).toFixed(2)),
    }))
    const scaledSum = scaled.reduce((sum, s) => sum + s.weight, 0)
    const maxIdx = scaled.reduce((best, s, idx, arr) => (s.weight > arr[best].weight ? idx : best), 0)
    scaled[maxIdx] = {
      ...scaled[maxIdx],
      weight: Number((scaled[maxIdx].weight + (100 - scaledSum)).toFixed(2)),
    }
    onChange(scaled)
  }

  if (loading) {
    return (
      <div
        style={{
          padding: 32,
          textAlign: 'center',
          color: 'var(--color-text-muted)',
          fontSize: 13,
          border: '1px solid var(--color-border-light)',
          borderRadius: 12,
          background: 'var(--color-bg-card)',
        }}
      >
        Caricamento TOL…
      </div>
    )
  }

  if (error) {
    return (
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          background: 'var(--color-bg-error)',
          color: 'var(--color-text-error)',
          border: '1px solid var(--color-border-error)',
          fontSize: 13,
        }}
      >
        {error}
      </div>
    )
  }

  const visibleTols = restrictToCodes && restrictToCodes.length > 0
    ? tols.filter(t => restrictToCodes.includes(t.code))
    : tols

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        style={{
          border: '1.5px solid var(--color-border-light)',
          borderRadius: 16,
          overflow: 'hidden',
          background: 'var(--color-bg-card)',
          boxShadow: '0 1px 3px var(--color-shadow)',
        }}
      >
        <div style={{ maxHeight: 380, overflowY: 'auto' }}>
          {visibleTols.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
              Nessuna TOL disponibile nel catalogo. Verifica il seed del database.
            </div>
          ) : (
            visibleTols.map(tol => {
            const selected = value.find(s => s.code === tol.code)
            const isExpanded = expandedTol === tol.code
            const checkboxDisabled = disabled || (!!selected && lockExistingCodes)

            return (
              <div
                key={tol.code}
                style={{
                  padding: '14px 16px',
                  borderBottom: '1px solid var(--color-border-lighter)',
                  background: selected ? 'var(--color-bg-muted)' : 'var(--color-bg-card)',
                  transition: 'background 140ms',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  <input
                    type={multiSelect ? 'checkbox' : 'radio'}
                    checked={!!selected}
                    onChange={() => handleToggleTol(tol.code)}
                    disabled={checkboxDisabled}
                    style={{
                      marginTop: 4,
                      width: 16,
                      height: 16,
                      accentColor: 'var(--color-primary)',
                      cursor: checkboxDisabled ? 'not-allowed' : 'pointer',
                    }}
                  />

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                          fontSize: 13,
                          fontWeight: 700,
                          color: selected ? 'var(--color-primary)' : 'var(--color-text-primary)',
                          background: selected ? 'var(--color-bg-info)' : 'var(--color-bg-muted)',
                          border: '1px solid var(--color-border-light)',
                          padding: '2px 7px',
                          borderRadius: 6,
                        }}
                      >
                        {tol.code}
                      </span>
                      {tol.is_specialized && (
                        <span
                          style={{
                            padding: '2px 7px',
                            fontSize: 10,
                            fontWeight: 700,
                            letterSpacing: '0.04em',
                            textTransform: 'uppercase',
                            background: '#f3e8ff',
                            color: '#7c3aed',
                            border: '1px solid #e9d5ff',
                            borderRadius: 999,
                          }}
                        >
                          Specializzata
                        </span>
                      )}
                      {selected && (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: 'var(--color-text-success)',
                            background: 'var(--color-bg-success)',
                            border: '1px solid var(--color-border-success)',
                            padding: '2px 7px',
                            borderRadius: 999,
                          }}
                        >
                          ✓ selezionata
                        </span>
                      )}
                    </div>
                    <p
                      style={{
                        margin: '6px 0 0',
                        fontSize: 13,
                        lineHeight: 1.45,
                        color: 'var(--color-text-secondary)',
                      }}
                    >
                      {tol.short_description}
                    </p>

                    <button
                      type="button"
                      onClick={() => void handleViewDetails(tol.code)}
                      style={{
                        marginTop: 8,
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--color-primary)',
                        cursor: 'pointer',
                        textDecoration: 'underline',
                        textUnderlineOffset: 3,
                      }}
                    >
                      {isExpanded ? 'Nascondi declaratoria' : 'Mostra declaratoria completa'}
                    </button>

                    {isExpanded && tolDetails[tol.code] && (
                      <div
                        style={{
                          marginTop: 10,
                          padding: '12px 14px',
                          background: 'var(--color-bg-card)',
                          border: '1px solid var(--color-border-light)',
                          borderRadius: 10,
                          fontSize: 12.5,
                          lineHeight: 1.5,
                          color: 'var(--color-text-secondary)',
                        }}
                      >
                        {String(tolDetails[tol.code]['full_description'] ?? '')}
                        {(() => {
                          const n = tolDetails[tol.code]['notes']
                          return typeof n === 'string' && n.trim() ? (
                            <p
                              style={{
                                margin: '8px 0 0',
                                fontSize: 11,
                                fontStyle: 'italic',
                                color: 'var(--color-text-muted)',
                              }}
                            >
                              Note: {n}
                            </p>
                          ) : null
                        })()}
                      </div>
                    )}

                    {selected && multiSelect && (
                      <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                          Peso %
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.01}
                          value={selected.weight}
                          onChange={e => handleWeightChange(tol.code, parseFloat(e.target.value))}
                          disabled={disabled}
                          style={{
                            width: 72,
                            padding: '6px 8px',
                            borderRadius: 8,
                            border: '1.5px solid var(--color-border)',
                            background: 'var(--color-bg-input)',
                            color: 'var(--color-text-primary)',
                            fontSize: 13,
                            fontFamily: 'ui-monospace, monospace',
                            textAlign: 'right',
                            outline: 'none',
                          }}
                        />
                        <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontWeight: 600 }}>%</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })
          )}
        </div>
      </div>

      {value.length > 0 && (
        <div
          style={{
            padding: '14px 16px',
            borderRadius: 12,
            background: 'var(--color-bg-muted)',
            border: '1px solid var(--color-border-light)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
              Riepilogo selezione e pesi
            </div>
            {multiSelect && value.length > 1 && (
              <button
                type="button"
                onClick={handleDistributeEvenly}
                disabled={disabled}
                style={{
                  border: '1px solid var(--color-border)',
                  background: 'var(--color-bg-card)',
                  color: 'var(--color-text-secondary)',
                  borderRadius: 8,
                  padding: '3px 8px',
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: disabled ? 'not-allowed' : 'pointer',
                }}
              >
                Ripartisci equamente
              </button>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {value.map(sel => (
              <div key={sel.code} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 13 }}>
                <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600, color: 'var(--color-text-primary)' }}>{sel.code}</span>
                {multiSelect && value.length > 1 ? (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.01}
                      value={sel.weight}
                      onChange={e => handleWeightChange(sel.code, parseFloat(e.target.value))}
                      disabled={disabled}
                      aria-label={`Peso percentuale ${sel.code}`}
                      style={{
                        width: 78,
                        padding: '4px 8px',
                        borderRadius: 8,
                        border: '1.5px solid var(--color-border)',
                        background: 'var(--color-bg-input)',
                        color: 'var(--color-text-primary)',
                        fontSize: 13,
                        fontWeight: 700,
                        fontFamily: 'ui-monospace, monospace',
                        textAlign: 'right',
                        outline: 'none',
                      }}
                    />
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>%</span>
                  </label>
                ) : (
                  multiSelect && <span style={{ fontWeight: 700, color: 'var(--color-text-secondary)' }}>{formatItPercent(sel.weight, { decimals: 1 })}</span>
                )}
              </div>
            ))}
          </div>

          {multiSelect && value.length > 1 && (
            <div style={{ paddingTop: 10, borderTop: '1px solid var(--color-border-light)', marginTop: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>Totale</span>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 800,
                    color: isWeightValid ? 'var(--color-text-success)' : 'var(--color-text-error)',
                    background: isWeightValid ? 'var(--color-bg-success)' : 'var(--color-bg-error)',
                    border: `1px solid ${isWeightValid ? 'var(--color-border-success)' : 'var(--color-border-error)'}`,
                    padding: '2px 8px',
                    borderRadius: 999,
                  }}
                >
                  {formatItPercent(totalWeight, { decimals: 1 })}
                </span>
              </div>
              <p
                style={{
                  margin: '6px 0 0',
                  fontSize: 11,
                  fontWeight: 600,
                  color: isWeightValid ? 'var(--color-text-success)' : 'var(--color-text-error)',
                }}
              >
                {hasZeroWeight
                  ? '⚠️ In Tabella C ogni TOL di progetto deve avere peso > 0%'
                  : isWeightValid
                    ? '✓ Pesi corretti'
                    : '⚠️ La somma dei pesi deve essere 100%'}
              </p>
            </div>
          )}

          {(belowFourTols.length > 0 || (worksMethod === 'tabella_c' && value.length > 0)) && (
            <div
              style={{
                marginTop: 6,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--color-bg-info)',
                border: '1px solid var(--color-border-info)',
                fontSize: 11.5,
                color: 'var(--color-text-info)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <span>
                {worksMethod === 'tabella_c' ? (
                  <>
                    <strong>Art. 4, c. 3, lett. b) & Tabella C, p. 1–2:</strong> con metodologia Tabella C non è ammessa l&apos;espunzione delle TOL &le; 4%
                    {belowFourTols.length > 0 ? ` (${belowFourTols.map(t => t.code).join(', ')})` : ''}: tutte le TOL concorrono all&apos;indice di progetto IS (con quota costi sicurezza PSC ripartita secondo i documenti di gara).
                  </>
                ) : (
                  <>
                    <strong>Art. 4, c. 3, lett. b) Allegato II.2-bis:</strong> con metodologia ordinaria Tabella B è facoltà escludere le TOL con peso &lt; 4% ({belowFourTols.map(t => t.code).join(', ')}); in caso di Tabella C restano invece incluse ai fini dell&apos;attivazione.
                  </>
                )}
              </span>
              {canExcludeBelowFour && (
                <button
                  type="button"
                  onClick={handleExcludeBelowFour}
                  disabled={disabled}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--color-border-info)',
                    background: 'var(--color-bg-card)',
                    color: 'var(--color-text-info)',
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: disabled ? 'not-allowed' : 'pointer',
                  }}
                >
                  Escludi TOL &lt; 4% e riproporziona a 100%
                </button>
              )}
            </div>
          )}

          {selectedWasteTriggers.length > 0 && !hasTol20 && (
            <div
              style={{
                marginTop: 6,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--color-bg-warning, #fffbeb)',
                border: '1px solid var(--color-border-warning, #f59e0b)',
                fontSize: 11.5,
                color: 'var(--color-text-warning, #92400e)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <span>
                <strong>Art. 4, c. 4 Allegato II.2-bis (Rifiuti):</strong> per {selectedWasteTriggers.map(t => t.code).join(', ')} gli oneri rifiuti non sono automaticamente ricompresi: valutare l&apos;elemento di costo rifiuti tramite <strong>TOL.20</strong> e relativo peso.
              </span>
              {tol20ExistsInCatalog && multiSelect && (
                <button
                  type="button"
                  onClick={() => handleToggleTol('TOL.20')}
                  disabled={disabled}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--color-border-warning, #f59e0b)',
                    background: 'var(--color-bg-card)',
                    color: 'var(--color-text-warning, #92400e)',
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: disabled ? 'not-allowed' : 'pointer',
                  }}
                >
                  + Aggiungi TOL.20
                </button>
              )}
            </div>
          )}

          {hasTol20 && selectedWasteTriggers.length === 0 && value.length > 1 && (
            <div
              style={{
                marginTop: 6,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--color-bg-info)',
                border: '1px solid var(--color-border-info)',
                fontSize: 11.5,
                color: 'var(--color-text-info)',
              }}
            >
              <strong>Art. 4, c. 4 Allegato II.2-bis:</strong> al di fuori di TOL.4, TOL.9, TOL.10, TOL.18 e TOL.19 gli oneri relativi alla componente rifiuti si intendono già ricompresi all&apos;interno delle singole TOL.
            </div>
          )}
        </div>
      )}

      <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-light)', lineHeight: 1.5 }}>
        {multiSelect
          ? 'Per lavorazioni diverse, seleziona più TOL e ripartisci i pesi — la somma deve essere 100%.'
          : 'Seleziona la TOL prevalente per questo contratto.'}
      </p>
    </div>
  )
}
