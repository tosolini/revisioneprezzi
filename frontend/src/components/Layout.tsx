import { ReactNode, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useTheme } from '../theme'
import FontScaleControl from './FontScaleControl'
import pkg from '../../package.json'

declare const __BUILD_DATE__: string
const AUTHOR = 'Walter Tosolini'

export default function Layout({ children }: { children: ReactNode }) {
  const { isDark, toggleTheme } = useTheme()
  const loc = useLocation()
  const isActive = (p: string) => loc.pathname === p ? 'active' : ''
  const [showTop, setShowTop] = useState(false)
  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 320)
    window.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', minHeight: '100vh',
      background: 'var(--color-bg)', fontFamily: 'system-ui, -apple-system, sans-serif',
    }}>
      <nav style={{
        background: 'var(--color-bg-nav)', color: '#fff', padding: '0 24px',
        display: 'flex', alignItems: 'center', height: 56, gap: 16,
        overflowX: 'auto', flexShrink: 0,
        position: 'sticky', top: 0, zIndex: 40,
        boxShadow: '0 6px 20px -10px rgba(0, 0, 0, 0.5)',
      }}>
        <Link to="/" style={{ color: '#fff', textDecoration: 'none', fontWeight: 700, fontSize: 18, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <img
            src="/favicon.svg"
            alt=""
            width={24}
            height={24}
            style={{
              display: 'block',
              flexShrink: 0,
              borderRadius: 6,
              border: '1px solid rgba(255, 255, 255, 0.18)',
            }}
          />
          <span>Revisione Prezzi</span>
        </Link>
        <Link to="/" className={isActive('/')} style={{ color: 'var(--color-text-nav)', textDecoration: 'none', fontSize: 14, whiteSpace: 'nowrap' }}>
          Dashboard
        </Link>
        <Link to="/catalogs/istat" className={isActive('/catalogs/istat')} style={{ color: 'var(--color-text-nav)', textDecoration: 'none', fontSize: 14, whiteSpace: 'nowrap' }}>
          Indici ISTAT
        </Link>
        <Link to="/catalogs/cpv" className={isActive('/catalogs/cpv')} style={{ color: 'var(--color-text-nav)', textDecoration: 'none', fontSize: 14, whiteSpace: 'nowrap' }}>
          Catalogo CPV
        </Link>
        <Link to="/catalogs/ateco" className={isActive('/catalogs/ateco')} style={{ color: 'var(--color-text-nav)', textDecoration: 'none', fontSize: 14, whiteSpace: 'nowrap' }}>
          Catalogo ATECO
        </Link>
        <Link to="/catalogs/tol" className={isActive('/catalogs/tol')} style={{ color: 'var(--color-text-nav)', textDecoration: 'none', fontSize: 14, whiteSpace: 'nowrap' }}>
          Tabelle TOL
        </Link>
        <Link to="/dlgs36" className={isActive('/dlgs36')} style={{ color: 'var(--color-text-nav)', textDecoration: 'none', fontSize: 14, whiteSpace: 'nowrap' }}>
          DLGS 36 2023
        </Link>
        <Link to="/guida" className={isActive('/guida')} style={{ color: 'var(--color-text-nav)', textDecoration: 'none', fontSize: 14, whiteSpace: 'nowrap' }}>
          Guida
        </Link>

        {/* Controlli destra: scala caratteri, tema e impostazioni */}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
          <FontScaleControl />

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Passa a tema chiaro' : 'Passa a tema scuro'}
            title={isDark ? 'Passa a tema chiaro' : 'Passa a tema scuro'}
            style={{
              background: 'transparent', border: 'none', cursor: 'pointer',
              color: '#ccc', fontSize: 18, padding: '4px 8px',
              display: 'flex', alignItems: 'center', gap: 6,
              fontFamily: 'inherit',
            }}
          >
            {isDark ? '☀️' : '🌙'}
          </button>

          <Link to="/settings" className={isActive('/settings')} style={{ color: 'var(--color-text-nav)', textDecoration: 'none', fontSize: 14, whiteSpace: 'nowrap' }}>
            Impostazioni
          </Link>
        </div>
      </nav>

      <main className="app-main" style={{ maxWidth: 1200, margin: '0 auto', padding: '24px 24px 48px', width: '100%', flex: 1 }}>
        {children}
      </main>

      <footer style={{
        background: 'var(--color-bg-nav)', color: 'var(--color-text-footer)', padding: '12px 24px',
        textAlign: 'center', fontSize: 12, borderTop: '1px solid var(--color-border-lighter)',
      }}>
        Revisione Prezzi v{pkg.version} del {__BUILD_DATE__} &mdash; Autore: <Link to="https://www.tosolini.info" style={{ color: 'var(--color-text-footer)', textDecoration: 'underline' }}>{AUTHOR}</Link>
      </footer>
      {showTop && (
        <button
          type="button"
          aria-label="Torna in alto"
          title="Torna in alto"
          onClick={() => { window.scrollTo({ top: 0, behavior: 'smooth' }) }}
          style={{
            position: 'fixed', right: 20, bottom: 20, zIndex: 60,
            width: 44, height: 44, borderRadius: '50%', cursor: 'pointer',
            background: 'var(--color-bg-nav)', color: '#fff', border: 'none',
            boxShadow: '0 6px 20px rgba(0, 0, 0, 0.35)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 18, lineHeight: 1,
          }}
        >
          ↑
        </button>
      )}
    </div>
  )
}
