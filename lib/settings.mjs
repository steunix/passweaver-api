/**
 * Settings module for the application
 * @module lib/settings
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import { PGDB } from './db.mjs'
import * as Rand from './id.mjs'

/**
 * Get user settings
 * @param {string} userid User id
 * @returns
 */
export async function get (userid) {
  const res = await PGDB.query('select setting, value from usersettings where userid=$1', [userid])

  return res.rows
}

/**
 * Set user settings
 * @param {string} userid User ID
 * @param {string} setting Setting
 * @param {string} value Setting value
 * @returns
 */
export async function set (userid, setting, value) {
  // Set settings. Empty values will delete the setting
  await PGDB.query('begin')
  try {
    const id = Rand.newUuid7()
    await PGDB.query('delete from usersettings where userid=$1 and setting=$2', [userid, setting])
    await PGDB.query('insert into usersettings (id, userid, setting, value) values ($1, $2, $3, $4)', [id, userid, setting, value])
    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    throw err
  }

  return true
}
