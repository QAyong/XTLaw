import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { MessageRole } from './conversationHistoryRepository'
import { SEARCH_PUBLIC_MESSAGE_SQL, searchableText, visibleMessageText } from '../conversations/publicMessageText'
import { withTransaction } from './database'

const taskSource = `SELECT c.rowid AS position, c.id, c.id AS task, c.created_at,
  COALESCE(c.title, '') || char(2) || COALESCE(s.name, '') AS title
  FROM conversations c LEFT JOIN spaces s ON s.id = c.space_id AND s.revoked_at IS NULL
  WHERE c.deleted_at IS NULL AND (c.title IS NOT NULL OR s.name IS NOT NULL)`
const messageSource = `SELECT m.rowid AS position, m.id, m.conversation_id AS task, m.branch_id, m.role, m.created_at, m.content_json
  FROM messages m CROSS JOIN conversations c ON c.id = m.conversation_id
  WHERE c.deleted_at IS NULL AND ${SEARCH_PUBLIC_MESSAGE_SQL}
    AND (m.role <> 'assistant' OR json_extract(m.content_json, '$.text') IS NOT '')`

const sources = [
  { table: 'messages', columns: 'id, role, content_json, run_id, branch_id, conversation_id, created_at', changes: (row: string) => `SELECT 'message', ${row}.id` },
  { table: 'conversation_publications', columns: 'message_id, kind, conversation_id, branch_id', changes: (row: string) => `SELECT 'message', ${row}.message_id WHERE ${row}.message_id IS NOT NULL` },
  { table: 'runs', columns: 'id, execution_kind, conversation_id, branch_id', changes: (row: string) => `SELECT 'message', id FROM messages WHERE run_id = ${row}.id` },
  { table: 'spaces', columns: 'id, name, revoked_at', changes: (row: string) => `SELECT 'task', id FROM conversations WHERE space_id = ${row}.id` },
  { table: 'conversations', columns: 'id, title, deleted_at, space_id', changes: (row: string) => `SELECT 'task', ${row}.id` },
]

const schema = `
CREATE TEMP TABLE history_search_state (tasks INTEGER, messages INTEGER, revision INTEGER NOT NULL, data_version INTEGER NOT NULL, fts_after INTEGER);
CREATE TEMP TABLE history_search_results (ordinal INTEGER PRIMARY KEY, document INTEGER NOT NULL, matches INTEGER NOT NULL);
CREATE TEMP TABLE history_search_pending (kind TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY(kind, source));
CREATE TEMP TABLE history_search_documents (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, source TEXT NOT NULL, conversation_id TEXT NOT NULL,
  branch_id TEXT, role TEXT, created_at TEXT NOT NULL, original TEXT, folded TEXT NOT NULL, UNIQUE(kind, source)
);
CREATE INDEX temp.history_search_task ON history_search_documents(conversation_id);
CREATE VIRTUAL TABLE temp.history_search_fts USING fts5(terms, content='', contentless_delete=1, detail=none, tokenize='trigram case_sensitive 1');
CREATE TEMP TRIGGER history_search_remove AFTER DELETE ON history_search_documents BEGIN
  DELETE FROM history_search_fts WHERE rowid = OLD.id;
END;
${sources.flatMap(({ table, columns, changes }) => ['INSERT', 'DELETE', 'UPDATE'].map((operation) => {
  const rows = operation === 'UPDATE' ? ['OLD', 'NEW'] : [operation === 'INSERT' ? 'NEW' : 'OLD']
  return `CREATE TEMP TRIGGER history_search_${table}_${operation} AFTER ${operation}${operation === 'UPDATE' ? ` OF ${columns}` : ''} ON main.${table} BEGIN
    INSERT OR IGNORE INTO history_search_pending(kind, source) ${rows.map(changes).join(' UNION ')};
  END;`
})).join('\n')}
CREATE TEMP TRIGGER history_search_visibility AFTER UPDATE OF deleted_at ON main.conversations WHEN NEW.deleted_at IS NOT OLD.deleted_at BEGIN
  INSERT OR IGNORE INTO history_search_pending(kind, source) SELECT 'message', id FROM messages WHERE conversation_id = NEW.id;
END;
CREATE TEMP TRIGGER history_search_scope AFTER UPDATE OF archived_at, space_id, active_branch_id ON main.conversations
WHEN NEW.archived_at IS NOT OLD.archived_at OR NEW.space_id IS NOT OLD.space_id OR NEW.active_branch_id IS NOT OLD.active_branch_id BEGIN
  UPDATE history_search_state SET revision = revision + 1;
END;
CREATE TEMP TRIGGER history_search_branches AFTER UPDATE OF parent_branch_id, forked_from_message_id ON main.conversation_branches BEGIN
  UPDATE history_search_state SET revision = revision + 1;
END;`

// Framing produces both single-codepoint and adjacent-pair trigrams.
function historySearchTerms(folded: string) {
  return `\x01${Array.from(folded).join('\x01')}\x01`
}

export function historySearchFilter(query: string) {
  if (query.includes('\0') || query.includes('\x01'))
    return null
  const chars = Array.from(query)
  const terms = chars.length === 1 ? [historySearchTerms(query)] : chars.slice(1).map((char, i) => `${chars[i]}\x01${char}`)
  return {
    phrase: terms.map(term => `"${term.replaceAll('"', '""')}"`).join(' AND '),
    verify: chars.length > 2,
  }
}

interface SearchState {
  tasks: number | null
  messages: number | null
  revision: number
  data_version: number
  fts_after: number | null
}

function state(database: DatabaseSync): SearchState {
  const version = Number(database.prepare('PRAGMA main.data_version').get()!.data_version)
  if (!database.prepare(`SELECT 1 FROM sqlite_temp_master WHERE name = 'history_search_state'`).get()) {
    database.exec(schema)
    database.exec('INSERT INTO history_search_state VALUES (NULL, NULL, 0, -1, NULL)')
  }
  const current = database.prepare('SELECT * FROM history_search_state').get() as unknown as SearchState
  if (current.data_version !== version) {
    database.exec('DELETE FROM history_search_documents; DELETE FROM history_search_pending')
    return database.prepare(`UPDATE history_search_state SET tasks = (SELECT MAX(rowid) FROM conversations),
      messages = (SELECT MAX(rowid) FROM messages), revision = revision + 1,
      data_version = ?, fts_after = 0 RETURNING *`).get(version) as unknown as SearchState
  }
  return current
}

export function advanceHistorySearchIndex(database: DatabaseSync) {
  const current = state(database)
  const pending = database.prepare('SELECT kind, source FROM history_search_pending ORDER BY rowid LIMIT 128').all()
  const complete = !pending.length && current.tasks === null && current.messages === null
  const progress = (indexing: boolean) => ({
    revision: current.revision,
    indexing,
    ftsAfter: current.fts_after,
    accelerated: current.fts_after === null,
  })
  if (complete)
    return progress(false)

  const deadline = performance.now() + 8
  const remove = database.prepare('DELETE FROM history_search_documents WHERE kind = ? AND source = ?')
  const insert = database.prepare(`INSERT INTO history_search_documents(kind, source, conversation_id, branch_id, role, created_at, original, folded)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(kind, source) DO NOTHING`)
  const index = database.prepare('INSERT INTO history_search_fts(rowid, terms) VALUES (?, ?)')
  function project(kind: string, row: Record<string, SQLOutputValue>) {
    const value = kind === 'task' ? row.title as string | null : visibleMessageText({ role: row.role as MessageRole, content: JSON.parse(String(row.content_json)) })
    if (!value)
      return
    const text = searchableText(value).replaceAll('\0', ' ')
    const folded = text.toLowerCase()
    const added = insert.run(kind, row.id!, row.task!, row.branch_id ?? null, row.role ?? null, row.created_at!, folded === text ? null : text, folded)
    if (added.changes && (current.fts_after === null || added.lastInsertRowid <= current.fts_after))
      index.run(added.lastInsertRowid, historySearchTerms(folded))
  }
  if (pending.length) {
    const done = database.prepare('DELETE FROM history_search_pending WHERE kind = ? AND source = ?')
    const task = database.prepare(`${taskSource} AND c.id = ?`)
    const message = database.prepare(`${messageSource} AND m.id = ?`)
    for (const { kind, source } of pending) {
      remove.run(kind!, source!)
      const row = (kind === 'task' ? task : message).get(source!)
      if (row)
        project(String(kind), row)
      done.run(kind!, source!)
      if (performance.now() >= deadline)
        break
    }
  }
  for (const [key, kind, table, alias, source] of [
    ['tasks', 'task', 'conversations', 'c', taskSource],
    ['messages', 'message', 'messages', 'm', messageSource],
  ] as const) {
    const before = current[key]
    if (before === null || performance.now() >= deadline)
      continue
    const floor = before - 2048
    const limit = 256
    const rows = database.prepare(`${source} AND ${alias}.rowid BETWEEN ? AND ? ORDER BY ${alias}.rowid DESC LIMIT ${limit + 1}`)
    current[key] = database.prepare(`SELECT MAX(rowid) AS id FROM ${table} WHERE rowid <= ?`).get(floor)!.id as number | null
    let processed = 0
    for (const row of rows.iterate(floor + 1, before)) {
      if (processed === limit || (processed && performance.now() >= deadline)) {
        current[key] = Number(row.position)
        break
      }
      project(kind, row)
      processed++
    }
  }
  database.prepare('UPDATE history_search_state SET tasks = ?, messages = ?, revision = revision + 1').run(current.tasks, current.messages)
  current.revision++
  return progress(current.tasks !== null || current.messages !== null || !!database.prepare('SELECT 1 FROM history_search_pending LIMIT 1').get())
}

// Projection defines completeness. Trigrams only accelerate later reads and never invalidate cursors.
function buildTrigrams(database: DatabaseSync, after: number) {
  const deadline = performance.now() + 6
  const rows = database.prepare('SELECT id, folded FROM history_search_documents WHERE id > ? ORDER BY id LIMIT 128')
  const insert = database.prepare('INSERT INTO history_search_fts(rowid, terms) VALUES (?, ?)')
  let last = after
  for (const row of rows.iterate(after)) {
    insert.run(row.id!, historySearchTerms(String(row.folded)))
    last = Number(row.id)
    if (performance.now() >= deadline)
      break
  }
  const more = last !== after
  database.prepare('UPDATE history_search_state SET fts_after = ?').run(more ? last : null)
  return more
}

const scheduled = new WeakMap<DatabaseSync, NodeJS.Timeout>()

export function continueHistorySearchIndex(database: DatabaseSync) {
  if (scheduled.has(database))
    return
  const timer = setTimeout(() => {
    scheduled.delete(database)
    if (!database.isOpen)
      return
    try {
      const more = withTransaction(database, () => {
        const { indexing, ftsAfter } = advanceHistorySearchIndex(database)
        return indexing || (ftsAfter !== null && buildTrigrams(database, ftsAfter))
      })
      if (more)
        continueHistorySearchIndex(database)
    }
    catch {
      // A foreground search retries failed projection work.
    }
  }, 1)
  scheduled.set(database, timer.unref())
}
