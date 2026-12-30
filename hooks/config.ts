import type { EngineInterface } from 'claude-code'

/** 外掛自己的資料夾。 */
export async function dataDir($: EngineInterface): Promise<string> {
  // Windows 的使用者資料夾是 USERPROFILE；Git Bash 的 HOME 可能指向別處，所以不優先採用。
  const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME'))
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${home}/.claude`
  return `${config}/session-usage`
}
