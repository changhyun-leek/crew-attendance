import type { AnnualCrew, AnnualTeacher } from '../types'
import { hasSections, parseSections } from './rosterSections'

type Rows = string[][]
type InputTables = { fileName: string; tables: Rows[] }
type Header = { name: number; crew: number; currentCrew: boolean; teacher: number; assistant: number; previous: number; role: number; group: number; phone: number; lastFour: boolean }
export const textValue = (value: unknown) => value == null ? '' : String(value).normalize('NFC').trim().replace(/\s+/g, ' ')
const key = (value: string) => value.replace(/\s+/g, '').toLocaleLowerCase('ko-KR')
const personName = (value: string) => /^[\p{L}][\p{L}\p{N} .·()-]{0,29}$/u.test(value)
const executiveRoles = new Set(['임원', '임원교사', '전도사', '목사', '간사', '부장', '부감', '총무', '회계', '서기', '총무/마하나임', 'executive'])
const teacherRoles = new Set(['교사', '담당교사', '크루교사', '보조교사', '교사/보조교사', '마하나임', 'teacher'])

export function rosterHeader(row: string[]): Header | null {
  const headings = row.map(key)
  const find = (options: string[]) => headings.findIndex((cell) => options.includes(cell))
  const name = find(['이름', '성명', '학생명', '교사명'])
  if (name < 0) return null
  const numberedCrews = headings.flatMap((label, index) => /^\d{2,4}년크루$/.test(label) ? [{ index, year: Number(label.split('년')[0]) % 100 }] : [])
  numberedCrews.sort((a, b) => b.year - a.year)
  const crew = find(['크루','크루명','소속크루'])
  const teacher = find(['담당교사','담당교사이름','담당선생님'])
  const assistant = find(['보조교사','함께하는교사'])
  const previous = find(['기존크루','지난크루'])
  const group = find(['구분','대상'])
  const role = headings.findIndex((label) => ['직책','역할','교사구분','교사'].includes(label) || /^\d{2,4}년교사$/.test(label))
  const phone = find(['휴대전화끝4자리','휴대폰끝4자리','전화끝4자리','휴대전화','핸드폰','휴대폰','연락처'])
  if (crew < 0 && !numberedCrews.length && role < 0 && group < 0) return null
  return { name, crew: crew >= 0 ? crew : numberedCrews[0]?.index ?? -1, currentCrew: crew < 0 && numberedCrews.length > 0, teacher, assistant, previous, role, group, phone, lastFour: headings[phone]?.endsWith('끝4자리') || false }
}

export function csvRows(source: string): Rows {
  const text = source.replace(/^\uFEFF/, '')
  const separator = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ','
  const rows: Rows = []
  let row: string[] = [], field = '', quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index += 1 }
      else quoted = !quoted
    } else if (!quoted && (char === separator || char === '\n' || char === '\r')) {
      row.push(field)
      field = ''
      if (char !== separator) {
        rows.push(row)
        row = []
        if (char === '\r' && text[index + 1] === '\n') index += 1
      }
    } else field += char
  }
  if (quoted) throw new Error('CSV에서 닫히지 않은 따옴표를 찾았습니다.')
  if (field || row.length) rows.push([...row, field])
  return rows
}

export function parseRoster(input: InputTables[]) {
  const sectional = input.map((file) => ({ ...file, tables: file.tables.filter(hasSections) })).filter((file) => file.tables.length)
  // 편성표가 있는 파일의 나머지 시트(학년별 목록, 진급자 등)는 읽지 않는다.
  const files = input.filter((file) => !file.tables.some(hasSections))
  const sections = sectional.length ? parseSections(sectional.flatMap((file) => file.tables)) : null
  const staff = new Map<string, AnnualTeacher>()
  const crews = new Map<string, AnnualCrew>()
  const issues: string[] = [...(sections?.issues ?? [])]
  const notes = [...(sections?.notes ?? [])]
  for (const file of sectional) {
    const skipped = input.find((item) => item.fileName === file.fileName)!.tables.length - file.tables.length
    if (skipped) notes.push(`${file.fileName}에서 크루 편성표가 아닌 시트 ${skipped}개는 읽지 않았습니다.`)
  }
  const teachingRows = new Set<string>()
  const builtIn = (name: string) => key(name) === '새가족'

  function addStaff(name: string, role: AnnualTeacher['role'], phoneLast4: string, explicit: boolean, location: string) {
    const previous = staff.get(name)
    if (explicit && teachingRows.has(name)) {
      if (previous?.role !== role || (previous.phoneLast4 && phoneLast4 && previous.phoneLast4 !== phoneLast4)) {
        issues.push(location + ' 교사 이름의 역할 또는 확인 번호가 서로 다릅니다. 동명이인을 구분해주세요.')
      }
      return
    }
    if (explicit) teachingRows.add(name)
    if (!previous || explicit || !previous.phoneLast4) staff.set(name, { name, role: explicit ? role : previous?.role ?? role, phoneLast4: phoneLast4 || previous?.phoneLast4 || '' })
  }

  for (const file of files) {
    let recognized = false
    for (const rows of file.tables) {
      let header: Header | null = null
      let currentCrew = ''
      for (const [index, source] of rows.entries()) {
        const row = source.map(textValue)
        const foundHeader = rosterHeader(row)
        if (foundHeader) { header = foundHeader; recognized = true; continue }
        if (!header) continue
        const { name: nameIndex, crew: crewIndex, teacher, assistant, previous, role, group, phone, currentCrew: legacy } = header
        const name = row[nameIndex] ?? ''
        const kind = key(row[group] ?? '')
        const crewName = row[crewIndex] || (legacy ? currentCrew : '')
        const division = key(row[role] ?? '')
        const digits = (row[phone] ?? '').replace(/\D/g, '')
        const last4 = digits.length >= 4 ? digits.slice(-4) : header.lastFour && digits ? digits.padStart(4, '0') : ''
        const location = file.fileName + ' ' + (index + 1) + '행'
        if (!name && kind !== '크루' && (crewName || !division)) continue
        if (!personName(name) && !(kind === '크루' && crewName && personName(crewName))) continue
        if ((group >= 0 && ['교사','임원','임원교사','크루교사'].includes(kind)) || (group < 0 && role >= 0 && crewIndex < 0)) {
          if (!executiveRoles.has(division) && !teacherRoles.has(division) && !['임원','임원교사'].includes(kind) && !/^\d*조?교사$/.test(division)) {
            issues.push(location + ' 교사의 직책을 확인해주세요.')
            continue
          }
          addStaff(name, executiveRoles.has(division) || ['임원','임원교사'].includes(kind) ? 'executive' : 'teacher', last4, true, location)
          continue
        }
        if (group >= 0 && !['학생', '새가족', '크루'].includes(kind)) {
          issues.push(location + ' 구분을 학생, 새가족 또는 교사로 입력해주세요.')
          continue
        }
        if (!crewName) { issues.push(location + ' 소속 크루를 넣어주세요.'); continue }
        if (legacy && !/(크루|새가족)$/.test(key(crewName))) continue
        currentCrew = crewName
        const crewKey = key(crewName)
        const old = crews.get(crewKey)
        const chosen = row[teacher] ?? ''
        const crew = old ?? { name: crewName, teacherName: '', students: [] }
        crews.set(crewKey, crew)
        const helpers = (row[assistant] ?? '').split(/[,+]/).map((value) => value.trim()).filter(Boolean)
        if (helpers.length) crew.assistants = [...new Set([...(crew.assistants ?? []), ...helpers])]
        if (chosen) {
          if (crew.teacherName && crew.teacherName !== chosen) issues.push(location + ' 담당교사 표기가 서로 다릅니다.')
          crew.teacherName = chosen
        }
        if (legacy && !old && !builtIn(crewName) && teacher < 0) {
          crew.teacherName = name
          addStaff(name, 'teacher', last4, false, location)
        } else if (kind !== '크루') {
          if (crew.students.includes(name)) issues.push(location + ' 같은 크루에 학생 이름이 중복됩니다.')
          else {
            crew.students.push(name)
            if (row[previous]) crew.from = { ...crew.from, [name]: row[previous] }
          }
        }
      }
    }
    if (!recognized) issues.push(file.fileName + '에서 학생 또는 교사 표 머리글을 찾지 못했습니다.')
  }
  if (sections && crews.size) issues.push('크루 편성표와 다른 양식의 학생 명단을 함께 올렸습니다. 학생 명단은 한 가지만 선택해주세요.')
  return { staff: [...staff.values()], crews: sections?.crews ?? [...crews.values()], issues, notes, year: sections?.year, staffListed: teachingRows.size > 0 }
}

type PdfText = { str: string; transform: number[]; width: number; height: number }
type Fragment = { text: string; x: number; right: number }
type PdfColumn = { label: string; center: number; left: number }
type PdfHeader = { columns: PdfColumn[]; width: number; tolerance: number }

function textLines(items: PdfText[]): Fragment[][] {
  const lines: Array<{ y: number; height: number; text: Fragment[] }> = []
  const sorted = items.filter((item) => item.str.trim()).sort((a,b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])
  for (const item of sorted) {
    const y = item.transform[5]
    const x = item.transform[4]
    const last = lines[lines.length - 1]
    const part = { text: textValue(item.str), x, right: x + item.width }
    if (last && last.y - y < Math.max(1.1, last.height * .3)) last.text.push(part)
    else lines.push({ y, height: item.height, text: [part] })
  }
  return lines.map((line) => line.text.sort((a,b) => a.x - b.x))
}

const pdfLabels = ['휴대전화끝4자리','휴대폰끝4자리','담당교사','도로명주소','부(연락처)','모(연락처)','생년월일','학교명','핸드폰','휴대전화','이름','성명','크루명','신급','비고','역할','직책','학년','구분']
const columnPattern = new RegExp('^(?:\\d{2,4}년(?:크루|나이|교사)|' + pdfLabels.map((item) => item.replace(/[()]/g, '\\$&')).join('|') + ')$')

function pdfHeader(line: Fragment[], width: number): PdfHeader | undefined {
  const labels: Array<{ label: string; x: number; right: number }> = []
  for (let i = 0; i < line.length; i += 1) {
    let value = key(line[i].text)
    const numeric = /^\d{2,4}(년)?$/.test(value)
    const left = line[i].x
    let right = line[i].right
    if (numeric) {
      while (!columnPattern.test(value) && i + 1 < line.length && line[i + 1].x - right < width * .008) {
        i += 1
        value += key(line[i].text)
        right = line[i].right
        if (value.length > 10) break
      }
    }
    if (columnPattern.test(value)) labels.push({ label: value, x: left, right })
  }
  if (!rosterHeader(labels.map((item) => item.label)) || !labels.some((item) => /전화|폰/.test(item.label))) return
  const columns = labels.map((item, index) => {
    const center = (item.x + item.right) / 2
    const previous = labels[index - 1]
    return { label: item.label, center, left: previous ? (previous.x + previous.right + center * 2) / 4 : Math.max(0,center - width * .04) }
  })
  return { columns, width, tolerance: width * .035 }
}

export function pdfTableRows(pages: Array<{ width: number; items: PdfText[] }>): Rows[] {
  const output: Rows = []
  let prior: PdfHeader | undefined
  for (const page of pages) {
    const lines = textLines(page.items)
    const first = lines.map((line) => pdfHeader(line, page.width)).find(Boolean)
    if (!first) { prior = undefined; continue }
    if (prior && Math.abs(prior.width - page.width) > 2) prior = undefined
    for (const line of lines) {
      const headers = pdfHeader(line, page.width)
      if (headers) { prior = headers; output.push(headers.columns.map((column) => column.label)); continue }
      if (!prior) continue
      const schema = rosterHeader(prior.columns.map((column) => column.label))
      if (!schema) continue
      const spec = prior
      const row = spec.columns.map((column, index) => {
        const right = spec.columns[index + 1]?.left ?? spec.width
        const limit = index === schema.name ? Math.min(right, column.center + spec.tolerance) : right
        return line.filter((part) => (part.x + part.right) / 2 >= column.left && (part.x + part.right) / 2 < limit)
          .map((part) => part.text).join(' ').replace(/\s+([A-Za-z])$/, '$1')
      })
      if (schema.crew >= 0 && !/(크루|새가족)$/.test(key(row[schema.crew] ?? ''))) continue
      if (schema.role >= 0 && !row[schema.role]) continue
      if (personName(row[schema.name] ?? '')) output.push(row)
    }
  }
  return [output]
}
