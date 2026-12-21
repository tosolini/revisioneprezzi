import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ReportResponse } from '../api/client'
import ReportV2View, { ReportData } from '../components/ReportV2View'
import RevisionCyclesPanel, { RevisionCycleItem } from '../components/RevisionCyclesPanel'
import WorksSalPanel, { WorksSalItem, WorksSalSummary } from '../components/WorksSalPanel'
import { cycleStatusLabel } from '../components/utils'
import { printArea } from '../utils/printReport'

export default function ReportView() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [report, setReport] = useState<ReportResponse | null>(null)
  const [reportData, setReportData] = useState<Record<string, unknown> | null>(null)
  const [planData, setPlanData] = useState<any>(null)
  const [cycles, setCycles] = useState<RevisionCycleItem[]>([])
  const [selectedCycleId, setSelectedCycleId] = useState<string>('')
  const [cycleAmount, setCycleAmount] = useState<number>(0)
  const [worksSals, setWorksSals] = useState<WorksSalItem[]>([])
  const [worksSalSummary, setWorksSalSummary] = useState<WorksSalSummary | null>(null)
  const [selectedSalId, setSelectedSalId] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [cycleReportLoading, setCycleReportLoading] = useState(false)
  const [error, setError] = useState('')
  const [pdfState, setPdfState] = useState<{ status: 'idle' | 'loading' | 'error'; message?: string }>({ status: 'idle' })
  const printRef = useRef<HTMLDivElement>(null)

  const handlePrint = () => {
    printArea('print-area-report')
  }

  const handlePdfDownload = async () => {
    if (!reportData) return
    setPdfState({ status: 'loading' })
    try {
      const { downloadReportPdf } = await import('../utils/reportPdf')
      await downloadReportPdf(reportData as unknown as ReportData, `report-revisione-${id || 'pratica'}.pdf`)
      setPdfState({ status: 'idle' })
    } catch (e: unknown) {
      setPdfState({ status: 'error', message: e instanceof Error ? e.message : String(e) })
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
      // importo base della pratica (per pre-compilare i cicli non ancora valorizzati)
      let baseAmount = 0
      try {
        const wr = await fetch(`/api/v1/cases/${id}/wizard-v2`)
        if (wr.ok) {
          const wj = await wr.json()
          const st = (wj && wj.state) || {}
          baseAmount = Number(st.amount) || 0
        }
      } catch { /* ignore */ }
      if (list.length > 0 && !selectedCycleId) {
        const firstOpen = list.find((c: any) => c.status !== 'approved') || list[0]
        setSelectedCycleId(firstOpen.id)
        setCycleAmount(firstOpen.amount != null ? firstOpen.amount : baseAmount)
      }
      // aggiorna l'importo del ciclo selezionato se non valorizzato
      const sel = list.find((c: any) => c.id === selectedCycleId)
      if (sel && sel.amount == null && baseAmount > 0) setCycleAmount(baseAmount)
    } catch (e) {
      console.warn('Caricamento cicli fallito', e)
    }
  }

  const loadWorksSals = async (preferredSalId?: string, skipReportReload = false) => {
    if (!id) return
    try {
      const res = await fetch(`/api/v1/cases/${id}/works-sals`)
      if (!res.ok) return
      const json = await res.json()
      const list: WorksSalItem[] = Array.isArray(json?.sals) ? json.sals : []
      setWorksSals(list)
      setWorksSalSummary(json?.summary || null)
      const validPreferred = preferredSalId && list.some(s => s.id === preferredSalId) ? preferredSalId : ''
      const validCurrent = selectedSalId && list.some(s => s.id === selectedSalId) ? selectedSalId : ''
      const fallback =
        list.find(s => s.status !== 'void' && (s.status === 'calculated' || s.status === 'approved'))?.id
        || list.find(s => s.status !== 'void')?.id
        || list[0]?.id
        || ''
      const activeId = validPreferred || validCurrent || fallback
      setSelectedSalId(activeId)
      if (!skipReportReload) {
        const url = activeId
          ? `/api/v1/report/v2/cases/${id}?sal_id=${encodeURIComponent(activeId)}`
          : `/api/v1/report/v2/cases/${id}`
        const rr = await fetch(url)
        if (rr.ok) setReportData(await rr.json())
      }
    } catch (e) {
      console.warn('Caricamento SAL lavori fallito', e)
    }
  }

  useEffect(() => {
    if (!id) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setError('')
      // Prova prima il report visuale V2 (passo 5/7 ben strutturato per amministrativi)
      try {
        const res = await fetch(`/api/v1/report/v2/cases/${id}`)
        if (res.ok) {
          const data = (await res.json()) as Record<string, unknown>
          const rawSections = (data as { sections?: unknown[] }).sections
          if (data && Array.isArray(rawSections)) {
            if (!cancelled) {
              setReportData(data)
              setLoading(false)
            }
            const isWorks = rawSections.some((sec: any) => (
              (sec?.title === 'Dati Contratto' && sec?.data?.contract_type === 'works')
              || sec?.data?.works_sal_mode === true
              || sec?.data?.legacy_works_single_result === true
            ))
            if (isWorks) {
              const calcSec: any = rawSections.find((s: any) => s?.title === 'Risultato Calcolo')
              await loadWorksSals(calcSec?.data?.active_sal_id || undefined, true)
            } else {
              await loadCycles()
            }
            return
          }
        }
      } catch {
        // ignora, fallback a markdown
      }
      // Fallback: report markdown classico (V1)
      try {
        const md = await api.report(id)
        if (!cancelled) setReport(md)
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
      await loadCycles()
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [id])

  if (loading) return <div style={{ color: 'var(--color-text-muted)', padding: 24 }}>Generazione report...</div>
  if (error) return <div style={{ color: 'var(--color-text-error)', padding: 24 }}>{error}</div>

  const hasVisual = !!reportData
  const parsedReport = reportData as unknown as ReportData | null
  const isWorksSalReport = Boolean(
    parsedReport?.sections?.some(s => (
      (s.title === 'Dati Contratto' && s.data?.contract_type === 'works')
      || s.data?.works_sal_mode === true
      || s.data?.legacy_works_single_result === true
    )),
  )
  const activeCycle = !isWorksSalReport ? (cycles.find(c => c.id === selectedCycleId) || null) : null
  const activeCycleLabel = activeCycle
    ? {
        sequenceNo: activeCycle.sequence_no,
        comparisonPeriod: activeCycle.comparison_period?.slice(0, 7) || '—',
        statusLabel: cycleStatusLabel(activeCycle.status),
      }
    : null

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
          const rr = await fetch(`/api/v1/report/v2/cases/${id}?sal_id=${encodeURIComponent(s.id)}`)
          if (rr.ok) setReportData(await rr.json())
        } catch { /* ignore */ } finally {
          setCycleReportLoading(false)
        }
      }}
      onSalsUpdated={async preferredSalId => {
        await loadWorksSals(preferredSalId)
      }}
      onError={setError}
      thresholdPercent={
        (parsedReport?.sections?.find(s => s.title === 'Parametri Normativi')?.data?.threshold_percent as number | undefined) ?? null
      }
      legacySingleResult={Boolean(
        parsedReport?.sections?.find(s => s.title === 'Risultato Calcolo')?.data?.legacy_works_single_result,
      )}
    />
  ) : null

  const cyclesPanelNode = !isWorksSalReport && id && planData && cycles.length > 0 ? (
    <RevisionCyclesPanel
      caseId={id}
      planData={planData}
      cycles={cycles}
      selectedCycleId={selectedCycleId}
      onSelectCycle={async c => {
        setSelectedCycleId(c.id)
        setCycleAmount(c.amount != null ? c.amount : cycleAmount)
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
        (parsedReport?.sections?.find(s => s.title === 'Parametri Normativi')?.data?.threshold_percent as number | undefined) ?? null
      }
      reportData={reportData}
      reportLoading={cycleReportLoading}
      onScrollToReport={() => {
        const target = document.getElementById('report-calculation-section') || printRef.current
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }}
    />
  ) : null

  const activeSlotNode = isWorksSalReport ? worksSalPanelNode : cyclesPanelNode

  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      {hasVisual ? (
        <div id="print-area-report" ref={printRef}>
          <ReportV2View
            reportData={reportData as unknown as ReportData}
            activeCycleLabel={activeCycleLabel}
            cyclesSlot={activeSlotNode}
          />
        </div>
      ) : (
        <div
          id="print-area-report"
          ref={printRef}
          style={{
            background: 'var(--color-bg-card)', padding: 32, borderRadius: 12,
            boxShadow: '0 1px 3px var(--color-shadow)', fontFamily: 'monospace',
            fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap',
            overflow: 'auto', maxHeight: '80vh',
          }}
        >
          {report?.report || 'Nessun report generato.'}
        </div>
      )}

      {!hasVisual && report && (
        <p style={{ marginTop: 12, fontSize: 11, color: 'var(--color-text-light)', textAlign: 'center' }} className="no-print">
          Report testuale — per il riepilogo visuale completa il wizard fino al passo finale (5 o 7) e usa Stampa.
        </p>
      )}

      {!hasVisual && activeSlotNode}

      <div
        className="no-print"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          padding: '16px 0 0',
          marginTop: 24,
          borderTop: '1px solid var(--color-border-lighter)',
        }}
      >
        <button
          onClick={() => navigate(`/cases/${id}/wizard-v2?step=1`)}
          style={{
            padding: '10px 16px',
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 600,
            background: 'var(--color-bg-card)',
            color: 'var(--color-text-secondary)',
            border: '1.5px solid var(--color-border)',
            cursor: 'pointer',
            transition: 'all 140ms',
          }}
        >
          Modifica Pratica
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            onClick={handlePrint}
            style={{
              padding: '10px 16px',
              borderRadius: 10,
              fontSize: 13,
              fontWeight: 700,
              background: 'var(--color-bg-card)',
              color: 'var(--color-text-secondary)',
              border: '1.5px solid var(--color-border)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span aria-hidden>🖨️</span> Stampa
          </button>
          {hasVisual && (
            <button
              onClick={() => void handlePdfDownload()}
              disabled={pdfState.status === 'loading'}
              title="Scarica il report in PDF"
              style={{
                padding: '10px 16px',
                borderRadius: 10,
                fontSize: 13,
                fontWeight: 700,
                background: 'var(--color-bg-card)',
                color: 'var(--color-text-secondary)',
                border: '1.5px dashed var(--color-border)',
                cursor: pdfState.status === 'loading' ? 'not-allowed' : 'pointer',
                opacity: pdfState.status === 'loading' ? 0.6 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <span aria-hidden>📄</span> {pdfState.status === 'loading' ? 'Generazione…' : 'Scarica PDF'}
            </button>
          )}
          {pdfState.status === 'error' && (
            <span style={{ fontSize: 12, color: 'var(--color-text-error)', maxWidth: 320 }}>PDF non generato: {pdfState.message || 'errore'}</span>
          )}
          <button
            onClick={() => navigate('/')}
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
            Dashboard
          </button>
        </div>
      </div>

    </div>
  )
}
