import { createClient, FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js'
import type {
  AnnualRosterInput, AnnualRosterPreview, AnnualRosterResult, StudentRegistry, StudentRegistryRow,
  AttendanceExportRow,
  AttendanceEventRow,
  AttendanceSnapshot,
  AttendanceStatus,
  AuthenticatedProfile,
  CrewLoginCard,
  DashboardSummary,
  MembershipStatus,
  ContactStatus,
  Announcement,
  CustomField,
  FeedbackItem,
  AdminWorkspaceData,
  AttendanceReminderCrew,
  PushConfig,
  ReminderSendResult,
} from '../types'
import { demoCards, demoEvents, demoExecutive, demoRows, demoSnapshot, demoSummary } from './mock'

export const isDemoMode = new URLSearchParams(window.location.search).get('demo') === '1'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? 'https://zzavmguguvuqgdblmkcj.supabase.co'
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_VY0sNxSFQgHMSItmR5q5pw_4tpdrxWb'
export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: !isDemoMode, autoRefreshToken: !isDemoMode, detectSessionInUrl: !isDemoMode },
})

const UNSUPPORTED_ACTION = '지원하지 않는 요청입니다.'

function requestTimeout(milliseconds: number) {
  return typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(milliseconds) : undefined
}

async function invoke<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('crew-api', { body: { action, ...body }, signal: requestTimeout(action.startsWith('admin-roster-') ? 90_000 : 15_000) })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const responseBody = await error.context.json().catch(() => null)
      if ([402, 429, 503, 504].includes(error.context.status)) throw new Error('공유 서버에 연결할 수 없습니다. 담당 임원에게 문의하고 잠시 후 다시 시도해주세요.')
      throw new Error(responseBody?.error ?? error.message)
    }
    if (error instanceof FunctionsFetchError) throw new Error('공유 서버에 연결할 수 없습니다. 인터넷을 확인하고 다시 시도해주세요.')
    throw new Error(error.message)
  }
  if (data?.error) throw new Error(data.error)
  return data as T
}

export const api = {
  async findLoginCards(name: string, role: 'teacher' | 'executive'): Promise<CrewLoginCard[]> {
    if (isDemoMode) return demoCards.filter((card) => card.role === role && card.teacherName.includes(name))
    return invoke<CrewLoginCard[]>('find-login-teachers', { name, role })
  },

  async listLoginCards(role: 'teacher' | 'executive'): Promise<CrewLoginCard[]> {
    if (isDemoMode) return demoCards.filter((card) => card.role === role)
    return invoke<CrewLoginCard[]>('list-login-teachers', { role })
  },

  async teacherLogin(teacherId: string, pin: string): Promise<AuthenticatedProfile> {
    if (isDemoMode) {
      if (pin !== '1234') return Promise.reject(new Error('데모 PIN은 1234입니다.'))
      const card = demoCards.find((item) => item.teacherId === teacherId)
      return teacherId === 'executive-1' ? demoExecutive : { id: teacherId, name: card?.teacherName ?? '예시 교사', role: 'teacher', crewId: card?.crewId, crewName: card?.crewName }
    }
    const result = await invoke<{ accessToken: string; refreshToken: string; profile: AuthenticatedProfile }>('teacher-login', { teacherId, pin })
    const { error } = await supabase.auth.setSession({ access_token: result.accessToken, refresh_token: result.refreshToken })
    if (error) throw error
    localStorage.setItem('crew-login-at', String(Date.now()))
    return result.profile
  },

  async teacherFirstSetup(teacherId: string, phoneLast4: string, pin: string): Promise<AuthenticatedProfile> {
    if (isDemoMode) {
      if (phoneLast4 !== '0000') return Promise.reject(new Error('미리보기 본인 확인 번호는 0000입니다.'))
      return teacherId === 'executive-1' ? demoExecutive : { id: teacherId, name: '김은혜', role: 'teacher', crewId: 'crew-2', crewName: '은혜 크루' }
    }
    const result = await invoke<{ accessToken: string; refreshToken: string; profile: AuthenticatedProfile }>('teacher-first-setup', { teacherId, phoneLast4, pin })
    const { error } = await supabase.auth.setSession({ access_token: result.accessToken, refresh_token: result.refreshToken })
    if (error) throw error
    localStorage.setItem('crew-login-at', String(Date.now()))
    return result.profile
  },

  async executiveDemoLogin(): Promise<AuthenticatedProfile> {
    if (!isDemoMode) throw new Error('임원 계정을 선택한 뒤 PIN을 입력해주세요.')
    return demoExecutive
  },

  async profile(): Promise<AuthenticatedProfile | null> {
    if (isDemoMode) return null
    const { data: sessionData } = await supabase.auth.getSession()
    const loginAt = Number(localStorage.getItem('crew-login-at') ?? 0)
    if (sessionData.session && loginAt && Date.now() - loginAt > 30 * 24 * 60 * 60 * 1000) {
      await supabase.auth.signOut()
      return null
    }
    return sessionData.session ? invoke<AuthenticatedProfile>('get-profile') : null
  },

  async logout(): Promise<void> {
    if (isDemoMode) return
    sessionStorage.removeItem('assistant-token')
    localStorage.removeItem('crew-login-at')
    await supabase.auth.signOut({ scope: 'local' })
  },

  async changePin(currentPin: string, newPin: string): Promise<void> {
    if (isDemoMode) return
    await invoke('teacher-change-pin', { currentPin, newPin })
  },

  async pushConfig(): Promise<PushConfig> {
    if (isDemoMode) return { publicKey: 'demo', subscribed: false }
    return invoke<PushConfig>('push-config')
  },

  async savePushSubscription(subscription: PushSubscription): Promise<void> {
    if (isDemoMode) return
    const json = subscription.toJSON()
    await invoke('push-subscribe', {
      endpoint: subscription.endpoint,
      p256dh: json.keys?.p256dh,
      auth: json.keys?.auth,
      userAgent: navigator.userAgent,
    })
  },

  async removePushSubscription(endpoint: string): Promise<void> {
    if (isDemoMode) return
    await invoke('push-unsubscribe', { endpoint })
  },

  async assistantInvite(crewId: string): Promise<{ code: string; expiresAt: string }> {
    if (isDemoMode) return { code: 'EXAMPLE-DEMO', expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() }
    return invoke('assistant-invite', { crewId })
  },

  async assistantStart(inviteCode: string, crewName: string, name: string): Promise<AttendanceSnapshot> {
    if (isDemoMode) {
      if (crewName.replace(/\s/g, '') !== '햇살크루') throw new Error('연습용 크루 이름은 햇살 크루입니다.')
      return demoSnapshot(name, 'assistant')
    }
    const snapshot = await invoke<AttendanceSnapshot & { token: string }>('assistant-start', { inviteCode, crewName, name })
    sessionStorage.setItem('assistant-token', snapshot.token)
    return snapshot
  },

  async correctAssistantName(name: string): Promise<AttendanceSnapshot> {
    if (isDemoMode) return demoSnapshot(name, 'assistant')
    return invoke<AttendanceSnapshot>('assistant-correct-name', { token: sessionStorage.getItem('assistant-token'), name })
  },

  async attendance(crewId: string, date: string): Promise<AttendanceSnapshot> {
    if (isDemoMode) return { ...demoSnapshot(), crewId, attendanceDate: date }
    return invoke<AttendanceSnapshot>('get-attendance', { crewId, date })
  },

  async mark(sessionId: string, membershipId: string, status: AttendanceStatus, assistant = false): Promise<void> {
    if (isDemoMode) return
    await invoke(assistant ? 'assistant-mark-attendance' : 'mark-attendance', {
      sessionId,
      membershipId,
      status,
      token: assistant ? sessionStorage.getItem('assistant-token') : undefined,
    })
  },

  // 저장하지 못한 학생의 membershipId를 돌려준다.
  async markMany(sessionId: string, membershipIds: string[], status: AttendanceStatus, assistant = false): Promise<string[]> {
    if (isDemoMode) return []
    const failed: string[] = []
    for (let index = 0; index < membershipIds.length; index += 100) {
      const part = membershipIds.slice(index, index + 100)
      try {
        const { saved } = await invoke<{ saved: string[] }>(assistant ? 'assistant-mark-attendance-bulk' : 'mark-attendance-bulk', {
          sessionId, membershipIds: part, status, token: assistant ? sessionStorage.getItem('assistant-token') : undefined,
        })
        failed.push(...part.filter((id) => !saved.includes(id)))
      } catch (reason) {
        // 일괄 저장을 모르는 이전 서버에는 한 명씩 보낸다.
        if (!(reason instanceof Error && reason.message === UNSUPPORTED_ACTION)) { failed.push(...part); continue }
        const results = await Promise.allSettled(part.map((id) => api.mark(sessionId, id, status, assistant)))
        failed.push(...part.filter((_id, position) => results[position].status === 'rejected'))
      }
    }
    return failed
  },

  async updateAttendanceDetails(sessionId: string, membershipId: string, details: { absenceReason: string; contactStatus: ContactStatus; specialNote?: string; customResponses: Record<string, string> }, assistant = false): Promise<AttendanceSnapshot> {
    if (isDemoMode) {
      const snapshot = demoSnapshot()
      return { ...snapshot, members: snapshot.members.map((member) => member.membershipId === membershipId ? { ...member, ...details } : member) }
    }
    return invoke<AttendanceSnapshot>(assistant ? 'assistant-update-attendance-details' : 'update-attendance-details', {
      sessionId, membershipId, ...details, token: assistant ? sessionStorage.getItem('assistant-token') : undefined,
    })
  },

  async addStudent(crewId: string, name: string, details: StudentRegistry, requestId: string): Promise<void> {
    if (!isDemoMode) await invoke('add-student', { crewId, name, details, requestId })
  },

  async studentRegistry(membershipId: string): Promise<StudentRegistry> {
    if (isDemoMode) return { newcomer: true, grade: '중1', school: '예시중학교', birthDate: '', phone: '', guardian: '', guardianPhone: '' }
    return invoke('get-student-registry', { membershipId })
  },

  async saveStudentRegistry(membershipId: string, details: StudentRegistry): Promise<void> {
    if (!isDemoMode) await invoke('save-student-registry', { membershipId, details })
  },

  async registryRows(): Promise<StudentRegistryRow[]> {
    if (isDemoMode) return [{ name: '예시 학생', crewName: '햇살 크루', year: new Date().getFullYear(),
      newcomer: true, grade: '중1', school: '예시중학교', birthDate: '', phone: '', guardian: '', guardianPhone: '' }]
    return invoke('admin-registry-export')
  },

  async annualRosterPreview(input: AnnualRosterInput): Promise<AnnualRosterPreview> {
    if (isDemoMode) return { year: input.year, revision: 'demo', importKey: 'demo',
      staff: input.staff.map((teacher, index) => ({ name: teacher.name, role: teacher.role, change: index ? '신규' : '유지' })),
      retiringStaff: ['예시 이임교사'], closingCrews: [{ name: '작년 햇살 크루', teacherName: '예시 이임교사', year: input.year - 1 }],
      outgoingStudents: ['작년 예시 학생'],
      crews: input.crews.map((crew) => ({ ...crew, students: crew.students.map((name) => ({ name, currentCrews: [] })) })),
      students: input.crews.reduce((count, crew) => count + crew.students.length, 0),
    }
    return invoke('admin-roster-preview', { ...input })
  },

  async annualRosterApply(input: AnnualRosterInput, preview: AnnualRosterPreview): Promise<AnnualRosterResult> {
    if (isDemoMode) return { year: input.year, staff: preview.staff.length, crews: preview.crews.length,
      students: preview.students, archivedCrews: preview.closingCrews.length, alreadyApplied: false }
    return invoke('admin-roster-apply', { ...input, revision: preview.revision, importKey: preview.importKey })
  },

  async setMembershipStatus(membershipId: string, status: MembershipStatus): Promise<void> {
    if (!isDemoMode) await invoke('set-membership-status', { membershipId, status })
  },

  async dashboard(filters: Record<string, string>): Promise<{ summary: DashboardSummary; rows: AttendanceExportRow[] }> {
    return isDemoMode ? { summary: demoSummary, rows: demoRows } : invoke('dashboard', filters)
  },

  async attendanceEvents(filters: Record<string, string>): Promise<AttendanceEventRow[]> {
    return isDemoMode ? demoEvents : invoke<AttendanceEventRow[]>('attendance-events', filters)
  },

  async reminderStatus(date: string): Promise<AttendanceReminderCrew[]> {
    if (isDemoMode) return [{ crewId: 'crew-1', crewName: '햇살 크루', teacherId: 'teacher-1', teacherName: '박지훈', attendanceDate: date, checked: 0, total: 8, status: 'not_started', notificationDevices: 1 }]
    return invoke<AttendanceReminderCrew[]>('admin-reminder-status', { date })
  },

  async sendAttendanceReminder(crewId: string, date: string): Promise<ReminderSendResult> {
    if (isDemoMode) return { sent: 1, failed: 0, message: '박지훈 선생님의 휴대폰 1대에 알림을 보냈습니다.' }
    return invoke<ReminderSendResult>('admin-send-attendance-reminder', { crewId, date })
  },

  async adminWorkspace(): Promise<AdminWorkspaceData> {
    if (isDemoMode) return {
      announcements: demoSnapshot().announcements,
      customFields: demoSnapshot().customFields,
      feedback: [{ id: 'feedback-1', actorName: '김은혜', actorRole: 'teacher', category: '개선 의견', message: '학생 검색 기능이 있으면 좋겠습니다.', page: '출석체크', status: 'new', createdAt: new Date().toISOString() }],
      crews: [{ id: 'crew-1', name: '햇살 크루', operatingYear: new Date().getFullYear(), active: true, teacherId: 'teacher-1', teacherName: '박지훈' }],
      users: [{ id: 'teacher-1', name: '박지훈', role: 'teacher', active: true }, { id: 'executive-1', name: '임원 관리자', role: 'executive', active: true }],
      memberships: demoSnapshot().members.map((member) => ({ id: member.membershipId, studentId: member.studentId, studentName: member.name, crewId: 'crew-1', crewName: '햇살 크루', status: member.membershipStatus })),
    }
    return invoke('admin-workspace')
  },

  async submitFeedback(payload: { actorName: string; actorRole: string; category: string; message: string; page: string }): Promise<void> {
    if (!isDemoMode) await invoke('submit-feedback', { ...payload, token: sessionStorage.getItem('assistant-token') })
  },

  async adminAction(action: string, payload: Record<string, unknown>): Promise<void> {
    if (!isDemoMode) await invoke(action, payload)
  },
}
