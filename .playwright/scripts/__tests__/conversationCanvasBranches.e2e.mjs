import { once } from 'node:events'
import { createServer } from 'node:http'
import { finished } from 'node:stream/promises'
import { expect, test } from '../fixtures/electron.mjs'

const modelId = 'canvas-branch-fixture'

async function startModel() {
  let answer = 0
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end()
      return
    }
    request.resume()
    await finished(request)
    const common = { id: `canvas-${++answer}`, model: modelId, object: 'chat.completion.chunk', created: 1 }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(`data: ${JSON.stringify({ ...common, choices: [{ index: 0, delta: { role: 'assistant', content: answer === 1 ? 'First branch answer' : 'Second branch answer' }, finish_reason: null }] })}\n\n`)
    response.write(`data: ${JSON.stringify({ ...common, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`)
    response.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { server, url: `http://127.0.0.1:${server.address().port}/v1` }
}

test('keeps canvas branches reachable after resizing and focuses the pane already showing the branch', async ({ buddy }) => {
  const instance = await buddy.createInstance('canvas-branch-resize')
  const { server, url } = await startModel()
  try {
    const { app, page, diagnostics } = await instance.launch()
    await page.evaluate(async ({ modelId, url }) => {
      const providers = window.lexoraDesktop.localChat.providers
      await providers.upsertCustom({ id: modelId, displayName: 'Canvas fixture', api: 'openai-completions', authentication: 'none', baseUrl: url, enabled: true, models: [{ id: modelId, name: 'Canvas fixture', input: ['text'], reasoning: false, contextWindow: 128000, maxTokens: 1024 }] })
      await providers.setDefaultModel({ providerId: modelId, modelId, reasoning: null })
    }, { modelId, url })
    await page.reload()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
    const editors = page.locator('.desktop-chat-composer__prosemirror:visible')
    await editors.fill('Compare the two branches')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    const firstAnswer = page.locator('.buddy-chat-message.is-assistant').filter({ hasText: 'First branch answer' })
    await expect(firstAnswer).toBeVisible()
    await firstAnswer.hover()
    await firstAnswer.getByRole('button', { name: '重新生成', exact: true }).click()
    await expect(page.getByText('Second branch answer', { exact: true })).toBeVisible()
    const beside = page.getByRole('button', { name: '在右侧打开', exact: true }).first()
    await beside.focus()
    await beside.press('Enter')
    await expect(editors).toHaveCount(2)
    const left = page.locator('.workbench-pane').filter({ has: page.getByText('Second branch answer', { exact: true }) })
    const right = page.locator('.workbench-pane').filter({ has: page.getByText('First branch answer', { exact: true }) })
    const rightId = await right.getAttribute('data-pane-id')
    await editors.nth(0).fill('Left draft')
    await editors.nth(1).fill('Right draft')
    await left.getByTestId('conversation-canvas-toggle').click()
    const canvas = page.getByTestId('conversation-canvas')
    const foreignAnswer = canvas.locator('.conversation-node[data-kind="answer"]').filter({ hasText: 'First branch answer' })
    await expect(foreignAnswer).toBeVisible()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 640))
    await foreignAnswer.click({ timeout: 8000 })
    await expect(page.locator(`.workbench-pane[data-pane-id="${rightId}"]`)).toHaveClass(/is-focused/)
    await expect(page.getByText('分支切换失败。当前输入仍保留在原分支。')).toHaveCount(0)
    await expect(editors.nth(0)).toHaveText('Left draft')
    await expect(editors.nth(1)).toHaveText('Right draft')
    expect(diagnostics.console.filter(entry => entry.type === 'pageerror')).toEqual([])
  }
  finally {
    await instance.stop()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
