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
            if (e.target.closest('button')) setOpen(false)
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}

export function Item({ icon, children, checked, onClick, disabled, title, className = '' }) {
  return (
    <button className={'item ' + className} title={title} disabled={disabled} onClick={onClick}>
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
  return id === 'paste' ? <ClipboardPaste size={size} /> : <Boxes size={size} />
}
