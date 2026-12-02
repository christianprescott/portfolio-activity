import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'

type DemoFetcher = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>
type CreateDemoFetch = (fetcher: DemoFetcher, demoOrigin: string) => DemoFetcher

const loadCreateDemoFetch = async (): Promise<CreateDemoFetch> => {
  const html = await readFile(
    new URL('../public/index.html', import.meta.url),
    'utf8',
  )
  const moduleScript = html.match(
    /<script type="module">([\s\S]*?)<\/script>/,
  )?.[1]
  assert.ok(moduleScript)
  const functionsEnd = moduleScript.indexOf('window.fetch = createDemoFetch')
  assert.notEqual(functionsEnd, -1)

  return runInNewContext(
    `${moduleScript.slice(0, functionsEnd)}\ncreateDemoFetch`,
    { Date, Request, Response, URL },
  ) as CreateDemoFetch
}

test('demo fetch returns generated activity without fetching its activity route', async () => {
  const createDemoFetch = await loadCreateDemoFetch()
  const calls: string[] = []
  const demoFetch = createDemoFetch(async (input) => {
    calls.push(String(input))
    throw new TypeError('network unavailable')
  }, 'https://pages.example')

  const response = await demoFetch('https://pages.example/activity?count=3')
  const activities = (await response.json()) as {
    source: string
    activeAt: string
  }[]

  assert.equal(calls.length, 0)
  assert.equal(activities.length, 3)
  assert.ok(
    activities.every(({ source }) => ['pi', 'git', 'file'].includes(source)),
  )
  assert.ok(
    activities.every(({ activeAt }) => Number.isFinite(Date.parse(activeAt))),
  )
})

test('demo fetch slices requested count from the full generated activity list', async () => {
  const createDemoFetch = await loadCreateDemoFetch()
  const demoFetch = createDemoFetch(async () => {
    throw new TypeError('unexpected fetch')
  }, 'https://pages.example')

  const fullResponse = await demoFetch(
    'https://pages.example/activity?count=10',
  )
  const fullActivities = (await fullResponse.json()) as { title: string }[]
  const shortResponse = await demoFetch(
    'https://pages.example/activity?count=3',
  )
  const shortActivities = (await shortResponse.json()) as { title: string }[]

  assert.equal(fullActivities.length, 10)
  assert.deepEqual(
    shortActivities.map(({ title }) => title),
    fullActivities.slice(0, 3).map(({ title }) => title),
  )
})

test('demo fetch intercepts only its own activity route', async () => {
  const createDemoFetch = await loadCreateDemoFetch()
  const calls: string[] = []
  const fetcher: DemoFetcher = async (input) => {
    calls.push(String(input))
    return new Response('[{"title":"live"}]', { status: 200 })
  }
  const demoFetch = createDemoFetch(fetcher, 'https://pages.example')

  const demoResponse = await demoFetch('https://pages.example/activity?count=1')
  const demoActivities = (await demoResponse.json()) as { title: string }[]
  assert.equal(demoActivities.length, 1)
  assert.equal(demoActivities[0].title, 'sample-app')

  const apiResponse = await demoFetch('https://api.example/activity?count=1')
  assert.deepEqual(await apiResponse.json(), [{ title: 'live' }])

  const otherRouteResponse = await demoFetch('https://pages.example/other')
  assert.deepEqual(await otherRouteResponse.json(), [{ title: 'live' }])
  assert.equal(calls.length, 2)
})
