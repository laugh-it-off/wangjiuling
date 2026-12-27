declare module 'turndown' {
  export default class TurndownService {
    constructor(options?: Record<string, unknown>)
    addRule(
      key: string,
      rule: {
        filter: unknown
        replacement: (content: string, node: unknown) => string
        append?: unknown
      }
    ): this
    use(plugin: unknown): this
    turndown(input: string): string
  }
}

declare module '@joplin/turndown-plugin-gfm' {
  export const gfm: unknown
}
