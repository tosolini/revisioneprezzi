import { useTheme } from '../theme'

export default function FontScaleControl() {
  const {
    fontScale,
    canIncreaseFontScale,
    canDecreaseFontScale,
    increaseFontScale,
    decreaseFontScale,
    resetFontScale,
  } = useTheme()

  const pct = Math.round(fontScale * 100)
  const isDefault = fontScale === 1

  const baseBtnStyle = {
    background: 'transparent',
    border: 'none',
    color: '#e5e7eb',
    fontFamily: 'inherit',
    height: 30,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    lineHeight: 1,
    transition: 'background-color 140ms ease, color 140ms ease, opacity 140ms ease',
  } as const

  return (
    <div
      role="group"
      aria-label="Dimensione caratteri"
      className="no-print"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        border: '1px solid rgba(255, 255, 255, 0.2)',
        borderRadius: 8,
        background: 'rgba(255, 255, 255, 0.06)',
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      <button
        type="button"
        className="font-scale-btn"
        onClick={decreaseFontScale}
        disabled={!canDecreaseFontScale}
        aria-label="Riduci dimensione caratteri"
        title="Riduci dimensione caratteri"
        style={{
          ...baseBtnStyle,
          minWidth: 30,
          padding: '0 7px',
          fontSize: 12,
          fontWeight: 700,
          cursor: canDecreaseFontScale ? 'pointer' : 'not-allowed',
          opacity: canDecreaseFontScale ? 1 : 0.4,
        }}
      >
        A-
      </button>

      <button
        type="button"
        className="font-scale-btn"
        onClick={resetFontScale}
        disabled={isDefault}
        aria-label={
          isDefault
            ? 'Dimensione caratteri predefinita 100%'
            : `Dimensione caratteri ${pct}%. Clicca per ripristinare 100%`
        }
        title={
          isDefault
            ? 'Dimensione caratteri predefinita (100%)'
            : 'Ripristina dimensione caratteri predefinita (100%)'
        }
        style={{
          ...baseBtnStyle,
          minWidth: 46,
          padding: '0 7px',
          fontSize: 12,
          fontWeight: isDefault ? 500 : 700,
          fontVariantNumeric: 'tabular-nums',
          borderLeft: '1px solid rgba(255, 255, 255, 0.14)',
          borderRight: '1px solid rgba(255, 255, 255, 0.14)',
          background: isDefault ? 'transparent' : 'rgba(147, 197, 253, 0.22)',
          color: isDefault ? '#cbd5e1' : '#ffffff',
          cursor: isDefault ? 'default' : 'pointer',
        }}
      >
        {pct}%
      </button>

      <button
        type="button"
        className="font-scale-btn"
        onClick={increaseFontScale}
        disabled={!canIncreaseFontScale}
        aria-label="Aumenta dimensione caratteri"
        title="Aumenta dimensione caratteri"
        style={{
          ...baseBtnStyle,
          minWidth: 32,
          padding: '0 8px',
          fontSize: 14,
          fontWeight: 700,
          cursor: canIncreaseFontScale ? 'pointer' : 'not-allowed',
          opacity: canIncreaseFontScale ? 1 : 0.4,
        }}
      >
        A+
      </button>
    </div>
  )
}
