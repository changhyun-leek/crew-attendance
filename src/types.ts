export type Role = 'teacher' | 'executive' | 'assistant'
export type AttendanceStatus = 'unchecked' | 'present' | 'absent'
export type MembershipStatus = 'active' | 'long_absence' | 'left'
export type ContactStatus = 'not_contacted' | 'no_answer' | 'contacted' | 'other'
export type FeedbackStatus = 'new' | 'reviewing' | 'done'

export interface CrewLoginCard {
  teacherId: string
  teacherName: string
  crewId: string
  crewName: string
  role?: 'teacher' | 'executive'
  needsSetup?: boolean
}

export interface Actor {
  type: Role | 'legacy_import'
  name: string
}

export interface AttendanceMember {
  membershipId: string
  studentId: string
  name: string
  membershipStatus: MembershipStatus
  attendanceStatus: AttendanceStatus
  sortOrder: number
  actor?: Actor
  updatedAt?: string
  absenceReason?: string
  contactStatus?: ContactStatus
  specialNote?: string
  customResponses?: Record<string, string>
}

export interface Announcement {
  id: string
  title: string
  body: string
  activeFrom: string
  activeUntil: string
  crewId?: string
}

export interface CustomField {
  id: string
  title: string
  description?: string
  fieldType: 'select' | 'text' | 'boolean'
  options: string[]
  required: boolean
  activeFrom: string
  activeUntil: string
  crewId?: string
}

export interface FeedbackItem {
  id: string
  actorName: string
  actorRole: Role
  category: string
  message: string
  page: string
  status: FeedbackStatus
  createdAt: string
}

export interface AdminCrew {
  id: string
  name: string
  operatingYear: number
  active: boolean
  teacherId?: string
  teacherName?: string
}

export interface AdminUser {
  id: string
  name: string
  role: 'teacher' | 'executive'
  active: boolean
}

export interface AdminMembership {
  id: string
  studentId: string
  studentName: string
  crewId: string
  crewName: string
  status: MembershipStatus
}

export interface AdminWorkspaceData {
  announcements: Announcement[]
  customFields: CustomField[]
  feedback: FeedbackItem[]
  crews: AdminCrew[]
  users: AdminUser[]
  memberships: AdminMembership[]
}

export interface AttendanceSnapshot {
  sessionId: string
  crewId: string
  crewName: string
  attendanceDate: string
  actor: Actor
  members: AttendanceMember[]
  announcements: Announcement[]
  customFields: CustomField[]
}

export interface AuthenticatedProfile {
  id: string
  name: string
  role: 'teacher' | 'executive'
  crewId?: string
  crewName?: string
}

export interface AttendanceExportRow {
  attendanceDate: string
  crewName: string
  studentName: string
  membershipStatus: MembershipStatus
  attendanceStatus: AttendanceStatus
  actorType: Actor['type']
  actorName: string
  markedAt: string
  updatedAt: string
  absenceReason?: string
  contactStatus?: ContactStatus
  specialNote?: string
  hasImportantNote?: boolean
}

export interface AttendanceEventRow {
  id: string
  attendanceDate: string
  crewName: string
  studentName: string
  eventType: string
  oldStatus?: AttendanceStatus
  newStatus?: AttendanceStatus
  actorType: Actor['type']
  actorName: string
  createdAt: string
}

export interface DashboardSummary {
  totalCrews: number
  totalStudents: number
  present: number
  absent: number
  unchecked: number
  attendanceRate: number
}

export interface AttendanceReminderCrew {
  crewId: string
  crewName: string
  teacherId?: string
  teacherName?: string
  attendanceDate: string
  checked: number
  total: number
  status: 'not_started' | 'in_progress' | 'completed'
  notificationDevices: number
  lastReminderAt?: string
}

export interface PushConfig {
  publicKey: string
  subscribed: boolean
}

export interface ReminderSendResult {
  sent: number
  failed: number
  message: string
}
export interface StudentRegistry {
  newcomer: boolean
  grade: string
  school: string
  birthDate: string
  phone: string
  guardian: string
  guardianPhone: string
}

export interface StudentRegistryRow extends StudentRegistry {
  name: string
  crewName: string
  year: number
}

export interface AnnualTeacher {
  name: string
  role: 'teacher' | 'executive'
  phoneLast4: string
}

export interface AnnualCrew {
  name: string
  teacherName: string
  students: string[]
}

export interface AnnualRosterInput {
  year: number
  staff: AnnualTeacher[]
  crews: AnnualCrew[]
}

export interface AnnualRosterPreview {
  year: number
  revision: string
  importKey: string
  staff: Array<{ name: string; role: AnnualTeacher['role']; change: string }>
  retiringStaff: string[]
  closingCrews: Array<{ name: string; teacherName: string; year: number }>
  outgoingStudents: string[]
  crews: Array<{ name: string; teacherName: string; students: Array<{ name: string; currentCrews: string[] }> }>
  students: number
}

export interface AnnualRosterResult {
  year: number
  staff: number
  crews: number
  students: number
  archivedCrews: number
  alreadyApplied: boolean
}
