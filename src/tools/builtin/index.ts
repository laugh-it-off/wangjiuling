import type { ToolDefinition } from '../types.js'
import type { WebRuntime } from '../../web/types.js'
import { appLaunchTool } from './app-tool.js'
import { fileTools } from './file-tools.js'
import { shellTool } from './shell-tool.js'
import { webTools } from './web-tools.js'

/** P4.5 第一批直接工具：启动应用、文件、命令、HTTP/网页。 */
export function createBuiltinTools(
  options: { web?: WebRuntime; onWebToolCall?: (name: 'web_search' | 'web_fetch') => void } = {}
): ToolDefinition[] {
  return [appLaunchTool(), ...fileTools(), shellTool(), ...webTools(options.web, options.onWebToolCall)]
}
