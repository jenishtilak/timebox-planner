import { registerSW } from 'virtual:pwa-register'

const RELOAD_GUARD_KEY = 'timebox-planner-last-reload'
const RELOAD_COOLDOWN_MS = 15_000
const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000

function canSafelyReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0)
    if (last && Date.now() - last < RELOAD_COOLDOWN_MS) return false
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()))
    return true
  } catch {
    return true
  }
}

export function startAppUpdates() {
  if (!('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker
  let toast: HTMLDivElement | null = null
  let dismissed = false
  let reloading = false
  let registration: ServiceWorkerRegistration | undefined

  const triggerUserReload = () => {
    if (reloading) return
    if (!canSafelyReload()) return
    reloading = true
    const waiting = registration?.waiting
    if (waiting) {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        window.location.reload()
      }
      container.addEventListener('controllerchange', finish, { once: true })
      waiting.postMessage({ type: 'SKIP_WAITING' })
      window.setTimeout(finish, 2000)
      return
    }
    window.location.reload()
  }

  const showUpdate = () => {
    if (toast || dismissed) return
    toast = document.createElement('div')
    toast.className = 'app-update-toast'
    toast.setAttribute('role', 'status')
    toast.setAttribute('aria-live', 'polite')
    const message = document.createElement('span')
    message.textContent = 'Update available, reload'
    const reload = document.createElement('button')
    reload.type = 'button'
    reload.textContent = 'Reload'
    reload.addEventListener('click', triggerUserReload)
    const later = document.createElement('button')
    later.type = 'button'
    later.className = 'app-update-later'
    later.textContent = 'Later'
    later.addEventListener('click', () => {
      dismissed = true
      toast?.remove()
      toast = null
    })
    toast.append(message, reload, later)
    document.body.appendChild(toast)
  }

  let lastCheck = 0
  const check = (force = false) => {
    if (!registration) return
    if (registration.waiting && container.controller) {
      showUpdate()
      return
    }
    const now = Date.now()
    if (!force && now - lastCheck < UPDATE_CHECK_INTERVAL_MS) return
    lastCheck = now
    void registration.update().catch(() => {
      // Offline or temporarily unavailable; retry on the next check.
    })
  }

  registerSW({
    immediate: true,
    onNeedRefresh: showUpdate,
    onNeedReload: showUpdate,
    onRegisteredSW(_url, registered) {
      if (!registered) return
      registration = registered
      if (registered.waiting && container.controller) {
        showUpdate()
      }
      lastCheck = Date.now()
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
      window.addEventListener('online', () => check(true))
      window.setInterval(() => check(), UPDATE_CHECK_INTERVAL_MS)
    },
    onRegisterError(error) {
      console.warn('Planner updates could not be registered.', error)
    },
  })
}
