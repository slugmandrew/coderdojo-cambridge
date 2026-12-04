import { mkdtempSync, rmSync } from 'fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, expect, test } from 'vitest'
import { createContentStore } from './content'

const temporaryDirectories: string[] = []

afterEach(() => {
  while (temporaryDirectories.length) rmSync(temporaryDirectories.pop()!, { recursive: true })
})

test('postpones the existing December session by one week', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'codeclub-content-'))
  temporaryDirectories.push(directory)
  const databaseFile = path.join(directory, 'content.sqlite')
  createContentStore(databaseFile).close()

  const existingDatabase = new DatabaseSync(databaseFile)
  existingDatabase.prepare("UPDATE club_sessions SET date = '2026-12-12' WHERE id = '2026-12-12'").run()
  existingDatabase.prepare("DELETE FROM metadata WHERE key = 'december_2026_postponed'").run()
  existingDatabase.close()

  const migrated = createContentStore(databaseFile)
  expect(migrated.getSchedule().sessions.find(({ id }) => id === '2026-12-12')?.date).toBe('2026-12-19')
  migrated.close()
})

test('an intentionally empty schedule remains empty after reopening the database', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'codeclub-content-'))
  temporaryDirectories.push(directory)
  const databaseFile = path.join(directory, 'content.sqlite')
  const first = createContentStore(databaseFile)
  first.saveSchedule([])
  first.close()

  const reopened = createContentStore(databaseFile)
  expect(reopened.getSchedule().sessions).toEqual([])
  reopened.close()
})

test('lists one unified project catalogue with topic memberships', () => {
  const store = createContentStore(':memory:')
  const catalog = store.listProjects()

  expect(catalog.projects.length).toBeGreaterThan(60)
  expect(new Set(catalog.projects.map((project) => project.slug)).size).toBe(catalog.projects.length)
  expect(catalog.projects.find((project) => project.slug === 'storytime')?.collections).toEqual(expect.arrayContaining(['pythonProjects', 'storyProjects']))
  expect(catalog.projects.find((project) => project.slug === 'target-practice')?.collections).toContain('gameProjects')
  expect(catalog.projects.find((project) => project.slug === 'mandala')?.collections).toContain('creativeProjects')
  expect(catalog.projects.find((project) => project.slug === 'web-design-module-1')?.collections).toContain('webDesignProjects')
  expect(catalog.projects.every((project) => project.collections.some((collection) => !['projects', 'pythonProjects'].includes(collection)))).toBe(true)
  expect(catalog.projects.flatMap((project) => project.level)).not.toContain('Intro')

  store.close()
})

test('migrates existing Intro projects to Level 1', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'codeclub-content-'))
  temporaryDirectories.push(directory)
  const databaseFile = path.join(directory, 'content.sqlite')
  createContentStore(databaseFile).close()

  const legacyDatabase = new DatabaseSync(databaseFile)
  legacyDatabase
    .prepare(
      `INSERT INTO projects (slug, url, title, language, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run('legacy-setup', 'https://example.com/setup', 'Legacy setup', '💻 Hardware', new Date(0).toISOString())
  legacyDatabase.prepare('INSERT INTO project_levels (project_slug, level) VALUES (?, ?)').run('legacy-setup', 'Intro')
  legacyDatabase.prepare('INSERT INTO project_collections (project_slug, collection, position) VALUES (?, ?, ?)').run('legacy-setup', 'projects', 999)
  legacyDatabase.close()

  const migrated = createContentStore(databaseFile)
  expect(migrated.listProjects().projects.find((project) => project.slug === 'legacy-setup')?.level).toEqual(['Level 1'])
  migrated.close()
})

test('adds default crop settings when opening an existing project database', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'codeclub-content-'))
  temporaryDirectories.push(directory)
  const databaseFile = path.join(directory, 'content.sqlite')
  const legacyDatabase = new DatabaseSync(databaseFile)
  legacyDatabase.exec(`
    CREATE TABLE projects (
      slug TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL, language TEXT NOT NULL,
      domain TEXT, image_url TEXT, track_name TEXT, track_position INTEGER, created_by TEXT, created_at TEXT NOT NULL
    ) STRICT;
  `)
  legacyDatabase.close()

  const migrated = createContentStore(databaseFile)
  expect(migrated.listProjects().projects[0]).toMatchObject({ imageZoom: 1, imagePositionX: 50, imagePositionY: 50 })
  migrated.close()
})

test('publishes a project into the main catalogue and selected topics', () => {
  const store = createContentStore(':memory:')

  store.addProject(
    {
      title: 'A new story',
      url: 'https://example.com/new-story',
      language: '🐱 Scratch',
      level: ['Level 1'],
      collections: ['storyProjects', 'gameProjects'],
    },
    'mentor-123',
  )

  expect(store.listProjects().projects.find((project) => project.slug === 'a-new-story')?.collections).toEqual(
    expect.arrayContaining(['projects', 'storyProjects', 'gameProjects']),
  )
  store.close()
})

test('requires every new project to have an interest', () => {
  const store = createContentStore(':memory:')

  expect(() =>
    store.addProject(
      {
        title: 'Unclassified project',
        url: 'https://example.com/unclassified',
        language: '🐍 Python',
        level: ['Level 1'],
        collections: [],
      },
      'mentor-123',
    ),
  ).toThrow('Choose at least one supported project interest.')

  store.close()
})

test('updates an existing project without changing its stable slug', () => {
  const store = createContentStore(':memory:')

  const updated = store.updateProject('storytime', {
    title: 'Storytime remixed',
    url: 'https://example.com/storytime-remixed',
    language: '🐍 Python',
    level: ['Level 2', 'Level 3'],
    collections: ['gameProjects'],
    imageUrl: '/project-images/123e4567-e89b-12d3-a456-426614174000.jpg',
    imageZoom: 1.75,
    imagePositionX: 20,
    imagePositionY: 80,
  })

  expect(updated).toMatchObject({
    slug: 'storytime',
    title: 'Storytime remixed',
    domain: 'example.com',
    level: ['Level 2', 'Level 3'],
    imageUrl: '/project-images/123e4567-e89b-12d3-a456-426614174000.jpg',
    imageZoom: 1.75,
    imagePositionX: 20,
    imagePositionY: 80,
  })
  expect(updated.collections).toContain('gameProjects')
  expect(updated.collections).not.toContain('storyProjects')
  store.close()
})

test('does not update a project that does not exist', () => {
  const store = createContentStore(':memory:')

  expect(() =>
    store.updateProject('missing-project', {
      title: 'Missing project',
      url: 'https://example.com/missing',
      language: '🐍 Python',
      level: ['Level 1'],
      collections: ['storyProjects'],
    }),
  ).toThrow('That project could not be found.')

  store.close()
})
