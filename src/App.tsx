import { FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  Clipboard,
  Download,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  ListPlus,
  LogOut,
  Megaphone,
  Menu, Move,
  MessageSquare,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  UserCog,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { api, isDemoMode } from './lib/api'
import { useAppUpdate } from './lib/appUpdate'
import { toggledAttendanceStatus, updateManyMemberAttendances, updateMemberAttendance } from './lib/attendanceState'
import { thisWeekSunday } from './lib/date'
import { buildReportText, downloadText, rowsToCsv } from './lib/export'
import { PwaInstallControl, PwaUpdateNotice } from './PwaInstall'
import { ThemeControl } from './Theme'
import { AttendanceReminderPanel, TeacherNotificationControl } from './PushNotifications'
import { isAndroidApp, notifyAndroidUpdateIdle } from './lib/platform'
import { AllAttendance } from './AllAttendance'
import { RosterBoard } from './RosterBoard'
import { RosterPanel } from './RosterPanel'
import { StudentRegistryDialog } from './StudentRegistryDialog'
import type {
  AttendanceExportRow,
  AttendanceEventRow,
  AttendanceMember,
  AttendanceSnapshot,
  AttendanceStatus,
  AuthenticatedProfile,
  ContactStatus,
  CrewLoginCard,
  DashboardSummary,
  FeedbackItem,
  AdminWorkspaceData,
} from './types'

type Screen = 'login' | 'attendance' | 'dashboard'
type SaveState = 'idle' | 'saving' | 'saved' | 'error'

function App() {
  const [screen, setScreen] = useState<Screen>('login')
  const [profile, setProfile] = useState<AuthenticatedProfile | null>(null)
  const [snapshot, setSnapshot] = useState<AttendanceSnapshot | null>(null)
  const [assistantMode, setAssistantMode] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [sessionChecked, setSessionChecked] = useState(false)

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine)
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    api.profile().then((restored) => {
      if (!restored) return
      setProfile(restored)
      setScreen(restored.role === 'executive' ? 'dashboard' : 'attendance')
    }).catch(() => undefined).finally(() => setSessionChecked(true))
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [])

  async function logout() {
    await api.logout()
    setProfile(null)
    setSnapshot(null)
    setAssistantMode(false)
    setScreen('login')
  }

  const safeToUpdate = screen === 'login' && sessionChecked
  useEffect(() => {
    document.documentElement.dataset.appUpdateIdle = String(safeToUpdate)
    if (safeToUpdate) notifyAndroidUpdateIdle()
  }, [safeToUpdate])
  const update = useAppUpdate(safeToUpdate)
  const updateNotice = <PwaUpdateNotice automatic={safeToUpdate} update={update} />

  if (screen === 'login') {
    return <LoginPage updateNotice={updateNotice} onLogin={(nextProfile, entry) => {
      setProfile(nextProfile)
      setScreen(nextProfile.role === 'executive' && entry === 'executive' ? 'dashboard' : 'attendance')
    }} onAssistant={(nextSnapshot) => {
      setAssistantMode(true)
      setSnapshot(nextSnapshot)
      setScreen('attendance')
    }} />
  }

  if (screen === 'dashboard' && profile?.role === 'executive') {
    return <><ExecutiveDashboard profile={profile} onOpenCrew={profile.crewId ? () => setScreen('attendance') : undefined} onLogout={logout} updateNotice={updateNotice} /><FeedbackButton onClick={() => setFeedbackOpen(true)} />{feedbackOpen && <FeedbackDialog actorName={profile.name} actorRole="executive" page="임원 화면" onClose={() => setFeedbackOpen(false)} />}</>
  }

  return <><AttendancePage
    updateNotice={updateNotice}
    profile={profile}
    initialSnapshot={snapshot}
    assistantMode={assistantMode}
    online={online}
    onOpenDashboard={!assistantMode && profile?.role === 'executive' ? () => setScreen('dashboard') : undefined}
    onLogout={logout}
  /><FeedbackButton onClick={() => setFeedbackOpen(true)} />{feedbackOpen && <FeedbackDialog actorName={snapshot?.actor.name ?? profile?.name ?? '임시교사'} actorRole={assistantMode ? 'assistant' : 'teacher'} page="출석체크" onClose={() => setFeedbackOpen(false)} />}</>
}

function LoginPage({ updateNotice, onLogin, onAssistant }: {
  updateNotice: ReactNode
  onLogin: (profile: AuthenticatedProfile, entry: 'teacher' | 'executive') => void
  onAssistant: (snapshot: AttendanceSnapshot) => void
}) {
  const [entry, setEntry] = useState<'choose' | 'teacher' | 'executive'>(() => {
    const role = new URLSearchParams(window.location.search).get('role')
    return role === 'assistant' ? 'teacher' : role === 'teacher' || role === 'executive' ? role : 'choose'
  })
  const [cards, setCards] = useState<CrewLoginCard[]>([])
  const [entering, setEntering] = useState('')
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [inviteCode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('temporary') ?? '')
  const developerMode = isDemoMode && new URLSearchParams(window.location.search).get('developer') === '1'
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [error, setError] = useState('')
  const currentSearch = useRef(0)

  async function loadCards(role: 'teacher' | 'executive') {
    const id = ++currentSearch.current
    setLoading(true)
    setError('')
    setCards([])
    setSearched(false)
    try {
      const list = await api.listLoginCards(role)
      if (id === currentSearch.current) {
        setCards(list)
        setSearched(true)
      }
    } catch (reason) {
      if (id === currentSearch.current) setError(reason instanceof Error ? reason.message : '교사 명단을 불러오지 못했습니다.')
    } finally {
      if (id === currentSearch.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (entry === 'teacher' || entry === 'executive') void loadCards(entry)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry])

  const keyword = query.replace(/\s/g, '')
  const visibleCards = keyword ? cards.filter((card) => `${card.teacherName}${card.crewName}`.replace(/\s/g, '').includes(keyword)) : cards

  function openEntry(next: 'teacher' | 'executive') {
    setQuery('')
    setError('')
    if (next === entry) void loadCards(next)
    else setEntry(next)
  }

  async function enter(card: CrewLoginCard) {
    if (entering || entry === 'choose') return
    setEntering(card.teacherId)
    setError('')
    try { onLogin(await api.enter(card.teacherId), entry) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '들어가지 못했습니다. 다시 시도해주세요.') }
    finally { setEntering('') }
  }

  function goBack() {
    currentSearch.current += 1
    setLoading(false)
    setEntry('choose')
  }

  return <main className="login-shell">
    <div>
      <header className="login-toolbar">
        <div className="login-wordmark"><div className="brand-mark small" aria-hidden="true"><span /></div><span>생명샘동천교회</span></div>
        <div className="login-tools"><PwaInstallControl /><ThemeControl variant="compact" /></div>
      </header>
      {updateNotice}
    </div>
    <div className="login-content">
    <section className="login-hero">
      <h1>새벽이슬 청소년부<br />출석관리</h1>
      <p className="hero-copy">내 크루의 주일 출석을 확인하세요.</p>
      {isDemoMode && <small className="demo-badge">가상 자료</small>}
    </section>

    <section className="login-panel" aria-labelledby="teacher-title">
      {entry === 'choose' ? <>
        <div className="section-heading"><h2 id="teacher-title">내 역할로 들어가기</h2></div>
        <div className="role-entry-grid">
          <button onClick={() => openEntry('teacher')}><Users aria-hidden="true" /><span><strong>크루교사</strong><small>내 크루 출석과 새가족 등록</small></span><span className="card-arrow" aria-hidden="true">›</span></button>
          <button onClick={() => openEntry('executive')}><ShieldCheck aria-hidden="true" /><span><strong>임원교사</strong><small>전체 출석 조회와 명단 관리</small></span><span className="card-arrow" aria-hidden="true">›</span></button>
        </div>
        {developerMode && <section className="management-card" aria-label="개발자 확인 도구">
          <h3>개발자 모드</h3>
          <p>가상 자료로 화면과 기능을 확인합니다. 연습한 내용은 운영 출석부에 저장되지 않습니다.</p>
          <button className="secondary-button" onClick={() => void api.enter('teacher-1').then((next) => onLogin(next, 'teacher'))}>크루교사 기능 확인</button>
          <button className="secondary-button" onClick={() => void api.executiveDemoLogin().then((next) => onLogin(next, 'executive'))}>임원교사 기능 확인</button>
          <button className="secondary-button" onClick={() => { openEntry('teacher'); setAssistantOpen(true) }}>임시교사 기능 확인</button>
        </section>}
      </> : <>
        <button className="back-link" onClick={goBack}>← 처음 선택으로</button>
        <div className="section-heading"><div><p className="eyebrow">{entry === 'teacher' ? '크루교사' : '임원교사'}</p><h2 id="teacher-title">선생님 이름을 선택해주세요</h2></div>{entry === 'executive' ? <ShieldCheck /> : <Users />}</div>
        <label className="teacher-search" htmlFor="teacher-search"><Search /><span>이름 검색</span><input id="teacher-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="이름이나 크루로 찾기" maxLength={40} autoComplete="off" /></label>
        {entry === 'teacher' && <button className="secondary-button" onClick={() => setAssistantOpen(true)}><Users /> 임시교사 로그인</button>}
        {loading && <LoadingBlock label="교사 명단을 불러오는 중" />}
        {error && <ErrorBlock message={error} />}
        <div className="teacher-grid">
          {visibleCards.map((card) => <button className="teacher-card" key={card.teacherId} disabled={!!entering} onClick={() => void enter(card)}>
            <span className="avatar" aria-hidden="true">{card.teacherName.slice(0, 1)}</span>
            <span><strong>{card.teacherName} 선생님</strong><small>{entering === card.teacherId ? '들어가는 중…' : card.crewName}</small></span>
            <span className="card-arrow" aria-hidden="true">›</span>
          </button>)}
          {searched && !loading && !visibleCards.length && <p className="empty-result">{cards.length ? '검색 결과가 없습니다. 이름을 다시 확인해주세요.' : '등록된 선생님이 없습니다.'}</p>}
        </div>
      </>}
    </section>

    </div>
    <footer className="login-footer"><a href={import.meta.env.BASE_URL + 'guide/'}>설치 · 사용법</a></footer>
    {assistantOpen && <AssistantModal inviteCode={inviteCode} onClose={() => setAssistantOpen(false)} onSuccess={(result) => {
      if (inviteCode) window.history.replaceState(null, '', window.location.pathname + window.location.search)
      onAssistant(result)
    }} />}
  </main>
}

function AssistantModal({ inviteCode, onClose, onSuccess }: {
  inviteCode: string
  onClose: () => void
  onSuccess: (snapshot: AttendanceSnapshot) => void
}) {
  const [name, setName] = useState('')
  const [crewName, setCrewName] = useState(isDemoMode ? '햇살 크루' : '')
  const canEnter = isDemoMode || Boolean(inviteCode)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try { onSuccess(await api.assistantStart(isDemoMode ? 'EXAMPLE-DEMO' : inviteCode, crewName.trim(), name.trim())) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '출석 화면을 열지 못했습니다.') }
    finally { setBusy(false) }
  }

  return <div className="modal-backdrop"><section className="assistant-sheet" role="dialog" aria-modal="true" aria-labelledby="assistant-title">
    <button className="icon-button close-button" onClick={onClose} aria-label="닫기"><X /></button>
    <h2 id="assistant-title">임시교사 출석체크</h2>
    <p>{canEnter ? '당일 맡은 크루 이름과 본인 이름을 입력해주세요.' : '담당교사에게 받은 임시 링크를 열고 다시 눌러주세요.'}</p>
    <form onSubmit={submit}>
      <label htmlFor="assistant-crew">담당 크루 이름</label>
      <input id="assistant-crew" autoFocus required maxLength={60} autoComplete="off" value={crewName} onChange={(event) => setCrewName(event.target.value)} />
      <label htmlFor="assistant-name">임시교사 이름</label>
      <input id="assistant-name" required minLength={2} maxLength={20} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="예: 정한별" />
      {error && <p className="inline-error" role="alert">{error}</p>}
      <button className="primary-button" disabled={busy || !canEnter}>{busy ? '여는 중…' : '출석체크 열기'}</button>
    </form>
    <p className="privacy-note"><AlertTriangle size={16} /> 당일 출석만 변경할 수 있으며 입력한 이름이 변경 기록에 남습니다.</p>
  </section></div>
}

function AssistantInviteDialog({ crewId, onClose }: { crewId: string; onClose: () => void }) {
  const [invite, setInvite] = useState<Awaited<ReturnType<typeof api.assistantInvite>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const codeInput = useRef<HTMLInputElement>(null)
  const link = invite ? new URL(import.meta.env.BASE_URL, window.location.origin) : null
  if (link && invite) {
    link.searchParams.set('role', 'teacher')
    if (isDemoMode) link.searchParams.set('demo', '1')
    link.hash = new URLSearchParams({ temporary: invite.code }).toString()
  }

  async function issue() {
    setInvite(null)
    setMessage('')
    setBusy(true)
    try { setInvite(await api.assistantInvite(crewId)) }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : '임시 링크를 만들지 못했습니다.') }
    finally { setBusy(false) }
  }

  async function copy() {
    if (!link) return
    try { await navigator.clipboard.writeText(link.href); setMessage('복사했습니다. 당일 출석을 맡을 선생님에게 보내주세요.') }
    catch { codeInput.current?.select(); setMessage('링크가 선택됐습니다. 복사 메뉴를 사용해주세요.') }
  }

  return <div className="modal-backdrop"><section className="small-dialog invite-dialog" role="dialog" aria-modal="true" aria-labelledby="invite-title">
    <button className="icon-button close-button" onClick={onClose} aria-label="닫기"><X /></button>
    <h2 id="invite-title">임시교사 초대</h2>
    <p>링크로 30분 안에 로그인할 수 있습니다. 당일 출석을 맡을 선생님에게만 전달해주세요.</p>
    {invite ? <>
      <label htmlFor="issued-code">임시 링크</label>
      <input id="issued-code" readOnly ref={codeInput} value={link?.href ?? ''} onFocus={(event) => event.currentTarget.select()} />
      <small>사용 기한 {new Date(invite.expiresAt).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit' })}</small>
      <button className="primary-button" onClick={() => void copy()}><Clipboard /> 임시 링크 복사</button>
      <button className="back-link" onClick={() => void issue()}>새 링크 만들기</button>
    </> : <button className="primary-button" onClick={() => void issue()} disabled={busy}>{busy ? '만드는 중…' : '30분 임시 링크 만들기'}</button>}
    {message && <p role="status">{message}</p>}
  </section></div>
}

export function AttendancePage({ profile, initialSnapshot, assistantMode, online, onOpenDashboard, onLogout, updateNotice }: {
  updateNotice: ReactNode
  profile: AuthenticatedProfile | null
  initialSnapshot: AttendanceSnapshot | null
  assistantMode: boolean
  online: boolean
  onOpenDashboard?: () => void
  onLogout: () => void
}) {
  const [inviteOpen, setInviteOpen] = useState(false)
  const [date, setDate] = useState(initialSnapshot?.attendanceDate ?? thisWeekSunday())
  const [data, setData] = useState<AttendanceSnapshot | null>(initialSnapshot)
  const [loading, setLoading] = useState(!initialSnapshot && !!profile?.crewId)
  const [error, setError] = useState('')
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({})
  const [longOpen, setLongOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const [registerOpen, setRegisterOpen] = useState(false)
  const [registryMember, setRegistryMember] = useState<AttendanceMember | null>(null)
  const [registryNotice, setRegistryNotice] = useState('')
  const [nameEditOpen, setNameEditOpen] = useState(false)
  const [assistantName, setAssistantName] = useState(initialSnapshot?.actor.name ?? '')
  const [detailMember, setDetailMember] = useState<AttendanceMember | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [manageBusy, setManageBusy] = useState(false)
  const loadSequence = useRef(0)
  const dateRef = useRef(date)
  dateRef.current = date

  const crewId = initialSnapshot?.crewId ?? profile?.crewId ?? ''
  const load = useCallback(async () => {
    if (assistantMode && initialSnapshot) return
    const sequence = ++loadSequence.current
    setLoading(true); setError('')
    try {
      const nextData = await api.attendance(crewId, date)
      if (sequence === loadSequence.current) setData(nextData)
    } catch (reason) {
      if (sequence === loadSequence.current) setError(reason instanceof Error ? reason.message : '출석 명단을 불러오지 못했습니다.')
    } finally {
      if (sequence === loadSequence.current) setLoading(false)
    }
  }, [assistantMode, crewId, date, initialSnapshot])
  useEffect(() => { if (crewId) void load() }, [crewId, date])

  const active = data?.members.filter((member) => member.membershipStatus === 'active') ?? []
  const longAbsent = data?.members.filter((member) => member.membershipStatus === 'long_absence') ?? []
  const counts = useMemo(() => ({
    present: active.filter((member) => member.attendanceStatus === 'present').length,
    absent: active.filter((member) => member.attendanceStatus === 'absent').length,
    unchecked: active.filter((member) => member.attendanceStatus === 'unchecked').length,
  }), [active])

  // 날짜를 바꾼 직후나 새 명단을 못 불러왔을 때는 이전 날짜 명단이 남아 있다. 그 명단에는 체크하지 못하게 한다.
  const stale = !!data && data.attendanceDate !== date

  // 저장 표시는 날짜별로 둔다. 다른 날짜에서 늦게 끝난 저장이 지금 명단에 붙지 않는다.
  const saveKey = (membershipId: string) => `${data?.attendanceDate}:${membershipId}`

  function changeDate(value: string) {
    // 끝난 저장의 표시는 지우고, 아직 보내는 중인 것만 남겨 다시 돌아왔을 때 겹쳐 누르지 못하게 한다.
    setSaveState((state) => Object.fromEntries(Object.entries(state).filter(([, value]) => value === 'saving')))
    setDate(value)
  }

  async function mark(member: AttendanceMember, status: AttendanceStatus) {
    if (!data || !online || bulkBusy || stale || saveState[saveKey(member.membershipId)] === 'saving') return
    const key = saveKey(member.membershipId)
    const previous = member.attendanceStatus
    const next = toggledAttendanceStatus(previous, status)
    const sessionId = data.sessionId
    setError('')
    setData((current) => current ? { ...current, members: updateMemberAttendance(current.members, member.membershipId, next, current.actor) } : current)
    setSaveState((state) => ({ ...state, [key]: 'saving' }))
    try {
      await api.mark(sessionId, member.membershipId, next, assistantMode)
      setSaveState((state) => ({ ...state, [key]: 'saved' }))
    } catch (reason) {
      // 그사이 날짜를 바꿨으면 지금 명단은 다른 날의 것이므로 되돌리지 않는다.
      setData((current) => current?.sessionId === sessionId ? { ...current, members: updateMemberAttendance(current.members, member.membershipId, previous, member.actor) } : current)
      setSaveState((state) => ({ ...state, [key]: 'error' }))
      setError(reason instanceof Error ? `${member.name}: ${reason.message}` : `${member.name} 학생의 출석을 저장하지 못했습니다.`)
    }
  }

  async function markUncheckedAbsent() {
    if (!data || !online || bulkBusy || stale || !confirm(`미체크 ${counts.unchecked}명을 모두 결석 처리할까요?`)) return
    const targets = active.filter((item) => item.attendanceStatus === 'unchecked')
    if (!targets.length) return
    const targetIds = targets.map((member) => member.membershipId)
    const sessionId = data.sessionId
    setBulkBusy(true); setError('')
    setData((current) => current ? { ...current, members: updateManyMemberAttendances(current.members, targetIds, 'absent', current.actor) } : current)
    setSaveState((state) => ({ ...state, ...Object.fromEntries(targetIds.map((id) => [saveKey(id), 'saving' as const])) }))
    const failed = await api.markMany(sessionId, targetIds, 'absent', assistantMode)
    setSaveState((state) => ({ ...state, ...Object.fromEntries(targetIds.map((id) => [saveKey(id), failed.includes(id) ? 'error' as const : 'saved' as const])) }))
    setBulkBusy(false)
    if (failed.length) {
      // 저장하지 못한 학생만 미체크로 되돌린다. 임시교사는 명단을 다시 불러올 수 없어 화면에서 직접 되돌려야 한다.
      setData((current) => current?.sessionId === sessionId ? { ...current, members: updateManyMemberAttendances(current.members, failed, 'unchecked') } : current)
      // load가 오류 문구를 지우므로 다시 불러온 뒤에 알린다. 그사이 날짜를 바꿨으면 그 날짜의 조회를 건드리지 않는다.
      if (dateRef.current === data.attendanceDate) await load()
      setError(`${data.attendanceDate} 출석 ${targets.length}명 중 ${failed.length}명을 저장하지 못했습니다. 명단을 확인하고 다시 시도해주세요.`)
    }
  }

  async function copyReport() {
    if (!data) return
    try {
      await navigator.clipboard.writeText(buildReportText(data.attendanceDate, data.crewName, data.members))
      alert('보고 문구를 복사했습니다.')
    } catch { setError('보고 문구를 복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해주세요.') }
  }

  async function changeMembership(member: AttendanceMember, status: 'active' | 'long_absence' | 'left') {
    if (manageBusy || (status === 'left' && !confirm(`${member.name} 학생을 크루 퇴실 처리할까요? 과거 기록은 보존됩니다.`))) return
    setManageBusy(true); setError('')
    try { await api.setMembershipStatus(member.membershipId, status); await load() }
    catch (reason) { setError(reason instanceof Error ? reason.message : '학생 상태를 변경하지 못했습니다.') }
    finally { setManageBusy(false) }
  }

  async function correctAssistantName(event: FormEvent) {
    event.preventDefault()
    const normalized = assistantName.trim().replace(/\s+/g, ' ')
    if (!normalized) return
    setManageBusy(true); setError('')
    try { const corrected = await api.correctAssistantName(normalized); setData(corrected); setNameEditOpen(false) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '임시교사 이름을 수정하지 못했습니다.') }
    finally { setManageBusy(false) }
  }

  return <main className="attendance-shell">
    {!online && <div className="offline-banner" role="alert"><AlertTriangle /> 인터넷 연결이 없습니다. 연결되기 전에는 출석이 저장되지 않습니다.</div>}
    <header className="attendance-header">
      <div><p className="eyebrow">새벽이슬 청소년부</p><h1>{data?.crewName ?? profile?.crewName ?? '출석체크'}</h1></div>
      <button className="header-user" onClick={assistantMode ? () => setNameEditOpen(true) : undefined}>
        <span>{data?.actor.name ?? profile?.name}</span><small>{assistantMode ? '임시교사 · 이름 수정' : '담당교사'}</small>
      </button>
      <ThemeControl variant="compact" />
      <button className="icon-button" onClick={onLogout} aria-label="나가기"><LogOut /></button>
    </header>
    {updateNotice}
    <section className="attendance-sticky" aria-label="출석 날짜와 인원">
      <div className="attendance-date-control">
        <label htmlFor="attendance-date">출석 날짜</label>
        <input id="attendance-date" type="date" value={date} disabled={assistantMode} onChange={(event) => changeDate(event.target.value)} />
      </div>
      <div className="count-grid">
        <div className="count present"><span>출석</span><strong>{counts.present}</strong></div>
        <div className="count absent"><span>결석</span><strong>{counts.absent}</strong></div>
        <div className="count unchecked"><span>미체크</span><strong>{counts.unchecked}</strong></div>
      </div>
    </section>
    {onOpenDashboard && <div className="teacher-quick-actions"><button className="secondary-button" onClick={onOpenDashboard}><LayoutDashboard /> 임원 화면</button></div>}
    {!crewId && <p className="empty-result">아직 배정된 크루가 없습니다. 임원 선생님이 크루를 배정하면 출석 명단이 나옵니다.</p>}
    {loading && <LoadingBlock label="출석 명단을 불러오는 중" />}
    {error && <ErrorBlock message={error} onRetry={load} />}
    {data && <>
      {!assistantMode && <div className="teacher-quick-actions">
        <button className="secondary-button" disabled={!online} onClick={() => { setRegistryNotice(''); setRegisterOpen(true) }}><UserPlus /> 새가족 등록</button>
        <button className="secondary-button" disabled={!online} onClick={() => setInviteOpen(true)}><Users /> 임시교사 초대</button>
      </div>}
      {registryNotice && <p className="registry-success" role="status">{registryNotice}</p>}
      {!!data.announcements.length && <section className="announcement-stack" aria-label="임원 공지">
        {data.announcements.map((item) => <article key={item.id}><Megaphone /><div><strong>{item.title}</strong><p>{item.body}</p></div></article>)}
      </section>}
      <section className="attendance-list" aria-label="학생 출석 명단">
        <div className="attendance-list-heading"><h2>출석 명단</h2><span>{active.length}명</span></div>
        {!active.length && <p className="empty-result">이 날짜에 출석을 기록할 학생이 없습니다.</p>}
        {active.map((member) => <AttendanceRow key={member.membershipId} member={member} state={saveState[saveKey(member.membershipId)] ?? 'idle'} disabled={!online || bulkBusy || stale || saveState[saveKey(member.membershipId)] === 'saving'} onMark={mark} onDetails={() => setDetailMember(member)} />)}
      </section>
      {!!longAbsent.length && <section className="long-absence-card">
        <button className="collapse-button" onClick={() => setLongOpen(!longOpen)} aria-expanded={longOpen}><span>장기결석 {longAbsent.length}명</span><ChevronDown className={longOpen ? 'rotate' : ''} /></button>
        {longOpen && <div>{longAbsent.map((member) => <div className="long-row" key={member.membershipId}><span>{member.name}</span>{!assistantMode && <button disabled={manageBusy} onClick={() => changeMembership(member, 'active')}>복귀</button>}</div>)}</div>}
      </section>}
      <section className="attendance-actions">
        {!!counts.unchecked && <button className="outline-danger" disabled={!online || bulkBusy || stale} onClick={markUncheckedAbsent}>{bulkBusy ? '일괄 저장 중…' : `미체크 ${counts.unchecked}명 모두 결석 처리`}</button>}
        <button className="primary-button" onClick={copyReport}><Clipboard /> 보고 문구 복사</button>
        {!assistantMode && <button className="secondary-button" onClick={() => setManageOpen(!manageOpen)}><Settings /> 학생 관리</button>}
      </section>
      {inviteOpen && crewId && <AssistantInviteDialog crewId={crewId} onClose={() => setInviteOpen(false)} />}
      {!assistantMode && !isAndroidApp && <TeacherNotificationControl />}
      {manageOpen && !assistantMode && <section className="management-card">
        <h2>학생 관리</h2>
        <div className="manage-list">{[...active, ...longAbsent].map((member) => <div key={member.membershipId}><span>{member.name}</span><div>
          <button disabled={manageBusy || !online} onClick={() => setRegistryMember(member)}>교적부</button>
          {member.membershipStatus !== 'long_absence' && <button disabled={manageBusy} onClick={() => changeMembership(member, 'long_absence')}>장기결석</button>}
          <button className="text-danger" disabled={manageBusy} onClick={() => changeMembership(member, 'left')}>퇴실</button></div></div>)}</div>
      </section>}
    </>}
    {(registerOpen || registryMember) && data && !assistantMode && <StudentRegistryDialog
      crewId={crewId} crewName={data.crewName} student={registryMember ? { membershipId: registryMember.membershipId, name: registryMember.name } : undefined}
      onClose={() => { setRegisterOpen(false); setRegistryMember(null) }}
      onSaved={(name) => {
        setRegistryNotice(name + (registryMember ? ' 학생의 교적부를 수정했습니다.' : ' 학생을 새가족으로 등록했습니다.'))
        setRegisterOpen(false)
        setRegistryMember(null)
        if (!registryMember && isDemoMode) {
          const id = crypto.randomUUID()
          setData((current) => current ? { ...current, members: [...current.members, { membershipId: id, studentId: id, name,
            membershipStatus: 'active', attendanceStatus: 'unchecked', sortOrder: current.members.length }] } : current)
        } else void load()
      }} />}
    {nameEditOpen && <div className="modal-backdrop"><form className="small-dialog" onSubmit={correctAssistantName}><button type="button" className="icon-button close-button" onClick={() => setNameEditOpen(false)} aria-label="닫기"><X /></button><h2>임시교사 이름 수정</h2><p>현재 세션의 표시 이름이 바뀌며 이전 이름도 변경 이력에 남습니다.</p><label htmlFor="corrected-name">임시교사 이름</label><input id="corrected-name" disabled={manageBusy} value={assistantName} onChange={(event) => setAssistantName(event.target.value)} /><button className="primary-button" disabled={manageBusy}>{manageBusy ? '수정 중…' : '이름 수정'}</button></form></div>}
    {detailMember && data && <StudentDetailsDialog member={detailMember} fields={data.customFields} assistantMode={assistantMode} onClose={() => setDetailMember(null)} onSave={async (details) => {
      const updated = await api.updateAttendanceDetails(data.sessionId, detailMember.membershipId, details, assistantMode)
      setData((current) => current?.sessionId === updated.sessionId ? updated : current); setDetailMember(null)
    }} />}
  </main>
}

function AttendanceRow({ member, state, disabled, onMark, onDetails }: { member: AttendanceMember; state: SaveState; disabled: boolean; onMark: (member: AttendanceMember, status: AttendanceStatus) => void; onDetails: () => void }) {
  return <article className={`attendance-row ${state === 'error' ? 'save-error' : ''}`}>
    <div className="student-name"><strong>{member.name}{(member.specialNote || member.absenceReason) && <span className="note-dot" title="작성된 비고 있음" aria-label="비고 있음"><MessageSquare aria-hidden="true" /></span>}</strong><small>{state === 'saving' ? '저장 중…' : state === 'saved' ? '저장됨' : state === 'error' ? '저장 실패' : member.actor ? `${member.actor.name} 체크` : '아직 미체크'}</small><button className="details-button" onClick={onDetails}><MessageSquare />사유·비고</button></div>
    <div className="status-buttons">
      <button disabled={disabled} aria-pressed={member.attendanceStatus === 'present'} className={member.attendanceStatus === 'present' ? 'selected-present' : ''} onClick={() => onMark(member, 'present')}><Check />출석</button>
      <button disabled={disabled} aria-pressed={member.attendanceStatus === 'absent'} className={member.attendanceStatus === 'absent' ? 'selected-absent' : ''} onClick={() => onMark(member, 'absent')}><X />결석</button>
    </div>
  </article>
}

function StudentDetailsDialog({ member, fields, assistantMode, onClose, onSave }: { member: AttendanceMember; fields: AttendanceSnapshot['customFields']; assistantMode: boolean; onClose: () => void; onSave: (details: { absenceReason: string; contactStatus: ContactStatus; specialNote?: string; customResponses: Record<string, string> }) => Promise<void> }) {
  const [reason, setReason] = useState(member.absenceReason ?? '')
  const [contact, setContact] = useState<ContactStatus>(member.contactStatus ?? 'not_contacted')
  const [note, setNote] = useState(member.specialNote ?? '')
  const [responses, setResponses] = useState<Record<string, string>>(member.customResponses ?? {})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try { await onSave({ absenceReason: reason.trim(), contactStatus: contact, specialNote: assistantMode ? undefined : note.trim(), customResponses: responses }) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '사유와 비고를 저장하지 못했습니다.') }
    finally { setBusy(false) }
  }
  return <div className="modal-backdrop"><form className="details-sheet" onSubmit={submit}>
    <button type="button" className="icon-button close-button" onClick={onClose} aria-label="닫기"><X /></button>
    <p className="eyebrow">학생 확인사항</p><h2>{member.name} 학생</h2>
    <label>연락 상태<select value={contact} onChange={(event) => setContact(event.target.value as ContactStatus)}><option value="not_contacted">아직 연락 안 함</option><option value="no_answer">연락 안 됨</option><option value="contacted">연락 완료</option><option value="other">기타</option></select></label>
    <label>결석·특수 사유<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="예: 감기 증상, 가족 일정, 연락 안 됨" maxLength={500} /></label>
    {!assistantMode && <label>임원이 계속 알아야 할 학생 비고<textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="예: 장학금 신청 서류 확인 필요" maxLength={1000} /></label>}
    {!!fields.length && <div className="temporary-fields"><h3>임원 요청 확인사항</h3>{fields.map((field) => <label key={field.id}>{field.title}{field.description && <small>{field.description}</small>}{field.fieldType === 'select' ? <select required={field.required} value={responses[field.id] ?? ''} onChange={(event) => setResponses({ ...responses, [field.id]: event.target.value })}><option value="">선택해주세요</option>{field.options.map((option) => <option key={option}>{option}</option>)}</select> : <input required={field.required} value={responses[field.id] ?? ''} onChange={(event) => setResponses({ ...responses, [field.id]: event.target.value })} />}</label>)}</div>}
    {assistantMode && <p className="privacy-note"><AlertTriangle size={16} />임시교사는 당일 사유와 임시 확인사항만 작성할 수 있습니다.</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <button className="primary-button" disabled={busy}>{busy ? '저장 중…' : '사유·비고 저장'}</button>
  </form></div>
}

type AdminTab = 'overview' | 'records' | 'notices' | 'feedback' | 'crews' | 'teachers' | 'students' | 'events' | 'annual' | 'board' | 'check'
function ExecutiveDashboard({ profile, onOpenCrew, onLogout, updateNotice }: { profile: AuthenticatedProfile; onOpenCrew?: () => void; onLogout: () => void; updateNotice: ReactNode }) {
  const [tab, setTab] = useState<AdminTab>('overview')
  const [mobileNav, setMobileNav] = useState(false)
  const [filters, setFilters] = useState({ from: thisWeekSunday(), to: thisWeekSunday(), crew: '', student: '', status: '', actor: '', notes: '' })
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [rows, setRows] = useState<AttendanceExportRow[]>([])
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [dashboardError, setDashboardError] = useState('')
  const [eventRows, setEventRows] = useState<AttendanceEventRow[]>([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [eventsError, setEventsError] = useState('')
  const dashboardSequence = useRef(0)
  const eventsSequence = useRef(0)

  const load = async () => {
    if (filters.from > filters.to) {
      setDashboardError('시작일은 종료일보다 늦을 수 없습니다.')
      return
    }
    const sequence = ++dashboardSequence.current
    setDashboardError('')
    setLoading(true)
    try {
      const data = await api.dashboard(filters)
      if (sequence === dashboardSequence.current) { setSummary(data.summary); setRows(data.rows) }
    } catch (reason) {
      if (sequence === dashboardSequence.current) setDashboardError(reason instanceof Error ? reason.message : '출석 현황을 불러오지 못했습니다.')
    } finally {
      if (sequence === dashboardSequence.current) setLoading(false)
    }
  }
  useEffect(() => { void load() }, [])

  const loadEvents = async () => {
    if (filters.from > filters.to) {
      setEventsError('시작일은 종료일보다 늦을 수 없습니다.')
      return
    }
    const sequence = ++eventsSequence.current
    setEventsLoading(true); setEventsError('')
    try {
      const events = await api.attendanceEvents(filters)
      if (sequence === eventsSequence.current) setEventRows(events)
    } catch (reason) {
      if (sequence === eventsSequence.current) setEventsError(reason instanceof Error ? reason.message : '변경 이력을 불러오지 못했습니다.')
    } finally {
      if (sequence === eventsSequence.current) setEventsLoading(false)
    }
  }
  useEffect(() => { if (tab === 'events') void loadEvents() }, [tab])

  function csv() { downloadText(`새벽이슬_출석_${filters.from}_${filters.to}.csv`, rowsToCsv(rows), 'text/csv;charset=utf-8') }
  async function xlsx() {
    const { downloadRegistryWorkbook } = await import('./lib/registryXlsx')
    downloadRegistryWorkbook(`새벽이슬_교적부형식_출석_${filters.from}_${filters.to}.xlsx`, rows)
    setNotice('기존 교적부 형식의 Excel 파일을 만들었습니다. 개인정보 열은 빈칸으로 유지됩니다.')
  }
  function txt() {
    const grouped = rows.reduce<Record<string, AttendanceExportRow[]>>((groups, row) => {
      const key = `${row.attendanceDate}|${row.crewName}`
      groups[key] = [...(groups[key] ?? []), row]
      return groups
    }, {})
    const text = Object.entries(grouped).map(([key, values]) => {
      const [date, crew] = key.split('|')
      const members = values.map((row, index) => ({ membershipId: String(index), studentId: String(index), name: row.studentName, membershipStatus: row.membershipStatus, attendanceStatus: row.attendanceStatus, sortOrder: index }))
      return buildReportText(date, crew, members)
    }).join('\n\n')
    downloadText(`새벽이슬_출석_${filters.from}_${filters.to}.txt`, text)
  }

  const navGroups = [
    { title: '출석', items: [['check', '전체 출석체크', Check], ['overview', '전체 현황', LayoutDashboard], ['records', '출석 기록', BarChart3], ['events', '변경 이력', History]] },
    { title: '명단', items: [['board', '명단 편집', Move], ['annual', '명단 교체', FileSpreadsheet], ['crews', '크루 관리', Users], ['teachers', '교사 관리', UserCog], ['students', '학생 관리', UserPlus]] },
    { title: '소통', items: [['notices', '공지·임시 항목', Megaphone], ['feedback', '오류·개선 의견', MessageSquare]] },
  ] as const
  const nav = navGroups.flatMap((group) => [...group.items])

  return <div className="dashboard-shell">
    <aside className={mobileNav ? 'dashboard-nav open' : 'dashboard-nav'}>
      <div className="dashboard-brand"><div className="brand-mark small"><span /></div><div><strong>새벽이슬</strong><small>출석관리</small></div></div>
      <nav aria-label="임원 메뉴">{navGroups.map((group) => <div className="dashboard-nav-group" key={group.title}>
        <p>{group.title}</p>
        {group.items.map(([id, label, Icon]) => <button key={id} className={tab === id ? 'active' : ''} aria-current={tab === id ? 'page' : undefined}
          onClick={() => { setTab(id); setMobileNav(false) }}><Icon aria-hidden="true" />{label}</button>)}
      </div>)}</nav>
      <div className="nav-user"><span>{profile.name}</span><small>임원 관리자</small><ThemeControl variant="nav" />{onOpenCrew && <button onClick={onOpenCrew}><Users />내 크루 출석</button>}<button onClick={onLogout}><LogOut />로그아웃</button></div>
    </aside>
    <main className="dashboard-main">
      <header className="dashboard-header"><button className="mobile-menu" onClick={() => setMobileNav(!mobileNav)} aria-label="메뉴"><Menu /></button><h1>{nav.find(([id]) => id === tab)?.[1]}</h1>{(tab === 'overview' || tab === 'records') && <div className="export-buttons"><button onClick={txt}><Download />TXT</button><button onClick={csv}><Download />CSV</button><button onClick={() => void xlsx()}><Download />출석 XLSX</button></div>}</header>
      {updateNotice}
      {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="닫기"><X /></button></div>}
      {tab === 'overview' && <button className="primary-button all-entry" onClick={() => setTab('check')}><Check />전체 크루 출석체크</button>}
      {(tab === 'overview' || tab === 'records') && <>
        <section className="filter-bar" aria-label="출석 조회 조건">
          <label>시작일<input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></label>
          <label>종료일<input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></label>
          <label>크루<input placeholder="전체 크루" value={filters.crew} onChange={(event) => setFilters({ ...filters, crew: event.target.value })} /></label>
          <label>학생<input placeholder="학생 이름" value={filters.student} onChange={(event) => setFilters({ ...filters, student: event.target.value })} /></label>
          <label>상태<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">전체</option><option value="present">출석</option><option value="absent">결석</option><option value="unchecked">미체크</option></select></label>
          <label>비고<select value={filters.notes} onChange={(event) => setFilters({ ...filters, notes: event.target.value })}><option value="">전체</option><option value="yes">비고 있는 학생만</option></select></label>
          <button className="filter-submit" onClick={load}><Search />조회</button>
        </section>
        {dashboardError && <ErrorBlock message={dashboardError} onRetry={load} />}
        {summary && <section className="summary-grid"><SummaryCard label="운영 크루" value={`${summary.totalCrews}개`} /><SummaryCard label="등록 학생" value={`${summary.totalStudents}명`} /><SummaryCard label="출석" value={`${summary.present}명`} tone="green" /><SummaryCard label="결석" value={`${summary.absent}명`} tone="red" /><SummaryCard label="출석률" value={`${summary.attendanceRate}%`} tone="purple" /></section>}
        <RecordsTable rows={rows} loading={loading} />
        {tab === 'overview' && <AttendanceReminderPanel date={thisWeekSunday()} />}
      </>}
      {(tab === 'crews' || tab === 'teachers' || tab === 'students') && <AdminManagement tab={tab} onDone={() => { setNotice('저장했습니다.'); void load() }} />}
      {tab === 'check' && <AllAttendance actorName={profile.name} onLeave={() => void load()} />}
      {tab === 'board' && <RosterBoard myId={profile.id} />}
      {tab === 'annual' && <RosterPanel />}
      {(tab === 'notices' || tab === 'feedback') && <ExecutiveWorkspace tab={tab} onNotice={setNotice} />}
      {tab === 'events' && <EventHistory rows={eventRows} loading={eventsLoading} error={eventsError} onRetry={loadEvents} />}
    </main>
  </div>
}

function ExecutiveWorkspace({ tab, onNotice }: { tab: 'notices' | 'feedback'; onNotice: (message: string) => void }) {
  const [workspace, setWorkspace] = useState<{ announcements: AttendanceSnapshot['announcements']; customFields: AttendanceSnapshot['customFields']; feedback: FeedbackItem[] }>({ announcements: [], customFields: [], feedback: [] })
  const [form, setForm] = useState({ kind: 'announcement', title: '', body: '', options: '', activeFrom: new Date().toISOString().slice(0, 10), activeUntil: '', required: 'false' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = async () => {
    setError('')
    try { setWorkspace(await api.adminWorkspace()) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '관리 정보를 불러오지 못했습니다.') }
  }
  useEffect(() => { void load() }, [])
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true)
    try {
      setError('')
      if (form.kind === 'announcement') await api.adminAction('admin-create-announcement', form)
      else await api.adminAction('admin-create-custom-field', { ...form, fieldType: 'select', options: form.options.split(',').map((value) => value.trim()).filter(Boolean), required: form.required === 'true' })
      setForm({ ...form, title: '', body: '', options: '' }); onNotice('새 항목을 게시했습니다.'); await load()
    } catch (reason) { setError(reason instanceof Error ? reason.message : '게시하지 못했습니다.') }
    finally { setBusy(false) }
  }
  if (tab === 'feedback') return <section className="data-card"><div className="data-card-header"><div><h2>교사 의견함</h2><p>새 의견부터 확인하고 처리 상태를 남겨주세요.</p></div></div>{error && <ErrorBlock message={error} onRetry={load} />}<div className="feedback-list">{workspace.feedback.map((item) => <article key={item.id} className={item.status === 'new' ? 'new' : ''}><div><span className={`feedback-status ${item.status}`}>{item.status === 'new' ? '새 의견' : item.status === 'reviewing' ? '확인 중' : '완료'}</span><strong>{item.category} · {item.actorName}</strong><small>{item.page} · {item.createdAt.slice(0, 16).replace('T', ' ')}</small></div><p>{item.message}</p><select value={item.status} onChange={async (event) => { try { setError(''); await api.adminAction('admin-update-feedback', { id: item.id, status: event.target.value }); await load() } catch (reason) { setError(reason instanceof Error ? reason.message : '처리 상태를 저장하지 못했습니다.') } }}><option value="new">새 의견</option><option value="reviewing">확인 중</option><option value="done">완료</option></select></article>)}{!workspace.feedback.length && <p className="empty-result">접수된 의견이 없습니다.</p>}</div></section>
  return <><section className="workspace-grid"><form className="admin-form workspace-form" onSubmit={submit}><div><p className="eyebrow">임원 게시</p><h2>공지 또는 임시 확인 칸 만들기</h2><p>출석 화면에 즉시 보여줄 안내와 기간 한정 조사 항목을 만듭니다.</p></div><label>종류<select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}><option value="announcement">공지</option><option value="custom">학생별 임시 확인 칸</option></select></label><label>제목<input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="예: 수련회 참석 여부" /></label><label>설명<textarea value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} placeholder="교사에게 보여줄 안내" /></label>{form.kind === 'custom' && <><label>선택 항목(쉼표로 구분)<input required value={form.options} onChange={(event) => setForm({ ...form, options: event.target.value })} placeholder="신청, 미신청, 고려중" /></label><label>필수 입력<select value={form.required} onChange={(event) => setForm({ ...form, required: event.target.value })}><option value="false">선택</option><option value="true">필수</option></select></label></>}<div className="date-pair"><label>시작일<input type="date" required value={form.activeFrom} onChange={(event) => setForm({ ...form, activeFrom: event.target.value })} /></label><label>종료일<input type="date" required value={form.activeUntil} onChange={(event) => setForm({ ...form, activeUntil: event.target.value })} /></label></div><button className="primary-button" disabled={busy}>{busy ? '게시 중…' : '출석 화면에 게시'}</button></form><div className="workspace-current"><h2>현재 게시 중</h2>{workspace.announcements.map((item) => <article key={item.id}><Megaphone /><div><strong>{item.title}</strong><p>{item.body}</p><small>{item.activeFrom} ~ {item.activeUntil}</small></div></article>)}{workspace.customFields.map((item) => <article key={item.id}><ListPlus /><div><strong>{item.title}</strong><p>{item.options.join(' · ')}</p><small>{item.activeFrom} ~ {item.activeUntil}</small></div></article>)}</div></section>{error && <ErrorBlock message={error} onRetry={load} />}</>
}

function AdminManagement({ tab, onDone }: { tab: 'crews' | 'teachers' | 'students'; onDone: () => void }) {
  const [workspace, setWorkspace] = useState<AdminWorkspaceData | null>(null)
  const [name, setName] = useState('')
  const [extra, setExtra] = useState('')
  const [busy, setBusy] = useState(false)
  const [crewTeachers, setCrewTeachers] = useState<Record<string, string>>({})
  const [moveTargets, setMoveTargets] = useState<Record<string, string>>({})
  const [studentSearch, setStudentSearch] = useState('')
  const [error, setError] = useState('')
  const [registry, setRegistry] = useState<{ crewId: string; crewName: string; student?: { membershipId: string; name: string } } | null>(null)

  async function downloadRegisteredStudents() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const [{ downloadStudentRegistry }, rows] = await Promise.all([import('./lib/registryXlsx'), api.registryRows()])
      downloadStudentRegistry(rows)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '교적부를 내보내지 못했습니다.') }
    finally { setBusy(false) }
  }

  async function load() {
    setError('')
    try {
      const data = await api.adminWorkspace()
      setWorkspace(data)
      setCrewTeachers(Object.fromEntries(data.crews.map((crew) => [crew.id, crew.teacherId ?? ''])))
    } catch (reason) { setError(reason instanceof Error ? reason.message : '관리 목록을 불러오지 못했습니다.') }
  }
  useEffect(() => { void load() }, [tab])

  async function run(action: string, payload: Record<string, unknown>, confirmation?: string): Promise<boolean> {
    if (confirmation && !window.confirm(confirmation)) return false
    setBusy(true); setError('')
    try { await api.adminAction(action, payload); await load(); onDone(); return true }
    catch (reason) { setError(reason instanceof Error ? reason.message : '저장하지 못했습니다.'); return false }
    finally { setBusy(false) }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const succeeded = tab === 'crews'
      ? await run('admin-manage-crew', { operation: 'create', name, year: Number(extra) || new Date().getFullYear() })
      : tab === 'teachers'
        ? await run('admin-create-user', { name, role: extra || 'teacher' })
        : false
    if (tab === 'students') {
      const crew = workspace?.crews.find((item) => item.id === extra && item.active)
      if (crew) setRegistry({ crewId: crew.id, crewName: crew.name })
    }
    if (succeeded) { setName(''); setExtra('') }
  }

  if (!workspace) return error ? <ErrorBlock message={error} onRetry={load} /> : <LoadingBlock label="관리 목록을 불러오는 중" />
  const activeCrews = workspace.crews.filter((crew) => crew.active)
  const teachers = workspace.users.filter((user) => user.active)
  const visibleMemberships = workspace.memberships.filter((member) => member.studentName.includes(studentSearch.trim()))

  return <section className="management-stack">
    {error && <ErrorBlock message={error} onRetry={load} />}
    <div className="management-page">
      {tab === 'students' && <div className="registry-admin-toolbar">
        <button className="secondary-button" onClick={() => void downloadRegisteredStudents()} disabled={busy}><Download /> 등록 교적부 XLSX</button>
        <small>학생·보호자 연락처가 포함될 수 있습니다.</small>
      </div>}
      <div className="management-intro"><h2>{tab === 'crews' ? '새 크루 만들기' : tab === 'teachers' ? '교사·임원 등록' : '학생 등록'}</h2><p>이름을 보고 선택할 수 있도록 구성했습니다. 기존 기록은 삭제하지 않습니다.</p></div>
      <form className="admin-form" onSubmit={submit}>
        {tab !== 'students' && <label>{tab === 'crews' ? '크루명' : '교사 이름'}<input required maxLength={30} value={name} onChange={(event) => setName(event.target.value)} /></label>}
        <label>{tab === 'crews' ? '운영 연도' : tab === 'teachers' ? '역할' : '소속 크루'}
          {tab === 'teachers' ? <select value={extra || 'teacher'} onChange={(event) => setExtra(event.target.value)}><option value="teacher">담당교사</option><option value="executive">임원교사</option></select> : tab === 'students' ? <select required value={extra} onChange={(event) => setExtra(event.target.value)}><option value="">크루 선택</option>{activeCrews.map((crew) => <option key={crew.id} value={crew.id}>{crew.name}</option>)}</select> : <input inputMode="numeric" value={extra} onChange={(event) => setExtra(event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder={String(new Date().getFullYear())} />}
        </label>
        <button className="primary-button" disabled={busy}>{busy ? '저장 중…' : tab === 'students' ? '학생 등록 열기' : '등록'}</button>
      </form>
      <div className="management-help"><ShieldCheck /><div><strong>기록 보존 원칙</strong><p>장기결석·퇴실·크루 이동·담당교사 교체 후에도 과거 출석은 그대로 남습니다.</p></div></div>
    </div>

    {tab === 'crews' && <div className="management-list"><h2>크루와 담당교사</h2>{workspace.crews.map((crew) => <article key={crew.id} className={!crew.active ? 'inactive' : ''}><div><strong>{crew.name}</strong><small>{crew.operatingYear}년 · {crew.active ? '운영 중' : '운영 종료'}{crew.teacherName ? ` · ${crew.teacherName} 선생님` : ' · 담당교사 미배정'}</small></div>{crew.active && <div className="management-actions"><select aria-label={`${crew.name} 담당교사`} value={crewTeachers[crew.id] ?? ''} onChange={(event) => setCrewTeachers({ ...crewTeachers, [crew.id]: event.target.value })}><option value="">담당교사 선택</option>{teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select><button disabled={busy || !crewTeachers[crew.id]} onClick={() => void run('admin-manage-crew', { operation: 'assign', crewId: crew.id, profileId: crewTeachers[crew.id] }, crew.teacherId && crew.teacherId !== crewTeachers[crew.id] ? crew.name + ' 담당교사를 교체할까요?' : undefined)}>담당교사 저장</button><button className="danger-button" disabled={busy} onClick={() => void run('admin-manage-crew', { operation: 'end', crewId: crew.id }, `${crew.name} 운영을 종료할까요? 과거 기록은 유지됩니다.`)}>운영 종료</button></div>}</article>)}</div>}

    {tab === 'teachers' && <div className="management-list"><h2>등록된 교사</h2>{workspace.users.map((user) => <article key={user.id} className={!user.active ? 'inactive' : ''}><div><strong>{user.name}</strong><small>{user.role === 'executive' ? '임원교사' : '담당교사'} · {user.active ? '사용 중' : '비활성'}</small></div><div className="management-actions"><button disabled={busy || !user.active} onClick={() => void run('admin-manage-user', { operation: 'set-role', profileId: user.id, role: user.role === 'executive' ? 'teacher' : 'executive' }, user.role === 'executive' ? `${user.name} 선생님을 담당교사로 바꿀까요? 임원 화면을 볼 수 없게 됩니다.` : `${user.name} 선생님을 임원으로 바꿀까요? 전체 학생 정보와 명단을 관리할 수 있게 됩니다.`)}>{user.role === 'executive' ? '담당교사로 변경' : '임원으로 변경'}</button><button className={user.active ? 'danger-button' : ''} disabled={busy} onClick={() => void run('admin-manage-user', { operation: 'set-active', profileId: user.id, active: !user.active }, `${user.name} 계정을 ${user.active ? '비활성화' : '다시 활성화'}할까요?`)}>{user.active ? '비활성화' : '활성화'}</button></div></article>)}</div>}

    {tab === 'students' && <div className="management-list"><div className="management-list-header"><h2>학생 상태와 크루 이동</h2><input aria-label="학생 이름 검색" placeholder="학생 이름 검색" value={studentSearch} onChange={(event) => setStudentSearch(event.target.value)} /></div>{visibleMemberships.map((member) => <article key={member.id}><div><strong>{member.studentName}</strong><small>{member.crewName} · {membershipLabel(member.status)}</small></div><div className="management-actions"><button onClick={() => setRegistry({ crewId: member.crewId, crewName: member.crewName, student: { membershipId: member.id, name: member.studentName } })}>교적부</button><select aria-label={`${member.studentName} 상태`} value={member.status} onChange={(event) => void run('admin-manage-student', { operation: 'status', membershipId: member.id, status: event.target.value }, event.target.value === 'left' ? `${member.studentName} 학생을 퇴실 처리할까요?` : undefined)}><option value="active">활동</option><option value="long_absence">장기결석</option><option value="left">퇴실</option></select><select aria-label={`${member.studentName} 이동할 크루`} value={moveTargets[member.id] ?? ''} onChange={(event) => setMoveTargets({ ...moveTargets, [member.id]: event.target.value })}><option value="">이동할 크루</option>{activeCrews.filter((crew) => crew.id !== member.crewId).map((crew) => <option key={crew.id} value={crew.id}>{crew.name}</option>)}</select><button disabled={busy || !moveTargets[member.id]} onClick={() => void run('admin-manage-student', { operation: 'move', membershipId: member.id, targetCrewId: moveTargets[member.id] }, `${member.studentName} 학생을 선택한 크루로 이동할까요?`)}>크루 이동</button></div></article>)}{!visibleMemberships.length && <p className="empty-result">해당 학생이 없습니다.</p>}</div>}
    {registry && <StudentRegistryDialog crewId={registry.crewId} crewName={registry.crewName} student={registry.student}
      newcomer={registry.crewName === '새가족'} onClose={() => setRegistry(null)}
      onSaved={() => { setRegistry(null); void load(); onDone() }} />}

  </section>
}

function EventHistory({ rows, loading, error, onRetry }: { rows: AttendanceEventRow[]; loading: boolean; error: string; onRetry: () => void }) {
  return <section className="data-card">
    <div className="data-card-header"><div><h2>실제 변경 이력</h2><p>출석 상태와 상세 정보가 변경된 시점·체크자를 최신순으로 보여줍니다.</p></div><button className="event-refresh" disabled={loading} onClick={onRetry}><RefreshCw className={loading ? 'spin' : ''} />새로고침</button></div>
    {error && <ErrorBlock message={error} onRetry={onRetry} />}
    {loading ? <LoadingBlock label="변경 이력을 불러오는 중" /> : <div className="table-scroll"><table className="event-table"><thead><tr><th>변경시각</th><th>출석일</th><th>크루</th><th>학생</th><th>변경 내용</th><th>체크자</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{row.createdAt.slice(0, 16).replace('T', ' ')}</td><td>{row.attendanceDate}</td><td>{row.crewName}</td><td><strong>{row.studentName || '-'}</strong></td><td>{eventDescription(row)}</td><td>{row.actorName}<small>{row.actorType}</small></td></tr>)}</tbody></table>{!rows.length && <p className="empty-result">조회 기간에 변경 이력이 없습니다.</p>}</div>}
  </section>
}

function AttendanceDataTable({ rows, showCrew }: { rows: AttendanceExportRow[]; showCrew: boolean }) {
  return <div className="table-scroll"><table><thead><tr><th>출석일</th>{showCrew && <th>크루</th>}<th>학생명</th><th>학생상태</th><th>출석상태</th><th>결석 사유·연락</th><th>학생 비고</th><th>체크자</th><th>최종수정</th></tr></thead><tbody>{rows.map((row, index) => <tr className={row.hasImportantNote ? 'important-row' : ''} key={`${row.attendanceDate}-${row.crewName}-${row.studentName}-${index}`}><td>{row.attendanceDate}</td>{showCrew && <td>{row.crewName}</td>}<td><strong>{row.studentName}</strong>{row.hasImportantNote && <span className="important-badge">확인 필요</span>}</td><td>{membershipLabel(row.membershipStatus)}</td><td><span className={`table-status ${row.attendanceStatus}`}>{attendanceLabel(row.attendanceStatus)}</span></td><td>{row.attendanceStatus === 'absent' ? row.absenceReason || contactLabel(row.contactStatus) : '-'}</td><td>{row.specialNote || '-'}</td><td>{row.actorName}<small>{row.actorType}</small></td><td>{row.updatedAt.slice(0, 16).replace('T', ' ')}</td></tr>)}</tbody></table></div>
}

function RecordsTable({ rows, loading, compact = false }: { rows: AttendanceExportRow[]; loading: boolean; compact?: boolean }) {
  const groups = useMemo(() => Object.entries(rows.reduce<Record<string, AttendanceExportRow[]>>((result, row) => {
    result[row.crewName] = [...(result[row.crewName] ?? []), row]
    return result
  }, {})).sort(([left], [right]) => left.localeCompare(right, 'ko')), [rows])
  return <section className="data-card"><div className="data-card-header"><div><h2>{compact ? '변경 내역' : '출석 상세'}</h2><p>총 {rows.length}건 · 노란색 표시는 확인할 비고가 있는 학생입니다.</p></div></div>{loading ? <LoadingBlock label="데이터를 불러오는 중" /> : compact ? <AttendanceDataTable rows={rows} showCrew /> : <div className="crew-record-groups">{groups.map(([crewName, crewRows]) => {
    const present = crewRows.filter((row) => row.attendanceStatus === 'present').length
    const absent = crewRows.filter((row) => row.attendanceStatus === 'absent').length
    const unchecked = crewRows.filter((row) => row.attendanceStatus === 'unchecked').length
    const counted = present + absent
    const rate = counted ? Math.round(present / counted * 1000) / 10 : 0
    return <details key={crewName} open={groups.length === 1 ? true : undefined} className="crew-record-group"><summary><span className="crew-record-name"><ChevronDown />{crewName}<small>{crewRows.length}건</small></span><span className="crew-record-stats"><b className="present">출석 {present}</b><b className="absent">결석 {absent}</b><b className="unchecked">미체크 {unchecked}</b><b className="rate">출석률 {rate}%</b></span></summary><AttendanceDataTable rows={crewRows} showCrew={false} /></details>
  })}{!groups.length && <p className="empty-result">조회된 출석 기록이 없습니다.</p>}</div>}</section>
}

function FeedbackButton({ onClick }: { onClick: () => void }) { return <button className="feedback-fab" onClick={onClick}><MessageSquare />오류·개선 의견 보내기</button> }

function FeedbackDialog({ actorName, actorRole, page, onClose }: { actorName: string; actorRole: 'teacher' | 'executive' | 'assistant'; page: string; onClose: () => void }) {
  const [category, setCategory] = useState('오류 신고')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try { await api.submitFeedback({ actorName, actorRole, category, message: message.trim(), page }); setSent(true) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '의견을 보내지 못했습니다.') }
    finally { setBusy(false) }
  }
  return <div className="modal-backdrop"><form className="small-dialog feedback-dialog" onSubmit={submit}><button type="button" className="icon-button close-button" onClick={onClose} aria-label="닫기"><X /></button>{sent ? <><Check className="sent-icon" /><h2>의견을 보냈습니다</h2><p>임원 화면의 의견함에 저장되었습니다. 확인 후 처리 상태를 남길 수 있습니다.</p><button type="button" className="primary-button" onClick={onClose}>확인</button></> : <><p className="eyebrow">빠른 피드백</p><h2>오류·개선 의견 보내기</h2><p>어려웠던 점이나 바꾸면 좋을 점을 편하게 적어주세요.</p><label>종류<select value={category} onChange={(event) => setCategory(event.target.value)}><option>오류 신고</option><option>사용이 어려움</option><option>개선 의견</option><option>기타</option></select></label><label>내용<textarea required minLength={5} maxLength={1000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="예: 학생 이름을 찾기가 어려웠습니다." /></label>{error && <p className="inline-error" role="alert">{error}</p>}<button className="primary-button" disabled={busy}>{busy ? '보내는 중…' : '임원에게 보내기'}</button></>}</form></div>
}

function SummaryCard({ label, value, tone = '' }: { label: string; value: string; tone?: string }) { return <article className={`summary-card ${tone}`}><span>{label}</span><strong>{value}</strong></article> }
function LoadingBlock({ label }: { label: string }) { return <div className="loading-block"><RefreshCw className="spin" /><span>{label}</span></div> }
function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) { return <div className="error-block" role="alert"><AlertTriangle /><span>{message}</span>{onRetry && <button onClick={onRetry}>다시 시도</button>}</div> }
function attendanceLabel(value: string) { return value === 'present' ? '출석' : value === 'absent' ? '결석' : '미체크' }
function membershipLabel(value: string) { return value === 'active' ? '활동' : value === 'long_absence' ? '장기결석' : '퇴실' }
function contactLabel(value?: ContactStatus) { return value === 'no_answer' ? '연락 안 됨' : value === 'contacted' ? '연락 완료' : value === 'other' ? '기타' : '아직 연락 안 함' }
function eventDescription(row: AttendanceEventRow) {
  if (row.eventType === 'details_updated') return '사유·비고 수정'
  if (row.eventType === 'assistant_name_corrected') return '임시교사 이름 수정'
  if (row.eventType === 'legacy_import') return '기존 기록 이관'
  if (row.oldStatus || row.newStatus) return `${attendanceLabel(row.oldStatus ?? 'unchecked')} → ${attendanceLabel(row.newStatus ?? 'unchecked')}`
  return row.eventType
}

export default App
