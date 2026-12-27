import { baseKey } from '../../supabase/functions/crew-api/rosterPlan'
import type { AnnualCrew } from '../types'

// 교회에서 쓰는 편성표: '27년 ○○크루' 머리글 아래에 학생이 이어지고 첫 열에는 지난해 크루가 있다.
const TITLE = '(?:선생님|부감님|부장님|총무님|전도사님|목사님)'
const compact = (value: string) => value.replace(/\s+/g, '')

type Section = { year: number; crew: AnnualCrew | null; expected: number; line: number }

function sectionHeader(row: string[]) {
  if (!row.some((cell) => compact(cell) === '이름')) return null
  const match = compact(row[0] ?? '').match(/^(\d{2}|\d{4})년(.*)$/)
  if (!match || match[2] === '크루') return null
  const count = match[2].match(/\((\d+)명?\)/)
  const people = match[2].replace(/\([^)]*\)/g, '').split(/[+\-–&,/]/).map((part) => part.replace(/크루$/, '')).filter(Boolean)
  return { year: 2000 + Number(match[1]) % 100, people, expected: count ? Number(count[1]) : 0 }
}

export function hasSections(rows: string[][]) {
  return rows.some((row) => (sectionHeader(row)?.people.length ?? 0) > 0)
}

export function parseSections(tables: string[][][]) {
  const crews: AnnualCrew[] = []
  const issues: string[] = []
  const notes: string[] = []
  const years: number[] = []
  const sections: Array<Section & { label: string; read: number }> = []

  function open(people: string[]): AnnualCrew {
    const name = people[0] + '크루'
    const found = crews.find((crew) => crew.name === name)
    if (found) return found
    const crew: AnnualCrew = { name, teacherName: people[0], assistants: people.slice(1), students: [], from: {} }
    crews.push(crew)
    return crew
  }

  for (const rows of tables) {
    let columns = { name: 1, age: -1, grade: -1 }
    let section: (typeof sections)[number] | null = null
    for (const [index, row] of rows.entries()) {
      const header = sectionHeader(row)
      if (header) {
        const find = (label: string) => row.findIndex((cell) => compact(cell).startsWith(label))
        columns = { name: row.findIndex((cell) => compact(cell) === '이름'), age: find('나이'), grade: find('학년') }
        section = { year: header.year, crew: header.people.length ? open(header.people) : null, expected: header.expected, line: index + 1, label: row[0], read: 0 }
        sections.push(section)
        years.push(header.year)
        continue
      }
      const name = row[columns.name] ?? ''
      if (!section || !name) continue
      const first = row[0] ?? ''
      const previous = compact(first)
      const plain = !(row[columns.age] ?? '') && !(columns.grade >= 0 ? row[columns.grade] ?? '' : '')
      // 크루 첫 줄에 적힌 담당교사는 학생이 아니다.
      const teachers = [section.crew?.teacherName ?? '', ...(section.crew?.assistants ?? []), previous.replace(/크루$/, '')].filter(Boolean)
      if (plain && teachers.some((teacher) => baseKey(teacher) === baseKey(name))) continue
      let crew = section.crew
      if (!crew) {
        const teacher = previous.match(new RegExp('^(.{2,5}?)' + TITLE + '$'))
        if (!teacher) { issues.push(`${index + 1}행 ${name} 학생이 어느 크루인지 적혀 있지 않습니다.`); continue }
        crew = open([teacher[1]])
      }
      if (crew.students.includes(name)) { issues.push(`${crew.name}에 ${name} 학생이 두 번 나옵니다. 이름 뒤에 a, b를 붙여 구분해주세요.`); continue }
      crew.students.push(name)
      section.read += 1
      if (/크루$/.test(previous)) crew.from![name] = previous
    }
  }
  const year = Math.max(...years)
  for (const section of sections) {
    if (section.year !== year) notes.push(`'${section.label}'은 연도가 다르게 적혀 있지만 ${year}년 크루로 읽었습니다.`)
    if (section.expected && section.expected !== section.read) notes.push(`'${section.label}'에는 ${section.expected}명이라고 적혀 있는데 ${section.read}명이 있습니다.`)
  }
  return { crews, issues, notes, year }
}

// 한글 문서나 사진에서 복사한 교사 명단 글을 읽는다.
export function parseStaffText(text: string) {
  const staff = new Map<string, { name: string; role?: 'teacher' | 'executive' }>()
  let role: 'teacher' | 'executive' | undefined
  let started = false
  const skip = /^(교역자|임원|마하나임|크루별|교사|중등부|고등부|보조|보조교사|명단|청소년부|부장|부감|총무|회계|서기|전도사|목사|간사|선생님|담당교사|크루교사|임원교사|이름|역할|구분|총|명)$/
  for (const raw of text.normalize('NFC').split(/\r?\n/)) {
    const line = raw.replace(/\([^)]*\)/g, ' ').replace(/임\s+원/g, '임원')
    if (/교역자|임원/.test(line)) { role = 'executive'; started = true }
    else if (/마하나임/.test(line)) { role = undefined; started = true }
    else if (/크루별|교사|중등부|고등부|보조/.test(line) && !/명단/.test(line)) { role = 'teacher'; started = true }
    if (!started) continue
    const words = line.replace(/(^|\s)([가-힣])\s+([가-힣])(?=\s|$)/g, '$1$2$3').split(/[\s,:·|/\-–]+|\d+\s*[.)]/).map((word) => word.trim()).filter(Boolean)
    for (const word of words) {
      if (skip.test(word) || !/^[가-힣]{2,4}[a-zA-Z]?$/.test(word)) continue
      const old = staff.get(word)
      // 임원이 교사를 겸하면 임원으로 둔다.
      if (!old || (!old.role && role) || role === 'executive') staff.set(word, { name: word, ...(role ? { role } : {}) })
    }
  }
  return [...staff.values()]
}
