import { useEffect, useRef, useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { revisePreview, type TweakChange, type TweakContext, type TweakItem, type TweakMessage } from '../aiTweak'
import '../ai-tweak.css'

type Props<T> = {
  value: T
  encode: (value: T) => TweakItem[]
  decode: (items: TweakItem[], value: T) => T
  context: () => Omit<TweakContext, 'data'> & { data?: TweakContext['data'] }
  groups: string[]
  onChange: (value: T) => void
  onApply: () => void
  onDiscard: () => void
  applyDisabled?: boolean
  applyLabel?: string
  disabled?: boolean
  onBusyChange?: (busy: boolean) => void
  onBack?: () => void
  revise?: (value: T, request: string, history: TweakMessage[]) => Promise<{ plan: T; changes: TweakChange[]; summary: string }>
}

export function AiTweakChat<T>(props: Props<T>) {
  const { value, encode, decode, onChange, onApply, onDiscard } = props
  const { data, nvidiaKey } = usePlanner()
  const [text, setText] = useState('')
  const [history, setHistory] = useState<TweakMessage[]>([])
  const [undo, setUndo] = useState<Array<{ value: T; changes: TweakChange[] }>>([])
  const [changes, setChanges] = useState<TweakChange[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const root = useRef<HTMLElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const pending = useRef(false)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  useEffect(() => {
    const scope = root.current?.closest('[role="dialog"]') ?? root.current?.parentElement
    if (!scope) return
    const mark = () => {
      const map = new Map(changes.map((c) => [c.ref, c.kind]))
      for (const el of scope.querySelectorAll<HTMLElement>('[data-tweak-ref]')) {
        const kind = map.get(el.dataset.tweakRef ?? '')
        if (kind) {
          if (el.dataset.tweakChange !== kind) el.dataset.tweakChange = kind
          const label = kind === 'added' ? 'Added' : kind === 'moved' ? 'Moved' : kind === 'removed' ? 'Removed' : 'Changed'
          if (el.dataset.tweakLabel !== label) el.dataset.tweakLabel = label
        } else {
          if (el.dataset.tweakChange) delete el.dataset.tweakChange
          if (el.dataset.tweakLabel) delete el.dataset.tweakLabel
        }
      }
    }
    mark()
    const observer = new MutationObserver(mark)
    observer.observe(scope, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [changes, value])

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [history, busy])

  async function submit() {
    const request = text.trim()
    if (!request || pending.current || props.disabled) return
    pending.current = true
    setBusy(true)
    props.onBusyChange?.(true)
    setError('')
    const before = value
    const current = encode(before)
    setHistory((h) => [...h, { role: 'user', text: request }])
    setText('')
    try {
      const custom = props.revise ? await props.revise(before, request, history) : null
      const ctx = props.context()
      const result = custom ? { items: encode(custom.plan), changes: custom.changes, summary: custom.summary } : await revisePreview({
        current, request, history, apiKey: nvidiaKey, groups: props.groups,
        context: { ...ctx, data: ctx.data ?? data },
      })
      if (!alive.current) return
      if (JSON.stringify(latest.current.encode(latest.current.value)) !== JSON.stringify(current)) {
        throw new Error('The preview was edited while the AI was working. Send your request again.')
      }
      if (result.changes.length) {
        setUndo((u) => [...u, { value: before, changes }])
        onChange(custom ? custom.plan : decode(result.items, before))
        setChanges(result.changes)
      }
      setHistory((h) => [...h, { role: 'assistant', text: result.summary }])
    } catch (err) {
      if (!alive.current) return
      const message = err instanceof Error ? err.message : 'Could not revise this preview.'
      setError(message)
      setHistory((h) => [...h, { role: 'assistant', text: message }])
    } finally {
      pending.current = false
      if (alive.current) {
        setBusy(false)
        latest.current.onBusyChange?.(false)
      }
    }
  }

  function undoLast() {
    if (busy || !undo.length) return
    const last = undo[undo.length - 1]!
    setUndo((u) => u.slice(0, -1))
    onChange(last.value)
    setChanges(last.changes)
    setError('')
    setHistory((h) => [...h, { role: 'assistant', text: 'Undid the last tweak. The preview is back to its previous version.' }])
  }

  return (
    <section className="ai-tweak" ref={root} aria-label="Tweak this preview with AI">
      <h3>Tweak this preview</h3>
      <div className="ai-tweak-log" ref={log} aria-live="polite">
        {history.map((m, i) => <p key={i} className={'ai-tweak-message ' + m.role}><span>{m.role === 'user' ? 'You' : 'AI'}</span>{m.text}</p>)}
        {busy && <p className="ai-tweak-message assistant" role="status">Revising the preview…</p>}
      </div>
      {changes.length > 0 && (
        <div className="ai-tweak-changes">
          <strong>Last changes</strong>
          <ul>
            {changes.map((c) => (
              <li key={c.ref} className={'ai-tweak-change ' + c.kind} data-change={c.kind}>
                <span className="ai-tweak-badge">{c.kind === 'added' ? 'Added' : c.kind === 'moved' ? 'Moved' : c.kind === 'removed' ? 'Removed' : 'Changed'}</span>
                <span><strong>{c.title}</strong>
                  {c.kind === 'removed' ? (c.before ? <small>{c.before}</small> : null)
                    : c.kind === 'added' ? (c.after ? <small>{c.after}</small> : null)
                    : <small>{c.before || 'Previous'} → {c.after || 'Updated'}</small>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <form className="ai-tweak-form" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void submit() }}>
        <input aria-label="Tweak suggestions" value={text} maxLength={1000} disabled={busy || props.disabled}
          placeholder="e.g. move gym to evening, drop Saturday" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary-btn" disabled={busy || props.disabled || !text.trim()}>Send</button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="fine-print">Nothing is saved until you apply.</p>
      <div className="ai-tweak-actions">
{props.onBack && <button type="button" className="ghost-btn" onClick={props.onBack}>Back</button>}
        <button type="button" className="ghost-btn" disabled={busy || undo.length === 0} onClick={undoLast}>Undo last tweak</button>
        <button type="button" className="ghost-btn" onClick={onDiscard}>Discard</button>
        <button type="button" className="primary-btn" disabled={busy || props.disabled || props.applyDisabled} onClick={onApply}>{props.applyLabel ?? 'Apply'}</button>
      </div>
    </section>
  )
}
