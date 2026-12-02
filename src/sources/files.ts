import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { basename, join } from 'node:path'
import type { Activity } from '../activity.ts'
import { readDir } from '../read-dir.ts'

const execFileAsync = promisify(execFile)

const latestFileModification = async (
  directory: string,
): Promise<number | undefined> => {
  // Recursively find file mtimes and return the newest; pipefail propagates scan errors.
  const { stdout } = await execFileAsync('sh', [
    '-o',
    'pipefail',
    '-c',
    'find "$1" -type f -printf \'%T@\\n\' | awk \'{ if (!found || $1 > latest) latest = $1; found = 1 } END { if (found) printf "%.9f\\n", latest }\'',
    'sh',
    directory,
  ])
  const timestamp = stdout.trim()
  return timestamp === '' ? undefined : Number(timestamp) * 1000
}

// Reports timestamps only; file names and contents are never exposed.
export const readFileActivity = async (
  projectDir = process.env.PORTFOLIO_ACTIVITY_PROJECT_DIR,
): Promise<Activity[]> => {
  if (!projectDir) return []

  const projects = (await readDir(projectDir)).filter((entry) =>
    entry.isDirectory(),
  )
  const activities = await Promise.all(
    projects.map(async ({ name }) => {
      const activeAt = await latestFileModification(join(projectDir, name))
      return activeAt === undefined
        ? undefined
        : {
            title: basename(name),
            source: 'file' as const,
            activeAt: new Date(activeAt).toISOString(),
          }
    }),
  )
  return activities.filter((activity) => activity !== undefined)
}
