/** Intervene on reward values in memory, using the native update and choice kernels. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dist = join(process.argv[2], "src/hswm/effect-runtime/dist");
const load = file => import(pathToFileURL(join(dist, file)));
const { updateActivation, chooseActivation } = await load("semantic-context-activation-domain.js");
const { buildContextPlan } = await load("semantic-context-domain.js");
const { Schema } = createRequire(join(dist, "index.js"))("effect");
const { CanonicalAtomV2Schema, snapshotCanonicalAtomV2 } = await load("canonical-atom-v2-schema.js");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const stable = data => data && typeof data === "object" && !Array.isArray(data)
  ? Object.fromEntries(Object.keys(data).sort().map(k => [k, stable(data[k])]))
  : Array.isArray(data) ? data.map(stable) : data;
const digest = data => hash(JSON.stringify(stable(data)));
const take = e => { if (e._tag !== "Right") throw Error(JSON.stringify(e.left)); return e.right; };
const packet = JSON.parse(readFileSync(0, "utf8"));
let observed = packet.initial, masked = packet.initial;
const updates = [];
for (const item of packet.train) {
  const prior = digest(observed), maskedPrior = digest(masked);
  observed = take(updateActivation(observed, item.action, item.features, item.reward, item.outcome));
  // A zero-valued intervention has its own provenance and is never submitted to an owner writer.
  const counterfactual = digest({ trial: "reward-zero/v1", sourceOutcome: item.outcome, imposedReward: 0 });
  masked = take(updateActivation(masked, item.action, item.features, 0, counterfactual));
  assert.deepEqual(observed, item.expected);
  updates.push({ step: updates.length+1, candidate: item.action, reward: item.reward,
    observed_outcome: item.outcome, masked_outcome: counterfactual, observed_parent: prior,
    masked_parent: maskedPrior, observed_state: digest(observed), masked_state: digest(masked) });
}
assert.deepEqual(observed, packet.learned);
assert.deepEqual(observed.arms.map(a => a.a), masked.arms.map(a => a.a));
// Restore only learned reward coefficients. Counts, design matrices and masked lineage stay fixed.
const rescued = { ...masked, arms: masked.arms.map((arm, i) => {
  const learnedArm = observed.arms[i];
  assert.equal(learnedArm.candidateId, arm.candidateId);
  assert.equal(learnedArm.observations, arm.observations);
  return { ...arm, b: learnedArm.b };
}) };
const atoms = packet.atoms.map(a => Schema.decodeUnknownSync(CanonicalAtomV2Schema)(a)).map(snapshotCanonicalAtomV2);
const choices = [];
for (const e of packet.evaluate) {
  const spec = { contract: "hswm-semantic-context-spec/v1", event: e.event,
    mandatoryRelationUids: ["rule:mandatory"], candidates: packet.initial.arms.map(({candidateId: id}) =>
      ({id, summary: `Use the owned ${id} instruction`, relationUids: [`rule:${id}`]})),
    maximumContextBytes: 65536, minimumConfidence: 0, minimumMargin: 0 };
  const plans = packet.revisions.map(revision => take(buildContextPlan(spec, {revision, atoms})));
  const plan = plans.find(candidate => candidate.planSha256 === e.plan);
  assert.ok(plan, "exact archived evaluation plan missing");
  const choice = policy => take(chooseActivation(plan, policy, e.features, "EXPLOIT")).candidateId;
  const actual = choice(observed), alternate = choice(masked);
  const restored = choice(rescued);
  if (!process.argv.includes("--observe")) {
    assert.equal(actual, e.expected);
    assert.equal(restored, actual);
  }
  choices.push({ case:e.id, plan_sha256:plan.planSha256, observed:actual, masked:alternate, rescued:restored, archived_choice:e.expected, trace_sha256:e.trace });
}
const modules = ["semantic-context-activation-domain.js", "semantic-context-domain.js", "canonical-atom-v2-schema.js"];
console.log(JSON.stringify({ schema:"hswm-native-reward-intervention/v1", mode:"FIXED_ACTION_SEQUENCE_IN_MEMORY",
  archive_sha256:"4d3ec4211aceaa5b578ea343ad5aecc3c6b4e64763a2c2c81780a0378bd55f29",
  kernel_sha256:Object.fromEntries(modules.map(f => [f, hash(readFileSync(join(dist,f)))])),
  initial_content:"7dcf73066f709cd2e1cbc3422a2af4819c191bc9a4a7fcca6709cc885112bd57",
  observed_content:"41baa4cdd809364794a4987846c9c4df92a6aa65febec5b369d0a965abb0e862",
  fingerprint_encoding:"sha256(sorted-key UTF-8 JSON without whitespace)",
  initial_state:digest(packet.initial), observed_state:digest(observed), masked_state:digest(masked), rescued_state:digest(rescued),
  updates, choices, changed_choices:choices.filter(c => c.observed !== c.masked).length,
  fresh_model_calls:0, canonical_writes:0 }, null, 2));
