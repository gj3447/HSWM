/** Outcome-independent syntax representation. The extractor receives source text as its only input. */
import { readFileSync } from "node:fs"
import ts from "../../src/hswm/effect-runtime/node_modules/typescript/lib/typescript.js"

export function exportFeatures(source) {
  if (ts.version !== "5.9.3") throw Error("Expected TypeScript 5.9.3")
  const file = ts.createSourceFile("input.js", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  const directFunction = file.statements.some(statement => ts.isFunctionDeclaration(statement) &&
    statement.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword))
  // Reuse the template-range test from the original upper study at 6887127.
  const offsets = Array.from(source.matchAll(/^\s*export(?=\s)/gmu),
    match => match.index + match[0].length - "export".length)
  const ranges = []
  function visit(node) {
    if (ts.isTemplateLiteralToken(node) && !node.isUnterminated) ranges.push([node.getStart(file), node.getEnd()])
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { exportInCjs: Number(offsets.length > 0),
    inside: Number(offsets.length > 0 && offsets.every(start => ranges.some(([a,b]) => start >= a && start + 6 <= b))),
    directFunction: Number(directFunction) }
}

if (import.meta.main) console.log(JSON.stringify(JSON.parse(readFileSync(0,"utf8")).map(exportFeatures)))
