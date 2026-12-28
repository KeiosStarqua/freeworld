import { createLocalReport } from '../../safety/src/report.ts'
import type { LocalReport } from '../../safety/src/report.ts'
import type { ChatMessage } from '../../protocol-types/src/index.ts'

export interface ChatReportInput {
  reporterPk: string
  entry: Pick<ChatMessage, 'id' | 'author'>
  category?: string
  reasonCode?: string
}

// Local-only, redacted-by-default report about a chat line. The subject
// references author + message ID prefix; the message text is not included.
export function chatReportInput({
  reporterPk,
  entry,
  category = 'harassment',
  reasonCode = 'targeted_abuse',
}: ChatReportInput): LocalReport {
  return createLocalReport({
    version: 1,
    reporterPk,
    category,
    reasonCode,
    subjectId: 'chat:' + entry.author + ':' + String(entry.id).slice(0, 16),
  })
}
