import { useState } from 'react'
import { usePlanner } from '../PlannerContext'
import { useSync } from '../SyncContext'

const STEPS = [
  {
    title: 'Dump, then choose three',
    body: 'Write everything on your mind, then pick the three priorities that would make the day feel finished.',
  },
  {
    title: 'Give the work a time',
    body: 'Place those priorities on the 30-minute timeline. A time box is a promise about when the work happens.',
  },
  {
    title: 'Close the loop',
    body: 'Check habits, review the day, and carry anything unfinished to tomorrow. Year, month, and week goals stay linked above the day.',
  },
]

type Props = {
  onDone: () => void
  onOpenSettings: () => void
  onOpenHabits: () => void
}

export function Onboarding({ onDone, onOpenSettings, onOpenHabits }: Props) {
  const { data } = usePlanner()
  const { user, signIn, authError } = useSync()
  const [step, setStep] = useState(0)
  const last = step === STEPS.length
  const habitNames = data.habits.map((habit) => habit.name).join(', ')

  return (
    <div className="sheet-backdrop onboard-backdrop">
      <div className="sheet onboard-sheet" role="dialog" aria-modal="true" aria-labelledby="onboard-title">
        <div className="sheet-head">
          <h2 id="onboard-title">{last ? 'Set up the rest' : STEPS[step]?.title}</h2>
          <button type="button" className="text-btn" onClick={onDone}>
            Skip
          </button>
        </div>
        {last ? (
          <>
            <p className="panel-lead">
              Starter habits{habitNames ? ` — ${habitNames} —` : ''} are ready to check off. Sign in if you want this planner on your other devices. You can add an NVIDIA key later if you want planning help. The key stays on this device.
            </p>
            <div className="sheet-actions stacked">
              <button type="button" className="ghost-btn" onClick={onOpenHabits}>
                Review habits
              </button>
              {user ? (
                <p className="fine-print">Signed in as {user.email}. Sync is on.</p>
              ) : (
                <button type="button" className="ghost-btn" onClick={() => void signIn()}>
                  Sign in with Google
                </button>
              )}
              {authError ? <p className="error-text">{authError}</p> : null}
              <button type="button" className="ghost-btn" onClick={onOpenSettings}>
                Add NVIDIA key
              </button>
              <button type="button" className="primary-btn" onClick={onDone}>
                Start planning
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="onboard-kicker">Timeboxing in three steps</p>
            <p className="panel-lead">{STEPS[step]?.body}</p>
            <ol className="step-dots" aria-label={`Step ${step + 1} of 3`}>
              {STEPS.map((item, index) => (
                <li key={item.title} className={index === step ? 'active' : index < step ? 'done' : ''} />
              ))}
            </ol>
            <div className="sheet-actions">
              {step > 0 ? (
                <button type="button" className="ghost-btn" onClick={() => setStep(step - 1)}>
                  Back
                </button>
              ) : (
                <button type="button" className="ghost-btn" onClick={onDone}>
                  Skip
                </button>
              )}
              <button type="button" className="primary-btn" onClick={() => setStep(step + 1)}>
                Next
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
