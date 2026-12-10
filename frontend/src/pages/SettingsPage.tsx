import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { useTheme } from '../theme'
import { getDeviceId } from '../components/utils'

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

function ImportModal({ onClose }: { onClose: () => void }) {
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
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--color-overlay)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)',
    }}>
      <div style={{
        background: 'var(--color-bg-card)', borderRadius: 12, padding: 28, minWidth: 460,
        maxWidth: 540, boxShadow: '0 4px 24px var(--color-shadow-heavy)',
      }}>
        <h3 style={{ margin: '0 0 16px', fontSize: 18, color: 'var(--color-text-primary)' }}>Importa CSV ISTAT</h3>

        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 16 }}>
          Seleziona un file CSV scaricato dal portale ISTAT (formato SDMX). Se il CSV contiene la colonna DATAFLOW la configurazione viene rilevata automaticamente.
        </p>

        <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
          <div style={{ flex: 1 }}>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>Tipo dati</label>
            <select value={groupKey} onChange={e => setGroupKey(e.target.value)} style={{ width: '100%', padding: '8px 10px', fontSize: 13, border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' }}>
              {GROUP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 4 }}>Frequenza</label>
            <select value={freq} onChange={e => setFreq(e.target.value)} style={{ padding: '8px 10px', fontSize: 13, border: '1px solid var(--color-border)', borderRadius: 8, background: 'var(--color-bg-input)', color: 'var(--color-text-primary)' }}>
              {FREQ_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".csv"
          onChange={e => setFile(e.target.files?.[0] || null)}
          style={{ marginBottom: 16, color: 'var(--color-text-primary)' }}
        />
        {file && <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 12 }}>{file.name} ({(file.size / 1024).toFixed(1)} KB)</p>}

        {error && (
          <div style={{
            padding: '8px 12px', background: 'var(--color-bg-error)', color: 'var(--color-text-error)',
            borderRadius: 8, marginBottom: 12, fontSize: 13,
            whiteSpace: 'pre-wrap',
          }}>{error}</div>
        )}

        {result && (
          <div style={{
            padding: '8px 12px', background: 'var(--color-bg-success)', color: 'var(--color-text-success)',
            borderRadius: 8, marginBottom: 12, fontSize: 13,
            whiteSpace: 'pre-wrap',
          }}>{result}</div>
        )}

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            style={{
              padding: '8px 20px', borderRadius: 8, border: '1px solid var(--color-border)',
              background: 'var(--color-bg-card)', cursor: 'pointer', fontSize: 14,
              color: 'var(--color-text-secondary)',
            }}
          >
            Chiudi
          </button>
          <button
            onClick={handleUpload}
            disabled={!file || loading}
            style={{
              padding: '8px 20px', borderRadius: 8, border: 'none',
              background: !file || loading ? 'var(--color-text-light)' : 'var(--color-primary)',
              color: '#fff', cursor: !file || loading ? 'not-allowed' : 'pointer',
              fontSize: 14, fontWeight: 600,
            }}
          >
            {loading ? 'Importazione...' : 'Importa CSV'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const { theme, isDark, setTheme } = useTheme()
  const [prefEnte, setPrefEnte] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [showImport, setShowImport] = useState(false)

  // backup / restore
  const [exporting, setExporting] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importing, setImporting] = useState(false)
  const [importConfirm, setImportConfirm] = useState(false)
  const [importResult, setImportResult] = useState<string | null>(null)
  const [importError, setImportError] = useState('')

  const loadSettings = useCallback(async () => {
    setLoading(true)
    try {
      const deviceId = getDeviceId()
      const res = await fetch(`/api/v1/settings?device_id=${encodeURIComponent(deviceId)}`)
      if (!res.ok) throw new Error('Errore caricamento impostazioni')
      const data = await res.json()
      setPrefEnte(data.preferences?.prefilled_ente || '')
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadSettings()
  }, [loadSettings])

  const save = async () => {
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const deviceId = getDeviceId()
      const res = await fetch('/api/v1/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_id: deviceId,
          preferences: { prefilled_ente: prefEnte || null },
        }),
      })
      if (!res.ok) throw new Error('Errore salvataggio impostazioni')
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ maxWidth: 600, margin: '0 auto' }}>
      {/* Theme Settings */}
      <div style={{
        background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, marginBottom: 16,
        boxShadow: '0 1px 3px var(--color-shadow)',
      }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 20, color: 'var(--color-text-primary)' }}>Tema</h2>
        <p style={{ margin: '0 0 20px', color: 'var(--color-text-muted)', fontSize: 14 }}>
          Scegli la modalità di visualizzazione dell'applicazione
        </p>
        <div style={{ display: 'flex', gap: 12 }}>
          <button
            onClick={() => setTheme('light')}
            style={{
              flex: 1, padding: '16px 20px', borderRadius: 10,
              border: theme === 'light' ? '2px solid var(--color-primary)' : '2px solid var(--color-border)',
              background: theme === 'light' ? 'var(--color-bg-card)' : 'var(--color-bg)',
              cursor: 'pointer', textAlign: 'center', fontFamily: 'inherit',
            }}
          >
            <div style={{ fontSize: 32, marginBottom: 8 }}>☀️</div>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--color-text-primary)' }}>Chiaro</div>
          </button>
          <button
            onClick={() => setTheme('dark')}
            style={{
              flex: 1, padding: '16px 20px', borderRadius: 10,
              border: theme === 'dark' ? '2px solid var(--color-primary)' : '2px solid var(--color-border)',
              background: theme === 'dark' ? 'var(--color-bg-card)' : 'var(--color-bg)',
              cursor: 'pointer', textAlign: 'center', fontFamily: 'inherit',
            }}
          >
            <div style={{ fontSize: 32, marginBottom: 8 }}>🌙</div>
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--color-text-primary)' }}>Scuro</div>
          </button>
        </div>
      </div>

      <div style={{
        background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, marginBottom: 16,
        boxShadow: '0 1px 3px var(--color-shadow)',
      }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 20, color: 'var(--color-text-primary)' }}>Impostazioni</h2>
        <p style={{ margin: '0 0 20px', color: 'var(--color-text-muted)', fontSize: 14 }}>
          Valori predefiniti per le nuove pratiche
        </p>

        {loading ? (
          <div style={{ color: 'var(--color-text-muted)' }}>Caricamento...</div>
        ) : (
          <>
            <div style={{ marginBottom: 20 }}>
              <label style={{ display: 'block', marginBottom: 6, fontSize: 14, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                Ente / Stazione appaltante predefinito (condiviso)
              </label>
              <input
                type="text"
                value={prefEnte}
                onChange={e => setPrefEnte(e.target.value)}
                placeholder="es. Comune di Milano"
                style={{
                  width: '100%', padding: '10px 14px', fontSize: 14,
                  border: '1px solid var(--color-border)', borderRadius: 8, outline: 'none',
                  boxSizing: 'border-box',
                  background: 'var(--color-bg-input)', color: 'var(--color-text-primary)',
                }}
              />
              <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--color-text-light)' }}>
                Vale per tutti gli utenti e tutti i browser. Verrà precompilato automaticamente nello step 1 del wizard. Modificabile in fase di compilazione.
              </p>
            </div>

            {error && (
              <div style={{
                padding: '8px 12px', background: 'var(--color-bg-error)', color: 'var(--color-text-error)',
                borderRadius: 8, marginBottom: 16, fontSize: 13,
              }}>
                {error}
              </div>
            )}

            <button
              onClick={save}
              disabled={saving}
              style={{
                padding: '10px 24px', borderRadius: 8, border: 'none',
                background: 'var(--color-primary)', color: 'var(--color-primary-text)', cursor: 'pointer',
                fontSize: 14, fontWeight: 600,
              }}
            >
              {saving ? 'Salvataggio...' : saved ? 'Salvato ✓' : 'Salva impostazioni'}
            </button>
          </>
        )}
      </div>

      <div style={{
        background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, marginBottom: 16,
        boxShadow: '0 1px 3px var(--color-shadow)',
      }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 20, color: 'var(--color-text-primary)' }}>Dati ISTAT</h2>
        <p style={{ margin: '0 0 20px', color: 'var(--color-text-muted)', fontSize: 14 }}>
          Importa manualmente file CSV scaricati dal portale ISTAT
        </p>
        <button
          onClick={() => setShowImport(true)}
          style={{
            padding: '10px 24px', borderRadius: 8, border: 'none',
            background: 'var(--color-primary)', color: 'var(--color-primary-text)', cursor: 'pointer',
            fontSize: 14, fontWeight: 600,
          }}
        >
          Importa CSV ISTAT
        </button>
      </div>

      {showImport && <ImportModal onClose={() => setShowImport(false)} />}

      <div style={{
        background: 'var(--color-bg-card)', padding: 24, borderRadius: 12, marginBottom: 16,
        boxShadow: '0 1px 3px var(--color-shadow)',
      }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 20, color: 'var(--color-text-primary)' }}>Database Backup</h2>
        <p style={{ margin: '0 0 20px', color: 'var(--color-text-muted)', fontSize: 14 }}>
          Esporta o importa l'intero database in formato pg_dump (.dump)
        </p>

        <div style={{ marginBottom: 16, padding: 16, background: 'var(--color-bg-offset)', borderRadius: 8 }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15, color: 'var(--color-text-primary)' }}>Esporta database</h3>
          <p style={{ margin: '0 0 12px', color: 'var(--color-text-muted)', fontSize: 13 }}>
            Scarica un dump completo con tutti i dati (pratiche, cataloghi, impostazioni).
          </p>
          <button
            onClick={() => { setExporting(true); api.backup.export(); setTimeout(() => setExporting(false), 1500) }}
            disabled={exporting}
            style={{
              padding: '10px 24px', borderRadius: 8, border: 'none',
              background: exporting ? 'var(--color-text-light)' : 'var(--color-primary)',
              color: 'var(--color-primary-text)', cursor: exporting ? 'not-allowed' : 'pointer',
              fontSize: 14, fontWeight: 600,
            }}
          >
            {exporting ? 'Avvio...' : 'Scarica dump'}
          </button>
        </div>

        <div style={{ padding: 16, background: 'var(--color-bg-offset)', borderRadius: 8 }}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15, color: 'var(--color-text-primary)' }}>Importa database</h3>
          <p style={{ margin: '0 0 12px', color: 'var(--color-text-muted)', fontSize: 13 }}>
            Carica un file .dump per ripristinare l'intero database. <strong style={{ color: 'var(--color-text-error)' }}>I dati esistenti verranno sovrascritti.</strong>
          </p>

          <input
            type="file"
            accept=".dump"
            onChange={e => { setImportFile(e.target.files?.[0] || null); setImportResult(null); setImportError('') }}
            style={{ marginBottom: 12, color: 'var(--color-text-primary)' }}
          />
          {importFile && (
            <p style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 12 }}>
              {importFile.name} ({(importFile.size / 1024 / 1024).toFixed(1)} MB)
            </p>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontSize: 13, color: 'var(--color-text-error)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={importConfirm}
              onChange={e => setImportConfirm(e.target.checked)}
            />
            Confermo di voler sovrascrivere TUTTI i dati attuali
          </label>

          {importError && (
            <div style={{
              padding: '8px 12px', background: 'var(--color-bg-error)', color: 'var(--color-text-error)',
              borderRadius: 8, marginBottom: 12, fontSize: 13, whiteSpace: 'pre-wrap',
            }}>{importError}</div>
          )}

          {importResult && (
            <div style={{
              padding: '8px 12px', background: 'var(--color-bg-success)', color: 'var(--color-text-success)',
              borderRadius: 8, marginBottom: 12, fontSize: 13, whiteSpace: 'pre-wrap',
            }}>{importResult}</div>
          )}

          <button
            onClick={async () => {
              if (!importFile) return
              setImporting(true)
              setImportError('')
              setImportResult(null)
              try {
                const msg = await api.backup.import(importFile)
                setImportResult(msg)
                setImportFile(null)
                setImportConfirm(false)
              } catch (e: any) {
                setImportError(e.message)
              } finally {
                setImporting(false)
              }
            }}
            disabled={!importFile || !importConfirm || importing}
            style={{
              padding: '10px 24px', borderRadius: 8, border: 'none',
              background: !importFile || !importConfirm || importing ? 'var(--color-text-light)' : 'var(--color-text-error)',
              color: '#fff', cursor: !importFile || !importConfirm || importing ? 'not-allowed' : 'pointer',
              fontSize: 14, fontWeight: 600,
            }}
          >
            {importing ? 'Importazione...' : 'Importa dump'}
          </button>
        </div>
      </div>
    </div>
  )
}
