import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { SavedQueryModal } from "../components/SavedQueryModal"
import { DATAFLOW_BY_TYPE, EXPLORER_LABELS, EXPLORER_LEAF_URLS, sdmxTemplateFor, extractCodeForTemplate } from "../constants/istatExplorer"
import type { ExplorerIndexType } from "../constants/istatExplorer"
import { formatItNumber } from "../utils/formatters"

export { extractCodeForTemplate }


interface Group {
  key: string
  series_count: number
  observation_count: number
}

interface Observation {
  period: string
  value: number
  is_definitive: boolean
}

interface SavedQuery {
  id: string
  url: string
  dataflow_id: string
  key_part?: string
  created_at?: string | null
  end_period_strategy?: "fixed" | "last_month_end" | "today"
  start_period_strategy?: "fixed" | "earliest" | "expand_1y" | "expand_5y"
  last_run_at?: string | null
  series_count?: number
}

interface Series {
  id: string
  name: string
  frequency: string
  normative_category: string
  classification_ref?: string | null
  observation_count: number
  observations: Observation[]
  saved_query?: SavedQuery | null
  sdmx_mappable?: boolean
  ateco_label?: string | null
  ecoicop_label?: string | null
}

interface SearchHit {
  id: string
  name: string
  source: string
  normative_category: string | null
  classification_ref: string | null
  frequency: string
  saved_query?: SavedQuery | null
  ateco_label?: string | null
  ecoicop_label?: string | null
}

const GROUP_LABELS: Record<string, string> = {
  ps_business: 'Prezzi produzione servizi (BtoB)',
  tol: 'Tipologie Omogenee Lavorazioni (TOL)',
  construction_cost_industrial: 'Costo costruzione - Capannone industriale',
  construction_cost_residential: 'Costo costruzione - Fabbricato residenziale',
  construction_cost_tunnel: 'Costo costruzione - Tronco stradale con galleria',
  nic: 'Prezzi al consumo (NIC)',
  nic_ecoicop2: 'Prezzi al consumo (PC/NIC)',
  ppi: 'Prezzi alla produzione industria (PPI)',
  wages: 'Retribuzioni contrattuali orarie',
  wages_ateco: 'Retribuzioni orarie per settore ATECO',
}

function getAtecoCode(id: string, classificationRef: string | null | undefined): string {
  if (classificationRef) {
    const prefix = `ISTAT_${classificationRef.toUpperCase()}_`
    if (id.startsWith(prefix)) return id.slice(prefix.length)
  }
  if (id.startsWith("ISTAT_WAGES_ATECO_")) return id.slice("ISTAT_WAGES_ATECO_".length)
  if (id.startsWith("ISTAT_PS_BUSINESS_")) return id.slice("ISTAT_PS_BUSINESS_".length)
  if (id.startsWith("ISTAT_PPI_")) return id.slice("ISTAT_PPI_".length)
  if (id.startsWith("ISTAT_WAGES_")) return id.slice("ISTAT_WAGES_".length)
  if (id.startsWith("ISTAT_")) {
    const rest = id.slice(6)
    const firstUnd = rest.indexOf("_")
    if (firstUnd !== -1) {
      const secondPart = rest.slice(firstUnd + 1)
      return secondPart.includes("_") ? secondPart : rest.slice(firstUnd + 1)
    }
  }
  return id
}

const PINNED = ['tol', 'ps_business']
interface ImportDetails {
  added: number
  updated: number
  skipped: number
  errors: number
  series_created: number
  dataflow_id?: string
  dataflow_matched?: boolean
  group_key?: string
  frequency?: string
  frequency_adjusted?: string
}

interface ImportJob {
  id: string
  status: 'ready' | 'running' | 'done' | 'error'
  result?: { details: ImportDetails } | null
  error?: string | null
}

const delay = (ms: number) => {
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, ms)
  return promise
}

async function pollImportJob(jobId: string): Promise<ImportJob> {
  const deadline = Date.now() + 15 * 60 * 1000
  while (Date.now() < deadline) {
    await delay(3000)
    const res = await fetch(`/api/v1/indices/import-jobs/${jobId}`)
    if (!res.ok) throw new Error('Errore nel controllo dell\'import')
    const job = (await res.json()) as ImportJob
    if (job.status === 'done') return job
    if (job.status === 'error') throw new Error(job.error || 'Errore importazione')
  }
  throw new Error('Tempo scaduto: Istat non ha risposto entro 15 minuti. Riprova.')
}

function formatPeriod(period: string, freq: string): string {
  if (freq === 'monthly') {
    const d = period.slice(0, 7)
    const months = ['', 'Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic']
    const m = parseInt(d.slice(5, 7))
    return `${months[m]} ${d.slice(0, 4)}`
  }
  if (freq === 'quarterly') {
    const y = period.slice(0, 4)
    const q = Math.ceil(parseInt(period.slice(5, 6)) / 3)
    return `T${q} ${y}`
  }
  if (freq === 'annual') return period.slice(0, 4)
  return period
}

function sortObs<T extends { period: string }>(rows: T[], dir: 'asc' | 'desc'): T[] {
  const sorted = [...rows].sort((a, b) => a.period < b.period ? -1 : a.period > b.period ? 1 : 0)
  return dir === 'asc' ? sorted : sorted.reverse()
}

const GROUP_OPTIONS = [
  { value: 'ppi', label: 'Prezzi alla produzione industria (PPI)' },
  { value: 'ps_business', label: 'Prezzi produzione servizi (BtoB)' },
  { value: 'tol', label: 'Tipologie Omogenee Lavorazioni (TOL)' },
  { value: 'construction_cost_industrial', label: 'Costo costruzione - Capannone industriale' },
  { value: 'construction_cost_residential', label: 'Costo costruzione - Fabbricato residenziale' },
  { value: 'construction_cost_tunnel', label: 'Costo costruzione - Tronco stradale con galleria' },
  { value: 'nic', label: 'Prezzi al consumo (NIC)' },
  { value: 'nic_ecoicop2', label: 'Prezzi al consumo (PC/NIC)' },
  { value: 'wages', label: 'Retribuzioni contrattuali orarie' },
  { value: 'wages_ateco', label: 'Retribuzioni orarie per settore ATECO' },
]

const FREQ_OPTIONS = [
  { value: 'monthly', label: 'Mensile' },
  { value: 'quarterly', label: 'Trimestrale' },
  { value: 'annual', label: 'Annuale' },
]

function SdmxChip({ query }: { query: SavedQuery }) {
  const strat = query.end_period_strategy || "last_month_end"
  const badge = strat === "last_month_end" ? { label: "◷", title: "Auto: fine mese precedente", bg: "var(--color-bg-success)", color: "var(--color-text-success)" }
    : strat === "today" ? { label: "◷", title: "Auto: oggi", bg: "var(--color-bg-info)", color: "var(--color-text-info)" }
    : null
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginLeft: 6, verticalAlign: 'middle' }}>
      <span
        title={query.dataflow_id}
        style={{
          fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 6,
          background: 'var(--color-bg-info)', color: 'var(--color-text-info)',
          whiteSpace: 'nowrap',
        }}
      >SDMX</span>
      {badge && (
        <span
          title={badge.title}
          style={{
            fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 6,
            background: badge.bg, color: badge.color, whiteSpace: 'nowrap',
          }}
        >{badge.label}</span>
      )}
    </span>
  )
}

function QueryActions({ query, running, onRun, onManage }: {
  query: SavedQuery
  running: boolean
  onRun: (q: SavedQuery) => void
  onManage: (q: SavedQuery) => void
}) {
  return (
    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
      <button
        title="Riscarica dati"
        onClick={e => { e.stopPropagation(); onRun(query) }}
        disabled={running}
        style={{
          padding: '6px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1,
          border: '1px solid var(--color-border)', background: 'var(--color-bg-card)',
          color: 'var(--color-text-secondary)', cursor: running ? 'not-allowed' : 'pointer',
          opacity: running ? 0.5 : 1,
        }}
      >⟳</button>
      <button
        title="Aggiorna o elimina query"
        onClick={e => { e.stopPropagation(); onManage(query) }}
        style={{
          padding: '6px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1,
          border: '1px solid var(--color-border)', background: 'var(--color-bg-card)',
          color: 'var(--color-text-secondary)', cursor: 'pointer',
        }}
      >✎</button>
    </div>
  )
}

function ImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [groupKey, setGroupKey] = useState('ppi')
  const [freq, setFreq] = useState('monthly')

  const handleUpload = async () => {
    if (!file) return
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const form = new FormData()
      form.append('file', file)
      const params = new URLSearchParams({ group_key: groupKey, freq_param: freq })
      const res = await fetch(`/api/v1/indices/import-csv?${params}`, {
        method: 'POST',
        body: form,
      })
      if (!res.ok) {
        const txt = await res.text()
        throw new Error(txt || 'Errore importazione')
      }
      const data = await res.json()
      const d = data.details
      setResult(`✓ Importato: ${d.added} aggiunte, ${d.updated} aggiornate, ${d.skipped} saltate, ${d.errors} errori. ${d.series_created} nuove serie create.`)
      onImported()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      background: 'var(--color-overlay)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', overflowY: 'auto', padding: '24px 16px',
    }}>
      <div style={{
        background: 'var(--color-bg-card)', borderRadius: 12, padding: 28, minWidth: 460,
        maxWidth: 540, width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column',
        boxShadow: '0 4px 24px var(--color-shadow-heavy)', margin: 'auto',
      }}>
        <h3 style={{ margin: '0 0 16px', fontSize: 18, color: 'var(--color-text-primary)', flexShrink: 0, position: 'sticky', top: 0, background: 'var(--color-bg-card)', zIndex: 1, paddingBottom: 8 } }>Importa CSV ISTAT</h3>
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 16, lineHeight: 1.6 }}>
          <p style={{ marginBottom: 12 }}>
            Scarica il file CSV{' '}
            <a
              href="https://www.istat.it/notizia/il-nuovo-codice-dei-contratti-pubblici-d-lgs-31-marzo-2023-n-36-art-60/"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--color-text-info)', textDecoration: 'underline' }}
            >
              dal Portale ISTAT
            </a>
            .
          </p>
          <p style={{ marginTop: 4, fontSize: 12, color: 'var(--color-text-muted)' }}>Se il CSV contiene la colonna DATAFLOW la configurazione viene rilevata automaticamente.</p>
        </div>

        <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
          <div style={{ flex: 1 }}>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>Tipo dati</label>
            <select value={groupKey} onChange={e => setGroupKey(e.target.value)} style={{ width: '100%', padding: '8px 10px', fontSize: 13, border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' }}>
              {GROUP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>Frequenza</label>
            <select value={freq} onChange={e => setFreq(e.target.value)} style={{ padding: '8px 10px', fontSize: 13, border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' }}>
              {FREQ_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        </div>

        <input ref={inputRef} type="file" accept=".csv" onChange={e => setFile(e.target.files?.[0] || null)} style={{ marginBottom: 16, color: 'var(--color-text-primary)' }} />
        {file && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 12 }}>{file.name} ({(file.size / 1024).toFixed(1)} KB)</p>}
        {error && <div style={{ padding: '8px 12px', background: 'var(--color-bg-error)', color: 'var(--color-text-error)', borderRadius: 8, marginBottom: 12, fontSize: 13, whiteSpace: 'pre-wrap' }}>{error}</div>}
        {result && <div style={{ padding: '8px 12px', background: 'var(--color-bg-success)', color: 'var(--color-text-success)', borderRadius: 8, marginBottom: 12, fontSize: 13, whiteSpace: 'pre-wrap' }}>{result}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexShrink: 0, position: 'sticky', bottom: 0, background: 'var(--color-bg-card)', zIndex: 1, paddingTop: 12, borderTop: '1px solid var(--color-border)', marginTop: 12 }}>
          <button onClick={onClose} style={{ padding: '8px 20px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 14, color: 'var(--color-text-secondary)' }}>Chiudi</button>
          <button onClick={handleUpload} disabled={!file || loading} style={{ padding: '8px 20px', borderRadius: 8, border: 'none', background: !file || loading ? 'var(--color-text-light)' : 'var(--color-primary)', color: '#fff', cursor: !file || loading ? 'not-allowed' : 'pointer', fontSize: 14, fontWeight: 600 }}>{loading ? 'Importazione...' : 'Importa CSV'}</button>
        </div>
      </div>
    </div>
  )
}

function SdmxModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [url, setUrl] = useState('')
  const [strategy, setStrategy] = useState<"fixed" | "last_month_end" | "today">("last_month_end")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<string | null>(null)

  const FREQ_LABELS: Record<string, string> = {
    monthly: 'mensile',
    quarterly: 'trimestrale',
    annual: 'annuale',
  }

  const parseErrorDetail = async (res: Response): Promise<string> => {
    let detail = await res.text()
    try {
      const j: unknown = JSON.parse(detail)
      if (j && typeof j === 'object' && 'detail' in j) {
        const raw = (j as { detail?: unknown }).detail
        if (typeof raw === 'string' && raw) detail = raw
      }
    } catch { /* body non JSON: usa il testo grezzo */ }
    return detail || 'Errore importazione'
  }

  const showResult = (job: ImportJob) => {
    const d = job.result?.details
    if (!d) throw new Error('Risultato import mancante')
    const detected = d.dataflow_matched
      ? ` Dataflow rilevato: ${d.dataflow_id}.`
      : ` Dataflow non in configurazione: importato come "${d.group_key}" (${d.frequency ? FREQ_LABELS[d.frequency] || d.frequency : ''}).`
    const adjusted = d.frequency_adjusted ? ` Frequenza corretta: ${d.frequency_adjusted}.` : ''
    setResult(`✓ Importato: ${d.added} aggiunte, ${d.updated} aggiornate, ${d.skipped} saltate, ${d.errors} errori. ${d.series_created} nuove serie create.${detected}${adjusted}`)
    onImported()
  }

  const handleImport = async () => {
    if (!url.trim() || loading) return
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const res = await fetch('/api/v1/indices/import-sdmx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), end_period_strategy: strategy }),
      })
      if (!res.ok) throw new Error(await parseErrorDetail(res))
      const data = await res.json()
      if (data.job_id) {
        showResult(await pollImportJob(data.job_id))
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      background: 'var(--color-overlay)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', overflowY: 'auto', padding: '24px 16px',
    }}>
      <div style={{
        background: 'var(--color-bg-card)', borderRadius: 12, padding: 28, minWidth: 480,
        maxWidth: 620, width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column',
        boxShadow: '0 4px 24px var(--color-shadow-heavy)', margin: 'auto',
      }}>
        <h3 style={{ margin: '0 0 16px', fontSize: 18, color: 'var(--color-text-primary)', flexShrink: 0, position: 'sticky', top: 0, background: 'var(--color-bg-card)', zIndex: 1, paddingBottom: 8 } }>Importa Query SDMX</h3>
        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 16, lineHeight: 1.6 }}>
          <p style={{ marginBottom: 8 }}>
            Copia l'URL <strong>Data</strong> dalla sezione{' '}
            <a
              href="https://esploradati.istat.it/databrowser/"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--color-text-info)', textDecoration: 'underline' }}
            >
              Query SDMX
            </a>{' '}
            di esploradati.istat.it/databrowser.
          </p>
          <p style={{ marginBottom: 8, fontSize: 12, color: 'var(--color-text-muted)' }}>
            Esempio:{' '}
            <span style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
              https://esploradati.istat.it/SDMXWS/rest/data/IT1,145_376_DF_DCSC_PREZPRODSERV_1_7,1.0/Q..../ALL/?detail=full&amp;startPeriod=2024-01-01&amp;endPeriod=2026-03-31&amp;dimensionAtObservation=TIME_PERIOD
            </span>
          </p>
          <p style={{ marginBottom: 0, fontSize: 12, color: 'var(--color-text-warning)' }}>
            Istat consente 5 query/minuto per IP: l'importazione può richiedere fino a ~1 minuto.
          </p>
        </div>

        <textarea
          value={url}
          onChange={e => setUrl(e.target.value)}
          placeholder="https://esploradati.istat.it/SDMXWS/rest/data/…"
          rows={4}
          style={{
            width: '100%', padding: '10px 12px', fontSize: 12, fontFamily: 'monospace',
            border: '1px solid var(--color-border)', borderRadius: 8,
            background: 'var(--color-bg-card)', color: 'var(--color-text-primary)',
            resize: 'vertical', boxSizing: 'border-box', marginBottom: 16,
          }}
        />

        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: 'var(--color-text-primary)' }}>Strategia date (endPeriod)</div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 6, cursor: 'pointer' }}>
            <input type="radio" name="sdmx-strategy" checked={strategy === "last_month_end"} onChange={() => setStrategy("last_month_end")} />
            <span>Automatica: fine mese precedente (consigliata)</span>
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 6, cursor: 'pointer' }}>
            <input type="radio" name="sdmx-strategy" checked={strategy === "today"} onChange={() => setStrategy("today")} />
            <span>Automatica: oggi</span>
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
            <input type="radio" name="sdmx-strategy" checked={strategy === "fixed"} onChange={() => setStrategy("fixed")} />
            <span>Fissa (usa date salvate)</span>
          </label>
        </div>

        {loading && (
          <div style={{
            padding: '8px 12px', borderRadius: 8, marginBottom: 12, fontSize: 13,
            background: 'var(--color-bg-offset)', color: 'var(--color-text-secondary)',
          }}>
            Importazione in corso — Istat può impiegare anche 5-10 minuti per query
            con dimensioni non filtrate. Puoi chiudere la finestra: l'import continua
            in background.
          </div>
        )}
        {error && <div style={{ padding: '8px 12px', background: 'var(--color-bg-error)', color: 'var(--color-text-error)', borderRadius: 8, marginBottom: 12, fontSize: 13, whiteSpace: 'pre-wrap' }}>{error}</div>}
        {result && <div style={{ padding: '8px 12px', background: 'var(--color-bg-success)', color: 'var(--color-text-success)', borderRadius: 8, marginBottom: 12, fontSize: 13, whiteSpace: 'pre-wrap' }}>{result}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexShrink: 0, position: 'sticky', bottom: 0, background: 'var(--color-bg-card)', zIndex: 1, paddingTop: 12, borderTop: '1px solid var(--color-border)', marginTop: 12 }}>
          <button onClick={onClose} style={{ padding: '8px 20px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 14, color: 'var(--color-text-secondary)' }}>Chiudi</button>
          <button onClick={handleImport} disabled={!url.trim() || loading} style={{ padding: '8px 20px', borderRadius: 8, border: 'none', background: !url.trim() || loading ? 'var(--color-text-light)' : 'var(--color-primary)', color: '#fff', cursor: !url.trim() || loading ? 'not-allowed' : 'pointer', fontSize: 14, fontWeight: 600 }}>{loading ? 'Importazione in corso...' : 'Importa'}</button>
        </div>
      </div>
    </div>
  )
}

function ClearIndexModal({ series, onClose, onCleared }: { series: Series; onClose: () => void; onCleared: () => void }) {
  const [step, setStep] = useState<1 | 2>(1)
  const [understood, setUnderstood] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const parseErrorDetail = async (res: Response): Promise<string> => {
    let detail = await res.text()
    try {
      const j: unknown = JSON.parse(detail)
      if (j && typeof j === 'object' && 'detail' in j) {
        const raw = (j as { detail?: unknown }).detail
        if (typeof raw === 'string' && raw) detail = raw
      }
    } catch { /* body non JSON: usa il testo grezzo */ }
    return detail || 'Errore operazione'
  }

  const doClear = async () => {
    if (!understood || loading) return
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/v1/indices/${encodeURIComponent(series.id)}/observations`, { method: 'DELETE' })
      if (!res.ok) throw new Error(await parseErrorDetail(res))
      onCleared()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  const dangerBtn: React.CSSProperties = {
    padding: '8px 20px', borderRadius: 8, border: 'none',
    background: step === 1 ? 'var(--color-primary)' : 'var(--color-text-error)',
    color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600,
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1100,
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      background: 'var(--color-overlay)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', overflowY: 'auto', padding: '24px 16px',
    }}>
      <div style={{
        background: 'var(--color-bg-card)', borderRadius: 12, padding: 28, minWidth: 460,
        maxWidth: 560, width: '100%', maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column',
        boxShadow: '0 4px 24px var(--color-shadow-heavy)', margin: 'auto',
      }}>
        <h3 style={{ margin: '0 0 12px', fontSize: 18, color: 'var(--color-text-error)' }}>
          {step === 1 ? 'Svuota indice' : 'Conferma definitiva'}
        </h3>

        {step === 1 ? (
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.6, marginBottom: 16 }}>
            <p style={{ marginBottom: 8 }}>
              Stai per svuotare l'indice:
            </p>
            <p style={{ marginBottom: 8, fontFamily: 'monospace', fontSize: 12, color: 'var(--color-text-primary)' }}>
              {series.id}
            </p>
            <p style={{ marginBottom: 8 }}>{series.name}</p>
            <p style={{ marginBottom: 0, color: 'var(--color-text-warning)' }}>
              Verranno eliminate <strong>{series.observation_count}</strong> osservazioni.
              La serie resta, ma vuota.
            </p>
          </div>
        ) : (
          <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.6, marginBottom: 16 }}>
            <p style={{ marginBottom: 8 }}>
              Ultimo passaggio: l'operazione è <strong>irreversibile</strong>. Le{' '}
              <strong>{series.observation_count}</strong> osservazioni dell'indice{' '}
              <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{series.id}</span>{' '}
              saranno cancellate definitivamente.
            </p>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={understood} onChange={e => setUnderstood(e.target.checked)} />
              <span>Ho capito: la cancellazione è irreversibile</span>
            </label>
          </div>
        )}

        {error && <div style={{ padding: '8px 12px', background: 'var(--color-bg-error)', color: 'var(--color-text-error)', borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexShrink: 0, position: 'sticky', bottom: 0, background: 'var(--color-bg-card)', zIndex: 1, paddingTop: 12, borderTop: '1px solid var(--color-border)', marginTop: 12 }}>
          <button onClick={onClose} style={{ padding: '8px 20px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 14, color: 'var(--color-text-secondary)' }}>Annulla</button>
          {step === 1 ? (
            <button onClick={() => setStep(2)} style={dangerBtn}>Continua</button>
          ) : (
            <button onClick={doClear} disabled={!understood || loading} style={{
              ...dangerBtn,
              background: !understood || loading ? 'var(--color-text-light)' : 'var(--color-text-error)',
              cursor: !understood || loading ? 'not-allowed' : 'pointer',
            }}>{loading ? 'Svuotamento...' : 'Svuota indice'}</button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function IstatCatalog() {
  const [groups, setGroups] = useState<Group[]>([])
  const [selectedGroup, setSelectedGroup] = useState<string>('')
  const [seriesList, setSeriesList] = useState<Series[]>([])
  const [expanded, setExpanded] = useState<string | null>(null)
  const [obsDir, setObsDir] = useState<'asc' | 'desc'>('asc')
  const [loading, setLoading] = useState(true)
  const [loadingSeries, setLoadingSeries] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [showSdmx, setShowSdmx] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [clearTarget, setClearTarget] = useState<Series | null>(null)
  const [manageTarget, setManageTarget] = useState<SavedQuery | null>(null)
  const [runState, setRunState] = useState<{ query: SavedQuery; status: 'running' | 'done' | 'error'; message?: string } | null>(null)
  const [backfilling, setBackfilling] = useState(false)
  const [backfillResult, setBackfillResult] = useState<{
    status: 'done' | 'error'
    text: string
    skipped?: Array<{ id: string; reason: string }>
    queryIds?: string[]
  } | null>(null)
  const [showSkippedDetails, setShowSkippedDetails] = useState(false)
  const [backfillConfirmOpen, setBackfillConfirmOpen] = useState(false)
  const [backfillOverwrite, setBackfillOverwrite] = useState(false)
  const [backfillPreview, setBackfillPreview] = useState<{
    loading: boolean
    backfilled: number
    total: number
    skipped: Array<{ id: string; reason: string }>
    error?: string
  } | null>(null)
  const [batchState, setBatchState] = useState<{
    running: boolean
    text?: string
    error?: string
  } | null>(null)
  const [sampleState, setSampleState] = useState<{
    running: boolean
    text?: string
    error?: string
    results?: Array<{
      query_id: string
      dataflow_id: string | null
      key_part: string | null
      status_code: number | null
      ok: boolean
      detail: string
    }>
  } | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [showMissingOnly, setShowMissingOnly] = useState(false)
  const [searchResults, setSearchResults] = useState<SearchHit[]>([])
  const [searching, setSearching] = useState(false)
  const [searchGroupCache, setSearchGroupCache] = useState<Record<string, Series[]>>({})
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sdmxDeepLinkOpened = useRef(false)
  const searchActive = searchQuery.trim().length > 0
  const missingQueriesCount = useMemo(() => seriesList.reduce((acc, s) => acc + (s.saved_query ? 0 : 1), 0), [seriesList])
  const mappableMissingCount = useMemo(
    () => seriesList.reduce((acc, s) => acc + (!s.saved_query && s.sdmx_mappable !== false ? 1 : 0), 0),
    [seriesList],
  )
  const noMissingAndNoOverwrite = mappableMissingCount === 0 && !backfillOverwrite
  const visibleSeriesList = showMissingOnly ? seriesList.filter(s => !s.saved_query) : seriesList
  const visibleGroups = groups.filter(g => g.observation_count > 0)
  const [searchParams] = useSearchParams()
  useEffect(() => { const q = searchParams.get("q"); if (q) setSearchQuery(q); if (searchParams.get("sdmxImport") === "1" && !sdmxDeepLinkOpened.current) { sdmxDeepLinkOpened.current = true; setShowSdmx(true) } }, [searchParams])
  const parseErrorDetail = async (res: Response): Promise<string> => {
    let detail = await res.text()
    try {
      const j: unknown = JSON.parse(detail)
      if (j && typeof j === 'object' && 'detail' in j) {
        const raw = (j as { detail?: unknown }).detail
        if (typeof raw === 'string' && raw) detail = raw
      }
    } catch { /* body non JSON: usa il testo grezzo */ }
    return detail || 'Errore operazione'
  }

  const handleRunQuery = async (query: SavedQuery) => {
    if (runState?.status === 'running' && runState.query.id === query.id) return
    setRunState({ query, status: 'running' })
    try {
      const res = await fetch(`/api/v1/indices/saved-queries/${encodeURIComponent(query.id)}/run`, { method: 'POST' })
      if (!res.ok) throw new Error(await parseErrorDetail(res))
      const data = await res.json()
      const job = await pollImportJob(data.job_id)
      const d = job.result?.details
      if (!d) throw new Error('Risultato import mancante')
      let suffix = ""
      if (data && typeof data === "object" && "resolved_meta" in data && data.resolved_meta && typeof data.resolved_meta === "object" && "endPeriod" in data.resolved_meta) {
        const ep = data.resolved_meta.endPeriod
        if (typeof ep === "string" && ep && data.url !== data.original_url) suffix = ` (endPeriod aggiornato a ${ep})`
      }
      setRunState({
        query,
        status: 'done',
        message: `Riscaricata "${query.dataflow_id}": ${d.added} aggiunte, ${d.updated} aggiornate, ${d.skipped} saltate, ${d.errors} errori. ${d.series_created} nuove serie create.${suffix}`,
      })
      setReloadKey(k => k + 1)
    } catch (e: unknown) {
      setRunState({ query, status: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }

  const loadBackfillPreview = async (overwrite: boolean) => {
    if (!selectedGroup) return
    setBackfillPreview({ loading: true, backfilled: 0, total: 0, skipped: [] })
    try {
      const q = `/api/v1/indices/backfill-queries?classification_ref=${encodeURIComponent(selectedGroup)}&dry_run=true${overwrite ? '&overwrite=true' : ''}`
      const res = await fetch(q, { method: 'POST' })
      if (!res.ok) throw new Error(await parseErrorDetail(res))
      const j = await res.json() as { total: number; backfilled: number; skipped: Array<{ id: string; reason: string }> }
      setBackfillPreview({ loading: false, total: j.total, backfilled: j.backfilled, skipped: j.skipped || [] })
    } catch (e: unknown) {
      setBackfillPreview({
        loading: false,
        total: 0,
        backfilled: 0,
        skipped: [],
        error: e instanceof Error ? e.message : String(e),
      })
    }
  }

  const openBackfillModal = (overwrite: boolean) => {
    setBackfillOverwrite(overwrite)
    setBackfillConfirmOpen(true)
    void loadBackfillPreview(overwrite)
  }

  const handleBackfill = async () => {
    if (!selectedGroup || backfilling) return
    if (noMissingAndNoOverwrite) {
      setBackfillConfirmOpen(false)
      setBackfillResult({ status: 'done', text: 'Nessuna query mappabile mancante nel gruppo selezionato.' })
      return
    }
    setBackfillConfirmOpen(false)
    setBackfilling(true)
    setBackfillResult(null)
    setShowSkippedDetails(false)
    setBatchState(null)
    try {
      const q = `/api/v1/indices/backfill-queries?classification_ref=${encodeURIComponent(selectedGroup)}${backfillOverwrite ? '&overwrite=true' : ''}`
      const res = await fetch(q, { method: 'POST' })
      if (!res.ok) throw new Error(await parseErrorDetail(res))
      const j = await res.json() as {
        total: number
        backfilled: number
        skipped: Array<{ id: string; reason: string }>
        query_ids?: string[]
      }
      setBackfillResult({
        status: 'done',
        text: `${backfillOverwrite ? 'Aggiornate' : 'Popolate'} ${j.backfilled} serie su ${j.total} (saltate ${j.skipped.length}).`,
        skipped: j.skipped || [],
        queryIds: j.query_ids || [],
      })
      setReloadKey(k => k + 1)
      setSearchGroupCache(c => { const n = { ...c }; delete n[selectedGroup]; return n })
    } catch (e: unknown) {
      setBackfillResult({ status: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBackfilling(false)
    }
  }

  const handleRunBatch = async (queryIds: string[]) => {
    if (!queryIds.length || batchState?.running) return
    setBatchState({ running: true, text: `Avvio coda su ${queryIds.length} query (max 3/min)...` })
    try {
      const res = await fetch('/api/v1/indices/saved-queries/run-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query_ids: queryIds }),
      })
      if (!res.ok) throw new Error(await parseErrorDetail(res))
      const { job_id } = await res.json() as { job_id: string }
      const deadline = Date.now() + Math.max(15 * 60 * 1000, queryIds.length * 30 * 1000)
      while (Date.now() < deadline) {
        await new Promise<void>(r => setTimeout(r, 2500))
        const jr = await fetch(`/api/v1/indices/import-jobs/${encodeURIComponent(job_id)}`)
        if (!jr.ok) throw new Error('Errore nel controllo stato batch')
        const job = await jr.json() as {
          status: string
          error?: string | null
          progress?: { done: number; total: number; succeeded: number; failed: number; added: number; updated: number } | null
          result?: { total: number; succeeded: number; failed: number; added: number; updated: number } | null
        }
        if (job.progress) {
          const p = job.progress
          setBatchState({
            running: true,
            text: `Esecuzione ${p.done}/${p.total} (ok: ${p.succeeded}, errori: ${p.failed}, +${p.added} aggiunte, ${p.updated} aggiornate)...`,
          })
        }
        if (job.status === 'done') {
          const r = job.result
          setBatchState({
            running: false,
            text: r
              ? `Verifica completata: ${r.succeeded}/${r.total} riuscite, ${r.failed} fallite (+${r.added} aggiunte, ${r.updated} aggiornate).`
              : 'Verifica completata.',
          })
          setReloadKey(k => k + 1)
          return
        }
        if (job.status === 'error') {
          throw new Error(job.error || 'Errore esecuzione batch')
        }
      }
      throw new Error('Tempo scaduto durante esecuzione batch')
    } catch (e: unknown) {
      setBatchState({ running: false, error: e instanceof Error ? e.message : String(e) })
    }
  }

  const handleTestSample = async (queryIds: string[]) => {
    if (!queryIds.length || sampleState?.running) return
    const count = Math.min(3, queryIds.length)
    setSampleState({ running: true, text: `Test a campione su ${count} query (max 3/min)...` })
    try {
      const res = await fetch('/api/v1/indices/saved-queries/test-sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query_ids: queryIds, sample_size: count }),
      })
      if (!res.ok) throw new Error(await parseErrorDetail(res))
      const { job_id } = await res.json() as { job_id: string }
      const deadline = Date.now() + 5 * 60 * 1000
      while (Date.now() < deadline) {
        await new Promise<void>(r => setTimeout(r, 2000))
        const jr = await fetch(`/api/v1/indices/import-jobs/${encodeURIComponent(job_id)}`)
        if (!jr.ok) throw new Error('Errore controllo test a campione')
        const job = await jr.json() as {
          status: string
          error?: string | null
          progress?: { done: number; total: number; ok_count: number; error_count: number } | null
          result?: {
            total: number
            ok_count: number
            error_count: number
            results: Array<{
              query_id: string
              dataflow_id: string | null
              key_part: string | null
              status_code: number | null
              ok: boolean
              detail: string
            }>
          } | null
        }
        if (job.progress) {
          setSampleState({
            running: true,
            text: `Test a campione ${job.progress.done}/${job.progress.total} (200 OK: ${job.progress.ok_count}, errori: ${job.progress.error_count})...`,
          })
        }
        if (job.status === 'done') {
          const r = job.result
          setSampleState({
            running: false,
            text: r ? `Test a campione completato: ${r.ok_count}/${r.total} con HTTP 200 OK.` : 'Test completato.',
            results: r?.results || [],
          })
          return
        }
        if (job.status === 'error') {
          throw new Error(job.error || 'Errore test a campione')
        }
      }
      throw new Error('Tempo scaduto durante il test a campione')
    } catch (e: unknown) {
      setSampleState({ running: false, error: e instanceof Error ? e.message : String(e) })
    }
  }

  useEffect(() => {
    setLoading(true)
    fetch('/api/v1/indices/groups')
      .then(r => r.json())
      .then((data: Group[]) => {
        data.sort((a, b) => {
          const ai = PINNED.indexOf(a.key)
          const bi = PINNED.indexOf(b.key)
          return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
        })
        setGroups(data)
        const visible = data.filter(g => g.observation_count > 0)
        setSelectedGroup(prev => {
          if (visible.some(g => g.key === prev)) return prev
          return visible.length > 0 ? visible[0].key : ''
        })
      })
      .catch(() => setGroups([]))
      .finally(() => setLoading(false))
  }, [reloadKey])

  useEffect(() => {
    if (!selectedGroup) return
    setLoadingSeries(true)
    setExpanded(null)
    fetch(`/api/v1/indices/by-group/${encodeURIComponent(selectedGroup)}`)
      .then(r => r.json())
      .then(data => setSeriesList(data))
      .catch(() => setSeriesList([]))
      .finally(() => setLoadingSeries(false))
  }, [selectedGroup, reloadKey])

  useEffect(() => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current)
    if (!searchActive) {
      setSearchResults([])
      setSearching(false)
      setExpanded(null)
      return
    }
    searchTimeout.current = setTimeout(() => {
      setSearching(true)
      fetch(`/api/v1/indices/search?q=${encodeURIComponent(searchQuery.trim())}`)
        .then(r => r.json())
        .then(data => setSearchResults(data))
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false))
    }, 250)
  }, [searchQuery, searchActive])

  useEffect(() => {
    if (!searchActive || !expanded) return
    const hit = searchResults.find(r => r.id === expanded)
    const groupRef = hit?.classification_ref ?? ''
    if (!groupRef) return
    if (searchGroupCache[groupRef]) return
    fetch(`/api/v1/indices/by-group/${encodeURIComponent(groupRef)}`)
      .then(r => r.json())
      .then(data => setSearchGroupCache(c => ({ ...c, [groupRef]: data })))
      .catch(() => setSearchGroupCache(c => ({ ...c, [groupRef]: [] })))
  }, [expanded, searchActive, searchResults, searchGroupCache])

  return (
    <div>
      <div style={{
        background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, marginBottom: 16,
        boxShadow: '0 1px 3px var(--color-shadow)',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h2 style={{ margin: '0 0 4px', fontSize: 20 }}>Indici ISTAT</h2>
            <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: 14 }}>Serie storiche indici ISTAT per la revisione prezzi</p>
            <p style={{ margin: '8px 0 0', fontSize: 13 }}>
              <Link to="/catalogs/sdmx-queries" style={{ color: 'var(--color-text-info)', textDecoration: 'underline' }}>Cerchi tutte le query salvate? Vai al Registro SDMX →</Link>
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {selectedGroup && (
              mappableMissingCount > 0 ? (
                <button
                  onClick={() => openBackfillModal(false)}
                  disabled={backfilling}
                  style={{
                    padding: '10px 20px', borderRadius: 8, border: '1px solid var(--color-warning, #d97706)',
                    background: 'var(--color-bg-card)', color: 'var(--color-warning, #d97706)', cursor: 'pointer', fontSize: 14, fontWeight: 600,
                    opacity: backfilling ? 0.6 : 1,
                  }}
                >{backfilling ? 'Popolamento...' : `Popola query mancanti (${mappableMissingCount})`}</button>
              ) : seriesList.length > 0 ? (
                <button
                  onClick={() => openBackfillModal(true)}
                  disabled={backfilling}
                  style={{
                    padding: '10px 20px', borderRadius: 8, border: '1px solid var(--color-border)',
                    background: 'var(--color-bg-card)', color: 'var(--color-text-secondary)', cursor: 'pointer', fontSize: 14, fontWeight: 500,
                    opacity: backfilling ? 0.6 : 1,
                  }}
                  title="Rigenera le query SDMX del gruppo secondo i template attuali"
                >{backfilling ? 'Aggiornamento...' : 'Rigenera query SDMX'}</button>
              ) : null
            )}
            <button onClick={() => setShowSdmx(true)} style={{
              padding: '10px 20px', borderRadius: 8, border: 'none',
              background: 'var(--color-primary)', color: 'var(--color-primary-text)', cursor: 'pointer', fontSize: 14, fontWeight: 600,
            }}>Importa Query SDMX</button>
            <button onClick={() => setShowImport(true)} style={{
              padding: '10px 20px', borderRadius: 8, border: '1px solid var(--color-border)',
              background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', cursor: 'pointer', fontSize: 14, fontWeight: 600,
            }}>Importa CSV</button>
          </div>
        </div>

        <div style={{ padding: "14px 16px", borderRadius: 12, border: "1px solid var(--color-border-light)", background: "var(--color-bg-muted)", display: "flex", flexDirection: "column", gap: 10, marginBottom: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--color-text-muted)" }}>Dove cercare su EsploraDati (TOL e tabelle D2/D3)</div>
          <div style={{ fontSize: 12, lineHeight: 1.5, color: "var(--color-text-secondary)" }}>
            Parti da queste 5 tabelle EsploraDati e filtra per il codice della tabella (ATECO/ECOICOP/TOL). Copia il template SDMX per evitare 422 <code style={{ fontFamily: "monospace", fontSize: 11 }}>unfiltered_dimensions</code> (IR usa <code style={{ fontFamily: "monospace", fontSize: 11 }}>WAGE_E_2021.N.10</code>, TOL usa <code style={{ fontFamily: "monospace", fontSize: 11 }}>INDTOL_CST_2022.N</code>).
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(175px,1fr))", gap: 8 }}>
            {(["PPI", "PPS", "IR", "PC", "TOL"] as ExplorerIndexType[]).map(t => {
              const leaf = EXPLORER_LEAF_URLS[t]
              const rawCode = extractCodeForTemplate(searchQuery)
              const code = rawCode || ""
              const sdmx = code ? sdmxTemplateFor(t, code) : sdmxTemplateFor(t, t === "TOL" ? "PAV_BITCONG" : "263")
              return (
                <div key={t} style={{ minWidth: 0, padding: "10px 12px", borderRadius: 10, background: "var(--color-bg-card)", border: "1px solid var(--color-border-light)" }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--color-text-primary)" }}>{EXPLORER_LABELS[t]}</div>
                  <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginTop: 2, fontFamily: "monospace" }}>{DATAFLOW_BY_TYPE[t]}</div>
                  <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                    <a href={leaf} target="_blank" rel="noopener noreferrer" title="Apri tabella su EsploraDati" style={{ display: "inline-block", padding: "2px 6px", borderRadius: 6, border: "1px solid var(--color-border-light)", background: "var(--color-bg-muted)", fontSize: 10, cursor: "pointer", color: "var(--color-text-primary)", textDecoration: "none", fontWeight: 600 }}>Apri EsploraDati ↗</a>
                  </div>
                  <div style={{ fontSize: 10, color: "var(--color-text-light)", marginTop: 4, fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={sdmx}>{sdmx}</div>
                  {t === "IR" && <div style={{ fontSize: 10, color: "var(--color-text-warning)", marginTop: 2 }}>WAGE_E_2021, grezzo (N), dipendenti (10)</div>}
                  {t === "PC" && <div style={{ fontSize: 10, color: "var(--color-text-warning)", marginTop: 2 }}>Filtra MISURA=4 (numero indice), base 2025 dal 2026-01</div>}
                  {t === "PPI" && <div style={{ fontSize: 10, color: "var(--color-text-light)" }}>Tabella diretta: 145_360…</div>}
                  {t === "PPS" && <div style={{ fontSize: 10, color: "var(--color-text-light)" }}>Tabella diretta: 145_376… trimestrale Q</div>}
                  {t === "TOL" && <div style={{ fontSize: 10, color: "var(--color-text-warning)", marginTop: 2 }}>INDTOL_CST_2022, grezzo (N), base 2022=100, mensile M</div>}
                </div>
              )
            })}
          </div>
          <div style={{ fontSize: 11, color: "var(--color-text-muted)", lineHeight: 1.4 }}>
            Suggerimento: digita un codice (es. <code>263</code>, <code>951</code>, <code>0117</code>) nella ricerca sotto — il template SDMX si aggiorna e la tabella “Risultati ricerca” filtra <code>ISTAT_*</code> localmente. Se il risultato è vuoto, usa la tabella EsploraDati corrispondente e filtra ATECO/ECOICOP lì, poi copia Query SDMX → Incolla in “Importa Query SDMX”.
          </div>
        </div>
        <input
          type="text"
          placeholder="Cerca indice per nome o codice…"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          style={{
            width: '100%', boxSizing: 'border-box', padding: '10px 14px', fontSize: 14,
            border: '1px solid var(--color-border)', borderRadius: 8, outline: 'none',
            background: 'var(--color-bg-input)', color: 'var(--color-text-primary)', marginBottom: 16,
          }}
        />

        {searchActive ? (
          <div style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>
            Ricerca attiva — risultati sopra. Cancella la ricerca per tornare ai gruppi.
          </div>
        ) : loading ? (
          <div style={{ color: 'var(--color-text-muted)' }}>Caricamento gruppi...</div>
        ) : visibleGroups.length === 0 ? (
          <div style={{ color: 'var(--color-text-light)', fontStyle: 'italic', fontSize: 13 }}>
            Nessun indice con dati — importa una query SDMX o un CSV per popolare gli indici.
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {visibleGroups.map(g => (
              <button
                key={g.key}
                onClick={() => setSelectedGroup(g.key)}
                style={{
                  padding: '6px 14px', borderRadius: 8, border: '1px solid #d1d5db',
                  background: selectedGroup === g.key ? 'var(--color-primary)' : 'var(--color-bg-card)',
                  color: selectedGroup === g.key ? '#fff' : 'var(--color-text-secondary)',
                  cursor: 'pointer', fontSize: 13,
                  fontWeight: PINNED.includes(g.key) ? (selectedGroup === g.key ? 700 : 600) : 400,
                }}
              >
                {GROUP_LABELS[g.key] || g.key}
                <span style={{ opacity: 0.6, marginLeft: 6 }}>({g.observation_count})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div style={{
        background: 'var(--color-bg-card)', padding: 24, borderRadius: 12,
        boxShadow: '0 1px 3px var(--color-shadow)',
      }}>
        {backfillResult && (
          <div style={{
            padding: '10px 14px', borderRadius: 8, marginBottom: 12, fontSize: 13,
            background: backfillResult.status === 'done' ? 'var(--color-bg-success)' : 'var(--color-bg-error)',
            color: backfillResult.status === 'done' ? 'var(--color-text-success)' : 'var(--color-text-error)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span>{backfillResult.text}</span>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {backfillResult.skipped && backfillResult.skipped.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSkippedDetails(v => !v)}
                    style={{
                      padding: '3px 8px', borderRadius: 6, border: '1px solid currentColor',
                      background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 11, fontWeight: 600,
                    }}
                  >
                    {showSkippedDetails ? 'Nascondi saltate' : `Vedi saltate (${backfillResult.skipped.length})`}
                  </button>
                )}
                {backfillResult.queryIds && backfillResult.queryIds.length > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={sampleState?.running || batchState?.running}
                      onClick={() => void handleTestSample(backfillResult.queryIds!)}
                      style={{
                        padding: '4px 10px', borderRadius: 6, border: '1px solid currentColor',
                        background: 'var(--color-bg-card)', color: 'var(--color-text-primary)',
                        cursor: (sampleState?.running || batchState?.running) ? 'not-allowed' : 'pointer', fontSize: 11, fontWeight: 600,
                        opacity: (sampleState?.running || batchState?.running) ? 0.6 : 1,
                      }}
                    >
                      {sampleState?.running
                        ? 'Test in corso...'
                        : `Test a campione (${Math.min(3, backfillResult.queryIds.length)})`}
                    </button>
                    <button
                      type="button"
                      disabled={batchState?.running || sampleState?.running}
                      onClick={() => void handleRunBatch(backfillResult.queryIds!)}
                      style={{
                        padding: '4px 10px', borderRadius: 6, border: 'none',
                        background: 'var(--color-primary)', color: 'var(--color-primary-text)',
                        cursor: (batchState?.running || sampleState?.running) ? 'not-allowed' : 'pointer', fontSize: 11, fontWeight: 600,
                        opacity: (batchState?.running || sampleState?.running) ? 0.6 : 1,
                      }}
                    >
                      {batchState?.running
                        ? 'Coda in corso...'
                        : `Verifica e scarica in coda (${backfillResult.queryIds.length} query · ~${Math.max(1, Math.ceil((backfillResult.queryIds.length * 20) / 60))} min)`}
                    </button>
                  </>
                )}
              </div>
            </div>
            {showSkippedDetails && backfillResult.skipped && backfillResult.skipped.length > 0 && (
              <div style={{ marginTop: 8, maxHeight: 140, overflowY: 'auto', fontSize: 11, fontFamily: 'monospace', opacity: 0.9 }}>
                {backfillResult.skipped.slice(0, 50).map((sk, i) => (
                  <div key={i}>{sk.id}: {sk.reason}</div>
                ))}
                {backfillResult.skipped.length > 50 && (
                  <div>… e altre {backfillResult.skipped.length - 50} serie</div>
                )}
              </div>
            )}
          </div>
        )}
        {batchState && (
          <div style={{
            padding: '8px 12px', borderRadius: 8, marginBottom: 12, fontSize: 13,
            background: batchState.error ? 'var(--color-bg-error)' : batchState.running ? 'var(--color-bg-offset)' : 'var(--color-bg-success)',
            color: batchState.error ? 'var(--color-text-error)' : batchState.running ? 'var(--color-text-secondary)' : 'var(--color-text-success)',
          }}>
            {batchState.error || batchState.text}
          </div>
        )}
        {sampleState && (
          <div style={{
            padding: '10px 14px', borderRadius: 8, marginBottom: 12, fontSize: 13,
            background: sampleState.error ? 'var(--color-bg-error)' : sampleState.running ? 'var(--color-bg-offset)' : 'var(--color-bg-card)',
            border: '1px solid var(--color-border-light)',
            color: sampleState.error ? 'var(--color-text-error)' : 'var(--color-text-primary)',
          }}>
            <div style={{ fontWeight: 600 }}>{sampleState.error || sampleState.text}</div>
            {sampleState.results && sampleState.results.length > 0 && (
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontFamily: 'monospace' }}>
                {sampleState.results.map(r => (
                  <div key={r.query_id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        padding: '1px 6px',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 700,
                        background: r.ok ? 'var(--color-bg-success)' : 'var(--color-bg-error)',
                        color: r.ok ? 'var(--color-text-success)' : 'var(--color-text-error)',
                      }}
                    >
                      {r.status_code != null ? `HTTP ${r.status_code}` : 'ERR'}
                    </span>
                    <span>{r.dataflow_id || '—'}</span>
                    <span style={{ color: 'var(--color-text-muted)' }}>{r.key_part || ''}</span>
                    <span>{r.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {runState && (
          <div style={{
            padding: '8px 12px', borderRadius: 8, marginBottom: 12, fontSize: 13, whiteSpace: 'pre-wrap',
            background: runState.status === 'done'
              ? 'var(--color-bg-success)'
              : runState.status === 'error' ? 'var(--color-bg-error)' : 'var(--color-bg-offset)',
            color: runState.status === 'done'
              ? 'var(--color-text-success)'
              : runState.status === 'error' ? 'var(--color-text-error)' : 'var(--color-text-secondary)',
          }}>
            {runState.status === 'running'
              ? `Riscaricamento query ${runState.query.dataflow_id} in corso — Istat può impiegare 5-10 minuti per query con dimensioni non filtrate. Puoi continuare a usare la pagina: il download continua in background.`
              : runState.status === 'done' ? `✓ ${runState.message}` : runState.message}
          </div>
        )}
        {searchActive ? (
          searching ? (
            <div style={{ color: 'var(--color-text-muted)' }}>Ricerca in corso...</div>
          ) : searchResults.length === 0 ? (
            <div style={{ color: 'var(--color-text-light)', fontStyle: 'italic' }}>
              Nessun risultato per "{searchQuery.trim()}".
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '2px solid #e5e7eb' }}>
                  <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600, width: 24 }}></th>
                  <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Serie</th>
                  <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Codice</th>
                  <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Frequenza</th>
                  <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Gruppo</th>
                  <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Osservazioni</th>
                  <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Query SDMX</th>
                </tr>
              </thead>
              <tbody>
                {searchResults.map(hit => {
                  const groupSeries = hit.classification_ref ? searchGroupCache[hit.classification_ref] : undefined
                  const full = groupSeries?.find(s => s.id === hit.id)
                  const expandedSeries = expanded === hit.id ? full : undefined
                  return (
                    <React.Fragment key={hit.id}>
                      <tr
                        onClick={() => setExpanded(expanded === hit.id ? null : hit.id)}
                        style={{
                          borderBottom: '1px solid #f3f4f6', cursor: 'pointer',
                          background: expanded === hit.id ? 'var(--color-bg-offset)' : undefined,
                        }}
                      >
                        <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                          {expanded === hit.id ? '▼' : '▶'}
                        </td>
                        <td style={{ padding: '10px 12px', fontWeight: 500 }} title={hit.ateco_label ? `[${getAtecoCode(hit.id, hit.classification_ref)}] ${hit.ateco_label}` : undefined}>
                          {hit.name}
                          {hit.ateco_label && (
                            <span style={{ color: 'var(--color-text-muted)', fontWeight: 400, fontSize: 12 }}> — {hit.ateco_label}</span>
                          )}
                          {hit.ecoicop_label && (
                            <div style={{ color: 'var(--color-text-muted)', fontWeight: 400, fontStyle: 'italic', fontSize: 12 }}>{hit.ecoicop_label}</div>
                          )}
                          {hit.saved_query && <SdmxChip query={hit.saved_query} />}
                        </td>
                        <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)', fontFamily: 'monospace' }} title={hit.ateco_label ? `[${getAtecoCode(hit.id, hit.classification_ref)}] ${hit.ateco_label}` : undefined}>{hit.id}</td>
                        <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)' }}>
                          {hit.frequency === 'quarterly' ? 'Trimestrale' : hit.frequency === 'monthly' ? 'Mensile' : hit.frequency === 'annual' ? 'Annuale' : hit.frequency}
                        </td>
                        <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)' }}>
                          {hit.classification_ref ? (GROUP_LABELS[hit.classification_ref] || hit.classification_ref) : '—'}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--color-text-muted)' }}>
                          {full ? full.observation_count : '—'}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                          {hit.saved_query ? (
                            <QueryActions
                              query={hit.saved_query}
                              running={runState?.status === 'running' && runState.query.id === hit.saved_query.id}
                              onRun={handleRunQuery}
                              onManage={setManageTarget}
                            />
                          ) : (
                            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center' }}>
                              {(() => {
                                const detectedType: ExplorerIndexType | null = hit.id.includes('_PPI_') ? 'PPI'
                                  : hit.id.includes('_PPS_') ? 'PPS'
                                  : hit.id.includes('_RCO_') || hit.id.includes('_IR_') ? 'IR'
                                  : hit.id.includes('_NIC_') || hit.id.includes('_PC_') ? 'PC'
                                  : hit.id.startsWith('FABABB') || hit.classification_ref === 'tol' ? 'TOL'
                                  : null
                                const leaf = detectedType ? EXPLORER_LEAF_URLS[detectedType] : null
                                return leaf ? (
                                  <a
                                    href={leaf}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={e => e.stopPropagation()}
                                    title="Apri tabella EsploraDati ISTAT per trovare la query"
                                    style={{
                                      padding: '3px 8px',
                                      borderRadius: 6,
                                      border: '1px solid var(--color-border)',
                                      background: 'var(--color-bg-muted)',
                                      fontSize: 11,
                                      color: 'var(--color-text-secondary)',
                                      textDecoration: 'none',
                                      fontWeight: 500,
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    EsploraDati ↗
                                  </a>
                                ) : null
                              })()}
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation()
                                  setShowSdmx(true)
                                }}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: 6,
                                  fontSize: 12,
                                  fontWeight: 600,
                                  border: '1px solid var(--color-border-info)',
                                  background: 'var(--color-bg-info)',
                                  color: 'var(--color-text-info)',
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap',
                                }}
                                title="Importa e associa la query SDMX per questo indice"
                              >
                                + Importa Query SDMX
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                      {expanded === hit.id && (
                        <tr>
                          <td colSpan={7} style={{ padding: '0 12px 12px 36px' }}>
                            {!expandedSeries ? (
                              <div style={{ color: 'var(--color-text-light)', fontStyle: 'italic', padding: 12 }}>
                                Caricamento osservazioni...
                              </div>
                            ) : expandedSeries.observations.length === 0 ? (
                              <div style={{ color: 'var(--color-text-light)', fontStyle: 'italic', padding: 12 }}>Nessuna osservazione</div>
                            ) : (
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                                <thead>
                                  <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                                    <th style={{ textAlign: 'left', padding: '4px 8px', color: 'var(--color-text-muted)', fontWeight: 600 }}>
                    <button
                      title="Ordina per periodo"
                      onClick={e => { e.stopPropagation(); setObsDir(prev => prev === 'asc' ? 'desc' : 'asc') }}
                      style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', font: 'inherit', textDecoration: 'underline' }}
                    >Periodo {obsDir === 'asc' ? '▲' : '▼'}</button>
                  </th>
                                    <th style={{ textAlign: 'right', padding: '4px 8px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Valore</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {sortObs(expandedSeries.observations, obsDir).map(o => (
                                    <tr key={o.period} style={{ borderBottom: '1px solid #f9fafb' }}>
                                      <td style={{ padding: '4px 8px' }}>{formatPeriod(o.period, expandedSeries.frequency)}</td>
                                      <td style={{ padding: '4px 8px', textAlign: 'right', fontFamily: 'monospace' }}>
                                        {formatItNumber(o.value, { decimals: 2 })}
                                        {!o.is_definitive && <span style={{ color: 'var(--color-text-warning)', marginLeft: 4, fontSize: 10 }}>provv.</span>}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                            {expandedSeries && (
                              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                                <button
                                  onClick={() => setClearTarget(expandedSeries)}
                                  style={{
                                    padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                                    border: '1px solid var(--color-text-error)', background: 'var(--color-bg-card)',
                                    color: 'var(--color-text-error)', cursor: 'pointer',
                                  }}
                                >
                                  Svuota indice
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  )
                })}
              </tbody>
            </table>
          )
        ) : loadingSeries ? (
          <div style={{ color: 'var(--color-text-muted)' }}>Caricamento serie...</div>
        ) : seriesList.length === 0 ? (
          <div style={{ color: 'var(--color-text-light)', fontStyle: 'italic' }}>Nessuna serie per questo gruppo.</div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, fontSize: 12 }}>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" checked={showMissingOnly} onChange={e => setShowMissingOnly(e.target.checked)} />
                Solo serie senza query SDMX ({missingQueriesCount})
              </label>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #e5e7eb' }}>
                <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600, width: 24 }}></th>
                <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Serie</th>
                <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Codice</th>
                <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Frequenza</th>
                <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Osservazioni</th>
                <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Query SDMX</th>
              </tr>
            </thead>
            <tbody>
              {visibleSeriesList.map(s => (
                <React.Fragment key={s.id}>
                  <tr
                    onClick={() => setExpanded(expanded === s.id ? null : s.id)}
                    style={{
                      borderBottom: '1px solid #f3f4f6', cursor: 'pointer',
                      background: expanded === s.id ? 'var(--color-bg-offset)' : undefined,
                    }}
                  >
                    <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                      {expanded === s.id ? '▼' : '▶'}
                    </td>
                    <td style={{ padding: '10px 12px', fontWeight: 500 }} title={s.ateco_label ? `[${getAtecoCode(s.id, s.classification_ref)}] ${s.ateco_label}` : undefined}>
                      {s.name}
                      {s.ateco_label && (
                        <span style={{ color: 'var(--color-text-muted)', fontWeight: 400, fontSize: 12 }}> — {s.ateco_label}</span>
                      )}
                      {s.ecoicop_label && (
                        <div style={{ color: 'var(--color-text-muted)', fontWeight: 400, fontStyle: 'italic', fontSize: 12 }}>{s.ecoicop_label}</div>
                      )}
                      {s.saved_query && <SdmxChip query={s.saved_query} />}
                      {!s.saved_query && (
                        <span
                          title="Nessuna query SDMX salvata: lo scheduler non può aggiornare questa serie"
                          style={{
                            fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 6, marginLeft: 6,
                            background: 'var(--color-bg-danger, #fee2e2)', color: 'var(--color-text-danger, #b91c1c)',
                            whiteSpace: 'nowrap', verticalAlign: 'middle',
                          }}
                        >Senza query SDMX</span>
                      )}
                    </td>
                    <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)', fontFamily: 'monospace' }} title={s.ateco_label ? `[${getAtecoCode(s.id, s.classification_ref)}] ${s.ateco_label}` : undefined}>{s.id}</td>
                    <td style={{ padding: '10px 12px', color: 'var(--color-text-muted)' }}>
                      {s.frequency === 'quarterly' ? 'Trimestrale' : s.frequency === 'monthly' ? 'Mensile' : s.frequency === 'annual' ? 'Annuale' : s.frequency}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--color-text-muted)' }}>{s.observation_count}</td>
                    <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                      {s.saved_query ? (
                        <QueryActions
                          query={s.saved_query}
                          running={runState?.status === 'running' && runState.query.id === s.saved_query.id}
                          onRun={handleRunQuery}
                          onManage={setManageTarget}
                        />
                      ) : (
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center' }}>
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation()
                              setShowSdmx(true)
                            }}
                            style={{
                              padding: '4px 10px',
                              borderRadius: 6,
                              fontSize: 12,
                              fontWeight: 600,
                              border: '1px solid var(--color-border-info)',
                              background: 'var(--color-bg-info)',
                              color: 'var(--color-text-info)',
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                            title="Importa e associa la query SDMX per questo indice"
                          >
                            + Importa Query SDMX
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                  {expanded === s.id && (
                    <tr>
                      <td colSpan={6} style={{ padding: '0 12px 12px 36px' }}>
                        {s.observations.length === 0 ? (
                          <div style={{ color: 'var(--color-text-light)', fontStyle: 'italic', padding: 12 }}>Nessuna osservazione</div>
                        ) : (
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                            <thead>
                              <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                                <th style={{ textAlign: 'left', padding: '4px 8px', color: 'var(--color-text-muted)', fontWeight: 600 }}>
                    <button
                      title="Ordina per periodo"
                      onClick={e => { e.stopPropagation(); setObsDir(prev => prev === 'asc' ? 'desc' : 'asc') }}
                      style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', font: 'inherit', textDecoration: 'underline' }}
                    >Periodo {obsDir === 'asc' ? '▲' : '▼'}</button>
                  </th>
                                <th style={{ textAlign: 'right', padding: '4px 8px', color: 'var(--color-text-muted)', fontWeight: 600 }}>Valore</th>
                              </tr>
                            </thead>
                            <tbody>
                              {sortObs(s.observations, obsDir).map(o => (
                                <tr key={o.period} style={{ borderBottom: '1px solid #f9fafb' }}>
                                  <td style={{ padding: '4px 8px' }}>{formatPeriod(o.period, s.frequency)}</td>
                                  <td style={{ padding: '4px 8px', textAlign: 'right', fontFamily: 'monospace' }}>
                                    {formatItNumber(o.value, { decimals: 2 })}
                                    {!o.is_definitive && <span style={{ color: 'var(--color-text-warning)', marginLeft: 4, fontSize: 10 }}>provv.</span>}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                          <button
                            onClick={() => setClearTarget(s)}
                            style={{
                              padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                              border: '1px solid var(--color-text-error)', background: 'var(--color-bg-card)',
                              color: 'var(--color-text-error)', cursor: 'pointer',
                            }}
                          >
                            Svuota indice
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
          </> 
        )}
      </div>

      {showImport && <ImportModal onClose={() => setShowImport(false)} onImported={() => setReloadKey(k => k + 1)} />}
      {showSdmx && <SdmxModal onClose={() => setShowSdmx(false)} onImported={() => setReloadKey(k => k + 1)} />}
      {backfillConfirmOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, width: 440, boxShadow: '0 4px 20px var(--color-shadow)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
              {backfillOverwrite ? 'Rigenera query SDMX' : 'Popola query mancanti'}
            </h3>
            <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--color-text-muted)' }}>
              {backfillOverwrite
                ? `Rigenerare le query SDMX per tutte le ${seriesList.length} serie del gruppo "${GROUP_LABELS[selectedGroup] || selectedGroup}"? Le query esistenti verranno aggiornate con il formato template corrente.`
                : `Popolare ${missingQueriesCount} query SDMX mancanti per il gruppo "${GROUP_LABELS[selectedGroup] || selectedGroup}"? Verranno create le query senza scaricare dati.`}
            </p>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', color: 'var(--color-text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={backfillOverwrite}
                  onChange={e => {
                    const next = e.target.checked
                    setBackfillOverwrite(next)
                    void loadBackfillPreview(next)
                  }}
                />
                <span>Sovrascrivi query esistenti con i template correnti</span>
              </label>
            </div>
            {backfillPreview && (
              <div style={{ marginBottom: 12, padding: '8px 10px', borderRadius: 8, background: 'var(--color-bg-muted)', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                {backfillPreview.loading ? (
                  <span>Calcolo anteprima...</span>
                ) : backfillPreview.error ? (
                  <span style={{ color: 'var(--color-text-error)' }}>{backfillPreview.error}</span>
                ) : (
                  <div>
                    <div>Serie predicibili: <strong>{backfillPreview.backfilled}</strong> / {backfillPreview.total}</div>
                    <div>Non mappabili / saltate: <strong>{backfillPreview.skipped.length}</strong></div>
                  </div>
                )}
              </div>
            )}
            {noMissingAndNoOverwrite && (
              <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--color-warning, #d97706)' }}>
                Tutte le serie hanno già una query salvata. Seleziona &quot;Sovrascrivi query esistenti&quot; per rigenerarle.
              </p>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setBackfillConfirmOpen(false)} disabled={backfilling} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', color: 'var(--color-text-secondary)', cursor: 'pointer' }}>Annulla</button>
              <button
                onClick={handleBackfill}
                disabled={backfilling || noMissingAndNoOverwrite}
                style={{
                  padding: '6px 12px', borderRadius: 8, background: 'var(--color-primary)', color: 'var(--color-primary-text)', border: 'none',
                  cursor: noMissingAndNoOverwrite ? 'not-allowed' : 'pointer',
                  fontWeight: 600,
                  opacity: (backfilling || noMissingAndNoOverwrite) ? 0.5 : 1,
                }}
              >{backfilling ? 'Operazione in corso...' : backfillOverwrite ? 'Rigenera' : 'Popola'}</button>
            </div>
          </div>
        </div>
      )}
      {clearTarget && <ClearIndexModal series={clearTarget} onClose={() => setClearTarget(null)} onCleared={() => { setClearTarget(null); setReloadKey(k => k + 1) }} />}
      {manageTarget && (
        <SavedQueryModal
          query={manageTarget}
          onClose={() => setManageTarget(null)}
          onSaved={() => { setManageTarget(null); setReloadKey(k => k + 1) }}
          onDeleted={() => { setManageTarget(null); setReloadKey(k => k + 1) }}
        />
      )}
    </div>
  )
}