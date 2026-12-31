import { useEffect, useState } from 'react'
import { haptic } from '../haptic'
import { usePlanner } from '../PlannerContext'

type Props = {
  blockId: string
  title: string
  onClose: () => void
  onNotice: (message: string) => void
}

function chime() {
  try {
    const context = new AudioContext()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.value = 660
    gain.gain.value = 0.04
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start()
    oscillator.stop(context.currentTime + 0.35)
  } catch {
    // Sound is optional.
  }
  haptic([80, 40, 80])
}

export function FocusTimer({ blockId, title, onClose, onNotice }: Props) {
  const { data, markBlockDone } = usePlanner()
  const total = data.settings.focusMinutes * 60
  const [left, setLeft] = useState(total)
  const [running, setRunning] = useState(true)

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => {
      setLeft((current) => Math.max(0, current - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [running])

  useEffect(() => {
    if (left > 0) return
    markBlockDone(blockId)
    chime()
    onNotice(`Focus finished. “${title}” is marked done.`)
    onClose()
  }, [left, blockId, markBlockDone, onClose, onNotice, title])

  const minutes = Math.floor(left / 60)
  const seconds = String(left % 60).padStart(2, '0')

  return (
    <div className="sheet-backdrop">
      <div className="sheet focus-sheet" role="dialog" aria-labelledby="focus-title">
        <div className="sheet-head">
          <h2 id="focus-title">Focus</h2>
          <button type="button" className="icon-btn" aria-label="Close focus timer" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="panel-lead">{title}</p>
        <p className="focus-clock" aria-live="polite">
          {minutes}:{seconds}
        </p>
        <div className="sheet-actions">
          <button type="button" className="ghost-btn" onClick={() => setRunning((value) => !value)}>
            {running ? 'Pause' : 'Resume'}
          </button>
          <button
            type="button"
            className="primary-btn"
            onClick={() => {
              markBlockDone(blockId)
              onNotice(`Marked “${title}” done.`)
              onClose()
            }}
          >
            Finish
          </button>
        </div>
      </div>
    </div>
  )
}
