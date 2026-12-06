export const isAndroidApp = navigator.userAgent.includes('SaebyeokiseulAndroid/')

let androidExportPort: MessagePort | undefined

if (isAndroidApp) {
  window.addEventListener('message', (event) => {
    if (event.data === 'saebyeokiseul-export-port' && event.ports.length === 1) {
      androidExportPort?.close()
      androidExportPort = event.ports[0]
      if (document.documentElement.dataset.appUpdateIdle === 'true') notifyAndroidUpdateIdle()
    }
  })
}

export function notifyAndroidUpdateIdle() {
  androidExportPort?.postMessage('attendance-update-idle')
}

export function downloadFile(filename: string, blob: Blob): void {
  if (isAndroidApp) {
    const port = androidExportPort
    if (!port) {
      window.alert('파일 저장 기능을 준비하고 있습니다. 잠시 후 다시 시도해주세요.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => port.postMessage(JSON.stringify({ filename, dataUrl: reader.result }))
    reader.onerror = () => window.alert('이 파일을 저장하지 못했습니다. 다시 시도해주세요.')
    reader.readAsDataURL(blob)
    return
  }

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
