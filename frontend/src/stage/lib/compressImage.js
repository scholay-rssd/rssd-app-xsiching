/** Shrink camera/album photos before vision upload to avoid upstream timeouts. */

const DEFAULTS = {
  maxPixels: 2_621_440,
  maxBytes: 6 * 1024 * 1024,
  quality: 0.85,
  minQuality: 0.25,
  qualityStep: 0.1,
  mime: 'image/jpeg',
}

function extensionFor(mime) {
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  return 'jpg'
}

/**
 * Preserve aspect ratio, never enlarge, and cap by total pixel area. maxEdge remains
 * available for local thumbnails; model uploads should use maxPixels from capabilities.
 */
export function fitImageDimensions(width, height, opts = {}) {
  const safeWidth = Math.max(1, Number(width) || 1)
  const safeHeight = Math.max(1, Number(height) || 1)
  const maxPixels = Math.max(1, Number(opts.maxPixels ?? DEFAULTS.maxPixels) || DEFAULTS.maxPixels)
  const maxEdge = opts.maxEdge == null
    ? Number.POSITIVE_INFINITY
    : Math.max(1, Number(opts.maxEdge) || 1)
  const scale = Math.min(
    1,
    Math.sqrt(maxPixels / (safeWidth * safeHeight)),
    maxEdge / Math.max(safeWidth, safeHeight),
  )
  return {
    width: Math.max(1, Math.floor(safeWidth * scale)),
    height: Math.max(1, Math.floor(safeHeight * scale)),
  }
}

function canvasBlob(canvas, mime, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((next) => resolve(next), mime, quality)
  })
}

/**
 * @param {Blob|File} file
 * @param {{ maxPixels?: number, maxBytes?: number, maxEdge?: number, quality?: number,
 *   minQuality?: number, qualityStep?: number, mime?: string }} [opts]
 * @returns {Promise<File>}
 */
export async function compressImageFile(file, opts = {}) {
  if (!file) return file
  const quality = opts.quality ?? DEFAULTS.quality
  const minQuality = Math.min(quality, opts.minQuality ?? DEFAULTS.minQuality)
  const qualityStep = Math.max(0.01, opts.qualityStep ?? DEFAULTS.qualityStep)
  const maxBytes = Math.max(1, opts.maxBytes ?? DEFAULTS.maxBytes)
  const mime = opts.mime ?? DEFAULTS.mime

  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return file instanceof File ? file : new File([file], 'capture.jpg', { type: file.type || mime })
  }

  try {
    const { width, height } = fitImageDimensions(bitmap.width, bitmap.height, opts)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file instanceof File ? file : new File([file], 'capture.jpg', { type: file.type || mime })
    ctx.drawImage(bitmap, 0, 0, width, height)

    let blob = null
    // 优先保住 capability 允许的像素面积；若编码仍超过服务端 6MB 门槛，逐档降质量。
    // 最后一档即使仍偏大也返回最小结果，让服务端的字节硬闸保持最终权威。
    for (let current = quality; current >= minQuality - 0.001; current -= qualityStep) {
      const candidate = await canvasBlob(canvas, mime, Math.max(minQuality, current))
      if (!candidate) continue
      blob = candidate
      if (candidate.size <= maxBytes) break
    }
    if (!blob) {
      return file instanceof File ? file : new File([file], 'capture.jpg', { type: file.type || mime })
    }
    const base = (file.name || 'capture').replace(/\.[^.]+$/, '')
    return new File([blob], `${base}.${extensionFor(mime)}`, { type: mime, lastModified: Date.now() })
  } finally {
    bitmap.close?.()
  }
}
