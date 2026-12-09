/**
 * 把本机 .env 里的 DEEPSEEK_API_KEY 写入 desktop/config.json，
 * 供打包后的桌面应用作为默认密钥使用（环境变量与用户配置仍然优先）。
 *
 * 生成文件不进入版本库；没有 .env 时只提示，不阻断构建。
 */

import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const envPath = path.join(projectRoot, '.env')
const targetPath = path.join(projectRoot, 'desktop', 'config.json')

function parseEnv(text) {
  const values = {}
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (!match) continue
    let value = match[2].trim()
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values[match[1]] = value
  }
  return values
}

async function main() {
  const fromEnvironment = (process.env.DEEPSEEK_API_KEY ?? '').trim()
  let apiKey = fromEnvironment

  if (!apiKey) {
    const envText = await readFile(envPath, 'utf8').catch(() => '')
    apiKey = (parseEnv(envText).DEEPSEEK_API_KEY ?? '').trim()
  }

  if (!apiKey) {
    await rm(targetPath, { force: true })
    console.warn('[embed-config] 未找到 DEEPSEEK_API_KEY，桌面版将无法使用图片识别。')
    return
  }

  await writeFile(targetPath, `${JSON.stringify({ apiKey }, null, 2)}\n`, 'utf8')
  console.log('[embed-config] 已写入 desktop/config.json（来源：%s）', fromEnvironment ? '环境变量' : '.env')
}

await main()
