import { csvRows, pdfTableRows, textValue } from './rosterParse'

export async function readRosterFile(file: File) {
  if (!file.size || file.size > 12_000_000) throw new Error('비어 있거나 12MB를 넘는 파일입니다.')
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension === 'csv') return { fileName: file.name, tables: [csvRows(await file.text())] }
  if (extension === 'xlsx') {
    const { default: readExcel, readSheetNames } = await import('read-excel-file')
    const sheets = await readSheetNames(file)
    if (sheets.length > 25) throw new Error('시트가 너무 많습니다. 명단 시트만 남겨주세요.')
    const tables = []
    for (const sheet of sheets) tables.push((await readExcel(file, { sheet })).map((row) => row.map(textValue)))
    return { fileName: file.name, tables }
  }
  if (extension === 'pdf') {
    const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ])
    const mapUrls = import.meta.glob('/node_modules/pdfjs-dist/cmaps/{*KSC*,*Korea*}.bcmap', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
    GlobalWorkerOptions.workerSrc = workerUrl
    class KoreanCMapReader {
      async fetch({ name }: { name: string }) {
        const url = mapUrls['/node_modules/pdfjs-dist/cmaps/' + name + '.bcmap']
        if (!url) throw new Error('지원되지 않는 PDF 글꼴입니다.')
        const response = await fetch(url)
        if (!response.ok) throw new Error('PDF 한글 글꼴 자료를 불러오지 못했습니다.')
        return { cMapData: new Uint8Array(await response.arrayBuffer()), isCompressed: true }
      }
    }
    const job = getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true, useWorkerFetch: false,
      CMapReaderFactory: KoreanCMapReader } as Parameters<typeof getDocument>[0])
    try {
      const doc = await job.promise
      if (doc.numPages > 80) throw new Error('PDF가 너무 깁니다. 학생과 교사 명단 페이지만 선택해주세요.')
      const pages = []
      for (let index = 1; index <= doc.numPages; index += 1) {
        const page = await doc.getPage(index)
        const content = await page.getTextContent()
        pages.push({ width: page.view[2] - page.view[0], items: content.items.filter((item) => 'str' in item) })
        page.cleanup()
      }
      const tables = pdfTableRows(pages)
      if (!tables[0]?.length) throw new Error('읽을 수 있는 교적부 표가 없습니다. 텍스트 PDF, XLSX 또는 CSV 양식을 사용해주세요.')
      return { fileName: file.name, tables }
    } finally { await job.destroy() }
  }
  throw new Error('PDF, XLSX, CSV 파일을 선택해주세요.')
}
