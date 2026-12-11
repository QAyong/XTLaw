import type { BrowserWindow } from 'electron'
import { dialog } from 'electron'

export async function confirmBrowserDownloadCancellation(window: BrowserWindow, language?: string): Promise<boolean> {
  const chinese = language === 'zh-CN'
  const result = await dialog.showMessageBox(window, {
    type: 'warning',
    message: chinese ? '取消下载并关闭标签页？' : 'Cancel downloads and close this tab?',
    detail: chinese ? '此标签页仍有下载进行中。关闭会停止下载，XTLaw 会保留已有文件。' : 'Downloads from this tab are still in progress. Closing it will stop them. XTLaw will keep existing files.',
    buttons: chinese ? ['保留标签页', '取消下载并关闭'] : ['Keep tab open', 'Cancel downloads and close'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  return result.response === 1
}
