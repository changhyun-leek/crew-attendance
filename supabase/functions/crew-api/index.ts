import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.57.4'
// @ts-types="npm:@types/web-push@3.6.4"
import webpush from 'npm:web-push@3.6.7'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const PUBLISHABLE_KEY = Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY')!
const SECRET_KEY = Deno.env.get('SUPABASE_SECRET_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const PIN_PEPPER = Deno.env.get('PIN_PEPPER') ?? ''
const ACTIVATION_PEPPER = Deno.env.get('ACTIVATION_PEPPER') ?? ''
const BOOTSTRAP_ADMIN_CODE = Deno.env.get('BOOTSTRAP_ADMIN_CODE') ?? ''
const MASTER_PIN = Deno.env.get('MASTER_PIN') ?? ''
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY') ?? ''
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@saebyeokiseul.invalid'
const ALLOWED_ORIGINS = new Set([
  'https://changhyun-leek.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
])

const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } })

type Json = Record<string, unknown>
type Profile = { id: string; auth_user_id: string; display_name: string; role: 'teacher' | 'executive'; active: boolean }

function cors(origin: string | null) {
  const allowed = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://changhyun-leek.github.io'
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
  }
}

function reply(req: Request, data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors(req.headers.get('origin')) })
}

function fail(req: Request, message: string, status = 400) { return reply(req, { error: message }, status) }

function isPin(pin: unknown): pin is string { return typeof pin === 'string' && /^\d{4,6}$/.test(pin) }
function firstRelation<T>(value: T | T[] | null | undefined): T | undefined {
  return Array.isArray(value) ? value[0] : value ?? undefined
}
function cleanName(name: unknown): string {
  if (typeof name !== 'string') return ''
  return name.trim().replace(/\s+/g, ' ').slice(0, 30)
}

async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function derivePassword(profileId: string, pin: string): Promise<string> {
  if (!PIN_PEPPER) throw new Error('PIN_PEPPER가 설정되지 않았습니다.')
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(PIN_PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${profileId}:${pin}`))
  const hex = Array.from(new Uint8Array(signed)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `Crew!${hex}`
}

async function hmacHex(secret: string, value: string): Promise<string> {
  if (!secret) throw new Error('최초 사용자 확인 서버 설정이 완료되지 않았습니다.')
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))
  return Array.from(new Uint8Array(signed)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function activationHash(profileId: string, phoneLast4: string): Promise<string> {
  return hmacHex(ACTIVATION_PEPPER, `${profileId}:${phoneLast4}`)
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  return difference === 0
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function kstDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

function kstThisWeekSunday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const date = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day), 12))
  date.setUTCDate(date.getUTCDate() + ((7 - date.getUTCDay()) % 7))
  return date.toISOString().slice(0, 10)
}

async function currentProfile(req: Request): Promise<Profile> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) throw new Error('로그인이 필요합니다.')
  const { data: userData, error: userError } = await admin.auth.getUser(token)
  if (userError || !userData.user) throw new Error('로그인이 만료되었습니다.')
  const { data, error } = await admin.from('profiles').select('id,auth_user_id,display_name,role,active').eq('auth_user_id', userData.user.id).eq('active', true).single()
  if (error || !data) throw new Error('사용자 권한을 찾을 수 없습니다.')
  return data as Profile
}

async function requireExecutive(req: Request): Promise<Profile> {
  const profile = await currentProfile(req)
  if (profile.role !== 'executive') throw new Error('임원 권한이 필요합니다.')
  return profile
}

async function activeAssignment(profileId: string, crewId?: string) {
  let query = admin.from('crew_assignments').select('id,crew_id,profile_id,crews!inner(id,name,active)').eq('profile_id', profileId).is('ends_on', null).eq('crews.active', true)
  if (crewId) query = query.eq('crew_id', crewId)
  const { data, error } = await query.limit(1).maybeSingle()
  if (error) throw error
  return data
}

async function assertCrewAccess(profile: Profile, crewId: string) {
  if (profile.role === 'executive') return
  if (!await activeAssignment(profile.id, crewId)) throw new Error('이 크루에 접근할 수 없습니다.')
}

async function buildAttendance(sessionId: string, actor: { type: string; name: string }, token?: string) {
  const { data: session, error: sessionError } = await admin.from('attendance_sessions').select('id,crew_id,attendance_date,crews(name)').eq('id', sessionId).single()
  if (sessionError) throw sessionError
  const { data: records, error } = await admin.from('attendance_records').select(`
    id,status,membership_id,updated_at,actor_type,absence_reason,contact_status,
    crew_memberships!inner(id,status,sort_order,students!inner(id,display_name,special_note)),
    profiles(display_name),assistant_sessions(display_name)
  `).eq('session_id', sessionId)
  if (error) throw error
  const membershipIds = (records ?? []).map((record: any) => record.membership_id)
  const date = session.attendance_date
  const { data: announcements } = await admin.from('announcements').select('id,title,body,crew_id,active_from,active_until').eq('active', true).lte('active_from', date).gte('active_until', date).or(`crew_id.is.null,crew_id.eq.${session.crew_id}`).order('created_at', { ascending: false })
  const { data: fields } = await admin.from('custom_fields').select('id,title,description,field_type,options,required,crew_id,active_from,active_until').eq('active', true).lte('active_from', date).gte('active_until', date).or(`crew_id.is.null,crew_id.eq.${session.crew_id}`).order('created_at')
  const fieldIds = (fields ?? []).map((field: any) => field.id)
  let responses: any[] = []
  if (fieldIds.length && membershipIds.length) {
    const { data: responseRows, error: responseError } = await admin.from('custom_field_responses').select('field_id,membership_id,value_text').in('field_id', fieldIds).in('membership_id', membershipIds)
    if (responseError) throw responseError
    responses = responseRows ?? []
  }
  const responseMap = new Map<string, Record<string, string>>()
  for (const response of responses) responseMap.set(response.membership_id, { ...(responseMap.get(response.membership_id) ?? {}), [response.field_id]: response.value_text })
  const members = (records ?? []).map((record: any) => ({
    membershipId: record.membership_id,
    studentId: record.crew_memberships.students.id,
    name: record.crew_memberships.students.display_name,
    membershipStatus: record.crew_memberships.status,
    attendanceStatus: record.status,
    sortOrder: record.crew_memberships.sort_order,
    actor: record.actor_type ? {
      type: record.actor_type,
      name: record.profiles?.display_name ?? record.assistant_sessions?.display_name ?? (record.actor_type === 'legacy_import' ? '기존 시스템 이관' : ''),
    } : undefined,
    updatedAt: record.updated_at,
    absenceReason: record.absence_reason ?? '',
    contactStatus: record.contact_status ?? 'not_contacted',
    specialNote: record.crew_memberships.students.special_note ?? '',
    customResponses: responseMap.get(record.membership_id) ?? {},
  })).sort((a: any, b: any) => a.sortOrder - b.sortOrder)
  return {
    sessionId: session.id,
    crewId: session.crew_id,
    crewName: (session.crews as any).name,
    attendanceDate: session.attendance_date,
    actor,
    members,
    announcements: (announcements ?? []).map((item: any) => ({ id: item.id, title: item.title, body: item.body, crewId: item.crew_id ?? undefined, activeFrom: item.active_from, activeUntil: item.active_until })),
    customFields: (fields ?? []).map((item: any) => ({ id: item.id, title: item.title, description: item.description, fieldType: item.field_type, options: Array.isArray(item.options) ? item.options : [], required: item.required, crewId: item.crew_id ?? undefined, activeFrom: item.active_from, activeUntil: item.active_until })),
    ...(token ? { token } : {}),
  }
}

async function markRecord(options: {
  sessionId: string
  membershipId: string
  status: 'unchecked' | 'present' | 'absent'
  actorType: 'teacher' | 'executive' | 'assistant'
  actorName: string
  actorProfileId?: string
  assistantSessionId?: string
}) {
  const { data: record, error: recordError } = await admin.from('attendance_records').select('id,status,membership_id').eq('session_id', options.sessionId).eq('membership_id', options.membershipId).single()
  if (recordError) throw recordError
  const now = new Date().toISOString()
  const { error } = await admin.from('attendance_records').update({
    status: options.status,
    actor_type: options.actorType,
    actor_profile_id: options.actorProfileId ?? null,
    assistant_session_id: options.assistantSessionId ?? null,
    marked_at: options.status === 'unchecked' ? null : now,
    updated_at: now,
  }).eq('id', record.id)
  if (error) throw error
  await admin.from('attendance_events').insert({
    session_id: options.sessionId,
    record_id: record.id,
    membership_id: record.membership_id,
    event_type: options.status === 'unchecked' ? 'unmark' : 'mark',
    old_status: record.status,
    new_status: options.status,
    actor_type: options.actorType,
    actor_profile_id: options.actorProfileId ?? null,
    assistant_session_id: options.assistantSessionId ?? null,
    actor_name_snapshot: options.actorName,
  })
}

// 여러 학생을 한 번에 저장한다. 저장된 학생만 saved로 돌려주고, 화면은 나머지를 실패로 다룬다.
async function markRecords(options: Omit<Parameters<typeof markRecord>[0], 'membershipId'> & { membershipIds: string[] }) {
  const { data: records, error: recordError } = await admin.from('attendance_records').select('id,status,membership_id').eq('session_id', options.sessionId).in('membership_id', options.membershipIds)
  if (recordError) throw recordError
  if (!records?.length) return { saved: [] }
  const now = new Date().toISOString()
  const { data: updated, error } = await admin.from('attendance_records').update({
    status: options.status,
    actor_type: options.actorType,
    actor_profile_id: options.actorProfileId ?? null,
    assistant_session_id: options.assistantSessionId ?? null,
    marked_at: options.status === 'unchecked' ? null : now,
    updated_at: now,
  }).in('id', records.map((record: any) => record.id)).select('id,membership_id')
  if (error) throw error
  const oldStatus = new Map(records.map((record: any) => [record.id, record.status]))
  const { error: eventError } = await admin.from('attendance_events').insert((updated ?? []).map((record: any) => ({
    session_id: options.sessionId,
    record_id: record.id,
    membership_id: record.membership_id,
    event_type: options.status === 'unchecked' ? 'unmark' : 'mark',
    old_status: oldStatus.get(record.id),
    new_status: options.status,
    actor_type: options.actorType,
    actor_profile_id: options.actorProfileId ?? null,
    assistant_session_id: options.assistantSessionId ?? null,
    actor_name_snapshot: options.actorName,
  })))
  // 출석은 이미 저장됐으므로 이력 실패를 저장 실패로 알리지 않는다.
  if (eventError) console.error('crew-api bulk attendance event error', eventError.code)
  return { saved: (updated ?? []).map((record: any) => record.membership_id) }
}

function bulkMembershipIds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 100 || !value.every((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id))) throw new Error('출석 대상이 올바르지 않습니다.')
  return [...new Set(value as string[])]
}

async function assistantFromToken(token: unknown) {
  if (typeof token !== 'string' || !/^v2\.[0-9a-f]{64}$/.test(token)) throw new Error('보조교사 초대코드로 다시 접속해주세요.')
  const hash = await sha256(token)
  const { data, error } = await admin.from('assistant_sessions').select('*').eq('token_hash', hash).eq('active', true).gt('expires_at', new Date().toISOString()).single()
  if (error || !data) throw new Error('보조교사 세션이 만료되었습니다.')
  return data
}

async function findLoginCards(name: unknown, role: unknown) {
  if (typeof name !== 'string' || name.trim().length < 2 || name.length > 40) return []
  return (await listLoginCards(role)).filter((card) => card.teacherName === name.trim())
}

async function listLoginCards(role: unknown) {
  if (role !== 'teacher' && role !== 'executive') return []
  const [profilesResult, assignmentsResult] = await Promise.all([
    admin.from('profiles').select('id,display_name,role').eq('active', true).order('display_name'),
    admin.from('crew_assignments').select('crew_id,profile_id,crews!inner(name,active)').is('ends_on', null).eq('crews.active', true),
  ])
  const error = profilesResult.error ?? assignmentsResult.error
  if (error) throw error
  const assignments = new Map((assignmentsResult.data ?? []).map((row: any) => [row.profile_id, row]))
  return (profilesResult.data ?? []).flatMap((profile) => {
    const common = { teacherId: profile.id, teacherName: profile.display_name, role: profile.role, needsSetup: false }
    if (role === 'executive') return profile.role === 'executive' ? [{ ...common, crewId: '', crewName: '전체 관리' }] : []
    const assignment = assignments.get(profile.id)
    const crew = firstRelation(assignment?.crews as { name: string } | { name: string }[] | undefined)
    // 크루를 맡은 임원은 크루교사 목록에도 나온다.
    if (assignment && crew) return [{ ...common, crewId: assignment.crew_id, crewName: crew.name }]
    return profile.role === 'teacher' ? [{ ...common, crewId: '', crewName: '크루 미배정' }] : []
  })
}

async function profileView(profile: { id: string; display_name: string; role: string }) {
  const assignment: any = await activeAssignment(profile.id)
  return { id: profile.id, name: profile.display_name, role: profile.role, crewId: assignment?.crew_id, crewName: assignment?.crews?.name }
}

// 이름만 선택하면 들어가는 로그인. 본인 확인이 없으므로 앱 주소를 아는 사람은 누구나 들어올 수 있다.
async function teacherEnter(teacherId: unknown) {
  if (typeof teacherId !== 'string' || !/^[0-9a-f-]{36}$/i.test(teacherId)) throw new Error('선생님 이름을 다시 선택해주세요.')
  const { data: profile, error: profileError } = await admin.from('profiles').select('id,auth_user_id,display_name,role').eq('id', teacherId).eq('active', true).maybeSingle()
  if (profileError || !profile) throw new Error('사용할 수 없는 교사 계정입니다.')
  const { data: credential, error: credentialError } = await admin.from('teacher_credentials').select('auth_email,pin_initialized').eq('profile_id', profile.id).maybeSingle()
  if (credentialError) throw new Error('로그인 설정을 확인하지 못했습니다. 다시 시도해주세요.')

  const now = new Date().toISOString()
  const email = credential?.auth_email ?? `crew-${profile.id}@users.saebyeokiseul.invalid`
  if (!profile.auth_user_id) {
    // 명단에만 먼저 올린 교사는 처음 들어올 때 인증 계정을 만든다.
    const { data: account, error: accountError } = await admin.auth.admin.createUser({ email, password: await derivePassword(profile.id, randomToken()), email_confirm: true, user_metadata: { display_name: profile.display_name } })
    if (accountError || !account.user) throw new Error('계정을 준비하지 못했습니다. 잠시 후 다시 시도해주세요.')
    const { data: linked, error: linkError } = await admin.from('profiles').update({ auth_user_id: account.user.id, updated_at: now }).eq('id', profile.id).is('auth_user_id', null).select('id')
    if (linkError || !linked?.length) {
      await admin.auth.admin.deleteUser(account.user.id)
      throw new Error('계정을 준비하지 못했습니다. 다시 시도해주세요.')
    }
  }
  if (!credential?.pin_initialized) {
    const { error } = await admin.from('teacher_credentials').upsert({ profile_id: profile.id, auth_email: email, pin_initialized: true, activation_phone_hash: null, activated_at: now, updated_at: now }, { onConflict: 'profile_id' })
    if (error) throw new Error('계정을 준비하지 못했습니다. 다시 시도해주세요.')
  }

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  const hashedToken = link?.properties?.hashed_token
  if (linkError || !hashedToken) throw new Error('들어가지 못했습니다. 다시 시도해주세요.')
  const authClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: authData, error: authError } = await authClient.auth.verifyOtp({ token_hash: hashedToken, type: 'email' })
  if (authError || !authData.session) throw new Error('들어가지 못했습니다. 다시 시도해주세요.')
  return { accessToken: authData.session.access_token, refreshToken: authData.session.refresh_token, profile: await profileView(profile) }
}

async function teacherLogin(teacherId: unknown, pin: unknown) {
  if (typeof teacherId !== 'string' || !isPin(pin)) throw new Error('교사와 PIN을 확인해주세요.')
  const { data: profile, error: profileError } = await admin.from('profiles').select('*').eq('id', teacherId).eq('active', true).single()
  if (profileError || !profile) throw new Error('사용할 수 없는 교사 계정입니다.')
  const { data: credential, error: credentialError } = await admin.from('teacher_credentials').select('*').eq('profile_id', teacherId).single()
  if (credentialError || !credential) throw new Error('로그인 설정이 완료되지 않았습니다.')
  if (credential.pin_initialized === false) throw new Error('처음 사용 설정에서 본인 PIN을 먼저 정해주세요.')

  const authClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  if (credential.locked_until && new Date(credential.locked_until) > new Date()) throw new Error('PIN을 여러 번 잘못 입력했습니다. 10분 후 다시 시도해주세요.')
  const isMasterKey = MASTER_PIN.length > 0 && constantTimeEqual(pin, MASTER_PIN)
  let session: { access_token: string; refresh_token: string } | null | undefined

  if (isMasterKey) {
    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: credential.auth_email })
    const hashedToken = linkData?.properties?.hashed_token
    if (linkError || !hashedToken) throw new Error('마스터 키 로그인에 실패했습니다.')
    const { data: authData, error: authError } = await authClient.auth.verifyOtp({ token_hash: hashedToken, type: 'email' })
    if (authError || !authData.session) throw new Error('마스터 키 로그인에 실패했습니다.')
    session = authData.session
    await admin.from('account_security_events').insert({ profile_id: profile.id, event_type: 'master_key_login' })
  } else {
    const password = await derivePassword(profile.id, pin)
    const { data: authData, error: authError } = await authClient.auth.signInWithPassword({ email: credential.auth_email, password })
    if (authError || !authData.session) {
      const count = Number(credential.failed_count ?? 0) + 1
      await admin.from('teacher_credentials').update({ failed_count: count >= 5 ? 0 : count, locked_until: count >= 5 ? new Date(Date.now() + 10 * 60_000).toISOString() : null, updated_at: new Date().toISOString() }).eq('profile_id', profile.id)
      throw new Error(count >= 5 ? 'PIN을 5회 잘못 입력해 10분간 잠겼습니다.' : `PIN이 올바르지 않습니다. (${count}/5)`)
    }
    await admin.from('teacher_credentials').update({ failed_count: 0, locked_until: null, updated_at: new Date().toISOString() }).eq('profile_id', profile.id)
    session = authData.session
  }

  const assignment: any = profile.role === 'teacher' ? await activeAssignment(profile.id) : null
  return {
    accessToken: session!.access_token,
    refreshToken: session!.refresh_token,
    profile: { id: profile.id, name: profile.display_name, role: profile.role, crewId: assignment?.crew_id, crewName: assignment?.crews?.name },
  }
}

async function teacherFirstSetup(teacherId: unknown, phoneLast4: unknown, pin: unknown) {
  if (typeof teacherId !== 'string' || typeof phoneLast4 !== 'string' || !/^\d{4}$/.test(phoneLast4) || !isPin(pin)) {
    throw new Error('본인 확인 번호와 새 4~6자리 PIN을 확인해주세요.')
  }
  const { data: profile, error: profileError } = await admin.from('profiles').select('*').eq('id', teacherId).eq('active', true).single()
  if (profileError || !profile) throw new Error('사용할 수 없는 교사 계정입니다.')
  const { data: credential, error: credentialError } = await admin.from('teacher_credentials').select('*').eq('profile_id', teacherId).single()
  if (credentialError || !credential) throw new Error('처음 사용 설정이 준비되지 않았습니다.')
  if (credential.pin_initialized !== false) throw new Error('이미 PIN이 설정되었습니다. 기존 PIN으로 로그인해주세요.')
  if (!credential.activation_phone_hash) throw new Error('본인 확인 정보가 등록되지 않았습니다. 임원에게 확인해주세요.')
  if (credential.activation_locked_until && new Date(credential.activation_locked_until) > new Date()) throw new Error('본인 확인을 여러 번 실패했습니다. 10분 후 다시 시도해주세요.')

  const matches = constantTimeEqual(await activationHash(profile.id, phoneLast4), credential.activation_phone_hash)
  if (!matches) {
    const count = Number(credential.activation_failed_count ?? 0) + 1
    const locked = count >= 5
    await admin.from('teacher_credentials').update({
      activation_failed_count: locked ? 0 : count,
      activation_locked_until: locked ? new Date(Date.now() + 10 * 60_000).toISOString() : null,
      updated_at: new Date().toISOString(),
    }).eq('profile_id', profile.id)
    await admin.from('account_security_events').insert({ profile_id: profile.id, event_type: 'first_pin_setup_failed', metadata: { locked } })
    throw new Error(locked ? '본인 확인을 5회 실패해 10분간 잠겼습니다.' : `휴대폰 번호 끝 4자리가 일치하지 않습니다. (${count}/5)`)
  }

  const { error: updateError } = await admin.auth.admin.updateUserById(profile.auth_user_id, { password: await derivePassword(profile.id, pin) })
  if (updateError) throw updateError
  const now = new Date().toISOString()
  const { error: credentialUpdateError } = await admin.from('teacher_credentials').update({
    pin_initialized: true,
    activation_phone_hash: null,
    activation_failed_count: 0,
    activation_locked_until: null,
    activated_at: now,
    pin_changed_at: now,
    failed_count: 0,
    locked_until: null,
    updated_at: now,
  }).eq('profile_id', profile.id).eq('pin_initialized', false)
  if (credentialUpdateError) throw credentialUpdateError
  await admin.from('account_security_events').insert({ profile_id: profile.id, event_type: 'first_pin_setup_succeeded' })

  const authClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: authData, error: authError } = await authClient.auth.signInWithPassword({ email: credential.auth_email, password: await derivePassword(profile.id, pin) })
  if (authError || !authData.session) throw new Error('PIN은 설정되었지만 자동 로그인에 실패했습니다. 새 PIN으로 다시 로그인해주세요.')
  const assignment: any = profile.role === 'teacher' ? await activeAssignment(profile.id) : null
  return {
    accessToken: authData.session.access_token,
    refreshToken: authData.session.refresh_token,
    profile: { id: profile.id, name: profile.display_name, role: profile.role, crewId: assignment?.crew_id, crewName: assignment?.crews?.name },
  }
}

async function getProfile(req: Request) {
  return profileView(await currentProfile(req))
}

async function getAttendance(req: Request, body: Json) {
  const profile = await currentProfile(req)
  const crewId = String(body.crewId ?? '')
  const date = String(body.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('출석 날짜가 올바르지 않습니다.')
  await assertCrewAccess(profile, crewId)
  const { data: sessionId, error } = await admin.rpc('ensure_attendance_session', { target_crew: crewId, target_date: date })
  if (error) throw error
  return buildAttendance(sessionId, { type: profile.role, name: profile.display_name })
}

const ASSISTANT_INVITE_MS = 30 * 60_000
const invalidAssistantInvite = '유효한 임시 링크가 필요합니다. 담당교사에게 새 링크를 요청해주세요.'

function nextKstMidnight(date: string) {
  return Date.parse(date + 'T00:00:00+09:00') + 24 * 60 * 60_000
}

async function assistantInviteSignature(crewId: string, expires: number, date: string) {
  if (PIN_PEPPER.length < 32) throw new Error('보조교사 초대 기능 설정이 필요합니다.')
  return (await hmacHex(PIN_PEPPER, `crew-assistant-invite:v1:${crewId}:${expires}:${date}`)).slice(0, 24)
}

async function issueAssistantInvite(req: Request, body: Json) {
  const profile = await currentProfile(req)
  const crewId = String(body.crewId ?? '')
  await assertCrewAccess(profile, crewId)
  const { data: crew, error } = await admin.from('crews').select('id').eq('id', crewId).eq('active', true).single()
  if (error || !crew) throw new Error('사용할 수 없는 크루입니다.')
  const date = kstDate()
  const expires = Math.min(Date.now() + ASSISTANT_INVITE_MS, nextKstMidnight(date))
  const signature = await assistantInviteSignature(crew.id, expires, date)
  return { code: `${crew.id}.${expires}.${signature}`, expiresAt: new Date(expires).toISOString() }
}

async function assistantStart(body: Json) {
  const name = cleanName(body.name)
  if (name.length < 2) throw new Error('임시교사 이름을 입력해주세요.')
  const code = typeof body.inviteCode === 'string' ? body.inviteCode.trim().toLowerCase() : ''
  const parts = /^([0-9a-f-]{36})\.(\d{13})\.([0-9a-f]{24})$/.exec(code)
  if (!parts) throw new Error(invalidAssistantInvite)
  const [, crewId, expiry, signature] = parts
  const expires = Number(expiry)
  const now = Date.now()
  if (expires <= now || expires > now + ASSISTANT_INVITE_MS) throw new Error(invalidAssistantInvite)
  const date = kstDate()
  const expected = await assistantInviteSignature(crewId, expires, date)
  if (!constantTimeEqual(signature, expected)) throw new Error(invalidAssistantInvite)
  const { data: crew, error: crewError } = await admin.from('crews').select('id,name').eq('id', crewId).eq('active', true).single()
  if (crewError || !crew) throw new Error('사용할 수 없는 크루입니다.')
  const normalizeCrewName = (value: string) => value.normalize('NFC').replace(/\s+/g, '').toLowerCase()
  const crewName = typeof body.crewName === 'string' ? body.crewName.slice(0, 60) : ''
  if (normalizeCrewName(crewName) !== normalizeCrewName(crew.name)) throw new Error('임시 링크에 지정된 크루 이름과 일치하지 않습니다.')
  const { data: sessionId, error } = await admin.rpc('ensure_attendance_session', { target_crew: crewId, target_date: date })
  if (error) throw error
  const token = 'v2.' + randomToken()
  const { data: assistant, error: assistantError } = await admin.from('assistant_sessions').insert({
    crew_id: crewId,
    attendance_session_id: sessionId,
    display_name: name,
    token_hash: await sha256(token),
    expires_at: new Date(Math.min(Date.now() + 8 * 60 * 60_000, nextKstMidnight(date))).toISOString(),
  }).select('id').single()
  if (assistantError) throw assistantError
  return buildAttendance(sessionId, { type: 'assistant', name }, token)
}

async function correctAssistantName(body: Json) {
  const assistant = await assistantFromToken(body.token)
  const name = cleanName(body.name)
  if (name.length < 2) throw new Error('임시교사 이름을 입력해주세요.')
  const oldName = assistant.display_name
  const { error } = await admin.from('assistant_sessions').update({ display_name: name, corrected_at: new Date().toISOString() }).eq('id', assistant.id)
  if (error) throw error
  await admin.from('attendance_events').insert({
    session_id: assistant.attendance_session_id,
    event_type: 'assistant_name_corrected',
    actor_type: 'assistant',
    assistant_session_id: assistant.id,
    actor_name_snapshot: name,
    metadata: { previous_name: oldName, corrected_name: name },
  })
  return buildAttendance(assistant.attendance_session_id, { type: 'assistant', name })
}

async function markAttendance(req: Request, body: Json) {
  const status = String(body.status)
  if (!['unchecked', 'present', 'absent'].includes(status)) throw new Error('출석 상태가 올바르지 않습니다.')
  const profile = await currentProfile(req)
  const sessionId = String(body.sessionId ?? '')
  const { data: session, error } = await admin.from('attendance_sessions').select('crew_id').eq('id', sessionId).single()
  if (error) throw error
  await assertCrewAccess(profile, session.crew_id)
  await markRecord({ sessionId, membershipId: String(body.membershipId), status: status as any, actorType: profile.role, actorName: profile.display_name, actorProfileId: profile.id })
  return { ok: true }
}

async function assistantMark(body: Json) {
  const status = String(body.status)
  if (!['unchecked', 'present', 'absent'].includes(status)) throw new Error('출석 상태가 올바르지 않습니다.')
  const assistant = await assistantFromToken(body.token)
  if (assistant.attendance_session_id !== body.sessionId) throw new Error('다른 출석일은 변경할 수 없습니다.')
  await markRecord({ sessionId: assistant.attendance_session_id, membershipId: String(body.membershipId), status: status as any, actorType: 'assistant', actorName: assistant.display_name, assistantSessionId: assistant.id })
  return { ok: true }
}

async function markAttendanceBulk(req: Request, body: Json) {
  const status = String(body.status)
  if (!['unchecked', 'present', 'absent'].includes(status)) throw new Error('출석 상태가 올바르지 않습니다.')
  const membershipIds = bulkMembershipIds(body.membershipIds)
  const profile = await currentProfile(req)
  const sessionId = String(body.sessionId ?? '')
  const { data: session, error } = await admin.from('attendance_sessions').select('crew_id').eq('id', sessionId).single()
  if (error) throw error
  await assertCrewAccess(profile, session.crew_id)
  return markRecords({ sessionId, membershipIds, status: status as any, actorType: profile.role, actorName: profile.display_name, actorProfileId: profile.id })
}

async function assistantMarkBulk(body: Json) {
  const status = String(body.status)
  if (!['unchecked', 'present', 'absent'].includes(status)) throw new Error('출석 상태가 올바르지 않습니다.')
  const membershipIds = bulkMembershipIds(body.membershipIds)
  const assistant = await assistantFromToken(body.token)
  if (assistant.attendance_session_id !== body.sessionId) throw new Error('다른 출석일은 변경할 수 없습니다.')
  return markRecords({ sessionId: assistant.attendance_session_id, membershipIds, status: status as any, actorType: 'assistant', actorName: assistant.display_name, assistantSessionId: assistant.id })
}

async function updateAttendanceDetails(req: Request, body: Json, assistantMode = false) {
  const sessionId = String(body.sessionId ?? '')
  const membershipId = String(body.membershipId ?? '')
  const contactStatus = String(body.contactStatus ?? 'not_contacted')
  if (!['not_contacted', 'no_answer', 'contacted', 'other'].includes(contactStatus)) throw new Error('연락 상태가 올바르지 않습니다.')
  const absenceReason = String(body.absenceReason ?? '').trim().slice(0, 500)
  const { data: session, error: sessionError } = await admin.from('attendance_sessions').select('id,crew_id,attendance_date').eq('id', sessionId).single()
  if (sessionError || !session) throw new Error('출석 세션을 찾을 수 없습니다.')
  const { data: membership, error: membershipError } = await admin.from('crew_memberships').select('id,crew_id,student_id').eq('id', membershipId).single()
  if (membershipError || !membership || membership.crew_id !== session.crew_id) throw new Error('이 크루의 학생이 아닙니다.')

  let actorType: 'teacher' | 'executive' | 'assistant'
  let actorName: string
  let actorProfileId: string | undefined
  let assistantSessionId: string | undefined
  if (assistantMode) {
    const assistant = await assistantFromToken(body.token)
    if (assistant.attendance_session_id !== sessionId) throw new Error('다른 출석일은 변경할 수 없습니다.')
    actorType = 'assistant'; actorName = assistant.display_name; assistantSessionId = assistant.id
  } else {
    const profile = await currentProfile(req)
    await assertCrewAccess(profile, session.crew_id)
    actorType = profile.role; actorName = profile.display_name; actorProfileId = profile.id
    if (typeof body.specialNote === 'string') {
      await admin.from('students').update({ special_note: body.specialNote.trim().slice(0, 1000), note_updated_at: new Date().toISOString(), note_updated_by: profile.id, updated_at: new Date().toISOString() }).eq('id', membership.student_id)
    }
  }

  const { data: record, error: recordError } = await admin.from('attendance_records').update({ absence_reason: absenceReason, contact_status: contactStatus, actor_type: actorType, actor_profile_id: actorProfileId ?? null, assistant_session_id: assistantSessionId ?? null, updated_at: new Date().toISOString() }).eq('session_id', sessionId).eq('membership_id', membershipId).select('id').single()
  if (recordError) throw recordError

  const rawResponses = body.customResponses && typeof body.customResponses === 'object' ? body.customResponses as Record<string, unknown> : {}
  const responseIds = Object.keys(rawResponses)
  if (responseIds.length) {
    const { data: allowedFields, error: fieldError } = await admin.from('custom_fields').select('id').in('id', responseIds).eq('active', true).lte('active_from', session.attendance_date).gte('active_until', session.attendance_date).or(`crew_id.is.null,crew_id.eq.${session.crew_id}`)
    if (fieldError) throw fieldError
    const allowed = new Set((allowedFields ?? []).map((field: any) => field.id))
    const values = responseIds.filter((id) => allowed.has(id)).map((fieldId) => ({ field_id: fieldId, membership_id: membershipId, value_text: String(rawResponses[fieldId] ?? '').trim().slice(0, 500), actor_type: actorType, actor_profile_id: actorProfileId ?? null, assistant_session_id: assistantSessionId ?? null, updated_at: new Date().toISOString() }))
    if (values.length) {
      const { error } = await admin.from('custom_field_responses').upsert(values, { onConflict: 'field_id,membership_id' })
      if (error) throw error
    }
  }
  await admin.from('attendance_events').insert({ session_id: sessionId, record_id: record.id, membership_id: membershipId, event_type: 'details_updated', actor_type: actorType, actor_profile_id: actorProfileId ?? null, assistant_session_id: assistantSessionId ?? null, actor_name_snapshot: actorName, metadata: { absence_reason: absenceReason, contact_status: contactStatus, custom_field_ids: responseIds } })
  return buildAttendance(sessionId, { type: actorType, name: actorName })
}

function registryDetails(value: unknown) {
  const input = value && typeof value === 'object' ? value as Json : {}
  const readText = (key: string, max: number) => typeof input[key] === 'string' ? input[key].trim().slice(0, max) : ''
  const phone = readText('phone', 20)
  const guardianPhone = readText('guardianPhone', 20)
  for (const number of [phone, guardianPhone]) {
    if (number && (!/^[0-9 +()-]+$/.test(number) || number.replace(/\D/g, '').length < 7)) throw new Error('연락처는 숫자와 하이픈으로 입력해주세요.')
  }
  const birthDate = readText('birthDate', 10)
  if (birthDate && (!validDate(birthDate) || birthDate < '1900-01-01' || birthDate > kstDate() ||
    !Number.isFinite(Date.parse(birthDate)) || new Date(birthDate).toISOString().slice(0, 10) !== birthDate)) {
    throw new Error('생년월일을 확인해주세요.')
  }
  return { newcomer: input.newcomer === true, grade: readText('grade', 20), school: readText('school', 60),
    birthDate, phone, guardian: readText('guardian', 20), guardianPhone }
}

async function addStudent(req: Request, body: Json) {
  const profile = await currentProfile(req)
  const crewId = String(body.crewId ?? '')
  const name = cleanName(body.name)
  if (!name) throw new Error('학생 이름을 입력해주세요.')
  const requestId = String(body.requestId ?? crypto.randomUUID())
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) throw new Error('학생 등록 요청을 확인해주세요.')
  const { data: membershipId, error } = await admin.rpc('register_student', {
    target_actor: profile.id, target_crew: crewId, student_key: requestId,
    student_name: name, details: registryDetails(body.details),
  })
  if (error) throw new Error(error.code === 'P0001' ? error.message : '학생 등록 결과를 확인하지 못했습니다. 같은 화면에서 다시 시도해주세요.')
  return { membershipId }
}

function readRegistry(value: unknown) {
  const item = firstRelation(value as Record<string, unknown> | Record<string, unknown>[]) ?? {}
  return { newcomer: item.is_newcomer === true, grade: item.grade ?? '', school: item.school ?? '',
    birthDate: item.birth_date ?? '', phone: item.phone ?? '', guardian: item.guardian ?? '', guardianPhone: item.guardian_phone ?? '' }
}

async function studentRegistry(req: Request, body: Json, update = false) {
  const profile = await currentProfile(req)
  const membershipId = String(body.membershipId ?? '')
  const { data: membership, error } = await admin.from('crew_memberships')
    .select('id,crew_id,student_id,crews!inner(active),students!inner(student_registry(is_newcomer,grade,school,birth_date,phone,guardian,guardian_phone))')
    .eq('id', membershipId).eq('crews.active', true).neq('status', 'left').maybeSingle()
  if (error || !membership) throw new Error('운영 중인 소속 정보를 찾을 수 없습니다.')
  await assertCrewAccess(profile, membership.crew_id)
  const current = readRegistry(firstRelation(membership.students)?.student_registry)
  if (!update) return current
  const fields = registryDetails(body.details)
  const { error: updateError } = await admin.from('student_registry').upsert({
    student_id: membership.student_id, is_newcomer: fields.newcomer,
    grade: fields.grade, school: fields.school, birth_date: fields.birthDate || null,
    phone: fields.phone, guardian: fields.guardian, guardian_phone: fields.guardianPhone,
    updated_at: new Date().toISOString(),
  })
  if (updateError) throw new Error('교적부 정보를 저장하지 못했습니다.')
  return fields
}

async function exportStudentRegistry(req: Request) {
  await requireExecutive(req)
  const rows = []
  for (let start = 0; ; start += 300) {
    const { data, error } = await admin.from('crew_memberships')
      .select('id,crews!inner(name,active,operating_year),students!inner(display_name,student_registry(is_newcomer,grade,school,birth_date,phone,guardian,guardian_phone))')
      .eq('crews.active', true).neq('status', 'left').order('id').range(start, start + 299)
    if (error) throw new Error('교적부 명단을 불러오지 못했습니다.')
    for (const member of data) {
      const student = firstRelation(member.students)
      const crew = firstRelation(member.crews)
      if (!student || !crew) continue
      rows.push({ name: student.display_name, crewName: crew.name, year: crew.operating_year, ...readRegistry(student.student_registry) })
    }
    if (data.length < 300) break
  }
  return rows.sort((a, b) => a.crewName.localeCompare(b.crewName, 'ko') || a.name.localeCompare(b.name, 'ko'))
}


async function setMembershipStatus(req: Request, body: Json) {
  const profile = await currentProfile(req)
  const status = String(body.status)
  if (!['active', 'long_absence', 'left'].includes(status)) throw new Error('학생 상태가 올바르지 않습니다.')
  const { data: membership, error } = await admin.from('crew_memberships').select('id,crew_id,status').eq('id', String(body.membershipId)).single()
  if (error) throw error
  await assertCrewAccess(profile, membership.crew_id)
  const { error: updateError } = await admin.from('crew_memberships').update({ status, status_changed_on: kstDate(), ended_on: status === 'left' ? kstDate() : null, updated_at: new Date().toISOString() }).eq('id', membership.id)
  if (updateError) throw updateError
  return { ok: true }
}

async function dashboard(req: Request, body: Json) {
  await requireExecutive(req)
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(body.from)) ? String(body.from) : kstDate()
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(body.to)) ? String(body.to) : from
  const { data: sessions, error: sessionsError } = await admin.from('attendance_sessions').select('id,attendance_date,crew_id,crews(name)').gte('attendance_date', from).lte('attendance_date', to).order('attendance_date', { ascending: false })
  if (sessionsError) throw sessionsError
  const sessionMap = new Map((sessions ?? []).map((session: any) => [session.id, session]))
  const sessionIds = [...sessionMap.keys()]
  if (!sessionIds.length) return { summary: { totalCrews: 0, totalStudents: 0, present: 0, absent: 0, unchecked: 0, attendanceRate: 0 }, rows: [] }
  const { data: records, error } = await admin.from('attendance_records').select(`
    session_id,status,actor_type,marked_at,updated_at,absence_reason,contact_status,
    crew_memberships!inner(status,students!inner(display_name,special_note)),
    profiles(display_name),assistant_sessions(display_name)
  `).in('session_id', sessionIds)
  if (error) throw error
  let rows = (records ?? []).map((record: any) => {
    const session: any = sessionMap.get(record.session_id)
    return {
      attendanceDate: session.attendance_date,
      crewName: session.crews.name,
      studentName: record.crew_memberships.students.display_name,
      membershipStatus: record.crew_memberships.status,
      attendanceStatus: record.status,
      actorType: record.actor_type ?? 'legacy_import',
      actorName: record.profiles?.display_name ?? record.assistant_sessions?.display_name ?? (record.actor_type === 'legacy_import' ? '기존 시스템 이관' : ''),
      markedAt: record.marked_at ?? '',
      updatedAt: record.updated_at,
      absenceReason: record.absence_reason ?? '',
      contactStatus: record.contact_status ?? 'not_contacted',
      specialNote: record.crew_memberships.students.special_note ?? '',
      hasImportantNote: Boolean(record.absence_reason || record.crew_memberships.students.special_note || record.contact_status === 'no_answer'),
    }
  })
  if (body.crew) rows = rows.filter((row: any) => row.crewName.includes(String(body.crew)))
  if (body.student) rows = rows.filter((row: any) => row.studentName.includes(String(body.student)))
  if (body.status) rows = rows.filter((row: any) => row.attendanceStatus === body.status)
  if (body.actor) rows = rows.filter((row: any) => row.actorName.includes(String(body.actor)))
  if (body.notes === 'yes') rows = rows.filter((row: any) => row.hasImportantNote)
  const present = rows.filter((row: any) => row.attendanceStatus === 'present').length
  const absent = rows.filter((row: any) => row.attendanceStatus === 'absent').length
  const unchecked = rows.filter((row: any) => row.attendanceStatus === 'unchecked').length
  const counted = present + absent
  return { summary: { totalCrews: new Set(rows.map((row: any) => row.crewName)).size, totalStudents: new Set(rows.map((row: any) => `${row.crewName}:${row.studentName}`)).size, present, absent, unchecked, attendanceRate: counted ? Math.round((present / counted) * 1000) / 10 : 0 }, rows }
}

async function attendanceEvents(req: Request, body: Json) {
  await requireExecutive(req)
  const from = validDate(body.from) ? body.from : kstDate()
  const to = validDate(body.to) ? body.to : from
  if (from > to) throw new Error('시작일은 종료일보다 늦을 수 없습니다.')
  const { data: sessions, error: sessionsError } = await admin.from('attendance_sessions').select('id,attendance_date,crew_id,crews(name)').gte('attendance_date', from).lte('attendance_date', to)
  if (sessionsError) throw sessionsError
  const sessionMap = new Map((sessions ?? []).map((session: any) => [session.id, session]))
  const sessionIds = [...sessionMap.keys()]
  if (!sessionIds.length) return []
  const { data: events, error } = await admin.from('attendance_events').select(`
    id,session_id,membership_id,event_type,old_status,new_status,actor_type,actor_name_snapshot,created_at,
    crew_memberships(status,students(display_name))
  `).in('session_id', sessionIds).order('created_at', { ascending: false }).limit(1000)
  if (error) throw error
  let rows = (events ?? []).map((event: any) => {
    const session: any = sessionMap.get(event.session_id)
    const membership: any = firstRelation(event.crew_memberships)
    const student: any = firstRelation(membership?.students)
    return {
      id: String(event.id),
      attendanceDate: session.attendance_date,
      crewName: firstRelation<{ name: string }>(session.crews)?.name ?? '',
      studentName: student?.display_name ?? '',
      eventType: event.event_type,
      oldStatus: event.old_status ?? undefined,
      newStatus: event.new_status ?? undefined,
      actorType: event.actor_type,
      actorName: event.actor_name_snapshot,
      createdAt: event.created_at,
    }
  })
  const crew = String(body.crew ?? '').trim()
  const student = String(body.student ?? '').trim()
  const actor = String(body.actor ?? '').trim()
  if (crew) rows = rows.filter((row: any) => row.crewName.includes(crew))
  if (student) rows = rows.filter((row: any) => row.studentName.includes(student))
  if (body.status) rows = rows.filter((row: any) => row.newStatus === body.status)
  if (actor) rows = rows.filter((row: any) => row.actorName.includes(actor))
  return rows
}

async function createUser(req: Request, body: Json, bootstrap = false) {
  if (bootstrap) {
    const { count } = await admin.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'executive')
    if (count && count > 0) throw new Error('초기 임원 설정은 이미 완료되었습니다.')
    if (!BOOTSTRAP_ADMIN_CODE || body.bootstrapCode !== BOOTSTRAP_ADMIN_CODE) throw new Error('초기 관리자 코드가 올바르지 않습니다.')
  } else await requireExecutive(req)
  const name = cleanName(body.name)
  const role = body.role === 'executive' ? 'executive' : 'teacher'
  if (name.length < 2) throw new Error('이름을 두 글자 이상 입력해주세요.')
  const secret = isPin(body.pin) ? body.pin : randomToken()
  const profileId = crypto.randomUUID()
  const authEmail = `crew-${profileId}@users.saebyeokiseul.invalid`
  const { data: authData, error: authError } = await admin.auth.admin.createUser({ email: authEmail, password: await derivePassword(profileId, secret), email_confirm: true, user_metadata: { display_name: name } })
  if (authError || !authData.user) throw authError ?? new Error('인증 계정을 만들지 못했습니다.')
  const { error: profileError } = await admin.from('profiles').insert({ id: profileId, auth_user_id: authData.user.id, display_name: name, role })
  if (profileError) { await admin.auth.admin.deleteUser(authData.user.id); throw profileError }
  const { error: credentialError } = await admin.from('teacher_credentials').insert({ profile_id: profileId, auth_email: authEmail })
  if (credentialError) {
    await admin.from('profiles').delete().eq('id', profileId)
    await admin.auth.admin.deleteUser(authData.user.id)
    throw credentialError
  }
  return { id: profileId, name, role }
}

type RosterTeacher = { name: string; role: 'teacher' | 'executive'; phoneLast4: string }
type RosterCrew = { name: string; teacherName?: string; students: string[] }

async function prepareRosterTeacher(item: RosterTeacher) {
  const name = cleanName(item.name)
  if (name.length < 2 || !/^\d{4}$/.test(item.phoneLast4)) throw new Error('교사 명단의 이름 또는 본인 확인 정보가 올바르지 않습니다.')
  const requestedRole = item.role === 'executive' ? 'executive' : 'teacher'
  const { data: matches, error: matchError } = await admin.from('profiles').select('*').eq('display_name', name).limit(2)
  if (matchError) throw matchError
  if ((matches ?? []).length > 1) throw new Error(`${name} 교사 계정이 중복되어 자동 이관할 수 없습니다.`)

  let profile: any = matches?.[0]
  if (!profile) {
    const profileId = crypto.randomUUID()
    const authEmail = `crew-${profileId}@users.saebyeokiseul.invalid`
    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email: authEmail,
      password: await derivePassword(profileId, randomToken()),
      email_confirm: true,
      user_metadata: { display_name: name },
    })
    if (authError || !authData.user) throw authError ?? new Error('교사 인증 계정을 만들지 못했습니다.')
    const { data: created, error: createError } = await admin.from('profiles').insert({ id: profileId, auth_user_id: authData.user.id, display_name: name, role: requestedRole }).select('*').single()
    if (createError) { await admin.auth.admin.deleteUser(authData.user.id); throw createError }
    profile = created
    const { error: credentialError } = await admin.from('teacher_credentials').insert({
      profile_id: profileId,
      auth_email: authEmail,
      pin_initialized: false,
      activation_phone_hash: await activationHash(profileId, item.phoneLast4),
    })
    if (credentialError) throw credentialError
    return { profile, created: true }
  }

  const role = profile.role === 'executive' ? 'executive' : requestedRole
  if (!profile.active || profile.role !== role) {
    const { data: updated, error: updateError } = await admin.from('profiles').update({ active: true, role, updated_at: new Date().toISOString() }).eq('id', profile.id).select('*').single()
    if (updateError) throw updateError
    profile = updated
  }
  const { data: credential } = await admin.from('teacher_credentials').select('*').eq('profile_id', profile.id).maybeSingle()
  if (!credential) {
    let authUserId = profile.auth_user_id
    const authEmail = `crew-${profile.id}@users.saebyeokiseul.invalid`
    if (!authUserId) {
      const { data: authData, error: authError } = await admin.auth.admin.createUser({ email: authEmail, password: await derivePassword(profile.id, randomToken()), email_confirm: true, user_metadata: { display_name: name } })
      if (authError || !authData.user) throw authError ?? new Error('교사 인증 계정을 만들지 못했습니다.')
      authUserId = authData.user.id
      await admin.from('profiles').update({ auth_user_id: authUserId }).eq('id', profile.id)
    }
    const { error: credentialError } = await admin.from('teacher_credentials').insert({ profile_id: profile.id, auth_email: authEmail, pin_initialized: false, activation_phone_hash: await activationHash(profile.id, item.phoneLast4) })
    if (credentialError) throw credentialError
  } else if (credential.pin_initialized === false) {
    const { error: credentialError } = await admin.from('teacher_credentials').update({ activation_phone_hash: await activationHash(profile.id, item.phoneLast4), activation_failed_count: 0, activation_locked_until: null, updated_at: new Date().toISOString() }).eq('profile_id', profile.id)
    if (credentialError) throw credentialError
  }
  return { profile, created: false }
}

function rosterNameKey(name: string): string {
  return name.normalize('NFC').replace(/\s+/g, '').replace(/[A-Za-z]$/, '').toLocaleLowerCase('ko-KR')
}

function crewNameKey(name: string): string {
  return name.normalize('NFC').replace(/\s+/g, '').toLocaleLowerCase('ko-KR')
}

type AnnualStaff = { name: string; role: 'teacher' | 'executive'; phoneLast4?: string }
type AnnualCrew = { name: string; teacherName: string; students: string[] }
type AnnualInput = { year: number; staff: AnnualStaff[]; crews: AnnualCrew[] }
type RosterState = {
  revision: string
  staff: Array<{ id: string; name: string; role: string; active: boolean; hasAuth: boolean; hasCredential: boolean; pinReady: boolean }>
  crews: Array<{ id: string; name: string; year: number; active: boolean }>
  assignments: Array<{ crewId: string; profileId: string }>
  students: Array<{ id: string; crewId: string; name: string; status: string }>
}

function validAnnualInput(body: Json): AnnualInput {
  const year = Number(body.year)
  const currentYear = Number(kstDate().slice(0, 4))
  if (!Number.isInteger(year) || year < currentYear || year > currentYear + 1) throw new Error('올해 또는 내년으로 운영 연도를 입력해주세요.')
  if (!Array.isArray(body.staff) || body.staff.length < 1 || body.staff.length > 150 ||
      !Array.isArray(body.crews) || body.crews.length < 1 || body.crews.length > 100) throw new Error('학생 교적부와 교사 명단을 함께 확인해주세요.')
  const staff: AnnualStaff[] = body.staff.map((item) => {
    const name = cleanName(item?.name).normalize('NFC')
    const role = item?.role
    const phoneLast4 = String(item?.phoneLast4 ?? '')
    if (name.length < 2 || !['teacher', 'executive'].includes(role) || (phoneLast4 && !/^\d{4}$/.test(phoneLast4))) {
      throw new Error('교사 명단의 이름, 역할 또는 휴대전화 끝 4자리를 확인해주세요.')
    }
    return { name, role, phoneLast4 }
  })
  const staffByName = new Map(staff.map((teacher) => [teacher.name, teacher]))
  if (staffByName.size !== staff.length) throw new Error('교사 명단에 같은 이름이 두 번 나옵니다. 표기와 중복 행을 확인해주세요.')
  if (!staff.some((item) => item.role === 'executive')) throw new Error('교사 명단에 임원을 한 명 이상 지정해주세요.')
  const crewKeys = new Set<string>()
  const assigned = new Set<string>()
  let studentCount = 0
  const crews = body.crews.map((item): AnnualCrew => {
    const name = cleanName(item?.name).normalize('NFC')
    const teacherName = cleanName(item?.teacherName).normalize('NFC')
    if (!name || !Array.isArray(item?.students) || item.students.length > 120) throw new Error('크루 또는 학생 목록 형식을 확인해주세요.')
    const key = crewNameKey(name)
    if (crewKeys.has(key)) throw new Error('같은 이름의 크루가 명단에 두 번 나옵니다.')
    crewKeys.add(key)
    if (key !== '새가족' || teacherName) {
      if (!staffByName.has(teacherName)) throw new Error(name + ' 담당교사를 교사 명단에서 찾을 수 없습니다.')
      if (assigned.has(teacherName)) throw new Error(teacherName + ' 선생님이 두 크루에 주 담당자로 배정되어 있습니다.')
      assigned.add(teacherName)
    }
    const students: string[] = item.students.map((value: unknown) => cleanName(value).normalize('NFC'))
    if (students.some((value) => !value) || new Set(students).size !== students.length) throw new Error(name + '의 학생 이름이 비었거나 중복됐습니다. 동명이인은 명단에서 구별해 주세요.')
    studentCount += students.length
    return { name, teacherName, students }
  })
  if (!studentCount || studentCount > 1500) throw new Error('학생 명단이 비었거나 입력 범위를 넘었습니다.')
  return { year, staff, crews }
}

async function annualRoster(req: Request, body: Json, apply = false) {
  const actor = await requireExecutive(req)
  const input = validAnnualInput(body)
  const importKey = 'annual:v1:' + await hmacHex(PIN_PEPPER, JSON.stringify(input))
  if (apply) {
    const { data: saved, error } = await admin.from('roster_imports').select('result_counts').eq('source_key', importKey).maybeSingle()
    if (error) throw new Error('이전 명단 적용 결과를 확인하지 못했습니다.')
    if (saved) return { ...saved.result_counts, alreadyApplied: true }
  }
  const { data, error } = await admin.rpc('annual_roster_state')
  if (error) throw new Error('현재 운영 명단을 불러오지 못했습니다.')
  const state = data as RosterState
  if (state.crews.some((crew) => crew.year >= input.year)) throw new Error('이미 등록된 연도입니다. 연중 수정은 크루·교사·학생 관리에서 해주세요.')
  const existingByName = new Map<string, RosterState['staff']>()
  for (const profile of state.staff) {
    const name = profile.name.normalize('NFC')
    existingByName.set(name, [...(existingByName.get(name) ?? []), profile])
  }
  const matched = input.staff.map((teacher) => {
    const options = existingByName.get(teacher.name) ?? []
    if (options.length > 1) throw new Error(teacher.name + ' 교사의 기존 계정이 중복됩니다. 계정을 먼저 확인해주세요.')
    const existing = options[0]
    return { teacher, existing }
  })
  if (!matched.some(({ teacher, existing }) => teacher.role === 'executive' && existing?.role === 'executive' && existing.active && existing.pinReady)) {
    throw new Error('앱에 한 번이라도 들어온 임원을 명단에 한 명 이상 포함해주세요. 임원이 모두 바뀌면 새 임원이 먼저 앱에 들어온 뒤 가져오세요.')
  }
  const matchedIds = new Set(matched.flatMap(({ existing }) => existing ? [existing.id] : []))
  const activeCrews = state.crews.filter((crew) => crew.active)
  const currentStudents = new Map<string, Set<string>>()
  const currentCrewNames = new Map(activeCrews.map((crew) => [crew.id, crew.name]))
  const currentTeachers = new Map(state.staff.map((teacher) => [teacher.id, teacher.name]))
  const teacherByCrew = new Map(state.assignments.map((assignment) => [assignment.crewId, currentTeachers.get(assignment.profileId)]))
  for (const { name, crewId } of state.students) {
    const crewName = currentCrewNames.get(crewId)
    if (!crewName) continue
    const names = currentStudents.get(name) ?? new Set<string>()
    names.add(crewName)
    currentStudents.set(name, names)
  }
  const preview = {
    year: input.year, revision: state.revision, importKey,
    staff: matched.map(({ teacher, existing }) => ({ name: teacher.name, role: teacher.role,
      change: !existing ? '신규' : !existing.active ? '복귀' : teacher.role === existing.role ? '유지' : '역할 변경' })),
    retiringStaff: state.staff.filter((item) => item.active && !matchedIds.has(item.id)).map((item) => item.name),
    closingCrews: activeCrews.map((crew) => ({ name: crew.name, teacherName: teacherByCrew.get(crew.id) ?? '', year: crew.year })),
    outgoingStudents: [...currentStudents.keys()].filter((student) => !input.crews.some((crew) => crew.students.includes(student))),
    crews: input.crews.map((crew) => ({ ...crew, students: crew.students.map((name) => ({ name, currentCrews: [...(currentStudents.get(name) ?? [])] })) })),
    students: input.crews.reduce((count, crew) => count + crew.students.length, 0),
  }
  if (!apply) return preview
  if (body.revision !== state.revision || body.importKey !== importKey) throw new Error('파일이나 현재 명단이 바뀌었습니다. 미리보기를 다시 확인해주세요.')

  const staged: Array<{ id: string; authId: string }> = []
  try {
    const provisioned = []
    for (const { teacher, existing } of matched) {
      const id = existing?.id ?? crypto.randomUUID()
      const phoneHash = teacher.phoneLast4 && !existing?.pinReady ? await activationHash(id, teacher.phoneLast4) : null
      if (existing) {
        provisioned.push({ id, name: teacher.name, role: teacher.role, phone_hash: phoneHash })
        continue
      }
      const email = 'crew-' + id + '@users.saebyeokiseul.invalid'
      const { data: account, error: accountError } = await admin.auth.admin.createUser({
        email, password: await derivePassword(id, randomToken()), email_confirm: true,
      })
      if (accountError || !account.user) throw new Error('새 교사 인증 계정을 준비하지 못했습니다. 잠시 후 다시 시도해주세요.')
      staged.push({ id, authId: account.user.id })
      provisioned.push({ id, name: teacher.name, role: teacher.role, auth_id: account.user.id, email, phone_hash: phoneHash })
    }
    const idsByName = new Map(provisioned.map((teacher) => [teacher.name, teacher.id]))
    const { data: result, error: resultError } = await admin.rpc('apply_annual_roster', {
      actor_id: actor.id, target_year: input.year, expected_revision: state.revision, import_key: importKey, staff: provisioned,
      crews: input.crews.map((crew) => ({ name: crew.name, teacher_id: idsByName.get(crew.teacherName) ?? null, students: crew.students })),
    })
    if (resultError) {
      if (resultError.code === 'P0001') throw new Error(resultError.message)
      throw new Error('명단 적용 결과를 확인하지 못했습니다. 같은 파일로 다시 조회해주세요.')
    }
    return result
  } finally {
    if (staged.length) {
      // If a connection fails after commit, only remove candidates whose lack of a profile is confirmed.
      const { data: accounts, error: checkError } = await admin.from('profiles').select('id').in('id', staged.map((item) => item.id))
      if (!checkError && accounts) {
        const used = new Set(accounts.map((item) => item.id))
        await Promise.allSettled(staged.filter((item) => !used.has(item.id)).map((item) => admin.auth.admin.deleteUser(item.authId)))
      }
    }
  }
}


async function importRoster(req: Request, body: Json) {
  const executive = await requireExecutive(req)
  const sourceKey = String(body.sourceKey ?? '').trim().slice(0, 100)
  const operatingYear = Number(body.operatingYear)
  const teachers = Array.isArray(body.teachers) ? body.teachers as unknown as RosterTeacher[] : []
  const crews = Array.isArray(body.crews) ? body.crews as unknown as RosterCrew[] : []
  if (!sourceKey || !Number.isInteger(operatingYear) || operatingYear < 2020 || operatingYear > 2100 || !teachers.length || !crews.length) throw new Error('교적부 이관 자료가 올바르지 않습니다.')
  const { data: previous } = await admin.from('roster_imports').select('result_counts').eq('source_key', sourceKey).maybeSingle()
  if (previous) return { alreadyImported: true, ...previous.result_counts }

  const teacherMap = new Map<string, any>()
  let teachersCreated = 0
  for (const raw of teachers) {
    const item = { name: cleanName(raw?.name), role: raw?.role === 'executive' ? 'executive' as const : 'teacher' as const, phoneLast4: String(raw?.phoneLast4 ?? '') }
    const prepared = await prepareRosterTeacher(item)
    teacherMap.set(item.name, prepared.profile)
    if (prepared.created) teachersCreated += 1
  }

  let crewsCreated = 0
  let membershipsCreated = 0
  let studentsRenamed = 0
  let assignmentsChanged = 0
  const today = kstDate()
  const { data: existingCrews, error: existingCrewsError } = await admin.from('crews').select('*').eq('operating_year', operatingYear)
  if (existingCrewsError) throw existingCrewsError
  const yearCrews = [...(existingCrews ?? [])] as any[]
  for (const rawCrew of crews) {
    const crewName = cleanName(rawCrew?.name)
    const teacherName = cleanName(rawCrew?.teacherName)
    const studentNames = Array.isArray(rawCrew?.students) ? rawCrew.students.map(cleanName).filter(Boolean) : []
    if (!crewName || !studentNames.length) throw new Error('학생이 없는 크루 또는 잘못된 크루명이 포함되어 있습니다.')
    let crew = yearCrews.find((item) => item.name === crewName)
    if (!crew) {
      const normalizedMatches = yearCrews.filter((item) => crewNameKey(item.name) === crewNameKey(crewName))
      if (normalizedMatches.length === 1) {
        const renamed = await admin.from('crews').update({ name: crewName }).eq('id', normalizedMatches[0].id).select('*').single()
        if (renamed.error) throw renamed.error
        crew = renamed.data
        yearCrews.splice(yearCrews.indexOf(normalizedMatches[0]), 1, crew)
      }
    }
    if (!crew) {
      const created = await admin.from('crews').insert({ name: crewName, operating_year: operatingYear, active: true }).select('*').single()
      if (created.error) throw created.error
      crew = created.data
      yearCrews.push(crew)
      crewsCreated += 1
    } else if (!crew.active) {
      const updated = await admin.from('crews').update({ active: true, ended_at: null }).eq('id', crew.id).select('*').single()
      if (updated.error) throw updated.error
      crew = updated.data
    }

    if (teacherName) {
      const teacher = teacherMap.get(teacherName)
      if (!teacher) throw new Error(`${crewName} 담당교사 ${teacherName} 계정을 찾지 못했습니다.`)
      const { data: current } = await admin.from('crew_assignments').select('*').eq('crew_id', crew.id).eq('is_primary', true).is('ends_on', null).maybeSingle()
      if (current?.profile_id !== teacher.id) {
        if (current) await admin.from('crew_assignments').update({ ends_on: today }).eq('id', current.id)
        await admin.from('crew_assignments').update({ ends_on: today }).eq('profile_id', teacher.id).eq('is_primary', true).is('ends_on', null)
        const { error: assignmentError } = await admin.from('crew_assignments').insert({ crew_id: crew.id, profile_id: teacher.id, starts_on: today, is_primary: true })
        if (assignmentError) throw assignmentError
        assignmentsChanged += 1
      }
    }

    const { data: existingRows, error: existingError } = await admin.from('crew_memberships').select('id,student_id,legacy_member_id,students(id,display_name)').eq('crew_id', crew.id)
    if (existingError) throw existingError
    const available = [...(existingRows ?? [])] as any[]
    for (const [index, studentName] of studentNames.entries()) {
      const legacyId = `roster:${operatingYear}:${crewName}:${index + 1}`
      let membership = available.find((item) => item.legacy_member_id === legacyId)
      if (!membership) membership = available.find((item) => item.students?.display_name === studentName)
      if (!membership) {
        const normalizedMatches = available.filter((item) => rosterNameKey(item.students?.display_name ?? '') === rosterNameKey(studentName))
        if (normalizedMatches.length === 1) membership = normalizedMatches[0]
      }
      if (membership) {
        if (membership.students?.display_name !== studentName) {
          const { error: renameError } = await admin.from('students').update({ display_name: studentName, updated_at: new Date().toISOString() }).eq('id', membership.student_id)
          if (renameError) throw renameError
          studentsRenamed += 1
        }
        const { error: membershipError } = await admin.from('crew_memberships').update({ legacy_member_id: legacyId, status: 'active', ended_on: null, sort_order: index, updated_at: new Date().toISOString() }).eq('id', membership.id)
        if (membershipError) throw membershipError
        available.splice(available.indexOf(membership), 1)
      } else {
        const { data: student, error: studentError } = await admin.from('students').insert({ display_name: studentName }).select('id').single()
        if (studentError) throw studentError
        const { error: membershipError } = await admin.from('crew_memberships').insert({ student_id: student.id, crew_id: crew.id, status: 'active', joined_on: today, status_changed_on: today, sort_order: index, legacy_member_id: legacyId })
        if (membershipError) throw membershipError
        membershipsCreated += 1
      }
    }
  }
  const result = { teachersCreated, crewsCreated, membershipsCreated, studentsRenamed, assignmentsChanged }
  const { error: importError } = await admin.from('roster_imports').insert({ source_key: sourceKey, imported_by: executive.id, result_counts: result })
  if (importError) throw importError
  return { alreadyImported: false, ...result }
}

async function resetPin(req: Request, body: Json) {
  await requireExecutive(req)
  if (!isPin(body.pin)) throw new Error('4~6자리 숫자 PIN을 입력해주세요.')
  const { data: profile, error } = await admin.from('profiles').select('id,auth_user_id').eq('id', String(body.profileId)).single()
  if (error) throw error
  const { error: authError } = await admin.auth.admin.updateUserById(profile.auth_user_id, { password: await derivePassword(profile.id, body.pin) })
  if (authError) throw authError
  await admin.from('teacher_credentials').update({ pin_initialized: true, activation_phone_hash: null, failed_count: 0, locked_until: null, updated_at: new Date().toISOString() }).eq('profile_id', profile.id)
  await admin.from('account_security_events').insert({ profile_id: profile.id, event_type: 'pin_reset', metadata: { by: 'executive' } })
  return { ok: true }
}

async function changeOwnPin(req: Request, body: Json) {
  const profile = await currentProfile(req)
  if (!isPin(body.currentPin) || !isPin(body.newPin)) throw new Error('현재 PIN과 새 4~6자리 PIN을 확인해주세요.')
  if (body.currentPin === body.newPin) throw new Error('새 PIN은 현재 PIN과 다르게 정해주세요.')
  const { data: credential, error: credentialError } = await admin.from('teacher_credentials').select('auth_email').eq('profile_id', profile.id).single()
  if (credentialError || !credential) throw new Error('로그인 설정을 찾을 수 없습니다.')
  const authClient = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error: verifyError } = await authClient.auth.signInWithPassword({ email: credential.auth_email, password: await derivePassword(profile.id, body.currentPin) })
  if (verifyError) throw new Error('현재 PIN이 올바르지 않습니다.')
  const { error: updateError } = await admin.auth.admin.updateUserById(profile.auth_user_id, { password: await derivePassword(profile.id, body.newPin) })
  if (updateError) throw updateError
  await admin.from('teacher_credentials').update({ failed_count: 0, locked_until: null, pin_changed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('profile_id', profile.id)
  await admin.from('account_security_events').insert({ profile_id: profile.id, event_type: 'pin_changed' })
  return { ok: true }
}

function requirePushConfiguration() {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) throw new Error('휴대폰 알림 서버 설정이 아직 완료되지 않았습니다.')
}

async function pushConfig(req: Request) {
  const profile = await currentProfile(req)
  const { count } = await admin.from('push_subscriptions').select('*', { count: 'exact', head: true }).eq('profile_id', profile.id).eq('active', true)
  return { publicKey: VAPID_PUBLIC_KEY, subscribed: Boolean(count) }
}

async function subscribePush(req: Request, body: Json) {
  requirePushConfiguration()
  const profile = await currentProfile(req)
  const endpoint = String(body.endpoint ?? '')
  const p256dh = String(body.p256dh ?? '')
  const auth = String(body.auth ?? '')
  if (!endpoint.startsWith('https://') || !p256dh || !auth) throw new Error('휴대폰 알림 정보를 확인하지 못했습니다.')
  const { error } = await admin.from('push_subscriptions').upsert({
    profile_id: profile.id,
    endpoint: endpoint.slice(0, 2000),
    p256dh: p256dh.slice(0, 500),
    auth: auth.slice(0, 500),
    user_agent: String(body.userAgent ?? '').slice(0, 500),
    active: true,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'endpoint' })
  if (error) throw error
  return { ok: true }
}

async function unsubscribePush(req: Request, body: Json) {
  const profile = await currentProfile(req)
  const endpoint = String(body.endpoint ?? '')
  if (endpoint) await admin.from('push_subscriptions').update({ active: false, updated_at: new Date().toISOString() }).eq('profile_id', profile.id).eq('endpoint', endpoint)
  return { ok: true }
}

async function reminderStatus(req: Request, body: Json) {
  await requireExecutive(req)
  const attendanceDate = validDate(body.date) ? body.date : kstThisWeekSunday()
  const [crewsResult, assignmentsResult, sessionsResult, membershipsResult, remindersResult] = await Promise.all([
    admin.from('crews').select('id,name').eq('active', true).order('name'),
    admin.from('crew_assignments').select('crew_id,profile_id,profiles(display_name)').is('ends_on', null),
    admin.from('attendance_sessions').select('id,crew_id').eq('attendance_date', attendanceDate),
    admin.from('crew_memberships').select('crew_id').eq('status', 'active'),
    admin.from('attendance_reminders').select('crew_id,created_at').eq('attendance_date', attendanceDate).order('created_at', { ascending: false }),
  ])
  const firstError = crewsResult.error ?? assignmentsResult.error ?? sessionsResult.error ?? membershipsResult.error ?? remindersResult.error
  if (firstError) throw firstError
  const sessions = sessionsResult.data ?? []
  const sessionIds = sessions.map((session: any) => session.id)
  const { data: records, error: recordsError } = sessionIds.length
    ? await admin.from('attendance_records').select('session_id,status').in('session_id', sessionIds)
    : { data: [], error: null }
  if (recordsError) throw recordsError
  const assignments = new Map((assignmentsResult.data ?? []).map((item: any) => [item.crew_id, item]))
  const sessionByCrew = new Map(sessions.map((item: any) => [item.crew_id, item.id]))
  const activeCounts = new Map<string, number>()
  for (const membership of membershipsResult.data ?? []) activeCounts.set(membership.crew_id, (activeCounts.get(membership.crew_id) ?? 0) + 1)
  const profileIds = (assignmentsResult.data ?? []).map((item: any) => item.profile_id)
  const { data: subscriptions, error: subscriptionError } = profileIds.length
    ? await admin.from('push_subscriptions').select('profile_id').in('profile_id', profileIds).eq('active', true)
    : { data: [], error: null }
  if (subscriptionError) throw subscriptionError
  const deviceCounts = new Map<string, number>()
  for (const subscription of subscriptions ?? []) deviceCounts.set(subscription.profile_id, (deviceCounts.get(subscription.profile_id) ?? 0) + 1)
  const lastReminders = new Map<string, string>()
  for (const reminder of remindersResult.data ?? []) if (!lastReminders.has(reminder.crew_id)) lastReminders.set(reminder.crew_id, reminder.created_at)
  return (crewsResult.data ?? []).map((crew: any) => {
    const assignment: any = assignments.get(crew.id)
    const teacher = firstRelation<{ display_name: string }>(assignment?.profiles)
    const sessionId = sessionByCrew.get(crew.id)
    const crewRecords = sessionId ? (records ?? []).filter((record: any) => record.session_id === sessionId) : []
    const total = crewRecords.length || activeCounts.get(crew.id) || 0
    const checked = crewRecords.filter((record: any) => record.status !== 'unchecked').length
    return {
      crewId: crew.id,
      crewName: crew.name,
      teacherId: assignment?.profile_id,
      teacherName: teacher?.display_name,
      attendanceDate,
      checked,
      total,
      status: total > 0 && checked >= total ? 'completed' : checked > 0 ? 'in_progress' : 'not_started',
      notificationDevices: assignment ? deviceCounts.get(assignment.profile_id) ?? 0 : 0,
      lastReminderAt: lastReminders.get(crew.id),
    }
  })
}

async function sendAttendanceReminder(req: Request, body: Json) {
  const executive = await requireExecutive(req)
  requirePushConfiguration()
  const crewId = String(body.crewId ?? '')
  const attendanceDate = validDate(body.date) ? body.date : kstThisWeekSunday()
  const { data: assignment, error: assignmentError } = await admin.from('crew_assignments').select('profile_id,profiles(display_name),crews(name)').eq('crew_id', crewId).is('ends_on', null).single()
  if (assignmentError || !assignment) throw new Error('담당교사가 배정된 크루인지 확인해주세요.')
  const statuses = await reminderStatus(req, { date: attendanceDate }) as any[]
  const target = statuses.find((item) => item.crewId === crewId)
  if (target?.status === 'completed') throw new Error('이미 출석체크를 완료한 크루입니다.')
  const cutoff = new Date(Date.now() - 30 * 60_000).toISOString()
  const { count: recentCount } = await admin.from('attendance_reminders').select('*', { count: 'exact', head: true }).eq('crew_id', crewId).eq('attendance_date', attendanceDate).gte('created_at', cutoff)
  if (recentCount) throw new Error('같은 크루에는 30분에 한 번만 독려 알림을 보낼 수 있습니다.')
  const { data: subscriptions, error: subscriptionError } = await admin.from('push_subscriptions').select('id,endpoint,p256dh,auth').eq('profile_id', assignment.profile_id).eq('active', true)
  if (subscriptionError) throw subscriptionError
  if (!subscriptions?.length) return { sent: 0, failed: 0, message: '담당교사가 아직 휴대폰 알림을 켜지 않았습니다.' }

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)
  const teacherName = firstRelation<{ display_name: string }>(assignment.profiles)?.display_name ?? '담당교사'
  const crewName = firstRelation<{ name: string }>(assignment.crews)?.name ?? '담당 크루'
  const bodyText = `${teacherName} 선생님, ${crewName}의 ${attendanceDate} 출석체크를 부탁드립니다.`
  const navigate = 'https://changhyun-leek.github.io/crew-attendance/?role=teacher'
  const payload = JSON.stringify({
    web_push: 8030,
    notification: {
      title: '새벽이슬 출석체크 알림',
      body: bodyText,
      navigate,
      icon: 'https://changhyun-leek.github.io/crew-attendance/pwa-192x192.png',
      badge: 'https://changhyun-leek.github.io/crew-attendance/pwa-64x64.png',
      tag: `attendance-${crewId}-${attendanceDate}`,
      app_badge: '1',
    },
  })
  let sent = 0
  let failed = 0
  await Promise.all(subscriptions.map(async (subscription: any) => {
    try {
      await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, payload, { TTL: 60 * 60 * 12, urgency: 'high' })
      sent += 1
      await admin.from('push_subscriptions').update({ last_success_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', subscription.id)
    } catch (error: any) {
      failed += 1
      if ([404, 410].includes(Number(error?.statusCode))) await admin.from('push_subscriptions').update({ active: false, updated_at: new Date().toISOString() }).eq('id', subscription.id)
      console.error('push send failed', error?.statusCode ?? error)
    }
  }))
  await admin.from('attendance_reminders').insert({ crew_id: crewId, attendance_date: attendanceDate, target_profile_id: assignment.profile_id, sent_by: executive.id, message: bodyText, sent_count: sent, failed_count: failed })
  return { sent, failed, message: sent ? `${teacherName} 선생님의 휴대폰 ${sent}대에 알림을 보냈습니다.` : '알림을 보내지 못했습니다. 교사의 알림 설정을 확인해주세요.' }
}

async function manageCrew(req: Request, body: Json) {
  await requireExecutive(req)
  if (body.operation === 'create') {
    const name = cleanName(body.name)
    if (!name) throw new Error('크루명을 입력해주세요.')
    const operatingYear = Number(body.year) || new Date().getFullYear()
    const { data: sameYear, error: lookupError } = await admin.from('crews').select('name').eq('operating_year', operatingYear)
    if (lookupError) throw lookupError
    if ((sameYear ?? []).some((crew: any) => crewNameKey(crew.name) === crewNameKey(name))) throw new Error('띄어쓰기만 다른 같은 이름의 크루가 이미 있습니다.')
    const { error } = await admin.from('crews').insert({ name, operating_year: operatingYear })
    if (error) throw error
  } else if (body.operation === 'assign') {
    const crewId = String(body.crewId ?? '')
    const profileId = String(body.profileId ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(crewId) || !/^[0-9a-f-]{36}$/i.test(profileId)) throw new Error('크루와 담당교사를 확인해주세요.')
    const [{ data: crew }, { data: teacher }] = await Promise.all([
      admin.from('crews').select('id').eq('id', crewId).eq('active', true).maybeSingle(),
      admin.from('profiles').select('id').eq('id', profileId).eq('active', true).maybeSingle(),
    ])
    if (!crew || !teacher) throw new Error('운영 중인 크루와 사용 중인 담당교사를 선택해주세요.')
    const today = kstDate()
    const { data: closed, error: closeError } = await admin.from('crew_assignments').update({ ends_on: today }).or(`crew_id.eq.${crewId},profile_id.eq.${profileId}`).is('ends_on', null).select('id')
    if (closeError) throw closeError
    const { error } = await admin.from('crew_assignments').insert({ crew_id: crewId, profile_id: profileId, starts_on: today, is_primary: true })
    if (error) {
      const closedIds = (closed ?? []).map((assignment: any) => assignment.id)
      if (closedIds.length) await admin.from('crew_assignments').update({ ends_on: null }).in('id', closedIds)
      throw error
    }
  } else if (body.operation === 'end') {
    const { error } = await admin.from('crews').update({ active: false, ended_at: kstDate() }).eq('id', body.crewId)
    if (error) throw error
  }
  return { ok: true }
}

async function manageStudent(req: Request, body: Json) {
  await requireExecutive(req)
  if (body.operation === 'create') return addStudent(req, body)
  const membershipId = String(body.membershipId ?? '')
  const { data: membership, error } = await admin.from('crew_memberships').select('id,student_id,crew_id,status').eq('id', membershipId).single()
  if (error) throw error
  if (body.operation === 'status') {
    const status = String(body.status)
    if (!['active', 'long_absence', 'left'].includes(status)) throw new Error('학생 상태가 올바르지 않습니다.')
    const { error: updateError } = await admin.from('crew_memberships').update({
      status,
      status_changed_on: kstDate(),
      ended_on: status === 'left' ? kstDate() : null,
      updated_at: new Date().toISOString(),
    }).eq('id', membership.id)
    if (updateError) throw updateError
    return { ok: true }
  }
  if (body.operation === 'move') {
    const targetCrewId = String(body.targetCrewId ?? '')
    if (!targetCrewId || targetCrewId === membership.crew_id) throw new Error('이동할 다른 크루를 선택해주세요.')
    const [{ data: targetCrew, error: crewError }, { data: maxSort, error: sortError }] = await Promise.all([
      admin.from('crews').select('id').eq('id', targetCrewId).eq('active', true).single(),
      admin.from('crew_memberships').select('sort_order').eq('crew_id', targetCrewId).order('sort_order', { ascending: false }).limit(1).maybeSingle(),
    ])
    if (crewError || !targetCrew) throw new Error('이동할 크루가 현재 운영 중인지 확인해주세요.')
    if (sortError) throw sortError
    const { data: created, error: insertError } = await admin.from('crew_memberships').insert({ student_id: membership.student_id, crew_id: targetCrewId, sort_order: Number(maxSort?.sort_order ?? -1) + 1 }).select('id').single()
    if (insertError) throw insertError
    const { error: endError } = await admin.from('crew_memberships').update({ status: 'left', status_changed_on: kstDate(), ended_on: kstDate(), updated_at: new Date().toISOString() }).eq('id', membership.id)
    if (endError) {
      await admin.from('crew_memberships').delete().eq('id', created.id)
      throw endError
    }
    return { ok: true }
  }
  throw new Error('지원하지 않는 작업입니다.')
}

async function adminWorkspace(req: Request) {
  await requireExecutive(req)
  const [
    { data: announcements, error: announcementError },
    { data: fields, error: fieldError },
    { data: feedback, error: feedbackError },
    { data: crews, error: crewError },
    { data: assignments, error: assignmentError },
    { data: profiles, error: profileError },
    { data: memberships, error: membershipError },
  ] = await Promise.all([
    admin.from('announcements').select('id,title,body,crew_id,active_from,active_until').eq('active', true).order('created_at', { ascending: false }),
    admin.from('custom_fields').select('id,title,description,field_type,options,required,crew_id,active_from,active_until').eq('active', true).order('created_at', { ascending: false }),
    admin.from('feedback_items').select('id,actor_name,actor_role,category,message,page,status,created_at').order('created_at', { ascending: false }).limit(200),
    admin.from('crews').select('id,name,operating_year,active').order('active', { ascending: false }).order('name'),
    admin.from('crew_assignments').select('crew_id,profile_id,ends_on,profiles(display_name)').is('ends_on', null),
    admin.from('profiles').select('id,display_name,role,active').order('role').order('display_name'),
    admin.from('crew_memberships').select('id,crew_id,status,students(id,display_name),crews!inner(name,active)').eq('crews.active', true).neq('status', 'left').order('sort_order'),
  ])
  if (announcementError || fieldError || feedbackError || crewError || assignmentError || profileError || membershipError) {
    throw announcementError ?? fieldError ?? feedbackError ?? crewError ?? assignmentError ?? profileError ?? membershipError
  }
  const assignmentMap = new Map((assignments ?? []).map((item: any) => [item.crew_id, item]))
  return {
    announcements: (announcements ?? []).map((item: any) => ({ id: item.id, title: item.title, body: item.body, crewId: item.crew_id ?? undefined, activeFrom: item.active_from, activeUntil: item.active_until })),
    customFields: (fields ?? []).map((item: any) => ({ id: item.id, title: item.title, description: item.description, fieldType: item.field_type, options: Array.isArray(item.options) ? item.options : [], required: item.required, crewId: item.crew_id ?? undefined, activeFrom: item.active_from, activeUntil: item.active_until })),
    feedback: (feedback ?? []).map((item: any) => ({ id: item.id, actorName: item.actor_name, actorRole: item.actor_role, category: item.category, message: item.message, page: item.page, status: item.status, createdAt: item.created_at })),
    crews: (crews ?? []).map((item: any) => ({
      id: item.id,
      name: item.name,
      operatingYear: item.operating_year,
      active: item.active,
      teacherId: assignmentMap.get(item.id)?.profile_id,
      teacherName: assignmentMap.get(item.id)?.profiles?.display_name,
    })),
    users: (profiles ?? []).map((item: any) => ({ id: item.id, name: item.display_name, role: item.role, active: item.active })),
    memberships: (memberships ?? []).map((item: any) => ({ id: item.id, studentId: item.students.id, studentName: item.students.display_name, crewId: item.crew_id, crewName: item.crews.name, status: item.status })),
  }
}

async function manageUser(req: Request, body: Json) {
  const executive = await requireExecutive(req)
  const profileId = String(body.profileId ?? '')
  if (body.operation === 'set-role') {
    if (body.role !== 'teacher' && body.role !== 'executive') throw new Error('역할을 확인해주세요.')
    if (profileId === executive.id) throw new Error('현재 로그인한 본인의 역할은 바꿀 수 없습니다. 다른 임원에게 요청해주세요.')
    const { error } = await admin.from('profiles').update({ role: body.role, updated_at: new Date().toISOString() }).eq('id', profileId)
    if (error) throw error
    return { ok: true }
  }
  if (body.operation !== 'set-active') throw new Error('지원하지 않는 작업입니다.')
  const active = body.active === true
  if (profileId === executive.id && !active) throw new Error('현재 로그인한 임원 계정은 비활성화할 수 없습니다.')
  const { error } = await admin.from('profiles').update({ active, updated_at: new Date().toISOString() }).eq('id', profileId)
  if (error) throw error
  return { ok: true }
}

function validDate(value: unknown): value is string { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) }

async function createAnnouncement(req: Request, body: Json) {
  const profile = await requireExecutive(req)
  const title = String(body.title ?? '').trim().slice(0, 100)
  if (!title || !validDate(body.activeFrom) || !validDate(body.activeUntil) || body.activeUntil < body.activeFrom) throw new Error('공지 제목과 게시 기간을 확인해주세요.')
  const { error } = await admin.from('announcements').insert({ title, body: String(body.body ?? '').trim().slice(0, 1000), crew_id: body.crewId || null, active_from: body.activeFrom, active_until: body.activeUntil, created_by: profile.id })
  if (error) throw error
  return { ok: true }
}

async function createCustomField(req: Request, body: Json) {
  const profile = await requireExecutive(req)
  const title = String(body.title ?? '').trim().slice(0, 100)
  const options = Array.isArray(body.options) ? body.options.map((value) => String(value).trim().slice(0, 50)).filter(Boolean).slice(0, 20) : []
  if (!title || options.length < 2 || !validDate(body.activeFrom) || !validDate(body.activeUntil) || body.activeUntil < body.activeFrom) throw new Error('임시 항목의 제목, 선택지 2개 이상, 기간을 확인해주세요.')
  const { error } = await admin.from('custom_fields').insert({ title, description: String(body.body ?? '').trim().slice(0, 500), field_type: 'select', options, required: Boolean(body.required), crew_id: body.crewId || null, active_from: body.activeFrom, active_until: body.activeUntil, created_by: profile.id })
  if (error) throw error
  return { ok: true }
}

async function submitFeedback(req: Request, body: Json) {
  let actorName: string
  let actorRole: 'teacher' | 'executive' | 'assistant'
  let actorProfileId: string | null = null
  let assistantSessionId: string | null = null
  let crewId: string | null = null
  if (typeof body.token === 'string' && body.token) {
    const assistant = await assistantFromToken(body.token)
    actorName = assistant.display_name; actorRole = 'assistant'; assistantSessionId = assistant.id; crewId = assistant.crew_id
  } else {
    const profile = await currentProfile(req)
    actorName = profile.display_name; actorRole = profile.role; actorProfileId = profile.id
    const assignment: any = profile.role === 'teacher' ? await activeAssignment(profile.id) : null
    crewId = assignment?.crew_id ?? null
  }
  const message = String(body.message ?? '').trim().slice(0, 1000)
  if (message.length < 5) throw new Error('의견 내용을 5자 이상 입력해주세요.')
  const { error } = await admin.from('feedback_items').insert({ actor_name: actorName, actor_role: actorRole, actor_profile_id: actorProfileId, assistant_session_id: assistantSessionId, crew_id: crewId, page: String(body.page ?? '').slice(0, 80), category: String(body.category ?? '개선 의견').slice(0, 50), message })
  if (error) throw error
  return { ok: true }
}

async function updateFeedback(req: Request, body: Json) {
  await requireExecutive(req)
  const status = String(body.status)
  if (!['new', 'reviewing', 'done'].includes(status)) throw new Error('처리 상태가 올바르지 않습니다.')
  const { error } = await admin.from('feedback_items').update({ status, updated_at: new Date().toISOString() }).eq('id', String(body.id ?? ''))
  if (error) throw error
  return { ok: true }
}

async function handleRequest(req: Request) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req.headers.get('origin')) })
  if (req.method !== 'POST') return fail(req, 'POST 요청만 지원합니다.', 405)
  try {
    const body = await req.json() as Json
    const action = String(body.action ?? '')
    const handlers: Record<string, () => Promise<unknown>> = {
      'find-login-teachers': () => findLoginCards(body.name, body.role),
      'list-login-teachers': () => listLoginCards(body.role),
      'teacher-enter': () => teacherEnter(body.teacherId),
      'teacher-login': () => teacherLogin(body.teacherId, body.pin),
      'teacher-first-setup': () => teacherFirstSetup(body.teacherId, body.phoneLast4, body.pin),
      'get-profile': () => getProfile(req),
      'teacher-change-pin': () => changeOwnPin(req, body),
      'push-config': () => pushConfig(req),
      'push-subscribe': () => subscribePush(req, body),
      'push-unsubscribe': () => unsubscribePush(req, body),
      'get-attendance': () => getAttendance(req, body),
      'mark-attendance': () => markAttendance(req, body),
      'mark-attendance-bulk': () => markAttendanceBulk(req, body),
      'assistant-invite': () => issueAssistantInvite(req, body),
      'assistant-start': () => assistantStart(body),
      'assistant-correct-name': () => correctAssistantName(body),
      'assistant-mark-attendance': () => assistantMark(body),
      'assistant-mark-attendance-bulk': () => assistantMarkBulk(body),
      'update-attendance-details': () => updateAttendanceDetails(req, body),
      'assistant-update-attendance-details': () => updateAttendanceDetails(req, body, true),
      'add-student': () => addStudent(req, body),
      'set-membership-status': () => setMembershipStatus(req, body),
      'dashboard': () => dashboard(req, body),
      'attendance-events': () => attendanceEvents(req, body),
      'admin-workspace': () => adminWorkspace(req),
      'admin-reminder-status': () => reminderStatus(req, body),
      'admin-send-attendance-reminder': () => sendAttendanceReminder(req, body),
      'submit-feedback': () => submitFeedback(req, body),
      'admin-update-feedback': () => updateFeedback(req, body),
      'admin-create-announcement': () => createAnnouncement(req, body),
      'admin-create-custom-field': () => createCustomField(req, body),
      'admin-create-user': () => createUser(req, body),
      'admin-import-roster': () => importRoster(req, body),
      'admin-roster-preview': () => annualRoster(req, body),
      'admin-roster-apply': () => annualRoster(req, body, true),
      'get-student-registry': () => studentRegistry(req, body),
      'save-student-registry': () => studentRegistry(req, body, true),
      'admin-registry-export': () => exportStudentRegistry(req),
      'admin-reset-pin': () => resetPin(req, body),
      'admin-manage-crew': () => manageCrew(req, body),
      'admin-manage-student': () => manageStudent(req, body),
      'admin-manage-user': () => manageUser(req, body),
      'bootstrap-executive': () => createUser(req, body, true),
    }
    if (!Object.hasOwn(handlers, action)) return fail(req, '지원하지 않는 요청입니다.', 404)
    return reply(req, await handlers[action]())
  } catch (error) {
    if (!(error instanceof Error)) console.error('crew-api database or service error', (error as { code?: string } | null)?.code ?? 'unknown')
    return fail(req, error instanceof Error ? error.message : '요청 처리 중 오류가 발생했습니다.', 400)
  }
}

// Supabase Dashboard's current Edge Function editor expects the module-style
// fetch entry point. Keeping the request handler separate also makes the same
// source straightforward to exercise in local checks.
export default { fetch: handleRequest }
