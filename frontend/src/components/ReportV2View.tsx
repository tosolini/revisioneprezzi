import React from 'react';
import { RichNotes } from './NotesEditor';
import CalculationResultSection from './CalculationResultSection';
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
  tol_code?: string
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

export interface ActiveCycleLabel {
  sequenceNo: number;
  comparisonPeriod: string;
  statusLabel: string;
}

interface ReportV2ViewProps {
  reportData: ReportData;
  activeCycleLabel?: ActiveCycleLabel | null;
  cyclesSlot?: React.ReactNode;
}

const formatMonthYear = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v.trim()) return null;
  const m = v.trim().match(/^(\d{4})-(\d{2})/);
  if (m) return `${m[2]}/${m[1]}`;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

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

const ReportV2View: React.FC<ReportV2ViewProps> = ({ reportData, activeCycleLabel, cyclesSlot }) => {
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

            {Array.isArray(data.variants) && data.variants.length > 0 && (
              <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid #e5e7eb' }}>
                <p style={{ margin: '0 0 10px', fontSize: 13.5, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                  Varianti in corso d&apos;opera (Art. 7 Allegato II.2-bis)
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {data.variants.map((v: any) => (
                    <div
                      key={v.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'var(--color-bg-muted)',
                        border: '1px solid var(--color-border-light)',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <span>
                          <strong>{v.sequence_no} · {v.label}</strong> ·{' '}
                          {v.variant_type === 'qualitative' ? 'Variante qualitativa (lett. b)' : 'Variante quantitativa (lett. a)'}
                          {v.approval_date ? ` · approvata il ${new Date(v.approval_date).toLocaleDateString('it-IT')}` : ''}
                          {v.approval_reference ? ` (${v.approval_reference})` : ''}
                        </span>
                        {v.new_contract_amount != null && (
                          <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                            Importo post-variante: {formatItCurrency(v.new_contract_amount)}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {(v.tols_enriched || v.tol_selections || []).map((t: any) => (
                          <span
                            key={t.code}
                            style={{
                              fontFamily: 'monospace',
                              fontSize: 11,
                              padding: '2px 7px',
                              borderRadius: 6,
                              background: t.is_new ? '#f3e8ff' : 'var(--color-bg-card)',
                              border: '1px solid var(--color-border-light)',
                            }}
                          >
                            {t.code}: {formatItPercent(t.weight_percent ?? t.weight ?? 0, { maxDecimals: 2 })}
                            {t.is_new ? ' (+nuova)' : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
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

            {Array.isArray(data.variants) && data.variants.length > 0 && (
              <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid #e5e7eb' }}>
                <p style={{ margin: '0 0 10px', fontSize: 13.5, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                  Varianti in corso d&apos;opera (Art. 7 Allegato II.2-bis)
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {data.variants.map((v: any) => (
                    <div
                      key={v.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'var(--color-bg-muted)',
                        border: '1px solid var(--color-border-light)',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <span>
                          <strong>{v.sequence_no} · {v.label}</strong> ·{' '}
                          {v.variant_type === 'qualitative' ? 'Variante qualitativa (lett. b)' : 'Variante quantitativa (lett. a)'}
                          {v.approval_date ? ` · approvata il ${new Date(v.approval_date).toLocaleDateString('it-IT')}` : ''}
                          {v.approval_reference ? ` (${v.approval_reference})` : ''}
                        </span>
                        {v.new_contract_amount != null && (
                          <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                            Importo post-variante: {formatItCurrency(v.new_contract_amount)}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                        {(v.tols_enriched || v.tol_selections || []).map((t: any) => (
                          <span
                            key={t.code}
                            style={{
                              fontFamily: 'monospace',
                              fontSize: 11,
                              padding: '2px 7px',
                              borderRadius: 6,
                              background: t.is_new ? '#f3e8ff' : 'var(--color-bg-card)',
                              border: '1px solid var(--color-border-light)',
                            }}
                          >
                            {t.code}: {formatItPercent(t.weight_percent ?? t.weight ?? 0, { maxDecimals: 2 })}
                            {t.is_new ? ' (+nuova)' : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  const renderAmountsAndDates = () => {
    const section = getSectionByTitle('Importi e Date');
    if (!section) return null;

    const data = section.data;
    const contractType = getSectionByTitle('Dati Contratto')?.data?.contract_type;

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
            <p style={labelStyle}>
              {data.works_sal_mode
                ? (data.effective_contract_amount != null && data.contract_amount != null && Math.abs(data.effective_contract_amount - data.contract_amount) > 0.01
                    ? 'Importo Contrattuale (post-variante)'
                    : 'Importo Contrattuale Lavori')
                : 'Importo Contratto'}
            </p>
            <p style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-primary)', margin: 0 }}>
              {(data.effective_contract_amount ?? data.contract_amount) != null
                ? formatItCurrency(data.effective_contract_amount ?? data.contract_amount)
                : 'N/A'
              }
            </p>
            {data.works_sal_mode && data.effective_contract_amount != null && data.contract_amount != null && Math.abs(data.effective_contract_amount - data.contract_amount) > 0.01 && (
              <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-muted)' }}>
                Originario: {formatItCurrency(data.contract_amount)}
              </p>
            )}
          </div>

          <div>
            <p style={labelStyle}>
              {data.works_sal_mode
                ? (data.active_sal_label ? `Importo SAL Attiva (${data.active_sal_label})` : 'Importo SAL Attiva')
                : 'Importo Assoggettabile'}
            </p>
            <p style={{ fontSize: 24, fontWeight: 700, color: 'var(--color-text-info)', margin: 0 }}>
              {data.works_sal_mode && !data.active_sal_label
                ? 'Nessuna SAL'
                : data.revisable_amount != null
                  ? formatItCurrency(data.revisable_amount)
                  : 'N/A'
              }
            </p>
          </div>

          <div>
            <p style={labelStyle}>
              {data.works_sal_mode ? 'Aggiudicazione (Base 100)' : 'Periodo Base (Aggiudicazione)'}
            </p>
            <p style={{ margin: 0, fontWeight: data.works_sal_mode ? 600 : 400 }}>
              {data.works_sal_mode
                ? (formatMonthYear(data.base_period) || 'N/A')
                : data.base_period
                  ? new Date(data.base_period).toLocaleDateString('it-IT')
                  : 'N/A'
              }
            </p>
          </div>

          <div>
            <p style={labelStyle}>
              {data.works_sal_mode ? 'Finestra Lavorazione SAL Attiva' : 'Periodo Confronto (Rilevazione)'}
            </p>
            {data.works_sal_mode ? (
              (() => {
                const sYm = formatMonthYear(data.sal_period_start);
                const eYm = formatMonthYear(data.sal_period_end);
                if (!sYm || !eYm) {
                  return <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>Nessuna SAL selezionata</p>;
                }
                return (
                  <p style={{ margin: 0, fontWeight: 600 }}>
                    {sYm === eYm ? sYm : `dal ${sYm} al ${eYm}`}
                  </p>
                );
              })()
            ) : (() => {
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

          {data.works_sal_mode && (data.sals_count ?? 0) > 0 && (
            <>
              <div>
                <p style={labelStyle}>Totale SAL Maturati</p>
                <p style={{ margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                  {formatItCurrency(data.total_sal_amount ?? 0)}
                </p>
                {data.progress_percent != null && (
                  <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-muted)' }}>
                    Avanzamento: {formatItPercent(data.progress_percent, { decimals: 1 })} ({data.sals_count} SAL)
                  </p>
                )}
              </div>

              <div>
                <p style={labelStyle}>Totale Revisione Maturata</p>
                <p
                  style={{
                    margin: 0,
                    fontSize: 18,
                    fontWeight: 700,
                    color: (data.total_revision_amount ?? 0) > 0
                      ? 'var(--color-text-revision-down)'
                      : (data.total_revision_amount ?? 0) < 0
                        ? 'var(--color-text-revision-up)'
                        : 'var(--color-text-muted)',
                  }}
                >
                  {formatItCurrency(data.total_revision_amount ?? 0, { signed: true })}
                </p>
              </div>
            </>
          )}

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
              <p style={labelStyle}>{(data.works_sal_mode || data.contract_type === 'works' || contractType === 'works') ? 'Data avvio lavori' : 'Data avvio esecuzione'}</p>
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
            <p style={labelStyle}>
              {data.works_sal_mode
                ? 'Indice Sintetico Base (Aggiudicazione · Base 100)'
                : data.averaging_mode === 'plurimensile_mean'
                  ? 'Indice Base Normalizzato'
                  : 'Indice Sintetico Base'}
            </p>
            <p style={{ fontSize: 36, fontWeight: 700, color: 'var(--color-primary)', margin: 0 }}>
              {data.synthetic_index_base != null
                ? formatItNumber(data.synthetic_index_base, { decimals: 2 })
                : 'N/A'
              }
            </p>
            {data.works_sal_mode ? (
              <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '4px 0 0' }}>
                Fissato a 100 al mese di aggiudicazione ({formatMonthYear(data.award_base_period) || '—'})
              </p>
            ) : (
              data.averaging_mode === 'plurimensile_mean' && data.plurimensile_detail?.raw_base_value != null && (
                <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '4px 0 0' }}>
                  Valore ISTAT grezzo: {formatItNumber(data.plurimensile_detail.raw_base_value, { decimals: 2 })} → base 100
                </p>
              )
            )}
          </div>

          <div>
            <p style={labelStyle}>
              {data.works_sal_mode
                ? (data.calculation_method === 'tabella_c'
                    ? (data.sal_detail?.sal_type === 'monthly'
                        ? 'Indice Base 100 SAL (ISSAL Mensile)'
                        : 'Media Indice SAL Attiva (ISSAL)')
                    : (data.sal_detail?.sal_type === 'monthly'
                        ? 'Indice Base 100 SAL Attiva (Mensile)'
                        : 'Media Indice Periodo SAL Attiva'))
                : data.averaging_mode === 'plurimensile_mean'
                  ? 'Media Indice Periodo'
                  : 'Indice Sintetico Confronto'}
            </p>
            <p style={{ fontSize: 36, fontWeight: 700, color: 'var(--color-text-info)', margin: 0 }}>
              {data.synthetic_index_comparison != null
                ? formatItNumber(data.synthetic_index_comparison, { decimals: (data.works_sal_mode || data.averaging_mode === 'plurimensile_mean') ? 4 : 2 })
                : 'N/A'
              }
            </p>
            {data.works_sal_mode && (
              <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '4px 0 0' }}>
                {data.sal_detail
                  ? `${data.sal_detail.sal_label} · ${data.sal_detail.sal_type === 'monthly' ? '1 mese (punto 6.a)' : `media ${data.sal_detail.months_count} mesi (punto 6.b)`}${data.calculation_method === 'tabella_c' && data.project_comparison_value != null ? ` · IS progetto: ${formatItNumber(data.project_comparison_value, { decimals: 4 })} (${formatItPercent(data.project_variation_percent ?? 0, { decimals: 2, signed: true })})` : ''}`
                  : 'Seleziona o calcola una SAL dal pannello sottostante'}
              </p>
            )}
          </div>
        </div>
        {data.works_sal_mode && Array.isArray(data.base_100_indices) && data.base_100_indices.length > 0 && (
          <div style={{ marginTop: 20 }}>
            <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
              Ancoraggio Base 100 al mese di aggiudicazione (Allegato II.2-bis, {data.calculation_method === 'tabella_c' ? 'Tabella C' : 'Tabella B, punti 2 e 3'})
              {data.active_variant && (
                <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 700, color: '#6d28d9' }}>
                  · Composizione TOL da {data.active_variant.label}
                </span>
              )}
            </p>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, border: '1px solid #e5e7eb' }}>
                <thead>
                  <tr style={{ background: 'var(--color-bg-offset)' }}>
                    <th style={thStyle}>TOL</th>
                    <th style={thStyle}>Serie ISTAT</th>
                    <th style={thStyle}>Peso %</th>
                    <th style={thStyle}>Valore ISTAT grezzo (mo)</th>
                    <th style={thStyle}>Osservazione</th>
                    <th style={thStyle}>Base Normalizzata</th>
                  </tr>
                </thead>
                <tbody>
                  {data.base_100_indices.map((row: any, idx: number) => (
                    <tr key={idx} style={{ borderBottom: '1px solid #e5e7eb' }}>
                      <td style={{ ...tdStyle, fontFamily: 'monospace', fontWeight: 700 }}>
                        {row.tol_code || 'Pre-TOL'}
                      </td>
                      <td style={tdStyle}>
                        <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{row.series_id}</span>
                        {data.series_labels?.[row.series_id] && (
                          <div style={{ fontSize: 11, fontStyle: 'italic', color: 'var(--color-text-muted)' }}>
                            {data.series_labels[row.series_id]}
                          </div>
                        )}
                      </td>
                      <td style={tdStyle}>{row.weight != null ? formatItPercent(row.weight, { maxDecimals: 2 }) : '—'}</td>
                      <td style={{ ...tdStyle, fontFamily: 'monospace' }}>
                        {row.raw_base_value != null ? formatItNumber(row.raw_base_value, { decimals: 2 }) : 'Mancante'}
                      </td>
                      <td style={{ ...tdStyle, fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                        {row.used_base_period
                          ? `${formatMonthYear(row.used_base_period) || row.used_base_period}${row.base_exact ? ' (definitiva)' : ' (fallback)'}`
                          : '—'}
                      </td>
                      <td style={{ ...tdStyle, fontFamily: 'monospace', fontWeight: 700, color: 'var(--color-primary)' }}>
                        100,00
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {data.series_id && (
          <div style={{ marginTop: 16, background: 'var(--color-bg-offset)', borderRadius: 8, padding: '12px 16px' }}>
            <p style={{ ...labelStyle, marginBottom: 4 }}>Serie ISTAT utilizzata per il confronto</p>
            <p style={{ fontFamily: 'monospace', fontSize: 14, fontWeight: 700, margin: 0 }}>{data.series_id}</p>
            {data.series_labels?.[data.series_id] && (
              <p style={{ fontSize: 12, fontStyle: 'italic', color: 'var(--color-text-muted)', margin: '4px 0 0' }}>{data.series_labels[data.series_id]}</p>
            )}
          </div>
        )}
        {data.calculation_method === 'tabella_c' && Array.isArray(data.project_components) && data.project_components.length > 0 && (
          <div style={{ marginTop: 20 }}>
            <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
              Indice sintetico di progetto (IS · tutte le TOL, incluse &le; 4% · verifica soglia &plusmn;3%)
            </p>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, border: '1px solid #e5e7eb' }}>
                <thead>
                  <tr style={{ background: 'var(--color-bg-offset)' }}>
                    <th style={thStyle}>TOL / Serie ISTAT</th>
                    <th style={thStyle}>Peso p_i %</th>
                    <th style={thStyle}>Indice base</th>
                    <th style={thStyle}>Indice confronto</th>
                    <th style={thStyle}>Variazione Vi %</th>
                    <th style={thStyle}>Contributo %</th>
                  </tr>
                </thead>
                <tbody>
                  {data.project_components.map((c: ComponentRow, i: number) => (
                    <tr key={i} style={{ borderBottom: '1px solid #e5e7eb' }}>
                      <td style={tdStyle}>
                        {c.tol_code ? <strong>{c.tol_code} · </strong> : null}
                        {c.series_id}
                        {data.series_labels?.[c.series_id || ''] && (
                          <div style={{ fontSize: 11, fontStyle: 'italic', color: 'var(--color-text-muted)' }}>{data.series_labels[c.series_id || '']}</div>
                        )}
                      </td>
                      <td style={tdStyle}>{c.weight != null ? formatItPercent(c.weight, { maxDecimals: 2 }) : 'N/A'}</td>
                      <td style={tdStyle}>{c.base_value != null ? formatItNumber(c.base_value, { decimals: 2 }) : 'N/A'}</td>
                      <td style={tdStyle}>{c.comparison_value != null ? formatItNumber(c.comparison_value, { decimals: 2 }) : 'N/A'}</td>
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
            {data.project_calc_math && (
              <p style={{ fontFamily: 'monospace', fontSize: 12, marginTop: 8, background: 'var(--color-bg-offset)', padding: '8px 12px', borderRadius: 6 }}>
                {normalizeLegacyItNumbers(data.project_calc_math)}
              </p>
            )}
          </div>
        )}
        {data.components && data.components.length > 0 && (
          <div style={{ marginTop: 20 }}>
            <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
              {data.works_sal_mode
                ? (data.calculation_method === 'tabella_c'
                    ? 'Indice specifico SAL attiva (ISSAL · sole TOL rendicontate netto sicurezza)'
                    : 'Componenti ponderate su SAL attiva (Base 100 → Periodo SAL)')
                : 'Calcolo ponderato per componente (Tabella D punto 7)'}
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
            {data.is_manual_estimate && (
              <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, background: '#fffbeb', border: '1px solid #f59e0b', color: '#92400e', fontSize: 12, fontWeight: 600 }}>
                Stima manuale (non analitica): i pesi specifici ISSAL derivano da percentuali manuali senza computo CME né importi analitici di SAL.
              </div>
            )}
            {data.economic_reconciliation && (
              <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--color-bg-offset)', fontSize: 12 }}>
                <strong>Quadratura SAL (Tabella C lett. e):</strong> Netto lavori base gara {formatItCurrency(data.economic_reconciliation.total_base_net)} · Netto contrattuale {formatItCurrency(data.economic_reconciliation.works_contract_net)} + Sicurezza SAL {formatItCurrency(data.economic_reconciliation.safety_costs_sal ?? 0)} = Atteso SAL_cpx {formatItCurrency(data.economic_reconciliation.expected_sal_cpx)}
                {data.economic_reconciliation.delta != null ? ` (Δ ${formatItCurrency(data.economic_reconciliation.delta, { signed: true })})` : ''}
              </div>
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
        {data.works_calculation_method === 'tabella_c' && (
          <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 8, background: 'var(--color-bg-info)', border: '1px solid var(--color-border-info)', color: 'var(--color-text-info)', fontSize: 12, lineHeight: 1.45 }}>
            <strong>Metodologia alternativa Tabella C (Art. 5, c. 5 Allegato II.2-bis):</strong> tutte le TOL di progetto (comprese quelle &le; 4%) concorrono all&apos;indice sintetico di attivazione IS; ciascun SAL liquida in base al proprio indice specifico ISSAL (netto oneri sicurezza) applicato a SAL_cpx comprensivo sicurezza.
            {data.determina_reference && (
              <div style={{ marginTop: 4 }}>
                <strong>Estremi determina a contrarre / gara:</strong> {data.determina_reference}
              </div>
            )}
            {data.clause_reference && (
              <div style={{ marginTop: 4 }}>
                <strong>Riferimento clausola contrattuale:</strong> {data.clause_reference}
              </div>
            )}
            {data.tabella_c_motivation && (
              <div style={{ marginTop: 4 }}>
                <strong>Motivazione determina a contrarre:</strong> {data.tabella_c_motivation}
              </div>
            )}
            {(data.allegato_i3_max_term_month || data.monitoring_cadence || data.dl_activation_date) && (
              <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                {data.allegato_i3_max_term_month && <span><strong>Base 100 Allegato I.3:</strong> {String(data.allegato_i3_max_term_month).slice(0, 7)}</span>}
                {data.monitoring_cadence && <span><strong>Monitoraggio Art. 3:</strong> {data.monitoring_cadence}</span>}
                {data.dl_activation_date && <span><strong>Accertamento DL:</strong> {String(data.dl_activation_date).slice(0, 10)}</span>}
              </div>
            )}
          </div>
        )}
        {data.art60_applicable === false && (
          <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 8, background: 'var(--color-bg-warning, #fffbeb)', border: '1px solid var(--color-border-warning, #f59e0b)', color: 'var(--color-text-warning, #92400e)', fontSize: 12, lineHeight: 1.45 }}>
            <strong>Avviso normativo (D.Lgs. 50/2016):</strong> per procedure fino al 30/06/2023 non si applica l’art. 60 del D.Lgs. 36/2023; la revisione segue i prezzari regionali aggiornati (disciplina speciale prorogata per il 2026 dalla L. 199/2025, art. 1, c. 490) o la clausola contrattuale ex art. 106.
          </div>
        )}
      </div>
    );
  };

  const renderCalculation = () => {
    const section = getSectionByTitle('Risultato Calcolo');
    if (!section) return null;

    return (
      <div id="report-calculation-section">
        <CalculationResultSection title={section.title} data={section.data} />
      </div>
    );
  };

  return (
    <div style={{ maxWidth: 1152, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 24 }}>
        <h2 style={{ fontSize: 28, fontWeight: 700, margin: 0 }}>Report Revisione Prezzi</h2>
        {activeCycleLabel && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 12px',
              borderRadius: 999,
              fontSize: 12.5,
              fontWeight: 600,
              background: 'var(--color-bg-info)',
              color: 'var(--color-text-info)',
              border: '1px solid var(--color-border-light)',
            }}
          >
            Ciclo #{activeCycleLabel.sequenceNo} · {activeCycleLabel.comparisonPeriod} · {activeCycleLabel.statusLabel}
          </span>
        )}
        {!activeCycleLabel && (() => {
          const calcSec = getSectionByTitle('Risultato Calcolo')?.data;
          if (!calcSec?.works_sal_mode || !calcSec?.active_sal_label) return null;
          const sYm = formatMonthYear(calcSec.active_sal_period_start);
          const eYm = formatMonthYear(calcSec.active_sal_period_end);
          return (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 12px',
                borderRadius: 999,
                fontSize: 12.5,
                fontWeight: 600,
                background: 'var(--color-bg-info)',
                color: 'var(--color-text-info)',
                border: '1px solid var(--color-border-light)',
              }}
            >
              {calcSec.active_sal_label}
              {sYm && eYm ? ` · ${sYm === eYm ? sYm : `${sYm} → ${eYm}`}` : ''}
            </span>
          );
        })()}
      </div>
      
      {renderContractData()}
      {renderClassification()}
      {renderAmountsAndDates()}
      {renderIndices()}
      {renderNormativeParams()}
      {cyclesSlot && (
        <div className="no-print" style={{ marginBottom: 16 }}>
          {cyclesSlot}
        </div>
      )}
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
