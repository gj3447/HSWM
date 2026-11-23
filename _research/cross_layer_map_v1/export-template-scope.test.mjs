import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportCueInsideTemplate } from './export-template-scope.mts'

const fence = String.fromCharCode(96)
const substitution = '$' + '{'
const cue = 'export const x = 1;'
const literal = text => fence + '\n' + text + '\n' + fence

test('identifies the cue in a template literal in ordinary surrounding code', () => {
  assert.equal(exportCueInsideTemplate('const greeting = ' + literal(cue) + ';'), true)
  assert.equal(exportCueInsideTemplate('const greeting = ' + literal('escaped \\' + substitution + 'value}\n' + cue) + ';'), true)
})

test('checks literal segments on both sides of interpolation', () => {
  const text = fence + '\n' + cue + '\n' + substitution + '1}\n' + cue + '\n' + fence
  assert.equal(exportCueInsideTemplate(text), true)
  const mixed = literal(cue) + ';\n' + cue
  assert.equal(exportCueInsideTemplate(mixed), false)
  const expression = fence + '\n' + substitution + '(() => {\n' + cue + '\n})()}\n' + fence
  assert.equal(exportCueInsideTemplate(expression), false)
})

test('refuses to classify an active, commented, absent or unterminated cue as template text', () => {
  for (const source of [cue, '/*\n' + cue + '\n*/', 'const x = 1;', fence + '\n' + cue]) {
    assert.equal(exportCueInsideTemplate(source), false)
  }
})
