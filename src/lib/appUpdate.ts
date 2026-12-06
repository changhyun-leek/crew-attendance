import { useCallback, useEffect, useRef, useState } from 'react'
import { isAndroidApp } from './platform'

type Release = { commit: string; builtAt: number }
const CHECK_INTERVAL_MS = 5 * 60_000

export function readAppRelease(value: unknown): Release | null {
  if (!value || typeof value !== 'object') return null
  const { commit, builtAt } = value as Partial<Release>
  if (typeof commit !== 'string' || !/^(?:[0-9a-f]{40}|\d{17})$/.test(commit)) return null
  if (typeof builtAt !== 'number' || !Number.isSafeInteger(builtAt) || builtAt <= 0) return null
  return { commit, builtAt }
}

export function isNewRelease(current: Release, available: Release) {
  return available.commit !== current.commit && available.builtAt > current.builtAt
}

export function releaseUrl(currentUrl: string, commit: string) {
  const url = new URL(currentUrl)
  url.searchParams.set('app-release', commit)
  return url.toString()
}

export function appUpdateCanReload() {
  return document.visibilityState === 'visible'
    && !document.querySelector('[aria-modal="true"]')
    && !document.activeElement?.matches('input, select, textarea, [contenteditable="true"]')
}

export function useAppUpdate(automatic: boolean) {
  const worker = useRef<ServiceWorkerRegistration | null>(null)
  const changing = useRef(false)
  const [available, setAvailable] = useState<Release | null>(null)
  const [dismissed, setDismissed] = useState('')
  const [updating, setUpdating] = useState(false)

  useEffect(() => {
    if (!import.meta.env.PROD) return
    const controller = new AbortController()
    let checking = false
    let lastCheck = 0

    if (!isAndroidApp && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js', {
        scope: import.meta.env.BASE_URL,
        updateViaCache: 'none',
      }).then((registration) => {
        if (!controller.signal.aborted) worker.current = registration
      }).catch(() => undefined)
    }

    async function check(force = false) {
      const now = Date.now()
      if (controller.signal.aborted || checking || document.visibilityState !== 'visible' || (!force && now - lastCheck < 15_000)) return
      checking = true
      lastCheck = now
      try {
        const response = await fetch(import.meta.env.BASE_URL + 'deploy-stamp.json', {
          cache: 'no-store', signal: controller.signal,
        })
        if (!response.ok) return
        const next = readAppRelease(await response.json())
        if (!next || controller.signal.aborted || !isNewRelease(__APP_RELEASE__, next)) return
        setAvailable((old) => old && old.builtAt >= next.builtAt ? old : next)
        void worker.current?.update().catch(() => undefined)
      } catch {
        // Offline is normal. The next foreground check retries.
      } finally { checking = false }
    }

    const foreground = () => void check()
    const online = () => void check(true)
    void check(true)
    const interval = window.setInterval(foreground, CHECK_INTERVAL_MS)
    document.addEventListener('visibilitychange', foreground)
    window.addEventListener('focus', foreground)
    window.addEventListener('online', online)
    return () => {
      controller.abort()
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', foreground)
      window.removeEventListener('focus', foreground)
      window.removeEventListener('online', online)
    }
  }, [])

  const activate = useCallback(() => {
    if (!available || changing.current) return
    changing.current = true
    setUpdating(true)
    const nextUrl = releaseUrl(window.location.href, available.commit)
    let activated = false
    const finish = () => {
      if (activated) return
      activated = true
      if (nextUrl === window.location.href) window.location.reload()
      else window.location.replace(nextUrl)
    }
    const waiting = worker.current?.waiting
    if (waiting && navigator.serviceWorker.controller) {
      navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true })
      waiting.postMessage({ type: 'SKIP_WAITING' })
      window.setTimeout(finish, 1500)
    } else finish()
  }, [available])

  useEffect(() => {
    if (!automatic || !available || available.commit === dismissed) return
    // Do not refresh a login dialog or typed login/search field. A cache serving
    // old HTML under the versioned URL should never trigger a reload loop.
    if (new URLSearchParams(window.location.search).get('app-release') === available.commit) return
    const idle = () => { if (appUpdateCanReload()) activate() }
    idle()
    const interval = window.setInterval(idle, 1200)
    return () => window.clearInterval(interval)
  }, [automatic, available, dismissed, activate])

  return {
    needRefresh: available !== null && dismissed !== available.commit,
    updating,
    activate,
    dismiss: () => { if (available) setDismissed(available.commit) },
  }
}
