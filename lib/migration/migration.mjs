/**
 * Migration module
 * @module lib/migration
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import { PGDB } from '../db.mjs'
import fs from 'node:fs/promises'

export const needVersion = 1

const initialTables = [
  'apikeys',
  'events',
  'folders',
  'folderspermissions',
  'groups',
  'groupsmembers',
  'items',
  'itemsdeleted',
  'itemsedata',
  'itemsfav',
  'itemsfts',
  'itemtypes',
  'kms',
  'onetimetokens',
  'users',
  'usersdeleted',
  'usersettings'
]

/**
 * Get the current schema version from the database
 * @returns {int} The current schema version or null if not set
 */
async function currentSchemaVersion () {
  try {
    const res = await PGDB.query('select version from schema_version')

    if (!res.rows.length) {
      return null
    }

    return res.rows[0]?.version
  } catch (err) {
    return null
  }
}

/**
 * Performs the database migration to the latest schema version
 */
export async function migrate () {
  console.log('Checking for database migration, needed version is', needVersion)

  let currentVersion = await currentSchemaVersion()

  if (currentVersion === null) {
    console.log('No current schema version found')
    // If there is no current schema version, it means:
    // - if there is no table at all, it means the database is empty and needs to be initialized
    // - if there are tables but no schema_version table, it means the database is a <3.0.0, so we assume version 1

    // Check if every table exists in the database
    let allExist = true
    let someExist = false
    for (const table of initialTables) {
      const res = await PGDB.query('select count(*)::int as cnt from pg_catalog.pg_tables where tablename=$1', [table])
      if (res.rows[0]?.cnt !== 1) {
        allExist = false
      }
      if (res.rows[0]?.cnt === 1) {
        someExist = true
      }
    }

    if (allExist) {
      console.log('All initial tables exist, assuming database is at version 1')
      // Create the schema_version table and set the version to 1
      await PGDB.query('create table schema_version(version int not null)')
      await PGDB.query('insert into schema_version(version) values($1)', [1])

      currentVersion = await currentSchemaVersion()
    } else {
      // If not all tables exist, it means the database is in an unexpected state
      if (someExist) {
        console.error('Some initial tables exist, but not all of them are present. Cannot proceed')
        throw new Error('Database is in an unexpected state: some initial tables are missing')
      }

      // If no initial tables exist, it means the database is empty and needs to be initialized
      console.log('No initial tables exist, initialization needed...')
      await initializeDatabase()

      currentVersion = await currentSchemaVersion()
    }
  }

  console.log('Current schema version is', currentVersion)

  // Repeat migration until the current version reaches the needed version
  while (currentVersion < needVersion) {
    await migrateToVersion(currentVersion)
    currentVersion = await currentSchemaVersion()
  }
}

/**
 * Migrate to a given version
 * @param {int} toVersion The schema version to migrate to
 */
async function migrateToVersion (toVersion) {
  console.log(`Migrating to version ${toVersion}...`)
  const migFilename = `migration_${toVersion}.sql`
  const migPath = `./sql/${migFilename}`

  let sql
  try {
    sql = await fs.readFile(new URL(migPath, import.meta.url), 'utf8')
  } catch (err) {
    throw new Error(`Failed to read migration file ${migFilename}: ${err.message}`)
  }

  try {
    await PGDB.query(sql)
  } catch (err) {
    throw new Error(`Failed to execute migration file ${migFilename}: ${err.message}`)
  }
}

/**
 * Initialize the database by executing the initialization and seedSQL files
 */
async function initializeDatabase () {
  console.log('Initializing database...')
  const initFilename = 'initialize.sql'
  const initPath = `./sql/${initFilename}`

  let sql
  try {
    sql = await fs.readFile(new URL(initPath, import.meta.url), 'utf8')
  } catch (err) {
    throw new Error(`Failed to read initialization file ${initFilename}: ${err.message}`)
  }

  try {
    console.log(`Executing initialization file ${initFilename}...`)
    await PGDB.query(sql)
  } catch (err) {
    throw new Error(`Failed to execute initialization file ${initFilename}: ${err.message}`)
  }

  const seedFilename = 'seed.sql'
  const seedPath = `./sql/${seedFilename}`

  try {
    sql = await fs.readFile(new URL(seedPath, import.meta.url), 'utf8')
  } catch (err) {
    throw new Error(`Failed to read seed file ${seedFilename}: ${err.message}`)
  }

  try {
    console.log(`Executing seed file ${seedFilename}...`)
    await PGDB.query(sql)
  } catch (err) {
    throw new Error(`Failed to execute seed file ${seedFilename}: ${err.message}`)
  }

  if (process.env?.PASSWEAVER_AUTO_TEST === '1') {
    console.log('PASSWEAVER_AUTO_TEST is enabled, adding test data...')

    const testFilename = 'seed_test.sql'
    const testPath = `./sql/${testFilename}`

    try {
      sql = await fs.readFile(new URL(testPath, import.meta.url), 'utf8')
    } catch (err) {
      throw new Error(`Failed to read test seed file ${testFilename}: ${err.message}`)
    }

    try {
      console.log(`Executing test seed file ${testFilename}...`)
      await PGDB.query(sql)
    } catch (err) {
      throw new Error(`Failed to execute test seed file ${testFilename}: ${err.message}`)
    }
  }
}
