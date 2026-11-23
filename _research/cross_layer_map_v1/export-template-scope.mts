/** Scope the existing line-initial export cue to parsed template literal text. */
import ts from "../../src/hswm/effect-runtime/node_modules/typescript/lib/typescript.js"

export function exportCueInsideTemplate(source: string): boolean {
  const offsets = Array.from(source.matchAll(/^\s*export(?=\s)/gmu),
    match => match.index + match[0].length - "export".length)
  if (offsets.length === 0) return false

  const file = ts.createSourceFile("scope.cjs", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  const literalRanges: Array<{ start: number; end: number }> = []
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateLiteralToken(node) && !node.isUnterminated) {
      literalRanges.push({ start: node.getStart(file), end: node.getEnd() })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)

  return offsets.every(offset => literalRanges.some(range =>
    offset >= range.start && offset + "export".length <= range.end))
}
