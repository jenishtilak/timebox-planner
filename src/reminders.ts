import { nowMinutes, todayKey } from './time'
import type { PlannerData, TimeBlock } from './types'

const fired = new Set<string>()

export async function requestReminderPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported'
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission
  }
  return Notification.requestPermission()
}

async function showSystemReminder(block: TimeBlock): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  const title = block.title
  const options: NotificationOptions = {
    body: 'This time box is starting.',
    icon: `${import.meta.env.BASE_URL}pwa-192.png`,
    badge: `${import.meta.env.BASE_URL}pwa-192.png`,
    tag: `timebox-${block.id}`,
  }
  try {
    const registration = await navigator.serviceWorker?.ready
    if (registration) {
      await registration.showNotification(title, options)
      return
    }
  } catch {
    // Fall back to the page Notification constructor.
  }
  new Notification(title, options)
}

export function startPlanReminderLoop(
  read: () => PlannerData,
  onDue: () => void,
): () => void {
  const check = () => {
    const data = read()
    if (!data.settings.planReminderEnabled) return
    const today = todayKey()
    const key = `plan:${today}`
    if (fired.has(key)) return
    const minutes = nowMinutes()
    if (minutes < data.settings.planReminderMinutes || minutes >= data.settings.planReminderMinutes + 2) return
    fired.add(key)
    onDue()
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Plan the day', {
        body: 'Choose today’s top 3 and box the first hour.',
        icon: `${import.meta.env.BASE_URL}pwa-192.png`,
        tag: key,
      })
    }
  }
  check()
  const timer = window.setInterval(check, 15000)
  return () => window.clearInterval(timer)
}

export function startReminderLoop(
  read: () => PlannerData,
  onDue: (block: TimeBlock) => void,
): () => void {
  const check = () => {
    const data = read()
    if (!data.settings.remindersEnabled) return
    const today = todayKey()
    const page = data.days[today]
    if (!page) return
    const minutes = nowMinutes()
    for (const block of page.blocks) {
      if (block.done) continue
      const key = `${today}:${block.id}:${block.startMinutes}`
      if (fired.has(key)) continue
      if (minutes >= block.startMinutes && minutes < block.startMinutes + 2) {
        fired.add(key)
        onDue(block)
        void showSystemReminder(block)
      }
    }
  }

  check()
  const timer = window.setInterval(check, 15000)
  const onVisible = () => {
    if (document.visibilityState === 'visible') check()
  }
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
  }
}
