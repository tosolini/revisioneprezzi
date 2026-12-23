import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import type { ReportData } from '../components/ReportV2View';
import {
  formatItCurrency,
  formatItNumber,
  formatItPercent,
  normalizeLegacyItNumbers,
} from './formatters';

// Builder pdfmake per il dossier "Report Revisione Prezzi".
// Parità di contenuto con ReportV2View (6 sezioni + footer), layout
// ottimizzato carta: tabelle con testata ripetuta, sezioni indivisibili
// dove ha senso, header/footer e numeri di pagina.
// pdfmake è caricato con import() dinamico: resta fuori dal bundle principale.

interface AnyRecord {
  [key: string]: any;
}

const NA = '—';

function str(v: unknown): string {
  if (v == null) return NA;
  if (typeof v === 'number') return formatItNumber(v);
  if (typeof v === 'string') return normalizeLegacyItNumbers(v);
  if (typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

function eur(v: unknown, decimals = 2): string {
  return formatItCurrency(v, { decimals, fallback: NA });
}

function itDate(v: unknown): string {
  if (typeof v !== 'string' || !v) return NA;
  const d = new Date(v.length === 7 ? `${v}-01` : v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleDateString('it-IT');
}

function stripHtml(html: unknown): string {
  if (typeof html !== 'string' || !html) return '';
  // Output destinato a testo PDF (mai HTML): i <br> e le chiusure di
  // blocco diventano a capo, poi parsing DOM reale (niente regex) con
  // rimozione di script/style ed estrazione del solo testo.
  const withBreaks = html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n');
  const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
  doc.querySelectorAll('script,style').forEach(el => el.remove());
  const text = doc.body.textContent ?? '';
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function sectionOf(report: ReportData, title: string): AnyRecord | null {
  const s = report.sections.find(x => x.title === title);
  return s ? (s.data as AnyRecord) : null;
}

function pair(label: string, value: string): AnyRecord {
  return {
    stack: [
      { text: label, style: 'label' },
      { text: value || NA, style: 'value', margin: [0, 0, 0, 8] },
    ],
  };
}

function sectionHeader(title: string, badge?: string): AnyRecord[] {
  const row: AnyRecord[] = [{ text: title, style: 'h2', margin: [0, 0, 0, 6] }];
  if (badge) row.push({ text: badge, style: 'badge', margin: [0, 0, 0, 6] });
  return [{ columns: row, unbreakable: true }, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5, lineColor: '#e5e7eb' }], margin: [0, 0, 0, 10] }];
}

function pdfTable(header: string[], rows: (string | AnyRecord)[][], widths?: (string | number)[]): AnyRecord {
  const cell = (c: string | AnyRecord) =>
    typeof c === 'string' ? { text: c, style: 'td' } : c;
  return {
    table: {
      headerRows: 1,
      widths: widths || header.map(() => '*'),
      body: [
        header.map(h => ({ text: h, style: 'th' })),
        ...rows.map(r => r.map(cell)),
      ],
    },
    layout: 'lightHorizontalLines',
    fontSize: 8.5,
    margin: [0, 0, 0, 8],
  };
}

function seriesCell(code: string, labels?: Record<string, string>): AnyRecord {
  const desc = labels?.[code];
  if (!desc) return { text: code, style: 'td' };
  return {
    stack: [
      { text: code, style: 'td' },
      { text: desc, italics: true, fontSize: 7.5, color: '#6b7280' },
    ],
  };
}

function calcStepExtras(step: AnyRecord): string[] {
  const details: AnyRecord = step.details ?? {};
  const lines: string[] = [];
  if (step.step === 0) {
    for (const k of ['tipo_contratto', 'soglia_attivazione', 'coefficiente_riconoscimento', 'riferimento']) {
      if (details[k] != null) lines.push(`${k}: ${str(details[k])}`);
    }
  }
  if (step.step === 1) {
    for (const k of ['serie', 'modalita', 'periodo_base', 'periodo_sal_inizio', 'periodo_sal_fine', 'valore_base_grezzo', 'valore_base', 'periodo_confronto', 'valore_confronto_grezzo', 'valore_confronto', 'periodi_inclusi_media']) {
      if (details[k] != null) lines.push(`${k}: ${str(details[k])}`);
    }
  }
  const calc = typeof details.calculation === 'string' && details.calculation
    ? normalizeLegacyItNumbers(details.calculation)
    : (typeof step.calculation === 'string' ? normalizeLegacyItNumbers(step.calculation) : '');
  if (calc) lines.push(calc);
  if (Array.isArray(details.component_details)) {
    for (const c of details.component_details as AnyRecord[]) {
      lines.push(
        `${c.series_id ?? ''}  ${c.weight != null ? formatItPercent(c.weight, { maxDecimals: 2 }) : ''}  ` +
        `I0 ${c.base_value != null ? formatItNumber(c.base_value) : ''}${c.base_exact === false && c.used_base_period ? ` (usato ${c.used_base_period})` : ''}  ` +
        `It ${c.comparison_value != null ? formatItNumber(c.comparison_value) : ''}${c.comparison_exact === false && c.used_comparison_period ? ` (usato ${c.used_comparison_period})` : ''}  ` +
        `Vi ${c.variation_percent != null ? formatItPercent(c.variation_percent, { maxDecimals: 4 }) : ''}  ` +
        `→ ${c.contribution_percent != null ? formatItPercent(c.contribution_percent, { maxDecimals: 4 }) : ''}`,
      );
    }
  }
  return lines;
}

function renderContract(d: AnyRecord): AnyRecord[] {
  const out = sectionHeader('Dati Contratto');
  const cols: AnyRecord[] = [
    pair('Numero Pratica', str(d.case_number ?? 'N/A')),
    pair('Tipo Contratto', str(d.contract_type_label ?? 'Non specificato')),
  ];
  if (d.title) cols.push(pair('Oggetto', str(d.title)));
  if (d.cig) cols.push(pair('CIG', str(d.cig)));
  if (d.cup) cols.push(pair('CUP', str(d.cup)));
  if (d.lotto) cols.push(pair('Lotto', str(d.lotto)));
  if (d.is_duration_contract != null) cols.push(pair('Contratto di durata', d.is_duration_contract === true ? 'Sì' : 'No'));
  if (d.instant_execution != null) cols.push(pair('Esecuzione istantanea', d.instant_execution === true ? 'Sì' : 'No'));
  if (d.operatore_economico) cols.push(pair('Operatore Economico', str(d.operatore_economico)));
  if (d.created_by) cols.push(pair('Creato da', str(d.created_by)));
  if (d.object_description) cols.push(pair('Descrizione oggetto del contratto', str(d.object_description)));
  const notes = stripHtml(d.notes);
  if (notes) cols.push(pair('Note iniziali', notes));
  const caseNotes = stripHtml(d.case_notes);
  if (caseNotes) cols.push(pair('Note della pratica', caseNotes));
  out.push({ columns: [{ stack: cols.slice(0, Math.ceil(cols.length / 2)) }, { stack: cols.slice(Math.ceil(cols.length / 2)) }], columnGap: 16, margin: [0, 0, 0, 4] });
  return out;
}

function renderClassification(d: AnyRecord): AnyRecord[] {
  const out = sectionHeader('Classificazione', str(d.type));
  const isTol = d.type === 'TOL';
  const header = isTol
    ? ['Codice TOL', 'Descrizione', 'Peso %', 'Importo €', 'Serie ISTAT']
    : [d.type === 'PRE_TOL' ? 'Serie ISTAT' : 'Codice CPV', 'Descrizione', 'Peso %', 'Importo €'];
  const rows = ((d.items ?? []) as AnyRecord[]).map(it => {
    const base = [
      String(it.code ?? NA),
      str(it.description),
      formatItPercent(it.weight_percent, { maxDecimals: 2 }),
      it.amount != null ? eur(it.amount) : NA,
    ];
    return isTol ? [...base, String(it.series_id ?? 'N/A')] : base;
  });
  out.push(pdfTable(header, rows, isTol ? ['auto', '*', 'auto', 'auto', 'auto'] : ['auto', '*', 'auto', 'auto']));
  const totals: string[] = [`Peso Totale: ${formatItPercent(d.total_weight ?? 0, { maxDecimals: 2 })}`];
  if (d.total_amount != null) totals.push(`Importo Totale: ${eur(d.total_amount)}`);
  out.push({ text: totals.join('    ·    '), style: 'totals', margin: [0, 2, 0, 4] });
  if (isTol && Array.isArray(d.variants) && d.variants.length > 0) {
    out.push({ text: "Varianti in corso d'opera (Art. 7 Allegato II.2-bis)", style: 'sub', margin: [0, 6, 0, 4] });
    const vRows = (d.variants as AnyRecord[]).map(v => {
      const tolsText = ((v.tols_enriched ?? v.tol_selections ?? []) as AnyRecord[])
        .map(t => `${String(t.code)}: ${formatItPercent(t.weight_percent ?? t.weight ?? 0, { maxDecimals: 2 })}${t.is_new ? ' (+nuova)' : ''}`)
        .join(', ');
      return [
        `${String(v.sequence_no ?? '')} · ${str(v.label)}`,
        v.variant_type === 'qualitative' ? 'Qualitativa (lett. b)' : 'Quantitativa (lett. a)',
        itDate(v.approval_date),
        v.new_contract_amount != null ? eur(v.new_contract_amount) : 'Invariato',
        tolsText,
      ];
    });
    out.push(pdfTable(['Variante', 'Tipologia', 'Approvazione', 'Importo post-var.', 'Composizione TOL'], vRows, ['auto', 'auto', 'auto', 'auto', '*']));
  }
  return out;
}

function renderAmounts(d: AnyRecord): AnyRecord[] {
  const out = sectionHeader('Importi e Date');
  if (d.works_sal_mode) {
    const mFrom = typeof d.base_period === 'string' ? d.base_period.match(/^(\d{4})-(\d{2})/) : null;
    const sM = typeof d.sal_period_start === 'string' ? d.sal_period_start.match(/^(\d{4})-(\d{2})/) : null;
    const eM = typeof d.sal_period_end === 'string' ? d.sal_period_end.match(/^(\d{4})-(\d{2})/) : null;
    const winLabel = sM && eM
      ? (sM[0] === eM[0] ? `${sM[2]}/${sM[1]}` : `dal ${sM[2]}/${sM[1]} al ${eM[2]}/${eM[1]}`)
      : 'Nessuna SAL selezionata';
    const cols: AnyRecord[] = [
      pair(
        d.effective_contract_amount != null && d.contract_amount != null && Math.abs(d.effective_contract_amount - d.contract_amount) > 0.01
          ? 'Importo Contrattuale (post-variante)'
          : 'Importo Contrattuale Lavori',
        (d.effective_contract_amount ?? d.contract_amount) != null ? eur(d.effective_contract_amount ?? d.contract_amount) : 'N/A',
      ),
      pair(
        d.active_sal_label ? `Importo SAL Attiva (${str(d.active_sal_label)})` : 'Importo SAL Attiva',
        d.active_sal_label && d.revisable_amount != null ? eur(d.revisable_amount) : 'Nessuna SAL',
      ),
      pair('Aggiudicazione (Base 100)', mFrom ? `${mFrom[2]}/${mFrom[1]}` : 'N/A'),
      pair('Finestra Lavorazione SAL Attiva', winLabel),
    ];
    if ((d.sals_count ?? 0) > 0) {
      cols.push(pair(
        'Totale SAL Maturati',
        `${eur(d.total_sal_amount ?? 0)}${d.progress_percent != null ? ` (${formatItPercent(d.progress_percent, { decimals: 1 })} del contratto)` : ''}`,
      ));
      cols.push(pair('Totale Revisione Maturata', formatItCurrency(d.total_revision_amount || 0, { signed: true })));
    }
    if (d.stipulation_date) cols.push(pair('Data stipula', itDate(d.stipulation_date)));
    if (d.execution_start_date) cols.push(pair('Data avvio lavori', itDate(d.execution_start_date)));
    if (d.contract_end_date) cols.push(pair('Termine contratto', itDate(d.contract_end_date)));
    if (d.duration_months != null) cols.push(pair('Durata (mesi)', str(d.duration_months)));
    out.push({ columns: [{ stack: cols.filter((_, i) => i % 2 === 0) }, { stack: cols.filter((_, i) => i % 2 === 1) }], columnGap: 16, margin: [0, 0, 0, 4] });
    return out;
  }
  const cols = [
    pair('Importo Contratto', d.contract_amount ? eur(d.contract_amount) : 'N/A'),
    pair('Importo Assoggettabile', d.revisable_amount ? eur(d.revisable_amount) : 'N/A'),
    pair('Periodo Base (Aggiudicazione)', d.base_period ? itDate(d.base_period) : 'N/A'),
    pair(
      'Periodo Confronto (Rilevazione)',
      (() => {
        const mFrom = typeof d.base_period === 'string' ? d.base_period.match(/^(\d{4})-(\d{2})/) : null;
        const mTo = typeof d.comparison_period === 'string' ? d.comparison_period.match(/^(\d{4})-(\d{2})/) : null;
        if (mFrom && mTo) {
          return `dal ${mFrom[2]}/${mFrom[1]} al ${mTo[2]}/${mTo[1]} (rilevazione ${itDate(d.comparison_period)})`;
        }
        return d.comparison_period ? itDate(d.comparison_period) : 'N/A';
      })(),
    ),
  ];
  if (d.stipulation_date) cols.push(pair('Data stipula', itDate(d.stipulation_date)));
  if (d.execution_start_date) cols.push(pair((d.works_sal_mode || d.contract_type === 'works') ? 'Data avvio lavori' : 'Data avvio esecuzione', itDate(d.execution_start_date)));
  if (d.contract_end_date) cols.push(pair('Termine contratto', itDate(d.contract_end_date)));
  if (d.duration_months != null) cols.push(pair('Durata (mesi)', str(d.duration_months)));
  out.push({ columns: [{ stack: cols.filter((_, i) => i % 2 === 0) }, { stack: cols.filter((_, i) => i % 2 === 1) }], columnGap: 16, margin: [0, 0, 0, 4] });
  return out;
}

function renderIndices(d: AnyRecord): AnyRecord[] {
  const out = sectionHeader('Indici ISTAT');
  const compDecs = (d.works_sal_mode || d.averaging_mode === 'plurimensile_mean') ? 4 : 2;
  out.push({
    columns: [
      { stack: [{ text: d.works_sal_mode ? 'Indice Sintetico Base (Base 100)' : 'Indice Sintetico Base', style: 'label' }, { text: d.synthetic_index_base != null ? formatItNumber(d.synthetic_index_base, { decimals: 2 }) : 'N/A', style: 'big' }] },
      { stack: [{ text: d.works_sal_mode ? (d.calculation_method === 'tabella_c' ? (d.sal_detail?.sal_type === 'monthly' ? 'Indice Specifico ISSAL (Mensile)' : 'Media Indice SAL (ISSAL)') : (d.sal_detail?.sal_type === 'monthly' ? 'Indice Base 100 SAL Mensile' : 'Media Indice Periodo SAL')) : 'Indice Sintetico Confronto', style: 'label' }, { text: d.synthetic_index_comparison != null ? formatItNumber(d.synthetic_index_comparison, { decimals: compDecs }) : 'N/A', style: 'big' }] },
    ],
    columnGap: 16,
    margin: [0, 0, 0, 8],
  });
  if (d.works_sal_mode && Array.isArray(d.base_100_indices) && d.base_100_indices.length > 0) {
    out.push({ text: `Ancoraggio Base 100 al mese di aggiudicazione (Allegato II.2-bis, ${d.calculation_method === 'tabella_c' ? 'Tabella C' : 'Tabella B, punti 2 e 3'})${d.active_variant ? ` · ${str(d.active_variant.label)}` : ''}`, style: 'sub', margin: [0, 4, 0, 4] });
    const bRows = (d.base_100_indices as AnyRecord[]).map(row => [
      str(row.tol_code ?? 'Pre-TOL'),
      seriesCell(String(row.series_id ?? 'N/A'), d.series_labels),
      row.weight != null ? formatItPercent(row.weight, { maxDecimals: 2 }) : NA,
      row.raw_base_value != null ? formatItNumber(row.raw_base_value, { decimals: 2 }) : 'Mancante',
      row.used_base_period ? `${String(row.used_base_period).slice(0, 7)}${row.base_exact ? ' (def.)' : ' (fallback)'}` : NA,
      '100,00',
    ]);
    out.push(pdfTable(['TOL', 'Serie ISTAT', 'Peso %', 'Valore grezzo (mo)', 'Osservazione', 'Base'], bRows, ['auto', '*', 'auto', 'auto', 'auto', 'auto']));
  }
  if (d.series_id) {
    out.push({ text: `Serie ISTAT utilizzata per il confronto: ${str(d.series_id)}`, style: 'box', margin: [0, 0, 0, d.series_labels?.[d.series_id] ? 0 : 8] });
    if (d.series_labels?.[d.series_id]) {
      out.push({ text: str(d.series_labels[d.series_id]), italics: true, fontSize: 8.5, color: '#6b7280', margin: [0, 0, 0, 8] });
    }
  }
  if (d.calculation_method === 'tabella_c' && Array.isArray(d.project_components) && d.project_components.length > 0) {
    out.push({ text: 'Indice sintetico di progetto (IS · tutte le TOL, incluse <= 4%)', style: 'sub', margin: [0, 4, 0, 4] });
    const pRows = (d.project_components as AnyRecord[]).map(c => {
      const contribVal = c.contribution_percent !== undefined && c.contribution_percent !== null
        ? c.contribution_percent
        : (c.variation_percent != null && c.weight != null
          ? ((c.weight as number) / 100) * (c.variation_percent as number)
          : null);
      const labelPrefix = c.tol_code ? `${str(c.tol_code)} · ` : '';
      return [
        `${labelPrefix}${seriesCell(String(c.series_id ?? 'N/A'), d.series_labels)}`,
        c.weight != null ? formatItPercent(c.weight, { maxDecimals: 2 }) : 'N/A',
        c.base_value != null ? formatItNumber(c.base_value, { decimals: 2 }) : 'N/A',
        c.comparison_value != null ? formatItNumber(c.comparison_value, { decimals: 2 }) : 'N/A',
        c.variation_percent != null ? formatItPercent(c.variation_percent, { decimals: 4, signed: true }) : 'N/A',
        contribVal != null ? formatItPercent(contribVal, { decimals: 4, signed: true }) : 'N/A',
      ];
    });
    out.push(pdfTable(['TOL / Serie ISTAT', 'Peso p_i %', 'Indice base', 'Indice confronto', 'Variazione Vi %', 'Contributo %'], pRows));
    if (d.project_calc_math) out.push({ text: normalizeLegacyItNumbers(String(d.project_calc_math)), style: 'mono', margin: [0, 0, 0, 8] });
  }
  if (Array.isArray(d.components) && d.components.length > 0) {
    out.push({ text: d.works_sal_mode ? (d.calculation_method === 'tabella_c' ? 'Indice specifico SAL attiva (ISSAL · sole TOL rendicontate)' : 'Componenti ponderate su SAL attiva (Base 100 → Periodo SAL)') : 'Calcolo ponderato per componente (Tabella D punto 7)', style: 'sub', margin: [0, 4, 0, 4] });
    const rows = (d.components as AnyRecord[]).map(c => {
      const contribVal = c.contribution_percent !== undefined && c.contribution_percent !== null
        ? c.contribution_percent
        : (c.variation_percent != null && c.weight != null
          ? ((c.weight as number) / 100) * (c.variation_percent as number)
          : null);
      return [
        seriesCell(String(c.series_id ?? 'N/A'), d.series_labels),
        c.weight != null ? formatItPercent(c.weight, { maxDecimals: 2 }) : 'N/A',
        c.base_value != null
          ? `${formatItNumber(c.base_value, { decimals: 2 })}${c.base_exact === false ? ` (usato ${c.used_base_period})` : ''}`
          : 'N/A',
        c.comparison_value != null
          ? `${formatItNumber(c.comparison_value, { decimals: 2 })}${c.comparison_exact === false ? ` (usato ${c.used_comparison_period})` : ''}`
          : 'N/A',
        c.variation_percent != null ? formatItPercent(c.variation_percent, { decimals: 4, signed: true }) : 'N/A',
        contribVal != null ? formatItPercent(contribVal, { decimals: 4, signed: true }) : 'N/A',
      ];
    });
    out.push(pdfTable(['Serie ISTAT', 'Peso %', 'Indice base', 'Indice confronto', 'Variazione Vi %', 'Contributo %'], rows));
    if (d.calc_math) out.push({ text: normalizeLegacyItNumbers(String(d.calc_math)), style: 'mono', margin: [0, 0, 0, 8] });
    if (d.is_manual_estimate) {
      out.push({
        text: 'AVVISO — Stima manuale (non analitica): i pesi specifici ISSAL derivano da percentuali manuali senza computo CME né importi analitici di SAL.',
        style: 'info',
        margin: [0, 2, 0, 6],
      });
    }
    if (d.economic_reconciliation && typeof d.economic_reconciliation === 'object') {
      out.push({
        text: `Quadratura economica SAL: Lavori base gara ${eur(d.economic_reconciliation.total_base_net)} · Netto contrattuale ${eur(d.economic_reconciliation.works_contract_net)} + Sicurezza SAL ${eur(d.economic_reconciliation.safety_costs_sal ?? 0)} = Atteso SAL_cpx ${eur(d.economic_reconciliation.expected_sal_cpx)}`,
        fontSize: 8.5,
        color: '#334155',
        margin: [0, 0, 0, 6],
      });
    }
  }
  if (Array.isArray(d.multi_components) && d.multi_components.length > 0) {
    out.push({ text: 'Serie ISTAT per componente (Art. 13 multi-oggetto)', style: 'sub', margin: [0, 4, 0, 4] });
    for (const [gi, g] of (d.multi_components as AnyRecord[]).entries()) {
      const lines = [
        `${str(g.description ?? `Componente ${gi + 1}`)}${g.amount != null ? ` — ${eur(g.amount)}` : ''}`,
        ...(g.series_id ? [`Serie ISTAT: ${str(g.series_id)}`] : []),
        ...((Array.isArray(g.components) ? g.components : []) as AnyRecord[]).map(
          c => `${String(c.series_id ?? '')}  ${formatItPercent(c.weight, { maxDecimals: 2 })}  I0 ${formatItNumber(c.base_value ?? 0, { decimals: 2 })}  It ${formatItNumber(c.comparison_value ?? 0, { decimals: 2 })}  Vi ${formatItPercent(c.variation_percent ?? 0, { decimals: 4 })}`,
        ),
        ...(g.calc_math ? [normalizeLegacyItNumbers(String(g.calc_math))] : []),
      ];
      out.push({ text: lines.join('\n'), style: 'mono', margin: [0, 0, 0, g.series_id && d.series_labels?.[g.series_id] ? 0 : 6] });
      if (g.series_id && d.series_labels?.[g.series_id]) {
        out.push({ text: str(d.series_labels[g.series_id]), italics: true, fontSize: 8, color: '#6b7280', margin: [0, 0, 0, 6] });
      }
    }
  }
  return out;
}

function renderNormative(d: AnyRecord): AnyRecord[] {
  const out = sectionHeader('Parametri Normativi');
  out.push({
    columns: [
      { stack: [{ text: 'Soglia di Attivazione', style: 'label' }, { text: d.threshold_percent != null ? formatItPercent(d.threshold_percent, { maxDecimals: 2 }) : 'N/A', style: 'med' }] },
      { stack: [{ text: 'Coefficiente Riconoscimento', style: 'label' }, { text: d.recognition_rate_percent != null ? formatItPercent(d.recognition_rate_percent, { maxDecimals: 2 }) : 'N/A', style: 'med' }] },
      { stack: [{ text: 'Riferimento Normativo', style: 'label' }, { text: str(d.reference ?? 'N/A'), fontSize: 9 }] },
    ],
    columnGap: 16,
    margin: [0, 0, 0, 4],
  });
  if (d.works_calculation_method === 'tabella_c') {
    const detRef = d.determina_reference ? ` Estremi determina: ${str(d.determina_reference)}.` : '';
    const clauseRef = d.clause_reference ? ` Clausola contrattuale: ${str(d.clause_reference)}.` : '';
    const i3Ref = d.allegato_i3_max_term_month ? ` Base 100 Allegato I.3: ${String(d.allegato_i3_max_term_month).slice(0, 7)}.` : '';
    out.push({
      text: `Metodologia alternativa Tabella C (Art. 5, c. 5): verifica attivazione su IS progetto (tutte le TOL, incluse <= 4%) e liquidazione su ISSAL specifico (netto sicurezza).${detRef}${clauseRef}${d.tabella_c_motivation ? ` Motivazione determina: ${str(d.tabella_c_motivation)}.` : ''}${i3Ref}`,
      style: 'info',
      margin: [0, 4, 0, 6],
    });
  }
  return out;
}

function renderCalculation(d: AnyRecord): AnyRecord[] {
  const out = sectionHeader('Risultato Calcolo');
  const salStatusLabels: Record<string, string> = {
    planned: 'Pianificata',
    waiting_data: 'In attesa dati',
    calculated: 'Calcolata (bozza)',
    approved: 'Approvata',
    void: 'Annullata',
  };

  const renderPlurimensileBlock = (pd: AnyRecord | null | undefined, heading: string) => {
    if (!pd) return;
    out.push({ text: heading, style: 'sub', margin: [0, 6, 0, 4] });
    const comps: AnyRecord[] = Array.isArray(pd.monthly_points)
      ? [{ series_id: pd.series_id, raw_base_value: pd.raw_base_value, mean_normalized_value: pd.mean_normalized_value, monthly_points: pd.monthly_points }]
      : Array.isArray(pd.components)
      ? pd.components
      : [];
    for (const c of comps) {
      out.push({
        text: `${str(c.series_id)} · Base grezzo: ${formatItNumber(c.raw_base_value)} → Base 100 · Media periodo: ${formatItNumber(c.mean_normalized_value, { decimals: 4 })}`,
        fontSize: 9,
        margin: [0, 2, 0, 2],
      });
      if (Array.isArray(c.monthly_points) && c.monthly_points.length > 0) {
        const ptRows = (c.monthly_points as AnyRecord[]).map(pt => [
          str(pt.period).slice(0, 7),
          formatItNumber(pt.homogenized_value ?? pt.raw_value, { decimals: 2 }),
          formatItNumber(pt.normalized_value, { decimals: 4 }),
          formatItPercent(pt.delta_percent, { decimals: 4, signed: true }),
        ]);
        out.push(pdfTable(['Periodo', 'Indice grezzo', 'Base 100', 'Delta da 100'], ptRows, ['*', 'auto', 'auto', 'auto']));
      }
    }
  };

  if (d.works_sal_mode && Array.isArray(d.works_sals) && d.works_sals.length > 0) {
    out.push({ text: 'Riepilogo Stati di Avanzamento Lavori (SAL) Revisionali', style: 'sub', margin: [0, 4, 0, 4] });
    const salRows = (d.works_sals as AnyRecord[]).map(s => {
      const sPer = String(s.period_start ?? '').slice(0, 7);
      const ePer = String(s.period_end ?? '').slice(0, 7);
      const win = sPer && ePer ? (sPer === ePer ? sPer : `${sPer} → ${ePer}`) : NA;
      return [
        String(s.sequence_no ?? NA),
        str(s.label),
        win,
        s.sal_type === 'monthly' ? 'Mensile' : `Plurim. (${s.months_count ?? 0}m)`,
        s.amount != null ? eur(s.amount) : NA,
        s.comparison_value != null ? formatItNumber(s.comparison_value, { decimals: 4 }) : NA,
        s.revision_coefficient != null ? formatItNumber(s.revision_coefficient, { decimals: 4 }) : NA,
        s.variation_percent != null ? formatItPercent(s.variation_percent, { decimals: 2, signed: true }) : NA,
        s.revision_amount != null ? formatItCurrency(s.revision_amount, { signed: true }) : NA,
        salStatusLabels[String(s.status)] || str(s.status),
      ];
    });
    out.push(pdfTable(
      ['#', 'SAL', 'Periodo', 'Tipo', 'Importo €', 'IS px', 'Coeff.', 'Var. %', 'Revisione €', 'Stato'],
      salRows,
      ['auto', '*', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'],
    ));
    const sm = (d.works_sal_summary ?? {}) as AnyRecord;
    out.push({
      text: `Totale SAL maturati: ${eur(sm.total_sal_amount ?? 0)}${sm.progress_percent != null ? ` (${formatItPercent(sm.progress_percent, { decimals: 1 })} contratto)` : ''}    ·    Totale revisione maturata: ${formatItCurrency(sm.total_revision_amount || 0, { signed: true })}`,
      style: 'totals',
      margin: [0, 2, 0, 10],
    });
  }

  const hasActiveVariation = d.variation_percent === 0 || Boolean(d.variation_percent);
  if (!hasActiveVariation) {
    const emptyMsg = d.works_sal_mode
      ? (!d.active_sal_id
          ? 'Nessuna SAL inserita: aggiungi una SAL dal Report per eseguire il calcolo.'
          : d.active_sal_status === 'waiting_data'
            ? `${str(d.active_sal_label)} in attesa dati ISTAT definitivi: ${str(d.active_sal_waiting_reason)}`
            : `${str(d.active_sal_label)}: calcolo non ancora eseguito.`)
      : 'Calcolo non ancora eseguito. Completare i passaggi precedenti per visualizzare il risultato.';
    out.push({ text: emptyMsg, style: 'info', margin: [0, 0, 0, 8] });
  } else {
    if (d.works_sal_mode && d.active_sal_label) {
      const sPer = String(d.active_sal_period_start ?? '').slice(0, 7);
      const ePer = String(d.active_sal_period_end ?? '').slice(0, 7);
      out.push({
        text: `Dettaglio SAL attiva — ${str(d.active_sal_label)} (${sPer === ePer ? sPer : `${sPer} → ${ePer}`}) · Importo ${eur(d.active_sal_amount ?? 0)}${d.active_sal_variant ? ` · Indice: ${str(d.active_sal_variant.label)}` : ''}`,
        style: 'sub',
        margin: [0, 2, 0, 6],
      });
    }
    out.push({
      columns: [
        {
          stack: [
            { text: 'Variazione', style: 'label' },
            { text: formatItPercent(d.variation_percent, { decimals: 2, signed: true }), style: 'big' },
            ...(d.revision_coefficient != null ? [{ text: `${d.calculation_method === 'tabella_c' ? 'coeff. Tab. C (SAL): ' : 'coeff. Tab. B: '}${formatItNumber(d.revision_coefficient, { decimals: 4 })}`, fontSize: 8.5, color: '#6b7280' }] : []),
          ],
        },
        { stack: [{ text: 'Soglia', style: 'label' }, { text: d.threshold_exceeded ? 'Superata' : 'Non Superata', style: 'med' }] },
        { stack: [{ text: 'Importo Revisionale', style: 'label' }, { text: formatItCurrency(d.revision_amount || 0, { signed: true }), style: 'big' }, ...((((d.revision_type === 'aumento' || d.revision_type === 'diminuzione') && Number(d.revision_amount || 0) !== 0) ? [{ text: d.revision_type === 'aumento' ? 'AUMENTO' : 'DECURTAZIONE', style: 'badge' }] : []) as AnyRecord[])] },
      ],
      columnGap: 16,
      margin: [0, 0, 0, 8],
    });
    if (d.calculation_method === 'tabella_c') {
      const pVar = d.project_variation_percent != null ? formatItPercent(d.project_variation_percent, { decimals: 2, signed: true }) : NA;
      const pIdx = d.project_comparison_value != null ? formatItNumber(d.project_comparison_value, { decimals: 4 }) : NA;
      const sVar = formatItPercent(d.variation_percent, { decimals: 2, signed: true });
      const dlInfo = d.dl_activation_date ? ` · Accertamento DL: ${String(d.dl_activation_date).slice(0, 10)}` : '';
      const manualInfo = d.is_manual_estimate ? ' · [STIMA MANUALE NON ANALITICA]' : '';
      out.push({
        text: `Doppia verifica Tabella C: IS progetto = ${pIdx} (${pVar}) · ISSAL = ${sVar}. ${d.threshold_exceeded ? 'Doppia condizione soddisfatta.' : 'Condizione doppia non soddisfatta (nessuna revisione).'}${d.tabella_c_motivation ? ` Determina: ${str(d.tabella_c_motivation)}.` : ''}${dlInfo}${manualInfo}`,
        style: 'info',
        margin: [0, 0, 0, 6],
      });
    }
    if (d.base_link_applied) {
      const note =
        typeof d.base_link_details === 'object' && d.base_link_details?.note
          ? str(d.base_link_details.note)
          : Array.isArray(d.base_link_details)
          ? d.base_link_details.map(str).join('; ')
          : 'Applicato coefficiente di raccordo ISTAT base 2015 -> base 2025 (Reg. UE 2025/1182).';
      out.push({
        text: `Raccordo Basi ISTAT: ${note}`,
        fontSize: 9,
        color: '#1e40af',
        margin: [0, 0, 0, 6],
      });
    }
    if (Array.isArray(d.formula_steps) && d.formula_steps.length > 0) {
      out.push({ text: 'Dettaglio Calcolo Passo-Passo', style: 'sub', margin: [0, 4, 0, 4] });
      const rows = (d.formula_steps as AnyRecord[]).map(s => [
        String(s.step ?? NA),
        [String(s.description ?? NA), ...calcStepExtras(s)].join('\n'),
        typeof s.details?.formula === 'string' && s.details.formula ? String(s.details.formula) : String(s.formula ?? '—'),
        str(s.result),
      ]);
      out.push(pdfTable(['Step', 'Descrizione', 'Formula', 'Risultato'], rows, ['auto', '*', 'auto', 'auto']));
    }
    renderPlurimensileBlock(
      d.plurimensile_detail as AnyRecord | undefined,
      d.works_sal_mode
        ? `Dettaglio Indici Base 100 (${str(d.sal_detail?.sal_label ?? d.active_sal_label ?? 'SAL attiva')})`
        : (d.legacy_works_single_result
            ? 'Dettaglio SAL Plurimensile (Base 100 e Media Periodo)'
            : 'Dettaglio Media Periodo (Base 100)'),
    );
    if (d.excess_percent != null || d.recognition_percent != null) {
      const cols = [];
      if (d.excess_percent != null) cols.push({ stack: [{ text: 'Quota eccedente', style: 'label' }, { text: formatItPercent(d.excess_percent, { decimals: 4 }), style: 'med' }] });
      if (d.recognition_percent != null) cols.push({ stack: [{ text: 'Coefficiente riconoscimento', style: 'label' }, { text: formatItPercent(d.recognition_percent, { decimals: 2 }), style: 'med' }] });
      out.push({ columns: cols, columnGap: 16, margin: [0, 0, 0, 4] });
    }
    if (d.calculation_method === 'tabella_c' && Array.isArray(d.project_components) && d.project_components.length > 0) {
    out.push({ text: 'Indice sintetico di progetto (IS · tutte le TOL, incluse <= 4%)', style: 'sub', margin: [0, 4, 0, 4] });
    const pRows = (d.project_components as AnyRecord[]).map(c => {
      const contribVal = c.contribution_percent !== undefined && c.contribution_percent !== null
        ? c.contribution_percent
        : (c.variation_percent != null && c.weight != null
          ? ((c.weight as number) / 100) * (c.variation_percent as number)
          : null);
      const labelPrefix = c.tol_code ? `${str(c.tol_code)} · ` : '';
      return [
        `${labelPrefix}${seriesCell(String(c.series_id ?? 'N/A'), d.series_labels)}`,
        c.weight != null ? formatItPercent(c.weight, { maxDecimals: 2 }) : 'N/A',
        c.base_value != null ? formatItNumber(c.base_value, { decimals: 2 }) : 'N/A',
        c.comparison_value != null ? formatItNumber(c.comparison_value, { decimals: 2 }) : 'N/A',
        c.variation_percent != null ? formatItPercent(c.variation_percent, { decimals: 4, signed: true }) : 'N/A',
        contribVal != null ? formatItPercent(contribVal, { decimals: 4, signed: true }) : 'N/A',
      ];
    });
    out.push(pdfTable(['TOL / Serie ISTAT', 'Peso p_i %', 'Indice base', 'Indice confronto', 'Variazione Vi %', 'Contributo %'], pRows));
    if (d.project_calc_math) out.push({ text: normalizeLegacyItNumbers(String(d.project_calc_math)), style: 'mono', margin: [0, 0, 0, 8] });
  }
  if (Array.isArray(d.components) && d.components.length > 0) {
      out.push({ text: 'Dettaglio per componente (Art. 13 multi-oggetto)', style: 'sub', margin: [0, 4, 0, 4] });
      const rows = (d.components as AnyRecord[]).map((c, idx) => [
        str(c.description ?? `Componente ${idx + 1}`),
        c.variation_percent != null ? formatItPercent(c.variation_percent, { decimals: 4, signed: true }) : NA,
        c.revision_amount != null ? eur(c.revision_amount) : NA,
      ]);
      out.push(pdfTable(['Descrizione', 'Variazione %', 'Importo €'], rows, ['*', 'auto', 'auto']));
    }
  }

  // Allegato analitico per eventuali altre SAL calcolate/approvate
  if (d.works_sal_mode && Array.isArray(d.works_sals)) {
    const extraSals = (d.works_sals as AnyRecord[]).filter(
      s => (s.status === 'calculated' || s.status === 'approved') && s.result && (s.id !== d.active_sal_id || !hasActiveVariation),
    );
    for (const s of extraSals) {
      const res = s.result as AnyRecord;
      const sPer = String(s.period_start ?? '').slice(0, 7);
      const ePer = String(s.period_end ?? '').slice(0, 7);
      out.push({
        text: `Allegato ${str(s.label)} (${sPer === ePer ? sPer : `${sPer} → ${ePer}`}) — Importo ${eur(s.amount ?? 0)}`,
        style: 'sub',
        margin: [0, 10, 0, 4],
      });
      out.push({
        text: `IS px = ${formatItNumber(res.comparison_value ?? 0, { decimals: 4 })} · Coeff. = ${formatItNumber(res.revision_coefficient ?? 0, { decimals: 4 })} (${formatItPercent(res.variation_percent ?? 0, { decimals: 2, signed: true })}) · Revisione = ${formatItCurrency(res.revision_amount ?? 0, { signed: true })}`,
        fontSize: 9,
        margin: [0, 0, 0, 4],
      });
      if (Array.isArray(res.steps) && res.steps.length > 0) {
        const sRows = (res.steps as AnyRecord[]).map(st => [
          String(st.step ?? NA),
          [String(st.description ?? NA), ...calcStepExtras(st)].join('\n'),
          typeof st.details?.formula === 'string' && st.details.formula ? String(st.details.formula) : String(st.formula ?? '—'),
          str(st.result),
        ]);
        out.push(pdfTable(['Step', 'Descrizione', 'Formula', 'Risultato'], sRows, ['auto', '*', 'auto', 'auto']));
      }
      renderPlurimensileBlock(res.plurimensile_detail as AnyRecord | undefined, `Indici mensili Base 100 — ${str(s.label)}`);
    }
  }
  return out;
}

export function buildReportDoc(report: ReportData, caseTitle?: string): TDocumentDefinitions {
  const content: AnyRecord[] = [
    { text: 'Report Revisione Prezzi', style: 'h1', margin: [0, 0, 0, 2] },
  ];
  if (caseTitle) content.push({ text: caseTitle, style: 'subtitle', margin: [0, 0, 0, 12] });
  else content.push({ text: '', margin: [0, 0, 0, 12] });

  const contractType = sectionOf(report, 'Dati Contratto')?.contract_type;
  const sections: Array<[string, (d: AnyRecord) => AnyRecord[]]> = [
    ['Dati Contratto', renderContract],
    ['Classificazione', renderClassification],
    ['Importi e Date', d => renderAmounts({ ...d, contract_type: d.contract_type ?? contractType })],
    ['Indici ISTAT', renderIndices],
    ['Parametri Normativi', renderNormative],
    ['Risultato Calcolo', renderCalculation],
  ];
  for (const [title, render] of sections) {
    const d = sectionOf(report, title);
    if (!d) continue;
    content.push(...render(d));
  }

  return {
    pageSize: 'A4',
    pageMargins: [40, 56, 40, 56],
    footer: (currentPage: number, pageCount: number) => ({
      columns: [
        { text: `Generato il: ${itDate(report.generated_at)}`, style: 'footer' },
        { text: `Pagina ${currentPage} di ${pageCount}`, style: 'footer', alignment: 'right' },
      ],
      margin: [40, 0, 40, 0],
    }),
    content,
    styles: {
      h1: { fontSize: 20, bold: true },
      subtitle: { fontSize: 11, color: '#6b7280' },
      h2: { fontSize: 13, bold: true },
      label: { fontSize: 8.5, color: '#6b7280', margin: [0, 0, 0, 1] },
      value: { fontSize: 10 },
      big: { fontSize: 17, bold: true },
      med: { fontSize: 14, bold: true },
      sub: { fontSize: 10, bold: true, color: '#374151' },
      badge: { fontSize: 9, bold: true, color: '#1d4ed8' },
      totals: { fontSize: 9, bold: true },
      th: { fontSize: 8.5, bold: true, color: '#4b5563' },
      td: { fontSize: 8.5 },
      mono: { fontSize: 8, font: 'Roboto' },
      box: { fontSize: 9, fillColor: '#f3f4f6', margin: [0, 4, 0, 4] },
      info: { fontSize: 10, color: '#1d4ed8' },
      footer: { fontSize: 8, color: '#9ca3af' },
    },
    defaultStyle: { fontSize: 9.5, lineHeight: 1.25 },
  } as unknown as TDocumentDefinitions;
}

export function buildFascicoloDoc(caseTitle: string, cycles: Array<{ cycle: any; report: any }>): TDocumentDefinitions {
  const content: AnyRecord[] = [
    { text: 'Fascicolo Revisione Prezzi', style: 'h1', margin: [0, 0, 0, 2] },
    { text: caseTitle || '', style: 'subtitle', margin: [0, 0, 0, 12] },
  ];

  // Tabella sinottica
  content.push(...sectionHeader('Cicli di revisione'));
  const rows = cycles.map(cy => {
    const rep = cy.report?.report ?? cy.report;
    const calcSection = rep?.sections?.find((s: any) => s.title === 'Risultato Calcolo');
    const variation = calcSection?.data?.variation_percent;
    const status = cy.cycle?.status ?? 'N/A';
    return [
      str(cy.cycle?.sequence_no),
      cy.cycle?.comparison_period ? itDate(cy.cycle.comparison_period) : NA,
      cy.cycle?.amount != null ? eur(cy.cycle.amount) : NA,
      variation != null ? formatItPercent(variation, { decimals: 2 }) : NA,
      status,
    ];
  });
  content.push(pdfTable(['#', 'Periodo', 'Importo periodo €', 'Variazione %', 'Stato'], rows, ['auto', 'auto', 'auto', 'auto', 'auto']));
  content.push({ text: '', margin: [0, 0, 0, 6] });

  const sections: Array<[string, (d: AnyRecord) => AnyRecord[]]> = [
    ['Dati Contratto', renderContract],
    ['Classificazione', renderClassification],
    ['Importi e Date', renderAmounts],
    ['Indici ISTAT', renderIndices],
    ['Parametri Normativi', renderNormative],
    ['Risultato Calcolo', renderCalculation],
  ];

  for (const cy of cycles) {
    const rep = cy.report?.report ?? cy.report;
    const status = cy.cycle?.status ?? '';
    const watermark = status !== 'approved' ? (status === 'calculated' ? 'BOZZA' : 'IN ATTESA DATI') : null;
    content.push({ text: '', pageBreak: 'before' });
    content.push({ text: `Ciclo ${str(cy.cycle?.sequence_no)} — ${cy.cycle?.comparison_period ? itDate(cy.cycle.comparison_period) : NA}`, style: 'h1', margin: [0, 0, 0, 4] });
    if (watermark) {
      content.push({ text: watermark, fontSize: 48, bold: true, color: '#d1d5db', alignment: 'center', margin: [0, 20, 0, 20] });
    }
    if (rep?.sections) {
      const cyContractType = rep.sections.find((s: any) => s.title === 'Dati Contratto')?.data?.contract_type;
      for (const [title, render] of sections) {
        const sec = rep.sections.find((s: any) => s.title === title);
        if (!sec) continue;
        const secData = title === 'Importi e Date'
          ? { ...(sec.data as AnyRecord), contract_type: (sec.data as AnyRecord).contract_type ?? cyContractType }
          : (sec.data as AnyRecord);
        content.push(...render(secData));
      }
    } else if (rep?.error) {
      content.push({ text: `Errore: ${rep.error}`, style: 'info' });
    }
  }

  return {
    pageSize: 'A4',
    pageMargins: [40, 56, 40, 56],
    footer: (currentPage: number, pageCount: number) => ({
      columns: [
        { text: `Fascicolo generato il: ${new Date().toLocaleDateString('it-IT')}`, style: 'footer' },
        { text: `Pagina ${currentPage} di ${pageCount}`, style: 'footer', alignment: 'right' },
      ],
      margin: [40, 0, 40, 0],
    }),
    content,
    styles: {
      h1: { fontSize: 20, bold: true },
      subtitle: { fontSize: 11, color: '#6b7280' },
      h2: { fontSize: 13, bold: true },
      label: { fontSize: 8.5, color: '#6b7280', margin: [0, 0, 0, 1] },
      value: { fontSize: 10 },
      big: { fontSize: 17, bold: true },
      med: { fontSize: 14, bold: true },
      sub: { fontSize: 10, bold: true, color: '#374151' },
      badge: { fontSize: 9, bold: true, color: '#1d4ed8' },
      totals: { fontSize: 9, bold: true },
      th: { fontSize: 8.5, bold: true, color: '#4b5563' },
      td: { fontSize: 8.5 },
      mono: { fontSize: 8, font: 'Roboto' },
      box: { fontSize: 9, fillColor: '#f3f4f6', margin: [0, 4, 0, 4] },
      info: { fontSize: 10, color: '#1d4ed8' },
      footer: { fontSize: 8, color: '#9ca3af' },
    },
    defaultStyle: { fontSize: 9.5, lineHeight: 1.25 },
  } as unknown as TDocumentDefinitions;
}

export async function downloadFascicoloPdf(caseTitle: string, cycles: Array<{ cycle: any; report: any }>, filename: string): Promise<void> {
  const [pdfMakeMod, vfsMod] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    import('pdfmake/build/vfs_fonts'),
  ]);
  const pdfMake = ((pdfMakeMod as AnyRecord).default ?? pdfMakeMod) as AnyRecord;
  const vfs = ((vfsMod as AnyRecord).default ?? vfsMod) as AnyRecord;
  pdfMake.vfs = (vfs.vfs ?? vfs) as unknown;
  const doc = buildFascicoloDoc(caseTitle, cycles);
  pdfMake.createPdf(doc).download(filename);
}

export async function downloadReportPdf(report: ReportData, filename: string, caseTitle?: string): Promise<void> {
  const [pdfMakeMod, vfsMod] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    import('pdfmake/build/vfs_fonts'),
  ]);
  const pdfMake = ((pdfMakeMod as AnyRecord).default ?? pdfMakeMod) as AnyRecord;
  const vfs = ((vfsMod as AnyRecord).default ?? vfsMod) as AnyRecord;
  pdfMake.vfs = (vfs.vfs ?? vfs) as unknown;
  const doc = buildReportDoc(report, caseTitle);
  pdfMake.createPdf(doc).download(filename);
}
