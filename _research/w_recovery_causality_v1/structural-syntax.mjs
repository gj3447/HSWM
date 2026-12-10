/** Three bounded syntax cues. No parser diagnostic, oracle, filename or expected result is consumed. */
import ts from "../../src/hswm/effect-runtime/node_modules/typescript/lib/typescript.js"

export function declarationSites(text) {
  if (ts.version!=="5.9.3") throw Error("Expected TypeScript 5.9.3")
  const file=ts.createSourceFile("input.js",text,ts.ScriptTarget.Latest,false,ts.ScriptKind.JS)
  const sites=[]
  function visit(node,parent,returnScope) {
    let cue
    if (ts.isImportDeclaration(node)) cue="import"
    else if (ts.isExportAssignment(node) || ts.isExportDeclaration(node) ||
             (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))) cue="export"
    else if (ts.isReturnStatement(node)) cue="return"
    if (cue) sites.push({cue,kind:ts.SyntaxKind[node.kind],parent:ts.SyntaxKind[parent.kind],topLevel:parent===file,
      returnScope,start:node.getStart(file),end:node.getEnd()})
    ts.forEachChild(node,child=>{
      let inner=returnScope
      if (ts.isClassStaticBlockDeclaration(node)) inner="class-static"
      else if (ts.isFunctionLike(node) && child===node.body) inner="function"
      visit(child,node,inner)
    })
  }
  visit(file,file,"source")
  return sites
}

export function structuralGates(sites,goal,mode) {
  if (!["commonjs","module"].includes(goal) || !["nodes","scoped"].includes(mode)) throw Error("Unknown goal or binding")
  const scoped=mode==="scoped", module=goal==="module"
  const forbidden=cue=>sites.some(site=>site.cue===cue && (!module || (scoped && !site.topLevel)))
  const invalidReturn=sites.some(site=>site.cue==="return" && (scoped ?
    site.returnScope==="class-static" || (module && site.returnScope==="source") : module))
  return {exportInCjs:Number(forbidden("export")),importInCjs:Number(forbidden("import")),returnInEsm:Number(invalidReturn)}
}
