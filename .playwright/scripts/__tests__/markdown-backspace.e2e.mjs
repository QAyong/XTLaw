import fs from 'node:fs/promises'
import path from 'node:path'
import { withArtifactPreview } from '../fixtures/artifact-preview.mjs'
import { expect, test } from '../fixtures/electron.mjs'

test('Markdown Backspace removes rules and code without joining adjacent paragraphs', async ({ buddy }) => {
  const name = 'blocks.md'
  const source = '***\n\nBefore\n\n---\n\nAfter\n\n```js\nabc\n```\n\nBelow\n\n| A | B |\n|---|---|\n| C | D |\n\nEnd\n'
  await withArtifactPreview(buddy, {
    label: 'markdown-backspace',
    async prepare(directory) {
      await fs.writeFile(path.join(directory, name), source)
      return [name]
    },
  }, async ({ page, directory, output }) => {
    await output(name).getByRole('button', { name, exact: true }).click()
    const editor = page.locator('.milkdown .ProseMirror:visible')
    const rules = editor.locator(':scope > hr')
    const code = editor.locator('.milkdown-code-block')
    const table = editor.locator('.milkdown-table-block')
    const paragraphs = editor.locator(':scope > p')
    const text = ['Before', 'After', 'Below', 'End']
    const press = key => page.keyboard.press(key)
    async function start(label) {
      await paragraphs.filter({ hasText: label }).click()
      await press('Home')
    }
    await expect(rules).toHaveCount(2)
    for (const [index, offset] of [[0, -6], [0, 0], [1, 6]]) {
      const rule = rules.nth(index)
      await rule.scrollIntoViewIfNeeded()
      const box = await rule.boundingBox()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + offset)
      await press('Backspace')
      await expect(rules).toHaveCount(1)
      await expect(paragraphs).toHaveText(text)
      await press('Control+z')
      await expect(rules).toHaveCount(2)
    }
    await start('After')
    await press('Backspace')
    await expect(rules).toHaveCount(1)
    await expect(paragraphs).toHaveText(text)
    await press('Control+z')
    await expect(rules).toHaveCount(2)
    for (const [label, block] of [['End', table], ['Below', code]]) {
      await start(label)
      await press('Backspace')
      await expect(block).toHaveCount(1)
      await expect(paragraphs).toHaveText(text)
      await press('Backspace')
      await expect(block).toHaveCount(0)
      await expect(paragraphs).toHaveText(text)
      await press('Control+z')
      await expect(block).toHaveCount(1)
    }
    const content = code.locator('.cm-content')
    await expect(content).toHaveText('abc')
    await content.click()
    await press('Control+a')
    await press('Backspace')
    await expect(content).toHaveText('')
    await start('Below')
    await press('Backspace')
    await expect(code).toHaveCount(0)
    await expect(paragraphs).toHaveText(text)
    await press('Control+z')
    await expect(code).toHaveCount(1)
    if (await content.textContent() === '')
      await press('Control+z')
    await expect(content).toHaveText('abc')
    await start('Below')
    await press('Shift+End')
    await press('Backspace')
    await press('Backspace')
    await expect(code.locator('.cm-content')).toHaveText('abc')
    await press('Backspace')
    await expect(code).toHaveCount(0)
    await start('After')
    await press('Backspace')
    await press('Control+s')
    await expect.poll(() => fs.readFile(path.join(directory, name), 'utf8')).toContain('Before\n\nAfter')
    const saved = await fs.readFile(path.join(directory, name), 'utf8')
    expect(saved).not.toContain('```')
    expect(saved).toContain('| C | D |')
    await start('Before')
    await press('Shift+End')
    await press('Backspace')
    await press('Backspace')
    await expect(rules).toHaveCount(0)
    await expect(paragraphs).toHaveText(['', 'After', '', 'End'])
  })
})
