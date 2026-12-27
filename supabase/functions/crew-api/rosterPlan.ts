// 올린 명단과 현재 명단을 비교해 무엇을 바꿀지 정한다. 서버와 연습 화면, 테스트가 함께 쓴다.
export type Role = 'teacher' | 'executive'
export type RosterStaff = { name: string; role?: Role }
export type RosterCrew = { name: string; teacherName: string; assistants?: string[]; students: string[]; from?: Record<string, string> }
// staff가 null이면 교사 명단을, crews가 null이면 크루와 학생을 그대로 둔다.
export type RosterInput = { year: number; staff: RosterStaff[] | null; crews: RosterCrew[] | null }
export type RosterState = {
  revision: string
  staff: Array<{ id: string; name: string; role: Role; active: boolean }>
  crews: Array<{ id: string; name: string; year: number; active: boolean }>
  assignments: Array<{ crewId: string; profileId: string; primary: boolean }>
  students: Array<{ id: string; studentId: string; crewId: string; name: string; status: string }>
}
export type RosterPlan = {
  staff: Array<{ id: string; name: string; role: Role; active: boolean }>
  crews: Array<{ id: string; name: string; year: number }>
  endCrews: string[]
  assignments: Array<{ crewId: string; profileId: string; primary: boolean }>
  moves: Array<{ id: string; crewId: string; sort: number }>
  adds: Array<{ name: string; crewId: string; sort: number }>
  leaves: string[]
}
export type RosterChanges = {
  year: number
  newYear: boolean
  staffAdded: string[]
  staffRemoved: string[]
  roleChanges: Array<{ name: string; role: Role }>
  crews: Array<{ name: string; teacherName: string; assistants: string[]; students: number; isNew: boolean }>
  crewsEnded: string[]
  studentsAdded: Array<{ name: string; crew: string }>
  studentsMoved: Array<{ name: string; from: string; to: string }>
  studentsLeft: Array<{ name: string; crew: string }>
  studentsKept: number
  total: number
}

export const ADMIN_NAME = '임원 관리자'
export const nameKey = (value: string) => value.normalize('NFC').replace(/\s+/g, '').toLocaleLowerCase('ko-KR')
// 동명이인 구분 글자(a, b, c)를 뗀 이름
export const baseKey = (value: string) => nameKey(value).replace(/[a-z]$/, '')
const isNewcomers = (name: string) => nameKey(name) === '새가족'

export function findPerson<T extends { name: string }>(people: T[], name: string): T | undefined {
  const exact = people.filter((person) => nameKey(person.name) === nameKey(name))
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) throw new Error(name + ' 선생님이 두 명 이상입니다. 이름 뒤에 a, b를 붙여 구분해주세요.')
  const similar = people.filter((person) => baseKey(person.name) === baseKey(name))
  // 한쪽에만 구분 글자가 있을 때만 같은 사람으로 본다.
  const oneSided = similar.filter((person) => nameKey(person.name) === baseKey(person.name) || nameKey(name) === baseKey(name))
  return similar.length === 1 && oneSided.length === 1 ? oneSided[0] : undefined
}

export function planRoster(input: RosterInput, state: RosterState, actorId: string, newId: () => string): { plan: RosterPlan; changes: RosterChanges } {
  const activeCrews = state.crews.filter((crew) => crew.active)
  const currentYear = Math.max(0, ...activeCrews.map((crew) => crew.year))
  const year = input.crews ? input.year : currentYear
  if (input.crews && year < currentYear) throw new Error(`지금 운영 중인 ${currentYear}년보다 앞선 연도로는 바꿀 수 없습니다.`)
  const crewName = new Map(state.crews.map((crew) => [crew.id, crew.name]))

  // 1. 교사
  const roster = state.staff.map((person) => ({ ...person }))
  const staffAdded: string[] = [], staffRemoved: string[] = []
  const roleChanges: RosterChanges['roleChanges'] = []
  if (input.staff) {
    const listed = new Set<string>()
    for (const item of input.staff) {
      const found = findPerson(roster.filter((person) => person.active), item.name) ?? findPerson(roster, item.name)
      if (found) {
        if (listed.has(found.id)) throw new Error(item.name + ' 선생님이 명단에 두 번 나옵니다.')
        listed.add(found.id)
        if (!found.active) { found.active = true; staffAdded.push(found.name) }
        const role = found.id === actorId ? found.role : item.role ?? found.role
        if (role !== found.role) { found.role = role; roleChanges.push({ name: found.name, role }) }
      } else {
        const person = { id: newId(), name: item.name, role: item.role ?? 'teacher' as Role, active: true }
        roster.push(person)
        listed.add(person.id)
        staffAdded.push(person.name)
      }
    }
    for (const person of roster) {
      if (!person.active || listed.has(person.id) || person.id === actorId || person.name === ADMIN_NAME) continue
      person.active = false
      staffRemoved.push(person.name)
    }
  }
  // 편성표에 담당으로 적혔는데 교사 명단에 없는 사람은 담당교사로 넣는다. 미리보기에 '새로 들어오는 교사'로 보인다.
  for (const name of input.crews?.flatMap((crew) => [crew.teacherName, ...(crew.assistants ?? [])]).filter(Boolean) ?? []) {
    if (findPerson(roster.filter((person) => person.active), name)) continue
    const old = findPerson(roster, name)
    if (old) {
      old.active = true
      const removed = staffRemoved.indexOf(old.name)
      if (removed >= 0) staffRemoved.splice(removed, 1)
      else staffAdded.push(old.name)
    } else {
      roster.push({ id: newId(), name, role: 'teacher', active: true })
      staffAdded.push(name)
    }
  }
  const activeStaff = roster.filter((person) => person.active)
  if (!activeStaff.some((person) => person.role === 'executive')) throw new Error('임원이 한 명도 남지 않습니다. 교사 명단에 임원을 넣어주세요.')
  const before = new Map(state.staff.map((person) => [person.id, person]))
  const staff = roster.filter((person) => {
    const old = before.get(person.id)
    return !old || old.active !== person.active || old.role !== person.role
  })

  // 2. 크루와 담당교사
  const activeIds = new Set(activeStaff.map((person) => person.id))
  const plan: RosterPlan = { staff, crews: [], endCrews: [], moves: [], adds: [], leaves: [],
    assignments: state.assignments.filter((item) => activeIds.has(item.profileId)) }
  const changes: RosterChanges = { year, newYear: year > currentYear, staffAdded, staffRemoved, roleChanges, crews: [], crewsEnded: [],
    studentsAdded: [], studentsMoved: [], studentsLeft: [], studentsKept: state.students.length, total: state.students.length }
  if (!input.crews) return { plan, changes }

  const crews = input.crews.map((crew) => ({ ...crew }))
  const teacherOf = new Map(state.assignments.filter((item) => item.primary).map((item) => [item.crewId, before.get(item.profileId)?.name ?? '']))
  // 새가족은 명단에 없어도 그대로 이어간다.
  const newcomers = activeCrews.find((crew) => isNewcomers(crew.name))
  if (newcomers && !crews.some((crew) => isNewcomers(crew.name))) crews.push({ name: newcomers.name, teacherName: '', students: [] })
  const keepNewcomers = !!newcomers && !input.crews.some((crew) => isNewcomers(crew.name))

  const assigned = new Map<string, string>()
  plan.assignments = []
  const targets = crews.map((crew) => {
    const old = state.crews.find((item) => item.year === year && nameKey(item.name) === nameKey(crew.name))
    const target = { id: old?.id ?? newId(), name: old?.name ?? crew.name, year }
    if (plan.crews.some((item) => item.id === target.id) || plan.crews.some((item) => nameKey(item.name) === nameKey(target.name))) throw new Error(crew.name + '가 명단에 두 번 나옵니다.')
    plan.crews.push(target)
    if (!crew.teacherName && !isNewcomers(crew.name)) throw new Error(crew.name + '의 담당교사를 선택해주세요.')
    const people = [crew.teacherName, ...(crew.assistants ?? [])].filter(Boolean).map((name) => {
      const person = findPerson(activeStaff, name)
      if (!person) throw new Error(`${crew.name}의 ${name} 선생님을 찾지 못했습니다.`)
      const other = assigned.get(person.id)
      if (other) throw new Error(`${person.name} 선생님이 ${other}와 ${crew.name}에 함께 배정되어 있습니다.`)
      assigned.set(person.id, crew.name)
      return person
    })
    people.forEach((person, index) => plan.assignments.push({ crewId: target.id, profileId: person.id, primary: index === 0 }))
    changes.crews.push({ name: target.name, teacherName: people[0]?.name ?? '', assistants: people.slice(1).map((person) => person.name),
      students: crew.students.length, isNew: !old?.active })
    return target
  })
  const targetIds = new Set(targets.map((crew) => crew.id))
  for (const crew of activeCrews) if (!targetIds.has(crew.id)) { plan.endCrews.push(crew.id); changes.crewsEnded.push(crew.name) }

  // 3. 학생: 이름으로 잇고, 동명이인은 기존 크루로 구분한다.
  type Incoming = { name: string; from: string; index: number; sort: number; match?: RosterState['students'][number] }
  const incoming: Incoming[] = crews.flatMap((crew, index) => crew.students.map((name, sort) => ({ name, from: crew.from?.[name] ?? '', index, sort })))
  const free = new Set(state.students)
  const candidates = (name: string) => [...free].filter((student) => nameKey(student.name) === nameKey(name))
  const take = (item: Incoming, student: RosterState['students'][number]) => { item.match = student; free.delete(student) }
  for (const item of incoming) {
    const hint = nameKey(item.from || crews[item.index].name)
    const hits = candidates(item.name).filter((student) => nameKey(crewName.get(student.crewId) ?? '') === hint
      || (!!item.from && baseKey(teacherOf.get(student.crewId) ?? '') + '크루' === hint))
    if (hits.length === 1) take(item, hits[0])
  }
  for (const item of incoming) {
    if (item.match) continue
    const found = candidates(item.name)
    if (!found.length) continue
    const rivals = incoming.filter((other) => !other.match && nameKey(other.name) === nameKey(item.name))
    if (found.length > 1 || rivals.length > 1) {
      throw new Error(`${item.name} 학생이 두 명 이상이라 누구인지 알 수 없습니다. '기존 크루' 칸에 지금 크루를 적거나 이름 뒤에 a, b를 붙여주세요.`)
    }
    take(item, found[0])
  }
  changes.studentsKept = 0
  for (const item of incoming) {
    const target = targets[item.index]
    if (!item.match) {
      plan.adds.push({ name: item.name, crewId: target.id, sort: item.sort })
      changes.studentsAdded.push({ name: item.name, crew: target.name })
    } else if (item.match.crewId === target.id) changes.studentsKept += 1
    else {
      const from = crewName.get(item.match.crewId) ?? ''
      plan.moves.push({ id: item.match.id, crewId: target.id, sort: item.sort })
      if (nameKey(from) === nameKey(target.name)) changes.studentsKept += 1
      else changes.studentsMoved.push({ name: item.match.name, from, to: target.name })
    }
  }
  for (const student of free) {
    if (keepNewcomers && student.crewId === newcomers!.id) {
      const target = targets[targets.length - 1]
      if (target.id !== student.crewId) plan.moves.push({ id: student.id, crewId: target.id, sort: plan.moves.length })
      changes.studentsKept += 1
      changes.crews[changes.crews.length - 1].students += 1
      continue
    }
    plan.leaves.push(student.id)
    changes.studentsLeft.push({ name: student.name, crew: crewName.get(student.crewId) ?? '' })
  }
  changes.total = changes.studentsKept + changes.studentsMoved.length + changes.studentsAdded.length
  return { plan, changes }
}
