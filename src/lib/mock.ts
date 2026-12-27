import type { AttendanceEventRow, AttendanceExportRow, AttendanceSnapshot, AuthenticatedProfile, CrewLoginCard, DashboardSummary, RosterState } from '../types'
import { thisWeekSunday } from './date'

export const demoCards: CrewLoginCard[] = [
  { teacherId: 'teacher-1', teacherName: '박지훈', crewId: 'crew-1', crewName: '햇살 크루', role: 'teacher' },
  { teacherId: 'teacher-2', teacherName: '김은혜', crewId: 'crew-2', crewName: '은혜 크루', role: 'teacher', needsSetup: true },
  { teacherId: 'teacher-3', teacherName: '정가람', crewId: 'crew-3', crewName: '지훈 크루', role: 'teacher' },
  { teacherId: 'executive-1', teacherName: '임원 관리자', crewId: '', crewName: '전체 관리', role: 'executive' },
]

const demoNames = ['김하늘', '박사랑', '이소망', '최지혜', '정은찬', '한시온']

export function demoSnapshot(actorName = '박지훈', actorType: 'teacher' | 'assistant' = 'teacher'): AttendanceSnapshot {
  return {
    sessionId: 'demo-session',
    crewId: 'crew-1',
    crewName: '햇살 크루',
    attendanceDate: thisWeekSunday(),
    actor: { type: actorType, name: actorName },
    members: demoNames.map((name, index) => ({
      membershipId: `membership-${index}`,
      studentId: `student-${index}`,
      name,
      membershipStatus: index === 5 ? 'long_absence' : 'active',
      attendanceStatus: index < 2 ? 'present' : index === 2 ? 'absent' : 'unchecked',
      sortOrder: index,
      actor: index < 3 ? { type: 'teacher', name: '박지훈' } : undefined,
      updatedAt: index < 3 ? new Date().toISOString() : undefined,
      absenceReason: index === 2 ? '감기 증상으로 가정에서 쉬는 중' : '',
      contactStatus: index === 2 ? 'contacted' : 'not_contacted',
      specialNote: index === 1 ? '장학금 신청 관련 서류 확인 필요' : '',
      customResponses: (index === 0 ? { 'field-retreat': '신청' } : {}) as Record<string, string>,
    })),
    announcements: [{ id: 'notice-1', title: '이번 주 확인사항', body: '수련회 참석 여부를 학생별로 입력해주세요.', activeFrom: thisWeekSunday(), activeUntil: '2026-12-31' }],
    customFields: [{ id: 'field-retreat', title: '수련회 참석', description: '학생과 확인 후 선택해주세요.', fieldType: 'select', options: ['신청', '미신청', '고려중'], required: true, activeFrom: thisWeekSunday(), activeUntil: '2026-12-31' }],
  }
}

export const demoExecutive: AuthenticatedProfile = { id: 'executive-1', name: '임원 관리자', role: 'executive' }

const changhyunRows: AttendanceExportRow[] = demoNames.slice(0, 5).map((name, index) => ({
  attendanceDate: thisWeekSunday(),
  crewName: '햇살 크루',
  studentName: name,
  membershipStatus: 'active',
  attendanceStatus: index < 3 ? 'present' : index === 3 ? 'absent' : 'unchecked',
  actorType: 'teacher',
  actorName: '박지훈',
  markedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  absenceReason: index === 3 ? '가족 일정' : '',
  contactStatus: index === 3 ? 'contacted' : 'not_contacted',
  specialNote: index === 1 ? '장학금 신청 서류 확인 필요' : '',
  hasImportantNote: index === 1 || index === 3,
}))

const graceRows: AttendanceExportRow[] = ['강유준', '김하람', '신일결'].map((name, index) => ({
  attendanceDate: thisWeekSunday(),
  crewName: '은혜 크루',
  studentName: name,
  membershipStatus: 'active',
  attendanceStatus: index < 2 ? 'present' : 'absent',
  actorType: 'teacher',
  actorName: '김은혜',
  markedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  absenceReason: index === 2 ? '가족 일정' : '',
  contactStatus: index === 2 ? 'contacted' : 'not_contacted',
  specialNote: '',
  hasImportantNote: index === 2,
}))

export const demoRows: AttendanceExportRow[] = [...changhyunRows, ...graceRows]

const demoPresent = demoRows.filter((row) => row.attendanceStatus === 'present').length
const demoAbsent = demoRows.filter((row) => row.attendanceStatus === 'absent').length
const demoUnchecked = demoRows.filter((row) => row.attendanceStatus === 'unchecked').length

export const demoSummary: DashboardSummary = {
  totalCrews: new Set(demoRows.map((row) => row.crewName)).size,
  totalStudents: new Set(demoRows.map((row) => `${row.crewName}:${row.studentName}`)).size,
  present: demoPresent,
  absent: demoAbsent,
  unchecked: demoUnchecked,
  attendanceRate: Math.round(demoPresent / (demoPresent + demoAbsent) * 1000) / 10,
}

export const demoEvents: AttendanceEventRow[] = demoRows.slice(0, 6).map((row, index) => ({
  id: `event-${index}`,
  attendanceDate: row.attendanceDate,
  crewName: row.crewName,
  studentName: row.studentName,
  eventType: row.attendanceStatus === 'unchecked' ? 'unmark' : 'mark',
  oldStatus: 'unchecked',
  newStatus: row.attendanceStatus,
  actorType: row.actorType,
  actorName: row.actorName,
  createdAt: row.updatedAt,
}))

export function demoRosterState(): RosterState {
  return {
    revision: 'demo',
    staff: [{ id: 'executive-1', name: '임원 관리자', role: 'executive', active: true }, ...demoCards.filter((card) => card.role === 'teacher')
      .map((card) => ({ id: card.teacherId, name: card.teacherName, role: 'teacher' as const, active: true }))],
    crews: demoCards.filter((card) => card.crewId).map((card) => ({ id: card.crewId, name: card.crewName, year: new Date().getFullYear(), active: true })),
    assignments: demoCards.filter((card) => card.crewId).map((card) => ({ crewId: card.crewId, profileId: card.teacherId, primary: true })),
    students: demoNames.map((name, index) => ({ id: `membership-${index}`, studentId: `student-${index}`, crewId: 'crew-1', name, status: 'active' })),
  }
}
