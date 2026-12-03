import type { DatabaseSync } from 'node:sqlite'

export function completeMutationCallIdentitySchema(database: DatabaseSync): void {
  const columns = new Set((database.prepare('PRAGMA table_info(run_mutation_leases)').all() as Array<{ name: string }>).map(row => row.name))
  if (columns.has('tool_call_sequence'))
    return
  if (!columns.has('invocation_id'))
    throw new Error('run_mutation_leases is not available for mutation call identity')
  database.exec('BEGIN IMMEDIATE')
  try {
    database.exec(`
      ALTER TABLE run_mutation_leases ADD COLUMN tool_call_id TEXT;
      ALTER TABLE run_mutation_leases ADD COLUMN tool_name TEXT;
      ALTER TABLE run_mutation_leases ADD COLUMN tool_call_sequence INTEGER
        CHECK ((tool_call_sequence IS NULL AND tool_call_id IS NULL AND tool_name IS NULL)
          OR (tool_call_sequence IS NOT NULL AND tool_call_sequence >= 0 AND tool_call_id IS NOT NULL AND tool_name IS NOT NULL));
      CREATE INDEX mutation_leases_call ON run_mutation_leases(run_id, tool_call_id, tool_name);
    `)
    database.exec('COMMIT')
  }
  catch (error) {
    if (database.isTransaction)
      database.exec('ROLLBACK')
    throw error
  }
}
