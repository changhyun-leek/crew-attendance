// 명단 편집판에서 한 번에 하나씩 고치는 일을 계획으로 바꾼다. 서버와 화면이 함께 쓴다.
import { ADMIN_NAME, nameKey, type Role, type RosterPlan, type RosterState } from './rosterPlan.ts'

export type LeftStudent = { id: string; studentId: string; name: string; crew: string }
export type BoardState = RosterState & { left: LeftStudent[] }
export type RosterEdit =
  | { kind: 'add-teacher'; name: string; crewId?: string; role?: Role }
  | { kind: 'place-teacher'; profileId: string; crewId: string | null; mode?: 'swap' | 'join' }
  | { kind: 'remove-teacher'; profileId: string }
  | { kind: 'set-role'; profileId: string; role: Role }
  | { kind: 'add-student'; name: string; crewId: string }
  | { kind: 'move-student'; membershipId: string; crewId: string }
  | { kind: 'remove-student'; membershipId: string }
  | { kind: 'restore-student'; membershipId: string; crewId: string }
  | { kind: 'add-crew'; name: string }
  | { kind: 'rename-crew'; crewId: string; name: string }
  | { kind: 'end-crew'; crewId: string }

const STALE = '그사이 명단이 바뀌었습니다. 화면을 새로 불러왔으니 다시 해주세요.'
export const isNewcomerCrew = (name: string) => nameKey(name) === '새가족'

export function planEdit(edit: RosterEdit, state: BoardState, actorId: string, newId: () => string): { plan: RosterPlan; label: string } {
  const activePeople = state.staff.filter((person) => person.active)
  const activeIds = new Set(activePeople.map((person) => person.id))
  let assignments = state.assignments.filter((item) => activeIds.has(item.profileId)).map((item) => ({ ...item }))
  const plan: RosterPlan = { staff: [], crews: [], endCrews: [], assignments: [], moves: [], adds: [], leaves: [] }

  const crewOf = (id: string) => {
    const crew = state.crews.find((item) => item.id === id && item.active)
    if (!crew) throw new Error(STALE)
    return crew
  }
  const personOf = (id: string) => {
    const person = activePeople.find((item) => item.id === id)
    if (!person) throw new Error(STALE)
    return person
  }
  const studentOf = (id: string) => {
    const student = state.students.find((item) => item.id === id)
    if (!student) throw new Error(STALE)
    return student
  }
  const clean = (value: string, what: string, min: number) => {
    const name = value.normalize('NFC').trim().replace(/\s+/g, ' ')
    if (name.length < min || name.length > 30) throw new Error(`${what} 이름을 ${min}자 이상 30자 이하로 적어주세요.`)
    return name
  }
  const nextSort = (crewId: string) => state.students.filter((item) => item.crewId === crewId).length
  const teachable = (crewId: string) => {
    const crew = crewOf(crewId)
    if (isNewcomerCrew(crew.name)) throw new Error('새가족에는 담당교사를 두지 않습니다.')
    return crew
  }
  const done = (label: string) => {
    // 담당교사가 빠진 크루는 함께 맡던 선생님이 이어받는다.
    for (const crewId of new Set(assignments.map((item) => item.crewId))) {
      const people = assignments.filter((item) => item.crewId === crewId)
      if (!people.some((item) => item.primary)) people[0].primary = true
    }
    plan.assignments = assignments
    return { plan, label }
  }
  const crewNameFree = (name: string, exceptId?: string) => {
    const year = Math.max(0, ...state.crews.filter((crew) => crew.active).map((crew) => crew.year))
    return { year, same: state.crews.find((crew) => crew.id !== exceptId && crew.year === year && nameKey(crew.name) === nameKey(name)) }
  }

  switch (edit.kind) {
    case 'add-teacher': {
      const name = clean(edit.name, '선생님', 2)
      const crew = edit.crewId ? teachable(edit.crewId) : null
      if (activePeople.some((person) => nameKey(person.name) === nameKey(name))) throw new Error(`${name} 선생님은 이미 명단에 있습니다. 이름이 같은 다른 분이면 이름 뒤에 b를 붙여주세요.`)
      const old = state.staff.find((person) => nameKey(person.name) === nameKey(name))
      const person = { id: old?.id ?? newId(), name: old?.name ?? name, role: edit.role ?? 'teacher' as Role, active: true }
      plan.staff.push(person)
      if (crew) assignments.push({ crewId: crew.id, profileId: person.id, primary: !assignments.some((item) => item.crewId === crew.id && item.primary) })
      return done(`${person.name} 선생님 ${old ? '다시 ' : ''}추가${crew ? ` (${crew.name})` : ''}`)
    }
    case 'place-teacher': {
      const person = personOf(edit.profileId)
      const mine = assignments.find((item) => item.profileId === person.id)
      if (mine && mine.crewId === edit.crewId) throw new Error('이미 이 크루를 맡고 있습니다.')
      assignments = assignments.filter((item) => item.profileId !== person.id)
      if (!edit.crewId) return done(`${person.name} 선생님을 크루에서 뺌`)
      const crew = teachable(edit.crewId)
      const current = assignments.find((item) => item.crewId === crew.id && item.primary)
      if (current && edit.mode !== 'join') {
        const other = personOf(current.profileId)
        assignments = assignments.filter((item) => item !== current)
        assignments.push({ crewId: crew.id, profileId: person.id, primary: true })
        if (mine) assignments.push({ crewId: mine.crewId, profileId: other.id, primary: mine.primary })
        return done(mine ? `${person.name} ↔ ${other.name} 선생님 자리 바꿈` : `${crew.name} 담당 ${other.name} → ${person.name}`)
      }
      assignments.push({ crewId: crew.id, profileId: person.id, primary: !current })
      return done(`${person.name} 선생님 → ${crew.name}`)
    }
    case 'remove-teacher': {
      const person = personOf(edit.profileId)
      if (person.id === actorId) throw new Error('지금 들어와 있는 본인은 뺄 수 없습니다. 다른 임원에게 부탁해주세요.')
      if (person.name === ADMIN_NAME) throw new Error('임원 관리자는 비상용이라 뺄 수 없습니다.')
      if (!activePeople.some((item) => item.role === 'executive' && item.id !== person.id)) throw new Error('임원이 한 명은 있어야 합니다.')
      plan.staff.push({ ...person, active: false })
      assignments = assignments.filter((item) => item.profileId !== person.id)
      return done(`${person.name} 선생님 뺌`)
    }
    case 'set-role': {
      const person = personOf(edit.profileId)
      if (person.id === actorId) throw new Error('본인의 역할은 다른 임원이 바꿔야 합니다.')
      if (person.name === ADMIN_NAME) throw new Error('임원 관리자의 역할은 바꿀 수 없습니다.')
      if (edit.role !== 'teacher' && edit.role !== 'executive') throw new Error('역할을 확인해주세요.')
      plan.staff.push({ ...person, role: edit.role })
      return done(`${person.name} 선생님 → ${edit.role === 'executive' ? '임원' : '담당교사'}`)
    }
    case 'add-student': {
      const crew = crewOf(edit.crewId)
      const name = clean(edit.name, '학생', 2)
      const same = state.students.find((student) => nameKey(student.name) === nameKey(name))
      if (same) throw new Error(`${name} 학생은 이미 ${crewOf(same.crewId).name}에 있습니다. 이름이 같은 다른 학생이면 이름 뒤에 b를 붙여주세요.`)
      plan.adds.push({ name, crewId: crew.id, sort: nextSort(crew.id) })
      return done(`${name} 학생 추가 (${crew.name})`)
    }
    case 'move-student': {
      const student = studentOf(edit.membershipId)
      const crew = crewOf(edit.crewId)
      if (student.crewId === crew.id) throw new Error('이미 이 크루에 있습니다.')
      plan.moves.push({ id: student.id, crewId: crew.id, sort: nextSort(crew.id) })
      return done(`${student.name} 학생 ${crewOf(student.crewId).name} → ${crew.name}`)
    }
    case 'remove-student': {
      const student = studentOf(edit.membershipId)
      plan.leaves.push(student.id)
      return done(`${student.name} 학생 뺌 (${crewOf(student.crewId).name})`)
    }
    case 'restore-student': {
      const student = state.left.find((item) => item.id === edit.membershipId)
      if (!student) throw new Error(STALE)
      const crew = crewOf(edit.crewId)
      plan.moves.push({ id: student.id, crewId: crew.id, sort: nextSort(crew.id) })
      return done(`${student.name} 학생 다시 추가 (${crew.name})`)
    }
    case 'add-crew': {
      const name = clean(edit.name, '크루', 2)
      const { year, same } = crewNameFree(name)
      if (same?.active) throw new Error(`${same.name}는 이미 있습니다.`)
      plan.crews.push({ id: same?.id ?? newId(), name: same?.name ?? name, year: year || new Date().getFullYear() })
      return done(`${name} 만듦`)
    }
    case 'rename-crew': {
      const crew = crewOf(edit.crewId)
      if (isNewcomerCrew(crew.name)) throw new Error('새가족의 이름은 바꿀 수 없습니다.')
      const name = clean(edit.name, '크루', 2)
      if (name === crew.name) throw new Error('지금 이름과 같습니다.')
      if (isNewcomerCrew(name) || crewNameFree(name, crew.id).same) throw new Error(`${name}라는 이름은 올해 이미 쓰였습니다. 다른 이름을 적어주세요.`)
      plan.crews.push({ id: crew.id, name, year: crew.year })
      return done(`크루 이름 ${crew.name} → ${name}`)
    }
    case 'end-crew': {
      const crew = crewOf(edit.crewId)
      if (isNewcomerCrew(crew.name)) throw new Error('새가족은 없앨 수 없습니다.')
      if (state.students.some((student) => student.crewId === crew.id)) throw new Error('학생이 남아 있습니다. 학생을 먼저 다른 크루로 옮겨주세요.')
      plan.endCrews.push(crew.id)
      assignments = assignments.filter((item) => item.crewId !== crew.id)
      return done(`${crew.name} 없앰`)
    }
    default:
      throw new Error('지원하지 않는 작업입니다.')
  }
}

// 서버 답을 기다리는 동안과 연습 화면에서 결과를 미리 보여준다.
export function applyPlan(state: BoardState, plan: RosterPlan, newId: () => string): BoardState {
  const upsert = <T extends { id: string }>(items: T[], changed: T[]) => [
    ...items.map((item) => changed.find((next) => next.id === item.id) ?? item), ...changed.filter((next) => !items.some((item) => item.id === next.id))]
  const crews = upsert(state.crews, plan.crews.map((crew) => ({ ...crew, active: true })))
    .map((crew) => plan.endCrews.includes(crew.id) ? { ...crew, active: false } : crew)
  const crewName = (id: string) => crews.find((crew) => crew.id === id)?.name ?? ''
  const gone = new Set([...plan.leaves, ...plan.moves.map((move) => move.id)])
  const moved = plan.moves.flatMap((move) => {
    const from = state.students.find((item) => item.id === move.id)
    const back = state.left.find((item) => item.id === move.id)
    const source = from ?? back
    return source ? [{ id: newId(), studentId: source.studentId, crewId: move.crewId, name: source.name, status: from?.status ?? 'active' }] : []
  })
  return {
    ...state, crews, staff: upsert(state.staff, plan.staff), assignments: plan.assignments,
    students: [...state.students.filter((item) => !gone.has(item.id)), ...moved,
      ...plan.adds.map((item) => ({ id: newId(), studentId: newId(), crewId: item.crewId, name: item.name, status: 'active' }))],
    left: [...state.students.filter((item) => plan.leaves.includes(item.id)).map((item) => ({ id: item.id, studentId: item.studentId, name: item.name, crew: crewName(item.crewId) })),
      ...state.left.filter((item) => !gone.has(item.id))],
  }
}
