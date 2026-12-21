import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, CaseItem } from '../api/client'
import { formatDate, getDeviceId, statusLabel, cycleStatusLabel } from '../components/utils'
import { formatItCurrency, formatItPercent } from '../utils/formatters'
import NotesEditor, { isEmptyHtml } from '../components/NotesEditor'

type ExtractFields = Record<string, unknown>

function cleanImporto(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') {
    const s = v.trim().replace(/[€\s]/g, '')
    // Italian format: 1.234.567,89 -> 1234567.89
    // If contains comma, remove dots then replace comma with dot
    if (s.includes(',')) {
      return parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0
    }
    return parseFloat(s.replace(/,/g, '')) || 0
  }
  return 0
}

function mapNatura(natura: unknown): string {
  if (typeof natura !== 'string') return ''
  const n = natura.toLowerCase().trim()
  if (n === 'servizio' || n === 'servizi' || n === 'service') return 'services'
  if (n === 'fornitura' || n === 'forniture' || n === 'supply' || n === 'supplies') return 'supplies'
  if (n === 'lavori' || n === 'works') return 'works'
  return ''
}

export default function Dashboard() {
  const [cases, setCases] = useState<CaseItem[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedCase, setExpandedCase] = useState<string | null>(null)
  const [cyclesByCase, setCyclesByCase] = useState<Record<string, any[]>>({})
  const [worksSalsByCase, setWorksSalsByCase] = useState<Record<string, { summary: any; sals: any[] }>>({})
  const [deleteDraftsOpen, setDeleteDraftsOpen] = useState(false)
  const [deleteDraftsBusy, setDeleteDraftsBusy] = useState(false)
  const [deleteCaseTarget, setDeleteCaseTarget] = useState<CaseItem | null>(null)
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null)
  const [deleteCaseBusy, setDeleteCaseBusy] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [title, setTitle] = useState('')
  const [createdBy, setCreatedBy] = useState('')
  const [cig, setCig] = useState('')
  const [cup, setCup] = useState('')
  const [stazioneAppaltante, setStazioneAppaltante] = useState('')
  const [lotto, setLotto] = useState('')
  const [operatore, setOperatore] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const navigate = useNavigate()

  // --- V2 entry state ---
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [creating, setCreating] = useState(false)
  const [extractLoading, setExtractLoading] = useState(false)
  const [extractError, setExtractError] = useState('')
  const [extractPreview, setExtractPreview] = useState<ExtractFields | null>(null)
  const [createdCaseId, setCreatedCaseId] = useState<string | null>(null)
  const [showExtractPreview, setShowExtractPreview] = useState(false)
  const load = async (q?: string) => {
    try {
      setLoading(true)
      const list = q ? await api.cases.search(q) : await api.cases.list()
      setCases(list)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      load(searchQuery.trim() || undefined)
    }, 300)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [searchQuery])

  const resetCreateForm = () => {
    setTitle('')
    setCreatedBy('')
    setCig('')
    setCup('')
    setStazioneAppaltante('')
    setLotto('')
    setOperatore('')
    setNotes('')
    setUploadFile(null)
    setExtractError('')
    setExtractPreview(null)
    setExtractLoading(false)
    setShowExtractPreview(false)
    setCreatedCaseId(null)
    setCreating(false)
  }

  const closeCreateModal = () => {
    if (creating || extractLoading) return
    setShowCreate(false)
    resetCreateForm()
  }

  const create = async () => {
    if (!title.trim() || creating || extractLoading) return
    setCreating(true)
    setError('')
    setExtractError('')
    try {
      const c = await api.cases.create({ title, created_by: createdBy || undefined, cig: cig.trim() || undefined, cup: cup.trim() || undefined, stazione_appaltante: stazioneAppaltante.trim() || undefined, notes: !isEmptyHtml(notes) ? notes : undefined })
      // clear form inputs now but keep modal context for branching
      const metaLotto = lotto.trim()
      const metaOperatore = operatore.trim()
      setTitle('')
      setCreatedBy('')
      setCig('')
      setCup('')
      setStazioneAppaltante('')
      setLotto('')
      setOperatore('')
      setNotes('')
      if (metaLotto || metaOperatore) {
        await api.wizard.practiceMeta.save(c.id, {
          lotto: metaLotto || null,
          operatore_economico: metaOperatore || null,
        }).catch(() => {})
      }
      if (uploadFile) {
        setExtractLoading(true)
        try {
          const form = new FormData()
          form.append('file', uploadFile)
          const resp = await fetch(`/api/v1/cases/${c.id}/extract`, {
            method: 'POST',
            body: form,
          })
          if (!resp.ok) {
            const body = await resp.json().catch(() => ({})) as Record<string, unknown>
            const detail = typeof body['detail'] === 'string' ? body['detail'] : `Errore estrazione (${resp.status})`
            throw new Error(detail)
          }
          const data = await resp.json() as { fields?: ExtractFields; applied?: unknown }
          const fields = (data.fields || {}) as ExtractFields
          const hasUseful =
            fields['cpv_primary'] != null && String(fields['cpv_primary']).trim() !== '' ||
            fields['cpv'] != null && String(fields['cpv']).trim() !== '' ||
            fields['importo_complessivo'] != null && String(fields['importo_complessivo']).trim() !== '' ||
            fields['importo_lavori_base_gara'] != null && String(fields['importo_lavori_base_gara']).trim() !== '' ||
            fields['determina_a_contrarre'] != null && String(fields['determina_a_contrarre']).trim() !== '' ||
            fields['cig'] != null && String(fields['cig']).trim() !== '' ||
            fields['cup'] != null && String(fields['cup']).trim() !== '' ||
            fields['ente'] != null && String(fields['ente']).trim() !== ''
          if (hasUseful) {
            setExtractPreview(fields)
            setShowExtractPreview(true)
            setShowCreate(false)
          } else {
            // nessun dato utile -> wizard diretto (input a mano)
            setExtractPreview(null)
            const newId = c.id
            setShowCreate(false)
            resetCreateForm()
            await load(searchQuery.trim() || undefined)
            navigate(`/cases/${newId}/wizard-v2`)
            return
          }
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e)
          // Estrazione fallita: la pratica resta in bozza, avviso in dashboard.
          setShowCreate(false)
          resetCreateForm()
          setError(msg.includes('413') || msg.toLowerCase().includes('troppo grande')
            ? 'File troppo grande (limite 20 MB). La pratica è in bozza: aprila per inserimento manuale.'
            : `${msg} — la pratica è in bozza: aprila per inserimento manuale.`)
        } finally {
          setExtractLoading(false)
        }
      } else {
        // nessun file -> wizard diretto
        const newId = c.id
        setShowCreate(false)
        resetCreateForm()
        await load(searchQuery.trim() || undefined)
        navigate(`/cases/${newId}/wizard-v2`)
        return
      }
      await load(searchQuery.trim() || undefined)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
      setExtractLoading(false)
    }
  }

  const acceptExtract = async () => {
    if (!createdCaseId || !extractPreview) return
    try {
      const cpv = (extractPreview['cpv_primary'] ?? extractPreview['cpv'] ?? extractPreview['cpv_code'] ?? '') as string
      const cpvStr = typeof cpv === 'string' ? cpv.trim() : String(cpv).trim()
      const amount = cleanImporto(extractPreview['importo_complessivo'])
      const contractType = mapNatura(extractPreview['natura'])
      const asDate = (v: unknown): string | null =>
        typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
      const durationRaw = extractPreview['durata_mesi']
      const payload: Record<string, unknown> = {
        current_step: 1,
        contract_type: contractType || '',
        stipulation_date: asDate(extractPreview['data_stipula']),
        execution_start_date: asDate(extractPreview['data_inizio']),
        contract_end_date: asDate(extractPreview['data_fine']),
        duration_months: typeof durationRaw === 'number' && Number.isInteger(durationRaw) && durationRaw >= 0 ? durationRaw : null,
        cpv_code: cpvStr || null,
        cpv_description: (extractPreview['oggetto'] as string) || null,
        cpv_selections: cpvStr ? [{ cpv_code: cpvStr, description: (extractPreview['oggetto'] as string) || undefined }] : [],
        ateco_selections: [],
        amount: amount || 0,
        base_works_amount: cleanImporto(extractPreview['importo_lavori_base_gara']) || null,
        safety_costs_psc: cleanImporto(extractPreview['oneri_sicurezza']) || null,
        tender_discount_percent: cleanImporto(extractPreview['ribasso_percent']) ?? null,
        determina_reference:
          typeof extractPreview['determina_a_contrarre'] === 'string' && extractPreview['determina_a_contrarre'].trim()
            ? extractPreview['determina_a_contrarre'].trim()
            : null,
        base_period: null,
        comparison_period: null,
        indices_config: null,
        result: null,
      }
      const res = await fetch(`/api/v1/cases/${createdCaseId}/wizard-v2`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const body = await res.text()
        setError(`Salvataggio wizard-v2 fallito (${res.status}): ${body.slice(0, 300)}`)
        return
      }
      const extractedCig = typeof extractPreview['cig'] === 'string' ? extractPreview['cig'].trim() : ''
      const extractedCup = typeof extractPreview['cup'] === 'string' ? extractPreview['cup'].trim() : ''
      const extractedEnte = typeof extractPreview['ente'] === 'string' ? extractPreview['ente'].trim() : ''
      const casePatch: { cig?: string; cup?: string; stazione_appaltante?: string } = {}
      if (extractedCig) casePatch.cig = extractedCig
      if (extractedCup) casePatch.cup = extractedCup
      if (extractedEnte) casePatch.stazione_appaltante = extractedEnte
      if (Object.keys(casePatch).length > 0) {
        await api.cases.update(createdCaseId, casePatch).catch(() => {})
      }
      const id = createdCaseId
      resetCreateForm()
      navigate(`/cases/${id}/wizard-v2`)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const formatPreviewValue = (v: unknown): string => {
    if (v == null || v === '') return '— non trovato'
    if (typeof v === 'number') {
      // importo: format as euro
      return formatItCurrency(v)
    }
    return String(v)
  }

  return (
    <>
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>Pratiche</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={() => setDeleteDraftsOpen(true)}
            style={{
              padding: '10px 20px', background: 'var(--color-bg-card)', color: 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)', borderRadius: 8, fontSize: 14, fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Elimina bozze
          </button>
          <button
            onClick={() => {
              setShowCreate(true)
              // Default da Impostazioni (DB): non sovrascrive un valore già digitato.
              if (!stazioneAppaltante) {
                api.settings.get(getDeviceId())
                  .then(d => {
                    const pre = d.preferences?.prefilled_ente
                    if (pre) setStazioneAppaltante(prev => prev || pre)
                  })
                  .catch(() => {})
              }
            }}
            style={{
              padding: '10px 20px', background: 'var(--color-primary)', color: 'var(--color-primary-text)',
              border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            + Nuova pratica
          </button>
        </div>
      </div>

      {error && (
        <div style={{ padding: 12, background: 'var(--color-bg-error)', color: 'var(--color-text-error)', borderRadius: 8, marginBottom: 16 }}>
          {error}
        </div>
      )}

      <div style={{
        position: 'relative', marginBottom: 20,
      }}>
        <svg style={{
          position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)',
          color: 'var(--color-text-light)', pointerEvents: 'none',
        }} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.35-4.35" />
        </svg>
        <input
          placeholder="Cerca per testo, CIG, operatore economico..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          style={{
            width: '100%', padding: '12px 12px 12px 40px', border: '1px solid var(--color-border)',
            borderRadius: 8, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box',
            outline: 'none', background: 'var(--color-bg-input)', color: 'var(--color-text-primary)',
          }}
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            style={{
              position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
              background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-light)',
              fontSize: 16, padding: '4px 8px',
            }}
          >
            ✕
          </button>
        )}
      </div>

      {showCreate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-case-modal-title"
          onClick={e => {
            if (e.target === e.currentTarget && !creating && !extractLoading) closeCreateModal()
          }}
          onKeyDown={e => {
            if (e.key === 'Escape' && !creating && !extractLoading) closeCreateModal()
          }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.35)',
            backdropFilter: 'blur(6px)',
            WebkitBackdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 50,
            padding: 16,
          }}
        >
          <div
            style={{
              background: 'var(--color-bg-card)',
              borderRadius: 14,
              width: '100%',
              maxWidth: 640,
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 20px 50px rgba(0,0,0,0.2)',
              border: '1px solid var(--color-border)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '18px 24px',
                borderBottom: '1px solid var(--color-border-light)',
              }}
            >
              <h2 id="new-case-modal-title" style={{ fontSize: 18, fontWeight: 600, margin: 0, color: 'var(--color-text-primary)' }}>
                Nuova pratica
              </h2>
              <button
                type="button"
                aria-label="Chiudi"
                onClick={closeCreateModal}
                disabled={creating || extractLoading}
                style={{
                  background: 'none',
                  border: 'none',
                  fontSize: 18,
                  lineHeight: 1,
                  padding: '4px 8px',
                  cursor: creating || extractLoading ? 'not-allowed' : 'pointer',
                  color: 'var(--color-text-muted)',
                  opacity: creating || extractLoading ? 0.4 : 1,
                }}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: 24, overflowY: 'auto', flex: 1 }}>
              <input
                autoFocus
                placeholder="Titolo pratica *"
                value={title} onChange={e => setTitle(e.target.value)}
                style={inputStyle}
              />
              <input
                placeholder="Creato da (opzionale)"
                value={createdBy} onChange={e => setCreatedBy(e.target.value)}
                style={inputStyle}
              />
              <input
                placeholder="CIG (opzionale)"
                value={cig} onChange={e => setCig(e.target.value)}
                style={inputStyle}
              />
              <input
                placeholder="Stazione appaltante (opzionale)"
                value={stazioneAppaltante} onChange={e => setStazioneAppaltante(e.target.value)}
                style={inputStyle}
              />
              <input
                placeholder="CUP (opzionale, anche più codici separati da virgola)"
                value={cup} onChange={e => setCup(e.target.value)}
                style={inputStyle}
              />
              <input
                placeholder="Lotto / Contratto (opzionale)"
                value={lotto} onChange={e => setLotto(e.target.value)}
                style={inputStyle}
              />
              <input
                placeholder="Operatore economico (opzionale)"
                value={operatore} onChange={e => setOperatore(e.target.value)}
                style={inputStyle}
              />
              <div style={{ marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>Note (opzionale)</div>
                <NotesEditor value={notes} onChange={setNotes} placeholder="Note (opzionale)" />
              </div>

              {/* Upload facoltativo */}
              <div style={{
                marginTop: 16, marginBottom: 4, padding: 16, borderRadius: 10,
                border: '1px dashed var(--color-border)', background: 'var(--color-bg-hover)',
              }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 4 }}>
                  Hai un documento del contratto? <span style={{ fontWeight: 400, color: 'var(--color-text-muted)' }}>(facoltativo)</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 10, lineHeight: 1.4 }}>
                  Carica determina, bando o contratto — estraiamo CIG, importo, durata, CPV per te. Nessun dato viene salvato senza la tua conferma.
                </div>
                <label style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
                  background: 'var(--color-bg-card)', border: '1px solid var(--color-border)', borderRadius: 8,
                  cursor: 'pointer', fontSize: 13, color: 'var(--color-text-secondary)',
                }}>
                  <span style={{ fontSize: 18 }}>📄</span>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {uploadFile ? uploadFile.name : 'Carica PDF o DOCX (max 20 MB)'}
                  </span>
                  <span style={{
                    padding: '6px 12px', background: 'var(--color-primary)', color: 'var(--color-primary-text)',
                    borderRadius: 6, fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap',
                  }}>
                    {uploadFile ? 'Cambia file' : 'Sfoglia'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.docx"
                    style={{ display: 'none' }}
                    onChange={e => {
                      const f = e.target.files?.[0] || null
                      if (f && f.size > 20 * 1024 * 1024) {
                        setExtractError('File troppo grande (limite 20 MB).')
                        setUploadFile(null)
                        e.target.value = ''
                        return
                      }
                      setExtractError('')
                      setUploadFile(f)
                    }}
                  />
                </label>
                {uploadFile && (
                  <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, color: 'var(--color-text-muted)', flex: 1 }}>
                      {(uploadFile.size / 1024 / 1024).toFixed(2)} MB — verrà analizzato alla creazione
                    </span>
                    <button
                      onClick={() => setUploadFile(null)}
                      style={{ background: 'none', border: 'none', color: 'var(--color-text-error)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}
                    >
                      Rimuovi
                    </button>
                  </div>
                )}
                {extractError && showCreate && (
                  <div style={{ marginTop: 8, fontSize: 12, color: 'var(--color-text-error)' }}>{extractError}</div>
                )}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                gap: 8,
                padding: '14px 24px',
                borderTop: '1px solid var(--color-border-light)',
                background: 'var(--color-bg-card)',
                alignItems: 'center',
              }}
            >
              <button
                onClick={create}
                disabled={creating || extractLoading || !title.trim()}
                style={{
                  ...btnStyle,
                  opacity: (creating || extractLoading || !title.trim()) ? 0.6 : 1,
                  cursor: (creating || extractLoading) ? 'wait' : 'pointer',
                }}
              >
                {extractLoading ? 'Analizzo documento…' : creating ? 'Creo pratica…' : uploadFile ? 'Crea e analizza' : 'Crea e apri'}
              </button>
              <button
                onClick={closeCreateModal}
                disabled={creating || extractLoading}
                style={{ ...btnStyle, background: 'var(--color-bg-hover)', color: 'var(--color-text-secondary)', opacity: (creating || extractLoading) ? 0.5 : 1 }}
              >
                Annulla
              </button>
              {extractLoading && <span style={{ fontSize: 12, color: 'var(--color-text-muted)', marginLeft: 8 }}>Estrazione in corso…</span>}
            </div>
          </div>
        </div>
      )}

      {/* Modal preview dati trovati */}
      {showExtractPreview && extractPreview && createdCaseId && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16,
        }}>
          <div style={{
            background: 'var(--color-bg-card)', borderRadius: 12, padding: 24, maxWidth: 560, width: '100%',
            boxShadow: '0 8px 32px rgba(0,0,0,0.18)', maxHeight: '90vh', overflowY: 'auto',
          }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, marginTop: 0, color: 'var(--color-text-primary)' }}>Dati trovati nel documento</h2>
            <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: 4, marginBottom: 16, lineHeight: 1.4 }}>
              Abbiamo estratto questi campi. Conferma prima di salvare — puoi sempre correggere nei passi successivi.
            </p>
            <div style={{
              display: 'grid', gap: 8, fontSize: 13, background: 'var(--color-bg-hover)', padding: 16, borderRadius: 8,
              border: '1px solid var(--color-border)', marginBottom: 16,
            }}>
              {([
                ['Ente', extractPreview['ente']],
                ['CIG', extractPreview['cig']],
                ['CUP', extractPreview['cup']],
                ['Importo', (() => {
                  const v = extractPreview['importo_complessivo']
                  if (v == null || v === '') return '— non trovato'
                  if (typeof v === 'number') return formatItCurrency(v)
                  return formatPreviewValue(v)
                })()],
                ['Durata', (() => {
                  const v = extractPreview['durata_mesi']
                  if (v == null || v === '') return '— non trovato'
                  return `${String(v)} mesi`
                })()],
                ['CPV', (() => {
                  const v = extractPreview['cpv_primary'] ?? extractPreview['cpv']
                  if (v == null || v === '') return '— non trovato'
                  return String(v)
                })()],
                ['Oggetto', extractPreview['oggetto'] ?? extractPreview['object_description']],
                ...(['Stipula|data_stipula', 'Avvio|data_inizio', 'Termine|data_fine'].map(spec => {
                  const [label, key] = spec.split('|') as [string, string]
                  const v = extractPreview[key]
                  const shown = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
                    ? new Date(v).toLocaleDateString('it-IT')
                    : '— non trovato'
                  return [label, shown] as [string, unknown]
                })),
              ] as Array<[string, unknown]>).map(([label, val]) => (
                <div key={label} style={{ display: 'flex', gap: 12 }}>
                  <span style={{ width: 90, color: 'var(--color-text-muted)', fontWeight: 600, flexShrink: 0 }}>{label}:</span>
                  <span style={{ color: 'var(--color-text-primary)', wordBreak: 'break-word' }}>{formatPreviewValue(val)}</span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                onClick={acceptExtract}
                style={{ ...btnStyle, width: '100%', background: 'var(--color-primary)', color: 'var(--color-primary-text)' }}
              >
                ✅ Usa questi dati — avvia il wizard (5 passi)
              </button>
              <button
                onClick={() => {
                  // chiude preview senza navigare — pratica resta in bozza
                  setShowExtractPreview(false)
                  setExtractPreview(null)
                  setCreatedCaseId(null)
                  setUploadFile(null)
                }}
                style={{ ...btnStyle, width: '100%', background: 'none', color: 'var(--color-text-muted)', border: 'none' }}
              >
                Annulla
              </button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div style={{ color: 'var(--color-text-muted)' }}>Caricamento...</div>
      ) : cases.length === 0 ? (
        <div style={{
          background: 'var(--color-bg-card)', padding: 48, borderRadius: 12, textAlign: 'center',
          color: 'var(--color-text-light)',
        }}>
          Nessuna pratica. Creane una nuova per iniziare.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {cases.map(c => {
            const isDraft = c.status === 'draft'
            return (
            <div key={c.id}>
            <div
              onClick={() => {
                // Pratiche completate (o già al passo finale) → report visuale finale
                if (!isDraft || c.current_step >= 5) {
                  navigate(`/cases/${c.id}/report`)
                  return
                }
                if (c.current_step > 1) {
                  navigate(`/cases/${c.id}/wizard-v2`)
                } else {
                  navigate(`/cases/${c.id}`)
                }
              }}
              style={{
                background: 'var(--color-bg-card)', padding: '16px 20px', borderRadius: 10,
                cursor: 'pointer', display: 'flex', justifyContent: 'space-between',
                alignItems: 'center', boxShadow: '0 1px 2px var(--color-shadow)',
                transition: 'box-shadow 0.15s', gap: 12,
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, marginBottom: 4, color: 'var(--color-text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  {c.title}
                  {c.has_revision_plan && (
                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 6, background: 'var(--color-bg-info)', color: 'var(--color-text-info)' }}>Ricorrente</span>
                  )}
                  {(c.contract_type === 'works' || c.has_works_sals) && (
                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 6, background: 'var(--color-bg-info)', color: 'var(--color-text-info)' }}>
                      Lavori{c.works_sals_count ? ` · ${c.works_sals_count} SAL` : ''}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                  {c.created_by && `${c.created_by} · `}{formatDate(c.created_at)}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <span style={{
                  padding: '4px 10px', borderRadius: 20, fontSize: 12, fontWeight: 600,
                  background: c.status === 'completed' ? 'var(--color-bg-success)' : c.status === 'draft' ? 'var(--color-bg-warning)' : 'var(--color-bg-info)',
                  color: c.status === 'completed' ? 'var(--color-text-success)' : c.status === 'draft' ? 'var(--color-text-warning)' : 'var(--color-text-info)',
                }}>
                  {statusLabel(c.status)}
                </span>
                <span style={{ fontSize: 13, color: 'var(--color-text-light)' }}>
                  Step {c.current_step}/5
                </span>
                {isDraft ? (
                  c.current_step <= 1 ? (
                  <button
                    onClick={e => { e.stopPropagation(); navigate(`/cases/${c.id}/wizard-v2`) }}
                    title="Apri il wizard (5 passi)"
                    style={{
                      padding: '6px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                      background: 'var(--color-primary)', color: 'var(--color-primary-text)', border: 'none', cursor: 'pointer',
                    }}
                  >
                    Apri wizard →
                  </button>
                  ) : (
                  <button
                    onClick={e => {
                      e.stopPropagation()
                      navigate(`/cases/${c.id}/wizard-v2`)
                    }}
                    style={{
                      padding: '6px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                      background: 'var(--color-bg-card)', color: 'var(--color-text-secondary)', border: '1px solid var(--color-border)', cursor: 'pointer',
                    }}
                  >
                    Continua wizard →
                  </button>
                  )
                ) : null}
                {c.has_revision_plan && (
                  <button
                    onClick={async e => {
                      e.stopPropagation()
                      const next = expandedCase === c.id ? null : c.id
                      setExpandedCase(next)
                      if (next && !cyclesByCase[next]) {
                        try {
                          const res = await api.revisionPlans.cycles(next)
                          setCyclesByCase(prev => ({ ...prev, [next]: res.cycles || [] }))
                        } catch {
                          setCyclesByCase(prev => ({ ...prev, [next]: [] }))
                        }
                      }
                    }}
                    title="Mostra cicli di revisione"
                    style={{ padding: '4px 8px', border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg-card)', color: 'var(--color-text-muted)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}
                  >
                    {expandedCase === c.id ? '▲' : '▼'} Cicli
                  </button>
                )}
                {(c.contract_type === 'works' || c.has_works_sals) && (
                  <button
                    onClick={async e => {
                      e.stopPropagation()
                      const next = expandedCase === c.id ? null : c.id
                      setExpandedCase(next)
                      if (next && !worksSalsByCase[next]) {
                        try {
                          const res = await fetch(`/api/v1/cases/${next}/works-sals`)
                          if (res.ok) {
                            const j = await res.json()
                            setWorksSalsByCase(prev => ({ ...prev, [next]: { summary: j.summary || null, sals: j.sals || [] } }))
                          } else {
                            setWorksSalsByCase(prev => ({ ...prev, [next]: { summary: null, sals: [] } }))
                          }
                        } catch {
                          setWorksSalsByCase(prev => ({ ...prev, [next]: { summary: null, sals: [] } }))
                        }
                      }
                    }}
                    title="Mostra SAL revisionali lavori"
                    style={{ padding: '4px 8px', border: '1px solid var(--color-border)', borderRadius: 6, background: 'var(--color-bg-card)', color: 'var(--color-text-muted)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}
                  >
                    {expandedCase === c.id ? '▲' : '▼'} SAL
                  </button>
                )}
                <button
                  onClick={async e => {
                    e.stopPropagation()
                    if (duplicatingId) return
                    setDuplicatingId(c.id)
                    setError('')
                    try {
                      const res = await fetch(`/api/v1/cases/${c.id}/duplicate`, { method: 'POST' })
                      if (!res.ok) throw new Error(`HTTP ${res.status}`)
                      const dup = (await res.json()) as { id: string }
                      navigate(`/cases/${dup.id}/wizard-v2`)
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Errore duplicazione pratica')
                    } finally {
                      setDuplicatingId(null)
                    }
                  }}
                  disabled={!!duplicatingId}
                  title="Duplica dati di apertura e riparti dal passo 2"
                  style={{
                    padding: '4px 8px', border: '1px solid var(--color-border)', borderRadius: 6,
                    background: 'var(--color-bg-card)', color: 'var(--color-text-secondary)',
                    cursor: duplicatingId === c.id ? 'wait' : duplicatingId ? 'not-allowed' : 'pointer',
                    fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
                    opacity: duplicatingId === c.id ? 0.6 : duplicatingId ? 0.4 : 1,
                  }}
                >
                  {duplicatingId === c.id ? 'Duplico…' : 'Duplica'}
                </button>
                <button
                  onClick={e => {
                    e.stopPropagation()
                    setDeleteCaseTarget(c)
                  }}
                  title="Elimina pratica"
                  style={{
                    padding: '4px 8px', border: 'none', borderRadius: 6,
                    background: 'transparent', color: 'var(--color-text-light)', cursor: 'pointer',
                    fontSize: 13, fontWeight: 600, fontFamily: 'inherit',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.color = 'var(--color-text-error)'; e.currentTarget.style.background = 'var(--color-bg-error)' }}
                  onMouseLeave={e => { e.currentTarget.style.color = 'var(--color-text-light)'; e.currentTarget.style.background = 'transparent' }}
                >
                  Elimina
                </button>
              </div>
            </div>
            {(c.contract_type === 'works' || c.has_works_sals) && expandedCase === c.id && (() => {
              const info = worksSalsByCase[c.id]
              const salsList = info?.sals || []
              const sm = info?.summary
              return (
                <div style={{ marginTop: 4, padding: '10px 16px', background: 'var(--color-bg-muted)', borderRadius: 8, fontSize: 12 }}>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', color: 'var(--color-text-muted)' }}>
                      {sm?.contract_amount != null && (
                        <span>Contratto: <strong style={{ color: 'var(--color-text-primary)' }}>{formatItCurrency(sm.contract_amount)}</strong></span>
                      )}
                      {sm && (
                        <span>SAL maturati: <strong style={{ color: 'var(--color-text-primary)' }}>{formatItCurrency(sm.total_sal_amount ?? 0)}</strong></span>
                      )}
                      {sm?.total_revision_amount != null && (
                        <span>Revisione totale: <strong style={{ color: 'var(--color-text-primary)' }}>{formatItCurrency(sm.total_revision_amount, { signed: true })}</strong></span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        onClick={e => {
                          e.stopPropagation()
                          navigate(c.current_step >= 5 ? `/cases/${c.id}/report` : `/cases/${c.id}/wizard-v2`)
                        }}
                        style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}
                      >
                        Gestisci SAL →
                      </button>
                      <button
                        onClick={async e => {
                          e.stopPropagation()
                          try {
                            const rr = await fetch(`/api/v1/report/v2/cases/${c.id}`)
                            if (!rr.ok) throw new Error(`HTTP ${rr.status}`)
                            const repData = await rr.json()
                            const { downloadReportPdf } = await import('../utils/reportPdf')
                            await downloadReportPdf(repData, `report-sal-${c.id}.pdf`, c.title)
                          } catch {
                            alert('Errore generazione PDF SAL')
                          }
                        }}
                        style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}
                      >
                        Scarica PDF SAL
                      </button>
                    </div>
                  </div>
                  {salsList.length === 0 ? (
                    <div style={{ color: 'var(--color-text-light)', fontStyle: 'italic' }}>Nessuna SAL inserita.</div>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ color: 'var(--color-text-muted)' }}>
                          <th style={{ textAlign: 'left', padding: '4px 6px' }}>#</th>
                          <th style={{ textAlign: 'left', padding: '4px 6px' }}>SAL</th>
                          <th style={{ textAlign: 'left', padding: '4px 6px' }}>Periodo</th>
                          <th style={{ textAlign: 'right', padding: '4px 6px' }}>Importo SAL</th>
                          <th style={{ textAlign: 'right', padding: '4px 6px' }}>Var. %</th>
                          <th style={{ textAlign: 'right', padding: '4px 6px' }}>Revisione €</th>
                          <th style={{ textAlign: 'left', padding: '4px 6px' }}>Stato</th>
                        </tr>
                      </thead>
                      <tbody>
                        {salsList.map((s: any) => (
                          <tr key={s.id} style={{ borderTop: '1px solid var(--color-border-light)' }}>
                            <td style={{ padding: '4px 6px' }}>{s.sequence_no}</td>
                            <td style={{ padding: '4px 6px', fontWeight: 600 }}>{s.label}</td>
                            <td style={{ padding: '4px 6px', fontFamily: 'monospace' }}>
                              {s.period_start === s.period_end
                                ? s.period_start?.slice(0, 7)
                                : `${s.period_start?.slice(0, 7)} → ${s.period_end?.slice(0, 7)}`}
                            </td>
                            <td style={{ padding: '4px 6px', textAlign: 'right' }}>{formatItCurrency(s.amount ?? 0)}</td>
                            <td style={{ padding: '4px 6px', textAlign: 'right' }}>
                              {s.variation_percent != null ? formatItPercent(s.variation_percent, { decimals: 2, signed: true }) : '—'}
                            </td>
                            <td style={{ padding: '4px 6px', textAlign: 'right', fontWeight: 600 }}>
                              {s.revision_amount != null ? formatItCurrency(s.revision_amount, { signed: true }) : '—'}
                            </td>
                            <td style={{ padding: '4px 6px' }}>{cycleStatusLabel(s.status)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )
            })()}
            {c.has_revision_plan && expandedCase === c.id && (
              <div style={{ marginTop: 4, padding: '10px 16px', background: 'var(--color-bg-muted)', borderRadius: 8, fontSize: 12 }}>
                <div style={{ marginBottom: 8 }}>
                  <button
                    onClick={async e => {
                      e.stopPropagation()
                      try {
                        const f = await fetch(`/api/v1/report/v2/cases/${c.id}/fascicolo`)
                        const data = await f.json()
                        const { downloadFascicoloPdf } = await import('../utils/reportPdf')
                        await downloadFascicoloPdf(c.title, data.cycles || [], `fascicolo-${c.id}.pdf`)
                      } catch (err) {
                        alert('Errore generazione fascicolo')
                      }
                    }}
                    style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}
                  >Scarica fascicolo PDF</button>
                </div>
                {(cyclesByCase[c.id] || []).length === 0 ? (
                  <div style={{ color: 'var(--color-text-light)', fontStyle: 'italic' }}>Nessun ciclo.</div>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ color: 'var(--color-text-muted)' }}>
                        <th style={{ textAlign: 'left', padding: '4px 6px' }}>#</th>
                        <th style={{ textAlign: 'left', padding: '4px 6px' }}>Periodo</th>
                        <th style={{ textAlign: 'left', padding: '4px 6px' }}>Stato</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>Var. %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(cyclesByCase[c.id] || []).map((cy: any) => (
                        <tr key={cy.id} style={{ borderTop: '1px solid var(--color-border-light)' }}>
                          <td style={{ padding: '4px 6px' }}>{cy.sequence_no}</td>
                          <td style={{ padding: '4px 6px', fontFamily: 'monospace' }}>{cy.comparison_period?.slice(0,7)}</td>
                          <td style={{ padding: '4px 6px' }}>{cycleStatusLabel(cy.status)}</td>
                          <td style={{ padding: '4px 6px', textAlign: 'right' }}>{cy.variation_percent != null ? formatItPercent(cy.variation_percent, { decimals: 2 }) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
            </div>
            )
          })}
        </div>
      )}
    </div>

    {deleteDraftsOpen && (
      <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
        <div style={{ background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, width: 400, boxShadow: '0 4px 20px var(--color-shadow)' }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Elimina bozze</h3>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--color-text-muted)' }}>
            Eliminare tutte le pratiche in stato "Bozza"? L'operazione è irreversibile.
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button onClick={() => setDeleteDraftsOpen(false)} disabled={deleteDraftsBusy} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer' }}>Annulla</button>
            <button
              disabled={deleteDraftsBusy}
              onClick={async () => {
                setDeleteDraftsBusy(true)
                try {
                  const res = await fetch('/api/v1/cases/delete-drafts', { method: 'POST' })
                  if (res.ok) {
                    const j = await res.json()
                    alert(`Eliminate ${j.deleted} bozze`)
                    setDeleteDraftsOpen(false)
                    load(searchQuery.trim() || undefined)
                  }
                } catch { /* ignore */ }
                finally { setDeleteDraftsBusy(false) }
              }}
              style={{ padding: '6px 12px', borderRadius: 8, background: 'var(--color-text-error)', color: 'var(--color-bg-card)', border: 'none', cursor: 'pointer', fontWeight: 600, opacity: deleteDraftsBusy ? 0.6 : 1 }}
            >Elimina</button>
          </div>
        </div>
      </div>
    )}

    {deleteCaseTarget && (
      <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
        <div style={{ background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, width: 400, boxShadow: '0 4px 20px var(--color-shadow)' }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>Elimina pratica</h3>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--color-text-muted)' }}>
            Eliminare la pratica "{deleteCaseTarget.title}"? L'operazione è irreversibile.
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button onClick={() => setDeleteCaseTarget(null)} disabled={deleteCaseBusy} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-bg-card)', cursor: 'pointer' }}>Annulla</button>
            <button
              disabled={deleteCaseBusy}
              onClick={async () => {
                setDeleteCaseBusy(true)
                try {
                  await api.cases.delete(deleteCaseTarget.id)
                  setDeleteCaseTarget(null)
                  load(searchQuery.trim() || undefined)
                } catch { /* ignore */ }
                finally { setDeleteCaseBusy(false) }
              }}
              style={{ padding: '6px 12px', borderRadius: 8, background: 'var(--color-text-error)', color: 'var(--color-bg-card)', border: 'none', cursor: 'pointer', fontWeight: 600, opacity: deleteCaseBusy ? 0.6 : 1 }}
            >Elimina</button>
          </div>
        </div>
      </div>
    )}

    </>
  )
}

const inputStyle: React.CSSProperties = {
  display: 'block', width: '100%', padding: '10px 12px', marginBottom: 8,
  border: '1px solid var(--color-border)', borderRadius: 6, fontSize: 14,
  fontFamily: 'inherit', boxSizing: 'border-box',
  background: 'var(--color-bg-input)', color: 'var(--color-text-primary)',
}

const btnStyle: React.CSSProperties = {
  padding: '10px 20px', background: 'var(--color-primary)', color: 'var(--color-primary-text)',
  border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600,
  cursor: 'pointer',
}
