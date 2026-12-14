// Pure recovery helpers shared by the network loop and refresh hydration.
//
// A conversation has one global event sequence, but a reclaimed attempt can append its
// own terminal event after a newer logical turn has started.  Sequence order alone is
// therefore not a turn identity: consumers must filter by turn_token while still moving
// their cursor across rejected rows.

export function eventSequence(raw) {
  const value = Number(raw?.seq ?? raw?.id ?? 0)
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function eventBelongsToTurn(raw, turnToken) {
  const expected = typeof turnToken === 'string' ? turnToken.trim() : ''
  if (!expected) return true
  const actual = typeof raw?.turn_token === 'string'
    ? raw.turn_token.trim()
    : typeof raw?.turnToken === 'string'
      ? raw.turnToken.trim()
      : ''
  // Old persisted events predate turn identity.  Keep their legacy behavior; every new
  // durable event is tagged, so a late reclaimed terminal is always distinguishable.
  return !actual || actual === expected
}

/** Select one recovery page and advance across both accepted and rejected event rows. */
export function selectTurnEventPage(detail = {}, after = 0, turnToken = null) {
  const requestedAfter = Math.max(0, Number(after) || 0)
  let cursor = requestedAfter
  const events = []
  for (const raw of Array.isArray(detail.events) ? detail.events : []) {
    const seq = eventSequence(raw)
    if (!seq || seq <= requestedAfter) continue
    cursor = Math.max(cursor, seq)
    if (eventBelongsToTurn(raw, turnToken)) events.push(raw)
  }
  const serverCursor = Number(detail.event_cursor)
  if (Number.isFinite(serverCursor)) cursor = Math.max(cursor, serverCursor)
  return { events, cursor }
}

/**
 * Keep complete history, but sanitize the currently open segment before replaying it.
 * Historical events at/before turn_start_seq stay intact; only late events from a
 * different non-empty token are removed from the active assistant bubble.
 */
export function projectActiveTurnDetail(detail = {}) {
  const token = typeof detail.active_turn_token === 'string'
    ? detail.active_turn_token.trim()
    : ''
  const start = Number(detail.turn_start_seq)
  if (detail.turn_status !== 'running' || !token || !Number.isFinite(start)) return detail
  return {
    ...detail,
    events: (Array.isArray(detail.events) ? detail.events : []).filter((raw) => (
      eventSequence(raw) <= start || eventBelongsToTurn(raw, token)
    )),
  }
}
