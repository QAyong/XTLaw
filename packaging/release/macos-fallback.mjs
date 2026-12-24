import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { readBuddyReleaseMetadata } from '../buddy/release/artifacts.mjs'

const repository = 'QAyong/XTLaw'
const { artifacts } = readBuddyReleaseMetadata()
const dmg = artifacts.find(item => item.target === 'dmg')

export function checkInputs(run, job) {
  if (!run && !job)
    return false
  if (![run, job].every(value => /^[1-9]\d{0,17}$/.test(value)))
    throw new Error('Provide both the original GitHub run ID and the CircleCI verification job number')
  return true
}

export function checkRun(run, sha, packages) {
  if (!/^[a-f0-9]{40}$/.test(sha) || run.head_sha !== sha || run.head_branch !== 'master'
    || run.head_repository?.full_name !== repository || run.path !== '.github/workflows/release.yml'
    || run.event !== 'workflow_dispatch' || run.status !== 'completed' || !['failure', 'cancelled'].includes(run.conclusion)) {
    throw new Error('Expected a failed or cancelled release from the same master commit')
  }
  for (const { artifact } of artifacts.filter(item => item !== dmg)) {
    const matches = packages.filter(item => item.name === artifact)
    if (matches.length !== 1 || matches[0].expired !== false || matches[0].workflow_run?.head_sha !== sha)
      throw new Error(`Missing, expired or mismatched package: ${artifact}`)
  }
}

export function checkCircle(job, sha, number) {
  const workflow = job.workflows
  if (job.status !== 'success' || job.vcs_revision !== sha || job.branch !== `xtlaw-macos-${sha}`
    || job.vcs_url !== `https://github.com/${repository}` || String(job.build_num) !== number
    || workflow?.workflow_name !== 'macos-release' || workflow.job_name !== 'verify-macos-26'
    || !/^[a-f0-9-]{36}$/.test(workflow.job_id)) {
    throw new Error('Expected a successful macOS 26 verification for this release commit')
  }
  return `https://output.circle-artifacts.com/output/job/${workflow.job_id}/artifacts/0/macos`
}

export function checkDigest(manifest, digest) {
  if (manifest.trimEnd() !== `${digest}  ${dmg.name}`)
    throw new Error(`CircleCI checksum mismatch for ${dmg.name}`)
}

function download(url, args = []) {
  return execFileSync('curl', ['--proto', '=https', '--proto-redir', '=https', '-fsSL', '--retry', '3', ...args, url], { encoding: 'utf8' })
}

function importPackage(run, number, sha) {
  const github = path => JSON.parse(execFileSync('gh', ['api', `repos/${repository}/actions/runs/${run}${path}`], { encoding: 'utf8' }))
  checkRun(github(''), sha, github('/artifacts?per_page=100').artifacts)
  const job = JSON.parse(download(`https://circleci.com/api/v1.1/project/github/${repository}/${number}`))
  const base = checkCircle(job, sha, number)
  const manifest = download(`${base}/verified.sha256`)
  mkdirSync(dirname(dmg.path), { recursive: true })
  try {
    download(`${base}/${dmg.name}`, ['-o', dmg.path])
    checkDigest(manifest, createHash('sha256').update(readFileSync(dmg.path)).digest('hex'))
  }
  catch (error) {
    rmSync(dmg.path, { force: true })
    throw error
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { REUSE_RUN, CIRCLE_JOB, GITHUB_SHA } = process.env
  const fallback = checkInputs(REUSE_RUN, CIRCLE_JOB)
  if (process.argv[2] === '--import' && fallback)
    importPackage(REUSE_RUN, CIRCLE_JOB, GITHUB_SHA)
  else if (process.argv[2] !== '--check-inputs')
    throw new Error('Expected --check-inputs or --import with both fallback IDs')
}
