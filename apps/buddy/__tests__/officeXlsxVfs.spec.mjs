import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import * as fsPromises from '../extensions/office-xlsx/lexora-build/shims/fs-promises.ts'
import { existsSync, promises, readdirSync, vfs } from '../extensions/office-xlsx/lexora-build/shims/vfs.ts'

const CFB_MAGIC = Buffer.from('d0cf11e0a1b11ae1', 'hex')

let sequence = 0
const tempRoot = () => `/virtual/office-xlsx-vfs-${++sequence}`

// Mirrors isCfbWorkbookFile in apps/sheets/src/main/sheets-main.ts (open(path, 'r') -> read(header, 0, 8, 0) -> close()).
async function sniffCfb(filePath, openFile = promises.open) {
  const handle = await openFile(filePath, 'r')
  try {
    const header = Buffer.alloc(8)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    return { isCfb: CFB_MAGIC.equals(header.subarray(0, bytesRead)), bytesRead, header: header.subarray(0, bytesRead) }
  }
  finally {
    await handle.close()
  }
}

describe('office-xlsx vfs shim: read-only fs.promises.open', () => {
  it('sniffs ZIP workbooks as non-CFB and CFB containers as CFB via open("r")/read/close', async () => {
    const root = tempRoot()
    const zipPath = `${root}/plain.xlsx`
    const cfbPath = `${root}/encrypted.xls`
    const zipBytes = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(64, 0x41)])
    const cfbBytes = Buffer.concat([CFB_MAGIC, Buffer.alloc(64, 0x42)])
    vfs.put(zipPath, zipBytes)
    vfs.put(cfbPath, cfbBytes)

    await expect(sniffCfb(zipPath)).resolves.toEqual({ isCfb: false, bytesRead: 8, header: zipBytes.subarray(0, 8) })
    await expect(sniffCfb(cfbPath)).resolves.toEqual({ isCfb: true, bytesRead: 8, header: CFB_MAGIC })
    // node:fs/promises maps to fs-promises.ts, which re-exports destructured promises members.
    await expect(sniffCfb(cfbPath, fsPromises.open)).resolves.toMatchObject({ isCfb: true, bytesRead: 8 })
    await expect(sniffCfb(zipPath, fsPromises.default.open)).resolves.toMatchObject({ isCfb: false, bytesRead: 8 })

    // Short file (<8 bytes) reports bytesRead=3 rather than throwing.
    const shortPath = `${root}/short.bin`
    vfs.put(shortPath, Uint8Array.from([1, 2, 3]))
    await expect(sniffCfb(shortPath)).resolves.toEqual({ isCfb: false, bytesRead: 3, header: Buffer.from([1, 2, 3]) })
  })

  it('honours offset/length/position, EOF short reads, ENOENT and close lifecycle without exposing writes', async () => {
    const root = tempRoot()
    const filePath = `${root}/data.bin`
    vfs.put(filePath, Uint8Array.from([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]))

    const handle = await promises.open(filePath, 'r')
    expect('write' in handle).toBe(false)

    // Explicit position does not move the sequential cursor; sentinel bytes outside length stay untouched.
    const first = Buffer.alloc(8, 0xFF)
    const r1 = await handle.read(first, 2, 4, 4)
    expect(r1.buffer).toBe(first)
    expect(r1.bytesRead).toBe(4)
    expect([...first]).toEqual([0xFF, 0xFF, 14, 15, 16, 17, 0xFF, 0xFF])

    // Sequential reads (position omitted or null) advance the internal cursor from 0.
    const seq1 = Buffer.alloc(4)
    expect((await handle.read(seq1, 0, 4)).bytesRead).toBe(4)
    expect([...seq1]).toEqual([10, 11, 12, 13])
    const seq2 = Buffer.alloc(4)
    expect((await handle.read(seq2, 0, 4, null)).bytesRead).toBe(4)
    expect([...seq2]).toEqual([14, 15, 16, 17])

    // Reads near/past EOF return short or zero bytesRead.
    const tail = Buffer.alloc(6, 0)
    expect((await handle.read(tail, 0, 6, 8)).bytesRead).toBe(2)
    expect([...tail]).toEqual([18, 19, 0, 0, 0, 0])
    expect((await handle.read(Buffer.alloc(4), 0, 4, 100)).bytesRead).toBe(0)

    await expect(handle.read(Buffer.alloc(4), 2, 4, 0)).rejects.toMatchObject({ code: 'ERR_OUT_OF_RANGE' })
    await expect(handle.close()).resolves.toBeUndefined()
    await expect(handle.close()).resolves.toBeUndefined()
    await expect(handle.read(Buffer.alloc(2), 0, 2, 0)).rejects.toMatchObject({ code: 'EBADF' })

    await expect(promises.open(`${root}/missing.xlsx`, 'r')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(promises.open(filePath, 'w')).rejects.toThrow('SHEETS_FEATURE_UNAVAILABLE')
    await expect(promises.open(`${root}/never-created`, 'w')).rejects.toThrow('SHEETS_FEATURE_UNAVAILABLE')
    expect(vfs.has(`${root}/never-created`)).toBe(false)
  })
})

describe('office-xlsx vfs shim: readdir withFileTypes', () => {
  it('returns { name, isFile, isDirectory } for withFileTypes:true and string[] for legacy calls', async () => {
    const root = tempRoot()
    vfs.put(`${root}/sub/nested.txt`, Uint8Array.from([1]))
    vfs.put(`${root}/a.xlsx`, Uint8Array.from([2]))
    await promises.mkdir(`${root}/empty-dir`)

    const entries = await promises.readdir(root, { withFileTypes: true })
    expect(entries.map(entry => entry.name)).toEqual(['a.xlsx', 'empty-dir', 'sub'])
    for (const entry of entries)
      expect(Object.keys(entry).sort()).toEqual(['isDirectory', 'isFile', 'name'])

    const byName = Object.fromEntries(entries.map(entry => [entry.name, entry]))
    expect(byName['a.xlsx'].isFile()).toBe(true)
    expect(byName['a.xlsx'].isDirectory()).toBe(false)
    expect(byName.sub.isDirectory()).toBe(true)
    expect(byName.sub.isFile()).toBe(false)
    expect(byName['empty-dir'].isDirectory()).toBe(true)

    for (const legacy of [
      await promises.readdir(root),
      await promises.readdir(root, 'utf8'),
      await promises.readdir(root, { encoding: 'utf8' }),
      await promises.readdir(root, { withFileTypes: false }),
      await fsPromises.readdir(root),
      readdirSync(root),
    ]) {
      expect(legacy).toEqual(['a.xlsx', 'empty-dir', 'sub'])
    }
  })

  it('sweeps abandoned session snapshots via readdir(root,{withFileTypes:true}) without deleting files', async () => {
    const root = `${tempRoot()}/genoffice-sheets-sessions`
    vfs.put(`${root}/999999-1111-4222-8333-444444444444/old-snapshot.xlsx`, Uint8Array.from([1]))
    vfs.put(`${root}/${process.pid}-2222-4222-8333-444444444444/keep-snapshot.xlsx`, Uint8Array.from([2]))
    vfs.put(`${root}/888888-notes.txt`, Uint8Array.from([3]))
    vfs.put(`${root}/not-a-session/keep.txt`, Uint8Array.from([4]))

    // Body equivalent to createSessionSnapshotDirectory in apps/sheets/src/main/sheets-main.ts.
    await promises.mkdir(root, { recursive: true, mode: 0o700 })
    const directory = `${root}/${process.pid}-3333-4222-8333-444444444444`
    await promises.mkdir(directory, { mode: 0o700 })
    const previousDirectories = await promises.readdir(root, { withFileTypes: true })
    await Promise.all(previousDirectories.map(async (entry) => {
      if (!entry.isDirectory() || entry.name === directory.slice(root.length + 1))
        return
      const match = /^(\d+)-/.exec(entry.name)
      if (!match || Number(match[1]) === process.pid)
        return
      await promises.rm(`${root}/${entry.name}`, { recursive: true, force: true }).catch(() => undefined)
    }))

    expect(existsSync(directory)).toBe(true)
    expect(existsSync(`${root}/999999-1111-4222-8333-444444444444`)).toBe(false)
    expect(existsSync(`${root}/${process.pid}-2222-4222-8333-444444444444/keep-snapshot.xlsx`)).toBe(true)
    expect(existsSync(`${root}/888888-notes.txt`)).toBe(true)
    expect(existsSync(`${root}/not-a-session/keep.txt`)).toBe(true)
  })
})
