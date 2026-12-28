/**
 * DB module
 * @module lib/db
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import Pool from 'pg-pool'
import { migrate } from './migration/migration.mjs'

const parsed = new URL(process.env.PASSWEAVERAPI_PRISMA_URL)

const sslMode = parsed.searchParams.get('sslmode')
let ssl

if (ssl === undefined && sslMode) {
  if (sslMode === 'disable') {
    ssl = false
  } else if (sslMode === 'no-verify') {
    ssl = { rejectUnauthorized: false }
  } else {
    ssl = { rejectUnauthorized: true }
  }
}

const poolOptions = {
  host: parsed.hostname,
  port: parsed.port ? Number(parsed.port) : 5432,
  database: parsed.pathname.replace(/^\//, '') || undefined,
  user: parsed.username ? decodeURIComponent(parsed.username) : undefined,
  password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
  ssl
}

const pool = new Pool(poolOptions)

/**
 * Performs the database schema migration to the latest version
 */
export async function migrateSchema () {
  return await migrate()
}

/**
 * Test the database connection
 */
export async function testConnection () {
  try {
    await pool.query('select 1')
    return true
  } catch (err) {
    return false
  }
}

export { pool as PGDB }
