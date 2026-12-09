import React from 'react';
import { RichNotes } from './NotesEditor';
import {
  formatItCurrency,
  formatItNumber,
  formatItPercent,
  normalizeLegacyItNumbers,
} from '../utils/formatters';

interface ReportSection {
  title: string;
  data: any;
  order: number;
}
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

interface IndexComponentGroup {
  description?: string
  amount?: number
  series_id?: string
  components?: ComponentRow[]
  calc_math?: string
}

export interface ReportData {
  case_id: string;
  sections: ReportSection[];
  calculation_result?: any;
  generated_at: string;
}

interface ReportV2ViewProps {
  reportData: ReportData;
}

interface CalcStepLike {
  step?: number
  description?: string
  formula?: string
  calculation?: string
  result?: string
  details?: Record<string, unknown>
}

const formatMonthYear = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v.trim()) return null;
  const m = v.trim().match(/^(\d{4})-(\d{2})/);
  if (m) return `${m[2]}/${m[1]}`;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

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
    for (const key of ['serie', 'periodo_base', 'valore_base', 'periodo_confronto', 'valore_confronto']) {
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
};

const headerRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  marginBottom: 16,
};

const iconStyle: React.CSSProperties = {
  width: 24,
  height: 24,
  marginRight: 8,
  color: 'var(--color-primary)',
  flexShrink: 0,
};

const hrStyle: React.CSSProperties = {
  border: 'none',
  borderTop: '1px solid #e5e7eb',
  marginBottom: 16,
};

const gridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
  gap: 16,
};

const labelStyle: React.CSSProperties = {
  fontSize: 13,
  color: 'var(--color-text-muted)',
  marginBottom: 4,
};

const badgeStyle = (color: string): React.CSSProperties => ({
  display: 'inline-block',
  padding: '2px 10px',
  borderRadius: 999,
  fontSize: 13,
  fontWeight: 600,
  background: color === 'blue' ? 'var(--color-bg-info)' : color === 'purple' ? 'var(--color-bg-card)' : color === 'green' ? 'var(--color-bg-success)' : color === 'red' ? 'var(--color-bg-error)' : 'var(--color-border-lighter)',
  color: color === 'blue' ? 'var(--color-text-info)' : color === 'purple' ? 'var(--color-text-info)' : color === 'green' ? 'var(--color-text-success)' : color === 'red' ? 'var(--color-text-error)' : 'var(--color-text-secondary)',
});

const ReportV2View: React.FC<ReportV2ViewProps> = ({ reportData }) => {
  const getSectionByTitle = (title: string): ReportSection | undefined => {
    return reportData.sections.find(s => s.title === title);
  };

  const renderContractData = () => {
    const section = getSectionByTitle('Dati Contratto');
    if (!section) return null;

    const data = section.data;

    return (
      <div style={sectionStyle}>
        <div style={headerRowStyle}>
          <svg style={iconStyle} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{section.title}</h3>
        </div>
        <hr style={hrStyle} />
        
        <div style={gridStyle}>
          <div>
            <p style={labelStyle}>Numero Pratica</p>
            <p style={{ fontWeight: 700 }}>{data.case_number || 'N/A'}</p>
          </div>
          
          <div>
            <p style={labelStyle}>Tipo Contratto</p>
            <span style={badgeStyle(data.contract_type === 'works' ? 'blue' : 'purple')}>
              {data.contract_type_label || 'Non specificato'}
            </span>
          </div>

          <div style={{ gridColumn: '1 / -1' }}>
            <p style={labelStyle}>Oggetto</p>
            <p>{data.title || 'Senza titolo'}</p>
          </div>

          {data.cig && (
            <div>
              <p style={labelStyle}>CIG</p>
              <p>{data.cig}</p>
            </div>
          )}

          {data.cup && (
            <div>
              <p style={labelStyle}>CUP</p>
              <p>{data.cup}</p>
            </div>
          )}
          {data.lotto && (
            <div>
              <p style={labelStyle}>Lotto</p>
              <p>{data.lotto}</p>
            </div>
          )}

          {data.is_duration_contract != null && (
            <div>
              <p style={labelStyle}>Contratto di durata</p>
              <p>{data.is_duration_contract === true ? 'Sì' : 'No'}</p>
            </div>
          )}

          {data.instant_execution != null && (
            <div>
              <p style={labelStyle}>Esecuzione istantanea</p>
              <p>{data.instant_execution === true ? 'Sì' : 'No'}</p>
            </div>
          )}

          {data.operatore_economico && (
            <div style={{ gridColumn: '1 / -1' }}>
              <p style={labelStyle}>Operatore Economico</p>
              <p>{data.operatore_economico}</p>
            </div>
          )}

          {data.created_by && (
            <div>
              <p style={labelStyle}>Creato da</p>
              <p>{data.created_by}</p>
            </div>
          )}

          {data.object_description && (
            <div style={{ gridColumn: '1 / -1' }}>
              <p style={labelStyle}>Descrizione oggetto del contratto</p>
              <p>{data.object_description}</p>
            </div>
          )}

          {data.notes && (
            <div style={{ gridColumn: '1 / -1' }}>
              <p style={labelStyle}>Note iniziali</p>
              <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}><RichNotes html={data.notes} /></div>
            </div>
          )}

          {data.case_notes && (
            <div style={{ gridColumn: '1 / -1' }}>
              <p style={labelStyle}>Note della pratica</p>
              <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}><RichNotes html={data.case_notes} /></div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderClassification = () => {
    const section = getSectionByTitle('Classificazione');
    if (!section) return null;

    const data = section.data;

    return (
      <div style={sectionStyle}>
        <div style={headerRowStyle}>
          <svg style={iconStyle} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
          </svg>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{section.title}</h3>
          <span style={{ marginLeft: 12, ...badgeStyle(data.type === 'TOL' ? 'blue' : 'green') }}>
            {data.type}
          </span>
        </div>
        <hr style={hrStyle} />

        {data.type === 'TOL' ? (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: 'var(--color-bg-offset)' }}>
                    <th style={thStyle}>Codice TOL</th>
                    <th style={thStyle}>Descrizione</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Peso %</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Importo &euro;</th>
                    <th style={thStyle}>Serie ISTAT</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items?.map((item: any, idx: number) => (
                    <tr key={idx} style={{ borderBottom: '1px solid #e5e7eb' }}>
                      <td style={tdStyle}><strong>{item.code}</strong></td>
                      <td style={tdStyle}>{item.description}</td>
                      <td style={{ ...tdStyle, textAlign: 'right' }}>
                        <span style={badgeStyle('blue')}>{formatItPercent(item.weight_percent, { maxDecimals: 2 })}</span>
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                        {item.amount != null ? formatItNumber(item.amount, { decimals: 2 }) : '—'}
                      </td>
                      <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: 12 }}>{item.series_id || 'N/A'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            
            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <span style={{ fontSize: 13, color: 'var(--color-text-muted)', marginRight: 8 }}>Peso Totale:</span>
                <span style={badgeStyle(data.total_weight === 100 ? 'green' : 'red')}>
                  {formatItPercent(data.total_weight || 0, { maxDecimals: 2 })}
                </span>
              </div>
              {data.total_amount != null && (
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <span style={{ fontSize: 13, color: 'var(--color-text-muted)', marginRight: 8 }}>Importo Totale:</span>
                  <span style={{ ...badgeStyle('blue'), fontFamily: 'monospace' }}>
                    {formatItCurrency(data.total_amount)}
                  </span>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: 'var(--color-bg-offset)' }}>
                    <th style={thStyle}>{data.type === 'PRE_TOL' ? 'Serie ISTAT' : 'Codice CPV'}</th>
                    <th style={thStyle}>Descrizione</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Peso %</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Importo &euro;</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items?.map((item: any, idx: number) => (
                    <tr key={idx} style={{ borderBottom: '1px solid #e5e7eb' }}>
                      <td style={tdStyle}><strong>{item.code}</strong></td>
                      <td style={tdStyle}>{item.description}</td>
                      <td style={{ ...tdStyle, textAlign: 'right' }}>
                        <span style={badgeStyle('green')}>{formatItPercent(item.weight_percent, { maxDecimals: 2 })}</span>
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                        {item.amount != null ? formatItNumber(item.amount, { decimals: 2 }) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <span style={{ fontSize: 13, color: 'var(--color-text-muted)', marginRight: 8 }}>Peso Totale:</span>
                <span style={badgeStyle(data.total_weight === 100 ? 'green' : 'red')}>
                  {formatItPercent(data.total_weight || 0, { maxDecimals: 2 })}
                </span>
              </div>
              {data.total_amount != null && (
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <span style={{ fontSize: 13, color: 'var(--color-text-muted)', marginRight: 8 }}>Importo Totale:</span>
                  <span style={{ ...badgeStyle('blue'), fontFamily: 'monospace' }}>
                    {formatItCurrency(data.total_amount)}
                  </span>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  const renderAmountsAndDates = () => {
    const section = getSectionByTitle('Importi e Date');
    if (!section) return null;

    const data = section.data;

    return (
      <div style={sectionStyle}>
        <div style={headerRowStyle}>
          <svg style={iconStyle} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{section.title}</h3>
        </div>
        <hr style={hrStyle} />

        <div style={gridStyle}>
          <div>
            <p style={labelStyle}>Importo Contratto</p>
            <p style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-primary)', margin: 0 }}>
              {data.contract_amount != null
                ? formatItCurrency(data.contract_amount)
                : 'N/A'
              }
            </p>
          </div>

          <div>
            <p style={labelStyle}>Importo Assoggettabile</p>
            <p style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-info)', margin: 0 }}>
              {data.revisable_amount != null
                ? formatItCurrency(data.revisable_amount)
                : 'N/A'
              }
            </p>
          </div>

          <div>
            <p style={labelStyle}>Periodo Base (Aggiudicazione)</p>
            <p style={{ margin: 0 }}>
              {data.base_period 
                ? new Date(data.base_period).toLocaleDateString('it-IT')
                : 'N/A'
              }
            </p>
          </div>

          <div>
            <p style={labelStyle}>Periodo Confronto (Rilevazione)</p>
            {(() => {
              const fromYm = formatMonthYear(data.base_period);
              const toYm = formatMonthYear(data.comparison_period);
              const compDate = data.comparison_period
                ? new Date(data.comparison_period).toLocaleDateString('it-IT')
                : null;
              if (fromYm && toYm) {
                return (
                  <div>
                    <p style={{ margin: 0, fontWeight: 600 }}>
                      dal {fromYm} al {toYm}
                    </p>
                    {compDate && (
                      <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-muted)' }}>
                        Rilevazione: {compDate}
                      </p>
                    )}
                  </div>
                );
              }
              return <p style={{ margin: 0 }}>{compDate || 'N/A'}</p>;
            })()}
          </div>

          {data.stipulation_date && (
            <div>
              <p style={labelStyle}>Data stipula</p>
              <p style={{ margin: 0 }}>
                {new Date(data.stipulation_date).toLocaleDateString('it-IT')}
              </p>
            </div>
          )}

          {data.execution_start_date && (
            <div>
              <p style={labelStyle}>Data avvio esecuzione</p>
              <p style={{ margin: 0 }}>
                {new Date(data.execution_start_date).toLocaleDateString('it-IT')}
              </p>
            </div>
          )}

          {data.contract_end_date && (
            <div>
              <p style={labelStyle}>Termine contratto</p>
              <p style={{ margin: 0 }}>
                {new Date(data.contract_end_date).toLocaleDateString('it-IT')}
              </p>
            </div>
          )}

          {data.duration_months != null && (
            <div>
              <p style={labelStyle}>Durata (mesi)</p>
              <p style={{ margin: 0 }}>{data.duration_months}</p>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderIndices = () => {
    const section = getSectionByTitle('Indici ISTAT');
    if (!section) return null;

    const data = section.data;

    return (
      <div style={sectionStyle}>
        <div style={headerRowStyle}>
          <svg style={iconStyle} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
          </svg>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{section.title}</h3>
        </div>
        <hr style={hrStyle} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          <div>
            <p style={labelStyle}>Indice Sintetico Base</p>
            <p style={{ fontSize: 36, fontWeight: 700, color: 'var(--color-primary)', margin: 0 }}>
              {data.synthetic_index_base != null
                ? formatItNumber(data.synthetic_index_base, { decimals: 2 })
                : 'N/A'
              }
            </p>
          </div>

          <div>
            <p style={labelStyle}>Indice Sintetico Confronto</p>
            <p style={{ fontSize: 36, fontWeight: 700, color: 'var(--color-text-info)', margin: 0 }}>
              {data.synthetic_index_comparison != null
                ? formatItNumber(data.synthetic_index_comparison, { decimals: 2 })
                : 'N/A'
              }
            </p>
          </div>
        </div>
        {data.series_id && (
          <div style={{ marginTop: 16, background: 'var(--color-bg-offset)', borderRadius: 8, padding: '12px 16px' }}>
            <p style={{ ...labelStyle, marginBottom: 4 }}>Serie ISTAT utilizzata per il confronto</p>
            <p style={{ fontFamily: 'monospace', fontSize: 14, fontWeight: 700, margin: 0 }}>{data.series_id}</p>
            {data.series_labels?.[data.series_id] && (
              <p style={{ fontSize: 12, fontStyle: 'italic', color: 'var(--color-text-muted)', margin: '4px 0 0' }}>{data.series_labels[data.series_id]}</p>
            )}
          </div>
        )}
        {data.components && data.components.length > 0 && (
          <div style={{ marginTop: 20 }}>
            <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
              Calcolo ponderato per componente (Tabella D punto 7)
            </p>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, border: '1px solid #e5e7eb' }}>
                <thead>
                  <tr style={{ background: 'var(--color-bg-offset)' }}>
                    <th style={thStyle}>Serie ISTAT</th>
                    <th style={thStyle}>Peso %</th>
                    <th style={thStyle}>Indice base</th>
                    <th style={thStyle}>Indice confronto</th>
                    <th style={thStyle}>Variazione Vi %</th>
                    <th style={thStyle}>Contributo %</th>
                  </tr>
                </thead>
                <tbody>
                  {data.components.map((c: ComponentRow, i: number) => (
                    <tr key={i} style={{ borderBottom: '1px solid #e5e7eb' }}>
                      <td style={tdStyle}>
                        {c.series_id}
                        {data.series_labels?.[c.series_id || ''] && (
                          <div style={{ fontSize: 11, fontStyle: 'italic', color: 'var(--color-text-muted)' }}>{data.series_labels[c.series_id || '']}</div>
                        )}
                      </td>
                      <td style={tdStyle}>{c.weight != null ? formatItPercent(c.weight, { maxDecimals: 2 }) : 'N/A'}</td>
                      <td style={tdStyle}>
                        {c.base_value != null ? (
                          <>
                            {formatItNumber(c.base_value, { decimals: 2 })}
                            {c.base_exact === false && ` (usato ${c.used_base_period})`}
                          </>
                        ) : 'N/A'}
                      </td>
                      <td style={tdStyle}>
                        {c.comparison_value != null ? (
                          <>
                            {formatItNumber(c.comparison_value, { decimals: 2 })}
                            {c.comparison_exact === false && ` (usato ${c.used_comparison_period})`}
                          </>
                        ) : 'N/A'}
                      </td>
                      <td style={tdStyle}>
                        {c.variation_percent != null
                          ? formatItPercent(c.variation_percent, { decimals: 4, signed: true })
                          : 'N/A'}
                      </td>
                      <td style={tdStyle}>
                        {c.contribution_percent != null
                          ? formatItPercent(c.contribution_percent, { decimals: 4, signed: true })
                          : c.variation_percent != null && c.weight != null
                            ? formatItPercent((c.weight / 100) * c.variation_percent, { decimals: 4, signed: true })
                            : 'N/A'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.calc_math && (
              <p style={{ fontFamily: 'monospace', fontSize: 12, marginTop: 8, background: 'var(--color-bg-offset)', padding: '8px 12px', borderRadius: 6 }}>
                {normalizeLegacyItNumbers(data.calc_math)}
              </p>
            )}
          </div>
        )}
        {data.multi_components && data.multi_components.length > 0 && (
          <div style={{ marginTop: 20 }}>
            <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
              Serie ISTAT per componente (Art. 13 multi-oggetto)
            </p>
            {data.multi_components.map((g: IndexComponentGroup, gi: number) => (
              <div key={gi} style={{ marginBottom: 12, border: '1px solid #e5e7eb', borderRadius: 8, padding: '12px 16px' }}>
                <p style={{ fontSize: 13, fontWeight: 700, margin: '0 0 4px' }}>
                  {g.description || `Componente ${gi + 1}`}
                  {g.amount != null ? ` — ${formatItCurrency(g.amount)}` : ''}
                </p>
                {g.series_id && (
                  <p style={{ fontFamily: 'monospace', fontSize: 13, margin: 0 }}>Serie ISTAT: <strong>{g.series_id}</strong></p>
                )}
                {data.series_labels?.[g.series_id || ''] && (
                  <p style={{ fontSize: 12, fontStyle: 'italic', color: 'var(--color-text-muted)', margin: '2px 0 0' }}>{data.series_labels[g.series_id || '']}</p>
                )}
                {Array.isArray(g.components) && g.components.length > 0 && (
                  <div style={{ marginTop: 8, fontSize: 12 }}>
                    {g.components.map((c: ComponentRow, ci: number) => (
                      <div key={ci} style={{ display: 'flex', gap: 12, padding: '2px 0', fontFamily: 'monospace' }}>
                        <span style={{ minWidth: 190 }}>{c.series_id}</span>
                        <span>{formatItPercent(c.weight, { maxDecimals: 2 })}</span>
                        <span>I0 {formatItNumber(c.base_value ?? 0, { decimals: 2 })}</span>
                        <span>It {formatItNumber(c.comparison_value ?? 0, { decimals: 2 })}</span>
                        <span>Vi {formatItPercent(c.variation_percent ?? 0, { decimals: 4 })}</span>
                      </div>
                    ))}
                    {g.calc_math && (
                      <div style={{ fontFamily: 'monospace', marginTop: 6 }}>{normalizeLegacyItNumbers(g.calc_math)}</div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderNormativeParams = () => {
    const section = getSectionByTitle('Parametri Normativi');
    if (!section) return null;

    const data = section.data;

    return (
      <div style={sectionStyle}>
        <h3 style={{ margin: '0 0 16px', fontSize: 18, fontWeight: 700 }}>{section.title}</h3>
        <hr style={hrStyle} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16 }}>
          <div>
            <p style={labelStyle}>Soglia di Attivazione</p>
            <p style={{ fontSize: 28, fontWeight: 700, color: 'var(--color-text-warning)', margin: 0 }}>
              {data.threshold_percent != null ? formatItPercent(data.threshold_percent, { maxDecimals: 2 }) : 'N/A'}
            </p>
          </div>

          <div>
            <p style={labelStyle}>Coefficiente Riconoscimento</p>
            <p style={{ fontSize: 28, fontWeight: 700, color: 'var(--color-primary)', margin: 0 }}>
              {data.recognition_rate_percent != null ? formatItPercent(data.recognition_rate_percent, { maxDecimals: 2 }) : 'N/A'}
            </p>
          </div>

          <div>
            <p style={labelStyle}>Riferimento Normativo</p>
            <p style={{ fontSize: 13, margin: 0 }}>{data.reference || 'N/A'}</p>
          </div>
        </div>
      </div>
    );
  };

  const renderCalculation = () => {
    const section = getSectionByTitle('Risultato Calcolo');
    if (!section) return null;

    const data = section.data;

    if (!data.variation_percent && data.variation_percent !== 0) {
      return (
        <div style={sectionStyle}>
          <div style={headerRowStyle}>
            <svg style={iconStyle} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 0v6m0-6L9 13" />
            </svg>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{section.title}</h3>
          </div>
          <hr style={hrStyle} />
          
          <div style={{ background: 'var(--color-bg-info)', border: '1px solid #bfdbfe', borderRadius: 8, padding: 16 }}>
            <p style={{ color: 'var(--color-text-info)', margin: 0, fontSize: 14 }}>
              Calcolo non ancora eseguito. Completare i passaggi precedenti per visualizzare il risultato.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div style={sectionStyle}>
        <div style={headerRowStyle}>
          <svg style={iconStyle} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 0v6m0-6L9 13" />
          </svg>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{section.title}</h3>
        </div>
        <hr style={hrStyle} />

        {data.base_link_applied && (
          <div style={{
            marginBottom: 20,
            padding: '10px 14px',
            backgroundColor: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: 6,
            fontSize: 13,
            color: '#1e40af'
          }}>
            <strong>Raccordo Basi ISTAT:</strong> {
              typeof data.base_link_details === 'object' && data.base_link_details?.note
                ? normalizeLegacyItNumbers(String(data.base_link_details.note))
                : Array.isArray(data.base_link_details)
                ? data.base_link_details.map((item: unknown) => normalizeLegacyItNumbers(String(item))).join('; ')
                : 'Il calcolo attraversa il cambio di base ISTAT (Base 2015 -> Base 2025). È stato applicato il coefficiente di raccordo ufficiale ex Reg. UE 2025/1182.'
            }
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr', gap: 24, marginBottom: 24 }}>
          <div>
            <p style={labelStyle}>Variazione</p>
            <p style={{
              fontSize: 36, fontWeight: 700, margin: 0,
              color: data.variation_percent >= 0 ? 'var(--color-text-revision-down)' : 'var(--color-text-revision-up)',
            }}>
              {formatItPercent(data.variation_percent, { decimals: 2, signed: true })}
            </p>
          </div>

          <div>
            <p style={{ ...labelStyle, marginBottom: 8 }}>Soglia</p>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              {data.threshold_exceeded ? (
                <svg style={{ width: 32, height: 32, color: 'var(--color-text-revision-down)' }} fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
              ) : (
                <svg style={{ width: 32, height: 32, color: 'var(--color-text-revision-up)' }} fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                </svg>
              )}
              <span style={{ marginLeft: 8 }}>{data.threshold_exceeded ? 'Superata' : 'Non Superata'}</span>
            </div>
          </div>

          <div>
            <p style={labelStyle}>Importo Revisionale</p>
            <p style={{
              fontSize: 40, fontWeight: 700, margin: 0,
              color: data.revision_amount > 0 ? 'var(--color-text-revision-down)' : data.revision_amount < 0 ? 'var(--color-text-revision-up)' : 'var(--color-text-muted)',
            }}>
              {formatItCurrency(data.revision_amount || 0, { signed: true })}
            </p>
            {data.revision_type && (
              <span style={badgeStyle(data.revision_type === 'aumento' ? 'green' : 'red')}>
                {data.revision_type === 'aumento' ? 'AUMENTO' : 'DECURTAZIONE'}
              </span>
            )}
          </div>
        </div>

        {data.formula_steps && data.formula_steps.length > 0 && (
          <div style={{ marginTop: 24 }}>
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
    );
  };

  return (
    <div style={{ maxWidth: 1152, margin: '0 auto' }}>
      <h2 style={{ fontSize: 28, fontWeight: 700, marginBottom: 24 }}>Report Revisione Prezzi</h2>
      
      {renderContractData()}
      {renderClassification()}
      {renderAmountsAndDates()}
      {renderIndices()}
      {renderNormativeParams()}
      {renderCalculation()}

      <div style={{ marginTop: 24, textAlign: 'right' }}>
        <p style={{ fontSize: 11, color: 'var(--color-text-light)' }}>
          Generato il: {new Date(reportData.generated_at).toLocaleString('it-IT')}
        </p>
      </div>
    </div>
  );
};

const thStyle: React.CSSProperties = {
  padding: '8px 16px',
  textAlign: 'left',
  fontSize: 11,
  fontWeight: 600,
  color: 'var(--color-text-muted)',
};

const tdStyle: React.CSSProperties = {
  padding: '12px 16px',
};

export default ReportV2View;
