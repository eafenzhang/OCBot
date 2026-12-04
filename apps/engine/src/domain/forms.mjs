// opencode's structured forms, in the shape DS Bot's question card reads.
//
//   form.created   -> state.questions[sessionId] = one card
//   form.replied / form.cancelled -> remove it
//   answer-question -> POST /api/session/:id/form/:form/reply { answer }
//
// DS Bot's card sends `{ selected: [labels], custom }`; the form wants one value
// (or an array for a multiselect), so labels are mapped back to option values.

export function createForms({ opencode, log }) {
  const pending = new Map()

  const formOf = (event) => event?.data?.form ?? event?.data ?? {}

  const store = (form, sessionId, at) => {
    const id = form?.id
    if (typeof id !== 'string' || id === '') return
    const fields = Array.isArray(form.fields) ? form.fields.filter((field) => field?.hidden !== true && field?.type !== 'external') : []
    const field = fields[0]
    if (field === undefined) return
    const options = Array.isArray(field.options)
      ? field.options.map((option) => ({
          value: String(option?.value ?? option?.label ?? ''),
          label: String(option?.label ?? option?.value ?? ''),
          description: String(option?.description ?? ''),
        }))
      : []
    pending.set(id, {
      id,
      sessionId: String(form.sessionID ?? sessionId ?? ''),
      title: String(form.title ?? ''),
      field: {
        key: String(field.key ?? ''),
        title: String(field.title ?? ''),
        description: String(field.description ?? ''),
        type: String(field.type ?? 'string'),
        custom: field.custom === true,
        options,
      },
      at: at ?? Date.now(),
    })
  }

  function handle(event) {
    if (event?.type === 'form.created') {
      const form = formOf(event)
      store(form, event?.data?.sessionID ?? form.sessionID, Number(event.created) || Date.now())
      log('info', 'form created', { form: form?.id, session: form?.sessionID })
      return
    }
    if (event?.type === 'form.replied' || event?.type === 'form.cancelled' || event?.type === 'form.closed') {
      const form = formOf(event)
      const id = form?.id ?? event?.data?.id
      if (typeof id === 'string' && pending.delete(id)) log('info', 'form closed', { form: id, type: event.type })
    }
  }

  async function sync(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return
    try {
      const answer = await opencode.request(`/session/${encodeURIComponent(sessionId)}/form`)
      const rows = Array.isArray(answer?.data) ? answer.data : Array.isArray(answer) ? answer : []
      for (const row of rows) store(row?.form ?? row, sessionId, Date.now())
    } catch { /* the live stream is enough when this route is unavailable */ }
  }

  function questionOf(entry) {
    // DS Bot's card reads one question; the form's single visible field is it.
    const field = entry.field
    return {
      id: entry.id,
      sessionId: entry.sessionId,
      question: field.title || entry.title || 'Question',
      ...(field.description === '' ? {} : { detail: field.description }),
      options: field.options.map((option) => ({
        label: option.label,
        ...(option.description === '' ? {} : { description: option.description }),
      })),
      allowCustom: field.custom || (field.type === 'string' && field.options.length === 0),
      multiSelect: field.type === 'multiselect',
    }
  }

  function view() {
    const out = {}
    for (const entry of pending.values()) out[entry.sessionId] = questionOf(entry)
    return out
  }

  function bySession(sessionId) {
    for (const entry of pending.values()) if (entry.sessionId === sessionId) return entry
    return undefined
  }

  function drop(id) {
    pending.delete(String(id ?? ''))
  }

  function answer(questionId, answer) {
    const entry = pending.get(String(questionId ?? ''))
    if (entry === undefined) return undefined
    const field = entry.field
    const selected = Array.isArray(answer?.selected) ? answer.selected.map(String) : []
    const custom = typeof answer?.custom === 'string' ? answer.custom.trim() : ''
    const valueOf = (label) => field.options.find((option) => option.label === label)?.value ?? label

    let value
    if (field.type === 'multiselect') value = selected.map(valueOf)
    else if (custom !== '') value = custom
    else if (selected.length > 0) value = valueOf(selected[0])
    else value = ''

    // The server expects Form.Answer: an object keyed by field key, not a bare value.
    return { sessionId: entry.sessionId, formId: entry.id, answer: { [field.key]: value } }
  }

  return { handle, sync, view, bySession, drop, answer }
}