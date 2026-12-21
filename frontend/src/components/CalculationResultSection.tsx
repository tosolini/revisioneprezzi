import React from 'react'
import {
  formatItCurrency,
  formatItNumber,
  formatItPercent,
  normalizeLegacyItNumbers,
} from '../utils/formatters'
import PlurimensileTrendChart from './PlurimensileTrendChart'
import { tabellaCActivationText } from './SalTolBreakdownInput'

interface ComponentRow {
  series_id?: string
  weight?: number
  base_value?: number
  comparison_value?: number
  variation_percent?: number
  contribution_percent?: number
  used_base_period?: string | null
  used_comparison_period?: string | null
  base_exact?: boolean
  comparison_exact?: boolean
}

interface CalcStepLike {
  step?: number
  description?: string
  formula?: string
  calculation?: string
  result?: string
  details?: Record<string, unknown>
}

export interface CalculationResultSectionProps {
  title?: string
  data: any
  /** When true, omits outer card padding/shadow/margin so it fits cleanly inside a modal. */
  embedded?: boolean
}

const fmtDetailValue = (v: unknown): string => {
  if (v == null) return '—'
  if (typeof v === 'number') return formatItNumber(v)
  if (typeof v === 'string') return normalizeLegacyItNumbers(v)
  if (typeof v === 'boolean') return String(v)
  return JSON.stringify(v)
}

const renderCalcStepExtras = (step: CalcStepLike): React.ReactNode => {
  const details = step.details ?? {}
  const lines: string[] = []
  if (step.step === 0) {
    for (const key of ['tipo_contratto', 'soglia_attivazione', 'coefficiente_riconoscimento', 'riferimento']) {
      if (details[key] != null) lines.push(`${key}: ${fmtDetailValue(details[key])}`)
    }
  }
  if (step.step === 1) {
    for (const key of ['serie', 'modalita', 'periodo_base', 'periodo_sal_inizio', 'periodo_sal_fine', 'valore_base_grezzo', 'valore_base', 'periodo_confronto', 'valore_confronto_grezzo', 'valore_confronto', 'periodi_inclusi_media']) {
      if (details[key] != null) lines.push(`${key}: ${fmtDetailValue(details[key])}`)
    }
    for (const key of ['used_base_period', 'used_comparison_period']) {
      if (details[key] != null) lines.push(`${key}: ${fmtDetailValue(details[key])}`)
    }
    if (!Array.isArray(details['component_details']) && details['componenti'] && typeof details['componenti'] === 'object') {
      const comps = Object.entries(details['componenti'] as Record<string, unknown>)
        .map(([sid, w]) => `${sid} (${fmtDetailValue(w)}%)`)
        .join(', ')
      if (comps) lines.push(`componenti: ${comps}`)
    }
  }
  const calc = typeof details['calculation'] === 'string' && details['calculation']
    ? details['calculation'] as string
    : (typeof step.calculation === 'string' ? step.calculation : null)
  if (lines.length === 0 && !calc) return null
  return (
    <div style={{ marginTop: 6, fontSize: 11, display: 'flex', flexDirection: 'column', gap: 2 }}>
      {lines.map((line, i) => (
        <div key={i} style={{ fontFamily: 'monospace', color: 'var(--color-text-secondary)' }}>{line}</div>
      ))}
      {calc && (
        <div style={{ fontFamily: 'monospace', color: 'var(--color-text-primary)' }}>{normalizeLegacyItNumbers(calc)}</div>
      )}
    </div>
  )
}

const sectionStyle: React.CSSProperties = {
  background: 'var(--color-bg-card)',
  borderRadius: 12,
  padding: 24,
  marginBottom: 16,
  boxShadow: '0 1px 3px var(--color-shadow)',
}

const headerRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  marginBottom: 16,
}

const iconStyle: React.CSSProperties = {
  width: 24,
  height: 24,
  marginRight: 8,
  color: 'var(--color-primary)',
  flexShrink: 0,
}

const hrStyle: React.CSSProperties = {
  border: 'none',
  borderTop: '1px solid #e5e7eb',
  marginBottom: 16,
}

const labelStyle: React.CSSProperties = {
  fontSize: 13,
  color: 'var(--color-text-muted)',
  marginBottom: 4,
}

const badgeStyle = (color: string): React.CSSProperties => ({
  display: 'inline-block',
  padding: '2px 10px',
  borderRadius: 999,
  fontSize: 13,
  fontWeight: 600,
  background: color === 'green' ? 'var(--color-bg-success)' : color === 'red' ? 'var(--color-bg-error)' : 'var(--color-border-lighter)',
  color: color === 'green' ? 'var(--color-text-success)' : color === 'red' ? 'var(--color-text-error)' : 'var(--color-text-secondary)',
})

const thStyle: React.CSSProperties = {
  padding: '8px 16px',
  textAlign: 'left',
  fontSize: 11,
  fontWeight: 600,
  color: 'var(--color-text-muted)',
}

const tdStyle: React.CSSProperties = {
  padding: '12px 16px',
}

/**
 * Shared renderer for the "Risultato Calcolo" report section, used both inside
 * ReportV2View and inside the cycle-detail modal in RevisionCyclesPanel.
 */
export default function CalculationResultSection({
  title = 'Risultato Calcolo',
  data,
  embedded = false,
}: CalculationResultSectionProps) {
  const wrapperStyle: React.CSSProperties = embedded
    ? { padding: 0, margin: 0 }
    : sectionStyle

  if (!data || (!data.variation_percent && data.variation_percent !== 0)) {
    return (
      <div style={wrapperStyle}>
        {!embedded && (
          <>
            <div style={headerRowStyle}>
              <svg style={iconStyle} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 0v6m0-6L9 13" />
              </svg>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{title}</h3>
            </div>
            <hr style={hrStyle} />
          </>
        )}
        <div
          style={{
            background: data?.active_sal_status === 'waiting_data' ? 'var(--color-bg-warning, #fffbeb)' : 'var(--color-bg-info)',
            border: `1px solid ${data?.active_sal_status === 'waiting_data' ? 'var(--color-border-warning, #f59e0b)' : '#bfdbfe'}`,
            borderRadius: 8,
            padding: 16,
          }}
        >
          <p
            style={{
              color: data?.active_sal_status === 'waiting_data' ? 'var(--color-text-warning, #92400e)' : 'var(--color-text-info)',
              margin: 0,
              fontSize: 14,
            }}
          >
            {data?.works_sal_mode
              ? (!data.active_sal_id
                  ? 'Nessuna SAL inserita: aggiungi uno Stato di Avanzamento Lavori nel pannello Lavori sopra per calcolare la revisione (Tabella B, Allegato II.2-bis).'
                  : data.active_sal_status === 'waiting_data'
                    ? `${data.active_sal_label || 'SAL attiva'} in attesa dati ISTAT definitivi: ${data.active_sal_waiting_reason || 'osservazioni non ancora pubblicate per il periodo indicato.'}`
                    : `${data.active_sal_label || 'SAL attiva'}: premi Calcola nel pannello SAL per eseguire il calcolo revisionale.`)
              : 'Calcolo non ancora eseguito. Completare i passaggi precedenti o calcolare il ciclo per visualizzare il risultato.'}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div style={wrapperStyle}>
      {!embedded && (
        <>
          <div style={headerRowStyle}>
            <svg style={iconStyle} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 0v6m0-6L9 13" />
            </svg>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{title}</h3>
          </div>
          <hr style={hrStyle} />
        </>
      )}

      {data.works_sal_mode && data.active_sal_label && (
        <div
          style={{
            marginBottom: 16,
            padding: '8px 12px',
            borderRadius: 8,
            background: 'var(--color-bg-muted)',
            border: '1px solid var(--color-border-light)',
            fontSize: 12.5,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
          }}
        >
          <strong>{data.active_sal_label}</strong>
          {data.calculation_method === 'tabella_c' && (
            <span style={badgeStyle('blue')}>Tabella C · Art. 5 c. 5</span>
          )}
          {data.active_sal_variant && (
            <span style={{ ...badgeStyle('blue'), background: '#f3e8ff', color: '#6d28d9' }}>
              {data.active_sal_variant.label} ({data.active_sal_variant.variant_type === 'qualitative' ? 'Qualitativa' : 'Quantitativa'})
            </span>
          )}
          {data.active_sal_period_start && data.active_sal_period_end && (
            <span style={{ fontFamily: 'monospace' }}>
              Periodo: {String(data.active_sal_period_start).slice(0, 7)} → {String(data.active_sal_period_end).slice(0, 7)}
            </span>
          )}
          {data.active_sal_amount != null && (
            <span>Importo SAL: <strong>{formatItCurrency(data.active_sal_amount)}</strong></span>
          )}
        </div>
      )}

      {data.base_link_applied && (
        <div
          style={{
            marginBottom: 20,
            padding: '10px 14px',
            backgroundColor: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: 6,
            fontSize: 13,
            color: '#1e40af',
          }}
        >
          <strong>Raccordo Basi ISTAT:</strong>{' '}
          {typeof data.base_link_details === 'object' && data.base_link_details?.note
            ? normalizeLegacyItNumbers(String(data.base_link_details.note))
            : Array.isArray(data.base_link_details)
            ? data.base_link_details.map((item: unknown) => normalizeLegacyItNumbers(String(item))).join('; ')
            : 'Il calcolo attraversa il cambio di base ISTAT (Base 2015 -> Base 2025). È stato applicato il coefficiente di raccordo ufficiale ex Reg. UE 2025/1182.'}
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: 20,
          marginBottom: 24,
        }}
      >
        <div>
          <p style={labelStyle}>Variazione</p>
          <p
            style={{
              fontSize: 34,
              fontWeight: 700,
              margin: 0,
              color: data.variation_percent >= 0 ? 'var(--color-text-revision-down)' : 'var(--color-text-revision-up)',
            }}
          >
            {formatItPercent(data.variation_percent, { decimals: 2, signed: true })}
          </p>
          {data.revision_coefficient != null && (
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4, fontFamily: 'monospace' }}>
              {data.calculation_method === 'tabella_c' ? 'coeff. Tabella C (SAL): ' : 'coeff. Tabella B: '}
              {formatItNumber(data.revision_coefficient, { decimals: 4 })}
            </div>
          )}
        </div>

        <div>
          <p style={{ ...labelStyle, marginBottom: 8 }}>Soglia</p>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            {data.threshold_exceeded ? (
              <svg style={{ width: 30, height: 30, color: 'var(--color-text-revision-down)', flexShrink: 0 }} fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
            ) : (
              <svg style={{ width: 30, height: 30, color: 'var(--color-text-revision-up)', flexShrink: 0 }} fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
              </svg>
            )}
            <span style={{ marginLeft: 8, fontWeight: 600 }}>{data.threshold_exceeded ? 'Superata' : 'Non Superata'}</span>
          </div>
        </div>

        <div>
          <p style={labelStyle}>Importo Revisionale</p>
          <p
            style={{
              fontSize: 36,
              fontWeight: 700,
              margin: 0,
              color:
                data.revision_amount > 0
                  ? 'var(--color-text-revision-down)'
                  : data.revision_amount < 0
                  ? 'var(--color-text-revision-up)'
                  : 'var(--color-text-muted)',
            }}
          >
            {formatItCurrency(data.revision_amount || 0, { signed: true })}
          </p>
          {(data.revision_type === 'aumento' || data.revision_type === 'diminuzione') && Number(data.revision_amount || 0) !== 0 && (
            <span style={badgeStyle(data.revision_type === 'aumento' ? 'green' : 'red')}>
              {data.revision_type === 'aumento' ? 'AUMENTO' : 'DECURTAZIONE'}
            </span>
          )}
        </div>
      </div>

      {data.calculation_method === 'tabella_c' && (
        <div
          style={{
            marginBottom: 18,
            padding: '12px 14px',
            borderRadius: 10,
            background: 'var(--color-bg-muted)',
            border: '1px solid var(--color-border-info)',
            fontSize: 12.5,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
            Doppia verifica Tabella C (Art. 5, c. 5 &amp; punto 1 lett. f)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontFamily: 'monospace', fontSize: 12 }}>
            <span>
              Indice Progetto (IS_px):{' '}
              <strong>
                {data.project_comparison_value != null
                  ? formatItNumber(data.project_comparison_value, { decimals: 4 })
                  : '—'}
              </strong>{' '}
              ({data.project_variation_percent != null
                ? formatItPercent(data.project_variation_percent, { decimals: 2, signed: true })
                : '—'})
            </span>
            <span>
              Indice SAL (ISSAL_px):{' '}
              <strong>
                {data.sal_detail?.mean_normalized_value != null
                  ? formatItNumber(data.sal_detail.mean_normalized_value, { decimals: 4 })
                  : '—'}
              </strong>{' '}
              ({formatItPercent(data.variation_percent, { decimals: 2, signed: true })})
            </span>
          </div>
          {data.activation_status && (
            <div style={{ color: data.threshold_exceeded ? 'var(--color-text-success)' : 'var(--color-text-muted)', fontWeight: 600 }}>
              {tabellaCActivationText(data.activation_status, data.project_variation_percent, data.variation_percent)}
            </div>
          )}
          {(data.determina_reference || data.tabella_c_motivation) && (
            <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
              {data.determina_reference && (
                <span><strong>Estremi determina:</strong> {data.determina_reference} · </span>
              )}
              {data.tabella_c_motivation && (
                <span><strong>Motivazione determina a contrarre:</strong> {data.tabella_c_motivation}</span>
              )}
            </div>
          )}
          {(data.allegato_i3_max_term_month || data.monitoring_cadence || data.dl_activation_date) && (
            <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              {data.allegato_i3_max_term_month && (
                <span><strong>Base 100 Allegato I.3:</strong> {String(data.allegato_i3_max_term_month).slice(0, 7)}</span>
              )}
              {data.monitoring_cadence && (
                <span><strong>Monitoraggio Art. 3:</strong> {data.monitoring_cadence}</span>
              )}
              {data.dl_activation_date && (
                <span><strong>Accertamento DL (Art. 5 c. 2):</strong> {String(data.dl_activation_date).slice(0, 10)}</span>
              )}
            </div>
          )}
          {data.dl_activation_note && (
            <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
              {data.dl_activation_note}
            </div>
          )}
          {data.is_manual_estimate && (
            <div style={{ padding: '6px 10px', borderRadius: 7, background: '#fffbeb', border: '1px solid #f59e0b', color: '#92400e', fontSize: 11.5, fontWeight: 600 }}>
              Stima manuale (non analitica): ripartizione percentuale SAL inserita manualmente senza voci CME né importi analitici TOL.
            </div>
          )}
          {data.economic_reconciliation && typeof data.economic_reconciliation === 'object' && (
            <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary)' }}>
              <strong>Quadratura economica SAL:</strong> Lavori netti base gara {formatItCurrency(data.economic_reconciliation.total_base_net)} · Ribasso {formatItPercent(data.economic_reconciliation.discount_percent ?? 0, { maxDecimals: 2 })} · Netto contrattuale {formatItCurrency(data.economic_reconciliation.works_contract_net)} + Sicurezza SAL {formatItCurrency(data.economic_reconciliation.safety_costs_sal ?? 0)} = Atteso SAL_cpx {formatItCurrency(data.economic_reconciliation.expected_sal_cpx)}
              {data.economic_reconciliation.delta != null && ` (Δ ${formatItCurrency(data.economic_reconciliation.delta, { signed: true })})`}
            </div>
          )}
          {Array.isArray(data.cme_entries_detail) && data.cme_entries_detail.length > 0 && (
            <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary)' }}>
              <strong>Voci CME contabilizzate nel SAL:</strong> {data.cme_entries_detail.length} voci analitiche
              {data.accounting_mode === 'cumulative' ? ' (modalità cumulativa progressiva)' : ' (modalità incrementale)'}.
            </div>
          )}
          {Array.isArray(data.active_sal_tol_breakdown?.items) && data.active_sal_tol_breakdown.items.length > 0 && (
            <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary)' }}>
              <strong>TOL rendicontate nel SAL (netto sicurezza):</strong>{' '}
              {data.active_sal_tol_breakdown.items
                .filter((it: any) => (it.weight_percent ?? 0) > 0)
                .map((it: any) =>
                  `${it.tol_code} (${formatItPercent(it.weight_percent, { maxDecimals: 2 })}${it.amount != null ? ` · ${formatItCurrency(it.amount)}` : ''})`
                )
                .join(' · ')}
            </div>
          )}
        </div>
      )}

      {data.formula_steps && data.formula_steps.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 12 }}>
            Dettaglio Calcolo Passo-Passo
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, border: '1px solid #e5e7eb' }}>
              <thead>
                <tr style={{ background: 'var(--color-bg-offset)' }}>
                  <th style={{ ...thStyle, width: 60 }}>Step</th>
                  <th style={thStyle}>Descrizione</th>
                  <th style={thStyle}>Formula</th>
                  <th style={thStyle}>Risultato</th>
                </tr>
              </thead>
              <tbody>
                {data.formula_steps.map((step: any, idx: number) => (
                  <tr key={idx} style={{ borderBottom: '1px solid #e5e7eb' }}>
                    <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 700 }}>{step.step}</td>
                    <td style={tdStyle}>
                      {step.description}
                      {renderCalcStepExtras(step)}
                      {Array.isArray(step.details?.component_details) && (
                        <div style={{ marginTop: 8, fontSize: 11 }}>
                          {step.details.component_details.map((c: ComponentRow, j: number) => (
                            <div key={j} style={{ display: 'flex', gap: 12, padding: '2px 0', fontFamily: 'monospace' }}>
                              <span style={{ minWidth: 190 }}>{c.series_id}</span>
                              <span>{formatItPercent(c.weight, { maxDecimals: 2 })}</span>
                              <span>I0 {formatItNumber(c.base_value)}{c.base_exact === false && c.used_base_period ? ` (usato ${c.used_base_period})` : ''}</span>
                              <span>It {formatItNumber(c.comparison_value)}{c.comparison_exact === false && c.used_comparison_period ? ` (usato ${c.used_comparison_period})` : ''}</span>
                              <span>Vi {formatItPercent(c.variation_percent, { maxDecimals: 4 })}</span>
                              <span>→ {formatItPercent(c.contribution_percent, { maxDecimals: 4 })}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: 12 }}>
                      {typeof step.details?.formula === 'string' && step.details.formula
                        ? step.details.formula
                        : (step.formula || '—')}
                    </td>
                    <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: 12 }}>
                      {typeof step.result === 'string' ? normalizeLegacyItNumbers(step.result) : step.result}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data.plurimensile_detail && (
        <div style={{ marginTop: 20 }}>
          <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
            {data.works_sal_mode
              ? `Dettaglio Indici Base 100 — ${data.sal_detail?.sal_label || data.active_sal_label || 'SAL attiva'}${data.sal_detail?.sal_type === 'monthly' ? ' (SAL Mensile · punto 6.a)' : data.sal_detail?.months_count ? ` (Plurimensile · ${data.sal_detail.months_count} mesi · punto 6.b)` : ''}`
              : (data.legacy_works_single_result
                  ? 'Dettaglio SAL Plurimensile (Base 100 e Media Periodo)'
                  : 'Dettaglio Media Periodo (Base 100)')}
          </p>
          {(Array.isArray(data.plurimensile_detail.monthly_points)
            ? [{ series_id: data.plurimensile_detail.series_id, weight: 100, raw_base_value: data.plurimensile_detail.raw_base_value, mean_normalized_value: data.plurimensile_detail.mean_normalized_value, monthly_points: data.plurimensile_detail.monthly_points, missing_periods: data.plurimensile_detail.missing_periods }]
            : (data.plurimensile_detail.components || [])
          ).map((comp: any, cIdx: number) => (
            <div key={cIdx} style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 }}>
                <strong>{comp.series_id || 'Serie'}</strong>
                {comp.weight != null && data.plurimensile_detail.components ? ` (${formatItPercent(comp.weight, { maxDecimals: 2 })})` : ''}
                {comp.raw_base_value != null ? ` · Valore base grezzo: ${formatItNumber(comp.raw_base_value)} → Base 100,00` : ''}
                {comp.mean_normalized_value != null ? ` · Media periodo: ${formatItNumber(comp.mean_normalized_value, { decimals: 4 })}` : ''}
                {Array.isArray(comp.missing_periods) && comp.missing_periods.length > 0 && (
                  <span style={{ color: 'var(--color-text-warning)', marginLeft: 8 }}>
                    (periodi assenti nella finestra: {comp.missing_periods.join(', ')})
                  </span>
                )}
              </div>
              {Array.isArray(comp.monthly_points) && comp.monthly_points.length > 1 && comp.mean_normalized_value != null && (
                <PlurimensileTrendChart
                  seriesId={comp.series_id}
                  points={comp.monthly_points}
                  meanNormalizedValue={comp.mean_normalized_value}
                  thresholdPercent={data.threshold_percent}
                />
              )}
              {Array.isArray(comp.monthly_points) && comp.monthly_points.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, border: '1px solid #e5e7eb' }}>
                    <thead>
                      <tr style={{ background: 'var(--color-bg-offset)' }}>
                        <th style={thStyle}>Periodo</th>
                        <th style={{ ...thStyle, textAlign: 'right' }}>Indice grezzo</th>
                        <th style={{ ...thStyle, textAlign: 'right' }}>Indice Base 100</th>
                        <th style={{ ...thStyle, textAlign: 'right' }}>Delta da 100</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comp.monthly_points.map((pt: any, pIdx: number) => (
                        <tr key={pIdx} style={{ borderBottom: '1px solid #e5e7eb' }}>
                          <td style={{ ...tdStyle, padding: '6px 16px', fontFamily: 'monospace' }}>{String(pt.period || '').slice(0, 7)}</td>
                          <td style={{ ...tdStyle, padding: '6px 16px', textAlign: 'right', fontFamily: 'monospace' }}>
                            {formatItNumber(pt.homogenized_value ?? pt.raw_value, { decimals: 2 })}
                          </td>
                          <td style={{ ...tdStyle, padding: '6px 16px', textAlign: 'right', fontFamily: 'monospace', fontWeight: pIdx === 0 ? 700 : 400 }}>
                            {formatItNumber(pt.normalized_value, { decimals: 4 })}
                          </td>
                          <td style={{ ...tdStyle, padding: '6px 16px', textAlign: 'right', fontFamily: 'monospace' }}>
                            {formatItPercent(pt.delta_percent, { decimals: 4, signed: true })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {(data.excess_percent != null || data.recognition_percent != null) && (
        <div style={{ marginTop: 16, display: 'flex', gap: 24, flexWrap: 'wrap' }}>
          {data.excess_percent != null && (
            <div>
              <p style={labelStyle}>Quota eccedente</p>
              <p style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>
                {formatItPercent(data.excess_percent, { decimals: 4 })}
              </p>
            </div>
          )}
          {data.recognition_percent != null && (
            <div>
              <p style={labelStyle}>Coefficiente riconoscimento</p>
              <p style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>
                {formatItPercent(data.recognition_percent, { decimals: 2 })}
              </p>
            </div>
          )}
        </div>
      )}

      {Array.isArray(data.components) && data.components.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 12 }}>
            Dettaglio per componente (Art. 13 multi-oggetto)
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, border: '1px solid #e5e7eb' }}>
              <thead>
                <tr style={{ background: 'var(--color-bg-offset)' }}>
                  <th style={thStyle}>Descrizione</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Variazione %</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Importo €</th>
                </tr>
              </thead>
              <tbody>
                {data.components.map((comp: any, idx: number) => (
                  <tr key={idx} style={{ borderBottom: '1px solid #e5e7eb' }}>
                    <td style={tdStyle}>{comp.description || `Componente ${idx + 1}`}</td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontFamily: 'monospace' }}>
                      {comp.variation_percent != null ? formatItPercent(comp.variation_percent, { decimals: 4, signed: true }) : '—'}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                      {comp.revision_amount != null ? formatItCurrency(comp.revision_amount) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
