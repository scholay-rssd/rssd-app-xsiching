// Generic adapters for Agent-owned UI contracts.  This module deliberately has no
// purpose/system lookup table: it validates transport shape and leaves all copy and
// domain facts exactly as the Agent supplied them.

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function visionCapability(capabilities, purpose) {
  const items = Array.isArray(capabilities?.ui_capabilities)
    ? capabilities.ui_capabilities
    : []
  const item = items.find((candidate) => candidate?.purpose === purpose)
  if (!item || typeof item !== 'object') return null
  return {
    purpose,
    label: typeof item.label === 'string' ? item.label : '',
    title: typeof item.title === 'string' ? item.title : '',
    description: typeof item.description === 'string' ? item.description : '',
    placeholder: typeof item.placeholder === 'string' ? item.placeholder : '',
    capture: item.capture === 'user' || item.capture === 'environment' ? item.capture : undefined,
  }
}

export function visionAccept(capabilities) {
  const mimes = Array.isArray(capabilities?.supported_image_mimes)
    ? capabilities.supported_image_mimes.filter((mime) => (
      typeof mime === 'string' && mime.startsWith('image/')
    ))
    : []
  return mimes.length ? mimes.join(',') : 'image/*'
}

export function presentationRecord(payload = {}) {
  return record(record(payload).presentation)
}

export function presentationDetails(payload = {}) {
  const details = presentationRecord(payload).details
  return Array.isArray(details)
    ? details.filter((item) => (
      item
      && typeof item === 'object'
      && typeof item.label === 'string'
      && (typeof item.value === 'string' || typeof item.value === 'number')
    ))
    : []
}

export function archivePresentation(payload = {}) {
  const safePayload = record(payload)
  const nested = record(safePayload.presentation)
  const presentation = Object.keys(nested).length > 0 ? nested : safePayload
  const summary = record(presentation.summary)
  const details = Array.isArray(presentation.details) ? presentation.details : []
  const graphNodes = Array.isArray(record(presentation.semantic_graph).nodes)
    ? presentation.semantic_graph.nodes
    : []
  const yao = Array.isArray(summary.yao)
    && summary.yao.length === 6
    && summary.yao.every((line) => typeof line === 'boolean')
    ? summary.yao
    : null
  const moving = Array.isArray(summary.moving) ? summary.moving : []
  const tags = Array.isArray(summary.tags)
    ? summary.tags.filter((tag) => typeof tag === 'string')
    : []
  return {
    presentation,
    summary,
    details,
    graphNodes,
    yao,
    moving,
    tags,
    title: summary.name || presentation.title || safePayload.title || '当时的盘面',
  }
}
