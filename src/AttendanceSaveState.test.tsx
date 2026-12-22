import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AttendancePage } from './App'
import { api } from './lib/api'
import { ThemeProvider } from './Theme'
import type { AttendanceSnapshot, AuthenticatedProfile } from './types'

vi.mock('./lib/api', () => ({ isDemoMode: false, api: { attendance: vi.fn(), mark: vi.fn(), markMany: vi.fn(), pushStatus: vi.fn(async () => ({ publicKey: '', subscribed: false })) } }))

const snapshot = (date: string): AttendanceSnapshot => ({
  sessionId: `session-${date}`, crewId: 'crew', crewName: '예시 크루', attendanceDate: date,
  actor: { type: 'teacher', name: '예시 교사' } as AttendanceSnapshot['actor'], announcements: [], customFields: [],
  members: [{ membershipId: 'm1', studentId: 's1', name: '예시 학생', membershipStatus: 'active', attendanceStatus: 'unchecked', sortOrder: 0 }],
})
const profile: AuthenticatedProfile = { id: 't', name: '예시 교사', role: 'teacher', crewId: 'crew' }

async function open() {
  render(<ThemeProvider><AttendancePage profile={profile} initialSnapshot={null} assistantMode={false} online onLogout={() => {}} updateNotice={null} /></ThemeProvider>)
  await act(async () => {})
}
const present = () => screen.getByRole('button', { name: '출석' })
async function changeDate(value: string) {
  await act(async () => { fireEvent.change(screen.getByLabelText('출석 날짜'), { target: { value } }) })
}

describe('날짜별 저장 표시', () => {
  afterEach(cleanup)
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    vi.mocked(api.attendance).mockReset().mockImplementation(async (_crew, date) => snapshot(date))
    vi.mocked(api.mark).mockReset().mockResolvedValue(undefined)
  })

  it.each([['저장됨', false], ['저장 실패', true]])('날짜를 바꾸면 이전 날짜의 %s 표시가 남지 않는다', async (label, fails) => {
    if (fails) vi.mocked(api.mark).mockRejectedValue(new Error('연결 실패'))
    await open()
    await act(async () => { fireEvent.click(present()) })
    expect(screen.getByText(label)).toBeInTheDocument()
    await changeDate('2026-12-06')
    expect(screen.queryByText(label)).not.toBeInTheDocument()
  })

  it('이전 날짜의 저장이 늦게 끝나도 새 날짜에는 표시하지 않고 누를 수 있다', async () => {
    let finish = () => {}
    vi.mocked(api.mark).mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    await open()
    await act(async () => { fireEvent.click(present()) })
    await changeDate('2026-12-06')
    expect(screen.queryByText('저장 중…')).not.toBeInTheDocument()
    expect(present()).toBeEnabled()
    await act(async () => { finish() })
    expect(screen.queryByText('저장됨')).not.toBeInTheDocument()
  })

  it('이전 날짜의 저장이 늦게 실패해도 새 날짜의 출석을 되돌리지 않는다', async () => {
    let fail = () => {}
    vi.mocked(api.mark).mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { fail = () => reject(new Error('연결 실패')) }))
    await open()
    await act(async () => { fireEvent.click(present()) })
    await changeDate('2026-12-06')
    await act(async () => { fireEvent.click(present()) })
    expect(present()).toHaveAttribute('aria-pressed', 'true')
    await act(async () => { fail() })
    expect(present()).toHaveAttribute('aria-pressed', 'true')
  })

  it('새 날짜 명단이 오기 전에는 이전 날짜 명단에 체크할 수 없다', async () => {
    await open()
    let arrive = () => {}
    vi.mocked(api.attendance).mockImplementationOnce((_crew, date) => new Promise((resolve) => { arrive = () => resolve(snapshot(date)) }))
    await changeDate('2026-12-06')
    expect(present()).toBeDisabled()
    expect(screen.getByRole('button', { name: /모두 결석 처리/ })).toBeDisabled()
    await act(async () => { arrive() })
    expect(present()).toBeEnabled()
  })

  it.each([['담당교사', false], ['임시교사', true]])('%s의 일괄 결석이 일부 실패하면 그 학생만 미체크로 돌리고 알린다', async (_label, assistant) => {
    window.confirm = vi.fn(() => true)
    const one = snapshot('2026-12-06')
    const two = { ...one, members: [one.members[0], { ...one.members[0], membershipId: 'm2', studentId: 's2', name: '둘째 학생', sortOrder: 1 }] }
    const saved = { ...two, members: [{ ...two.members[0], attendanceStatus: 'absent' as const }, two.members[1]] }
    vi.mocked(api.attendance).mockResolvedValue(saved)
    vi.mocked(api.markMany).mockResolvedValue(['m2'])
    render(<ThemeProvider><AttendancePage profile={profile} initialSnapshot={two} assistantMode={assistant} online onLogout={() => {}} updateNotice={null} /></ThemeProvider>)
    await act(async () => {})
    if (!assistant) {
      vi.mocked(api.attendance).mockResolvedValueOnce(two)
      await changeDate('2026-12-13')
      vi.mocked(api.attendance).mockResolvedValueOnce(two)
      await changeDate('2026-12-06')
    }
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /모두 결석 처리/ })) })
    expect(screen.getAllByRole('button', { name: '결석' }).map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
    expect(screen.getByText(/2명 중 1명을 저장하지 못했습니다/)).toBeInTheDocument()
  })
})
