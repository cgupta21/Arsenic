import { jsPDF } from 'jspdf'

// Serialization runs off the UI thread so a deadline can terminate the encoder.
self.onmessage = (event: MessageEvent<{ png: ArrayBuffer; width: number; height: number }>) => {
  const { png, width, height } = event.data
  try {
    const pdf = new jsPDF({
      orientation: width >= height ? 'landscape' : 'portrait',
      unit: 'px',
      hotfixes: ['px_scaling'],
      format: [width, height],
      compress: true,
    })
    pdf.addImage(new Uint8Array(png), 'PNG', 0, 0, width, height)
    const bytes = pdf.output('arraybuffer')
    self.postMessage(bytes, { transfer: [bytes] })
  } catch {
    self.postMessage(null)
  }
}
