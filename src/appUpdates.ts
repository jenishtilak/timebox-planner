import { registerSW } from 'virtual:pwa-register'

export function startAppUpdates() {
  if (!('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker
  let hadController = !!container.controller
  let toast: HTMLDivElement | null = null
  let dismissed = false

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
    reload.addEventListener('click', () => {
      const waiting = registration?.waiting
      if (waiting) waiting.postMessage({ type: 'SKIP_WAITING' })
      window.location.reload()
    })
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

  let registration: ServiceWorkerRegistration | undefined
  container.addEventListener('controllerchange', () => {
    const isUpdate = hadController
    hadController = !!container.controller
    if (isUpdate) showUpdate()
  })

  let lastCheck = 0
  const check = (force = false) => {
    if (!registration) return
    if (registration.waiting) {
      if (container.controller) showUpdate()
      registration.waiting.postMessage({ type: 'SKIP_WAITING' })
    }
    const now = Date.now()
    if (!force && now - lastCheck < 15000) return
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
        registered.waiting.postMessage({ type: 'SKIP_WAITING' })
      }
      lastCheck = Date.now()
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
      window.addEventListener('focus', () => check())
      window.addEventListener('online', () => check(true))
      window.addEventListener('pageshow', () => check())
      window.setInterval(() => check(), 60 * 1000)
    },
    onRegisterError(error) {
      console.warn('Planner updates could not be registered.', error)
    },
  })
}
