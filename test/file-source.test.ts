import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  mkdtemp,
  mkdir,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readFileActivity } from '../src/sources/files.ts'

const originalCacheSeconds = process.env.PORTFOLIO_ACTIVITY_CACHE_SECONDS
process.env.PORTFOLIO_ACTIVITY_CACHE_SECONDS = '0'
const { app, resetActivityCache } = await import('../src/server.ts')
if (originalCacheSeconds === undefined)
  delete process.env.PORTFOLIO_ACTIVITY_CACHE_SECONDS
else process.env.PORTFOLIO_ACTIVITY_CACHE_SECONDS = originalCacheSeconds

const setModificationTime = async (path: string, timestamp: string) => {
  const date = new Date(timestamp)
  await utimes(path, date, date)
}

describe('File activity', () => {
  it('reports the newest regular file modification in each immediate project', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'portfolio activity files-'))
    const first = join(dir, 'first')
    const second = join(dir, 'second')
    const worktree = join(dir, 'worktree')
    const external = join(dir, 'external.txt')

    try {
      await mkdir(join(first, 'src'), { recursive: true })
      await mkdir(join(first, '.git', 'objects'), { recursive: true })
      await mkdir(join(second, '.hidden'), { recursive: true })
      await mkdir(worktree)
      await mkdir(join(dir, 'empty'))
      await writeFile(join(dir, 'root.txt'), 'not part of a project')
      await writeFile(join(first, 'src', 'old.ts'), 'old')
      await writeFile(join(first, 'src', 'new.ts'), 'new')
      await writeFile(join(first, '.git', 'objects', 'latest'), 'git metadata')
      await writeFile(join(second, 'file.txt'), 'second project')
      await writeFile(join(second, '.hidden', 'latest.txt'), 'hidden file')
      await writeFile(join(worktree, 'file.txt'), 'worktree project')
      await writeFile(join(worktree, '.git'), 'gitdir: elsewhere')
      await writeFile(external, 'outside the project')
      await symlink(external, join(first, 'linked-file'))
      await symlink(dir, join(first, 'linked-directory'))

      await setModificationTime(
        join(first, 'src', 'old.ts'),
        '2025-01-01T00:00:00Z',
      )
      await setModificationTime(
        join(first, 'src', 'new.ts'),
        '2025-01-03T00:00:00Z',
      )
      await setModificationTime(
        join(first, '.git', 'objects', 'latest'),
        '2025-01-05T00:00:00Z',
      )
      await setModificationTime(
        join(second, 'file.txt'),
        '2025-01-02T00:00:00Z',
      )
      await setModificationTime(
        join(second, '.hidden', 'latest.txt'),
        '2025-01-06T00:00:00.875Z',
      )
      await setModificationTime(
        join(worktree, 'file.txt'),
        '2025-01-04T00:00:00Z',
      )
      await setModificationTime(join(worktree, '.git'), '2025-01-08T00:00:00Z')
      await setModificationTime(external, '2025-01-06T00:00:00Z')
      await setModificationTime(join(dir, 'root.txt'), '2025-01-07T00:00:00Z')

      assert.deepStrictEqual(
        (await readFileActivity(dir)).sort((a, b) =>
          a.title.localeCompare(b.title),
        ),
        [
          {
            title: 'first',
            source: 'file',
            activeAt: '2025-01-05T00:00:00.000Z',
          },
          {
            title: 'second',
            source: 'file',
            activeAt: '2025-01-06T00:00:00.875Z',
          },
          {
            title: 'worktree',
            source: 'file',
            activeAt: '2025-01-08T00:00:00.000Z',
          },
        ],
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('returns no activity when disabled or the project directory is missing', async () => {
    assert.deepStrictEqual(await readFileActivity(''), [])
    assert.deepStrictEqual(await readFileActivity('/nonexistent'), [])
  })

  it('exposes file activity through the API without exposing a local project title', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'portfolio-activity-file-api-'))
    const originalProjectDir = process.env.PORTFOLIO_ACTIVITY_PROJECT_DIR
    const originalSessionDir = process.env.PI_CODING_AGENT_SESSION_DIR
    try {
      const project = join(dir, 'private-project')
      await mkdir(project)
      const file = join(project, 'source.ts')
      await writeFile(file, 'private content')
      await setModificationTime(file, '2025-01-03T00:00:00Z')
      process.env.PORTFOLIO_ACTIVITY_PROJECT_DIR = dir
      process.env.PI_CODING_AGENT_SESSION_DIR = '/nonexistent'
      resetActivityCache()

      const response = await app.request('http://localhost/activity')
      assert.deepStrictEqual(await response.json(), [
        { source: 'file', activeAt: '2025-01-03T00:00:00.000Z' },
      ])
    } finally {
      if (originalProjectDir === undefined)
        delete process.env.PORTFOLIO_ACTIVITY_PROJECT_DIR
      else process.env.PORTFOLIO_ACTIVITY_PROJECT_DIR = originalProjectDir
      if (originalSessionDir === undefined)
        delete process.env.PI_CODING_AGENT_SESSION_DIR
      else process.env.PI_CODING_AGENT_SESSION_DIR = originalSessionDir
      resetActivityCache()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
