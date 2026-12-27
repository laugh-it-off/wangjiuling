declare module 'mammoth' {
  interface MammothResult {
    value: string
    messages: Array<{ type?: string; message?: string }>
  }
  const mammoth: {
    convertToHtml(input: { buffer: Buffer }, options?: Record<string, unknown>): Promise<MammothResult>
    images: {
      imgElement(
        convert: (image: { read(encoding: string): Promise<string> }) => Promise<{ src: string; alt?: string }>
      ): unknown
    }
  }
  export default mammoth
}

declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export function getDocument(input: Record<string, unknown>): {
    promise: Promise<{
      numPages: number
      getPage(n: number): Promise<{
        getTextContent(): Promise<{ items: Array<Record<string, unknown>> }>
        getViewport(input: { scale: number }): { width: number; height: number }
        render(input: Record<string, unknown>): { promise: Promise<void> }
        cleanup(): void
      }>
      getMetadata(): Promise<{ info?: Record<string, unknown> }>
      destroy(): Promise<void>
    }>
  }
}
