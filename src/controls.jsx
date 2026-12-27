import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, X, Bot, Boxes, ClipboardPaste, LoaderCircle } from 'lucide-react'
import { elapsed, runLabel } from './model.mjs'

export function IconButton({ title, children, active, className = '', ...props }) {
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      className={'iconButton ' + (active ? 'selected ' : '') + className}
      {...props}
    >
      {children}
    </button>
  )
}

// Closes after any choice. Children given as a function decide for themselves.
export function Menu({
  trigger,
  children,
  align = '',
  label,
  disabled = false,
  buttonClass = '',
  hideChevron = false,
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const close = (e) => {
      if (!ref.current?.contains(e.target)) setOpen(false)
    }
    const esc = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div ref={ref} className="menu">
      <button
        type="button"
        disabled={disabled}
        className={'menuTrigger ' + buttonClass + (open ? ' open' : '')}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={label}
        title={label}
      >
        {trigger}
        {!hideChevron && <ChevronDown size={14} />}
      </button>
      {open && (
        <div
          className={'popover ' + align}
          onClick={(e) => {
            if (typeof children !== 'function' && e.target.closest('button')) setOpen(false)
          }}
        >
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  )
}

export function Item({ icon, children, checked, onClick, disabled, title, className = '' }) {
  return (
    <button type="button" className={'item ' + className} title={title} disabled={disabled} onClick={onClick}>
      {icon}
      <span>{children}</span>
      {checked && <Check size={15} />}
    </button>
  )
}

export function Dialog({ title, children, onClose, className = '' }) {
  const ref = useRef(null)
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={className}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="dialogInner">
        <div className="dialogTitle">
          <h2>{title}</h2>
          <IconButton title="Close" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function RunStatus({ run }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <span className="generating">
      <LoaderCircle size={15} className="spin" />
      <span className="runLabel">{runLabel(run)}</span>
      <time>{elapsed(Math.max(0, now - run.started))}</time>
    </span>
  )
}

export function AgentIcon({ id, size = 18 }) {
  if (id === 'copilot') return <Bot size={size} />
  if (id === 'claude')
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => (
          <path
            key={i}
            d="M14.7 16 14 2.3 17.6 1.5 17 16Z"
            fill="#d87451"
            transform={'rotate(' + i * 30 + ' 16 16)'}
          />
        ))}
      </svg>
    )
  if (id === 'codex')
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <g stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          {Array.from({ length: 6 }, (_, i) => (
            <path
              key={i}
              d="M16 10.5 24.4 15.35V20.15A7.65 7.65 0 0 1 12 26.15"
              transform={'rotate(' + i * 60 + ' 16 16)'}
            />
          ))}
        </g>
      </svg>
    )
  if (id === 'antigravity')
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path
          d="M4 27C9 25 10.5 5 16 5S23 25 28 27"
          stroke="#3f7cf0"
          strokeWidth="4.6"
          strokeLinecap="round"
        />
        <path d="M12.3 9.200C13.2 6.5 14.4 5 16 5" stroke="#57a55a" strokeWidth="4.6" strokeLinecap="round" />
        <path d="M16 5C17.6 5 18.8 6.5 19.7 9.2" stroke="#e8663c" strokeWidth="4.6" strokeLinecap="round" />
      </svg>
    )
  if (id === 'grok')
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <path d="M16 2.5 28 9.300V22.700L16 29.5 4 22.700V9.300Z" fill="currentColor" />
        <path d="M7.5 10.800H25L16.5 25.800V16Z" fill="#fff" />
      </svg>
    )
  if (id === 'opencode')
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <path d="M6 3H26V29H6ZM11 8V24H21V8Z" fill="currentColor" fillRule="evenodd" />
        <path d="M11 14H21V24H11Z" fill="currentColor" opacity=".35" />
      </svg>
    )
  if (id === 'muse')
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path
          d="M16 16C13 11 11 8.5 8.5 8.5 5.5 8.5 3 12.5 3 17.500S5 23.5 7.5 23.500C11 23.5 13 20.5 16 16S21 8.5 23.5 8.500C26.5 8.5 29 12.5 29 17.500S27 23.5 24.5 23.500C21 23.5 19 20.5 16 16Z"
          stroke="#2a6df4"
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
      </svg>
    )
  return id === 'paste' ? <ClipboardPaste size={size} /> : <Boxes size={size} />
}
