    // Instrumentation injected after the published training and admission have finished.
    const destination = process.env["HSWM_LOWER_GOAL_OUT"]
    if (destination && contextual) {
      const biasHead = (yield* runtime.snapshot).journalHead.sha256
      const meta = {
        workerSha256: digest(script),
        common: { schema, deploy, common: common.key, factorKeys, gates, cell },
        lower: {
          bias: { directory: ".", policyKey: learned.policyKey, head: biasHead,
            evidenceSha256: learned.coalitionOutcomeEvidence.sha256, owner: base.owner },
          contextual: { directory: "coalition-reward-controls", policyKey: contextual.contextual.policyKey,
            head: contextual.head.sha256, evidenceSha256: contextual.contextual.coalitionOutcomeEvidence.sha256, owner: contextBase.owner }
        }
      }
      writeFileSync(join(destination,"actors.json"), JSON.stringify(meta), {flag:"wx"})
      writeFileSync(join(destination,"lower-worker.mjs"), script, {flag:"wx"})
      execFileSync("mv", ["--",root,join(destination,"journals")])
      return
    }
