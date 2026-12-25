import type { Model } from '@earendil-works/pi-ai'
import type { DatabaseSync } from 'node:sqlite'
import type { CapturedFileWriter } from '../../changes/CapturedFileWriter'
import type { DirectoryGrant } from '../../directories/resolveGrantedPath'
import type { ArtifactEvent } from '../ArtifactService'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'
import { MutationCoordinator } from '../../changes/MutationCoordinator'
import { FileResourceCoordinator } from '../../files/FileResourceCoordinator'
import { NativeFileEngine } from '../../files/NativeFileEngine'
import { TaskFileAccess } from '../../files/TaskFileAccess'
import { TaskFileService } from '../../files/TaskFileService'
import { ImageGenerationMaterialStore } from '../../images/ImageGenerationMaterialStore'
import { ImageGenerationService } from '../../images/ImageGenerationService'
import { createArtifactRepository } from '../../storage/artifactRepository'
import { BuddyDataPaths } from '../../storage/BuddyDataPaths'
import { createConversationDirectoryGrantRepository } from '../../storage/conversationDirectoryGrantRepository'
import { createConversationRepository } from '../../storage/conversationRepository'
import { openBuddyDatabase } from '../../storage/database'
import { createSpaceRepository } from '../../storage/spaceRepository'
import { ArtifactFileAccess } from '../ArtifactFileAccess'
import { ArtifactService } from '../ArtifactService'
import { classifyOutputPresentTool, isOutputPresentToolInput, outputPresentParameters } from '../artifactToolContract'
import { createOutputPresentationExtension } from '../outputPresentationExtension'

const databases: DatabaseSync[] = []
const directories: string[] = []
const publications: ReturnType<typeof createArtifactPublicationFixture>[] = []

afterEach(async () => {
  for (const publication of publications.splice(0))
    await publication.dispose()
  for (const database of databases.splice(0))
    database.close()
  await Promise.all(directories.splice(0).map(path => rm(path, { force: true, recursive: true })))
})

describe('artifactService', () => {
  it('generates into missing parents without creating them before submission and preserves numbered PNG outputs', async () => {
    const f = await createFixture()
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAFElEQVR4AQEJAPb/AAD/AP//AAD/EPgD/UE7EkoAAAAASUVORK5CYII=', 'base64')
    let submissions = 0
    const materials = new ImageGenerationMaterialStore(f.workspace, 'conversation-1')
    const service = new ImageGenerationService({
      writeGeneratedImageMaterial: (image, grants, writeFiles, signal) => materials.write(image, grants, writeFiles, signal),
      conversationId: 'conversation-1',
      cwd: f.workspace,
      grants: f.grants,
      artifactService: f.service,
      attachmentService: { materializeConversationImages: async () => ({ images: [], records: [] }) },
      referenceAccess: { authorize: () => {} },
      imageGenerationGateway: { supports: () => true, generate: async (input) => {
        await expect(readFile(join(f.workspace, 'output'))).rejects.toMatchObject({ code: 'ENOENT' })
        await input.onSubmitting?.()
        submissions++
        return { images: [{ bytes, mimeType: 'image/png' }, { bytes, mimeType: 'image/png' }], responseId: 'response-1' }
      } },
    })
    try {
      const result = await service.generate({ outputPath: 'output/nested/heart', prompt: 'Create' }, { provider: 'fixture', id: 'fixture' } as Model<'openai-responses'>, new AbortController().signal, f.grants, f.writeFiles)
      const paths = ['heart.png', 'heart-2.png'].map(name => join(f.workspace, 'output', 'nested', name))
      expect(submissions).toBe(1)
      expect(result.outputs.map(output => output.path)).toEqual(paths)
      expect(result.artifactIds).toHaveLength(2)
      expect(f.repository.listForConversation('conversation-1').map(record => record.currentPath).sort()).toEqual([...paths].sort())
      for (const path of paths)
        expect(await readFile(path)).toEqual(bytes)
    }
    finally {
      await service.dispose()
    }
  })

  it('refuses to resolve a delivered file after its directory grant is revoked', async () => {
    const f = await createFixture()
    const conversationGrants = createConversationDirectoryGrantRepository(f.database)
    conversationGrants.grant({ conversationId: 'conversation-1', id: 'workspace-1', root: f.workspace, canonicalRoot: f.workspace, createdAt: '2026-08-27T00:00:00.000Z' })
    const path = join(f.workspace, 'preview.png')
    await writeFile(path, 'synthetic image bytes')
    const [record] = await f.service.presentOutputs({ conversationId: 'conversation-1', cwd: f.workspace, grants: f.grants, paths: [path] })
    conversationGrants.revokeAll('conversation-1', '2026-08-28T00:00:00.000Z')
    const service = new ArtifactService({ repository: f.repository, fileAccess: new ArtifactFileAccess({ conversations: createConversationRepository(f.database), conversationGrants, spaces: createSpaceRepository(f.database), paths: new BuddyDataPaths(f.root) }) })
    await expect(service.resolveMedia(record!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    await expect(service.locate(record!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    await expect(service.materializeConversationImages('conversation-1', [record!.id], { cwd: f.workspace, grants: f.grants })).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    await service.dispose()
  })

  it.each(['.env', 'secrets/private.pem'])('refuses to publish outputs under locally blocked path names: %s', async (name) => {
    const f = await createFixture()
    const path = join(f.workspace, name)
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, 'synthetic private fixture')
    await expect(f.service.presentOutputs({ conversationId: 'conversation-1', cwd: f.workspace, grants: f.grants, paths: [path] })).rejects.toMatchObject({ cause: { code: 'ARTIFACT_SENSITIVE_PATH' } })
    expect(f.repository.listForConversation('conversation-1')).toEqual([])
  })

  it('refuses generated publication without a controlled file writer', async () => {
    const f = await createFixture()
    const image = join(f.workspace, 'unsafe.png')
    const file = join(f.workspace, 'unsafe.bin')
    await expect(f.service.registerGeneratedImages({ conversationId: 'conversation-1', cwd: f.workspace, grants: f.grants, outputPath: image, sourceArtifactId: null, images: [{ bytes: Uint8Array.of(1), mimeType: 'image/png' }] })).rejects.toMatchObject({ code: 'ARTIFACT_PUBLICATION_FAILED' })
    await expect(f.service.registerGeneratedFile({ conversationId: 'conversation-1', cwd: f.workspace, grants: f.grants, outputPath: file, bytes: Uint8Array.of(1), assertCurrent: () => {} })).rejects.toMatchObject({ code: 'ARTIFACT_PUBLICATION_FAILED' })
    await expect(readFile(image)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('materializes an image reference only within current grants and rejects revoked or replaced files', async () => {
    const fixture = await createFixture()
    const conversationGrants = createConversationDirectoryGrantRepository(fixture.database)
    conversationGrants.grant({ conversationId: 'conversation-1', id: 'workspace-1', root: fixture.workspace, canonicalRoot: fixture.workspace, createdAt: '2026-08-27T00:00:00.000Z' })
    const service = new ArtifactService({ repository: fixture.repository, fileAccess: new ArtifactFileAccess({ conversations: createConversationRepository(fixture.database), conversationGrants, spaces: createSpaceRepository(fixture.database), paths: new BuddyDataPaths(fixture.root) }) })
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAFElEQVR4AQEJAPb/AAD/AP//AAD/EPgD/UE7EkoAAAAASUVORK5CYII=', 'base64')
    const path = join(fixture.workspace, 'reference.png')
    await writeFile(path, bytes)
    const [artifact] = await service.presentOutputs({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: fixture.grants, paths: [path] })
    const access = { cwd: fixture.workspace, grants: fixture.grants }
    await expect(service.materializeConversationImages('conversation-1', [artifact!.id], access)).resolves.toMatchObject({ images: [{ data: bytes.toString('base64'), mimeType: 'image/png' }] })
    await expect(service.materializeConversationImages('conversation-1', [artifact!.id])).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    await expect(service.materializeConversationImages('conversation-1', [artifact!.id], { ...access, grants: [] })).rejects.toMatchObject({ code: 'PATH_OUTSIDE_GRANTED_DIRECTORY' })
    const outside = join(fixture.root, 'outside.png')
    await writeFile(outside, bytes)
    await rm(path)
    await symlink(outside, path)
    await expect(service.materializeConversationImages('conversation-1', [artifact!.id], access)).rejects.toThrow()
    await rm(path)
    await writeFile(path, bytes)
    conversationGrants.revokeAll('conversation-1', '2026-08-28T00:00:00.000Z')
    await expect(service.materializeConversationImages('conversation-1', [artifact!.id], access)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
  })

  it('publishes an independent file with a long multibyte name and refuses revoked publication or overwrite', async () => {
    const f = await createFixture()
    const name = `${'文'.repeat(75)}.docx`
    const path = join(f.workspace, 'outputs', name)
    const bytes = Uint8Array.of(80, 75, 3, 4)
    const record = await f.service.registerGeneratedFile({ conversationId: 'conversation-1', cwd: f.workspace, grants: f.grants, outputPath: path, bytes, assertCurrent: () => {} }, f.writeFiles)
    bytes[0] = 0
    expect(await readFile(record.currentPath)).toEqual(Buffer.from([80, 75, 3, 4]))
    expect(f.repository.findById(record.id)).toMatchObject({ name, conversationId: 'conversation-1', sizeBytes: 4 })
    let current = true
    const revokeBeforeWrite: CapturedFileWriter = (paths, write) => f.writeFiles(paths, publish => write((input) => {
      current = false
      return publish(input)
    }))
    const revoked = join(f.workspace, 'outputs', 'revoked.docx')
    await expect(f.service.registerGeneratedFile({ conversationId: 'conversation-1', cwd: f.workspace, grants: f.grants, outputPath: revoked, bytes, assertCurrent: () => {
      if (!current)
        throw new Error('revoked')
    } }, revokeBeforeWrite)).rejects.toMatchObject({ receipt: { outcome: 'partial', written: 0, unconfirmedWrites: 1, artifactIds: [] } })
    await expect(readFile(revoked)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(f.repository.listForConversation('conversation-1')).toHaveLength(1)
    await expect(f.service.registerGeneratedFile({ conversationId: 'conversation-1', cwd: f.workspace, grants: f.grants, outputPath: path, bytes, assertCurrent: () => {} }, f.writeFiles)).rejects.toThrow()
    expect(await readFile(path)).toEqual(Buffer.from([80, 75, 3, 4]))
  })

  it('retains a partial receipt when native publication applies before its response is lost', async () => {
    const f = await createFixture()
    const path = join(f.workspace, 'applied.bin')
    const bytes = Uint8Array.of(0, 1, 2)
    const lostResponse: CapturedFileWriter = (paths, write) => f.writeFiles(paths, publish => write(async (input) => {
      await publish(input)
      throw new Error('PUBLICATION_RESPONSE_LOST')
    }))
    await expect(f.service.registerGeneratedFile({ conversationId: 'conversation-1', cwd: f.workspace, grants: f.grants, outputPath: path, bytes, assertCurrent: () => {} }, lostResponse)).rejects.toMatchObject({ receipt: { outcome: 'partial', written: 0, unconfirmedWrites: 1, artifactIds: [], stage: 'file' } })
    expect(await readFile(path)).toEqual(Buffer.from(bytes))
    expect(f.repository.listForConversation('conversation-1')).toEqual([])
  })

  it('retains historical HTML artifact access after moving into a Space without granting the old workspace to new links', async () => {
    const fixture = await createFixture()
    const paths = new BuddyDataPaths(fixture.root)
    const conversations = createConversationRepository(fixture.database)
    const spaces = createSpaceRepository(fixture.database)
    const workspace = paths.conversationWorkspace('conversation-1')
    const createdAt = '2026-08-27T00:00:00.000Z'
    await mkdir(workspace, { recursive: true })
    const path = join(workspace, 'index.html')
    await writeFile(path, '<h1>Historical output</h1>')
    const service = new ArtifactService({ repository: fixture.repository, fileAccess: new ArtifactFileAccess({
      conversations,
      spaces,
      paths,
      conversationGrants: createConversationDirectoryGrantRepository(fixture.database),
    }) })
    const [artifact] = await service.presentOutputs({ conversationId: 'conversation-1', cwd: workspace, grants: [{ root: workspace, canonicalRoot: workspace, grantId: 'conversation-1', kind: 'workspace' }], paths: [path] })
    spaces.create({ id: 'space', name: 'Files', memoryScope: 'space_only', createdAt, additionalDirectories: [], primaryDirectory: null })
    conversations.setSpace({ id: 'conversation-1', spaceId: 'space', updatedAt: createdAt })
    await mkdir(paths.spaceWorkspace('space'), { recursive: true })
    await expect(service.resolveBrowserEntry('conversation-1', artifact!.id)).resolves.toEqual({ entryPath: path, rootPath: workspace })
    const taskFiles = new TaskFileService(new TaskFileAccess({ conversations, spaces, paths, conversationGrants: createConversationDirectoryGrantRepository(fixture.database) }))
    await expect(taskFiles.resolve({ conversationId: 'conversation-1', href: path })).rejects.toMatchObject({ code: 'PATH_OUTSIDE_GRANTED_DIRECTORY' })
  })

  it('preserves extensionless image MIME and resolves media and reveal locations only while the recorded grant is active', async () => {
    const fixture = await createFixture()
    const conversationGrants = createConversationDirectoryGrantRepository(fixture.database)
    conversationGrants.grant({ conversationId: 'conversation-1', id: 'workspace-1', root: fixture.workspace, canonicalRoot: fixture.workspace, createdAt: '2026-08-27T00:00:00.000Z' })
    const service = new ArtifactService({ repository: fixture.repository, fileAccess: new ArtifactFileAccess({
      conversations: createConversationRepository(fixture.database),
      conversationGrants,
      spaces: createSpaceRepository(fixture.database),
      paths: new BuddyDataPaths(fixture.root),
    }) })
    const imagePath = join(fixture.workspace, 'preview')
    const path = join(fixture.workspace, 'track.mp3')
    await writeFile(imagePath, Uint8Array.of(137, 80, 78, 71))
    await writeFile(path, 'media')
    const [image, artifact] = await service.presentOutputs({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: fixture.grants, paths: [imagePath, path] })
    fixture.repository.save({ ...image!, mimeType: 'image/png' })
    expect(await service.resolveMedia(image!.id)).toMatchObject({ root: fixture.workspace, path: imagePath, mimeType: 'image/png', sizeBytes: 4, identity: expect.any(String) })
    expect(await service.resolveMedia(artifact!.id)).toMatchObject({ path, root: fixture.workspace, mimeType: 'audio/mpeg', sizeBytes: 5 })
    expect(await service.locate(artifact!.id)).toEqual({ path, kind: 'file' })
    expect(await service.resolveFileRoot(artifact!.id)).toEqual({ conversationId: 'conversation-1', root: fixture.workspace, path: 'track.mp3', kind: 'file' })
    conversationGrants.revokeAll('conversation-1', '2026-08-28T00:00:00.000Z')
    await expect(service.resolveMedia(artifact!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    await expect(service.locate(artifact!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    await expect(service.resolveFileRoot(artifact!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    expect(await readFile(path, 'utf8')).toBe('media')
  })

  it('opens an output written under a one-run grant at the directory it recorded, and only that kind of output', async () => {
    const fixture = await createFixture()
    const service = new ArtifactService({ repository: fixture.repository, fileAccess: new ArtifactFileAccess({
      conversations: createConversationRepository(fixture.database),
      conversationGrants: createConversationDirectoryGrantRepository(fixture.database),
      spaces: createSpaceRepository(fixture.database),
      paths: new BuddyDataPaths(fixture.root),
    }) })
    const path = join(fixture.workspace, 'note.md')
    await writeFile(path, 'hello')
    // Nothing stores this grant: the conversation has none, and no Space owns the folder.
    const runGrants = [{ root: fixture.workspace, canonicalRoot: fixture.workspace, grantId: 'run:run-1:call-1:0', kind: 'granted' as const }]
    const [written] = await service.presentOutputs({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: runGrants, paths: [path] })
    expect(written!.directoryGrantId).toBe('run:run-1:call-1:0')
    expect(await service.resolveFileRoot(written!.id)).toEqual({ conversationId: 'conversation-1', root: fixture.workspace, path: 'note.md', kind: 'file' })
    // The card's containing-folder action uses the same recorded root as opening the card.
    await expect(service.locate(written!.id)).resolves.toEqual({ path, kind: 'file' })
    const imagePath = join(fixture.workspace, 'screenshot.png')
    await writeFile(imagePath, Uint8Array.of(137, 80, 78, 71))
    const [image] = await service.presentOutputs({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: runGrants, paths: [imagePath] })
    // Tool thumbnails use resolveMedia, independently of inline chat images.
    await expect(service.resolveMedia(image!.id)).resolves.toMatchObject({ root: fixture.workspace, path: imagePath, mimeType: 'image/png' })
    await expect(service.resolveInlineImage('conversation-1', image!.id)).resolves.toMatchObject({ path: imagePath, mimeType: 'image/png' })
    await expect(service.resolveInlineImage('another-conversation', image!.id)).rejects.toMatchObject({ code: 'ARTIFACT_NOT_FOUND' })
    await expect(service.resolveInlineImage('conversation-1', written!.id)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await rm(imagePath)
    await expect(service.resolveInlineImage('conversation-1', image!.id)).rejects.toThrow()
    await expect(service.resolveMedia(image!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    const outsideImage = join(fixture.root, 'private.png')
    await writeFile(outsideImage, Uint8Array.of(137, 80, 78, 71))
    await symlink(outsideImage, imagePath)
    await expect(service.resolveMedia(image!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    const folder = join(fixture.workspace, 'reports')
    await mkdir(folder)
    const [directory] = await service.presentOutputs({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: runGrants, paths: [folder] })
    await expect(service.locate(directory!.id)).resolves.toEqual({ path: folder, kind: 'directory' })
    // A replaced file is no longer the recorded one.
    const outside = join(fixture.root, 'private.md')
    await writeFile(outside, 'private')
    await rm(path)
    await symlink(outside, path)
    await expect(service.resolveFileRoot(written!.id)).rejects.toThrow()
    await expect(service.locate(written!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    // An output of a stored grant that was revoked is not covered by this.
    await rm(path)
    await writeFile(path, 'hello')
    fixture.repository.save({ ...written!, directoryGrantId: 'revoked-grant' })
    await expect(service.resolveFileRoot(written!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    await expect(service.locate(written!.id)).rejects.toMatchObject({ code: 'DIRECTORY_NOT_AUTHORIZED' })
    fixture.repository.save(written!)
    fixture.database.prepare('UPDATE conversations SET deleted_at = ? WHERE id = ?').run('2026-08-28T00:00:00.000Z', 'conversation-1')
    await expect(service.locate(written!.id)).rejects.toMatchObject({ code: 'ARTIFACT_NOT_FOUND' })
  })

  it('supports owned task workspaces without a Space, rejecting replaced paths and deleted owners', async () => {
    const fixture = await createFixture()
    const paths = new BuddyDataPaths(fixture.root)
    const workspace = paths.conversationWorkspace('conversation-1')
    await mkdir(workspace, { recursive: true })
    const service = new ArtifactService({ repository: fixture.repository, fileAccess: new ArtifactFileAccess({
      conversations: createConversationRepository(fixture.database),
      conversationGrants: createConversationDirectoryGrantRepository(fixture.database),
      spaces: createSpaceRepository(fixture.database),
      paths,
    }) })
    const path = join(workspace, 'video.webm')
    await writeFile(path, 'media')
    const [artifact] = await service.presentOutputs({ conversationId: 'conversation-1', cwd: workspace, grants: [{ root: workspace, canonicalRoot: workspace, grantId: 'conversation-1', kind: 'workspace' }], paths: [path] })
    expect(await service.resolveMedia(artifact!.id)).toMatchObject({ path, mimeType: 'video/webm' })
    expect(await service.resolveFileRoot(artifact!.id)).toMatchObject({ root: workspace, path: 'video.webm', kind: 'file' })
    const outside = join(fixture.root, 'private.webm')
    await writeFile(outside, 'private')
    await rm(path)
    await symlink(outside, path)
    await expect(service.resolveMedia(artifact!.id)).rejects.toThrow()
    await expect(service.locate(artifact!.id)).rejects.toThrow()
    await expect(service.resolveFileRoot(artifact!.id)).rejects.toThrow()
    await rm(path)
    await writeFile(path, 'media')
    createConversationRepository(fixture.database).markDeleted('conversation-1', '2026-08-28T00:00:00.000Z')
    await expect(service.resolveMedia(artifact!.id)).rejects.toMatchObject({ code: 'ARTIFACT_NOT_FOUND' })
  })

  it('retains written files and committed catalogue rows when a later row fails', async () => {
    const fixture = await createFixture()
    let saves = 0
    const service = new ArtifactService({ repository: { ...fixture.repository, save(record) {
      if (++saves === 2)
        throw new Error('private storage detail')
      return fixture.repository.save(record)
    } }, onListenerError: () => {} })
    const events: ArtifactEvent[] = []
    service.onDidChange(() => {
      throw new Error('observer detail')
    })
    service.onDidChange(event => events.push(event))
    await expect(service.registerGeneratedImages({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: fixture.grants, outputPath: 'result.png', sourceArtifactId: null, images: [{ bytes: Uint8Array.of(1), mimeType: 'image/png' }, { bytes: Uint8Array.of(2), mimeType: 'image/png' }] }, fixture.writeFiles)).rejects.toMatchObject({ receipt: { outcome: 'partial', written: 2, unconfirmedWrites: 0, stage: 'catalogue', artifactIds: [expect.any(String)] } })
    expect(events.map(event => event.kind)).toEqual(['file-written', 'file-written', 'catalogue-committed', 'batch-settled'])
    const receipt = events.at(-1)!.receipt
    expect(fixture.repository.listForConversation('conversation-1').map(record => record.id)).toEqual(receipt.artifactIds)
    expect(await readFile(join(fixture.workspace, 'result.png'))).toEqual(Buffer.from([1]))
    expect(await readFile(join(fixture.workspace, 'result-2.png'))).toEqual(Buffer.from([2]))
    expect(JSON.stringify(events)).not.toContain(fixture.workspace)
    expect(JSON.stringify(events)).not.toContain('private storage detail')
    await service.dispose()
  })

  it('reports an unsuccessful file write separately from confirmed writes', async () => {
    const fixture = await createFixture()
    await mkdir(join(fixture.workspace, 'result-2.png'))
    await expect(fixture.service.registerGeneratedImages({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: fixture.grants, outputPath: 'result.png', sourceArtifactId: null, images: [{ bytes: Uint8Array.of(1), mimeType: 'image/png' }, { bytes: Uint8Array.of(2), mimeType: 'image/png' }] }, fixture.writeFiles)).rejects.toMatchObject({ receipt: { outcome: 'partial', written: 1, unconfirmedWrites: 1, artifactIds: [], stage: 'file' } })
    expect(await readFile(join(fixture.workspace, 'result.png'))).toEqual(Buffer.from([1]))
    expect(fixture.repository.listForConversation('conversation-1')).toEqual([])
  })

  it('isolates accepted bytes and grants and drains their publication before disposal', async () => {
    const fixture = await createFixture()
    const bytes = Uint8Array.of(1, 2, 3)
    const events: ArtifactEvent[] = []
    fixture.service.onDidChange(event => events.push(event))
    const pending = fixture.service.registerGeneratedImages({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: fixture.grants, outputPath: 'result.png', sourceArtifactId: null, images: [{ bytes, mimeType: 'image/png' }] }, fixture.writeFiles)
    bytes.fill(9)
    fixture.grants[0]!.canonicalRoot = fixture.root
    fixture.grants.length = 0
    const stopping = fixture.service.dispose()
    const [artifact] = await pending
    await stopping
    expect(await readFile(artifact!.currentPath)).toEqual(Buffer.from([1, 2, 3]))
    expect(events.at(-1)).toMatchObject({ kind: 'batch-settled', receipt: { outcome: 'completed', written: 1, artifactIds: [artifact!.id] } })
    await expect(fixture.service.presentOutputs({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: [], paths: [artifact!.currentPath] })).rejects.toMatchObject({ code: 'ARTIFACT_SERVICE_STOPPED' })
  })

  it('presents only explicitly selected, authorized files and directories as separate outputs', async () => {
    const fixture = await createFixture()
    const directoryPath = join(fixture.workspace, 'site')
    const filePath = join(directoryPath, 'index.html')
    await mkdir(directoryPath)
    await writeFile(filePath, '<h1>Hello</h1>')

    const artifacts = await fixture.service.presentOutputs({
      conversationId: 'conversation-1',
      cwd: fixture.workspace,
      grants: fixture.grants,
      paths: [filePath, directoryPath],
    })

    expect(artifacts).toEqual([
      expect.objectContaining({
        currentPath: filePath,
        kind: 'file',
        mimeType: 'text/html',
        name: 'index.html',
        relativePath: 'site/index.html',
        sizeBytes: Buffer.byteLength('<h1>Hello</h1>'),
      }),
      expect.objectContaining({
        currentPath: directoryPath,
        kind: 'directory',
        mimeType: 'inode/directory',
        name: 'site',
        relativePath: 'site',
        sizeBytes: 0,
      }),
    ])
    const sourcePath = join(fixture.root, 'outside.svg')
    await writeFile(sourcePath, '<svg></svg>')
    await expect(fixture.service.presentOutputs({
      conversationId: 'conversation-1',
      cwd: fixture.workspace,
      grants: fixture.grants,
      paths: [sourcePath],
    })).rejects.toMatchObject({ code: 'PATH_OUTSIDE_GRANTED_DIRECTORY' })
    expect(fixture.service.listConversationArtifacts('conversation-1')).toHaveLength(2)
  })

  it('reads legacy Markdown non-destructively and reports missing files', async () => {
    const fixture = await createFixture()
    const directory = join(fixture.workspace, 'reports')
    const path = join(directory, 'REPORT.MD')
    const text = '# Route plan\n\n| Stop | Distance |\n| --- | --- |\n| Riverside | 20 km |\n'
    await mkdir(directory)
    await writeFile(path, text)
    const [artifact] = await fixture.service.presentOutputs({
      conversationId: 'conversation-1',
      cwd: fixture.workspace,
      grants: fixture.grants,
      paths: [path],
    })
    fixture.database.prepare('UPDATE artifacts SET mime_type = ? WHERE id = ?').run('application/octet-stream', artifact!.id)
    await expect(fixture.service.readText(artifact!.id)).resolves.toEqual({ artifactId: artifact!.id, language: 'markdown', text })
    expect(fixture.repository.findVisibleById(artifact!.id)?.mimeType).toBe('application/octet-stream')
    await expect(readFile(path, 'utf8')).resolves.toBe(text)
    await rm(path)
    await expect(fixture.service.readText(artifact!.id)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
    await rm(directory, { recursive: true })
    await writeFile(directory, 'not a directory')
    await expect(fixture.service.readText(artifact!.id)).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' })
  })

  it('resolves ordinary files and directories by conversation, rejecting missing or outside targets', async () => {
    const fixture = await createFixture()
    const filePath = join(fixture.workspace, 'report.docx')
    const directoryPath = join(fixture.workspace, 'reports')
    await writeFile(filePath, 'fixture document')
    await mkdir(directoryPath)
    const [file, directory] = await fixture.service.presentOutputs({ conversationId: 'conversation-1', cwd: fixture.workspace, grants: fixture.grants, paths: [filePath, directoryPath] })
    await expect(fixture.service.resolveExternalEntry('conversation-1', file!.id)).resolves.toEqual({ path: filePath, kind: 'file' })
    await expect(fixture.service.resolveExternalEntry('conversation-1', directory!.id)).resolves.toEqual({ path: directoryPath, kind: 'directory' })
    await expect(fixture.service.resolveExternalEntry('other-conversation', file!.id)).rejects.toMatchObject({ code: 'ARTIFACT_NOT_FOUND' })
    const outsidePath = join(fixture.root, 'outside.docx')
    await writeFile(outsidePath, 'outside')
    fixture.repository.save({ ...file!, currentPath: outsidePath })
    await expect(fixture.service.resolveExternalEntry('conversation-1', file!.id)).rejects.toMatchObject({ code: 'PATH_OUTSIDE_GRANTED_DIRECTORY' })
    fixture.repository.save(file!)
    await rm(filePath)
    await expect(fixture.service.resolveExternalEntry('conversation-1', file!.id)).rejects.toThrow()
    await mkdir(filePath)
    await expect(fixture.service.resolveExternalEntry('conversation-1', file!.id)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('opens a presented HTML entry with its granted workspace root', async () => {
    const fixture = await createFixture()
    const entryPath = join(fixture.workspace, 'site', 'index.html')
    await mkdir(join(fixture.workspace, 'site'))
    await writeFile(entryPath, '<script src="app.js"></script>')
    await writeFile(join(fixture.workspace, 'site', 'app.js'), 'console.log("ready")')
    const [artifact] = await fixture.service.presentOutputs({
      conversationId: 'conversation-1',
      cwd: fixture.workspace,
      grants: fixture.grants,
      paths: [entryPath],
    })

    await expect(fixture.service.resolveBrowserEntry(
      'conversation-1',
      artifact!.id,
    )).resolves.toEqual({
      entryPath,
      rootPath: fixture.workspace,
    })
  })

  it('writes and updates generated images without deleting files when their conversation is hidden', async () => {
    const fixture = await createFixture()
    const first = await fixture.service.registerGeneratedImages({
      conversationId: 'conversation-1',
      cwd: fixture.workspace,
      grants: fixture.grants,
      images: [
        { bytes: Uint8Array.from([1, 2, 3]), mimeType: 'image/png' },
        { bytes: Uint8Array.from([4, 5, 6]), mimeType: 'image/png' },
      ],
      outputPath: 'images/avatar.png',
      sourceArtifactId: null,
    }, fixture.writeFiles)

    expect(first.map(artifact => artifact.relativePath)).toEqual([
      'images/avatar.png',
      'images/avatar-2.png',
    ])
    await expect(readFile(join(fixture.workspace, 'images', 'avatar.png')))
      .resolves
      .toEqual(Buffer.from([1, 2, 3]))

    const [updated] = await fixture.service.registerGeneratedImages({
      conversationId: 'conversation-1',
      cwd: fixture.workspace,
      grants: fixture.grants,
      images: [{ bytes: Uint8Array.from([7, 8, 9]), mimeType: 'image/png' }],
      outputPath: 'images/avatar.png',
      sourceArtifactId: first[0]!.id,
    }, fixture.writeFiles)

    expect(updated!.id).toBe(first[0]!.id)
    expect(updated!.sourceArtifactId).toBeNull()
    createConversationRepository(fixture.database).markDeleted(
      'conversation-1',
      '2026-08-27T00:00:00.000Z',
    )

    expect(fixture.repository.findVisibleById(updated!.id)).toBeNull()
    expect(() => fixture.service.resolvePreview(updated!.id))
      .toThrow(expect.objectContaining({ code: 'ARTIFACT_NOT_FOUND' }))
    await expect(readFile(join(fixture.workspace, 'images', 'avatar.png')))
      .resolves
      .toEqual(Buffer.from([7, 8, 9]))
  })

  it('accepts multi-character output paths without schema patterns and rejects whitespace-only paths at runtime', async () => {
    expect((outputPresentParameters.properties.paths.items as { pattern?: string }).pattern).toBeUndefined()
    expect(isOutputPresentToolInput({ paths: ['D:\\my outputs\\frame 1.png', '/tmp/frame 2.png'] })).toBe(true)
    expect(isOutputPresentToolInput({ paths: ['   '] })).toBe(false)
    expect(classifyOutputPresentTool({ input: { paths: ['   '] }, toolName: 'lexora_output_present' })).toEqual({ blocked: true, reason: 'VALIDATION_FAILED' })

    let tool: { execute: (id: string, params: unknown) => Promise<{ details: unknown }> } | undefined
    const presentOutputs = async () => {
      throw new Error('should not be called')
    }
    createOutputPresentationExtension({
      artifactService: { presentOutputs },
      conversationId: 'conversation-1',
      cwd: '/workspace',
      getRunId: () => 'run-1',
      grants: [],
    }).factory({
      on() {},
      registerTool(registered: typeof tool) {
        tool = registered
      },
    } as never)

    await expect(tool!.execute('call-1', { paths: ['   '] })).resolves.toMatchObject({
      details: { artifactIds: [], code: 'VALIDATION_FAILED' },
    })
  })
})

async function createFixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lexora-buddy-artifact-')))
  directories.push(root)
  const workspacePath = join(root, 'workspace')
  await mkdir(workspacePath)
  const workspace = await realpath(workspacePath)
  const database = openBuddyDatabase({ databasePath: ':memory:' })
  databases.push(database)
  createConversationRepository(database).create({
    id: 'conversation-1',
    branchId: 'branch-1',
    spaceId: null,
    title: 'Conversation',
    approvalPolicy: 'policy',
    executionProfile: 'workspace_write',
    createdAt: '2026-08-27T00:00:00.000Z',
  })
  const repository = createArtifactRepository(database)
  const publication = createArtifactPublicationFixture(root)
  publications.push(publication)
  const grants: DirectoryGrant[] = [{
    canonicalRoot: workspace,
    grantId: 'workspace-1',
    kind: 'workspace' as const,
    root: workspace,
  }]
  return {
    database,
    grants,
    repository,
    writeFiles: publication.writeFiles,
    root,
    service: new ArtifactService({ repository }),
    workspace,
  }
}

function createArtifactPublicationFixture(root: string) {
  const signal = new AbortController().signal
  const engine = new NativeFileEngine(join(root, 'file-journal'))
  const files = new FileResourceCoordinator(engine)
  const mutations = new MutationCoordinator({ resources: files })
  const writeFiles: CapturedFileWriter = (paths, write) => files.withStagingDirectory(async (stagingDirectory) => {
    const claims = await files.fileWriteClaims(paths)
    const lease = await mutations.acquire({ runId: 'publication-test', invocationId: randomUUID(), lifetime: 'runtime', claims: [...claims, { kind: 'tree', canonicalPath: stagingDirectory }], signal })
    try {
      await write(input => files.writeFile(lease.invocationId, stagingDirectory, input, signal))
    }
    finally {
      await lease.release()
    }
  })
  return { writeFiles, async dispose() {
    await mutations.dispose()
    await engine.dispose()
  } }
}
