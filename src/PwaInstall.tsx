import type { useAppUpdate } from './lib/appUpdate'
import { isAndroidApp } from './lib/platform'
import { useEffect, useMemo, useState } from 'react'
import { Download, ExternalLink, Monitor, RefreshCw, Share2, Smartphone, X } from 'lucide-react'

interface InstallChoice {
  outcome: 'accepted' | 'dismissed'
  platform: string
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<InstallChoice>
}

type InstallPlatform = 'ios' | 'android' | 'desktop' | 'other'

function isStandalone() {
  const iosNavigator = navigator as Navigator & { standalone?: boolean }
  return window.matchMedia('(display-mode: standalone)').matches || iosNavigator.standalone === true
}

function detectPlatform(): { platform: InstallPlatform; inAppBrowser: boolean } {
  const userAgent = navigator.userAgent.toLowerCase()
  const ios = /iphone|ipad|ipod/.test(userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const android = /android/.test(userAgent)
  const mobile = ios || android || /mobile/.test(userAgent)
  const inAppBrowser = /kakaotalk|naver|instagram|fbav|fban|line\//.test(userAgent)
  return { platform: ios ? 'ios' : android ? 'android' : mobile ? 'other' : 'desktop', inAppBrowser }
}

function installationSteps(platform: InstallPlatform, inAppBrowser: boolean) {
  if (platform === 'ios') {
    return [
      ...(inAppBrowser ? ['먼저 화면의 메뉴에서 Safari로 열기 또는 다른 브라우저로 열기를 누릅니다.'] : []),
      'Safari 아래쪽의 공유 버튼을 누릅니다.',
      '메뉴에서 홈 화면에 추가를 누릅니다.',
      '웹 앱으로 열기가 보이면 켠 뒤 추가를 누릅니다.',
    ]
  }
  if (platform === 'android') {
    return [
      ...(inAppBrowser ? ['카카오톡 메뉴에서 다른 브라우저로 열기를 누릅니다.'] : []),
      'Chrome 또는 삼성 인터넷의 오른쪽 위 메뉴를 누릅니다.',
      '앱 설치 또는 홈 화면에 추가를 누릅니다.',
      '설치를 확인하면 일반 앱처럼 아이콘으로 실행할 수 있습니다.',
    ]
  }
  if (platform === 'desktop') {
    return [
      'Chrome 또는 Edge 주소창 오른쪽의 설치 아이콘을 누릅니다.',
      '아이콘이 없다면 브라우저 메뉴에서 앱 설치를 선택합니다.',
      '설치를 누르면 바탕 화면이나 시작 메뉴에서 실행할 수 있습니다.',
    ]
  }
  return [
    '브라우저 메뉴를 엽니다.',
    '앱 설치 또는 홈 화면에 추가를 선택합니다.',
    '설치를 확인한 뒤 생성된 아이콘으로 실행합니다.',
  ]
}

export function PwaInstallControl() {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null)
  const [open, setOpen] = useState(false)
  const [installed, setInstalled] = useState(isStandalone)
  const [message, setMessage] = useState('')
  const environment = useMemo(detectPlatform, [])
  const steps = useMemo(() => installationSteps(environment.platform, environment.inAppBrowser), [environment])

  useEffect(() => {
    const rememberPrompt = (event: Event) => {
      event.preventDefault()
      setPromptEvent(event as BeforeInstallPromptEvent)
    }
    const markInstalled = () => {
      setInstalled(true)
      setOpen(false)
      setPromptEvent(null)
    }
    window.addEventListener('beforeinstallprompt', rememberPrompt)
    window.addEventListener('appinstalled', markInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', rememberPrompt)
      window.removeEventListener('appinstalled', markInstalled)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [open])

  const legacyAndroid = isAndroidApp && /SaebyeokiseulAndroid\/1\.0(?:\s|$)/.test(navigator.userAgent)
  if ((isAndroidApp && !legacyAndroid) || installed) return null

  async function install() {
    if (!promptEvent) return
    setMessage('')
    await promptEvent.prompt()
    const choice = await promptEvent.userChoice
    if (choice.outcome === 'accepted') {
      setInstalled(true)
      setOpen(false)
    } else {
      setMessage('추가가 취소되었습니다. 필요할 때 다시 열어주세요.')
    }
    setPromptEvent(null)
  }

  const PlatformIcon = environment.platform === 'desktop' ? Monitor : Smartphone
  const android = environment.platform === 'android'

  return <>
    <button className="pwa-install-launcher" onClick={() => setOpen(true)} aria-label="앱 다운로드">
      <Download aria-hidden="true" />
      <span>앱 다운로드</span>
    </button>
    {open && <div className="modal-backdrop pwa-modal-backdrop" role="presentation">
      <section className="small-dialog pwa-install-dialog" role="dialog" aria-modal="true" aria-labelledby="pwa-install-title">
        <button type="button" className="icon-button close-button" onClick={() => setOpen(false)} aria-label="설치 안내 닫기"><X /></button>
        <div className="pwa-dialog-icon"><PlatformIcon aria-hidden="true" /></div>
        <h2 id="pwa-install-title">앱 다운로드</h2>
        <p className="pwa-install-copy">기기에 설치해 아이콘으로 바로 열 수 있습니다. 웹에서 그대로 출석할 수도 있습니다.</p>
        {android && <a className="primary-button pwa-install-now apk-download" href="https://github.com/changhyun-leek/crew-attendance/releases/latest/download/saebyeokiseul-android.apk"><Download aria-hidden="true" />안드로이드 앱 받기</a>}
        {environment.inAppBrowser && <div className="pwa-browser-warning" role="status"><ExternalLink aria-hidden="true" /><span>카카오톡 안에서는 설치가 제한될 수 있습니다. 먼저 다른 브라우저로 열어주세요.</span></div>}
        {promptEvent ? <button type="button" className={android ? "secondary-button pwa-install-now" : "primary-button pwa-install-now"} onClick={() => void install()}><Download aria-hidden="true" />웹앱 설치</button> : <div className="pwa-manual-guide">
          <div className="pwa-guide-title"><Share2 aria-hidden="true" /><strong>웹앱 설치 방법</strong></div>
          <ol>{steps.map((step) => <li key={step}>{step}</li>)}</ol>
        </div>}
        <a className="pwa-guide-link" href={import.meta.env.BASE_URL + 'guide/'}>기기별 화면 안내 보기</a>
        {message && <p className="inline-error" role="status">{message}</p>}
      </section>
    </div>}
  </>
}

export function PwaUpdateNotice({ automatic, update }: { automatic: boolean; update: ReturnType<typeof useAppUpdate> }) {
  const { needRefresh, updating, activate, dismiss } = update

  if (!needRefresh) return null

  return <div className="pwa-update-notice" role="status">
    <span><strong>새 버전이 있습니다</strong><small>{automatic ? '로그인 화면에서 자동으로 반영합니다.' : '출석이나 명단 저장을 마친 뒤 업데이트하세요.'}</small></span>
    <button onClick={activate} disabled={updating}><RefreshCw aria-hidden="true" />{updating ? '업데이트 중…' : '지금 업데이트'}</button>
    <button className="icon-button" onClick={dismiss} aria-label="업데이트 안내 닫기"><X /></button>
  </div>
}
