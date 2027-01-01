import { useMemo, useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { confirmOrphanLink, linkParentOptions, orphanedDumpItems, textLinkSuggestions, type LinkSuggestion, type OrphanItem } from '../orphanLinks'
import { locatedGoals, periodLabel } from '../subgoalVisibility'
import { goalNumber } from '../goalNumbers'
import { chatNemotronJson } from '../nvidia'
import { formatDayLabel, todayKey } from '../time'
import '../v30.css'

function OrphanRow({ item, onLinked }: { item: OrphanItem; onLinked: (message: string) => void }) {
  const { data, nvidiaKey, updateTravelData } = usePlanner()
  const matches = useMemo(() => textLinkSuggestions(data, item), [data, item])
  const [preview, setPreview] = useState<LinkSuggestion | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const options = linkParentOptions(data, item.id)
  const label = (id: string) => {
    const l = locatedGoals(data).find((x) => x.goal.id === id)
    if (!l) return 'Unavailable goal'
    return (goalNumber(data, id) ? goalNumber(data, id) + ' · ' : '') + l.goal.text + ' (' + periodLabel(l) + ')'
  }
  const choose = (parentId: string) => {
    setError('')
    if (!parentId) { setPreview(null); return }
    const match = matches.find((m) => m.parentId === parentId)
    setPreview(match ?? { itemId: item.id, itemText: item.text, date: item.date, parentId, reason: 'Selected by you', source: 'manual' })
  }
  async function askAi() {
    setBusy(true)
    setError('')
    try {
      // Prefer text matches, then include other goals within a bounded request.
      const ids = new Set([...matches.map((m) => m.parentId), ...options.map((o) => o.goal.id)])
      const goals = [...ids].slice(0, 100).flatMap((id) => {
        const l = options.find((o) => o.goal.id === id)
        return l ? [{ id, text: l.goal.text.slice(0, 140), period: l.key, brief: l.goal.brief?.slice(0, 160) }] : []
      })
      if (!goals.length) throw new Error('There are no unfinished goals to link to.')
      let raw: unknown
      if (nvidiaKey === 'mock') raw = { parentId: matches[0]?.parentId ?? null, reason: 'Related goal' }
      else raw = await chatNemotronJson(data.settings, nvidiaKey, [
        { role: 'system', content: 'Suggest the best parent goal for one brain dump item. Return JSON only: {"parentId":"goal id or null","reason":"short reason"}. Choose only from the supplied goals. If none fits, return null. This is only a suggestion.' },
        { role: 'user', content: JSON.stringify({ item: { text: item.text, date: item.date }, goals }) },
      ], 500, data)
      const result = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
      if (typeof result.parentId !== 'string' || !options.some((o) => o.goal.id === result.parentId)) {
        setPreview(matches[0] ?? null)
        setError(matches[0] ? 'AI did not choose a goal. Showing a text match instead.' : 'No matching goal was suggested. Choose a goal yourself.')
        return
      }
      setPreview({
        itemId: item.id, itemText: item.text, date: item.date, parentId: result.parentId,
        reason: typeof result.reason === 'string' && result.reason.trim() ? result.reason.slice(0, 240) : 'Suggested by AI',
        source: 'ai',
      })
    } catch (e) {
      setPreview(matches[0] ?? null)
      setError((e instanceof Error ? e.message : 'AI suggestion failed.') + (matches[0] ? ' Showing a text match instead.' : ''))
    } finally {
      setBusy(false)
    }
  }
  function confirm() {
    if (!preview) return
    try {
      // Validate first so an error is shown without changing data.
      const parent = label(preview.parentId)
      confirmOrphanLink(data, preview)
      let failure = ''
      updateTravelData((current) => {
        try { return confirmOrphanLink(current, preview) }
        catch (e) { failure = e instanceof Error ? e.message : 'Could not link this item.'; return current }
      }, 'Linked “' + item.text + '” to a goal')
      if (failure) throw new Error(failure)
      onLinked('Linked “' + item.text + '” to ' + parent + '.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not link this item.')
    }
  }

  return (
    <li className="orphan-row">
      <strong>{item.text}</strong>
      <small>{formatDayLabel(item.date)}{item.done ? ' · Completed' : ''}{item.parentId ? ' · Previous parent no longer exists' : ''}</small>
      <p className="fine-print">{matches[0] ? 'Suggested goal: ' + label(matches[0].parentId) : 'No text match found.'}</p>
      {!preview ? (
        <div className="orphan-actions">
          {matches[0] && <button type="button" className="ghost-btn" disabled={busy} onClick={() => setPreview(matches[0]!)}>Preview link</button>}
          <button type="button" className="ghost-btn" disabled={busy || !nvidiaKey || !options.length} onClick={() => void askAi()}
            title={!nvidiaKey ? 'Add an NVIDIA key in Settings to use AI suggestions' : undefined}>
            {busy ? 'Finding a goal…' : 'Suggest with AI'}
          </button>
          <select aria-label={'Link to goal: ' + item.text} value="" disabled={busy} onChange={(e) => choose(e.target.value)}>
            <option value="">Link to goal…</option>
            {options.map((o) => <option key={o.goal.id} value={o.goal.id}>{label(o.goal.id)}</option>)}
          </select>
        </div>
      ) : (
        <div className="orphan-preview" aria-label={'Link preview for ' + item.text}>
          <p><strong>Preview</strong></p>
          <p>{label(preview.parentId)}</p>
          <p className="orphan-child">↳ {item.text}</p>
          <p className="fine-print">{preview.reason}. The item stays on {formatDayLabel(item.date)}.{goalNumber(data, item.id) ? ' It keeps its existing number ' + goalNumber(data, item.id) + '.' : ' It will receive a number under this goal.'}</p>
          <label>Link to goal
            <select aria-label={'Change link for ' + item.text} value={preview.parentId} onChange={(e) => choose(e.target.value)}>
              {options.map((o) => <option key={o.goal.id} value={o.goal.id}>{label(o.goal.id)}</option>)}
            </select>
          </label>
          <div className="orphan-actions">
            <button type="button" className="primary-btn" onClick={confirm}>Confirm link</button>
            <button type="button" className="ghost-btn" onClick={() => { setPreview(null); setError('') }}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </li>
  )
}

export function OrphanLinks({ compact = false }: { compact?: boolean }) {
  const { data } = usePlanner()
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(20)
  const [message, setMessage] = useState('')
  const today = todayKey()
  const items = useMemo(() => orphanedDumpItems(data, today), [data, today])
  if (compact && !items.length && !message) return null
  return (
    <details className="orphan-links" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Link to goal · older brain dump items ({items.length})</summary>
      {open && (
        <div>
          <p className="fine-print">Brain dump items saved before today without a parent. Each item changes only when you confirm its link. Similar items are all kept.</p>
          {message && <p className="fine-print" role="status">{message}</p>}
          {items.length === 0 ? <p className="fine-print">No older unlinked brain dump items.</p> : (
            <ul>
              {items.slice(0, limit).map((item) => <OrphanRow key={item.date + ':' + item.id} item={item} onLinked={setMessage} />)}
            </ul>
          )}
          {items.length > limit && <button type="button" className="text-btn" onClick={() => setLimit((n) => n + 20)}>Show more</button>}
        </div>
      )}
    </details>
  )
}
