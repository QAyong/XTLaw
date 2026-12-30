import type { DatabaseSync } from 'node:sqlite'

// Local schema completion hook: keeps BUDDY_SCHEMA_VERSION unchanged so upstream migration numbers stay reserved.
export const SPACE_ARCHIVE_COLUMN_NAME = 'archived_at' as const
export const SPACE_ARCHIVE_INDEX_NAME = 'spaces_archived' as const

export function completeSpaceArchiveSchema(database: DatabaseSync): void {
  database.exec('BEGIN IMMEDIATE')
  try {
    const columns = database.prepare('PRAGMA table_info(spaces)').all() as Array<{ name: string }>
    if (!columns.some(column => column.name === SPACE_ARCHIVE_COLUMN_NAME))
      database.exec('ALTER TABLE spaces ADD COLUMN archived_at TEXT')
    database.exec(`
      CREATE INDEX IF NOT EXISTS ${SPACE_ARCHIVE_INDEX_NAME}
      ON spaces(${SPACE_ARCHIVE_COLUMN_NAME}, id)
      WHERE ${SPACE_ARCHIVE_COLUMN_NAME} IS NOT NULL
    `)
    database.exec('COMMIT')
  }
  catch (error) {
    if (database.isTransaction)
      database.exec('ROLLBACK')
    throw error
  }
}
