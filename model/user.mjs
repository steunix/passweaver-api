/**
 * User object module
 * @module model/user
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import { PGDB } from '../lib/db.mjs'
import * as Crypt from '../lib/crypt.mjs'
import * as Events from '../lib/event.mjs'
import * as Const from '../lib/const.mjs'
import { newId } from '../lib/id.mjs'

/**
 * Return true if the user exists
 * @param {string} id User
 * @returns {boolean} True if the user exists
 */
export async function exists (id) {
  const user = await PGDB.query('select id from users where id=$1', [id])
  return user.rows.length > 0
}

/**
 * Return groups for a user
 * @param {string} user User
 * @returns {Array} Array of groups
 */
export async function groups (user) {
  const groups = await PGDB.query('select * from groupsmembers where userid=$1', [user])
  return groups.rows
}

/**
 * Create a user
 * @param {string} login User login
 * @param {string} firstName User first name
 * @param {string} lastName User last name
 * @param {string} email User email
 * @param {string} locale User locale
 * @param {string} authMethod User authentication method
 * @param {string} secret User secret
 */
export async function provisionLDAP (login, firstName, lastName, email, locale, authMethod, secret) {
  // Creates user
  const newUserId = newId()

  try {
    await PGDB.query('begin')
    const hash = await Crypt.hashPassword(secret)

    await PGDB.query('insert into users (id, login, firstname, lastname, locale, authmethod, email, secret, secretexpiresat) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [newUserId, login.toLowerCase(), firstName, lastName, locale || 'en_US', authMethod, email.toLowerCase(), hash, new Date(2050, 12, 31, 23, 59, 59)])

    // Creates personal folder
    const newFolderId = newId()
    await PGDB.query('insert into folders (id, description, parent, personal, userid) values ($1, $2, $3, $4, $5)',
      [newFolderId, login, Const.PW_FOLDER_PERSONALROOTID, true, newUserId])

    // Add user to 'Everyone' group
    await PGDB.query('insert into groupsmembers (groupid, userid) values ($1, $2)',
      [Const.PW_GROUP_EVERYONEID, newUserId])

    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    throw err
  }

  await Events.add(newUserId, Const.EV_ACTION_LDAPPROVISION, Const.EV_ENTITY_USER, newUserId)

  return newUserId
}
