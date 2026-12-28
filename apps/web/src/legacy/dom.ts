// Legacy DOM helpers shared by the imperative view. Pure view concerns only.
export const $ = (id) => document.getElementById(id)

export const esc = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )

export const title = (k) => k[0].toUpperCase() + k.slice(1)

export const h = (t) => '<h2>' + esc(t) + '</h2>'

export const row = (a, b, c = '') =>
  '<div class="row"><div><b>' +
  a +
  '</b><small>' +
  b +
  '</small></div>' +
  c +
  '</div>'

export const buttons = (...s) => '<div class="buttons">' + s.join('') + '</div>'

export const input = (label, id, placeholder, max = 24, value = '') =>
  '<label>' +
  esc(label) +
  '<input id="' +
  id +
  '" maxlength="' +
  max +
  '" placeholder="' +
  esc(placeholder) +
  '" value="' +
  esc(value) +
  '" autocomplete="off"></label>'

export const pair = (a, b) => '<div class="pair">' + a + b + '</div>'

export const num = (label, id, def, min = 1, max = 999) =>
  '<label>' +
  esc(label) +
  '<input type="number" id="' +
  id +
  '" min="' +
  min +
  '" max="' +
  max +
  '" value="' +
  def +
  '"></label>'

export const select = (label, id, options) =>
  '<label>' +
  esc(label) +
  '<select id="' +
  id +
  '">' +
  options
    .map(([v, text]) => '<option value="' + esc(v) + '">' + esc(text) + '</option>')
    .join('') +
  '</select></label>'

export const val = (id) => ($(id)?.value || '').trim()

export const count = (id) => {
  if (!$(id).checkValidity() || !val(id)) {
    const e = Error('Check the number range')
    e.code = 'NUMBER_RANGE'
    throw e
  }
  return Number(val(id))
}

export function saveFile(data, filename) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export function safeStorage() {
  try {
    return localStorage
  } catch {
    return null
  }
}

export function disabledButton(label, style = '') {
  return '<button disabled class="' + style + '">' + label + '</button>'
}

export { esc as escapeHtml }
