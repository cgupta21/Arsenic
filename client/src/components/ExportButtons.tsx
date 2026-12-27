import { useLayoutEffect, useRef, useState } from 'react'
import { Download, FileText, Loader2 } from 'lucide-react'

type Format = 'png' | 'pdf'

function bounded<T>(task: Promise<T>, signal: AbortSignal, ms: number): Promise<T> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
    const cancel = () => { finish(); reject(signal.reason) }
    const timer = setTimeout(() => { finish(); reject(new Error('Export timed out.')) }, ms)
    signal.addEventListener('abort', cancel, { once: true })
    task.then(resolve, reject).finally(finish)
  })
}

function readyImage(img: HTMLImageElement, signal: AbortSignal) {
  if (img.complete) return img.naturalWidth ? Promise.resolve() : Promise.reject(new Error('Image unavailable.'))
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      img.removeEventListener('load', loaded)
      img.removeEventListener('error', failed)
      signal.removeEventListener('abort', failed)
    }
    const loaded = () => { cleanup(); resolve() }
    const failed = () => { cleanup(); reject(new Error('Image unavailable.')) }
    img.addEventListener('load', loaded, { once: true })
    img.addEventListener('error', failed, { once: true })
    signal.addEventListener('abort', failed, { once: true })
  })
}

async function renderCard(targetId: string, signal: AbortSignal) {
  const target = document.getElementById(targetId)
  if (!target) throw new Error('Card unavailable.')
  if (document.fonts) await bounded(document.fonts.ready, signal, 3000)
  await bounded(Promise.all(Array.from(target.querySelectorAll('img'), img => readyImage(img, signal))), signal, 4000)
  const { default: html2canvas } = await bounded(import('html2canvas'), signal, 5000)
  signal.throwIfAborted()
  const { width, height } = target.getBoundingClientRect()
  if (width <= 0 || height <= 0 || width > 2048 || height > 2048) throw new Error('Invalid card size.')
  const existing = new Set(document.querySelectorAll('iframe.html2canvas-container'))
  try {
    return await bounded(html2canvas(target, {
      backgroundColor: '#11110F',
      scale: 2,
      useCORS: true,
      allowTaint: false,
      logging: false,
      imageTimeout: 4000,
      ignoreElements: element => element.tagName === 'IMG' && !target.contains(element),
    }), signal, 8000)
  } finally {
    // A renderer that never settles can leave its cloned document attached.
    document.querySelectorAll('iframe.html2canvas-container').forEach(frame => {
      if (!existing.has(frame)) frame.remove()
    })
  }
}

async function encode(canvas: HTMLCanvasElement, format: Format, signal: AbortSignal) {
  const blob = await bounded(new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png')), signal, 4000)
  if (!blob?.size) throw new Error('Image encoding failed.')
  if (format === 'png') return blob
  const png = await bounded(blob.arrayBuffer(), signal, 3000)
  signal.throwIfAborted()
  const worker = new Worker(new URL('../lib/pdfWorker.ts', import.meta.url), { type: 'module' })
  try {
    const bytes = await bounded(new Promise<ArrayBuffer>((resolve, reject) => {
      worker.onmessage = event => event.data ? resolve(event.data) : reject(new Error('PDF encoding failed.'))
      worker.onerror = worker.onmessageerror = () => reject(new Error('PDF worker failed.'))
      worker.postMessage({ png, width: canvas.width / 2, height: canvas.height / 2 }, [png])
    }), signal, 8000)
    return new Blob([bytes], { type: 'application/pdf' })
  } finally {
    worker.terminate()
  }
}

async function saveFile(blob: Blob, format: Format, signal: AbortSignal) {
  const file = new File([blob], `arsenic-developer-card.${format}`, { type: blob.type })
  const files = [file]
  // Desktop Chromium can expose Web Share without a usable native share sheet.
  if (window.matchMedia('(pointer: coarse)').matches && navigator.share && navigator.canShare?.({ files })) {
    try {
      await bounded(navigator.share({ files, title: 'Arsenic Developer Card' }), signal, 30000)
      return
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      if (error instanceof Error && error.message === 'Export timed out.') throw error
    }
  }
  signal.throwIfAborted()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  try {
    link.download = file.name
    link.href = url
    document.body.appendChild(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
}

export function ExportButtons({ targetId }: { targetId: string }) {
  const [exporting, setExporting] = useState<Format | null>(null)
  const [error, setError] = useState<string | null>(null)
  const current = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => {
    current.current?.abort()
    current.current = null
  }, [targetId])

  const exportCard = async (format: Format) => {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    const { signal } = controller
    setExporting(format)
    setError(null)
    try {
      const canvas = await renderCard(targetId, signal)
      signal.throwIfAborted()
      const file = await encode(canvas, format, signal)
      signal.throwIfAborted()
      await saveFile(file, format, signal)
    } catch {
      if (!signal.aborted) setError(`${format.toUpperCase()} export failed. Please try again.`)
    } finally {
      controller.abort()
      if (current.current === controller) {
        current.current = null
        setExporting(null)
      }
    }
  }

  return (
    <div className="exportContainer">
      <div className="exportActions">
        <button
          className="ghostBtn"
          onClick={() => exportCard('png')}
          disabled={exporting !== null}
          aria-label="Export profile card as PNG image"
        >
          {exporting === 'png' ? <Loader2 size={15} className="spinner" /> : <Download size={15} />}
          {exporting === 'png' ? 'Exporting…' : 'PNG'}
        </button>
        <button
          className="ghostBtn"
          onClick={() => exportCard('pdf')}
          disabled={exporting !== null}
          aria-label="Export profile card as PDF document"
        >
          {exporting === 'pdf' ? <Loader2 size={15} className="spinner" /> : <FileText size={15} />}
          {exporting === 'pdf' ? 'Exporting…' : 'PDF'}
        </button>
      </div>
      {error && <span className="exportError" role="alert">{error}</span>}
    </div>
  )
}
