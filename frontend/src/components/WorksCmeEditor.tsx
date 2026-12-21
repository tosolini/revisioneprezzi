import { useEffect, useMemo, useRef, useState } from 'react'
import { formatItCurrency, formatItPercent } from '../utils/formatters'

export interface CmeItemDraft {
  id?: string
  line_no: number
  item_code: string
  description: string
  unit?: string | null
  quantity_planned: number
  unit_price_base: number
  amount_base: number
  safety_amount_psc?: number | null
  tol_code: string
  notes?: string | null
}

export interface TolAllocationRow {
  tol_code: string
  short_description?: string | null
  is_specialized?: boolean
  items_count?: number
  works_base_amount: number
  works_contract_amount: number
  safety_amount_psc: number
  safety_incidence_percent: number
  total_amount: number
  weight_percent: number
}

export interface TolSelectionWithEcon {
  code: string
  weight: number
  works_base_amount?: number | null
  safety_amount_psc?: number | null
  safety_incidence_percent?: number | null
}

interface TolCatalogEntry {
  code: string
  short_description: string
  is_specialized: boolean
}

interface WorksCmeEditorProps {
  caseId: string
  disabled?: boolean
  worksMethod?: 'tabella_b' | 'tabella_c'
  baseWorksAmount: number | null
  safetyCostsPsc: number | null
  tenderDiscountPercent: number | null
  pscAllocationMethod: 'proportional' | 'specific_incidence'
  projectWeightBasis: 'base_tender' | 'award_post_discount'
  currentTolSelections: TolSelectionWithEcon[]
  onEconomicsChange: (patch: {
    base_works_amount?: number | null
    safety_costs_psc?: number | null
    tender_discount_percent?: number | null
    psc_allocation_method?: 'proportional' | 'specific_incidence'
    project_weight_basis?: 'base_tender' | 'award_post_discount'
    amount?: number
  }) => void
  onTolSelectionsSynced: (selections: TolSelectionWithEcon[]) => void
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '6px 8px',
  borderRadius: 6,
  border: '1px solid var(--color-border-strong, #cbd5e1)',
  background: 'var(--color-bg-card, #ffffff)',
  color: 'var(--color-text-primary, #0f172a)',
  fontSize: 12.5,
  boxSizing: 'border-box',
}

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 11,
  fontWeight: 600,
  color: 'var(--color-text-secondary, #475569)',
  marginBottom: 4,
}

export default function WorksCmeEditor({
  caseId,
  disabled = false,
  worksMethod = 'tabella_c',
  baseWorksAmount,
  safetyCostsPsc,
  tenderDiscountPercent,
  pscAllocationMethod,
  projectWeightBasis,
  currentTolSelections,
  onEconomicsChange,
  onTolSelectionsSynced,
}: WorksCmeEditorProps) {
  const [subMode, setSubMode] = useState<'cme' | 'tol_amounts'>('cme')
  const [tolCatalog, setTolCatalog] = useState<TolCatalogEntry[]>([])
  const [cmeItems, setCmeItems] = useState<CmeItemDraft[]>([])
  const [hasSavedCme, setHasSavedCme] = useState(false)
  const [allocations, setAllocations] = useState<TolAllocationRow[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [addTolCode, setAddTolCode] = useState('TOL.1')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [tolAmountRows, setTolAmountRows] = useState<
    Array<{ tol_code: string; works_base_amount: string; safety_amount_psc: string }>
  >(() =>
    currentTolSelections.map(s => ({
      tol_code: s.code,
      works_base_amount:
        s.works_base_amount !== undefined && s.works_base_amount !== null
          ? String(s.works_base_amount)
          : '',
      safety_amount_psc:
        s.safety_amount_psc !== undefined && s.safety_amount_psc !== null
          ? String(s.safety_amount_psc)
          : '',
    })),
  )

  useEffect(() => {
    fetch('/api/v1/tol/list')
      .then(r => (r.ok ? r.json() : []))
      .then((list: unknown) => {
        if (Array.isArray(list)) {
          setTolCatalog(list as TolCatalogEntry[])
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!caseId) return
    setLoading(true)
    fetch(`/api/v1/cases/${caseId}/works-cme`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!data) return
        if (Array.isArray(data.items) && data.items.length > 0) {
          setCmeItems(data.items as CmeItemDraft[])
          setHasSavedCme(true)
          setSubMode('cme')
        } else if (currentTolSelections.some(t => t.works_base_amount && t.works_base_amount > 0)) {
          setSubMode('tol_amounts')
        }
        if (Array.isArray(data.tol_allocations)) {
          setAllocations(data.tol_allocations as TolAllocationRow[])
        }
        if (Array.isArray(data.warnings)) {
          setWarnings(data.warnings as string[])
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId])

  useEffect(() => {
    setTolAmountRows(prev => {
      const byCode = new Map(prev.map(r => [r.tol_code, r]))
      return currentTolSelections.map(sel => {
        const existing = byCode.get(sel.code)
        return {
          tol_code: sel.code,
          works_base_amount:
            existing?.works_base_amount !== undefined && existing.works_base_amount !== ''
              ? existing.works_base_amount
              : sel.works_base_amount != null
                ? String(sel.works_base_amount)
                : '',
          safety_amount_psc:
            existing?.safety_amount_psc !== undefined && existing.safety_amount_psc !== ''
              ? existing.safety_amount_psc
              : sel.safety_amount_psc != null
                ? String(sel.safety_amount_psc)
                : '',
        }
      })
    })
  }, [currentTolSelections])

  const discountVal = Number(tenderDiscountPercent ?? 0)
  const safetyVal = Number(safetyCostsPsc ?? 0)
  const cmeTotalBase = useMemo(
    () =>
      cmeItems.reduce(
        (sum, it) => sum + (Number(it.amount_base) || Number(it.quantity_planned || 0) * Number(it.unit_price_base || 0)),
        0,
      ),
    [cmeItems],
  )
  const worksBaseEffective = Number(baseWorksAmount ?? (cmeItems.length > 0 ? cmeTotalBase : 0))
  const computedContractWorks = worksBaseEffective * (1 - discountVal / 100)
  const computedContractTotal = Math.round((computedContractWorks + safetyVal) * 100) / 100

  const handleDownloadCsvTemplate = () => {
    const csv = [
      'Codice;Descrizione;U.M.;Quantita;Prezzo_Unitario;Importo;Sicurezza_PSC;TOL',
      'CME.001;Scavi e movimenti terra per fondazioni;mc;450;28,50;12825,00;450,00;TOL.4',
      'CME.002;Calcestruzzo armato in elevazione C28/35;mc;320;185,00;59200,00;2100,00;TOL.5',
      'CME.003;Impianto elettrico MT/BT ed illuminazione;corpo;1;24000,00;24000,00;850,00;TOL.13',
    ].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'modello_cme_tabella_c.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleUploadCmeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || disabled) return
    setError('')
    setSuccessMsg('')
    setSaving(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const qs = new URLSearchParams({
        psc_allocation_method: pscAllocationMethod,
        project_weight_basis: projectWeightBasis,
        sync_tol_assignments: 'true',
      })
      if (safetyCostsPsc !== null && safetyCostsPsc !== undefined) {
        qs.set('safety_costs_psc', String(safetyCostsPsc))
      }
      if (tenderDiscountPercent !== null && tenderDiscountPercent !== undefined) {
        qs.set('tender_discount_percent', String(tenderDiscountPercent))
      }
      const res = await fetch(`/api/v1/cases/${caseId}/works-cme/import?${qs.toString()}`, {
        method: 'POST',
        body: form,
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error((body as { detail?: string }).detail || 'Errore importazione file CME')
      }
      setCmeItems((body.items || []) as CmeItemDraft[])
      setHasSavedCme(Array.isArray(body.items) && body.items.length > 0)
      setAllocations((body.tol_allocations || []) as TolAllocationRow[])
      setWarnings((body.warnings || []) as string[])
      onEconomicsChange({
        base_works_amount: body.base_works_amount_total,
        safety_costs_psc: body.safety_costs_psc_total,
        amount: body.contract_total_amount,
      })
      syncFromAllocations((body.tol_allocations || []) as TolAllocationRow[])
      setSuccessMsg(`Importate ${body.items_count ?? 0} voci CME e aggiornati i pesi TOL.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore importazione CME')
    } finally {
      setSaving(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const syncFromAllocations = (rows: TolAllocationRow[]) => {
    const synced: TolSelectionWithEcon[] = rows.map(r => ({
      code: r.tol_code,
      weight: r.weight_percent,
      works_base_amount: r.works_base_amount,
      safety_amount_psc: r.safety_amount_psc,
      safety_incidence_percent: r.safety_incidence_percent,
    }))
    onTolSelectionsSynced(synced)
  }

  const handleSaveCmeTable = async () => {
    if (disabled) return
    setError('')
    setSuccessMsg('')
    if (cmeItems.length === 0 && !hasSavedCme) {
      setError('Aggiungere almeno una voce al Computo Metrico prima di salvare.')
      return
    }
    setSaving(true)
    try {
      const payload = {
        items: cmeItems.map((it, idx) => ({
          line_no: idx + 1,
          item_code: (it.item_code || `V.${idx + 1}`).trim(),
          description: (it.description || `Lavorazione ${idx + 1}`).trim(),
          unit: it.unit || null,
          quantity_planned: Number(it.quantity_planned || 0),
          unit_price_base: Number(it.unit_price_base || 0),
          amount_base: Number(
            it.amount_base ||
              Math.round(Number(it.quantity_planned || 0) * Number(it.unit_price_base || 0) * 100) /
                100,
          ),
          safety_amount_psc:
            it.safety_amount_psc !== undefined && it.safety_amount_psc !== null
              ? Number(it.safety_amount_psc)
              : null,
          tol_code: it.tol_code,
          notes: it.notes || null,
        })),
        safety_costs_psc: safetyCostsPsc,
        tender_discount_percent: tenderDiscountPercent,
        psc_allocation_method: pscAllocationMethod,
        project_weight_basis: projectWeightBasis,
        sync_tol_assignments: true,
      }
      const res = await fetch(`/api/v1/cases/${caseId}/works-cme`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error((body as { detail?: string }).detail || 'Errore salvataggio CME')
      }
      setCmeItems((body.items || []) as CmeItemDraft[])
      setHasSavedCme(Array.isArray(body.items) && body.items.length > 0)
      setAllocations((body.tol_allocations || []) as TolAllocationRow[])
      setWarnings((body.warnings || []) as string[])
      onEconomicsChange({
        base_works_amount: body.base_works_amount_total,
        safety_costs_psc: body.safety_costs_psc_total,
        amount: body.contract_total_amount,
      })
      syncFromAllocations((body.tol_allocations || []) as TolAllocationRow[])
      setSuccessMsg(
        Array.isArray(body.items) && body.items.length === 0
          ? 'CME svuotato correttamente.'
          : 'CME salvato: incidenza PSC e pesi p_i delle TOL aggiornati.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore salvataggio CME')
    } finally {
      setSaving(false)
    }
  }

  const handleComputeFromTolAmounts = async () => {
    if (disabled) return
    setError('')
    setSuccessMsg('')
    const validRows = tolAmountRows
      .map(r => ({
        tol_code: r.tol_code,
        works_base_amount: Number(String(r.works_base_amount).replace(',', '.')) || 0,
        safety_amount_psc:
          pscAllocationMethod === 'specific_incidence'
            ? Number(String(r.safety_amount_psc).replace(',', '.')) || 0
            : undefined,
      }))
      .filter(r => r.works_base_amount > 0)

    if (validRows.length === 0) {
      setError('Inserire almeno una TOL con importo lavori a base di gara > 0 €.')
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/v1/cases/${caseId}/works-cme/allocate-weights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tol_rows: validRows,
          safety_costs_psc: Number(safetyCostsPsc ?? 0),
          tender_discount_percent: Number(tenderDiscountPercent ?? 0),
          psc_allocation_method: pscAllocationMethod,
          project_weight_basis: projectWeightBasis,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error((body as { detail?: string }).detail || 'Errore calcolo ripartizione')
      }
      const rows = (body.tol_allocations || []) as TolAllocationRow[]
      setAllocations(rows)
      onEconomicsChange({
        base_works_amount: body.base_works_amount_total,
        safety_costs_psc: body.safety_costs_psc_total,
        amount: body.contract_total_amount,
      })
      syncFromAllocations(rows)
      setSuccessMsg('Pesi progetto p_i e ripartizione PSC calcolati da importi TOL.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore calcolo pesi TOL')
    } finally {
      setSaving(false)
    }
  }

  const addCmeRow = () => {
    const defaultTol = currentTolSelections[0]?.code || tolCatalog[0]?.code || 'TOL.1'
    setCmeItems(prev => [
      ...prev,
      {
        line_no: prev.length + 1,
        item_code: `V.${String(prev.length + 1).padStart(3, '0')}`,
        description: '',
        unit: 'corpo',
        quantity_planned: 1,
        unit_price_base: 0,
        amount_base: 0,
        safety_amount_psc: pscAllocationMethod === 'specific_incidence' ? 0 : null,
        tol_code: defaultTol,
      },
    ])
  }

  const updateCmeField = (idx: number, patch: Partial<CmeItemDraft>) => {
    setCmeItems(prev =>
      prev.map((row, i) => {
        if (i !== idx) return row
        const next = { ...row, ...patch }
        if (patch.quantity_planned !== undefined || patch.unit_price_base !== undefined) {
          next.amount_base =
            Math.round(Number(next.quantity_planned || 0) * Number(next.unit_price_base || 0) * 100) /
            100
        }
        return next
      }),
    )
  }

  const handleResetEconomics = async () => {
    if (disabled || saving) return
    setError('')
    setSuccessMsg('')
    if (hasSavedCme) {
      setSaving(true)
      try {
        await fetch(`/api/v1/cases/${caseId}/works-cme`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: [],
            safety_costs_psc: null,
            tender_discount_percent: null,
            psc_allocation_method: 'proportional',
            project_weight_basis: 'base_tender',
            sync_tol_assignments: false,
          }),
        })
        setHasSavedCme(false)
      } catch {
        // prosegue comunque col reset locale
      } finally {
        setSaving(false)
      }
    }
    setCmeItems([])
    setTolAmountRows([])
    setAllocations([])
    setWarnings([])
    onEconomicsChange({
      base_works_amount: null,
      safety_costs_psc: null,
      tender_discount_percent: null,
      psc_allocation_method: 'proportional',
      project_weight_basis: 'base_tender',
    })
    onTolSelectionsSynced(
      currentTolSelections.map(s => ({
        code: s.code,
        weight: s.weight,
        works_base_amount: null,
        safety_amount_psc: null,
        safety_incidence_percent: null,
      })),
    )
    setSuccessMsg('Quadro economico e ripartizione PSC azzerati.')
  }

  const addTolAmountRow = () => {
    if (!addTolCode || tolAmountRows.some(r => r.tol_code === addTolCode)) return
    setTolAmountRows(prev => [
      ...prev,
      { tol_code: addTolCode, works_base_amount: '', safety_amount_psc: '' },
    ])
  }

  return (
    <div
      style={{
        marginTop: 14,
        marginBottom: 14,
        padding: 16,
        borderRadius: 12,
        border: '1px solid var(--color-border-strong, #cbd5e1)',
        background: 'var(--color-bg-muted, #f8fafc)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--color-text-primary, #0f172a)' }}>
            Quadro Economico di Gara, Sicurezza PSC e Computo Metrico ({worksMethod === 'tabella_c' ? 'Tabella C' : 'Lavori TOL'})
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary, #64748b)' }}>
            Art. 5, c. 5 &amp; Tabella C lett. c) Allegato II.2-bis: ricava i pesi p_i dai prezzi a base di gara al netto o con sicurezza PSC ripartita, ed il ribasso contrattuale r%.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setSubMode('cme')}
            style={{
              padding: '5px 10px',
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              border: '1px solid var(--color-border-strong, #cbd5e1)',
              background: subMode === 'cme' ? 'var(--color-brand-primary, #1d4ed8)' : 'var(--color-bg-card, #ffffff)',
              color: subMode === 'cme' ? '#ffffff' : 'var(--color-text-primary, #0f172a)',
            }}
          >
            CME analitico ({cmeItems.length})
          </button>
          <button
            type="button"
            onClick={() => setSubMode('tol_amounts')}
            style={{
              padding: '5px 10px',
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              border: '1px solid var(--color-border-strong, #cbd5e1)',
              background: subMode === 'tol_amounts' ? 'var(--color-brand-primary, #1d4ed8)' : 'var(--color-bg-card, #ffffff)',
              color: subMode === 'tol_amounts' ? '#ffffff' : 'var(--color-text-primary, #0f172a)',
            }}
          >
            Importi per TOL
          </button>
          {(baseWorksAmount != null || safetyCostsPsc != null || tenderDiscountPercent != null || allocations.length > 0 || cmeItems.length > 0 || tolAmountRows.length > 0) && (
            <button
              type="button"
              disabled={disabled || saving}
              onClick={handleResetEconomics}
              title="Rimuove i valori inseriti nel quadro economico, nel CME e nel riepilogo PSC"
              style={{
                padding: '5px 10px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 600,
                cursor: disabled || saving ? 'not-allowed' : 'pointer',
                border: '1px solid var(--color-border-error, #fca5a5)',
                background: 'var(--color-bg-card, #ffffff)',
                color: 'var(--color-text-error, #b91c1c)',
              }}
            >
              Azzera quadro
            </button>
          )}
        </div>
      </div>

      {/* Quadro economico gara + PSC */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, marginBottom: 12 }}>
        <div>
          <label style={labelStyle}>Lavori a base di gara (€)</label>
          <input
            type="number"
            min="0"
            step="0.01"
            disabled={disabled}
            style={inputStyle}
            value={baseWorksAmount ?? ''}
            placeholder="Es. 1000000"
            onChange={e =>
              onEconomicsChange({
                base_works_amount: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </div>
        <div>
          <label style={labelStyle}>Sicurezza PSC (€)</label>
          <input
            type="number"
            min="0"
            step="0.01"
            disabled={disabled}
            style={inputStyle}
            value={safetyCostsPsc ?? ''}
            placeholder="Es. 45000"
            onChange={e =>
              onEconomicsChange({
                safety_costs_psc: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </div>
        <div>
          <label style={labelStyle}>Ribasso d&apos;asta r (%)</label>
          <input
            type="number"
            min="0"
            max="99.99"
            step="0.01"
            disabled={disabled}
            style={inputStyle}
            value={tenderDiscountPercent ?? ''}
            placeholder="Es. 12.50"
            onChange={e =>
              onEconomicsChange({
                tender_discount_percent: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </div>
        <div>
          <label style={labelStyle}>Base pesi progetto p_i</label>
          <select
            disabled={disabled}
            style={inputStyle}
            value={projectWeightBasis}
            onChange={e =>
              onEconomicsChange({
                project_weight_basis: e.target.value as 'base_tender' | 'award_post_discount',
              })
            }
          >
            <option value="base_tender">Prezzi a base di gara (consigliato)</option>
            <option value="award_post_discount">Importi post-ribasso</option>
          </select>
        </div>
        <div>
          <label style={labelStyle}>Criterio ripartizione PSC</label>
          <select
            disabled={disabled}
            style={inputStyle}
            value={pscAllocationMethod}
            onChange={e =>
              onEconomicsChange({
                psc_allocation_method: e.target.value as 'proportional' | 'specific_incidence',
              })
            }
          >
            <option value="proportional">Proporzionale su tutte le TOL</option>
            <option value="specific_incidence">Incidenza specifica PSC per voce/TOL</option>
          </select>
        </div>
      </div>

      {worksBaseEffective > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--color-bg-card, #ffffff)',
            border: '1px solid var(--color-border-subtle, #e2e8f0)',
            fontSize: 12,
            marginBottom: 12,
          }}
        >
          <span>
            Contrattuale derivato: Lavori netti post-ribasso{' '}
            <strong>{formatItCurrency(computedContractWorks)}</strong> + PSC{' '}
            <strong>{formatItCurrency(safetyVal)}</strong> ={' '}
            <strong>{formatItCurrency(computedContractTotal)}</strong>
          </span>
          <button
            type="button"
            disabled={disabled || computedContractTotal <= 0}
            onClick={() => onEconomicsChange({ amount: computedContractTotal })}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: '1px solid var(--color-border-info, #3b82f6)',
              background: 'var(--color-bg-info, #eff6ff)',
              color: 'var(--color-text-info, #1d4ed8)',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: disabled ? 'not-allowed' : 'pointer',
            }}
          >
            Applica come importo contrattuale
          </button>
        </div>
      )}

      {loading && <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Caricamento computo metrico...</div>}

      {subMode === 'cme' ? (
        <div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10, alignItems: 'center' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx"
              style={{ display: 'none' }}
              onChange={handleUploadCmeFile}
            />
            <button
              type="button"
              disabled={disabled || saving}
              onClick={() => fileInputRef.current?.click()}
              style={{
                padding: '6px 12px',
                borderRadius: 8,
                border: '1px solid var(--color-brand-primary, #1d4ed8)',
                background: 'var(--color-brand-primary, #1d4ed8)',
                color: '#ffffff',
                fontSize: 12,
                fontWeight: 700,
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              Carica CME (.csv / .xlsx)
            </button>
            <button
              type="button"
              onClick={handleDownloadCsvTemplate}
              style={{
                padding: '6px 10px',
                borderRadius: 8,
                border: '1px solid var(--color-border-strong, #cbd5e1)',
                background: 'var(--color-bg-card, #ffffff)',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Scarica modello CSV
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={addCmeRow}
              style={{
                padding: '6px 10px',
                borderRadius: 8,
                border: '1px solid var(--color-border-strong, #cbd5e1)',
                background: 'var(--color-bg-card, #ffffff)',
                fontSize: 12,
                fontWeight: 600,
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              + Aggiungi voce CME
            </button>
            <button
              type="button"
              disabled={disabled || saving || (cmeItems.length === 0 && !hasSavedCme)}
              onClick={handleSaveCmeTable}
              style={{
                padding: '6px 12px',
                borderRadius: 8,
                border: '1px solid var(--color-text-success, #15803d)',
                background: 'var(--color-bg-success, #dcfce7)',
                color: 'var(--color-text-success, #166534)',
                fontSize: 12,
                fontWeight: 700,
                cursor: disabled || (cmeItems.length === 0 && !hasSavedCme) ? 'not-allowed' : 'pointer',
              }}
            >
              {saving ? 'Salvataggio...' : cmeItems.length === 0 && hasSavedCme ? 'Svuota CME salvato' : 'Salva CME e aggiorna pesi TOL'}
            </button>
          </div>

          {cmeItems.length > 0 ? (
            <div style={{ overflowX: 'auto', maxHeight: 300, overflowY: 'auto', border: '1px solid var(--color-border-subtle, #e2e8f0)', borderRadius: 8, background: 'var(--color-bg-card, #ffffff)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ background: 'var(--color-bg-muted, #f1f5f9)', textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>Cod.</th>
                    <th style={{ padding: '6px 8px' }}>Descrizione lavorazione</th>
                    <th style={{ padding: '6px 8px', width: 58 }}>U.M.</th>
                    <th style={{ padding: '6px 8px', width: 80 }}>Q.tà</th>
                    <th style={{ padding: '6px 8px', width: 92 }}>P.U. (€)</th>
                    <th style={{ padding: '6px 8px', width: 105 }}>Importo (€)</th>
                    {pscAllocationMethod === 'specific_incidence' && (
                      <th style={{ padding: '6px 8px', width: 95 }}>PSC (€)</th>
                    )}
                    <th style={{ padding: '6px 8px', width: 115 }}>TOL</th>
                    <th style={{ padding: '6px 6px', width: 32 }} />
                  </tr>
                </thead>
                <tbody>
                  {cmeItems.map((it, idx) => (
                    <tr key={it.id || `row-${idx}`} style={{ borderTop: '1px solid var(--color-border-subtle, #e2e8f0)' }}>
                      <td style={{ padding: '4px 6px' }}>
                        <input
                          style={inputStyle}
                          disabled={disabled}
                          value={it.item_code}
                          onChange={e => updateCmeField(idx, { item_code: e.target.value })}
                        />
                      </td>
                      <td style={{ padding: '4px 6px' }}>
                        <input
                          style={inputStyle}
                          disabled={disabled}
                          value={it.description}
                          onChange={e => updateCmeField(idx, { description: e.target.value })}
                        />
                      </td>
                      <td style={{ padding: '4px 6px' }}>
                        <input
                          style={inputStyle}
                          disabled={disabled}
                          value={it.unit || ''}
                          onChange={e => updateCmeField(idx, { unit: e.target.value })}
                        />
                      </td>
                      <td style={{ padding: '4px 6px' }}>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          style={inputStyle}
                          disabled={disabled}
                          value={it.quantity_planned}
                          onChange={e => updateCmeField(idx, { quantity_planned: Number(e.target.value || 0) })}
                        />
                      </td>
                      <td style={{ padding: '4px 6px' }}>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          style={inputStyle}
                          disabled={disabled}
                          value={it.unit_price_base}
                          onChange={e => updateCmeField(idx, { unit_price_base: Number(e.target.value || 0) })}
                        />
                      </td>
                      <td style={{ padding: '4px 8px', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {formatItCurrency(it.amount_base)}
                      </td>
                      {pscAllocationMethod === 'specific_incidence' && (
                        <td style={{ padding: '4px 6px' }}>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            style={inputStyle}
                            disabled={disabled}
                            value={it.safety_amount_psc ?? 0}
                            onChange={e => updateCmeField(idx, { safety_amount_psc: Number(e.target.value || 0) })}
                          />
                        </td>
                      )}
                      <td style={{ padding: '4px 6px' }}>
                        <select
                          style={inputStyle}
                          disabled={disabled}
                          value={it.tol_code}
                          onChange={e => updateCmeField(idx, { tol_code: e.target.value })}
                        >
                          {tolCatalog.map(t => (
                            <option key={t.code} value={t.code}>
                              {t.code}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '4px 6px', textAlign: 'center' }}>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => setCmeItems(prev => prev.filter((_, i) => i !== idx))}
                          title="Rimuovi voce"
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--color-text-error, #b91c1c)',
                            cursor: 'pointer',
                            fontWeight: 700,
                          }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary, #64748b)', padding: '6px 0' }}>
              Nessuna voce CME caricata. Puoi importare un file .csv/.xlsx oppure passare alla scheda <strong>Importi per TOL</strong> per inserire gli importi aggregati dal bando/computo.
            </div>
          )}
        </div>
      ) : (
        <div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              disabled={disabled}
              value={addTolCode}
              onChange={e => setAddTolCode(e.target.value)}
              style={{ ...inputStyle, width: 220 }}
            >
              {tolCatalog.map(t => (
                <option key={t.code} value={t.code}>
                  {t.code} — {t.short_description}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={disabled}
              onClick={addTolAmountRow}
              style={{
                padding: '6px 10px',
                borderRadius: 8,
                border: '1px solid var(--color-border-strong, #cbd5e1)',
                background: 'var(--color-bg-card, #ffffff)',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              + Aggiungi TOL
            </button>
            <button
              type="button"
              disabled={disabled || saving || tolAmountRows.length === 0}
              onClick={handleComputeFromTolAmounts}
              style={{
                padding: '6px 12px',
                borderRadius: 8,
                border: '1px solid var(--color-brand-primary, #1d4ed8)',
                background: 'var(--color-brand-primary, #1d4ed8)',
                color: '#ffffff',
                fontSize: 12,
                fontWeight: 700,
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              Calcola pesi p_i e PSC
            </button>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, background: 'var(--color-bg-card, #ffffff)', borderRadius: 8 }}>
            <thead>
              <tr style={{ background: 'var(--color-bg-muted, #f1f5f9)', textAlign: 'left' }}>
                <th style={{ padding: '6px 8px' }}>TOL</th>
                <th style={{ padding: '6px 8px' }}>Importo lavori base gara (€)</th>
                {pscAllocationMethod === 'specific_incidence' && (
                  <th style={{ padding: '6px 8px' }}>Sicurezza PSC specifica (€)</th>
                )}
                <th style={{ padding: '6px 8px', width: 32 }} />
              </tr>
            </thead>
            <tbody>
              {tolAmountRows.map((row, idx) => (
                <tr key={row.tol_code} style={{ borderTop: '1px solid var(--color-border-subtle, #e2e8f0)' }}>
                  <td style={{ padding: '6px 8px', fontWeight: 700 }}>{row.tol_code}</td>
                  <td style={{ padding: '6px 8px' }}>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      disabled={disabled}
                      style={inputStyle}
                      value={row.works_base_amount}
                      placeholder="Es. 350000"
                      onChange={e =>
                        setTolAmountRows(prev =>
                          prev.map((r, i) => (i === idx ? { ...r, works_base_amount: e.target.value } : r)),
                        )
                      }
                    />
                  </td>
                  {pscAllocationMethod === 'specific_incidence' && (
                    <td style={{ padding: '6px 8px' }}>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        disabled={disabled}
                        style={inputStyle}
                        value={row.safety_amount_psc}
                        placeholder="Es. 12000"
                        onChange={e =>
                          setTolAmountRows(prev =>
                            prev.map((r, i) => (i === idx ? { ...r, safety_amount_psc: e.target.value } : r)),
                          )
                        }
                      />
                    </td>
                  )}
                  <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                    <button
                      type="button"
                      disabled={disabled}
                      title={`Rimuovi ${row.tol_code}`}
                      onClick={() => {
                        const nextRows = tolAmountRows.filter((_, i) => i !== idx)
                        setTolAmountRows(nextRows)
                        setAllocations(prev => prev.filter(a => a.tol_code !== row.tol_code))
                        if (nextRows.length === 0) {
                          setSuccessMsg('')
                        }
                      }}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--color-text-error, #b91c1c)',
                        cursor: 'pointer',
                        fontWeight: 700,
                      }}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {allocations.length > 0 && (
        <div style={{ marginTop: 10, overflowX: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--color-text-secondary, #475569)' }}>
              Riepilogo ripartizione TOL, PSC e pesi p_i:
            </span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setAllocations([])
                setSuccessMsg('')
                onTolSelectionsSynced(
                  currentTolSelections.map(s => ({
                    code: s.code,
                    weight: s.weight,
                    works_base_amount: null,
                    safety_amount_psc: null,
                    safety_incidence_percent: null,
                  })),
                )
              }}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--color-text-error, #b91c1c)',
                fontSize: 11,
                fontWeight: 600,
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              Rimuovi riepilogo
            </button>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5, background: 'var(--color-bg-card, #ffffff)' }}>
            <thead>
              <tr style={{ background: 'var(--color-bg-muted, #f1f5f9)', textAlign: 'left' }}>
                <th style={{ padding: '5px 8px' }}>TOL</th>
                <th style={{ padding: '5px 8px' }}>Lavori Base Gara</th>
                <th style={{ padding: '5px 8px' }}>Lavori Post-Ribasso</th>
                <th style={{ padding: '5px 8px' }}>PSC Allocato</th>
                <th style={{ padding: '5px 8px' }}>Inc. PSC %</th>
                <th style={{ padding: '5px 8px' }}>Peso p_i</th>
              </tr>
            </thead>
            <tbody>
              {allocations.map(a => (
                <tr key={a.tol_code} style={{ borderTop: '1px solid var(--color-border-subtle, #e2e8f0)' }}>
                  <td style={{ padding: '5px 8px', fontWeight: 700 }}>{a.tol_code}</td>
                  <td style={{ padding: '5px 8px' }}>{formatItCurrency(a.works_base_amount)}</td>
                  <td style={{ padding: '5px 8px' }}>{formatItCurrency(a.works_contract_amount)}</td>
                  <td style={{ padding: '5px 8px' }}>{formatItCurrency(a.safety_amount_psc)}</td>
                  <td style={{ padding: '5px 8px' }}>{formatItPercent(a.safety_incidence_percent, { decimals: 2 })}</td>
                  <td style={{ padding: '5px 8px', fontWeight: 700 }}>{formatItPercent(a.weight_percent, { decimals: 2 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {warnings.length > 0 && (
        <div
          style={{
            marginTop: 8,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--color-bg-warning, #fffbeb)',
            border: '1px solid var(--color-border-warning, #f59e0b)',
            fontSize: 11.5,
            color: 'var(--color-text-warning, #92400e)',
          }}
        >
          {warnings.map((w, i) => (
            <div key={i}>• {w}</div>
          ))}
        </div>
      )}

      {error && (
        <div style={{ marginTop: 8, fontSize: 12, color: 'var(--color-text-error, #b91c1c)', fontWeight: 600 }}>
          {error}
        </div>
      )}
      {successMsg && (
        <div style={{ marginTop: 8, fontSize: 12, color: 'var(--color-text-success, #15803d)', fontWeight: 600 }}>
          {successMsg}
        </div>
      )}
    </div>
  )
}
