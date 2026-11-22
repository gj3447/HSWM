/** Ordered action evidence for the finite cross-layer map fixture. */
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Either } from '../../src/hswm/effect-runtime/node_modules/effect/dist/esm/index.js';
import { decodeCrossLayerInputPacket, transitionToyState } from '../../src/hswm/effect-runtime/dist/cross-layer-map-domain.js';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = value => hash(JSON.stringify(value));
const check = (ok, detail) => { if (!ok) throw new Error(detail); };
const sum = values => values.reduce((total, item) => total + item, 0);

export async function withTrajectory(path, forecastsSha256, use) {
  const file = await open(path, 'wx', 0o600);
  let previous = null;
  let sequence = 0;
  const append = async event => {
    const body = { sequence: sequence + 1, previous, event };
    const sha256 = digest(body);
    await file.writeFile(`${JSON.stringify({ ...body, sha256 })}\n`);
    await file.sync();
    sequence++;
    previous = sha256;
    return sha256;
  };
  try {
    await append({ kind: 'FORECASTS_SEALED', forecastsSha256 });
    const directory = await open(dirname(path), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
    return await use(append);
  } finally {
    await file.close();
  }
}

export function actionIntent(forecast) {
  return { kind: 'ACTION_STARTED', action: forecast.action, forecastTraceSha256: forecast.trace.traceSha256,
    frameSha256: forecast.trace.frameSha256, packetSha256: digest(forecast.packet),
    window: forecast.packet.subject.requested.window };
}

export function readActionChain(forecastsBytes, ledgerBytes) {
  const sealed = JSON.parse(forecastsBytes);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(ledgerBytes);
  check(text.endsWith('\n'), 'Action trajectory is incomplete');
  const lines = text.trimEnd().split('\n').map(line => JSON.parse(line));
  const forecasts = sealed.forecasts;
  check(Array.isArray(forecasts) && forecasts.length > 0 && lines.length === 1 + 2 * forecasts.length,
    'Action trajectory has missing or extra events');
  let previous = null;
  for (const [index, record] of lines.entries()) {
    const body = { sequence: index + 1, previous, event: record.event };
    check(record.sequence === body.sequence && record.previous === previous && record.sha256 === digest(body),
      'Action trajectory hash/order differs');
    previous = record.sha256;
  }
  check(digest(lines[0].event) === digest({ kind: 'FORECASTS_SEALED', forecastsSha256: hash(forecastsBytes) }),
    'The action trajectory does not start with the exact sealed forecasts');
  return { sealed, lines };
}

export function auditTrajectory(forecastsBytes, ledgerBytes) {
  const { sealed: { forecasts }, lines } = readActionChain(forecastsBytes, ledgerBytes);
  const actions = new Set();
  const traces = new Set();
  const audited = [];
  let commonState;
  for (const [index, forecast] of forecasts.entries()) {
    const decoded = decodeCrossLayerInputPacket(forecast.packet);
    check(Either.isRight(decoded), 'Invalid forecast source or window');
    const packet = decoded.right;
    const { action, trace } = forecast;
    check(!actions.has(action) && !traces.has(trace.traceSha256) && packet.subject.requested.action === action &&
      trace.traceSha256 === trace.traceContent.sha256 && trace.event === `event:forecast:${action}` &&
      (trace.prediction === '0' || trace.prediction === '1') && trace.predictionSha256 === hash(trace.prediction),
    'Invalid or duplicate forecast branch');
    actions.add(action);
    traces.add(trace.traceSha256);
    const source = { observation: packet.subject.observation, asOf: packet.subject.asOf, window: packet.subject.requested.window };
    if (commonState === undefined) commonState = digest(source);
    else check(digest(source) === commonState, 'Forecast branches did not share a source snapshot and window');
    const started = lines[1 + 2 * index], final = lines[2 + 2 * index].event;
    check(digest(started.event) === digest(actionIntent(forecast)), 'Action start differs from its forecast');
    const expected = transitionToyState(packet.subject.observation, action);
    check(final.kind === 'ACTION_OBSERVED' && final.action === action && final.startSha256 === started.sha256 &&
      final.observedAtTick === packet.subject.requested.window.end && final.observation.r === expected.r && final.observation.h === expected.h,
    'Action observation differs from a replay of that branch');
    check(final.nativeOutcome.traceSha256 === trace.traceSha256 && final.nativeOutcome.predictionSha256 === trace.predictionSha256 &&
      final.nativeOutcome.observed === String(expected.r) && final.nativeOutcome.source === 'fixture:finite-toy-rh/v1',
    'Observation is attached to another native forecast');
    audited.push({ forecast, observed: final, predictorLoss: (Number(trace.prediction) - expected.r) ** 2,
      noChangeLoss: (packet.subject.observation.r - expected.r) ** 2 });
  }
  return { audited, forecastSha256: hash(forecastsBytes), trajectorySha256: hash(ledgerBytes),
    predictorBrier: sum(audited.map(row => row.predictorLoss)) / audited.length,
    noChangeBrier: sum(audited.map(row => row.noChangeLoss)) / audited.length };
}
