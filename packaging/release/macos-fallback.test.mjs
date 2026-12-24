import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Run with node --test before installing workspace dependencies.
import { test } from 'node:test'
import { readBuddyReleaseMetadata } from '../buddy/release/artifacts.mjs'
import { checkCircle, checkDigest, checkInputs, checkRun } from './macos-fallback.mjs'

const sha = 'a'.repeat(40)
const run = {
  head_sha: sha,
  head_branch: 'master',
  head_repository: { full_name: 'QAyong/XTLaw' },
  event: 'workflow_dispatch',
  path: '.github/workflows/release.yml',
  status: 'completed',
  conclusion: 'failure',
}
const { artifacts } = readBuddyReleaseMetadata()
const packages = artifacts.filter(item => item.target !== 'dmg').map(item => ({ name: item.artifact, expired: false, workflow_run: { head_sha: sha } }))
const job = {
  branch: `xtlaw-macos-${sha}`,
  build_num: 2,
  vcs_revision: sha,
  vcs_url: 'https://github.com/QAyong/XTLaw',
  status: 'success',
  workflows: { workflow_name: 'macos-release', job_name: 'verify-macos-26', job_id: 'ff02b3e1-800c-471e-8ed2-8a61b3b6e041' },
}

test('normal release needs no extra inputs, fallback needs two numeric IDs', () => {
  assert.equal(checkInputs('', ''), false)
  assert.equal(checkInputs('123', '2'), true)
  for (const [id, number] of [['', '2'], ['1', ''], ['../1', '2'], ['2', '0']])
    assert.throws(() => checkInputs(id, number))
})

test('only reuse a completed unsuccessful release of this exact revision', () => {
  checkRun(run, sha, packages)
  for (const change of [{ head_sha: 'b'.repeat(40) }, { head_branch: 'pr' }, { status: 'queued' }, { conclusion: 'success' }, { path: 'ci.yml' }, { head_repository: null }])
    assert.throws(() => checkRun({ ...run, ...change }, sha, packages))
})

test('reject missing, expired, duplicate or unrelated platform packages', () => {
  for (const change of [[], [...packages, packages[0]], [{ ...packages[0], expired: true }], [{ ...packages[0], workflow_run: null }]])
    assert.throws(() => checkRun(run, sha, [...packages.slice(1), ...change]))
})

test('require the final verification job from the pinned branch and revision', () => {
  assert.equal(checkCircle(job, sha, '2'), `https://output.circle-artifacts.com/output/job/${job.workflows.job_id}/artifacts/0/macos`)
  for (const change of [{ branch: 'master' }, { vcs_revision: 'other' }, { build_num: 1 }, { status: 'running' }, { vcs_url: 'another repo' }, { workflows: { ...job.workflows, job_name: 'build-macos' } }])
    assert.throws(() => checkCircle({ ...job, ...change }, sha, '2'))
})

test('checksum binds both bytes and release filename', () => {
  const digest = 'f'.repeat(64)
  const line = `${digest}  ${artifacts.find(item => item.target === 'dmg').name}\n`
  checkDigest(line, digest)
  assert.throws(() => checkDigest(line, '0'.repeat(64)))
  assert.throws(() => checkDigest(`${digest}  other.dmg`, digest))
})
