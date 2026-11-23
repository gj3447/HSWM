/** Compare the actual native selector with the kernel-checked reference on a finite family. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { selectCoalitionMembers } from "../../src/hswm/effect-runtime/dist/canonical-atom-v2-semantic-coalition.js"

type Offer = { id: string; memberId: string; reservation: number; steps: number }
type Selection = { ids: string[]; reservation: number; steps: number }
type Case = { groups: Offer[][]; budget: number; maximumSteps: number; expected: Selection | null }
const lean = process.argv[2] ?? "lean"
const source = fileURLToPath(new URL("../../formal/HSWMCoalitionSelection.lean", import.meta.url))
const options: ReadonlyArray<ReadonlyArray<readonly [string, number]>> = [
  [], [["a", 1]], [["b", 2]], [["c", 1], ["d", 2]], [["b", 1], ["d", 1]], [["b", 2], ["a", 1]]
]
const cases: Case[] = []
const offer = (role: number, position: number, memberId: string, reservation: number, steps = 1 + ((role + position) % 3)): Offer =>
  ({ id: `role-${role}-offer-${position}`, memberId, reservation, steps })
const add = (groups: Offer[][], budget: number, maximumSteps: number) => {
  const selection = selectCoalitionMembers(groups, budget, maximumSteps)
  const expected = selection && { ids: selection.members.map(offer => offer.id), reservation: selection.reservation, steps: selection.steps }
  cases.push({ groups, budget, maximumSteps, expected })
}

for (const roles of [3, 4]) {
  const groupAssignments = Array.from({ length: roles }).reduce<ReadonlyArray<Offer[][]>>(
    (prefixes, _, role) => prefixes.flatMap(prefix => options.map(group =>
      [...prefix, group.map(([member, units], position) => offer(role, position, member, units))])), [[]])
  for (const groups of groupAssignments) {
    for (let budget = 0; budget <= roles * 2; budget++) add(groups, budget, 16)
    for (let steps = roles - 1; steps <= roles + 4; steps++) add(groups, roles * 2, steps)
  }
}

// All four roles share member identities and offer the maximum admitted individual reservation.
const full = Array.from({ length: 4 }, (_, role) =>
  Array.from({ length: 4 }, (_, position) => offer(role, position, `member-${position}`, 4096, 4)))
add(full, 16383, 16)
assert.equal(cases.at(-1)?.expected, null)
add(full, 16384, 15)
assert.equal(cases.at(-1)?.expected, null)
add(full, 16384, 16)
assert.deepEqual(cases.at(-1)?.expected, { ids: ["role-0-offer-0", "role-1-offer-1", "role-2-offer-2", "role-3-offer-3"],
  reservation: 16384, steps: 16 })

const check = (inputs: readonly Case[]) => spawnSync(lean, ["--run", source], {
  input: JSON.stringify(inputs) + "\n", encoding: "utf8", timeout: 60000, maxBuffer: 65536
})
const verified = check(cases)
if (verified.error) throw verified.error
assert.equal(verified.status, 0, verified.stderr || verified.stdout)
assert.deepEqual(JSON.parse(verified.stdout), { checked: cases.length })
const final = cases.at(-1)!
const wrong = check([{ ...final, expected: { ...final.expected!, reservation: 16383 } }])
if (wrong.error) throw wrong.error
assert.equal(wrong.status, 1, wrong.stderr)
assert.match(wrong.stderr, /differs at input 0/)
const wrongSteps = check([{ ...final, expected: { ...final.expected!, steps: 15 } }])
if (wrongSteps.error) throw wrongSteps.error
assert.equal(wrongSteps.status, 1, wrongSteps.stderr)
assert.match(wrongSteps.stderr, /differs at input 0/)
console.log(JSON.stringify({
  checked: cases.length, formed: cases.filter(test => test.expected !== null).length,
  held: cases.filter(test => test.expected === null).length, wrongReservationRejected: true, wrongStepCountRejected: true
}))
