const INTERNAL_MESSAGE = /(?:https?:\/\/|\/api\/|traceback|exception|[a-z]+error\b|\bsql\b|request[_ -]?id|source_ref|[{}[\]<>])/i

export function userMessage(data, fallback) {
  const detail = typeof data?.detail === 'string' ? data.detail.trim() : ''
  if (!detail || detail.length > 240 || INTERNAL_MESSAGE.test(detail)) return fallback
  return detail
}
