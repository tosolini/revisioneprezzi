import type { ComponentProps } from 'react'
import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import ContractTypeSelector from '../components/ContractTypeSelector'
import TolSelector from '../components/TolSelector'
import WorksCmeEditor from '../components/WorksCmeEditor'
import SalTolBreakdownInput, {
  WorksSalTolBreakdown,
  isTolBreakdownValid,
  syncBreakdownWithProjectTols,
} from '../components/SalTolBreakdownInput'
import MonthYearPicker from '../components/MonthYearPicker'
import ReportV2View from '../components/ReportV2View'
import RevisionCyclesPanel, { RevisionCycleItem } from '../components/RevisionCyclesPanel'
import WorksSalPanel, { WorksSalItem, WorksSalSummary } from '../components/WorksSalPanel'
import CpvSearchModal from '../components/CpvSearchModal'
import { SavedQueryModal } from '../components/SavedQueryModal'
import type { SavedQueryRef } from '../components/SavedQueryModal'
import WizardTimeline from '../components/WizardTimeline'
import { asNullableString, asNumber, cycleStatusLabel, isRecord } from '../components/utils'
import { printArea } from '../utils/printReport'
import { formatItCurrency, formatItPercent } from '../utils/formatters'

function openIstatCatalog(seriesId: string) {
  const opened = window.open(`/catalogs/istat?q=${encodeURIComponent(seriesId)}`, '_blank', 'noopener,noreferrer')
  if (opened) opened.opener = null
}

interface PreTolEntry {
  seriesId: string
  weight: number
}

function getPreTolEntries(cfg?: IndicesConfig): PreTolEntry[] {
  if (!cfg) return []
  if (cfg.type === 'composite' && cfg.components) {
    return Object.entries(cfg.components).map(([seriesId, weight]) => ({
      seriesId,
      weight: typeof weight === 'number' && Number.isFinite(weight) ? weight : 0,
    }))
  }
  if (cfg.single_series_id) {
    return [{ seriesId: cfg.single_series_id, weight: 100 }]
  }
  return []
}

function buildPreTolIndicesConfig(entries: PreTolEntry[]): IndicesConfig | undefined {
  if (entries.length === 0) return undefined
  if (entries.length === 1) {
    return { type: 'single', single_series_id: entries[0].seriesId }
  }
  const components: Record<string, number> = {}
  for (const e of entries) {
    components[e.seriesId] = e.weight
  }
  return { type: 'composite', method: 'weighted_values', components }
}

function isLikelyNonConstructionIndex(
  seriesId: string,
  meta?: { name?: string | null; ateco_label?: string | null; ecoicop_label?: string | null },
): boolean {
  if (meta?.ecoicop_label) return true
  const hay = `${seriesId} ${meta?.name ?? ''} ${meta?.ateco_label ?? ''}`.toUpperCase()
  return /(WAGES|RETRIBUZ|NIC|FOI|IPCA|ECOICOP|PPI|PPS|PREZZI AL CONSUMO|PREZZI ALLA PRODUZIONE)/.test(hay)
}
interface TolSelection {
  code: string
  weight: number
  works_base_amount?: number | null
  safety_amount_psc?: number | null
  safety_incidence_percent?: number | null
}

interface CpvSelection {
  cpv_code: string
  description?: string
  weight?: number
}

interface AtecoSelection {
  ateco_code: string
  weight: number
}

interface IndicesConfig {
  type: 'single' | 'composite'
  single_series_id?: string
  method?: 'weighted_values' | 'weighted_variations'
  components?: Record<string, number>
}

interface WeightedComponentVariation {
  series_id: string
  weight: number
  base_value: number
  comparison_value: number
  variation_percent: number
  contribution_percent?: number
  used_base_period?: string | null
  used_comparison_period?: string | null
  base_exact?: boolean
  comparison_exact?: boolean
}

interface CalcStep {
  step: number
  description: string
  formula: string
  result: string
  calculation?: string
  details?: Record<string, unknown>
}

interface CalcResultLike {
  base_value?: number
  comparison_value?: number
  variation_percent?: number
  threshold_percent?: number
  threshold_exceeded?: boolean
  excess_percent?: number
  recognition_percent?: number
  revision_amount?: number
  revision_amount_abs?: number
  revision_type?: string
  formula_detail?: string
  steps?: CalcStep[]
  is_applicable?: boolean
  weighted_component_variations?: WeightedComponentVariation[]
  is_multi_component?: boolean
  total_amount?: number
  components?: Array<{
    component_index: number
    description: string
    amount: number
    result: CalcResultLike
  }>
  overall_variation_percent?: number
  summary?: string
  normative_reference?: string
}

interface WizardData {
  contract_type: 'works' | 'services' | 'supplies' | 'mixed' | ''
  is_duration_contract: boolean | null
  instant_execution: boolean | null
  stipulation_date: string
  award_date: string
  procedure_start_date: string
  execution_start_date: string
  contract_end_date: string
  duration_months: number | null
  tol_selections?: TolSelection[]
  works_pre_tol?: boolean
  works_calculation_method?: 'tabella_b' | 'tabella_c'
  tabella_c_motivation?: string
  determina_reference?: string
  clause_reference?: string
  tender_docs_tabella_c_explicit?: boolean
  base_works_amount?: number | null
  safety_costs_psc?: number | null
  tender_discount_percent?: number | null
  psc_allocation_method?: 'proportional' | 'specific_incidence'
  project_weight_basis?: 'base_tender' | 'award_post_discount'
  allegato_i3_enabled?: boolean
  allegato_i3_max_term_month?: string
  monitoring_cadence?: 'at_sal' | 'monthly' | 'quarterly'
  pre_tol_threshold_override?: number | null
  pre_tol_recognition_override?: number | null
  cpv_selections: CpvSelection[]
  cpv_override_reasons?: Record<string, string>
  ateco_selections: AtecoSelection[]
  cpv_code?: string
  cpv_description?: string
  amount: number
  base_period: string
  comparison_period: string
  indices_config?: IndicesConfig
  result?: CalcResultLike | null
  recurrent_enabled?: boolean
  recurrent_frequency?: string
  averaging_mode?: 'point' | 'plurimensile_mean'
  apply_only_exceeding_components?: boolean
  sal1_enabled?: boolean
  sal1_label?: string
  sal1_period_start?: string
  sal1_period_end?: string
  sal1_amount?: number
  sal1_accounting_mode?: 'incremental' | 'cumulative'
  sal1_safety_costs_sal?: number | null
  sal1_cumulative_amount?: number | null
  sal1_dl_activation_date?: string
  sal1_tol_breakdown?: WorksSalTolBreakdown
}

interface PracticeMeta {
  lotto: string | null
  operatore_economico: string | null
}

interface CaseSummary {
  title: string
  cig: string | null
  cup: string | null
  stazione_appaltante: string | null
  created_by: string | null
}

interface MappingAssoc {
  index_type: string
  classification: string
  ateco_code: string
  description: string
  series_id: string | null
  available: boolean
  series_name?: string | null
  ecoicop_label?: string | null
}

interface IndexSeriesOption {
  id: string
  name: string
  frequency?: string | null
  ateco_label?: string | null
  ecoicop_label?: string | null
}

type ReportViewProps = ComponentProps<typeof ReportV2View>['reportData']

interface CpvMapping {
  resolved_cpv_code: string | null
  table_class: string | null
  childrenOnly: boolean
  associations: MappingAssoc[]
  familyCandidates: IndexSeriesOption[]
  mode: 'single' | 'weighted'
  manualSingle: string | null
  weights: Record<string, number>
  overrideArt11_5?: boolean
}

interface PeriodCoverage {
  series_id: string
  weight: number
  base: { requested: string; used: string | null; value: number | null; exact: boolean; missing_months?: string[] }
  comparison: { requested: string; used: string | null; value: number | null; exact: boolean; missing_months?: string[] }
  sal_window?: {
    requested_start: string
    requested_end: string
    expected_count: number
    present_count: number
    missing_periods: string[]
    satisfied: boolean
  } | null
  satisfied: boolean
  missing: boolean
  saved_query?: { id: string; url: string; dataflow_id: string; key_part: string; end_period_strategy: string; start_period_strategy: string; last_run_at: string | null } | null
  series_name?: string | null
  frequency?: string | null
  ateco_label?: string | null
  ecoicop_label?: string | null
  observation_count?: number
  earliest_period?: string | null
  latest_period?: string | null
}

function toSavedQueryRef(v: unknown): SavedQueryRef | null {
  if (!isRecord(v)) return null
  const id = v['id']
  const url = v['url']
  const dataflowId = v['dataflow_id']
  if (typeof id !== 'string' || typeof url !== 'string' || typeof dataflowId !== 'string') return null
  const endRaw: unknown = v['end_period_strategy']
  const startRaw: unknown = v['start_period_strategy']
  const keyPart: unknown = v['key_part']
  return {
    id,
    url,
    dataflow_id: dataflowId,
    ...(typeof keyPart === 'string' ? { key_part: keyPart } : {}),
    end_period_strategy: endRaw === 'fixed' || endRaw === 'today' ? endRaw : 'last_month_end',
    start_period_strategy: startRaw === 'earliest' || startRaw === 'expand_1y' || startRaw === 'expand_5y' ? startRaw : 'fixed',
  }
}

const COV_MONTH_NAMES = ['', 'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre']

const QUARTER_LABELS = ['', 'Q1', 'Q2', 'Q3', 'Q4'] as const

function normalizeToQuarterStart(ymd: string): string {
  // ymd atteso YYYY-MM-DD (o YYYY-MM); mappa al quarter-start 01-01/04-01/07-01/10-01
  if (!ymd || ymd.length < 7) return ymd
  const mm = parseInt(ymd.slice(5, 7), 10)
  if (!(mm >= 1 && mm <= 12)) return ymd
  const qMonth = mm <= 3 ? '01' : mm <= 6 ? '04' : mm <= 9 ? '07' : '10'
  return `${ymd.slice(0, 4)}-${qMonth}-01`
}

const fmtCovMonth = (ym: string): string => {
  // Supporta sia YYYY-MM / YYYY-MM-DD (mensile) sia YYYY-Qn (trimestrale)
  if (ym.includes('-Q')) {
    const [year, qPart] = ym.split('-Q')
    const qNum = parseInt(qPart, 10)
    const label = QUARTER_LABELS[qNum] || `Q${qNum}`
    return `${label} ${year}`
  }
  const mm = ym.slice(5, 7)
  const monthName = COV_MONTH_NAMES[parseInt(mm, 10)] || ''
  return `${monthName} ${ym.slice(0, 4)}`.trim()
}

const fmtCovMonths = (months: string[]): string =>
  months.length > 8
    ? months.slice(0, 6).map(fmtCovMonth).join(', ') + ` … e altri ${months.length - 6} mesi`
    : months.map(fmtCovMonth).join(', ')
function addMonthsToDateStr(ymd: string, n: number): string | null {
  // ymd YYYY-MM-DD + n mesi → YYYY-MM-DD (giorno conservato, clamp a fine mese)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m || !Number.isInteger(n) || n < 0) return null
  const day = parseInt(m[3], 10)
  const total = parseInt(m[1], 10) * 12 + (parseInt(m[2], 10) - 1) + n
  const y = Math.floor(total / 12)
  const mo = (total % 12) + 1
  const lastDay = new Date(y, mo, 0).getDate()
  const d = Math.min(day, lastDay)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${y}-${pad(mo)}-${pad(d)}`
}

function diffMonthsFloor(start: string, end: string): number | null {
  // Mesi interi (floor) fra due YYYY-MM-DD, >= 0; null se non confrontabili
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start)
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(end)
  if (!a || !b) return null
  const months = (parseInt(b[1], 10) - parseInt(a[1], 10)) * 12 + (parseInt(b[2], 10) - parseInt(a[2], 10))
  if (months < 0) return null
  const dayDiff = parseInt(b[3], 10) - parseInt(a[3], 10)
  const floored = dayDiff < 0 ? months - 1 : months
  return floored < 0 ? null : floored
}
interface ReportComponentRow {
  description: string
  amount: number
  variation_percent: number | null
  revision_amount: number | null
}

function normalizeReportComponents(raw: unknown): ReportComponentRow[] | null {
  if (!Array.isArray(raw)) return null
  const rows: ReportComponentRow[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const res = isRecord(item['result']) ? item['result'] : {}
    const variation = res['variation_percent']
    const revision = res['revision_amount']
    const amount = item['amount']
    rows.push({
      description: typeof item['description'] === 'string' ? item['description'] : '',
      amount: typeof amount === 'number' ? amount : 0,
      variation_percent: typeof variation === 'number' ? variation : null,
      revision_amount: typeof revision === 'number' ? revision : null,
    })
  }
  return rows.length > 0 ? rows : null
}

function normalizeContractType(raw: unknown): WizardData['contract_type'] {
  // Vocabolario canonico 1.2.0 + normalizzazione forme legacy V1
  if (raw === 'works' || raw === 'services' || raw === 'supplies' || raw === 'mixed') return raw
  if (raw === 'service') return 'services'
  if (raw === 'supply') return 'supplies'
  return ''
}

function parseFlagValue(raw: unknown): boolean | null {
  if (raw === true || raw === 'true' || raw === 'True' || raw === '1' || raw === 1) return true
  if (raw === false || raw === 'false' || raw === 'False' || raw === '0' || raw === 0) return false
  return null
}

function parseDateStr(raw: unknown): string {
  return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : ''
}

function parseDuration(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) return raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw)
    if (Number.isInteger(n) && n >= 0) return n
  }
  return null
}


// Mappa divisione ATECO → lettera sezione (nota Tabella D, Art. 11.2)
const IR_DIVISION_TO_SECTION: [number, number, string][] = [
  [1, 3, 'A'], [5, 9, 'B'], [10, 33, 'C'], [35, 35, 'D'], [36, 39, 'E'],
  [41, 43, 'F'], [45, 47, 'G'], [49, 53, 'H'], [55, 56, 'I'], [58, 63, 'J'],
  [64, 66, 'K'], [68, 68, 'L'], [69, 75, 'M'], [77, 82, 'N'], [84, 84, 'O'],
  [85, 85, 'P'], [86, 88, 'Q'], [90, 93, 'R'], [94, 96, 'S'], [97, 98, 'T'],
  [99, 99, 'U'],
]

function irSectionForDivision(division: number): string | null {
  for (const [lo, hi, section] of IR_DIVISION_TO_SECTION) {
    if (division >= lo && division <= hi) return section
  }
  return null
}

function normalizeAteco(code: string): string {
  // "26.3" → "263", "26" → "26", "A" → "A"
  const digits = code.replace(/[^0-9]/g, '')
  return digits || code.trim().toUpperCase()
}

function countMonthsInclusive(startIso?: string | null, endIso?: string | null): number {
  if (!startIso || !endIso || startIso.length < 7 || endIso.length < 7) return 0
  const [sy, sm] = startIso.slice(0, 7).split('-').map(Number)
  const [ey, em] = endIso.slice(0, 7).split('-').map(Number)
  if (!sy || !sm || !ey || !em) return 0
  return (ey - sy) * 12 + (em - sm) + 1
}

function FlagSelect({
  label,
  hint,
  value,
  onChange,
  id,
}: {
  label: string
  hint?: string
  value: boolean | null
  onChange: (v: boolean | null) => void
  id?: string
}) {
  const selectStyle: React.CSSProperties = {
    width: '100%',
    padding: '10px 12px',
    border: '1.5px solid var(--color-border)',
    borderRadius: 10,
    fontSize: 14,
    fontFamily: 'inherit',
    boxSizing: 'border-box',
    background: 'var(--color-bg-input)',
    color: 'var(--color-text-primary)',
    outline: 'none',
  }
  return (
    <div>
      <label htmlFor={id} style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
        {label}
      </label>
      <select
        id={id}
        value={value === null ? '' : String(value)}
        onChange={e => onChange(e.target.value === '' ? null : e.target.value === 'true')}
        style={selectStyle}
      >
        <option value="">Non specificato</option>
        <option value="true">Sì</option>
        <option value="false">No</option>
      </select>
      {hint && (
        <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
          {hint}
        </p>
      )}
    </div>
  )
}

const MONTH_NAMES_IT = [
  'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre',
]

const SHORT_MONTH_NAMES_IT = [
  'Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu',
  'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic',
]

function CalendarPopup({ value, onPick, onClose }: {
  value: string
  onPick: (iso: string) => void
  onClose: () => void
}) {
  // Calendario in-app: niente nativo, niente stati incastrati.
  // Toggle, selezione rapida mese/anno, overlay e Escape sono tutti stato React.
  const initial = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? { y: parseInt(value.slice(0, 4), 10), m: parseInt(value.slice(5, 7), 10) }
    : (() => {
      const now = new Date()
      return { y: now.getFullYear(), m: now.getMonth() + 1 }
    })()
  const [view, setView] = useState(initial)
  const [mode, setMode] = useState<'days' | 'months' | 'years'>('days')
  const [yearPageStart, setYearPageStart] = useState(() => Math.floor(initial.y / 12) * 12)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const shift = (delta: number) => {
    setView(prev => {
      const total = prev.y * 12 + (prev.m - 1) + delta
      const nextY = Math.floor(total / 12)
      return { y: nextY, m: ((total % 12) + 12) % 12 + 1 }
    })
  }
  const startOffset = (new Date(view.y, view.m - 1, 1).getDay() + 6) % 7
  const daysInMonth = new Date(view.y, view.m, 0).getDate()
  const cells: (number | null)[] = [
    ...Array<null>(startOffset).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ]
  while (cells.length % 7 !== 0) cells.push(null)
  const pad = (v: number) => String(v).padStart(2, '0')
  const close = () => onClose()
  const now = new Date()
  const currentYear = now.getFullYear()
  const currentMonth = now.getMonth() + 1

  const navBtnStyle: React.CSSProperties = {
    width: 28,
    height: 28,
    borderRadius: 8,
    border: '1px solid var(--color-border)',
    background: 'var(--color-bg-card)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    fontSize: 13,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
  }

  return (
    <>
      <div
        aria-hidden
        onClick={close}
        style={{ position: 'fixed', inset: 0, zIndex: 40, cursor: 'default' }}
      />
      <div
        role="dialog"
        aria-label="Scegli la data"
        style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 50,
          width: 280, padding: 12, borderRadius: 12,
          background: 'var(--color-bg-card)', border: '1.5px solid var(--color-border)',
          boxShadow: '0 12px 32px var(--color-shadow)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              title={mode === 'years' ? '12 anni precedenti' : 'Anno precedente'}
              aria-label={mode === 'years' ? '12 anni precedenti' : 'Anno precedente'}
              onClick={() => {
                if (mode === 'years') setYearPageStart(y => y - 12)
                else shift(-12)
              }}
              style={navBtnStyle}
            >
              «
            </button>
            {mode === 'days' && (
              <button
                type="button"
                title="Mese precedente"
                aria-label="Mese precedente"
                onClick={() => shift(-1)}
                style={navBtnStyle}
              >
                ‹
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              onClick={() => setMode(m => (m === 'months' ? 'days' : 'months'))}
              title="Scegli mese"
              style={{
                padding: '4px 8px',
                borderRadius: 7,
                border: mode === 'months' ? '1px solid var(--color-primary)' : '1px solid transparent',
                background: mode === 'months' ? 'var(--color-bg-info)' : 'var(--color-bg-muted)',
                color: mode === 'months' ? 'var(--color-primary)' : 'var(--color-text-primary)',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {MONTH_NAMES_IT[view.m - 1]}
            </button>
            <button
              type="button"
              onClick={() => {
                setYearPageStart(Math.floor(view.y / 12) * 12)
                setMode(m => (m === 'years' ? 'days' : 'years'))
              }}
              title="Scegli anno"
              style={{
                padding: '4px 8px',
                borderRadius: 7,
                border: mode === 'years' ? '1px solid var(--color-primary)' : '1px solid transparent',
                background: mode === 'years' ? 'var(--color-bg-info)' : 'var(--color-bg-muted)',
                color: mode === 'years' ? 'var(--color-primary)' : 'var(--color-text-primary)',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'ui-monospace, monospace',
              }}
            >
              {view.y}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 4 }}>
            {mode === 'days' && (
              <button
                type="button"
                title="Mese successivo"
                aria-label="Mese successivo"
                onClick={() => shift(1)}
                style={navBtnStyle}
              >
                ›
              </button>
            )}
            <button
              type="button"
              title={mode === 'years' ? '12 anni successivi' : 'Anno successivo'}
              aria-label={mode === 'years' ? '12 anni successivi' : 'Anno successivo'}
              onClick={() => {
                if (mode === 'years') setYearPageStart(y => y + 12)
                else shift(12)
              }}
              style={navBtnStyle}
            >
              »
            </button>
          </div>
        </div>

        {mode === 'months' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, padding: '4px 0' }}>
            {SHORT_MONTH_NAMES_IT.map((label, idx) => {
              const mNum = idx + 1
              const isSelected = view.m === mNum
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setView(prev => ({ ...prev, m: mNum }))
                    setMode('days')
                  }}
                  style={{
                    padding: '9px 4px',
                    borderRadius: 8,
                    fontSize: 12.5,
                    cursor: 'pointer',
                    border: isSelected ? 'none' : '1px solid var(--color-border-light)',
                    background: isSelected ? 'var(--color-primary)' : 'var(--color-bg-card)',
                    color: isSelected ? 'var(--color-primary-text)' : 'var(--color-text-primary)',
                    fontWeight: isSelected ? 700 : 600,
                  }}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}

        {mode === 'years' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, padding: '4px 0' }}>
            {Array.from({ length: 12 }, (_, idx) => yearPageStart + idx).map(y => {
              const isSelected = view.y === y
              const isCurrent = y === currentYear
              return (
                <button
                  key={y}
                  type="button"
                  onClick={() => {
                    setView(prev => ({ ...prev, y }))
                    setMode('months')
                  }}
                  style={{
                    padding: '9px 4px',
                    borderRadius: 8,
                    fontSize: 12.5,
                    fontFamily: 'ui-monospace, monospace',
                    cursor: 'pointer',
                    border: isSelected ? 'none' : isCurrent ? '1px solid var(--color-primary)' : '1px solid var(--color-border-light)',
                    background: isSelected ? 'var(--color-primary)' : 'var(--color-bg-card)',
                    color: isSelected ? 'var(--color-primary-text)' : 'var(--color-text-primary)',
                    fontWeight: isSelected || isCurrent ? 700 : 600,
                  }}
                >
                  {y}
                </button>
              )
            })}
          </div>
        )}

        {mode === 'days' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, textAlign: 'center' }}>
            {['L', 'M', 'M', 'G', 'V', 'S', 'D'].map((w, i) => (
              <span key={i} style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-text-light)', padding: '4px 0' }}>{w}</span>
            ))}
            {cells.map((d, i) => {
              if (d === null) return <span key={i} />
              const iso = `${view.y}-${pad(view.m)}-${pad(d)}`
              const selected = value === iso
              const isToday = d === now.getDate() && view.m === currentMonth && view.y === currentYear
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    onPick(iso)
                    close()
                  }}
                  style={{
                    padding: '6px 0', borderRadius: 8, fontSize: 12, cursor: 'pointer',
                    border: selected ? 'none' : isToday ? '1px solid var(--color-primary)' : '1px solid transparent',
                    background: selected ? 'var(--color-primary)' : 'transparent',
                    color: selected ? 'var(--color-primary-text)' : 'var(--color-text-primary)',
                    fontWeight: selected || isToday ? 700 : 400,
                  }}
                >
                  {d}
                </button>
              )
            })}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--color-border-lighter)' }}>
          <button
            type="button"
            onClick={() => {
              setView({ y: currentYear, m: currentMonth })
              setYearPageStart(Math.floor(currentYear / 12) * 12)
              setMode('days')
            }}
            style={{
              background: 'none',
              border: 'none',
              padding: '2px 4px',
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--color-primary)',
              cursor: 'pointer',
            }}
          >
            Oggi
          </button>
          <button
            type="button"
            onClick={close}
            style={{
              background: 'none',
              border: 'none',
              padding: '2px 4px',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--color-text-muted)',
              cursor: 'pointer',
            }}
          >
            Chiudi
          </button>
        </div>
      </div>
    </>
  )
}
function DateField({
  id,
  value,
  onChange,
  onBlur,
}: {
  id?: string
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
}) {
  // Testo libero gg/mm/aaaa con auto-advance: digitando si passa da
  // giorno→mese→anno senza cliccare. L'input nativo non lo permette
  // (segmenti non controllabili), quindi tre campi numerici.
  const fromValue = (v: string): [string, string, string] => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
    return m ? [m[3], m[2], m[1]] : ['', '', '']
  }
  const [parts, setParts] = useState<[string, string, string]>(() => fromValue(value))
  const [open, setOpen] = useState(false)
  const refs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)]
  const lastProp = useRef(value)
  useEffect(() => {
    // Riallineamento da fuori (es. termine proposto dalla derivazione)
    if (value !== lastProp.current) {
      lastProp.current = value
      setParts(fromValue(value))
    }
  }, [value])

  const emit = (next: [string, string, string]) => {
    const [d, m, y] = next
    if (!d && !m && !y) {
      if (value !== '') onChange('')
      return
    }
    if (d.length === 2 && m.length === 2 && y.length === 4) {
      const iso = `${y}-${m}-${d}`
      if (iso !== value) onChange(iso)
    }
  }

  const editSegment = (i: number, raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, i === 2 ? 4 : 2)
    const next: [string, string, string] = [...parts] as [string, string, string]
    next[i] = digits
    setParts(next)
    emit(next)
    if (i < 2 && digits.length === 2) refs[i + 1].current?.focus()
  }

  const backStep = (i: number, key: string) => {
    if (key === 'Backspace' && parts[i] === '' && i > 0) refs[i - 1].current?.focus()
  }

  const commit = () => {
    // Solo a uscita dal gruppo: mai validare mentre si passa tra i segmenti.
    let [d, m, y] = parts
    if (!d && !m && !y) {
      if (value !== '') onChange('')
    } else if (y.length === 4 && +m >= 1 && +m <= 12 && +d >= 1) {
      const last = new Date(+y, +m, 0).getDate()
      const dd = String(Math.min(+d, last)).padStart(2, '0')
      const mm = m.padStart(2, '0')
      const iso = `${y}-${mm}-${dd}`
      if (iso !== value) onChange(iso)
      setParts([dd, mm, y])
    } else {
      // Parziale o non valido: nessun salvataggio sporco, torna al valore valido.
      setParts(fromValue(value))
    }
    onBlur?.()
  }

  const pasteFull = (text: string): boolean => {
    const m = text.match(/(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})/) || text.match(/(\d{4})-(\d{2})-(\d{2})/)
    if (!m) return false
    const [d, mo, y] = m[0].includes('-') && m[0].length === 10 && m[0][4] === '-'
      ? [m[0].slice(8, 10), m[0].slice(5, 7), m[0].slice(0, 4)]
      : [m[1].padStart(2, '0'), m[2].padStart(2, '0'), m[3]]
    if (+mo < 1 || +mo > 12 || +d < 1) return false
    const last = new Date(+y, +mo, 0).getDate()
    const dd = String(Math.min(+d, last)).padStart(2, '0')
    setParts([dd, mo.padStart(2, '0'), y])
    onChange(`${y}-${mo.padStart(2, '0')}-${dd}`)
    return true
  }

  const segStyle: React.CSSProperties = {
    padding: '10px 12px',
    border: '1.5px solid var(--color-border)',
    borderRadius: 10,
    fontSize: 14,
    fontFamily: 'inherit',
    boxSizing: 'border-box',
    background: 'var(--color-bg-input)',
    color: 'var(--color-text-primary)',
    outline: 'none',
    textAlign: 'center',
  }

  return (
    <div
      style={{ display: 'flex', gap: 6, alignItems: 'center' }}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false)
          commit()
        }
      }}
      onPaste={e => {
        const text = e.clipboardData.getData('text')
        if (pasteFull(text)) e.preventDefault()
      }}
    >
      <input
        id={id}
        aria-label="Giorno"
        placeholder="GG"
        inputMode="numeric"
        value={parts[0]}
        onChange={e => editSegment(0, e.target.value)}
        onKeyDown={e => backStep(0, e.key)}
        ref={refs[0]}
        style={{ ...segStyle, width: 64 }}
      />
      <span aria-hidden style={{ color: 'var(--color-text-light)' }}>/</span>
      <input
        aria-label="Mese"
        placeholder="MM"
        inputMode="numeric"
        value={parts[1]}
        onChange={e => editSegment(1, e.target.value)}
        onKeyDown={e => backStep(1, e.key)}
        ref={refs[1]}
        style={{ ...segStyle, width: 64 }}
      />
      <span aria-hidden style={{ color: 'var(--color-text-light)' }}>/</span>
      <input
        aria-label="Anno"
        placeholder="AAAA"
        inputMode="numeric"
        value={parts[2]}
        onChange={e => editSegment(2, e.target.value)}
        onKeyDown={e => backStep(2, e.key)}
        ref={refs[2]}
        style={{ ...segStyle, width: 84 }}
      />
      <span style={{ position: 'relative', display: 'inline-flex' }}>
        <button
          type="button"
          title="Scegli dal calendario"
          aria-label="Scegli dal calendario"
          aria-expanded={open}
          onClick={() => setOpen(prev => !prev)}
          style={{
            width: 42, height: 42, borderRadius: 10, flexShrink: 0,
            border: '1.5px solid var(--color-border)', background: 'var(--color-bg-card)',
            cursor: 'pointer', fontSize: 16,
          }}
        >
          📅
        </button>
        {open && (
          <CalendarPopup
            value={value}
            onPick={iso => {
              setParts([iso.slice(8, 10), iso.slice(5, 7), iso.slice(0, 4)])
              if (iso !== value) onChange(iso)
              if (onBlur) setTimeout(onBlur, 0)
            }}
            onClose={() => setOpen(false)}
          />
        )}
      </span>
    </div>
  )
}

function resolveWorksPreTolRegime(basePeriod: string | undefined | null): {
  regime: 'unknown' | 'dlgs_50_2016' | 'dlgs_36_originario' | 'post_correttivo_209'
  art60Applicable: boolean
  defaultThreshold: number
  defaultRecognition: number
  label: string
  detail: string
} {
  const raw = (basePeriod || '').trim()
  if (!raw || raw.length < 7) {
    return {
      regime: 'unknown',
      art60Applicable: true,
      defaultThreshold: 3,
      defaultRecognition: 90,
      label: 'Data di aggiudicazione non ancora impostata',
      detail: 'Imposta il periodo base (mese di aggiudicazione) allo Step 3 per determinare soglia e percentuale riconosciuta.',
    }
  }
  const iso = raw.length >= 10 ? raw.slice(0, 10) : `${raw.slice(0, 7)}-01`
  if (iso < '2023-07-01') {
    return {
      regime: 'dlgs_50_2016',
      art60Applicable: false,
      defaultThreshold: 0,
      defaultRecognition: 80,
      label: 'Fino al 30/06/2023 — D.Lgs. 50/2016 (art. 60 D.Lgs. 36/2023 non applicabile)',
      detail: 'Si applicano i prezzari regionali aggiornati (disciplina speciale prorogata per il 2026 da L. 199/2025, art. 1, c. 490: 80% o 90% in base alla data offerta) o clausola ex art. 106. Puoi personalizzare soglia e riconoscimento.',
    }
  }
  if (iso < '2024-12-31') {
    return {
      regime: 'dlgs_36_originario',
      art60Applicable: true,
      defaultThreshold: 5,
      defaultRecognition: 80,
      label: 'Dal 01/07/2023 al 30/12/2024 — D.Lgs. 36/2023 testo originario',
      detail: 'Franchigia (soglia): 5% — Riconoscimento: 80% dell’eccedenza.',
    }
  }
  return {
    regime: 'post_correttivo_209',
    art60Applicable: true,
    defaultThreshold: 3,
    defaultRecognition: 90,
    label: 'Dal 31/12/2024 al 26/04/2026 — Post Correttivo D.Lgs. 209/2024 (pre-TOL)',
    detail: 'Franchigia (soglia): 3% — Riconoscimento: 90% dell’eccedenza.',
  }
}

export default function CaseWizardV2() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [currentStep, setCurrentStep] = useState(1)
  const printRef = useRef<HTMLDivElement>(null)

  const handlePrint = () => {
    printArea('print-area-v2')
  }

  const [data, setData] = useState<WizardData>({
    contract_type: '',
    is_duration_contract: null,
    instant_execution: null,
    stipulation_date: '',
    award_date: '',
    procedure_start_date: '',
    execution_start_date: '',
    contract_end_date: '',
    duration_months: null,
    works_pre_tol: false,
    works_calculation_method: 'tabella_b',
    tabella_c_motivation: '',
    determina_reference: '',
    clause_reference: '',
    tender_docs_tabella_c_explicit: false,
    base_works_amount: null,
    safety_costs_psc: null,
    tender_discount_percent: null,
    psc_allocation_method: 'proportional',
    project_weight_basis: 'base_tender',
    allegato_i3_enabled: false,
    allegato_i3_max_term_month: '',
    monitoring_cadence: 'at_sal',
    cpv_selections: [],
    cpv_override_reasons: {},
    ateco_selections: [],
    amount: 0,
    base_period: '',
    comparison_period: '',
    recurrent_enabled: false,
    recurrent_frequency: 'annual',
    averaging_mode: 'point',
    apply_only_exceeding_components: false,
    sal1_enabled: false,
    sal1_label: '',
    sal1_period_start: '',
    sal1_period_end: '',
    sal1_amount: undefined,
  })
  const [loading, setLoading] = useState(false)
  const [initialLoading, setInitialLoading] = useState(false)
  const [error, setError] = useState('')
  const [reportData, setReportData] = useState<ReportViewProps | null>(null)
  const [planData, setPlanData] = useState<any>(null)
  const [cycles, setCycles] = useState<RevisionCycleItem[]>([])
  const [selectedCycleId, setSelectedCycleId] = useState<string>('')
  const [cycleAmount, setCycleAmount] = useState<number>(0)
  const [cycleReportLoading, setCycleReportLoading] = useState(false)
  const [worksSals, setWorksSals] = useState<WorksSalItem[]>([])
  const [worksSalSummary, setWorksSalSummary] = useState<WorksSalSummary | null>(null)
  const [selectedSalId, setSelectedSalId] = useState<string>('')
  const skipNextStep5WorksFetchRef = useRef(false)
  const [pdfState, setPdfState] = useState<{ status: 'idle' | 'loading' | 'error'; message?: string }>({ status: 'idle' })
  const [mappings, setMappings] = useState<Record<string, CpvMapping>>({})
  const [mappingLoading, setMappingLoading] = useState(false)
  const [periodCoverage, setPeriodCoverage] = useState<Record<string, PeriodCoverage> | null>(null)
  const [resolvedTolSeries, setResolvedTolSeries] = useState<Array<{ code: string; weight: number; seriesId: string }>>([])
  const [coverageLoading, setCoverageLoading] = useState(false)
  const [indicesRefreshing, setIndicesRefreshing] = useState(false)
  const [indicesRefreshFeedback, setIndicesRefreshFeedback] = useState<string | null>(null)
  const [sdmxReloading, setSdmxReloading] = useState<Record<string, boolean>>({})
  const [sdmxReloadMsg, setSdmxReloadMsg] = useState<Record<string, { status: 'done' | 'error'; msg: string }>>({})
  const [editSdmxQuery, setEditSdmxQuery] = useState<SavedQueryRef | null>(null)
  const [editSdmxSeriesId, setEditSdmxSeriesId] = useState<string | null>(null)
  const [practiceMeta, setPracticeMeta] = useState<PracticeMeta>({ lotto: null, operatore_economico: null })
  const [caseSummary, setCaseSummary] = useState<CaseSummary | null>(null)
  const [cpvModalOpen, setCpvModalOpen] = useState(false)
  const [atecoSuggestions, setAtecoSuggestions] = useState<{ code: string; description: string }[]>([])
  const [activeAtecoIndex, setActiveAtecoIndex] = useState<number | null>(null)
  const [atecoInputs, setAtecoInputs] = useState<Record<string, string>>({})
  const dataRef = useRef(data)
  useEffect(() => { dataRef.current = data }, [data])
  const refreshFeedbackTimerRef = useRef<number | null>(null)
  const atecoBlurTimerRef = useRef<number | null>(null)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      clearTimeout(refreshFeedbackTimerRef.current ?? undefined)
      clearTimeout(atecoBlurTimerRef.current ?? undefined)
    }
  }, [])
  useEffect(() => {
    if (!id || currentStep !== 5 || !data.contract_type) return
    if (data.contract_type === 'works') {
      if (skipNextStep5WorksFetchRef.current) {
        skipNextStep5WorksFetchRef.current = false
        return
      }
      void loadWorksSals()
    } else {
      void loadCycles()
    }
  }, [id, currentStep, data.contract_type])

  const totalSteps = 5

  // Carica dati esistenti se presente un case_id
  useEffect(() => {
    if (!id) return
    setInitialLoading(true)
    fetch(`/api/v1/cases/${id}/wizard-v2`)
      .then(res => {
        if (!res.ok) throw new Error('Errore caricamento wizard')
        return res.json()
      })
      .then(body => {
        if (!isRecord(body)) throw new Error('Errore caricamento wizard')
        const s = isRecord(body['state']) ? body['state'] : {}
        const rawSelections = Array.isArray(s['cpv_selections']) ? s['cpv_selections'] : []
        const cpvSelections: CpvSelection[] = rawSelections.length > 0
          ? rawSelections
              .filter(isRecord)
              .map(x => ({
                cpv_code: String(x['cpv_code'] ?? ''),
                description: typeof x['description'] === 'string' ? x['description'] : undefined,
                weight: asNumber(x['weight']),
              }))
              .filter(x => x.cpv_code.length > 0)
          : (typeof s['cpv_code'] === 'string'
              ? [{ cpv_code: s['cpv_code'], description: typeof s['cpv_description'] === 'string' ? s['cpv_description'] : undefined }]
              : [])
        const rawAteco = Array.isArray(s['ateco_selections']) ? s['ateco_selections'] : []
        const atecoSelections: AtecoSelection[] = rawAteco
          .filter(isRecord)
          .map(x => ({ ateco_code: String(x['ateco_code'] ?? ''), weight: asNumber(x['weight']) ?? 0 }))
          .filter(x => x.ateco_code.length > 0)
        const stipulation = parseDateStr(s['stipulation_date'])
        const awardDate = parseDateStr(s['award_date'])
        const procedureStartDate = parseDateStr(s['procedure_start_date'])
        const execStart = parseDateStr(s['execution_start_date'])
        const endDate = parseDateStr(s['contract_end_date'])
        // Prefill-if-empty: base ← provvedimento di aggiudicazione (Art. 4 c. 2 / Art. 12 c. 1),
        // confronto ← termine (fallback avvio). Data stipula resta mero dato contrattuale.
        const rawBase = typeof s['base_period'] === 'string' ? s['base_period'] : ''
        const rawComparison = typeof s['comparison_period'] === 'string' ? s['comparison_period'] : ''
        const normType = normalizeContractType(s['contract_type'])
        const hasSal1 = Boolean(s['sal1_period_start'] || s['sal1_period_end'] || (asNumber(s['sal1_amount']) ?? 0) > 0)
        const rawReasons = isRecord(s['cpv_override_reasons']) ? s['cpv_override_reasons'] : {}
        const overrideReasons: Record<string, string> = {}
        for (const [k, v] of Object.entries(rawReasons)) {
          if (typeof v === 'string') overrideReasons[k] = v
        }
        setData({
          contract_type: normType,
          is_duration_contract: parseFlagValue(s['is_duration_contract']),
          instant_execution: parseFlagValue(s['instant_execution']),
          stipulation_date: stipulation,
          award_date: awardDate,
          procedure_start_date: procedureStartDate,
          execution_start_date: execStart,
          contract_end_date: endDate,
          duration_months: parseDuration(s['duration_months']),
          tol_selections: Array.isArray(s['tol_selections'])
            ? s['tol_selections'].filter(isRecord).map(x => ({
                code: String(x['code'] ?? ''),
                weight: asNumber(x['weight']) ?? 0,
                works_base_amount: asNumber(x['works_base_amount']),
                safety_amount_psc: asNumber(x['safety_amount_psc']),
                safety_incidence_percent: asNumber(x['safety_incidence_percent']),
              }))
            : [],
          works_pre_tol: s['works_pre_tol'] === true,
          works_calculation_method:
            s['works_pre_tol'] !== true && s['works_calculation_method'] === 'tabella_c'
              ? 'tabella_c'
              : 'tabella_b',
          tabella_c_motivation:
            typeof s['tabella_c_motivation'] === 'string' ? s['tabella_c_motivation'] : '',
          determina_reference:
            typeof s['determina_reference'] === 'string' ? s['determina_reference'] : '',
          clause_reference:
            typeof s['clause_reference'] === 'string' ? s['clause_reference'] : '',
          tender_docs_tabella_c_explicit: s['tender_docs_tabella_c_explicit'] === true,
          base_works_amount: asNumber(s['base_works_amount']),
          safety_costs_psc: asNumber(s['safety_costs_psc']),
          tender_discount_percent: asNumber(s['tender_discount_percent']),
          psc_allocation_method:
            s['psc_allocation_method'] === 'specific_incidence'
              ? 'specific_incidence'
              : 'proportional',
          project_weight_basis:
            s['project_weight_basis'] === 'award_post_discount'
              ? 'award_post_discount'
              : 'base_tender',
          allegato_i3_enabled: s['allegato_i3_enabled'] === true,
          allegato_i3_max_term_month:
            typeof s['allegato_i3_max_term_month'] === 'string' ? s['allegato_i3_max_term_month'] : '',
          monitoring_cadence:
            s['monitoring_cadence'] === 'monthly' || s['monitoring_cadence'] === 'quarterly'
              ? s['monitoring_cadence']
              : 'at_sal',
          pre_tol_threshold_override: asNumber(s['pre_tol_threshold_override']),
          pre_tol_recognition_override: asNumber(s['pre_tol_recognition_override']),
          cpv_selections: cpvSelections,
          cpv_override_reasons: overrideReasons,
          ateco_selections: atecoSelections,
          cpv_code: cpvSelections[0]?.cpv_code || '',
          cpv_description: cpvSelections[0]?.description || '',
          amount: asNumber(s['amount']) ?? 0,
          base_period: rawBase || (awardDate ? `${awardDate.slice(0, 7)}-01` : ''),
          comparison_period: normType === 'works' ? '' : (rawComparison || (endDate ? `${endDate.slice(0, 7)}-01` : '')),
          indices_config: isRecord(s['indices_config']) ? s['indices_config'] as unknown as IndicesConfig : undefined,
          result: isRecord(s['result']) ? s['result'] as unknown as CalcResultLike : null,
          recurrent_enabled: normType === 'works' ? false : s['recurrent_enabled'] === true,
          recurrent_frequency: typeof s['recurrent_frequency'] === 'string' ? s['recurrent_frequency'] : 'annual',
          averaging_mode: normType === 'works' && s['averaging_mode'] === 'plurimensile_mean' ? 'plurimensile_mean' : 'point',
          apply_only_exceeding_components: s['apply_only_exceeding_components'] === true,
          sal1_enabled: normType === 'works' ? hasSal1 : false,
          sal1_label: typeof s['sal1_label'] === 'string' ? s['sal1_label'] : '',
          sal1_period_start: typeof s['sal1_period_start'] === 'string' ? s['sal1_period_start'] : '',
          sal1_period_end: typeof s['sal1_period_end'] === 'string' ? s['sal1_period_end'] : '',
          sal1_amount: asNumber(s['sal1_amount']) ?? undefined,
          sal1_accounting_mode:
            s['sal1_accounting_mode'] === 'cumulative' ? 'cumulative' : 'incremental',
          sal1_safety_costs_sal: asNumber(s['sal1_safety_costs_sal']),
          sal1_cumulative_amount: asNumber(s['sal1_cumulative_amount']),
          sal1_dl_activation_date:
            typeof s['sal1_dl_activation_date'] === 'string' ? s['sal1_dl_activation_date'] : '',
          sal1_tol_breakdown: isRecord(s['sal1_tol_breakdown'])
            ? (s['sal1_tol_breakdown'] as unknown as WorksSalTolBreakdown)
            : undefined,
        })
        const rawStepParam = Number(searchParams.get('step'))
        const hasValidStepParam =
          Number.isInteger(rawStepParam) && rawStepParam >= 1 && rawStepParam <= 5
        const nextLoadedStep = hasValidStepParam
          ? rawStepParam
          : (asNumber(s['current_step']) ?? 1)
        setCurrentStep(nextLoadedStep)
        setInitialLoading(false)
        if (normType === 'works' && nextLoadedStep < 5) {
          fetch(`/api/v1/cases/${id}/works-sals`)
            .then(r => (r.ok ? r.json() : null))
            .then(j => {
              if (j && Array.isArray(j.sals)) setWorksSals(j.sals)
              if (j && j.summary) setWorksSalSummary(j.summary)
            })
            .catch(() => {})
        }
        if (nextLoadedStep >= 5 && normType !== 'works') {
          const savedResult = isRecord(s['result']) ? s['result'] : undefined
          void loadReport(savedResult)
        }
      })
      .catch(err => {
        console.error('Errore caricamento wizard:', err)
        setError('Impossibile caricare i dati della pratica')
        setInitialLoading(false)
      })
    // Riepilogo pratica step 0 (sola lettura, fonte unica CaseFile + KV step 0)
    fetch(`/api/v1/cases/${id}`)
      .then(res => (res.ok ? res.json() : null))
      .then(body => {
        if (!isRecord(body)) return
        setCaseSummary({
          title: typeof body['title'] === 'string' ? body['title'] : '',
          cig: typeof body['cig'] === 'string' ? body['cig'] : null,
          cup: typeof body['cup'] === 'string' ? body['cup'] : null,
          stazione_appaltante: typeof body['stazione_appaltante'] === 'string' ? body['stazione_appaltante'] : null,
          created_by: typeof body['created_by'] === 'string' ? body['created_by'] : null,
        })
      })
      .catch(() => {})
    fetch(`/api/v1/cases/${id}/practice-meta`)
      .then(res => (res.ok ? res.json() : null))
      .then(body => {
        if (!isRecord(body)) return
        setPracticeMeta({
          lotto: typeof body['lotto'] === 'string' ? body['lotto'] : null,
          operatore_economico: typeof body['operatore_economico'] === 'string' ? body['operatore_economico'] : null,
        })
      })
      .catch(() => {})
  }, [id])

  const saveWizardState = useCallback(async (nextStep?: number): Promise<boolean> => {
    if (!id) return true
    const d = dataRef.current
    const primary = d.cpv_selections[0]
    try {
      const res = await fetch(`/api/v1/cases/${id}/wizard-v2`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_step: nextStep ?? currentStep,
          contract_type: d.contract_type,
          is_duration_contract: d.is_duration_contract,
          instant_execution: d.instant_execution,
          stipulation_date: d.stipulation_date || null,
          award_date: d.award_date || null,
          procedure_start_date: d.procedure_start_date || null,
          execution_start_date: d.execution_start_date || null,
          contract_end_date: d.contract_end_date || null,
          duration_months: d.duration_months,
          tol_selections: d.tol_selections || [],
          works_pre_tol: !!d.works_pre_tol,
          works_calculation_method:
            d.works_pre_tol ? 'tabella_b' : (d.works_calculation_method ?? 'tabella_b'),
          tabella_c_motivation: d.tabella_c_motivation?.trim() || null,
          determina_reference: d.determina_reference?.trim() || null,
          clause_reference: d.clause_reference?.trim() || null,
          tender_docs_tabella_c_explicit: d.tender_docs_tabella_c_explicit === true,
          base_works_amount: d.base_works_amount ?? null,
          safety_costs_psc: d.safety_costs_psc ?? null,
          tender_discount_percent: d.tender_discount_percent ?? null,
          psc_allocation_method: d.psc_allocation_method ?? 'proportional',
          project_weight_basis: d.project_weight_basis ?? 'base_tender',
          allegato_i3_enabled: d.allegato_i3_enabled === true,
          allegato_i3_max_term_month:
            d.allegato_i3_enabled && d.allegato_i3_max_term_month
              ? d.allegato_i3_max_term_month
              : null,
          monitoring_cadence: d.monitoring_cadence ?? 'at_sal',
          pre_tol_threshold_override: d.pre_tol_threshold_override ?? null,
          pre_tol_recognition_override: d.pre_tol_recognition_override ?? null,
          cpv_code: primary?.cpv_code || d.cpv_code || null,
          cpv_description: primary?.description || d.cpv_description || null,
          cpv_selections: d.cpv_selections,
          cpv_override_reasons: d.cpv_override_reasons || null,
          ateco_selections: d.ateco_selections,
          amount: d.amount,
          base_period: d.base_period || null,
          comparison_period: d.contract_type === 'works' ? null : (d.comparison_period || null),
          indices_config: d.indices_config || null,
          result: d.contract_type === 'works' ? null : (d.result || null),
          recurrent_enabled: d.contract_type === 'works' ? false : (d.recurrent_enabled ?? false),
          recurrent_frequency: d.recurrent_frequency ?? 'annual',
          averaging_mode: d.contract_type === 'works' ? (d.averaging_mode ?? 'point') : 'point',
          apply_only_exceeding_components: d.apply_only_exceeding_components === true,
          sal1_label: d.contract_type === 'works' && d.sal1_enabled ? (d.sal1_label?.trim() || null) : null,
          sal1_period_start: d.contract_type === 'works' && d.sal1_enabled ? (d.sal1_period_start || null) : null,
          sal1_period_end: d.contract_type === 'works' && d.sal1_enabled ? (d.sal1_period_end || null) : null,
          sal1_amount: d.contract_type === 'works' && d.sal1_enabled ? (d.sal1_amount ?? null) : null,
          sal1_accounting_mode:
            d.contract_type === 'works' && d.sal1_enabled
              ? (d.sal1_accounting_mode ?? 'incremental')
              : 'incremental',
          sal1_safety_costs_sal:
            d.contract_type === 'works' && d.sal1_enabled
              ? (d.sal1_safety_costs_sal ?? null)
              : null,
          sal1_cumulative_amount:
            d.contract_type === 'works' && d.sal1_enabled
              ? (d.sal1_cumulative_amount ?? null)
              : null,
          sal1_dl_activation_date:
            d.contract_type === 'works' && d.sal1_enabled
              ? (d.sal1_dl_activation_date || null)
              : null,
          sal1_tol_breakdown:
            d.contract_type === 'works' &&
            !d.works_pre_tol &&
            d.works_calculation_method === 'tabella_c' &&
            d.sal1_enabled &&
            d.sal1_tol_breakdown
              ? d.sal1_tol_breakdown
              : null,
        })
      })
      if (!res.ok) {
        const errBody: unknown = await res.json().catch(() => ({}))
        const detail =
          isRecord(errBody) && typeof errBody['detail'] === 'string'
            ? errBody['detail']
            : `Errore salvataggio pratica (HTTP ${res.status})`
        setError(detail)
        return false
      }
      setError('')
      return true
    } catch (err) {
      console.error('Errore salvataggio wizard:', err)
      setError('Errore di rete durante il salvataggio della pratica')
      return false
    }
  }, [id, currentStep])
  const setDataField = <K extends keyof WizardData>(field: K, value: WizardData[K]) => {
    setData(prev => ({ ...prev, [field]: value }))
  }

  // Derivazione chiusa avvio/durata/termine (nessun overwrite automatico):
  // su blur, se avvio+durata e termine vuoto → propone termine; se
  // avvio+termine e durata vuota → propone durata; se tutti e tre incoerenti
  // → solo warning inline, i valori utente restano. Prefill-if-empty:
  // base ← data provvedimento di aggiudicazione (Art. 4 c. 2 / Art. 12 c. 1),
  // confronto ← termine contratto.
  const handleContractDateBlur = () => {
    const d = dataRef.current
    const next = { ...d }
    if (!next.base_period && next.award_date.length >= 7) {
      next.base_period = `${next.award_date.slice(0, 7)}-01`
    }
    if (next.execution_start_date && next.duration_months != null && !next.contract_end_date) {
      const t = addMonthsToDateStr(next.execution_start_date, next.duration_months)
      if (t) next.contract_end_date = t
    } else if (next.execution_start_date && next.contract_end_date && next.duration_months == null) {
      const m = diffMonthsFloor(next.execution_start_date, next.contract_end_date)
      if (m != null) next.duration_months = m
    }
    if (next.contract_type !== 'works' && !next.comparison_period) {
      if (next.contract_end_date.length >= 7) {
        next.comparison_period = `${next.contract_end_date.slice(0, 7)}-01`
      }
    }
    setData(next)
  }

  // ----- Step 2: gestione CPV e ATECO -----
  // Invalida stato derivato (step 4) quando cambia la classificazione
  const invalidateDerivedForClassificationChange = () => {
    setMappings({})
    setPeriodCoverage(null)
    setResolvedTolSeries([])
    setReportData(null)
    setData(prev => {
      if (prev.indices_config || prev.result) {
        return { ...prev, indices_config: undefined, result: null }
      }
      return prev
    })
  }

  const addCpv = async (code: string, description: string): Promise<void> => {
    if (dataRef.current.cpv_selections.some(sel => sel.cpv_code === code)) return
    setData(prev => {
      if (prev.cpv_selections.some(sel => sel.cpv_code === code)) return prev
      const list = [...prev.cpv_selections, { cpv_code: code, description, weight: undefined }]
      return { ...prev, cpv_selections: list, cpv_code: list[0].cpv_code, cpv_description: list[0].description, indices_config: undefined, result: null }
    })
    setCpvModalOpen(false)
    invalidateDerivedForClassificationChange()
    try {
      const res = await fetch('/api/v1/classify/cpv-index-mapping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpv_code: code }),
      })
      if (!res.ok) return
      const body: unknown = await res.json()
      if (!isRecord(body)) return
      const tableClass = asNullableString(body['table_class'])
      if (tableClass !== 'D2' && tableClass !== 'D3') return
      const rawAssocs = Array.isArray(body['associations']) ? body['associations'] : []
      const assocs = rawAssocs.filter(isRecord).filter(a => String(a['classification'] ?? '') === 'ATECO' && String(a['ateco_code'] ?? '').trim() !== '')
      if (assocs.length === 0) return
      const uniqueCodes = [...new Set(assocs.map(a => String(a['ateco_code']).trim()).filter(Boolean))]
      if (uniqueCodes.length === 0) return
      const descByCode: Record<string, string> = {}
      for (const a of assocs) {
        const k = String(a['ateco_code']).trim()
        if (k) descByCode[k] = String(a['description'] ?? '')
      }
      const baseAteco = dataRef.current.ateco_selections
      const existingSet0 = new Set(baseAteco.map(s => normalizeAteco(s.ateco_code)))
      const toAdd0 = uniqueCodes.filter(c => !existingSet0.has(normalizeAteco(c)))
      if (toAdd0.length === 0) return
      setData(prev => {
        const base = prev.ateco_selections
        const existingSet = new Set(base.map(s => normalizeAteco(s.ateco_code)))
        const filteredToAdd = uniqueCodes.filter(c => !existingSet.has(normalizeAteco(c)))
        if (filteredToAdd.length === 0) return prev
        const n = base.length + filteredToAdd.length
        const w = Math.floor(100 / n)
        const rem = 100 - w * n
        const adj = base.length > 0 ? base.map((s, i) => ({ ...s, weight: w + (i === 0 ? rem : 0) })) : []
        const news = base.length > 0
          ? filteredToAdd.map(c => ({ ateco_code: c, weight: w }))
          : filteredToAdd.map((c, i) => ({ ateco_code: c, weight: w + (i === 0 ? rem : 0) }))
        return { ...prev, ateco_selections: [...adj, ...news], result: null }
      })
      setAtecoInputs(prev => {
        const existingDisplayCodes = new Set(Object.values(prev).map(v => normalizeAteco(String(v).split(' —')[0] ?? String(v))))
        const existingDataCodes = new Set(dataRef.current.ateco_selections.map(s => normalizeAteco(s.ateco_code)))
        const combined = new Set([...existingDisplayCodes, ...existingDataCodes])
        const filteredForInput = toAdd0.filter(c => !combined.has(normalizeAteco(c)))
        // fallback to toAdd0 if combined dedup leaves empty but data dedup would have added some (race); ensure we use filtered from data perspective
        const effective = filteredForInput.length > 0 ? filteredForInput : toAdd0.filter(c => !existingDisplayCodes.has(normalizeAteco(c)))
        if (effective.length === 0) return prev
        const baseLen = Object.keys(prev).length
        const out: Record<string, string> = { ...prev }
        effective.forEach((c, i) => {
          const d = descByCode[c] ?? ''
          const display = d ? `${c} — ${d}` : c
          out[String(baseLen + i)] = display.trim()
        })
        return out
      })
      setAtecoSuggestions([])
      setActiveAtecoIndex(null)
    } catch {
      return
    }
  }

  const removeCpv = (atIndex: number) => {
    setData(prev => {
      const list = prev.cpv_selections.filter((_, i) => i !== atIndex)
      return {
        ...prev,
        cpv_selections: list,
        cpv_code: list[0]?.cpv_code || '',
        cpv_description: list[0]?.description || '',
        indices_config: undefined,
        result: null,
      }
    })
    invalidateDerivedForClassificationChange()
  }

  const updateCpvWeight = (atIndex: number, weight: number | undefined) => {
    setData(prev => {
      const list = prev.cpv_selections.map((sel, i) => i === atIndex ? { ...sel, weight } : sel)
      return { ...prev, cpv_selections: list, result: null }
    })
    setReportData(null)
  }

  const onAtecoInput = (atIndex: number, value: string) => {
    setActiveAtecoIndex(atIndex)
    setAtecoInputs(prev => ({ ...prev, [String(atIndex)]: value }))
    setData(prev => {
      const list = prev.ateco_selections.map((sel, i) => i === atIndex ? { ...sel, ateco_code: value } : sel)
      return { ...prev, ateco_selections: list, result: null }
    })
    if (!value.trim()) {
      setAtecoSuggestions([])
      setActiveAtecoIndex(null)
      return
    }
    fetch(`/api/v1/ateco/search?q=${encodeURIComponent(value.trim())}`)
      .then(res => res.json())
      .then(body => setAtecoSuggestions(isRecord(body) && Array.isArray(body['results']) ? body['results'].filter(isRecord).map(r => ({
        code: String(r['code'] ?? ''),
        description: String(r['description'] ?? ''),
      })) : []))
      .catch(() => setAtecoSuggestions([]))
    // ATECO influisce sui pesi in step 4 (Tabella D punto 7): invalida mapping
    invalidateDerivedForClassificationChange()
  }

  const pickAteco = (atIndex: number, code: string, description: string) => {
    setData(prev => {
      const list = prev.ateco_selections.map((sel, i) => i === atIndex ? { ...sel, ateco_code: code } : sel)
      return { ...prev, ateco_selections: list, result: null }
    })
    setAtecoInputs(prev => ({ ...prev, [String(atIndex)]: `${code} — ${description}` }))
    setAtecoSuggestions([])
    setActiveAtecoIndex(null)
    invalidateDerivedForClassificationChange()
  }

  const addAteco = () => {
    setData(prev => ({
      ...prev,
      ateco_selections: [...prev.ateco_selections, { ateco_code: '', weight: 0 }],
      result: null,
    }))
    invalidateDerivedForClassificationChange()
  }

  const removeAteco = (atIndex: number) => {
    setData(prev => ({
      ...prev,
      ateco_selections: prev.ateco_selections.filter((_, i) => i !== atIndex),
      result: null,
    }))
    setActiveAtecoIndex(null)
    setAtecoSuggestions([])
    setAtecoInputs(prev => {
      const next: Record<string, string> = {}
      Object.entries(prev).forEach(([k, v]) => {
        const idx = Number(k)
        if (Number.isNaN(idx)) return
        if (idx === atIndex) return
        if (idx > atIndex) next[String(idx - 1)] = v
        else next[k] = v
      })
      return next
    })
    invalidateDerivedForClassificationChange()
  }

  const updateAtecoWeight = (atIndex: number, weight: number) => {
    setData(prev => {
      const list = prev.ateco_selections.map((sel, i) => i === atIndex ? { ...sel, weight } : sel)
      return { ...prev, ateco_selections: list, result: null }
    })
    invalidateDerivedForClassificationChange()
  }

  // ----- Step 4: mapping Tabella D -----
  const buildWeights = (assocs: MappingAssoc[], atecoSelections: AtecoSelection[]): Record<string, number> => {
    if (atecoSelections.length > 0) {
      const weights: Record<string, number> = {}
      const usedIds: Record<number, true> = {}
      for (const at of atecoSelections) {
        const norm = normalizeAteco(at.ateco_code)
        if (!norm) continue
        let matchedIdx: number | null = null
        for (let i = 0; i < assocs.length; i++) {
          if (usedIds[i]) continue
          const a = assocs[i]
          const aCode = a.ateco_code.trim()
          const sectionMatch =
            a.index_type === 'IR' &&
            /^[A-Z]$/.test(aCode) &&
            irSectionForDivision(parseInt(norm.slice(0, 2), 10)) === aCode
          if (aCode === norm || (norm.length > 0 && aCode.startsWith(norm)) || sectionMatch) {
            matchedIdx = i
            break
          }
        }
        if (matchedIdx !== null && assocs[matchedIdx].series_id) {
          usedIds[matchedIdx] = true
          const seriesId = assocs[matchedIdx].series_id as string
          weights[seriesId] = (weights[seriesId] ?? 0) + at.weight
        }
      }
      if (Object.keys(weights).length > 0) return weights
    }
    // Default: se è presente l'indice IR (retribuzioni — servizi ad alta
    // intensità di manodopera) gli si attribuisce il 90%, valore di
    // riferimento dell'incidenza manodopera (Allegato II.2-bis punto 13),
    // ripartendo il 10% residuo equamente sulle altre associazioni usabili.
    // Altrimenti pesi uguali.
    const usable = assocs.filter(a => a.series_id)
    const weights: Record<string, number> = {}
    if (usable.length > 0) {
      const ir = usable.find(a => a.index_type === 'IR')
      if (ir) {
        const irSeries = ir.series_id as string
        weights[irSeries] = 90
        const others = usable.filter(a => (a.series_id as string) !== irSeries)
        if (others.length > 0) {
          const share = 10 / others.length
          others.forEach(a => { weights[a.series_id as string] = share })
        }
      } else {
        const share = 100 / usable.length
        usable.forEach(a => {
          weights[a.series_id as string] = share
        })
      }
    }
    return weights
  }

  const fetchMappings = useCallback(async (cpvSelections: CpvSelection[], atecoSelections: AtecoSelection[]) => {
    // Mostra subito lo stato di caricamento e pulisce la copertura periodo stantia
    setMappingLoading(true)
    setPeriodCoverage(null)
    const next: Record<string, CpvMapping> = {}
    await Promise.all(cpvSelections.map(async sel => {
      try {
        const res = await fetch('/api/v1/classify/cpv-index-mapping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cpv_code: sel.cpv_code }),
        })
        if (!res.ok) return
        const body: unknown = await res.json()
        if (!isRecord(body)) return
        const rawAssocs = Array.isArray(body['associations']) ? body['associations'] : []
        const assocs: MappingAssoc[] = rawAssocs.filter(isRecord).map(a => ({
          index_type: String(a['index_type'] ?? ''),
          classification: String(a['classification'] ?? ''),
          ateco_code: String(a['ateco_code'] ?? ''),
          description: String(a['description'] ?? ''),
          series_id: asNullableString(a['series_id']),
          available: a['available'] === true,
          series_name: asNullableString(a['series_name']),
          ecoicop_label: asNullableString(a['ecoicop_label']),
        }))
        const tableClass = asNullableString(body['table_class'])
        const usableSeries = assocs.filter(a => a.series_id).map(a => a.series_id as string)
        next[sel.cpv_code] = {
          resolved_cpv_code: asNullableString(body['resolved_cpv_code']),
          table_class: tableClass,
          childrenOnly: body['children_only'] === true,
          associations: assocs,
          familyCandidates: [],
          mode: tableClass === 'D2' ? 'single' : 'weighted',
          manualSingle: tableClass === 'D1' ? (usableSeries[0] ?? null) : null,
          weights: buildWeights(assocs, atecoSelections),
        }
      } catch {
        return
      }
    }))
    setMappings(next)
    setMappingLoading(false)
  }, [])

  useEffect(() => {
    if (currentStep === 4) {
      // Ricarica mapping quando si entra nello step 4 o quando cambia la classificazione mentre si è nello step 4
      fetchMappings(data.cpv_selections, data.ateco_selections)
    }
  }, [currentStep, data.cpv_selections, data.ateco_selections, fetchMappings])
  const resolveTolSeriesIds = useCallback(async (selections: TolSelection[]): Promise<{ code: string; weight: number; seriesId: string }[]> => {
    const results = await Promise.all(
      selections.map(async sel => {
        try {
          const res = await fetch(`/api/v1/tol/${sel.code}/indices`)
          const body: unknown = await res.json()
          const indices = Array.isArray(body) ? body.filter(isRecord) : []
          const active = indices.find(i => i['is_active'] === true)
          const seriesId = active && typeof active['series_id'] === 'string' ? active['series_id'] : `TOL_${sel.code}`
          return { code: sel.code, weight: sel.weight, seriesId }
        } catch {
          return { code: sel.code, weight: sel.weight, seriesId: `TOL_${sel.code}` }
        }
      })
    )
    return results
  }, [])

  // Copertura periodi: mostra chiaramente se i periodi richiesti esistono
  // nelle serie selezionate o vengono soddisfatti per fallback.
  const fetchPeriodCoverage = useCallback(async (mappingsOverride?: Record<string, CpvMapping>) => {
    if (currentStep !== 4) return
    const isWorks = data.contract_type === 'works'
    if (!data.base_period || (!isWorks && !data.comparison_period)) {
      setPeriodCoverage(null)
      return
    }
    const currentMappings = mappingsOverride || mappings
    const series: Record<string, number> = {}
    if (isWorks && data.works_pre_tol) {
      setResolvedTolSeries([])
      for (const e of getPreTolEntries(data.indices_config)) {
        series[e.seriesId] = e.weight
      }
    } else if (isWorks && !data.works_pre_tol && (data.tol_selections?.length ?? 0) > 0) {
      const resolved = await resolveTolSeriesIds(data.tol_selections!)
      if (!isMountedRef.current) return
      setResolvedTolSeries(resolved)
      for (const r of resolved) {
        series[r.seriesId] = r.weight
      }
    } else {
      setResolvedTolSeries([])
    }
    for (const sel of data.cpv_selections) {
      const m = currentMappings[sel.cpv_code]
      if (!m) continue
      if (!m.overrideArt11_5) {
        for (const a of m.associations) {
          if (a.series_id && !(a.series_id in series)) {
            series[a.series_id] = m.weights[a.series_id] ?? 0
          }
        }
      }
      if (m.manualSingle && !(m.manualSingle in series)) {
        series[m.manualSingle] = 100
      }
    }
    const ids = Object.keys(series)
    if (ids.length === 0) {
      setPeriodCoverage(null)
      return
    }
    // PPS quarterly: backend atteso Q-start, UI resta mensile — normalizza solo il payload se almeno un CPV è PPS
    const hasPpsQuarterly = !isWorks && data.cpv_selections.some(sel => {
      const m = currentMappings[sel.cpv_code]
      return !!m?.associations.some(a => a.index_type === 'PPS' && !!a.series_id)
    })
    const payloadBase = hasPpsQuarterly ? normalizeToQuarterStart(data.base_period) : data.base_period
    const hasWorksSal1 = isWorks && data.sal1_enabled && !!data.sal1_period_start && !!data.sal1_period_end
    const payloadComparison = isWorks
      ? (hasWorksSal1 ? data.sal1_period_end! : null)
      : (hasPpsQuarterly ? normalizeToQuarterStart(data.comparison_period) : data.comparison_period)
    setCoverageLoading(true)
    try {
      const res = await fetch('/api/v1/calculation/v2/coverage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          components: series,
          base_period: payloadBase,
          comparison_period: payloadComparison,
          ...(hasWorksSal1
            ? {
                sal_period_start: data.sal1_period_start,
                sal_period_end: data.sal1_period_end,
              }
            : {}),
        }),
      })
      if (!res.ok) {
        setPeriodCoverage(null)
        return
      }
      const body: unknown = await res.json()
      if (isRecord(body) && Array.isArray(body['series'])) {
        const map: Record<string, PeriodCoverage> = {}
        for (const c of body['series']) {
          if (isRecord(c) && typeof c['series_id'] === 'string') {
            map[c['series_id']] = c as unknown as PeriodCoverage
          }
        }
        setPeriodCoverage(map)
      } else {
        setPeriodCoverage(null)
      }
    } catch {
      setPeriodCoverage(null)
    } finally {
      setCoverageLoading(false)
    }
  }, [currentStep, mappings, data.base_period, data.comparison_period, data.cpv_selections, data.contract_type, data.works_pre_tol, data.indices_config, data.tol_selections, data.sal1_enabled, data.sal1_period_start, data.sal1_period_end, resolveTolSeriesIds])

  useEffect(() => {
    void fetchPeriodCoverage()
  }, [fetchPeriodCoverage])

  const refreshIndicesState = useCallback(async () => {
    if (indicesRefreshing) return
    clearTimeout(refreshFeedbackTimerRef.current ?? undefined)
    setIndicesRefreshing(true)
    setIndicesRefreshFeedback(null)
    try {
      const nextMappings: Record<string, CpvMapping> = { ...mappings }
      if (data.cpv_selections.length > 0) {
        await Promise.all(
          data.cpv_selections.map(async sel => {
            try {
              const res = await fetch('/api/v1/classify/cpv-index-mapping', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ cpv_code: sel.cpv_code }),
              })
              if (!res.ok) return
              const body: unknown = await res.json()
              if (!isRecord(body)) return
              const rawAssocs = Array.isArray(body['associations']) ? body['associations'] : []
              const currentM = nextMappings[sel.cpv_code]
              if (currentM) {
                const updatedAssocs = currentM.associations.map(oldA => {
                  const fresh = rawAssocs.find((ra: unknown) => isRecord(ra) && ra['series_id'] === oldA.series_id)
                  if (fresh && isRecord(fresh)) {
                    return {
                      ...oldA,
                      available: fresh['available'] === true,
                      series_name: asNullableString(fresh['series_name']) || oldA.series_name,
                      ecoicop_label: asNullableString(fresh['ecoicop_label']) || oldA.ecoicop_label,
                    }
                  }
                  return oldA
                })
                nextMappings[sel.cpv_code] = {
                  ...currentM,
                  associations: updatedAssocs,
                }
              }
            } catch { /* ignora errore singolo cpv */ }
          })
        )
        if (!isMountedRef.current) return
        setMappings(nextMappings)
      }
      await fetchPeriodCoverage(nextMappings)
      if (!isMountedRef.current) return
      setIndicesRefreshFeedback('Stato indici e copertura aggiornati con successo.')
      clearTimeout(refreshFeedbackTimerRef.current ?? undefined)
      refreshFeedbackTimerRef.current = window.setTimeout(() => {
        if (isMountedRef.current) setIndicesRefreshFeedback(null)
      }, 4000)
    } catch {
      if (!isMountedRef.current) return
      setIndicesRefreshFeedback('Errore durante l\'aggiornamento degli indici.')
      clearTimeout(refreshFeedbackTimerRef.current ?? undefined)
      refreshFeedbackTimerRef.current = window.setTimeout(() => {
        if (isMountedRef.current) setIndicesRefreshFeedback(null)
      }, 4000)
    } finally {
      if (isMountedRef.current) {
        setIndicesRefreshing(false)
      }
    }
  }, [indicesRefreshing, mappings, data.cpv_selections, fetchPeriodCoverage])

  const pollImportJob = async (jobId: string): Promise<unknown> => {
    const deadline = Date.now() + 15 * 60 * 1000
    while (Date.now() < deadline) {
      await new Promise<void>(r => setTimeout(r, 3000))
      const res = await fetch(`/api/v1/indices/import-jobs/${encodeURIComponent(jobId)}`)
      if (!res.ok) throw new Error('Errore nel controllo dell\'import')
      const job: unknown = await res.json()
      if (isRecord(job)) {
        const status = String(job['status'] ?? '')
        if (status === 'done') return job
        if (status === 'error') throw new Error(String(job['error'] ?? 'Errore importazione'))
      }
    }
    throw new Error('Tempo scaduto: Istat non ha risposto entro 15 minuti. Riprova.')
  }

  const handleReloadSdmx = async (seriesId: string) => {
    const cov = periodCoverage?.[seriesId]
    const qid = cov?.saved_query?.id
    if (!qid || sdmxReloading[seriesId]) return
    setSdmxReloading(prev => ({ ...prev, [seriesId]: true }))
    setSdmxReloadMsg(prev => {
      const next = { ...prev }
      delete next[seriesId]
      return next
    })
    try {
      const res = await fetch(`/api/v1/indices/saved-queries/${encodeURIComponent(qid)}/run`, { method: 'POST' })
      if (!res.ok) {
        let detail = await res.text()
        try {
          const j: unknown = JSON.parse(detail)
          if (isRecord(j) && typeof j['detail'] === 'string' && j['detail']) detail = j['detail']
        } catch { /* ignore */ }
        throw new Error(detail || 'Errore riscarica')
      }
      const body: unknown = await res.json()
      const jobId = isRecord(body) ? String(body['job_id'] ?? '') : ''
      if (!jobId) throw new Error('job_id mancante')
      const job = await pollImportJob(jobId) as Record<string, unknown>
      const details = isRecord(job['result']) && isRecord(job['result']['details']) ? job['result']['details'] as Record<string, unknown> : null
      const added = details ? String(details['added'] ?? '0') : '0'
      const updated = details ? String(details['updated'] ?? '0') : '0'
      const suffix = isRecord(body) && isRecord(body['resolved_meta']) && typeof body['resolved_meta']['endPeriod'] === 'string' && body['url'] !== body['original_url'] ? ` (endPeriod ${String(body['resolved_meta']['endPeriod'])})` : ''
      setSdmxReloadMsg(prev => ({ ...prev, [seriesId]: { status: 'done', msg: `Riscaricata ${cov?.saved_query?.dataflow_id ?? seriesId}: ${added} aggiunte, ${updated} aggiornate${suffix}` } }))
      await refreshIndicesState()
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      setSdmxReloadMsg(prev => ({ ...prev, [seriesId]: { status: 'error', msg } }))
    } finally {
      setSdmxReloading(prev => ({ ...prev, [seriesId]: false }))
    }
  }

  const openEditSdmx = async (seriesId: string) => {
    const qid = periodCoverage?.[seriesId]?.saved_query?.id
    if (!qid) return
    setEditSdmxSeriesId(seriesId)
    try {
      const res = await fetch(`/api/v1/indices/saved-queries/${encodeURIComponent(qid)}`)
      if (res.ok) {
        const ref = toSavedQueryRef(await res.json())
        if (ref) {
          setEditSdmxQuery(ref)
          return
        }
      }
    } catch { /* GET fallito: fallback al payload di coverage */ }
    const ref = toSavedQueryRef(periodCoverage?.[seriesId]?.saved_query)
    if (ref) {
      setEditSdmxQuery(ref)
      return
    }
    setSdmxReloadMsg(prev => ({ ...prev, [seriesId]: { status: 'error', msg: 'Query non più esistente — riesegui la ricerca da ISTAT ↗' } }))
    await fetchPeriodCoverage()
  }

  const setMode = (cpv: string, mode: 'single' | 'weighted') => {
    setMappings(prev => {
      const m = prev[cpv]
      return m ? { ...prev, [cpv]: { ...m, mode } } : prev
    })
  }

  const setManualSingle = (cpv: string, seriesId: string | null) => {
    setMappings(prev => {
      const m = prev[cpv]
      return m ? { ...prev, [cpv]: { ...m, manualSingle: seriesId } } : prev
    })
  }

  const setOverrideArt11_5 = (cpv: string, enabled: boolean) => {
    setMappings(prev => {
      const m = prev[cpv]
      if (!m) return prev
      const usableFirst = m.associations.find(a => a.series_id)?.series_id ?? null
      return {
        ...prev,
        [cpv]: {
          ...m,
          overrideArt11_5: enabled,
          manualSingle: enabled ? null : (m.table_class === 'D1' ? usableFirst : null),
        },
      }
    })
  }

  const setWeight = (cpv: string, seriesId: string, weight: number) => {
    setMappings(prev => {
      const m = prev[cpv]
      return m ? { ...prev, [cpv]: { ...m, weights: { ...m.weights, [seriesId]: weight } } } : prev
    })
  }

  const loadFamilyCandidates = async (cpv: string) => {
    try {
      const res = await fetch('/api/v1/classify/indices-for-cpv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpv_primary: cpv, contract_type: data.contract_type }),
      })
      if (!res.ok) return
      const body: unknown = await res.json()
      if (!isRecord(body)) return
      const candidates = Array.isArray(body['candidates']) ? body['candidates'] : []
      const parsed: IndexSeriesOption[] = candidates.filter(isRecord).map(c => ({
        id: String(c['id'] ?? ''),
        name: String(c['name'] ?? c['id'] ?? ''),
        frequency: typeof c['frequency'] === 'string' ? c['frequency'] : null,
      }))
      setMappings(prev => {
        const m = prev[cpv]
        return m ? { ...prev, [cpv]: { ...m, familyCandidates: parsed } } : prev
      })
    } catch {
      return
    }
  }

  // Ricerca manuale indice ISTAT per CPV di raggruppamento (CHILDREN):
  // nessun matching automatico, solo scelta utente.
  const [indexSearch, setIndexSearch] = useState<Record<string, { q: string; results: IndexSeriesOption[]; searching: boolean }>>({})
  const searchIndices = async (cpv: string) => {
    const q = (indexSearch[cpv]?.q || '').trim()
    if (!q) return
    setIndexSearch(prev => ({ ...prev, [cpv]: { q, results: prev[cpv]?.results || [], searching: true } }))
    try {
      const res = await fetch(`/api/v1/indices/search?q=${encodeURIComponent(q)}`)
      if (!res.ok) throw new Error('Errore ricerca indici')
      const body: unknown = await res.json()
      const parsed: IndexSeriesOption[] = Array.isArray(body)
        ? body.filter(isRecord).map(s => ({
            id: String(s['id'] ?? ''),
            name: String(s['name'] ?? s['id'] ?? ''),
            frequency: typeof s['frequency'] === 'string' ? s['frequency'] : null,
            ateco_label: typeof s['ateco_label'] === 'string' ? s['ateco_label'] : null,
            ecoicop_label: typeof s['ecoicop_label'] === 'string' ? s['ecoicop_label'] : null,
          })).filter(s => s.id.length > 0)
        : []
      setIndexSearch(prev => ({ ...prev, [cpv]: { q, results: parsed, searching: false } }))
    } catch {
      setIndexSearch(prev => ({ ...prev, [cpv]: { q, results: [], searching: false } }))
    }
  }

  // ----- Step 4 validation -----
  const mappingIssues = (): string[] => {
    const issues: string[] = []
    for (const sel of data.cpv_selections) {
      const m = mappings[sel.cpv_code]
      if (!m) {
        issues.push(`CPV ${sel.cpv_code}: mapping non caricato`)
        continue
      }
      if (m.overrideArt11_5) {
        if (!m.manualSingle) {
          issues.push(`CPV ${sel.cpv_code}: selezionare un indice alternativo (Art. 11, c. 5)`)
        } else if (periodCoverage && periodCoverage[m.manualSingle]?.missing) {
          issues.push(`CPV ${sel.cpv_code}: ${m.manualSingle} senza dati nei periodi richiesti (base ${data.base_period || '?'} → confronto ${data.comparison_period || '?'})`)
        }
        continue
      }
      if (m.table_class === null) {
        if (!m.manualSingle) {
          issues.push(`CPV ${sel.cpv_code}: selezionare manualmente un indice (Art. 11.4)`)
        }
        continue
      }
      if (m.associations.length === 0) {
        issues.push(`CPV ${sel.cpv_code}: nessuna associazione disponibile`)
        continue
      }
      if (m.mode === 'single') {
        if (!m.manualSingle) {
          issues.push(`CPV ${sel.cpv_code}: selezionare l'indice`)
        }
      } else {
        const weights = Object.values(m.weights)
        if (weights.length === 0) {
          issues.push(`CPV ${sel.cpv_code}: nessun indice con peso`)
          continue
        }
        const total = weights.reduce((sum, v) => sum + v, 0)
        if (Math.abs(total - 100) > 0.01) {
          issues.push(`CPV ${sel.cpv_code}: i pesi devono sommarsi a 100% (attuale: ${formatItPercent(total, { decimals: 2 })})`)
        }
      }

      // Copertura periodi: serie senza alcuna osservazione definitiva nei
      // periodi richiesti → il calcolo fallirebbe.
      if (periodCoverage) {
        if (m.mode === 'single' && m.manualSingle) {
          const cov = periodCoverage[m.manualSingle]
          if (cov && cov.missing) {
            issues.push(`CPV ${sel.cpv_code}: ${m.manualSingle} senza dati nei periodi richiesti (base ${data.base_period || '?'} → confronto ${data.comparison_period || '?'})`)
          }
        } else {
          for (const a of m.associations) {
            if (!a.series_id) continue
            const cov = periodCoverage[a.series_id]
            if (cov && cov.missing) {
              issues.push(`CPV ${sel.cpv_code}: ${a.series_id} senza dati nei periodi richiesti (base ${data.base_period || '?'} → confronto ${data.comparison_period || '?'})`)
            }
          }
        }
      }
    }
    return issues
  }

  const buildIndicesConfig = (sel: CpvSelection): IndicesConfig | null => {
    const mapping = mappings[sel.cpv_code]
    if (!mapping) return null
    if (mapping.overrideArt11_5 || mapping.table_class === null || mapping.mode === 'single') {
      return mapping.manualSingle ? { type: 'single', single_series_id: mapping.manualSingle } : null
    }
    return { type: 'composite', method: 'weighted_variations', components: { ...mapping.weights } }
  }

  // ----- Step 5: calcolo -----
  const executeCalculation = async () => {
    setLoading(true)
    setError('')
    if (!data.contract_type) {
      setLoading(false)
      setError('Seleziona il tipo di contratto al passo 1 prima di calcolare')
      return
    }

    // Conserva l'indices_config effettivamente usato per il calcolo (non quello stantio in data)
    let calcIndicesConfig: IndicesConfig | null = null
    // PPS quarterly: backend atteso Q-start, UI resta mensile — normalizza solo il payload se almeno un CPV è PPS
    const hasPpsQuarterlyForCalc = data.contract_type !== 'works' && data.cpv_selections.some(sel => {
      const m = mappings[sel.cpv_code]
      return !!m?.associations.some(a => a.index_type === 'PPS' && !!a.series_id)
    })
    const calcBasePeriod = hasPpsQuarterlyForCalc ? normalizeToQuarterStart(data.base_period) : data.base_period
    const calcComparisonPeriod = hasPpsQuarterlyForCalc ? normalizeToQuarterStart(data.comparison_period) : data.comparison_period

    try {
      if (data.contract_type === 'works') {
        // Flusso Lavori multi-SAL (Tabella B All. II.2-bis, TOL o Pre-TOL):
        // salva la configurazione base 100 al passo 5, crea/aggiorna eventuale 1ª SAL opzionale
        // e apre il Report con pannello multi-SAL.
        if (data.works_pre_tol && getPreTolEntries(data.indices_config).length > 0) {
          const preTolEntries = getPreTolEntries(data.indices_config)
          const preTolTotal = preTolEntries.reduce((s, e) => s + e.weight, 0)
          if (Math.abs(preTolTotal - 100) > 0.01) {
            throw new Error(`I pesi degli indici Pre-TOL devono sommarsi a 100% (attuale: ${formatItPercent(preTolTotal, { maxDecimals: 2 })})`)
          }
          calcIndicesConfig = buildPreTolIndicesConfig(preTolEntries)!
        } else if (data.tol_selections && data.tol_selections.length > 0) {
          const resolved = await resolveTolSeriesIds(data.tol_selections)
          if (resolved.length > 1) {
            const components: Record<string, number> = {}
            resolved.forEach(r => { components[r.seriesId] = r.weight })
            calcIndicesConfig = { type: 'composite', components }
          } else if (resolved.length === 1) {
            calcIndicesConfig = { type: 'single', single_series_id: resolved[0].seriesId }
          }
        }
        if (!calcIndicesConfig) {
          throw new Error('Impossibile determinare gli indici: nessuna classificazione lavori selezionata')
        }
        setData(prev => ({ ...prev, indices_config: calcIndicesConfig!, result: null }))

        let targetSalId: string | undefined
        if (id) {
          const saveRes = await fetch(`/api/v1/cases/${id}/wizard-v2`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              current_step: 5,
              contract_type: data.contract_type,
              is_duration_contract: data.is_duration_contract,
              instant_execution: data.instant_execution,
              stipulation_date: data.stipulation_date || null,
              award_date: data.award_date || null,
              procedure_start_date: data.procedure_start_date || null,
              execution_start_date: data.execution_start_date || null,
              contract_end_date: data.contract_end_date || null,
              duration_months: data.duration_months,
              tol_selections: data.tol_selections || [],
              works_pre_tol: !!data.works_pre_tol,
              works_calculation_method:
                data.works_pre_tol ? 'tabella_b' : (data.works_calculation_method ?? 'tabella_b'),
              tabella_c_motivation: data.tabella_c_motivation?.trim() || null,
              determina_reference: data.determina_reference?.trim() || null,
              clause_reference: data.clause_reference?.trim() || null,
              tender_docs_tabella_c_explicit: data.tender_docs_tabella_c_explicit === true,
              base_works_amount: data.base_works_amount ?? null,
              safety_costs_psc: data.safety_costs_psc ?? null,
              tender_discount_percent: data.tender_discount_percent ?? null,
              psc_allocation_method: data.psc_allocation_method ?? 'proportional',
              project_weight_basis: data.project_weight_basis ?? 'base_tender',
              allegato_i3_enabled: data.allegato_i3_enabled === true,
              allegato_i3_max_term_month:
                data.allegato_i3_enabled && data.allegato_i3_max_term_month
                  ? data.allegato_i3_max_term_month
                  : null,
              monitoring_cadence: data.monitoring_cadence ?? 'at_sal',
              pre_tol_threshold_override: data.pre_tol_threshold_override ?? null,
              pre_tol_recognition_override: data.pre_tol_recognition_override ?? null,
              cpv_code: null,
              cpv_description: null,
              cpv_selections: [],
              ateco_selections: [],
              amount: data.amount,
              base_period: data.base_period || null,
              comparison_period: null,
              indices_config: calcIndicesConfig,
              result: null,
              recurrent_enabled: false,
              recurrent_frequency: data.recurrent_frequency ?? 'annual',
              averaging_mode: 'plurimensile_mean',
              sal1_label: data.sal1_enabled ? (data.sal1_label?.trim() || null) : null,
              sal1_period_start: data.sal1_enabled ? (data.sal1_period_start || null) : null,
              sal1_period_end: data.sal1_enabled ? (data.sal1_period_end || null) : null,
              sal1_amount: data.sal1_enabled ? (data.sal1_amount ?? null) : null,
              sal1_accounting_mode: data.sal1_enabled ? (data.sal1_accounting_mode ?? 'incremental') : 'incremental',
              sal1_safety_costs_sal: data.sal1_enabled ? (data.sal1_safety_costs_sal ?? null) : null,
              sal1_cumulative_amount: data.sal1_enabled ? (data.sal1_cumulative_amount ?? null) : null,
              sal1_dl_activation_date: data.sal1_enabled ? (data.sal1_dl_activation_date || null) : null,
              sal1_tol_breakdown:
                !data.works_pre_tol &&
                data.works_calculation_method === 'tabella_c' &&
                data.sal1_enabled &&
                data.sal1_tol_breakdown
                  ? data.sal1_tol_breakdown
                  : null,
            }),
          })
          if (!saveRes.ok) {
            const errBody: unknown = await saveRes.json().catch(() => ({}))
            const detail = isRecord(errBody) && typeof errBody['detail'] === 'string'
              ? errBody['detail']
              : 'Errore salvataggio configurazione lavori'
            throw new Error(detail)
          }

          const existingRes = await fetch(`/api/v1/cases/${id}/works-sals`)
          const existingJson = existingRes.ok ? await existingRes.json() : { sals: [] }
          const existingSals: WorksSalItem[] = Array.isArray(existingJson?.sals) ? existingJson.sals : []
          const sal1Existing = existingSals.find(s => s.sequence_no === 1 && s.status !== 'void')

          if (data.sal1_enabled && data.sal1_period_start && data.sal1_period_end && (data.sal1_amount ?? 0) > 0) {
            const projTols = (data.tol_selections || []).map(t => ({
              code: t.code,
              weight_percent: t.weight,
            }))
            const salPayload: Record<string, unknown> = {
              label: (data.sal1_label || 'SAL #1').trim(),
              period_start: data.sal1_period_start,
              period_end: data.sal1_period_end,
              amount: data.sal1_amount!,
              accounting_mode: data.sal1_accounting_mode || 'incremental',
              safety_costs_sal: data.sal1_safety_costs_sal ?? null,
              dl_activation_date: data.sal1_dl_activation_date || null,
            }
            if (!data.works_pre_tol && data.works_calculation_method === 'tabella_c') {
              salPayload.tol_breakdown = syncBreakdownWithProjectTols(data.sal1_tol_breakdown, projTols)
            }
            if (!sal1Existing) {
              const createRes = await fetch(`/api/v1/cases/${id}/works-sals`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(salPayload),
              })
              if (!createRes.ok) {
                const errBody: unknown = await createRes.json().catch(() => ({}))
                const detail = isRecord(errBody) && typeof errBody['detail'] === 'string'
                  ? errBody['detail']
                  : 'Errore creazione 1ª SAL'
                throw new Error(detail)
              }
              const created = await createRes.json()
              targetSalId = created?.sal?.id
            } else if (sal1Existing.status !== 'approved') {
              const patchRes = await fetch(`/api/v1/cases/${id}/works-sals/${sal1Existing.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(salPayload),
              })
              if (!patchRes.ok) {
                const errBody: unknown = await patchRes.json().catch(() => ({}))
                const detail = isRecord(errBody) && typeof errBody['detail'] === 'string'
                  ? errBody['detail']
                  : 'Errore aggiornamento 1ª SAL'
                throw new Error(detail)
              }
              targetSalId = sal1Existing.id
            } else {
              targetSalId = sal1Existing.id
            }
          }

          if (existingSals.some(s => s.status === 'planned' || s.status === 'waiting_data' || s.status === 'calculated')) {
            await fetch(`/api/v1/cases/${id}/works-sals/recalculate-all`, { method: 'POST' })
          }

          await loadWorksSals(targetSalId)
        }
        skipNextStep5WorksFetchRef.current = true
        setCurrentStep(5)
        return
      }

      let response: Response
      if (data.cpv_selections.length > 0) {
        const issues = mappingIssues()
        if (issues.length > 0) {
          throw new Error(issues.join('\n'))
        }
        if (data.cpv_selections.length === 1) {
          const sel = data.cpv_selections[0]
          const indicesConfig = buildIndicesConfig(sel)
          if (!indicesConfig) throw new Error('Impossibile determinare gli indici ISTAT per il CPV selezionato')
          calcIndicesConfig = indicesConfig
          response = await fetch('/api/v1/calculation/v2/calculate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contract_type: data.contract_type,
              amount: data.amount,
              base_period: calcBasePeriod,
              comparison_period: calcComparisonPeriod,
              indices_config: indicesConfig,
              averaging_mode: 'point',
            }),
          })
        } else {
          // Multi-CPV (Art. 13): componente per CPV con importo ripartito dai pesi
          const components: Array<{ amount: number; indices_config: IndicesConfig; description: string }> = []
          for (const sel of data.cpv_selections) {
            const indicesConfig = buildIndicesConfig(sel)
            if (!indicesConfig) throw new Error(`Impossibile determinare gli indici per ${sel.cpv_code}`)
            const weight = sel.weight ?? 100 / data.cpv_selections.length
            components.push({
              amount: data.amount * (weight / 100),
              indices_config: indicesConfig,
              description: sel.description || sel.cpv_code,
            })
          }
          // Per persistenza wizard, salva il primo componente come rappresentativo (wizard state è single)
          calcIndicesConfig = components[0]?.indices_config ?? null
          response = await fetch('/api/v1/calculation/v2/calculate/multi-component', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contract_type: data.contract_type,
              base_period: calcBasePeriod,
              comparison_period: calcComparisonPeriod,
              components,
              averaging_mode: 'point',
              apply_only_exceeding_components: data.apply_only_exceeding_components === true,
            }),
          })
        }
      } else {
        throw new Error('Impossibile determinare gli indici: nessuna classificazione selezionata')
      }

      if (!response.ok) {
        const body: unknown = await response.json()
        const rawDetail: unknown = isRecord(body) ? body['detail'] : undefined
        const detail = typeof rawDetail === 'string' ? rawDetail
          : Array.isArray(rawDetail)
            ? rawDetail.map(d => isRecord(d) && typeof d['msg'] === 'string' ? String(d['msg']) : JSON.stringify(d)).join('\n')
            : 'Errore calcolo'
        throw new Error(detail)
      }

      const result = await response.json()
      // Deriva l'elenco delle serie per il piano ricorrente (dal config calcolato)
      const planSeriesList: Array<{ series_id: string; weight: number }> = []
      try {
        if (calcIndicesConfig?.type === 'single' && calcIndicesConfig.single_series_id) {
          planSeriesList.push({ series_id: calcIndicesConfig.single_series_id, weight: 100 })
        } else if (calcIndicesConfig?.type === 'composite' && calcIndicesConfig.components) {
          for (const [sid, w] of Object.entries(calcIndicesConfig.components)) planSeriesList.push({ series_id: sid, weight: Number(w) || 0 })
        }
      } catch { /* ignore */ }
      setDataField('result', isRecord(result) ? result as unknown as CalcResultLike : { is_multi_component: true })
      // Aggiorna anche indices_config nello stato locale per evitare staleness al prossimo giro
      if (calcIndicesConfig) {
        setData(prev => ({ ...prev, indices_config: calcIndicesConfig!, result: isRecord(result) ? result as unknown as CalcResultLike : { is_multi_component: true } }))
      }

      // Persistenza (usa l'indices_config effettivamente calcolato, non quello stantio)
      if (id) {
        await fetch(`/api/v1/cases/${id}/wizard-v2`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            current_step: 5,
            contract_type: data.contract_type,
            is_duration_contract: data.is_duration_contract,
            instant_execution: data.instant_execution,
            stipulation_date: data.stipulation_date || null,
            award_date: data.award_date || null,
            procedure_start_date: data.procedure_start_date || null,
            execution_start_date: data.execution_start_date || null,
            contract_end_date: data.contract_end_date || null,
            duration_months: data.duration_months,
            tol_selections: data.tol_selections || [],
            works_pre_tol: !!data.works_pre_tol,
            pre_tol_threshold_override: data.pre_tol_threshold_override ?? null,
            pre_tol_recognition_override: data.pre_tol_recognition_override ?? null,
            cpv_code: data.cpv_selections[0]?.cpv_code || null,
            cpv_description: data.cpv_selections[0]?.description || null,
            cpv_selections: data.cpv_selections,
            cpv_override_reasons: data.cpv_override_reasons || null,
            ateco_selections: data.ateco_selections,
            amount: data.amount,
            base_period: data.base_period || null,
            comparison_period: data.comparison_period || null,
            indices_config: calcIndicesConfig,
            result,
            recurrent_enabled: data.recurrent_enabled ?? false,
            recurrent_frequency: data.recurrent_frequency ?? 'annual',
            averaging_mode: 'point',
            apply_only_exceeding_components: data.apply_only_exceeding_components === true,
          })
        })
      }
      // Materializza il piano ricorrente se attivato
      if (id && (data.recurrent_enabled === true) && planSeriesList.length > 0) {
        try {
          const anchor = (data.base_period || '').slice(0, 7) + '-01'
          const freq = data.recurrent_frequency || 'annual'
          const stepMonths = freq === 'monthly' ? 1 : freq === 'quarterly' ? 3 : freq === 'semiannual' ? 6 : 12
          // primo periodo di confronto
          const d = new Date(anchor)
          d.setMonth(d.getMonth() + stepMonths)
          const firstCmp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
          await fetch(`/api/v1/cases/${id}/revision-plan`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              frequency: freq,
              anchor_period: anchor,
              first_comparison_period: firstCmp,
              amount_policy: 'period',
              auto_generate: true,
              lead_days: 0,
              status: 'draft',
              series: planSeriesList.map(s => ({ series_id: s.series_id, weight: s.weight })),
            }),
          })
          // tenta attivazione (può fallire per readiness: resto in bozza)
          try {
            await fetch(`/api/v1/cases/${id}/revision-plan/activate`, { method: 'POST' })
          } catch { /* ignore */ }
        } catch (e) {
          console.warn('Salvataggio piano ricorrente fallito', e)
        }
      }
      // Salva anche su RevisionResult per report stabile dopo reopen (wizard state da solo non basta)
      if (id) {
        try {
          await fetch(`/api/v1/report/v2/cases/${id}/calculation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(result),
          })
        } catch (e) {
          console.warn('Salvataggio report fallito', e)
        }
      }
      // Carica il report completo (result esplicito: evita closure stantia)
      await loadReport(result)

      setCurrentStep(5)

    } catch (err) {
      setError(err instanceof Error ? err.message : typeof err === 'string' ? err : 'Errore durante il calcolo')
    } finally {
      setLoading(false)
    }
  }

  const loadCycles = async () => {
    if (!id) return
    try {
      const pr = await fetch(`/api/v1/cases/${id}/revision-plan`)
      const pj = await pr.json()
      setPlanData(pj.plan || null)
      const cr = await fetch(`/api/v1/cases/${id}/cycles`)
      const cj = await cr.json()
      const list = cj.cycles || []
      setCycles(list)
      if (list.length > 0 && !selectedCycleId) {
        const firstOpen = list.find((c: any) => c.status !== 'approved') || list[0]
        setSelectedCycleId(firstOpen.id)
        setCycleAmount(firstOpen.amount != null && firstOpen.amount > 0 ? firstOpen.amount : (dataRef.current.amount || 0))
      }
    } catch (e) {
      console.warn('Caricamento cicli fallito', e)
    }
  }

  const loadWorksSals = async (preferredSalId?: string) => {
    if (!id) return
    try {
      const res = await fetch(`/api/v1/cases/${id}/works-sals`)
      if (!res.ok) return
      const json = await res.json()
      const list: WorksSalItem[] = Array.isArray(json?.sals) ? json.sals : []
      setWorksSals(list)
      setWorksSalSummary(json?.summary || null)
      const desired = preferredSalId || selectedSalId
      const validDesired = desired && list.some(s => s.id === desired) ? desired : ''
      const fallback =
        list.find(s => s.status !== 'void' && (s.status === 'calculated' || s.status === 'approved'))?.id
        || list.find(s => s.status !== 'void')?.id
        || list[0]?.id
        || ''
      const activeId = validDesired || fallback
      setSelectedSalId(activeId)
      await loadReport(undefined, activeId || undefined)
    } catch (e) {
      console.warn('Caricamento SAL lavori fallito', e)
    }
  }

  const loadReport = async (calcResult?: unknown, salIdOverride?: string) => {
    if (!id) return
    const d = dataRef.current
    try {
      const effSalId = salIdOverride ?? (d.contract_type === 'works' ? selectedSalId : '')
      const url = effSalId
        ? `/api/v1/report/v2/cases/${id}?sal_id=${encodeURIComponent(effSalId)}`
        : `/api/v1/report/v2/cases/${id}`
      const response = await fetch(url)
      if (!response.ok) throw new Error('Errore caricamento report')
      const body: unknown = await response.json()
      // Il backend genera il report: forma nota, cast al tipo del componente.
      if (!isRecord(body) || !Array.isArray(body['sections'])) {
        setReportData(body as unknown as ReportViewProps)  // forma nota dal backend
        return
      }
      const report = body as unknown as ReportViewProps  // forma nota dal backend
      const isWorksSalReport =
        d.contract_type === 'works'
        || report.sections.some(sec => isRecord(sec.data) && (sec.data['works_sal_mode'] === true || sec.data['legacy_works_single_result'] === true))
      if (isWorksSalReport) {
        setReportData(report)
        return
      }
      const effectiveRaw = isRecord(calcResult) ? calcResult as unknown as CalcResultLike : (d.result as unknown as CalcResultLike | null)
      // Normalizza multi-componente (overall_*) come fa il backend per RevisionResult
      let effective: any = effectiveRaw
      if (effectiveRaw && (effectiveRaw as any).is_multi_component) {
        const anyEff: any = effectiveRaw
        effective = {
          ...anyEff,
          variation_percent: anyEff.variation_percent ?? anyEff.overall_variation_percent,
          revision_amount: anyEff.revision_amount ?? anyEff.overall_revision_amount,
          // threshold_exceeded già presente nel multi, ma fallback se manca
          threshold_exceeded: anyEff.threshold_exceeded ?? (anyEff.overall_variation_percent != null && anyEff.threshold_percent != null ? Math.abs(anyEff.overall_variation_percent) > Math.abs(anyEff.threshold_percent) : null),
          steps: anyEff.steps ?? anyEff.overall_steps ?? [],
        }
      }
      const sections = report.sections.map(sec => {
        const title = sec.title || ''
        const secData = sec.data && typeof sec.data === 'object' ? sec.data : {}
        if (title === 'Importi e Date') {
          return { ...sec, data: { ...secData, contract_amount: d.amount, revisable_amount: d.amount, base_period: d.base_period, comparison_period: d.comparison_period } }
        }
        if (title === 'Indici ISTAT' && effective) {
          return (() => {
            const step1 = (effective.steps ?? []).find((s: any) => s.step === 1)
            const d1 = step1?.details
            return { ...sec, data: { ...secData, synthetic_index_base: (effective as any).base_value, synthetic_index_comparison: (effective as any).comparison_value, components: (effective as any).weighted_component_variations ?? null, component_details: d1 ? d1['component_details'] ?? null : null, calc_formula: d1 ? d1['formula'] ?? null : null, calc_math: d1 ? d1['calculation'] ?? null : null, averaging_mode: (effective as any).averaging_mode ?? (secData as any).averaging_mode ?? null, plurimensile_detail: (effective as any).plurimensile_detail ?? (secData as any).plurimensile_detail ?? null } }
          })()
        }
        if (title === 'Risultato Calcolo' && effective) {
          const vp = (effective as any).variation_percent
          // Se il risultato effettivo non ha variazione (es. calcolo non eseguito), non sovrascrivere il dato backend (che potrebbe già contenere il risultato persistito)
          if (vp == null && (effective as any).overall_variation_percent == null) {
            // prova a mantenere il dato backend se già presente, altrimenti mostra comunque il dato effettivo (che sarà null e triggera il blu, ma è corretto)
            const hasBackendVariation = (secData as any).variation_percent != null
            if (hasBackendVariation) return sec
          }
          return { ...sec, data: { ...secData, variation_percent: (effective as any).variation_percent, threshold_exceeded: (effective as any).threshold_exceeded, threshold_percent: (effective as any).threshold_percent ?? (secData as any).threshold_percent ?? null, excess_percent: (effective as any).excess_percent ?? (secData as any).excess_percent ?? null, recognition_percent: (effective as any).recognition_percent ?? (secData as any).recognition_percent ?? null, revision_amount: (effective as any).revision_amount, revision_type: (effective as any).revision_type, formula_steps: (effective as any).steps || [], components: normalizeReportComponents((effective as any).components) ?? (secData as any).components ?? null, averaging_mode: (effective as any).averaging_mode ?? (secData as any).averaging_mode ?? null, plurimensile_detail: (effective as any).plurimensile_detail ?? (secData as any).plurimensile_detail ?? null } }
        }
        return sec
      })
      setReportData({ ...report, sections })
    } catch (err) {
      console.error('Errore caricamento report:', err)
    }
  }

  const canProceed = () => {
    switch (currentStep) {
      case 1:
        return data.contract_type !== ''
      case 2:
        if (data.contract_type === 'works') {
          if (data.works_pre_tol) {
            const entries = getPreTolEntries(data.indices_config)
            if (entries.length === 0) return false
            const total = entries.reduce((sum, e) => sum + e.weight, 0)
            return Math.abs(total - 100) < 0.01
          }
          const sels = data.tol_selections ?? []
          if (sels.length === 0) return false
          const total = sels.reduce((sum, s) => sum + (s.weight ?? 0), 0)
          if (Math.abs(total - 100) >= 0.01) return false
          if (data.works_calculation_method === 'tabella_c') {
            if (sels.some(s => (s.weight ?? 0) <= 0)) return false
          }
          return true
        }
        return data.cpv_selections.length > 0
      case 3:
        if (data.contract_type === 'works') {
          if (!(data.amount > 0 && data.base_period !== '')) return false
          if (data.allegato_i3_enabled && !data.allegato_i3_max_term_month) return false
          if (data.sal1_enabled) {
            const basicOk = (
              (data.sal1_amount ?? 0) > 0
              && Boolean(data.sal1_period_start)
              && Boolean(data.sal1_period_end)
              && (data.sal1_period_start as string) <= (data.sal1_period_end as string)
            )
            if (!basicOk) return false
            if (!data.works_pre_tol && data.works_calculation_method === 'tabella_c') {
              const projTols = (data.tol_selections || []).map(t => ({
                code: t.code,
                weight_percent: t.weight,
              }))
              return isTolBreakdownValid(data.sal1_tol_breakdown, projTols)
            }
            return true
          }
          return true
        }
        return data.amount > 0 && data.base_period !== '' && data.comparison_period !== ''
          && data.base_period <= data.comparison_period
      case 4:
        if (data.contract_type === 'works') {
          if (data.works_pre_tol) {
            const entries = getPreTolEntries(data.indices_config)
            if (entries.length === 0) return false
            const total = entries.reduce((sum, e) => sum + e.weight, 0)
            return Math.abs(total - 100) < 0.01
          }
          const sels = data.tol_selections ?? []
          if (sels.length === 0) return false
          const total = sels.reduce((sum, s) => sum + (s.weight ?? 0), 0)
          if (Math.abs(total - 100) >= 0.01) return false
          if (data.works_calculation_method === 'tabella_c') {
            if (sels.some(s => (s.weight ?? 0) <= 0)) return false
          }
          return true
        }
        return data.contract_type !== '' && data.cpv_selections.length > 0 && !mappingLoading && mappingIssues().length === 0
      default:
        return true
    }
  }

  const handleNext = async () => {
    if (currentStep < 4) {
      const ok = await saveWizardState(currentStep + 1)
      if (!ok) return
      setCurrentStep(prev => Math.min(prev + 1, totalSteps))
    } else if (currentStep === 4) {
      await executeCalculation()
    }
  }

  const handleBack = () => {
    if (currentStep > 1) setCurrentStep(prev => Math.max(prev - 1, 1))
  }

  // ---- Render helper step 4 ----
  const coverageNote = (seriesId: string | null) => {
    if (coverageLoading) return null
    const cov = seriesId ? periodCoverage?.[seriesId] : undefined
    if (!cov) return null
    const reloadMsg = seriesId ? sdmxReloadMsg[seriesId] : undefined
    const reloading = seriesId ? !!sdmxReloading[seriesId] : false
    if (cov.missing) {
      return (
        <span style={{ color: 'var(--color-text-error)', display: 'block', fontSize: 12, marginTop: 6, lineHeight: 1.5 }}>
          <span>
            {data.contract_type === 'works'
              ? 'Nessun dato definitivo nei periodi richiesti per questa serie: potrai comunque aprire il Report e registrare/ricalcolare le SAL dopo aver aggiornato i dati.'
              : 'Nessun dato definitivo nei periodi richiesti: il calcolo fallirebbe per questa serie.'}
          </span>
          {cov.saved_query ? (
            <>
              <button
                type="button"
                onClick={() => seriesId && handleReloadSdmx(seriesId)}
                disabled={reloading}
                title={`Riscarica ${cov.saved_query.dataflow_id} — end:${cov.saved_query.end_period_strategy} start:${cov.saved_query.start_period_strategy}`}
                style={{
                  marginLeft: 8,
                  padding: '4px 10px',
                  borderRadius: 8,
                  fontSize: 12,
                  lineHeight: 1,
                  border: '1px solid var(--color-border)',
                  background: 'var(--color-bg-card)',
                  color: 'var(--color-text-secondary)',
                  cursor: reloading ? 'not-allowed' : 'pointer',
                  opacity: reloading ? 0.6 : 1,
                  verticalAlign: 'middle',
                }}
              >
                {reloading ? 'Ricarica…' : '⟳ Ricarica dati'}
              </button>
              <button
                type="button"
                onClick={() => seriesId && openEditSdmx(seriesId)}
                disabled={reloading}
                title="Modifica query SDMX (URL e strategie date)"
                style={{
                  marginLeft: 8,
                  padding: '4px 10px',
                  borderRadius: 8,
                  fontSize: 12,
                  lineHeight: 1,
                  border: '1px solid var(--color-border)',
                  background: 'var(--color-bg-card)',
                  color: 'var(--color-text-secondary)',
                  cursor: reloading ? 'not-allowed' : 'pointer',
                  opacity: reloading ? 0.6 : 1,
                  verticalAlign: 'middle',
                }}
              >
                ✎
              </button>
            </>
          ) : (
            <span style={{ display: 'block', marginTop: 4, color: 'var(--color-text-muted)', fontSize: 11.5 }}>
              Nessuna query SDMX registrata per questa serie. Consulta ISTAT EsploraDati per configurare la query, poi usa "Aggiorna indici".
            </span>
          )}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: cov.saved_query ? 0 : 6, marginLeft: cov.saved_query ? 8 : 0 }}>
            <button
              type="button"
              onClick={() => seriesId && openIstatCatalog(seriesId)}
              title="Apri la scheda dell'indice nel Catalogo ISTAT per consultare i dati ed accedere a EsploraDati"
              style={{
                padding: '4px 10px',
                borderRadius: 8,
                fontSize: 12,
                lineHeight: 1,
                border: '1px solid var(--color-border)',
                background: 'var(--color-bg-card)',
                color: 'var(--color-text-primary)',
                cursor: 'pointer',
                verticalAlign: 'middle',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <span>Scheda Indice ISTAT</span>
              <span aria-hidden style={{ fontSize: 11 }}>↗</span>
            </button>
            <button
              type="button"
              onClick={() => void refreshIndicesState()}
              disabled={indicesRefreshing}
              title="Verifica se sono state importate nuove osservazioni per questo indice"
              style={{
                padding: '4px 10px',
                borderRadius: 8,
                fontSize: 12,
                lineHeight: 1,
                border: '1px solid var(--color-border)',
                background: 'var(--color-bg-card)',
                color: 'var(--color-text-secondary)',
                cursor: indicesRefreshing ? 'not-allowed' : 'pointer',
                opacity: indicesRefreshing ? 0.6 : 1,
                verticalAlign: 'middle',
              }}
            >
              {indicesRefreshing ? 'Verifica…' : '⟳ Verifica dati'}
            </button>
          </span>
          {reloadMsg && (
            <span style={{ display: 'block', marginTop: 4, color: reloadMsg.status === 'done' ? 'var(--color-text-success)' : 'var(--color-text-error)', fontSize: 11, lineHeight: 1.4 }}>
              {reloadMsg.msg}
            </span>
          )}
        </span>
      )
    }
    const notes: string[] = []
    if (!cov.base.exact) {
      notes.push(`periodo base ${cov.base.requested}: non registrato${cov.base.missing_months?.length ? ` (${fmtCovMonths(cov.base.missing_months)})` : ''} — usata osservazione ${cov.base.used}`)
    }
    if (cov.sal_window) {
      if (!cov.sal_window.satisfied) {
        const miss = cov.sal_window.missing_periods.length > 0
          ? `; mancanti: ${cov.sal_window.missing_periods.join(', ')}`
          : ''
        notes.push(
          `finestra 1ª SAL (${cov.sal_window.requested_start.slice(0, 7)} → ${cov.sal_window.requested_end.slice(0, 7)}): ${cov.sal_window.present_count}/${cov.sal_window.expected_count} mesi definitivi disponibili${miss}`,
        )
      }
    } else if (!cov.comparison.exact) {
      notes.push(`periodo confronto ${cov.comparison.requested}: non registrato${cov.comparison.missing_months?.length ? ` (${fmtCovMonths(cov.comparison.missing_months)})` : ''} — usata osservazione ${cov.comparison.used}`)
    }
    if (notes.length === 0) {
      return (
        <span style={{ color: 'var(--color-text-success)', display: 'block', fontSize: 12, marginTop: 2 }}>
          {data.contract_type === 'works'
            ? (cov.sal_window
                ? 'Base 100 e finestra 1ª SAL soddisfatti (osservazioni definitive).'
                : 'Mese di aggiudicazione (Base 100) disponibile con osservazione definitiva.')
            : 'Periodi richiesti soddisfatti (osservazioni definitive).'}
        </span>
      )
    }
    return (
      <span style={{ color: 'var(--color-text-warning)', display: 'block', fontSize: 12, marginTop: 6, lineHeight: 1.5 }}>
        <span>I periodi richiesti non esistono in questa serie: {notes.join(' · ')}.</span>
        {cov.saved_query ? (
          <>
            <button
              type="button"
              onClick={() => seriesId && handleReloadSdmx(seriesId)}
              disabled={reloading}
              title={`Riscarica ${cov.saved_query.dataflow_id} — end:${cov.saved_query.end_period_strategy} start:${cov.saved_query.start_period_strategy}`}
              style={{
                marginLeft: 8,
                padding: '4px 10px',
                borderRadius: 8,
                fontSize: 12,
                lineHeight: 1,
                border: '1px solid var(--color-border)',
                background: 'var(--color-bg-card)',
                color: 'var(--color-text-secondary)',
                cursor: reloading ? 'not-allowed' : 'pointer',
                opacity: reloading ? 0.6 : 1,
                verticalAlign: 'middle',
              }}
            >
              {reloading ? 'Ricarica…' : '⟳ Ricarica dati'}
            </button>
            <button
              type="button"
              onClick={() => seriesId && openEditSdmx(seriesId)}
              disabled={reloading}
              title="Modifica query SDMX (URL e strategie date)"
              style={{
                marginLeft: 8,
                padding: '4px 10px',
                borderRadius: 8,
                fontSize: 12,
                lineHeight: 1,
                border: '1px solid var(--color-border)',
                background: 'var(--color-bg-card)',
                color: 'var(--color-text-secondary)',
                cursor: reloading ? 'not-allowed' : 'pointer',
                opacity: reloading ? 0.6 : 1,
                verticalAlign: 'middle',
              }}
            >
              ✎
            </button>
          </>
        ) : (
          <span style={{ display: 'block', marginTop: 4, color: 'var(--color-text-muted)', fontSize: 11.5 }}>
            Nessuna query SDMX registrata per questa serie. Consulta ISTAT EsploraDati per configurare la query, poi usa "Aggiorna indici".
          </span>
        )}
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: cov.saved_query ? 0 : 6, marginLeft: cov.saved_query ? 8 : 0 }}>
          <button
            type="button"
            onClick={() => seriesId && openIstatCatalog(seriesId)}
            title="Apri la scheda dell'indice nel Catalogo ISTAT per consultare i dati ed accedere a EsploraDati"
            style={{
              padding: '4px 10px',
              borderRadius: 8,
              fontSize: 12,
              lineHeight: 1,
              border: '1px solid var(--color-border)',
              background: 'var(--color-bg-card)',
              color: 'var(--color-text-primary)',
              cursor: 'pointer',
              verticalAlign: 'middle',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <span>Scheda Indice ISTAT</span>
            <span aria-hidden style={{ fontSize: 11 }}>↗</span>
          </button>
          <button
            type="button"
            onClick={() => void refreshIndicesState()}
            disabled={indicesRefreshing}
            title="Verifica se sono state importate nuove osservazioni per questo indice"
            style={{
              padding: '4px 10px',
              borderRadius: 8,
              fontSize: 12,
              lineHeight: 1,
              border: '1px solid var(--color-border)',
              background: 'var(--color-bg-card)',
              color: 'var(--color-text-secondary)',
              cursor: indicesRefreshing ? 'not-allowed' : 'pointer',
              opacity: indicesRefreshing ? 0.6 : 1,
              verticalAlign: 'middle',
            }}
          >
            {indicesRefreshing ? 'Verifica…' : '⟳ Verifica dati'}
          </button>
        </span>
        {reloadMsg && (
          <span style={{ display: 'block', marginTop: 4, color: reloadMsg.status === 'done' ? 'var(--color-text-success)' : 'var(--color-text-error)', fontSize: 11, lineHeight: 1.4 }}>
            {reloadMsg.msg}
          </span>
        )}
      </span>
    )
  }

  const renderWeights = (mapping: CpvMapping, sel: CpvSelection) => {
    const usable = mapping.associations.filter(a => a.series_id)
    const weights = Object.values(mapping.weights)
    const total = weights.reduce((sum, v) => sum + v, 0)
    return (
      <div>
        {sel.cpv_code === data.cpv_selections[0]?.cpv_code && data.ateco_selections.length > 0 && (
          <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 }}>
            Pesi precompilati dai codici ATECO (Art. 11.3, Tabella D punto 7).
          </div>
        )}
        {usable.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--color-text-warning)' }}>
            Nessun indice ISTAT disponibile per questa associazione.
          </div>
        )}
        {usable.map((a, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: 13 }}>
            <span style={{ flex: 1 }}>
              <strong>{a.index_type}</strong> [{a.ateco_code}] {a.description}
              {a.series_name && a.series_name !== a.description && (
                <span style={{ display: 'block', fontWeight: 400, fontSize: 12 }}>{a.series_name}</span>
              )}
              {a.ecoicop_label && (
                <span style={{ display: 'block', color: 'var(--color-text-muted)', fontStyle: 'italic', fontSize: 12 }}>{a.ecoicop_label}</span>
              )}
              {!a.available && <span style={{ color: 'var(--color-text-warning)', marginLeft: 6 }}>— dati non disponibili</span>}
              {coverageNote(a.series_id)}
            </span>
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={mapping.weights[a.series_id as string] ?? ''}
              onChange={e => setWeight(sel.cpv_code, a.series_id as string, parseFloat(e.target.value) || 0)}
              style={{
                width: 70, padding: '4px 6px', borderRadius: 4, fontSize: 13, textAlign: 'right',
                border: '1px solid var(--color-border)', background: 'var(--color-bg-input)',
                color: 'var(--color-text-primary)', fontFamily: 'monospace',
              }}
            />
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>%</span>
          </div>
        ))}
        <div style={{ fontSize: 12, marginTop: 4, color: Math.abs(total - 100) <= 0.01 ? 'var(--color-text-success)' : 'var(--color-text-warning)' }}>
          Totale pesi: {formatItPercent(total, { decimals: 2 })} {Math.abs(total - 100) <= 0.01 ? '✓' : '(deve essere 100%)'}
        </div>
      </div>
    )
  }

  const renderManualCatalogSearch = (cpvCode: string, mapping: CpvMapping) => {
    const s = indexSearch[cpvCode]
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            value={s?.q || ''}
            onChange={e => {
              const q = e.target.value
              setIndexSearch(prev => ({ ...prev, [cpvCode]: { q, results: prev[cpvCode]?.results || [], searching: false } }))
            }}
            onKeyDown={e => { if (e.key === 'Enter') void searchIndices(cpvCode) }}
            placeholder="Cerca indice ISTAT nel catalogo (es. alimentari, pulizie, 0111)…"
            style={{
              flex: 1, minWidth: 0, padding: '8px 12px', borderRadius: 6,
              border: '1px solid var(--color-border)', background: 'var(--color-bg-input)',
              color: 'var(--color-text-primary)', fontSize: 13,
            }}
          />
          <button
            type="button"
            onClick={() => void searchIndices(cpvCode)}
            style={{
              padding: '6px 12px', borderRadius: 6, border: '1px solid var(--color-border)',
              background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 13, whiteSpace: 'nowrap',
            }}
          >
            Cerca
          </button>
        </div>
        {s?.searching && (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Ricerca indici…</div>
        )}
        {s && !s.searching && s.q.trim() !== '' && s.results.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Nessun indice trovato: provare un altro termine.</div>
        )}
        {s && s.results.length > 0 && (
          <select
            value={mapping.manualSingle || ''}
            onChange={e => setManualSingle(cpvCode, e.target.value || null)}
            style={{
              width: '100%', padding: '8px 12px', borderRadius: 6,
              border: '1px solid var(--color-border)', background: 'var(--color-bg-input)',
              color: 'var(--color-text-primary)', fontSize: 13,
            }}
          >
            <option value="">— Seleziona indice —</option>
            {s.results.map(r => (
              <option key={r.id} value={r.id}>{r.ecoicop_label ? `${r.name || r.id} — ${r.ecoicop_label}` : (r.ateco_label ? `${r.name || r.id} — ${r.ateco_label}` : (r.name || r.id))}</option>
            ))}
          </select>
        )}
        {mapping.manualSingle && coverageNote(mapping.manualSingle)}
      </div>
    )
  }

  const renderMappingForCpv = (sel: CpvSelection) => {
    const mapping = mappings[sel.cpv_code]
    if (mappingLoading && !mapping) {
      return <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Caricamento mapping Tabella D…</div>
    }
    if (!mapping) {
      return <div style={{ fontSize: 13, color: 'var(--color-text-error)' }}>Mapping non disponibile</div>
    }

    if (mapping.childrenOnly) {
      return (
        <div>
          <div style={{
            padding: '10px 12px', background: 'var(--color-bg-warning)',
            color: 'var(--color-text-warning)', borderRadius: 8, fontSize: 13, marginBottom: 10,
          }}>
            CPV di raggruppamento Tabella D ("Si vedano CPV di maggior dettaglio"): nessun indice automatico. Indicare un CPV di maggior dettaglio, oppure cercare e scegliere manualmente l&apos;indice.
          </div>
          {renderManualCatalogSearch(sel.cpv_code, mapping)}
        </div>
      )
    }

    if (mapping.table_class === null) {
      return (
        <div>
          <div style={{
            padding: '10px 12px', background: 'var(--color-bg-warning)',
            color: 'var(--color-text-warning)', borderRadius: 8, fontSize: 13, marginBottom: 10,
          }}>
            Il CPV non è elencato in Tabella D: selezione manuale dell&apos;indice (Art. 11, c. 4, Allegato II.2-bis).
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <button
                type="button"
                onClick={() => loadFamilyCandidates(sel.cpv_code)}
                style={{
                  padding: '6px 12px', borderRadius: 6, border: '1px solid var(--color-border)',
                  background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 13, marginBottom: 8,
                }}
              >
                Carica indici suggeriti
              </button>
              {mapping.familyCandidates.length > 0 && (
                <select
                  value={mapping.manualSingle || ''}
                  onChange={e => setManualSingle(sel.cpv_code, e.target.value || null)}
                  style={{
                    width: '100%', padding: '8px 12px', borderRadius: 6,
                    border: '1px solid var(--color-border)', background: 'var(--color-bg-input)',
                    color: 'var(--color-text-primary)', fontSize: 13,
                  }}
                >
                  <option value="">— Seleziona indice —</option>
                  {mapping.familyCandidates.map(opt => (
                    <option key={opt.id} value={opt.id}>{opt.name || opt.id}</option>
                  ))}
                </select>
              )}
            </div>
            <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Oppure cerca direttamente nel catalogo ISTAT:</div>
            {renderManualCatalogSearch(sel.cpv_code, mapping)}
          </div>
        </div>
      )
    }

    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{
              padding: '2px 10px', borderRadius: 12, fontSize: 12, fontWeight: 700,
              background: 'var(--color-primary)', color: 'var(--color-primary-text)',
            }}>
              Tabella {mapping.table_class}
            </span>
            {mapping.resolved_cpv_code && mapping.resolved_cpv_code !== sel.cpv_code && (
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                risolto da {mapping.resolved_cpv_code} (Art. 11.2d)
              </span>
            )}
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--color-text-muted)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={!!mapping.overrideArt11_5}
              onChange={e => setOverrideArt11_5(sel.cpv_code, e.target.checked)}
            />
            Deroga motivata (Art. 11, c. 5)
          </label>
        </div>

        {mapping.overrideArt11_5 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px', borderRadius: 8, background: 'var(--color-bg-muted)', border: '1px solid var(--color-border-light)' }}>
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
              <strong>Art. 11, c. 5:</strong> usa un indice ISTAT diverso da quello di Tabella D se previsto e motivato nei documenti iniziali di gara.
            </div>
            {renderManualCatalogSearch(sel.cpv_code, mapping)}
            <input
              type="text"
              value={data.cpv_override_reasons?.[sel.cpv_code] || ''}
              onChange={e => setData(prev => ({
                ...prev,
                cpv_override_reasons: { ...(prev.cpv_override_reasons || {}), [sel.cpv_code]: e.target.value },
              }))}
              placeholder="Motivazione adozione indice alternativo nei documenti di gara (opzionale)"
              style={{
                width: '100%', padding: '7px 10px', borderRadius: 6, fontSize: 12.5,
                border: '1px solid var(--color-border)', background: 'var(--color-bg-input)',
                color: 'var(--color-text-primary)', boxSizing: 'border-box',
              }}
            />
          </div>
        ) : (
          <>
            {mapping.table_class === 'D1' && mapping.associations.map((a, i) => (
              <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, padding: '4px 0' }}>
                <input
                  type="radio"
                  name={`cpv-single-${sel.cpv_code}`}
                  checked={mapping.manualSingle === a.series_id}
                  onChange={() => setManualSingle(sel.cpv_code, a.series_id)}
                />
                <span>
                  <strong>{a.index_type}</strong> [{a.ateco_code}] {a.description}
                  {a.series_id && <span style={{ color: 'var(--color-text-muted)', marginLeft: 6 }}>({a.series_id})</span>}
                  {!a.available && <span style={{ color: 'var(--color-text-warning)', marginLeft: 6 }}>— dati non disponibili</span>}
                  {coverageNote(a.series_id)}
                </span>
              </label>
            ))}

            {mapping.table_class === 'D2' && (
              <div>
                <div style={{ display: 'flex', gap: 16, marginBottom: 8, fontSize: 13 }}>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="radio" checked={mapping.mode === 'single'} onChange={() => setMode(sel.cpv_code, 'single')} />
                    Indice singolo
                  </label>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="radio" checked={mapping.mode === 'weighted'} onChange={() => setMode(sel.cpv_code, 'weighted')} />
                    Ponderazione
                  </label>
                </div>
                {mapping.mode === 'single' ? (
                  <select
                    value={mapping.manualSingle || ''}
                    onChange={e => setManualSingle(sel.cpv_code, e.target.value || null)}
                    style={{
                      width: '100%', padding: '8px 12px', borderRadius: 6,
                      border: '1px solid var(--color-border)', background: 'var(--color-bg-input)',
                      color: 'var(--color-text-primary)', fontSize: 13,
                    }}
                  >
                    <option value="">— Seleziona indice —</option>
                    {mapping.associations.filter(a => a.series_id).map((a, i) => (
                      <option key={i} value={a.series_id as string}>{a.index_type} [{a.ateco_code}] {a.description}</option>
                    ))}
                  </select>
                ) : renderWeights(mapping, sel)}
                {mapping.mode === 'single' && coverageNote(mapping.manualSingle)}
              </div>
            )}

            {mapping.table_class === 'D3' && renderWeights(mapping, sel)}
          </>
        )}
      </div>
    )
  }

  const renderStep = () => {
    switch (currentStep) {
      case 1:
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '5px 10px',
                  borderRadius: 999,
                  background: 'var(--color-bg-muted)',
                  border: '1px solid var(--color-border-light)',
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                  textTransform: 'uppercase',
                  color: 'var(--color-text-muted)',
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 999,
                    background: 'var(--color-primary)',
                  }}
                  aria-hidden
                />
                Passo 1 di 5
                <span style={{ opacity: 0.45 }}>·</span>
                Tipo di contratto
              </div>
              <h2
                style={{
                  margin: '14px 0 8px',
                  fontSize: 26,
                  fontWeight: 800,
                  letterSpacing: '-0.02em',
                  lineHeight: 1.15,
                  color: 'var(--color-text-primary)',
                }}
              >
                Che tipo di contratto stai ricalcolando?
              </h2>
              <p
                style={{
                  margin: 0,
                  fontSize: 13.5,
                  lineHeight: 1.5,
                  color: 'var(--color-text-muted)',
                  maxWidth: 580,
                }}
              >
                La scelta determina soglie, coefficienti e classificazione (CPV o TOL) dei passi successivi. Potrai modificarla in seguito.
              </p>
            </div>
            <div style={{ padding: 16, borderRadius: 12, background: 'var(--color-bg-muted)', border: '1px solid var(--color-border-light)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 10 }}>
                Pratica — riepilogo
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>Oggetto</span>
                  <span style={{ fontWeight: 700, color: 'var(--color-text-primary)', textAlign: 'right' }}>{caseSummary?.title || '—'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>CIG</span>
                  <span style={{ fontFamily: 'ui-monospace, monospace' }}>{caseSummary?.cig || '—'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>CUP</span>
                  <span style={{ fontFamily: 'ui-monospace, monospace' }}>{caseSummary?.cup || '—'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>Stazione appaltante</span>
                  <span style={{ textAlign: 'right' }}>{caseSummary?.stazione_appaltante || '—'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>Lotto</span>
                  <span style={{ textAlign: 'right' }}>{practiceMeta.lotto || '—'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>Operatore economico</span>
                  <span style={{ textAlign: 'right' }}>{practiceMeta.operatore_economico || '—'}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate(`/cases/${id}`)}
                style={{ marginTop: 12, padding: '8px 14px', borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', color: 'var(--color-text-secondary)', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
              >
                Modifica in Dettaglio pratica
              </button>
            </div>
            <ContractTypeSelector
              value={data.contract_type}
              onChange={(type) => setDataField('contract_type', type)}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <FlagSelect
                id="flag-duration"
                label="Contratto di durata?"
                hint="Dato operativo: nessun effetto su validazione o calcolo."
                value={data.is_duration_contract}
                onChange={v => setDataField('is_duration_contract', v)}
              />
              <FlagSelect
                id="flag-instant"
                label="Esecuzione istantanea?"
                hint="Dato operativo: nessun effetto su validazione o calcolo."
                value={data.instant_execution}
                onChange={v => setDataField('instant_execution', v)}
              />
            </div>
            {data.instant_execution === true && (
              <div style={{ padding: '10px 14px', borderRadius: 10, fontSize: 12.5, fontWeight: 600, lineHeight: 1.5, background: 'var(--color-bg-warning)', color: 'var(--color-text-warning)', border: '1px solid var(--color-border-warning)' }}>
                {data.contract_type === 'works'
                  ? 'Nota normativa (Art. 1, c. 2, All. II.2-bis): per i lavori la revisione prezzi si applica alle nuove costruzioni e manutenzioni ordinarie/straordinarie; il limite delle prestazioni istantanee riguarda servizi e forniture.'
                  : 'Attenzione (Art. 1, c. 3, All. II.2-bis): nei contratti di servizi e forniture la revisione prezzi si applica esclusivamente ai contratti di durata, il cui oggetto non consiste in una prestazione ad esecuzione istantanea. Verificare l’applicabilità prima di proseguire.'}
              </div>
            )}
            <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-light)', lineHeight: 1.5 }}>
              Suggerimento: per servizi/forniture standard bastano CPV e periodi; per lavori usa il tipo Lavori con classificazione TOL.
            </p>
          </div>
        )

      case 2: {
        const isWorks = data.contract_type === 'works'
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <div>
              <div
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8, padding: '5px 10px', borderRadius: 999,
                  background: 'var(--color-bg-muted)', border: '1px solid var(--color-border-light)',
                  fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-muted)',
                }}
              >
                <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--color-primary)' }} aria-hidden />
                Passo 2 di 5
                <span style={{ opacity: 0.45 }}>·</span>
                Classificazione
              </div>
              <h2
                style={{
                  margin: '14px 0 8px', fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.15, color: 'var(--color-text-primary)',
                }}
              >
                {isWorks ? 'Quali lavorazioni comprende l’appalto?' : 'Come è classificata la prestazione?'}
              </h2>
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: 'var(--color-text-muted)', maxWidth: 580 }}>
                {isWorks
                  ? 'Seleziona le TOL (Tipologie Omogenee Lavorazioni). Se più di una, ripartisci i pesi fino a 100%.'
                  : 'Aggiungi i codici CPV e, se presenti nel bando, i codici ATECO per affinare i pesi Tabella D.'}
              </p>
            </div>

            {isWorks ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 12,
                    padding: '12px 14px',
                    borderRadius: 12,
                    border: data.works_pre_tol ? '1.5px solid var(--color-primary)' : '1.5px solid var(--color-border-light)',
                    background: data.works_pre_tol ? 'var(--color-bg-info)' : 'var(--color-bg-muted)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={!!data.works_pre_tol}
                    onChange={e => {
                      const checked = e.target.checked
                      setData(prev => ({
                        ...prev,
                        works_pre_tol: checked,
                        works_calculation_method: checked ? 'tabella_b' : (prev.works_calculation_method ?? 'tabella_b'),
                        tol_selections: checked ? [] : prev.tol_selections,
                        indices_config: checked ? prev.indices_config : undefined,
                      }))
                    }}
                    style={{ marginTop: 3, width: 16, height: 16, accentColor: 'var(--color-primary)', cursor: 'pointer' }}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                      Procedura antecedente al D.M. MIT 743/2026 (senza TOL)
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                      Per bandi o affidamenti avviati prima dell’entrata in vigore degli indici TOL (27 aprile 2026), che utilizzano un indice ISTAT previgente.
                    </span>
                  </div>
                </label>

                {data.works_pre_tol ? (() => {
                  const preTolEntries = getPreTolEntries(data.indices_config)
                  const preTolTotal = preTolEntries.reduce((sum, e) => sum + e.weight, 0)
                  const preTolTotalValid = preTolEntries.length > 0 && Math.abs(preTolTotal - 100) < 0.01
                  const searchResults = indexSearch['__works_pre_tol__']?.results || []
                  const hasNonConstruction = preTolEntries.some(e => {
                    const opt = searchResults.find(r => r.id === e.seriesId)
                    return isLikelyNonConstructionIndex(e.seriesId, opt)
                  })
                  const addPreTolSeries = (sid: string) => {
                    if (preTolEntries.some(e => e.seriesId === sid)) return
                    let next: PreTolEntry[]
                    if (preTolEntries.length === 0) {
                      next = [{ seriesId: sid, weight: 100 }]
                    } else if (preTolEntries.length === 1 && Math.abs(preTolEntries[0].weight - 100) < 0.01) {
                      next = [
                        { seriesId: preTolEntries[0].seriesId, weight: 50 },
                        { seriesId: sid, weight: 50 },
                      ]
                    } else {
                      const remaining = Math.max(0, Number((100 - preTolTotal).toFixed(2)))
                      next = [...preTolEntries, { seriesId: sid, weight: remaining }]
                    }
                    setDataField('indices_config', buildPreTolIndicesConfig(next))
                  }
                  const updatePreTolWeight = (sid: string, weight: number) => {
                    const safeWeight = Number.isFinite(weight) ? Math.max(0, Math.min(100, weight)) : 0
                    const next = preTolEntries.map(e => (e.seriesId === sid ? { ...e, weight: safeWeight } : e))
                    setDataField('indices_config', buildPreTolIndicesConfig(next))
                  }
                  const removePreTolSeries = (sid: string) => {
                    const next = preTolEntries.filter(e => e.seriesId !== sid)
                    setDataField('indices_config', buildPreTolIndicesConfig(next))
                  }
                  const distributeEvenly = () => {
                    if (preTolEntries.length < 2) return
                    const base = Math.floor((10000 / preTolEntries.length)) / 100
                    const next = preTolEntries.map((e, idx) => ({
                      ...e,
                      weight: idx === 0
                        ? Number((100 - base * (preTolEntries.length - 1)).toFixed(2))
                        : base,
                    }))
                    setDataField('indices_config', buildPreTolIndicesConfig(next))
                  }
                  return (
                  <div
                    style={{
                      padding: 16,
                      borderRadius: 14,
                      border: '1.5px solid var(--color-border-light)',
                      background: 'var(--color-bg-card)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 12,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)' }}>
                        Seleziona serie ISTAT di riferimento ({preTolEntries.length === 0 ? 'nessuna' : `${preTolEntries.length} selezionat${preTolEntries.length === 1 ? 'a' : 'e'}`})
                      </div>
                      {preTolEntries.length > 1 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: 999,
                              background: preTolTotalValid ? 'var(--color-bg-success)' : 'var(--color-bg-error)',
                              color: preTolTotalValid ? 'var(--color-text-success)' : 'var(--color-text-error)',
                            }}
                          >
                            Totale pesi: {formatItPercent(preTolTotal, { maxDecimals: 2 })}
                          </span>
                          <button
                            type="button"
                            onClick={distributeEvenly}
                            style={{
                              border: '1px solid var(--color-border)',
                              background: 'var(--color-bg-muted)',
                              color: 'var(--color-text-secondary)',
                              borderRadius: 8,
                              padding: '3px 8px',
                              fontSize: 11.5,
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Ripartisci equamente
                          </button>
                        </div>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                      Puoi selezionare un singolo indice sintetico di costo di costruzione oppure combinare più indici ponderati (somma 100%) se previsti nella <em>lex specialis</em> di gara.
                    </div>
                    {preTolEntries.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {preTolEntries.map(entry => {
                          const selectedOpt = searchResults.find(r => r.id === entry.seriesId)
                          const selectedDesc = selectedOpt
                            ? [
                                selectedOpt.name && selectedOpt.name !== selectedOpt.id ? selectedOpt.name : null,
                                selectedOpt.ecoicop_label || (selectedOpt.ateco_label && selectedOpt.ateco_label !== selectedOpt.name ? selectedOpt.ateco_label : null),
                              ].filter(Boolean).join(' — ')
                            : null
                          return (
                            <div
                              key={entry.seriesId}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                                padding: '10px 12px',
                                borderRadius: 10,
                                background: 'var(--color-bg-info)',
                                border: '1px solid var(--color-border-info)',
                                flexWrap: 'wrap',
                              }}
                            >
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 180 }}>
                                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-primary)', fontFamily: 'ui-monospace, monospace' }}>
                                  ✓ {entry.seriesId}
                                </div>
                                {selectedDesc && (
                                  <div style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>
                                    {selectedDesc}
                                  </div>
                                )}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                {preTolEntries.length > 1 ? (
                                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                    <span>Peso %</span>
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      step="0.01"
                                      value={entry.weight}
                                      onChange={e => updatePreTolWeight(entry.seriesId, parseFloat(e.target.value))}
                                      style={{
                                        width: 72,
                                        padding: '4px 6px',
                                        borderRadius: 6,
                                        border: '1px solid var(--color-border)',
                                        background: 'var(--color-bg-input)',
                                        color: 'var(--color-text-primary)',
                                        fontSize: 12.5,
                                        fontWeight: 700,
                                        textAlign: 'right',
                                      }}
                                    />
                                  </label>
                                ) : (
                                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)' }}>
                                    100%
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => removePreTolSeries(entry.seriesId)}
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: 'var(--color-text-muted)',
                                    cursor: 'pointer',
                                    fontSize: 12,
                                    fontWeight: 600,
                                  }}
                                >
                                  Rimuovi
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                    {hasNonConstruction && (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: 'var(--color-bg-warning, #fffbeb)',
                          border: '1px solid var(--color-border-warning, #f59e0b)',
                          color: 'var(--color-text-warning, #92400e)',
                          fontSize: 12,
                          lineHeight: 1.45,
                        }}
                      >
                        <strong>Avviso normativo (art. 60, c. 3, lett. a, D.Lgs. 36/2023):</strong> negli appalti di lavori in regime transitorio Pre-TOL si applicano gli indici sintetici di costo di costruzione ISTAT. Indici tipici di servizi/forniture (NIC, PPI/PPS, retribuzioni orarie) non vanno mescolati nella revisione ordinaria lavori, salvo contratti misti o rinegoziazione (artt. 9 e 120).
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        type="text"
                        placeholder="Cerca serie ISTAT (es. costruzioni, fabbricati, stradale, FABABB…)"
                        value={indexSearch['__works_pre_tol__']?.q || ''}
                        onChange={e => {
                          const q = e.target.value
                          setIndexSearch(prev => ({
                            ...prev,
                            ['__works_pre_tol__']: { q, results: prev['__works_pre_tol__']?.results || [], searching: false },
                          }))
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            void searchIndices('__works_pre_tol__')
                          }
                        }}
                        style={{
                          flex: 1,
                          padding: '9px 12px',
                          borderRadius: 10,
                          border: '1.5px solid var(--color-border)',
                          background: 'var(--color-bg-input)',
                          color: 'var(--color-text-primary)',
                          fontSize: 13,
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => void searchIndices('__works_pre_tol__')}
                        disabled={!!indexSearch['__works_pre_tol__']?.searching}
                        style={{
                          padding: '9px 14px',
                          borderRadius: 10,
                          border: '1.5px solid var(--color-primary)',
                          background: 'var(--color-primary)',
                          color: 'var(--color-primary-text)',
                          fontSize: 13,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {indexSearch['__works_pre_tol__']?.searching ? 'Ricerca…' : 'Cerca'}
                      </button>
                    </div>
                    {searchResults.length > 0 && (
                      <div style={{ maxHeight: 240, overflowY: 'auto', border: '1px solid var(--color-border-light)', borderRadius: 10 }}>
                        {searchResults.map(s => {
                          const active = preTolEntries.some(e => e.seriesId === s.id)
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => (active ? removePreTolSeries(s.id) : addPreTolSeries(s.id))}
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                padding: '10px 12px',
                                border: 'none',
                                borderBottom: '1px solid var(--color-border-lighter)',
                                background: active ? 'var(--color-bg-info)' : 'var(--color-bg-card)',
                                cursor: 'pointer',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 2,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5, fontWeight: 700, color: 'var(--color-primary)' }}>
                                  {active ? '✓ ' : '+ '}{s.id}
                                </span>
                                {s.frequency && (
                                  <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                    {s.frequency}
                                  </span>
                                )}
                              </div>
                              <span style={{ fontSize: 12.5, color: 'var(--color-text-primary)' }}>
                                {s.name}
                                {s.ateco_label && s.ateco_label !== s.name && (
                                  <span style={{ color: 'var(--color-text-muted)' }}> — {s.ateco_label}</span>
                                )}
                              </span>
                              {s.ecoicop_label && (
                                <span style={{ fontSize: 12, color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                                  {s.ecoicop_label}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                  )
                })() : (() => {
                  const hasApprovedSal = worksSals.some(s => s.status === 'approved')
                  const method = data.works_calculation_method === 'tabella_c' ? 'tabella_c' : 'tabella_b'
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <div
                        style={{
                          padding: '12px 14px',
                          borderRadius: 12,
                          border: '1px solid var(--color-border-light)',
                          background: 'var(--color-bg-muted)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                            Metodologia di calcolo dei SAL revisionali (Art. 5, c. 4–5 Allegato II.2-bis)
                          </span>
                          {hasApprovedSal && (
                            <span style={{ fontSize: 11, fontWeight: 700, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', padding: '2px 8px', borderRadius: 999 }}>
                              Bloccata (SAL approvate in corso)
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}>
                          {[
                            {
                              id: 'tabella_b' as const,
                              title: 'Metodologia ordinaria — Tabella B',
                              desc: 'Art. 5, c. 4: indice sintetico unico di progetto applicato a tutte le SAL (ammette espunzione TOL < 4%).',
                            },
                            {
                              id: 'tabella_c' as const,
                              title: 'Metodologia alternativa — Tabella C',
                              desc: 'Art. 5, c. 5: doppio indice — indice di progetto IS (tutte le TOL, verifica attivazione ±3%) + indice specifico ISSAL per singolo SAL (netto sicurezza).',
                            },
                          ].map(opt => {
                            const active = method === opt.id
                            return (
                              <label
                                key={opt.id}
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: 8,
                                  padding: '10px 12px',
                                  borderRadius: 10,
                                  border: active ? '1.5px solid var(--color-primary)' : '1px solid var(--color-border)',
                                  background: active ? 'var(--color-bg-info)' : 'var(--color-bg-card)',
                                  cursor: hasApprovedSal ? 'not-allowed' : 'pointer',
                                  opacity: hasApprovedSal && !active ? 0.65 : 1,
                                }}
                              >
                                <input
                                  type="radio"
                                  name="works_calculation_method"
                                  checked={active}
                                  disabled={hasApprovedSal}
                                  onChange={() => setDataField('works_calculation_method', opt.id)}
                                  style={{ marginTop: 2, accentColor: 'var(--color-primary)' }}
                                />
                                <div>
                                  <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                    {opt.title}
                                  </div>
                                  <div style={{ fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.4, marginTop: 2 }}>
                                    {opt.desc}
                                  </div>
                                </div>
                              </label>
                            )
                          })}
                        </div>
                        {method === 'tabella_c' && (() => {
                          const hasMissingDocs =
                            !(data.determina_reference ?? '').trim()
                            || !(data.clause_reference ?? '').trim()
                            || data.tender_docs_tabella_c_explicit !== true
                            || !(data.tabella_c_motivation ?? '').trim()
                          return (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                              <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                  Estremi determina a contrarre / documenti gara (consigliato)
                                </label>
                                <input
                                  type="text"
                                  maxLength={255}
                                  value={data.determina_reference ?? ''}
                                  disabled={hasApprovedSal}
                                  onChange={e => setDataField('determina_reference', e.target.value)}
                                  placeholder="es. Det. a contrarre n. 42 del 15/01/2026"
                                  style={{
                                    width: '100%',
                                    padding: '8px 10px',
                                    borderRadius: 8,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg-input)',
                                    color: 'var(--color-text-primary)',
                                    fontSize: 12.5,
                                    boxSizing: 'border-box',
                                  }}
                                />
                              </div>
                              <div>
                                <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                  Riferimento clausola contrattuale (Art. 5, c. 5 · consigliato)
                                </label>
                                <input
                                  type="text"
                                  maxLength={255}
                                  value={data.clause_reference ?? ''}
                                  disabled={hasApprovedSal}
                                  onChange={e => setDataField('clause_reference', e.target.value)}
                                  placeholder="es. Art. 28 Capitolato Speciale d'Appalto"
                                  style={{
                                    width: '100%',
                                    padding: '8px 10px',
                                    borderRadius: 8,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg-input)',
                                    color: 'var(--color-text-primary)',
                                    fontSize: 12.5,
                                    boxSizing: 'border-box',
                                  }}
                                />
                              </div>
                              <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 6 }}>
                                <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 12, fontWeight: 600, cursor: hasApprovedSal ? 'not-allowed' : 'pointer', color: 'var(--color-text-primary)' }}>
                                  <input
                                    type="checkbox"
                                    checked={data.tender_docs_tabella_c_explicit === true}
                                    disabled={hasApprovedSal}
                                    onChange={e => setDataField('tender_docs_tabella_c_explicit', e.target.checked)}
                                  />
                                  Tabella C espressamente prevista nei documenti iniziali di gara (consigliato)
                                </label>
                              </div>
                            </div>
                            <div>
                              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 4 }}>
                                Motivazione scelta Tabella C nella determina a contrarre (Art. 5, c. 5 · consigliata)
                              </label>
                              <input
                                type="text"
                                maxLength={1000}
                                value={data.tabella_c_motivation ?? ''}
                                disabled={hasApprovedSal}
                                onChange={e => setDataField('tabella_c_motivation', e.target.value)}
                                placeholder="es. Prevalenza di lavorazioni eterogenee eseguite in fasi temporali distinte (Det. a contrarre n. .../2026)"
                                style={{
                                  width: '100%',
                                  padding: '8px 10px',
                                  borderRadius: 8,
                                  border: '1px solid var(--color-border)',
                                  background: 'var(--color-bg-input)',
                                  color: 'var(--color-text-primary)',
                                  fontSize: 12.5,
                                  boxSizing: 'border-box',
                                }}
                              />
                              {hasMissingDocs && (
                                <div
                                  style={{
                                    marginTop: 6,
                                    padding: '7px 10px',
                                    borderRadius: 7,
                                    background: 'var(--color-bg-info)',
                                    border: '1px solid var(--color-border-info)',
                                    color: 'var(--color-text-info)',
                                    fontSize: 11.5,
                                    lineHeight: 1.4,
                                  }}
                                >
                                  <strong>Nota:</strong> questi campi documentali non incidono sul calcolo e non bloccano il passaggio al Passo 3 (puoi procedere anche per simulazioni). Per la conformità formale ex Art. 5, c. 5 e per completarne la stampa nel Report PDF è consigliato compilarli.
                                </div>
                              )}
                              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                La metodologia alternativa deve essere prevista nei documenti di gara iniziali, motivata nella determina a contrarre e non è modificabile in esecuzione. I pesi TOL di progetto sotto indicati devono comprendere la quota PSC sicurezza ripartita (Tabella C, p. 1, lett. b–c).
                              </div>
                            </div>
                          </div>
                          )
                        })()}
                      </div>
                      {id && method === 'tabella_c' && (
                        <WorksCmeEditor
                          caseId={id}
                          disabled={hasApprovedSal}
                          worksMethod={method}
                          baseWorksAmount={data.base_works_amount ?? null}
                          safetyCostsPsc={data.safety_costs_psc ?? null}
                          tenderDiscountPercent={data.tender_discount_percent ?? null}
                          pscAllocationMethod={data.psc_allocation_method ?? 'proportional'}
                          projectWeightBasis={data.project_weight_basis ?? 'base_tender'}
                          currentTolSelections={data.tol_selections || []}
                          onEconomicsChange={patch => {
                            setData(prev => ({
                              ...prev,
                              ...(patch.base_works_amount !== undefined ? { base_works_amount: patch.base_works_amount } : {}),
                              ...(patch.safety_costs_psc !== undefined ? { safety_costs_psc: patch.safety_costs_psc } : {}),
                              ...(patch.tender_discount_percent !== undefined ? { tender_discount_percent: patch.tender_discount_percent } : {}),
                              ...(patch.psc_allocation_method !== undefined ? { psc_allocation_method: patch.psc_allocation_method } : {}),
                              ...(patch.project_weight_basis !== undefined ? { project_weight_basis: patch.project_weight_basis } : {}),
                              ...(patch.amount !== undefined && patch.amount > 0 ? { amount: patch.amount } : {}),
                            }))
                          }}
                          onTolSelectionsSynced={selections => {
                            setData(prev => {
                              const nextSal1 = prev.sal1_tol_breakdown
                                ? syncBreakdownWithProjectTols(
                                    prev.sal1_tol_breakdown,
                                    selections.map(s => ({ code: s.code, weight_percent: s.weight })),
                                  )
                                : prev.sal1_tol_breakdown
                              return {
                                ...prev,
                                tol_selections: selections,
                                sal1_tol_breakdown: nextSal1,
                              }
                            })
                          }}
                        />
                      )}
                      <TolSelector
                        value={data.tol_selections || []}
                        onChange={selections => {
                          setData(prev => {
                            const nextSal1 = prev.sal1_tol_breakdown
                              ? syncBreakdownWithProjectTols(
                                  prev.sal1_tol_breakdown,
                                  selections.map(s => ({ code: s.code, weight_percent: s.weight })),
                                )
                              : prev.sal1_tol_breakdown
                            return { ...prev, tol_selections: selections, sal1_tol_breakdown: nextSal1 }
                          })
                        }}
                        multiSelect={true}
                        worksMethod={method}
                        forbidZeroWeight={method === 'tabella_c'}
                      />
                    </div>
                  )
                })()}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                {/* CPV */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                      Codici CPV
                      {data.cpv_selections.length > 0 && (
                        <span style={{ marginLeft: 8, padding: '2px 7px', borderRadius: 999, background: 'var(--color-bg-info)', border: '1px solid var(--color-border-info)', color: 'var(--color-text-info)', fontSize: 10 }}>
                          {data.cpv_selections.length} selezionat{data.cpv_selections.length === 1 ? 'o' : 'i'}
                        </span>
                      )}
                    </div>
                    {data.cpv_selections.length > 1 && (
                      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)' }}>Pesi = ripartizione importo (Art. 13)</span>
                    )}
                  </div>

                  {data.cpv_selections.length === 0 ? (
                    <div
                      style={{
                        padding: 18, borderRadius: 12, border: '1.5px dashed var(--color-border)', background: 'var(--color-bg-muted)',
                        textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13, lineHeight: 1.5,
                      }}
                    >
                      Nessun CPV ancora. Aggiungi il codice principale del bando — potrai aggiungerne altri con pesi.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {data.cpv_selections.map((sel, i) => (
                        <div
                          key={sel.cpv_code + i}
                          style={{
                            display: 'flex', gap: 12, alignItems: 'center', padding: '12px 14px',
                            borderRadius: 12, border: '1.5px solid var(--color-border-light)', background: 'var(--color-bg-card)',
                            boxShadow: '0 1px 3px var(--color-shadow)',
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  fontFamily: 'ui-monospace, monospace', fontSize: 13, fontWeight: 800, color: 'var(--color-primary)',
                                  background: 'var(--color-bg-info)', border: '1px solid var(--color-border-info)', padding: '3px 8px', borderRadius: 8,
                                }}
                              >
                                {sel.cpv_code}
                              </span>
                              {i === 0 && (
                                <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-info)', background: 'var(--color-bg-info)', border: '1px solid var(--color-border-info)', padding: '2px 6px', borderRadius: 999 }}>
                                  principale
                                </span>
                              )}
                            </div>
                            {sel.description && (
                              <div style={{ marginTop: 6, fontSize: 12.5, color: 'var(--color-text-secondary)', lineHeight: 1.4 }}>{sel.description}</div>
                            )}
                          </div>

                          {data.cpv_selections.length > 1 && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                              <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                                Peso
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={0.01}
                                value={sel.weight ?? ''}
                                onChange={e => updateCpvWeight(i, e.target.value ? parseFloat(e.target.value) : undefined)}
                                placeholder="—"
                                style={{
                                  width: 74, padding: '7px 8px', borderRadius: 8, fontSize: 13, fontFamily: 'ui-monospace, monospace', textAlign: 'right',
                                  border: '1.5px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', outline: 'none',
                                }}
                              />
                              <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontWeight: 700 }}>%</span>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => removeCpv(i)}
                            aria-label={`Rimuovi CPV ${sel.cpv_code}`}
                            style={{
                              width: 32, height: 32, borderRadius: 8, display: 'grid', placeItems: 'center', flexShrink: 0,
                              border: '1.5px solid var(--color-border-light)', background: 'var(--color-bg-card)', color: 'var(--color-text-light)',
                              cursor: 'pointer', fontSize: 14, fontWeight: 700, transition: 'all 120ms',
                            }}
                            onMouseEnter={e => { e.currentTarget.style.background = 'var(--color-bg-error)'; e.currentTarget.style.color = 'var(--color-text-error)'; e.currentTarget.style.borderColor = 'var(--color-border-error)' }}
                            onMouseLeave={e => { e.currentTarget.style.background = 'var(--color-bg-card)'; e.currentTarget.style.color = 'var(--color-text-light)'; e.currentTarget.style.borderColor = 'var(--color-border-light)' }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setCpvModalOpen(true)}
                    style={{
                      marginTop: 12, width: '100%', padding: '13px 16px', borderRadius: 12, border: '1.5px dashed var(--color-border)', background: 'var(--color-bg-card)',
                      color: 'var(--color-text-secondary)', fontSize: 13, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                      transition: 'all 120ms',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-primary)'; e.currentTarget.style.background = 'var(--color-bg-muted)'; e.currentTarget.style.color = 'var(--color-text-primary)' }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)'; e.currentTarget.style.background = 'var(--color-bg-card)'; e.currentTarget.style.color = 'var(--color-text-secondary)' }}
                  >
                    <span style={{ width: 22, height: 22, borderRadius: 999, background: 'var(--color-primary)', color: 'var(--color-primary-text)', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 800 }}>＋</span>
                    Aggiungi CPV
                    <span style={{ fontWeight: 400, color: 'var(--color-text-muted)', fontSize: 12 }}>— cerca per codice o descrizione</span>
                  </button>
                </div>

                {/* ATECO */}
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 10 }}>
                    Codici ATECO dal testo contrattuale
                    <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: 'var(--color-text-light)', marginLeft: 8, fontSize: 11 }}>
                      opzionali — affinano i pesi (Art. 11.3)
                    </span>
                  </div>

                  {data.ateco_selections.length === 0 ? (
                    <div
                      style={{
                        padding: 14, borderRadius: 12, border: '1px solid var(--color-border-light)', background: 'var(--color-bg-muted)',
                        fontSize: 12.5, color: 'var(--color-text-muted)', lineHeight: 1.5,
                      }}
                    >
                      Se nel bando sono indicati ATECO (es. 26.3, 95.1), aggiungili per ripartire con precisione i pesi tra PPI e retribuzioni.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {data.ateco_selections.map((at, i) => (
                        <div
                          key={i}
                          style={{
                            display: 'flex', gap: 10, alignItems: 'center', padding: '12px 14px',
                            borderRadius: 12, border: '1.5px solid var(--color-border-light)', background: 'var(--color-bg-card)',
                            boxShadow: '0 1px 3px var(--color-shadow)', position: 'relative' as const,
                          }}
                        >
                          <div style={{ flex: 1, position: 'relative' as const }}>
                            <input
                              type="text"
                              value={atecoInputs[String(i)] ?? at.ateco_code}
                              onChange={e => onAtecoInput(i, e.target.value)}
                              onFocus={() => {
                                setActiveAtecoIndex(i)
                                if (!at.ateco_code) return
                                fetch(`/api/v1/ateco/search?q=${encodeURIComponent(at.ateco_code)}`)
                                  .then(res => res.json())
                                  .then(body =>
                                    setAtecoSuggestions(
                                      isRecord(body) && Array.isArray(body['results'])
                                        ? (body['results'] as unknown[])
                                            .filter(isRecord)
                                            .map(r => ({ code: String((r as Record<string, unknown>)['code'] ?? ''), description: String((r as Record<string, unknown>)['description'] ?? '') }))
                                        : []
                                    )
                                  )
                                  .catch(() => setAtecoSuggestions([]))
                              }}
                              onBlur={() => {
                                // ritarda per permettere click sulla tendina prima di chiudere
                                clearTimeout(atecoBlurTimerRef.current ?? undefined)
                                atecoBlurTimerRef.current = window.setTimeout(() => {
                                  if (isMountedRef.current) {
                                    setActiveAtecoIndex(prev => (prev === i ? null : prev))
                                  }
                                }, 180)
                              }}
                              placeholder="es. 26.3 — fabbricazione computer"
                              style={{
                                width: '100%', padding: '9px 12px', borderRadius: 10, fontSize: 13,
                                border: '1.5px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', outline: 'none',
                              }}
                            />
                            {activeAtecoIndex === i && atecoSuggestions.length > 0 && (
                              <div
                                style={{
                                  position: 'absolute' as const, zIndex: 10, marginTop: 6, width: '100%',
                                  background: 'var(--color-bg-card)', border: '1px solid var(--color-border-light)', borderRadius: 12,
                                  boxShadow: '0 12px 28px var(--color-shadow-heavy)', maxHeight: 192, overflow: 'auto', padding: 6,
                                }}
                              >
                                {atecoSuggestions.map(s => (
                                  <button
                                    key={s.code}
                                    type="button"
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => pickAteco(i, s.code, s.description)}
                                    style={{
                                      display: 'block', width: '100%', textAlign: 'left', padding: '9px 10px', borderRadius: 8, border: '1px solid transparent',
                                      background: 'transparent', cursor: 'pointer', fontSize: 13,
                                    }}
                                    onMouseEnter={e => { e.currentTarget.style.background = 'var(--color-bg-muted)'; e.currentTarget.style.borderColor = 'var(--color-border-light)' }}
                                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.borderColor = 'transparent' }}
                                  >
                                    <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 700, color: 'var(--color-primary)' }}>{s.code}</span>
                                    <span style={{ color: 'var(--color-text-muted)', marginLeft: 8 }}>{s.description}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                              Peso
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.01}
                              value={at.weight || ''}
                              onChange={e => updateAtecoWeight(i, parseFloat(e.target.value) || 0)}
                              placeholder="—"
                              style={{
                                width: 74, padding: '7px 8px', borderRadius: 8, fontSize: 13, fontFamily: 'ui-monospace, monospace', textAlign: 'right',
                                border: '1.5px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', outline: 'none',
                              }}
                            />
                            <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontWeight: 700 }}>%</span>
                          </div>

                          <button
                            type="button"
                            onClick={() => removeAteco(i)}
                            aria-label="Rimuovi ATECO"
                            style={{
                              width: 32, height: 32, borderRadius: 8, display: 'grid', placeItems: 'center', flexShrink: 0,
                              border: '1.5px solid var(--color-border-light)', background: 'var(--color-bg-card)', color: 'var(--color-text-light)',
                              cursor: 'pointer', fontSize: 14, fontWeight: 700, transition: 'all 120ms',
                            }}
                            onMouseEnter={e => { e.currentTarget.style.background = 'var(--color-bg-error)'; e.currentTarget.style.color = 'var(--color-text-error)'; e.currentTarget.style.borderColor = 'var(--color-border-error)' }}
                            onMouseLeave={e => { e.currentTarget.style.background = 'var(--color-bg-card)'; e.currentTarget.style.color = 'var(--color-text-light)'; e.currentTarget.style.borderColor = 'var(--color-border-light)' }}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={addAteco}
                    style={{
                      marginTop: 12, width: '100%', padding: '13px 16px', borderRadius: 12, border: '1.5px dashed var(--color-border)', background: 'var(--color-bg-card)',
                      color: 'var(--color-text-secondary)', fontSize: 13, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                      transition: 'all 120ms',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--color-primary)'; e.currentTarget.style.background = 'var(--color-bg-muted)'; e.currentTarget.style.color = 'var(--color-text-primary)' }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)'; e.currentTarget.style.background = 'var(--color-bg-card)'; e.currentTarget.style.color = 'var(--color-text-secondary)' }}
                  >
                    <span style={{ width: 22, height: 22, borderRadius: 999, background: 'var(--color-bg-muted)', border: '1px solid var(--color-border-light)', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 800, color: 'var(--color-text-muted)' }}>
                      ＋
                    </span>
                    Aggiungi codice ATECO
                    <span style={{ fontWeight: 400, color: 'var(--color-text-muted)', fontSize: 12 }}>— dal bando</span>
                  </button>
                  <p style={{ margin: '8px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.5 }}>
                    Incidenza manodopera/materiali (Art. 11.3, Tabella D punto 7) — se lasci vuoto, i pesi verranno ripartiti in automatico.
                  </p>
                </div>
              </div>
            )}
          </div>
        )
      }

      case 3:
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <div>
              <div
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8, padding: '5px 10px', borderRadius: 999,
                  background: 'var(--color-bg-muted)', border: '1px solid var(--color-border-light)',
                  fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-muted)',
                }}
              >
                <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--color-primary)' }} aria-hidden />
                Passo 3 di 5
                <span style={{ opacity: 0.45 }}>·</span>
                Importi e periodi
              </div>
              <h2
                style={{
                  margin: '14px 0 8px', fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.15, color: 'var(--color-text-primary)',
                }}
              >
                {data.contract_type === 'works' ? 'Importo lavori, base 100 e 1ª SAL' : 'Importo e periodi di riferimento'}
              </h2>
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: 'var(--color-text-muted)', maxWidth: 580 }}>
                {data.contract_type === 'works'
                  ? 'Inserisci l’importo contrattuale dei lavori e il mese di aggiudicazione che fissa gli indici a Base 100 (Tabella B, All. II.2-bis). Potrai aggiungere e calcolare le singole SAL direttamente dal Report oppure impostare subito la 1ª SAL.'
                  : 'Inserisci l’importo assoggettabile a revisione e i due mesi che delimitano il calcolo.'}
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div>
                <label style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                  {data.contract_type === 'works'
                    ? 'Importo contrattuale lavori (€)'
                    : 'Importo assoggettabile a revisione (€)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={data.amount || ''}
                  onChange={e => setDataField('amount', parseFloat(e.target.value) || 0)}
                  placeholder="es. 100 000,00"
                  style={{
                    width: '100%', padding: '11px 14px', borderRadius: 10, fontSize: 14,
                    border: '1.5px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)',
                    outline: 'none', boxSizing: 'border-box',
                  }}
                  onFocus={e => { e.currentTarget.style.borderColor = 'var(--color-primary)' }}
                  onBlur={e => { e.currentTarget.style.borderColor = 'var(--color-border)' }}
                />
                <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
                  {data.contract_type === 'works'
                    ? 'Importo complessivo dei lavori da contratto (comprensivo degli oneri di sicurezza e al lordo di eventuali recuperi/trattenute, ai prezzi di offerta — Tabella B, punto 2, lett. b); ciascun SAL riporterà poi il proprio importo maturato.'
                    : 'Quota assoggettabile relativa alle prestazioni da eseguire dopo l’attivazione della clausola (Art. 3, c. 3 e Art. 12, c. 2).'}
                </p>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div>
                  <label htmlFor="award-date" style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                    Data provvedimento di aggiudicazione
                  </label>
                  <DateField
                    id="award-date"
                    value={data.award_date}
                    onChange={v => setDataField('award_date', v)}
                    onBlur={handleContractDateBlur}
                  />
                  <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
                    Propone il mese base (Art. 4 c. 2 / Art. 12 c. 1).
                  </p>
                </div>
                <div>
                  <label htmlFor="stipulation-date" style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                    Data stipula contratto
                  </label>
                  <DateField
                    id="stipulation-date"
                    value={data.stipulation_date}
                    onChange={v => setDataField('stipulation_date', v)}
                    onBlur={handleContractDateBlur}
                  />
                  <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
                    Dato anagrafico contrattuale (non altera il periodo base).
                  </p>
                </div>
                <div>
                  <label htmlFor="execution-start-date" style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                    {data.contract_type === 'works' ? 'Data avvio / consegna lavori' : 'Data avvio esecuzione'}
                  </label>
                  <DateField
                    id="execution-start-date"
                    value={data.execution_start_date}
                    onChange={v => setDataField('execution_start_date', v)}
                    onBlur={handleContractDateBlur}
                  />
                  <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
                    {data.contract_type === 'works'
                      ? 'Data del verbale di consegna / avvio lavori (opzionale).'
                      : 'Data di avvio / decorrenza dell’esecuzione contrattuale (opzionale; usata con la durata per proporre il termine).'}
                  </p>
                </div>
                <div>
                  <label htmlFor="contract-end-date" style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                    Termine contratto
                  </label>
                  <DateField
                    id="contract-end-date"
                    value={data.contract_end_date}
                    onChange={v => setDataField('contract_end_date', v)}
                    onBlur={handleContractDateBlur}
                  />
                  <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
                    Se vuoto e avvio + durata presenti, viene proposto in automatico.
                  </p>
                </div>
                <div>
                  <label htmlFor="duration-months" style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                    Durata contrattuale (mesi)
                  </label>
                  <input
                    id="duration-months"
                    type="number"
                    min={0}
                    step={1}
                    value={data.duration_months ?? ''}
                    onChange={e => setDataField('duration_months', e.target.value === '' ? null : Math.max(0, parseInt(e.target.value, 10) || 0))}
                    onBlur={handleContractDateBlur}
                    style={{ width: '100%', padding: '10px 12px', borderRadius: 10, fontSize: 14, border: '1.5px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', outline: 'none', boxSizing: 'border-box' }}
                  />
                  <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
                    Se vuota e avvio + termine presenti, viene proposta in automatico.
                  </p>
                </div>
              </div>
              {data.execution_start_date && data.contract_end_date && data.duration_months != null
                && (addMonthsToDateStr(data.execution_start_date, data.duration_months) || '').slice(0, 7) !== data.contract_end_date.slice(0, 7) && (
                <div style={{ padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 600, background: 'var(--color-bg-warning)', color: 'var(--color-text-warning)', border: '1px solid var(--color-border-warning)', lineHeight: 1.4 }}>
                  Termine incoerente con avvio + durata (atteso {(addMonthsToDateStr(data.execution_start_date, data.duration_months) || '').slice(0, 7) || '—'}): i valori inseriti restano così come sono.
                </div>
              )}

              <div>
                <label style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                  {data.contract_type === 'works'
                    ? 'Periodo base — mese di aggiudicazione (Base 100)'
                    : 'Periodo base — mese di aggiudicazione'}
                  <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: 'var(--color-text-light)', marginLeft: 6, fontSize: 11 }}>
                    (solo mese e anno)
                  </span>
                </label>
                <MonthYearPicker value={data.base_period} onChange={v => setDataField('base_period', v)} id="base-period" />
                <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
                  {data.contract_type === 'works'
                    ? 'Mese di aggiudicazione della miglior offerta (mo) che fissa tutti gli indici a 100 (Tabella B, punti 2 e 3) — salvo scadenza del termine massimo ex Allegato I.3 in caso di proroga/sospensione.'
                    : <>Seleziona dalle tendine il mese del provvedimento di aggiudicazione (Art. 12, c. 1) — salvo scadenza del termine massimo ex Allegato I.3 in caso di proroga/sospensione.</>}
                </p>
                {data.contract_type === 'works' && (
                  <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 10, background: 'var(--color-bg-muted)', border: '1px solid var(--color-border-light)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={data.allegato_i3_enabled === true}
                          onChange={e => setDataField('allegato_i3_enabled', e.target.checked)}
                        />
                        Deroga Base 100 per scadenza termine massimo ex Allegato I.3 (Art. 4 c. 2)
                      </label>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                        <span style={{ fontWeight: 600, color: 'var(--color-text-muted)' }}>Cadenza monitoraggio (Art. 3 c. 1):</span>
                        <select
                          value={data.monitoring_cadence ?? 'at_sal'}
                          onChange={e => setDataField('monitoring_cadence', e.target.value as 'at_sal' | 'monthly' | 'quarterly')}
                          style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', fontSize: 12 }}
                        >
                          <option value="at_sal">Ad ogni SAL / emissione</option>
                          <option value="monthly">Mensile</option>
                          <option value="quarterly">Trimestrale</option>
                        </select>
                      </div>
                    </div>
                    {data.allegato_i3_enabled && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, fontWeight: 600 }}>Mese scadenza termine massimo Allegato I.3 (Base 100 effettiva):</span>
                        <MonthYearPicker
                          value={data.allegato_i3_max_term_month ?? ''}
                          onChange={v => setDataField('allegato_i3_max_term_month', v)}
                          id="allegato-i3-month"
                        />
                      </div>
                    )}
                  </div>
                )}
                {data.base_period && (
                  <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.4 }}>
                    Selezionato: <strong style={{ color: 'var(--color-text-primary)', fontFamily: 'ui-monospace, monospace' }}>{data.base_period.slice(0, 7)}</strong>
                  </p>
                )}
                {data.contract_type === 'works' && data.works_pre_tol && (() => {
                  const reg = resolveWorksPreTolRegime(data.procedure_start_date || data.base_period)
                  const isWarn = reg.regime === 'dlgs_50_2016'
                  return (
                    <div
                      style={{
                        marginTop: 10,
                        padding: '10px 12px',
                        borderRadius: 10,
                        background: isWarn ? 'var(--color-bg-warning, #fffbeb)' : 'var(--color-bg-info)',
                        border: `1px solid ${isWarn ? 'var(--color-border-warning, #f59e0b)' : 'var(--color-border-info)'}`,
                        color: isWarn ? 'var(--color-text-warning, #92400e)' : 'var(--color-text-info)',
                        fontSize: 12,
                        lineHeight: 1.45,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                        <div style={{ minWidth: 210 }}>
                          <label htmlFor="procedure-start-date" style={{ display: 'block', marginBottom: 4, fontSize: 11, fontWeight: 700, textTransform: 'uppercase' }}>
                            Data avvio procedura / bando (Art. 16)
                          </label>
                          <DateField
                            id="procedure-start-date"
                            value={data.procedure_start_date}
                            onChange={v => setDataField('procedure_start_date', v)}
                          />
                        </div>
                        <span style={{ fontSize: 11, opacity: 0.9, flex: 1 }}>
                          Determina il regime transitorio (Art. 16, c. 1–2). Se vuota, usa il mese di aggiudicazione.
                        </span>
                      </div>
                      <div>
                        <strong>Regime Lavori Pre-TOL ({data.procedure_start_date ? 'da avvio procedura' : 'da aggiudicazione'}):</strong> {reg.label}
                        <div style={{ marginTop: 2 }}>{reg.detail}</div>
                      </div>
                      {isWarn && (
                        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', paddingTop: 4 }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                            Soglia (%):
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.5}
                              value={data.pre_tol_threshold_override ?? reg.defaultThreshold}
                              onChange={e => setDataField('pre_tol_threshold_override', e.target.value === '' ? null : Number(e.target.value))}
                              style={{ width: 70, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', fontSize: 12 }}
                            />
                          </label>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                            Riconoscimento (%):
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={1}
                              value={data.pre_tol_recognition_override ?? reg.defaultRecognition}
                              onChange={e => setDataField('pre_tol_recognition_override', e.target.value === '' ? null : Number(e.target.value))}
                              style={{ width: 70, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', fontSize: 12 }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setDataField('pre_tol_recognition_override', 80)}
                            style={{ padding: '3px 8px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', fontSize: 11, cursor: 'pointer' }}
                          >
                            80%
                          </button>
                          <button
                            type="button"
                            onClick={() => setDataField('pre_tol_recognition_override', 90)}
                            style={{ padding: '3px 8px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', fontSize: 11, cursor: 'pointer' }}
                          >
                            90%
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })()}
              </div>

              {data.contract_type === 'works' ? (
                <div style={{ padding: '14px 16px', borderRadius: 10, border: '1px solid var(--color-border-light)', background: 'var(--color-bg-muted)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 700, cursor: 'pointer', color: 'var(--color-text-primary)' }}>
                    <input
                      type="checkbox"
                      checked={data.sal1_enabled === true}
                      onChange={e => {
                        const checked = e.target.checked
                        setData(prev => ({
                          ...prev,
                          sal1_enabled: checked,
                          sal1_label: checked && !prev.sal1_label ? 'SAL #1' : prev.sal1_label,
                        }))
                      }}
                    />
                    Inserisci subito la 1ª SAL (opzionale)
                  </label>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                    Nei lavori ogni Stato di Avanzamento Lavori utilizza la media a Base 100 dei soli mesi ricadenti nel rispettivo periodo di lavorazione (Tabella B punti 3 e 6, oppure Tabella C con indice specifico SAL se scelta al Passo 2). Potrai inserire, modificare e approvare qualsiasi numero di SAL anche direttamente dalla scheda Report.
                  </p>
                  {data.sal1_enabled && (() => {
                    const salMonths = countMonthsInclusive(data.sal1_period_start, data.sal1_period_end)
                    const invalidRange = Boolean(
                      data.sal1_period_start && data.sal1_period_end && data.sal1_period_start > data.sal1_period_end,
                    )
                    const effAwardBase =
                      data.allegato_i3_enabled && data.allegato_i3_max_term_month
                        ? data.allegato_i3_max_term_month
                        : data.base_period
                    const beforeAward = Boolean(
                      effAwardBase && data.sal1_period_start && data.sal1_period_start < effAwardBase,
                    )
                    const overContract = Boolean(
                      (data.sal1_amount ?? 0) > 0 && data.amount > 0 && (data.sal1_amount ?? 0) > data.amount,
                    )
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4, borderTop: '1px solid var(--color-border-light)' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                          <div>
                            <label style={{ display: 'block', marginBottom: 4, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                              Etichetta SAL #1
                            </label>
                            <input
                              type="text"
                              value={data.sal1_label ?? ''}
                              onChange={e => setDataField('sal1_label', e.target.value)}
                              placeholder="es. SAL #1"
                              style={{ width: '100%', padding: '9px 12px', borderRadius: 8, fontSize: 13.5, border: '1.5px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', boxSizing: 'border-box' }}
                            />
                          </div>
                          <div>
                            <label style={{ display: 'block', marginBottom: 4, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                              Importo maturato SAL #1 (€)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min={0}
                              value={data.sal1_amount ?? ''}
                              onChange={e => setDataField('sal1_amount', e.target.value === '' ? undefined : (parseFloat(e.target.value) || 0))}
                              placeholder="es. 50 000,00"
                              style={{ width: '100%', padding: '9px 12px', borderRadius: 8, fontSize: 13.5, border: '1.5px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', boxSizing: 'border-box' }}
                            />
                          </div>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                          <div>
                            <label style={{ display: 'block', marginBottom: 4, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                              Inizio periodo lavorazione SAL #1
                            </label>
                            <MonthYearPicker
                              value={data.sal1_period_start ?? ''}
                              onChange={v => setData(prev => ({
                                ...prev,
                                sal1_period_start: v,
                                sal1_period_end: prev.sal1_period_end || v,
                              }))}
                              id="sal1-period-start"
                            />
                          </div>
                          <div>
                            <label style={{ display: 'block', marginBottom: 4, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                              Fine periodo lavorazione SAL #1
                            </label>
                            <MonthYearPicker
                              value={data.sal1_period_end ?? ''}
                              onChange={v => setDataField('sal1_period_end', v)}
                              id="sal1-period-end"
                            />
                          </div>
                        </div>
                        {salMonths > 0 && !invalidRange && (
                          <div style={{ fontSize: 12, color: 'var(--color-text-info)', background: 'var(--color-bg-info)', border: '1px solid var(--color-border-info)', padding: '6px 10px', borderRadius: 8, fontWeight: 600 }}>
                            {data.works_calculation_method === 'tabella_c'
                              ? (salMonths === 1
                                  ? 'SAL mensile (1 mese · Tabella C: confronto ISSAL vs soglia di progetto IS).'
                                  : `SAL plurimensile (${salMonths} mesi · Tabella C: media Base 100 su ISSAL e IS di progetto).`)
                              : (salMonths === 1
                                  ? 'SAL mensile (1 mese — Tabella B punto 6.a: indice normalizzato base 100 del mese).'
                                  : `SAL plurimensile (${salMonths} mesi — Tabella B punto 6.b: media aritmetica base 100 dei mesi della SAL).`)}
                          </div>
                        )}
                        {!data.works_pre_tol && data.works_calculation_method === 'tabella_c' && (
                          <>
                            <SalTolBreakdownInput
                              caseId={id}
                              projectTols={(data.tol_selections || []).map(t => ({
                                code: t.code,
                                weight_percent: t.weight,
                              }))}
                              value={data.sal1_tol_breakdown}
                              onChange={next => setDataField('sal1_tol_breakdown', next)}
                              safetyCostsSal={data.sal1_safety_costs_sal ?? null}
                              onSafetyCostsSalChange={v => setDataField('sal1_safety_costs_sal', v)}
                              tenderDiscountPercent={data.tender_discount_percent ?? 0}
                              declaredSalCpx={data.sal1_amount}
                              onApplyExpectedSalCpx={amt => setDataField('sal1_amount', amt)}
                            />
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
                              <label style={{ fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                                Data accertamento DL attivazione clausola (Art. 5 c. 2):
                              </label>
                              <DateField
                                id="sal1-dl-activation-date"
                                value={data.sal1_dl_activation_date ?? ''}
                                onChange={v => setDataField('sal1_dl_activation_date', v)}
                              />
                            </div>
                          </>
                        )}
                        {invalidRange && (
                          <div style={{ fontSize: 12, fontWeight: 600, background: 'var(--color-bg-error)', color: 'var(--color-text-error)', border: '1px solid var(--color-border-error)', padding: '8px 10px', borderRadius: 8 }}>
                            Il mese di fine lavorazione non può precedere quello di inizio.
                          </div>
                        )}
                        {beforeAward && !invalidRange && (
                          <div style={{ fontSize: 12, background: 'var(--color-bg-warning, #fffbeb)', color: 'var(--color-text-warning, #92400e)', border: '1px solid var(--color-border-warning, #f59e0b)', padding: '8px 10px', borderRadius: 8 }}>
                            Avviso: il periodo della 1ª SAL precede il mese di aggiudicazione (base 100).
                          </div>
                        )}
                        {overContract && (
                          <div style={{ fontSize: 12, background: 'var(--color-bg-warning, #fffbeb)', color: 'var(--color-text-warning, #92400e)', border: '1px solid var(--color-border-warning, #f59e0b)', padding: '8px 10px', borderRadius: 8 }}>
                            Avviso: l&apos;importo della 1ª SAL supera l&apos;importo contrattuale lavori indicato sopra.
                          </div>
                        )}
                      </div>
                    )
                  })()}
                </div>
              ) : (
                <>
                  <div>
                    <label style={{ display: 'block', marginBottom: 6, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                      Periodo di confronto — mese di rilevazione
                      <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: 'var(--color-text-light)', marginLeft: 6, fontSize: 11 }}>
                        (solo mese e anno)
                      </span>
                    </label>
                    <MonthYearPicker value={data.comparison_period} onChange={v => setDataField('comparison_period', v)} id="comparison-period" />
                    <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--color-text-light)', lineHeight: 1.4 }}>
                      Seleziona dalle tendine il mese di rilevazione corrente — deve essere successivo al periodo base. Se vuoto, viene proposto il mese del termine contratto.
                    </p>
                    {data.comparison_period && (
                      <p style={{ margin: '4px 0 0', fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.4 }}>
                        Selezionato: <strong style={{ color: 'var(--color-text-primary)', fontFamily: 'ui-monospace, monospace' }}>{data.comparison_period.slice(0, 7)}</strong>
                      </p>
                    )}
                    {data.base_period && data.comparison_period && data.base_period > data.comparison_period && (
                      <div
                        style={{
                          marginTop: 8, padding: '9px 12px', borderRadius: 10, fontSize: 12, fontWeight: 600,
                          background: 'var(--color-bg-error)', color: 'var(--color-text-error)', border: '1px solid var(--color-border-error)',
                          lineHeight: 1.4,
                        }}
                      >
                        Il periodo base deve precedere il confronto — con l’ordine inverso la variazione avrebbe segno invertito.
                      </div>
                    )}
                  </div>

                  {data.cpv_selections.length > 1 && (
                    <div style={{ padding: '14px 16px', borderRadius: 10, border: '1px solid var(--color-border-light)', background: 'var(--color-bg-muted)' }}>
                      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={data.apply_only_exceeding_components === true}
                          onChange={e => setDataField('apply_only_exceeding_components', e.target.checked)}
                        />
                        Applica revisione solo alle prestazioni (CPV) con variazione individuale &gt; 5% (Art. 13, c. 1, lett. e)
                      </label>
                      <div style={{ marginTop: 6, fontSize: 12, color: 'var(--color-text-muted)' }}>
                        L&apos;attivazione resta determinata dalla media ponderata complessiva (&gt; ±5%); se spuntato, i documenti di gara limitano il pagamento alle sole prestazioni che superano individualmente il 5%.
                      </div>
                    </div>
                  )}

                  {/* Revisione ricorrente */}
                  <div style={{ padding: '14px 16px', borderRadius: 10, border: '1px solid var(--color-border-light)', background: 'var(--color-bg-muted)' }}>
                    <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={data.recurrent_enabled === true}
                        onChange={e => setDataField('recurrent_enabled', e.target.checked)}
                      />
                      Revisione ricorrente (cicli periodici fino a fine contratto)
                    </label>
                    {data.recurrent_enabled && (
                      <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                          <label style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Frequenza:</label>
                          <select
                            value={data.recurrent_frequency || 'annual'}
                            onChange={e => setDataField('recurrent_frequency', e.target.value)}
                            style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' }}
                          >
                            <option value="monthly">Mensile</option>
                            <option value="quarterly">Trimestrale</option>
                            <option value="semiannual">Semestrale</option>
                            <option value="annual">Annuale</option>
                          </select>
                          <span style={{ fontSize: 11, color: 'var(--color-text-light)' }}>
                            Richiede data termine contratto e query SDMX su tutte le serie.
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-info)', background: 'var(--color-bg-info)', padding: '6px 10px', borderRadius: 6 }}>
                          I cicli periodici confrontano l’indice (o il sistema ponderato di indici) a ciascuna scadenza di rilevazione rispetto al mese di aggiudicazione (Art. 12, c. 1 e Tabella D, punti 6–7).
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )

      case 4:
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 8, padding: '5px 10px', borderRadius: 999,
                    background: 'var(--color-bg-muted)', border: '1px solid var(--color-border-light)',
                    fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--color-text-muted)',
                  }}
                >
                  <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--color-primary)' }} aria-hidden />
                  Passo 4 di 5
                  <span style={{ opacity: 0.45 }}>·</span>
                  Indici ISTAT
                </div>
                <h2
                  style={{
                    margin: '14px 0 8px', fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.15, color: 'var(--color-text-primary)',
                  }}
                >
                  Pesi e serie ISTAT
                </h2>
                <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: 'var(--color-text-muted)', maxWidth: 580 }}>
                  {data.contract_type === 'works'
                    ? 'Verifica la disponibilità dei dati, l’ultimo periodo aggiornato e la query SDMX delle serie ISTAT selezionate prima di calcolare.'
                    : 'Associazione CPV → indici secondo Tabella D (All. II.2-bis). Verifica i pesi e la disponibilità dei dati prima di calcolare.'}
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, alignSelf: 'center' }}>
                <button
                  type="button"
                  onClick={() => void refreshIndicesState()}
                  disabled={indicesRefreshing || coverageLoading || mappingLoading}
                  title="Ricarica la disponibilità dei dati e la copertura per tutti gli indici senza toccare i pesi"
                  style={{
                    padding: '8px 14px',
                    borderRadius: 8,
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg-card)',
                    color: 'var(--color-text-primary)',
                    cursor: indicesRefreshing || coverageLoading || mappingLoading ? 'not-allowed' : 'pointer',
                    fontSize: 13,
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    boxShadow: '0 1px 2px var(--color-shadow)',
                    opacity: indicesRefreshing || coverageLoading || mappingLoading ? 0.6 : 1,
                  }}
                >
                  <span style={{ display: 'inline-block', transform: indicesRefreshing ? 'rotate(180deg)' : 'none', transition: 'transform 0.3s' }}>⟳</span>
                  <span>{indicesRefreshing ? 'Aggiornamento…' : 'Aggiorna indici'}</span>
                </button>
              </div>
            </div>
            {indicesRefreshFeedback && (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  fontSize: 12.5,
                  background: indicesRefreshFeedback.includes('successo') ? 'var(--color-bg-success)' : 'var(--color-bg-error)',
                  color: indicesRefreshFeedback.includes('successo') ? 'var(--color-text-success)' : 'var(--color-text-error)',
                  border: '1px solid var(--color-border-light)',
                }}
              >
                {indicesRefreshFeedback}
              </div>
            )}

            {data.contract_type === 'works' && (() => {
              const worksCards: Array<{ seriesId: string; weight: number; tolCode?: string }> = data.works_pre_tol
                ? getPreTolEntries(data.indices_config).map(e => ({ seriesId: e.seriesId, weight: e.weight }))
                : resolvedTolSeries.map(r => ({ seriesId: r.seriesId, weight: r.weight, tolCode: r.code }))

              if (worksCards.length === 0) {
                if (!data.works_pre_tol && (data.tol_selections?.length ?? 0) > 0 && coverageLoading) {
                  return (
                    <div style={{ padding: 16, borderRadius: 12, border: '1.5px solid var(--color-border-light)', background: 'var(--color-bg-card)', fontSize: 13, color: 'var(--color-text-muted)' }}>
                      Risoluzione serie ISTAT e verifica copertura periodi per le TOL selezionate…
                    </div>
                  )
                }
                return null
              }

              const hasNonConstruction = data.works_pre_tol && worksCards.some(entry => {
                const cov = periodCoverage?.[entry.seriesId]
                const searchMatch = indexSearch['__works_pre_tol__']?.results.find(r => r.id === entry.seriesId)
                return isLikelyNonConstructionIndex(entry.seriesId, {
                  name: cov?.series_name ?? searchMatch?.name ?? null,
                  ateco_label: cov?.ateco_label ?? searchMatch?.ateco_label ?? null,
                  ecoicop_label: cov?.ecoicop_label ?? searchMatch?.ecoicop_label ?? null,
                })
              })

              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {data.works_pre_tol && (() => {
                    const reg = resolveWorksPreTolRegime(data.procedure_start_date || data.base_period)
                    const isWarn = reg.regime === 'dlgs_50_2016'
                    const thr = isWarn ? (data.pre_tol_threshold_override ?? reg.defaultThreshold) : reg.defaultThreshold
                    const rec = isWarn ? (data.pre_tol_recognition_override ?? reg.defaultRecognition) : reg.defaultRecognition
                    return (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: isWarn ? 'var(--color-bg-warning, #fffbeb)' : 'var(--color-bg-info)',
                          border: `1px solid ${isWarn ? 'var(--color-border-warning, #f59e0b)' : 'var(--color-border-info)'}`,
                          color: isWarn ? 'var(--color-text-warning, #92400e)' : 'var(--color-text-info)',
                          fontSize: 12,
                          lineHeight: 1.45,
                        }}
                      >
                        <strong>Parametri Lavori Pre-TOL ({reg.label}):</strong> Soglia <strong>{thr}%</strong>, Riconoscimento <strong>{rec}%</strong>. {isWarn ? 'Art. 60 D.Lgs. 36/2023 non applicabile (D.Lgs. 50/2016 / prezzari regionali / L. 199/2025).' : ''}
                      </div>
                    )
                  })()}
                  {hasNonConstruction && (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        background: 'var(--color-bg-warning, #fffbeb)',
                        border: '1px solid var(--color-border-warning, #f59e0b)',
                        color: 'var(--color-text-warning, #92400e)',
                        fontSize: 12,
                        lineHeight: 1.45,
                      }}
                    >
                      <strong>Avviso normativo (art. 60, c. 3, lett. a, D.Lgs. 36/2023):</strong> negli appalti di lavori in regime transitorio Pre-TOL si applicano gli indici sintetici di costo di costruzione ISTAT. Indici tipici di servizi/forniture (NIC, PPI/PPS, retribuzioni orarie) non vanno mescolati nella revisione ordinaria lavori, salvo contratti misti o rinegoziazione (artt. 9 e 120).
                    </div>
                  )}
                  {worksCards.map(entry => {
                    const sid = entry.seriesId
                    const cov = periodCoverage?.[sid]
                    const searchMatch = data.works_pre_tol
                      ? indexSearch['__works_pre_tol__']?.results.find(r => r.id === sid)
                      : undefined
                    const seriesName = cov?.series_name ?? searchMatch?.name ?? null
                    const atecoLabel = cov?.ateco_label ?? searchMatch?.ateco_label ?? null
                    const ecoicopLabel = cov?.ecoicop_label ?? searchMatch?.ecoicop_label ?? null
                    const freq = cov?.frequency ?? searchMatch?.frequency ?? null
                    const reloading = !!sdmxReloading[sid]
                    const reloadMsg = sdmxReloadMsg[sid]
                    const obsCount = cov?.observation_count ?? null
                    const latestPeriod = cov?.latest_period ? cov.latest_period.slice(0, 7) : null
                    const earliestPeriod = cov?.earliest_period ? cov.earliest_period.slice(0, 7) : null
                    const showStandaloneSdmxRow = !!cov
                    return (
                      <div
                        key={entry.tolCode ? `${entry.tolCode}-${sid}` : sid}
                        style={{
                          padding: 16,
                          borderRadius: 12,
                          border: '1.5px solid var(--color-border-light)',
                          background: 'var(--color-bg-card)',
                          boxShadow: '0 1px 3px var(--color-shadow)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            {entry.tolCode && (
                              <span
                                style={{
                                  fontFamily: 'ui-monospace, monospace',
                                  fontSize: 12,
                                  fontWeight: 700,
                                  color: 'var(--color-text-primary)',
                                  background: 'var(--color-bg-muted)',
                                  border: '1px solid var(--color-border-light)',
                                  padding: '3px 8px',
                                  borderRadius: 8,
                                }}
                              >
                                {entry.tolCode}
                              </span>
                            )}
                            <span
                              style={{
                                fontFamily: 'ui-monospace, monospace',
                                fontSize: 13,
                                fontWeight: 800,
                                color: 'var(--color-primary)',
                                background: 'var(--color-bg-info)',
                                border: '1px solid var(--color-border-info)',
                                padding: '3px 8px',
                                borderRadius: 8,
                              }}
                            >
                              {sid}
                            </span>
                            {freq && (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 600,
                                  color: 'var(--color-text-muted)',
                                  background: 'var(--color-bg-muted)',
                                  border: '1px solid var(--color-border-light)',
                                  padding: '2px 7px',
                                  borderRadius: 999,
                                }}
                              >
                                {freq}
                              </span>
                            )}
                          </div>
                          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)' }}>
                            Peso: {formatItPercent(entry.weight, { maxDecimals: 2 })}
                          </span>
                        </div>

                        {(seriesName || atecoLabel || ecoicopLabel) && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            {seriesName && (
                              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                {seriesName}
                                {atecoLabel && atecoLabel !== seriesName && (
                                  <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}> — {atecoLabel}</span>
                                )}
                              </div>
                            )}
                            {!seriesName && atecoLabel && (
                              <div style={{ fontSize: 13, color: 'var(--color-text-primary)' }}>{atecoLabel}</div>
                            )}
                            {ecoicopLabel && (
                              <div style={{ fontSize: 12, color: 'var(--color-text-muted)', fontStyle: 'italic' }}>{ecoicopLabel}</div>
                            )}
                          </div>
                        )}

                        {coverageLoading ? (
                          <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Verifica disponibilità dati e copertura periodi…</div>
                        ) : cov ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ fontSize: 12.5, color: 'var(--color-text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                              {obsCount != null && obsCount > 0 ? (
                                <span>
                                  Dati in archivio: <strong>{obsCount}</strong> osservazioni ({earliestPeriod} → <strong>{latestPeriod}</strong>)
                                </span>
                              ) : (
                                <span style={{ color: 'var(--color-text-error)', fontWeight: 600 }}>
                                  Nessun dato definitivo presente in archivio per questa serie.
                                </span>
                              )}
                              {cov.saved_query ? (
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    background: 'var(--color-bg-info)',
                                    border: '1px solid var(--color-border-info)',
                                    color: 'var(--color-text-info)',
                                    fontWeight: 600,
                                  }}
                                >
                                  Query SDMX attiva ({cov.saved_query.dataflow_id})
                                </span>
                              ) : (
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    background: 'var(--color-bg-muted)',
                                    border: '1px solid var(--color-border-light)',
                                    color: 'var(--color-text-muted)',
                                  }}
                                >
                                  Nessuna query SDMX
                                </span>
                              )}
                            </div>

                            {coverageNote(sid)}

                            {showStandaloneSdmxRow && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                                {cov.saved_query ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleReloadSdmx(sid)}
                                      disabled={reloading}
                                      title={`Riscarica ${cov.saved_query.dataflow_id} — end:${cov.saved_query.end_period_strategy} start:${cov.saved_query.start_period_strategy}`}
                                      style={{
                                        padding: '4px 10px',
                                        borderRadius: 8,
                                        fontSize: 12,
                                        lineHeight: 1,
                                        border: '1px solid var(--color-border)',
                                        background: 'var(--color-bg-card)',
                                        color: 'var(--color-text-secondary)',
                                        cursor: reloading ? 'not-allowed' : 'pointer',
                                        opacity: reloading ? 0.6 : 1,
                                      }}
                                    >
                                      {reloading ? 'Ricarica…' : '⟳ Ricarica dati'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void openEditSdmx(sid)}
                                      disabled={reloading}
                                      title="Modifica query SDMX (URL e strategie date)"
                                      style={{
                                        padding: '4px 10px',
                                        borderRadius: 8,
                                        fontSize: 12,
                                        lineHeight: 1,
                                        border: '1px solid var(--color-border)',
                                        background: 'var(--color-bg-card)',
                                        color: 'var(--color-text-secondary)',
                                        cursor: reloading ? 'not-allowed' : 'pointer',
                                        opacity: reloading ? 0.6 : 1,
                                      }}
                                    >
                                      ✎
                                    </button>
                                  </>
                                ) : (
                                  <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                                    Nessuna query SDMX registrata per questa serie.
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openIstatCatalog(sid)}
                                  title="Apri la scheda dell'indice nel Catalogo ISTAT"
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 8,
                                    fontSize: 12,
                                    lineHeight: 1,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg-card)',
                                    color: 'var(--color-text-primary)',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                  }}
                                >
                                  <span>Scheda Indice ISTAT</span>
                                  <span aria-hidden style={{ fontSize: 11 }}>↗</span>
                                </button>
                              </div>
                            )}

                            {showStandaloneSdmxRow && reloadMsg && (
                              <div
                                style={{
                                  fontSize: 11.5,
                                  color: reloadMsg.status === 'done' ? 'var(--color-text-success)' : 'var(--color-text-error)',
                                  lineHeight: 1.4,
                                }}
                              >
                                {reloadMsg.msg}
                              </div>
                            )}
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              )
            })()}

            {data.cpv_selections.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {data.cpv_selections.map((sel, i) => (
                  <div
                    key={sel.cpv_code + i}
                    style={{
                      padding: 16, borderRadius: 12, border: '1.5px solid var(--color-border-light)', background: 'var(--color-bg-card)',
                      boxShadow: '0 1px 3px var(--color-shadow)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontFamily: 'ui-monospace, monospace', fontSize: 13, fontWeight: 800, color: 'var(--color-primary)',
                          background: 'var(--color-bg-info)', border: '1px solid var(--color-border-info)', padding: '3px 8px', borderRadius: 8,
                        }}
                      >
                        {sel.cpv_code}
                      </span>
                      {sel.description && (
                        <span style={{ fontSize: 12.5, color: 'var(--color-text-secondary)', lineHeight: 1.4 }}>{sel.description}</span>
                      )}
                    </div>
                    {renderMappingForCpv(sel)}
                  </div>
                ))}
              </div>
            )}

            <div
              style={{
                padding: 16, borderRadius: 12, background: 'var(--color-bg-muted)', border: '1px solid var(--color-border-light)',
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 10 }}>
                Riepilogo configurazione
              </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>Tipo contratto</span>
                  <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
                    {data.contract_type === 'works' ? 'Lavori' : data.contract_type === 'services' ? 'Servizi' : data.contract_type === 'supplies' ? 'Forniture' : data.contract_type === 'mixed' ? 'Misto' : 'Non selezionato'}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>Classificazione</span>
                  <span style={{ fontWeight: 600, color: 'var(--color-text-primary)', textAlign: 'right', maxWidth: 260 }}>
                    {data.contract_type === 'works'
                      ? (data.works_pre_tol
                        ? (() => {
                            const entries = getPreTolEntries(data.indices_config)
                            if (entries.length === 0) return 'Pre-TOL: —'
                            if (entries.length === 1) return `Pre-TOL: ${entries[0].seriesId}`
                            return `Pre-TOL: ${entries.length} indici`
                          })()
                        : `${data.tol_selections?.length || 0} TOL (${data.works_calculation_method === 'tabella_c' ? 'Tabella C' : 'Tabella B'})`)
                      : data.cpv_selections.map(s => s.cpv_code).join(', ')}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>
                    {data.contract_type === 'works' ? 'Importo contrattuale lavori' : 'Importo'}
                  </span>
                  <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{formatItCurrency(data.amount)}</span>
                </div>
                {data.contract_type === 'works' ? (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <span style={{ color: 'var(--color-text-muted)' }}>Aggiudicazione (Base 100)</span>
                      <span style={{ fontWeight: 600, color: 'var(--color-text-primary)', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>
                        {data.base_period ? data.base_period.substring(0, 7) : '—'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <span style={{ color: 'var(--color-text-muted)' }}>1ª SAL</span>
                      <span style={{ fontWeight: 600, color: 'var(--color-text-primary)', fontSize: 12 }}>
                        {data.sal1_enabled && data.sal1_period_start && data.sal1_period_end
                          ? `${data.sal1_label || 'SAL #1'} (${data.sal1_period_start.slice(0, 7)} → ${data.sal1_period_end.slice(0, 7)}, ${formatItCurrency(data.sal1_amount ?? 0)})`
                          : 'Da inserire nel Report'}
                      </span>
                    </div>
                  </>
                ) : (
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--color-text-muted)' }}>Periodo</span>
                    <span style={{ fontWeight: 600, color: 'var(--color-text-primary)', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>
                      {data.base_period ? data.base_period.substring(0, 7) : '—'} → {data.comparison_period ? data.comparison_period.substring(0, 7) : '—'}
                    </span>
                  </div>
                )}
              </div>

            {mappingIssues().length > 0 && (
              <div
                style={{
                  padding: '12px 14px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', flexDirection: 'column', gap: 4,
                }}
              >
                {mappingIssues().map((issue, idx) => (
                  <p key={idx} style={{ margin: 0, fontSize: 12.5, color: '#92400e', lineHeight: 1.4 }}>
                    • {issue}
                  </p>
                ))}
              </div>
            )}

            <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-light)', lineHeight: 1.5 }}>
              Quando i pesi sono a 100% e le serie hanno dati nei periodi scelti, puoi calcolare la revisione.
            </p>
          </div>
        )

      case 5: {
        const isWorksSalReport =
          data.contract_type === 'works'
          || Boolean(
            reportData?.sections?.some(
              (s: any) => s?.data?.works_sal_mode === true || s?.data?.legacy_works_single_result === true,
            ),
          )
        const worksSalPanelNode = id && isWorksSalReport ? (
          <WorksSalPanel
            caseId={id}
            summary={worksSalSummary}
            sals={worksSals}
            selectedSalId={selectedSalId}
            onSelectSal={async s => {
              setSelectedSalId(s.id)
              setCycleReportLoading(true)
              try {
                await loadReport(undefined, s.id)
              } finally {
                setCycleReportLoading(false)
              }
            }}
            onSalsUpdated={async preferredSalId => {
              await loadWorksSals(preferredSalId)
            }}
            onError={setError}
            thresholdPercent={
              (reportData?.sections?.find((s: any) => s.title === 'Parametri Normativi')?.data?.threshold_percent as number | undefined) ?? null
            }
            legacySingleResult={Boolean(
              reportData?.sections?.find((s: any) => s.title === 'Risultato Calcolo')?.data?.legacy_works_single_result,
            )}
          />
        ) : null
        const activeCycle = !isWorksSalReport ? (cycles.find(c => c.id === selectedCycleId) || null) : null
        const activeCycleLabel = activeCycle
          ? {
              sequenceNo: activeCycle.sequence_no,
              comparisonPeriod: activeCycle.comparison_period?.slice(0, 7) || '—',
              statusLabel: cycleStatusLabel(activeCycle.status),
            }
          : null
        const cyclesPanelNode = !isWorksSalReport && id && planData && cycles.length > 0 ? (
          <RevisionCyclesPanel
            caseId={id}
            planData={planData}
            cycles={cycles}
            selectedCycleId={selectedCycleId}
            onSelectCycle={async c => {
              setSelectedCycleId(c.id)
              setCycleAmount(c.amount != null && c.amount > 0 ? c.amount : (cycleAmount || data.amount || 0))
              setCycleReportLoading(true)
              try {
                const rr = await fetch(`/api/v1/report/v2/cases/${id}?cycle=${c.id}`)
                if (rr.ok) setReportData(await rr.json())
              } catch { /* ignore */ } finally {
                setCycleReportLoading(false)
              }
            }}
            cycleAmount={cycleAmount}
            onChangeCycleAmount={setCycleAmount}
            onCyclesUpdated={loadCycles}
            onReportUpdated={setReportData}
            onError={setError}
            thresholdPercent={
              (reportData?.sections?.find((s: any) => s.title === 'Parametri Normativi')?.data?.threshold_percent as number | undefined) ?? null
            }
            reportData={reportData}
            reportLoading={cycleReportLoading}
            onScrollToReport={() => {
              const target = document.getElementById('report-calculation-section') || printRef.current
              target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          />
        ) : null
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {reportData ? (
              <div id="print-area-v2" ref={printRef}>
                <ReportV2View
                  reportData={reportData}
                  activeCycleLabel={activeCycleLabel}
                  cyclesSlot={isWorksSalReport ? worksSalPanelNode : cyclesPanelNode}
                />
              </div>
            ) : (
              <>
                <div style={{ textAlign: 'center', padding: '48px 0' }}>
                  <div
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 999,
                      border: '3px solid var(--color-border)',
                      borderTopColor: 'var(--color-primary)',
                      margin: '0 auto 12px',
                      animation: 'spin 0.8s linear infinite',
                    }}
                    aria-hidden
                  />
                  <p style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>Caricamento report...</p>
                </div>
                {isWorksSalReport ? worksSalPanelNode : cyclesPanelNode}
              </>
            )}
          </div>
        )
      }

      default:
        return <div>Step non implementato</div>
    }
  }

  return (
    <div className="max-w-4xl mx-auto p-6">
      {/* Timeline avanzamento */}
      <WizardTimeline
        steps={['Contratto', 'Classificazione', 'Importi', 'Indici', 'Report']}
        currentStep={currentStep}
      />

      {/* Error display */}
      {error && !initialLoading && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg">
          <pre className="text-red-800 text-sm whitespace-pre-wrap">{error}</pre>
        </div>
      )}

      {/* Step content */}
      <div className="mb-8">
        {initialLoading ? (
          <div className="text-center py-16">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-4 border-blue-500 border-t-transparent mb-4" />
            <p className="text-gray-500">Caricamento dati pratica...</p>
          </div>
        ) : renderStep()}
      </div>

      {/* Navigation */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          padding: '16px 0 0',
          marginTop: 8,
          borderTop: '1px solid var(--color-border-lighter)',
        }}
      >
        <button
          onClick={handleBack}
          disabled={currentStep === 1 || loading || initialLoading}
          style={{
            padding: '10px 16px',
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 600,
            background: 'var(--color-bg-card)',
            color: 'var(--color-text-secondary)',
            border: '1.5px solid var(--color-border)',
            cursor: currentStep === 1 || loading || initialLoading ? 'not-allowed' : 'pointer',
            opacity: currentStep === 1 || loading || initialLoading ? 0.45 : 1,
            transition: 'all 140ms',
          }}
        >
          ← Indietro
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {currentStep === 1 && !canProceed() && !initialLoading && (
            <span className="hidden sm:inline" style={{ fontSize: 12, color: 'var(--color-text-light)' }}>
              Seleziona un tipo per continuare
            </span>
          )}
          {currentStep < totalSteps ? (
            <button
              onClick={handleNext}
              disabled={!canProceed() || loading || initialLoading}
              style={{
                padding: '10px 18px',
                borderRadius: 10,
                fontSize: 13,
                fontWeight: 700,
                background: !canProceed() || loading || initialLoading ? 'var(--color-bg-hover)' : 'var(--color-primary)',
                color: !canProceed() || loading || initialLoading ? 'var(--color-text-light)' : 'var(--color-primary-text)',
                border: !canProceed() || loading || initialLoading ? '1.5px solid var(--color-border-light)' : '1.5px solid var(--color-primary)',
                cursor: !canProceed() || loading || initialLoading ? 'not-allowed' : 'pointer',
                boxShadow: !canProceed() || loading || initialLoading ? 'none' : '0 4px 12px var(--color-shadow)',
                opacity: 1,
                transition: 'all 140ms',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              {currentStep === 4
                ? (loading
                    ? 'Calcolo…'
                    : data.contract_type === 'works'
                      ? (data.sal1_enabled ? 'Calcola 1ª SAL e apri Report' : 'Apri Report e gestisci SAL')
                      : 'Calcola')
                : 'Avanti'}
              <span aria-hidden>{currentStep === 4 ? (data.contract_type === 'works' && !data.sal1_enabled ? '→' : '✦') : '→'}</span>
            </button>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }} className="no-print">
              <button
                onClick={handlePrint}
                disabled={!reportData}
                title={!reportData ? 'Report non ancora pronto' : 'Stampa il report'}
                style={{
                  padding: '10px 16px',
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 700,
                  background: !reportData ? 'var(--color-bg-hover)' : 'var(--color-bg-card)',
                  color: !reportData ? 'var(--color-text-light)' : 'var(--color-text-secondary)',
                  border: '1.5px solid var(--color-border)',
                  cursor: !reportData ? 'not-allowed' : 'pointer',
                  opacity: !reportData ? 0.6 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span aria-hidden>🖨️</span> Stampa
              </button>
              <button
                onClick={async () => {
                  if (!reportData) return;
                  setPdfState({ status: 'loading' });
                  try {
                    const { downloadReportPdf } = await import('../utils/reportPdf');
                    await downloadReportPdf(reportData, `report-revisione-${id || 'pratica'}.pdf`);
                    setPdfState({ status: 'idle' });
                  } catch (e: unknown) {
                    setPdfState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
                  }
                }}
                disabled={!reportData || pdfState.status === 'loading'}
                title="Scarica il report in PDF"
                style={{
                  padding: '10px 16px',
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 700,
                  background: !reportData ? 'var(--color-bg-hover)' : 'var(--color-bg-card)',
                  color: !reportData ? 'var(--color-text-light)' : 'var(--color-text-secondary)',
                  border: '1.5px dashed var(--color-border)',
                  cursor: !reportData || pdfState.status === 'loading' ? 'not-allowed' : 'pointer',
                  opacity: !reportData || pdfState.status === 'loading' ? 0.6 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span aria-hidden>📄</span> {pdfState.status === 'loading' ? 'Generazione…' : 'Scarica PDF'}
              </button>
              {pdfState.status === 'error' && (
                <span style={{ fontSize: 12, color: 'var(--color-text-error)', maxWidth: 320 }}>PDF non generato: {pdfState.message || 'errore'}</span>
              )}
              <button
                onClick={async () => {
                  if (id && (currentStep >= 5 || reportData || data.result)) {
                    try {
                      await fetch(`/api/v1/cases/${id}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ status: 'completed', current_step: 5 }),
                      })
                    } catch {
                      // ignora, naviga comunque
                    }
                    try {
                      await saveWizardState(5)
                    } catch {
                      // ignora
                    }
                  }
                  navigate('/')
                }}
                style={{
                  padding: '10px 18px',
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 700,
                  background: 'var(--color-primary)',
                  color: 'var(--color-primary-text)',
                  border: '1.5px solid var(--color-primary)',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px var(--color-shadow)',
                }}
              >
                Chiudi ✓
              </button>
            </div>
          )}
        </div>
      </div>

      <CpvSearchModal
        open={cpvModalOpen}
        onClose={() => setCpvModalOpen(false)}
        onSelect={(code, desc) => addCpv(code, desc)}
      />
      {editSdmxQuery && (
        <SavedQueryModal
          query={editSdmxQuery}
          onClose={() => { setEditSdmxQuery(null); setEditSdmxSeriesId(null) }}
          onSaved={async () => {
            const sid = editSdmxSeriesId
            setEditSdmxQuery(null)
            setEditSdmxSeriesId(null)
            await fetchPeriodCoverage()
            if (sid) setSdmxReloadMsg(prev => ({ ...prev, [sid]: { status: 'done', msg: 'Query aggiornata — premi ⟳ Ricarica dati per riscaricare.' } }))
          }}
          onDeleted={async () => {
            setEditSdmxQuery(null)
            setEditSdmxSeriesId(null)
            await fetchPeriodCoverage()
          }}
        />

      )}

    </div>
  )
}
