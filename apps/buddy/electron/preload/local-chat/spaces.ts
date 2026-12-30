import type { SpaceChangeNotice } from '../../../shared/spaces/spaceApi'
import type { LocalChatApi } from '../../shared/localChatApi'
import { ipcRenderer } from 'electron'
import { LOCAL_CHAT_IPC_CHANNELS } from '../../shared/localChatApi'
import { subscribe } from '../subscribe'

export function createSpacesApi(): Pick<LocalChatApi, 'spaces'> {
  return {
    spaces: Object.freeze({
      onFilesChanged: listener => subscribe(LOCAL_CHAT_IPC_CHANNELS.spaceFilesChanged, listener),
      mutateFile: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesMutate, JSON.parse(JSON.stringify(input))),
      fileHistory: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesHistory, { ...input }),
      queryFileOperation: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesQuery, { ...input }),
      acknowledgeFileOperation: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesAcknowledge, { ...input }),
      cancelFileOperation: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesCancel, { ...input }),
      onChanged: listener => subscribe<SpaceChangeNotice>(LOCAL_CHAT_IPC_CHANNELS.spacesChanged, listener),
      readDocument: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceDocumentRead, { ...input }),
      saveDocument: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceDocumentSave, { ...input }),
      searchDirectory: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesSearch, { ...input }),
      listDirectory: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesList, { ...input }),
      readFile: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesRead, { ...input }),
      revealFile: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesReveal, { ...input }),
      openFileExternal: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spaceFilesOpenExternal, { ...input }),
      archive: spaceId => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesArchive, { spaceId }),
      create: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesCreate, input),
      delete: spaceId => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesDelete, { spaceId }),
      list: limit => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesList, { limit }),
      restore: spaceId => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesRestore, { spaceId }),
      searchFiles: (spaceId, query) =>
        ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesSearchFiles, { spaceId, query }),
      selectDirectory: source => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesSelectDirectory, source ? { source } : undefined),
      wslDistributions: () => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesWslDistributions),
      update: input => ipcRenderer.invoke(LOCAL_CHAT_IPC_CHANNELS.spacesUpdate, input),
    }),
  }
}
