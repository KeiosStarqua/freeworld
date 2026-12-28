const drawings = {
  Pack: '<rect x="6" y="8" width="20" height="21" rx="5" fill="#bd7440"/><path d="M11 8V6q5-6 10 0v2M7 13q9 7 18 0M11 16v5m10-5v5"/><rect x="10" y="21" width="12" height="6" rx="2" fill="#f2b65f"/>',
  Craft:
    '<path fill="#d1934c" d="M4 26 22 6l4 4L9 30z"/><path fill="#8cb8b5" d="M5 6q14-8 22 6l3 9-7-6L12 6Z"/><path d="m12 22-3-3"/>',
  Build:
    '<path fill="#cf8849" d="M7 26 24 7l4 4-18 19Z"/><path fill="#8db4b2" d="m7 5 6-2 14 13-6 6L8 10l-5 1Z"/>',
  Village:
    '<path fill="#efd4a1" d="M5 14v14h22V14L16 6Z"/><path fill="#ce6041" d="m2 16 14-14 14 14h-6l-8-8-8 8Z"/><path fill="#985736" d="M13 28v-9h6v9Z"/>',
  Market:
    '<path fill="#b87541" d="M4 13h24l-4 14H8Z"/><path d="M7 13 14 4m11 9-7-9m-6 14 1 5m7-5-1 5"/><path fill="#f4bc5a" d="M3 11h26v5H3Z"/>',
  Map: '<path fill="#beaf67" d="M3 7 12 4l8 4 9-4v21l-9 3-8-4-9 4Z"/><path fill="#73ad8b" d="M12 4v20l8 4V8Z"/><path stroke-dasharray="2 4" d="m7 22 9-9 8 3"/>',
  Worlds:
    '<ellipse fill="#5676a1" cx="16" cy="16" rx="12" ry="13"/><ellipse fill="#71ccc1" cx="16" cy="16" rx="8" ry="10"/><path fill="#eee2ae" d="m16 10 3 6-3 6-3-6Z"/>',
  Journal:
    '<path fill="#b46240" d="M7 5 24 3v23l-17 3Q4 28 4 25V9Z"/><path fill="#f5dca9" d="m7 25 19-3v5L7 30Z"/><path d="M9 5v19m4-14 7-1m-7 6 6-1"/>',
  Profile:
    '<circle fill="#e8b57a" cx="16" cy="11" r="5.5"/><path fill="#5f9a8f" d="M5 28q0-11 11-11t11 11Z"/>',
  Chat: '<path fill="#5f9a8f" d="M16 4C9 4 4 8.5 4 14c0 3 1.500 5.500 4 7.200L7 27l5.300-3.300c1.200.3 2.400.4 3.700.4 7 0 12-4.500 12-10S23 4 16 4Z"/><path d="M10 13h12M10 17.500h8"/>',
  send: '<path d="M4 16 28 5 22 27 16 18Z"/><path d="M16 18 28 5"/>',
  mute: '<path d="M3 12h6l8-7v22l-8-7H3ZM22 12l7 8m0-8-7 8"/>',
  audio: '<path d="M3 12h6l8-7v22l-8-7H3ZM22 11q4 5 0 10m4-14q7 9 0 18"/>',
}
export const icon = (k) =>
  '<svg viewBox="0 0 32 32" stroke="#ffe0a1" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round" fill="none" aria-hidden="true">' +
  drawings[k] +
  '</svg>'
export const tabs = Object.keys(drawings).slice(0, 8)
