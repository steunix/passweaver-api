/**
 * User controller module
 * @module controllers/users
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import { newId, newUuid7 } from '../../../lib/id.mjs'
import * as R from '../../../lib/response.mjs'
import * as Events from '../../../lib/event.mjs'
import * as Const from '../../../lib/const.mjs'
import * as Auth from '../../../lib/auth.mjs'
import * as Crypt from '../../../lib/crypt.mjs'
import * as Cache from '../../../lib/cache.mjs'
import * as JV from '../../../lib/jsonvalidator.mjs'
import * as Folder from '../../../model/folder.mjs'

import { isReadOnly } from '../../../lib/auth.mjs'

import { PGDB } from '../../../lib/db.mjs'

/**
 * Get a user
 * @param {object} req Express request
 * @param {object} res Express response
 * @param {Function} next Express next callback
 */
export async function get (req, res, next) {
  const userid = req.params.id

  // Must be admin if reading another user
  if (req.user !== userid) {
    if (!await Auth.isAdmin(req)) {
      res.status(R.FORBIDDEN).send(R.forbidden())
      return
    }
  }

  // Search user
  let user = await PGDB.query(
    'select id, login, firstname, lastname, authmethod, locale, email, active, createdat, updatedat, personalsecret from users where id = $1',
    [userid]
  )
  user = user.rows[0] || null

  if (user === null) {
    res.status(R.NOT_FOUND).send(R.ko('User not found'))
    return
  }

  // Returns wether a personal password has been set
  user.haspersonalsecret = user.personalsecret !== null
  delete (user.personalsecret)

  res.send(R.ok(user))
}

/**
 * Get users list
 * @param {object} req Express request
 * @param {object} res Express response
 * @param {Function} next Express next callback
 */
export async function list (req, res, next) {
  let select = 'id, login, lastname, firstname, authmethod, locale, email, secret, secretexpiresat, active, createdat, updatedat'

  // Must be admin
  if (!await Auth.isAdmin(req)) {
    select = 'id, login, firstname, lastname'
  }

  // Search user
  let users
  if (req.query?.search) {
    users = await PGDB.query(
      `select ${select} from users where login ilike $1 or firstname ilike $1 or lastname ilike $1 or email ilike $1 order by lastname asc`,
      [`%${req.query.search}%`]
    )
  } else {
    users = await PGDB.query(
      `select ${select} from users order by lastname asc`
    )
  }

  res.send(R.ok(users.rows || []))
}

/**
 * Get a user groups
 * @param {object} req Express request
 * @param {object} res Express response
 * @param {Function} next Express next callback
 */
export async function getGroups (req, res, next) {
  const userid = req.params.id

  // Must be admin if reading another user
  if (req.user !== userid) {
    if (!await Auth.isAdmin(req)) {
      res.status(R.FORBIDDEN).send(R.forbidden())
      return
    }
  }

  // Search user's groups
  const groups = await PGDB.query(
    'select g.* from groupsmembers gm join groups g on gm.groupid = g.id where gm.userid = $1 order by g.description asc',
    [userid]
  )

  res.send(R.ok(groups.rows || []))
}

/**
 * Create a user
 * @param {object} req Express request
 * @param {object} res Express response
 * @param {Function} next Express next callback
 */
export async function create (req, res, next) {
  // Check if system is readonly
  if (await isReadOnly(req)) {
    res.status(R.CONFLICT).send(R.conflict())
    return
  }

  // Must be admin
  if (!await Auth.isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Validate payload
  if (!JV.validate(req.body, 'user_create')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  // Check for login uniqueness
  const login = await PGDB.query(
    'select id from users where login = $1',
    [req.body.login.toLowerCase()]
  )
  if (login.rows.length > 0) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Login already exist'))
    return
  }

  // Creates user
  const newUserId = newId()
  try {
    const hash = await Crypt.hashPassword(req.body.secret)

    await PGDB.query('begin')
    await PGDB.query(
      'insert into users (id, login, firstname, lastname, locale, authmethod, email, secret, secretexpiresat, updatedat) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, current_timestamp)',
      [
        newUserId,
        req.body.login.toLowerCase(),
        req.body.firstname,
        req.body?.lastname,
        req.body?.locale ?? 'en_US',
        req.body?.authmethod ?? 'local',
        req.body.email.toLowerCase(),
        hash,
        new Date(2050, 12, 31, 23, 59, 59)
      ]
    )

    // Creates personal folder
    const newFolderId = newId()
    await PGDB.query(
      'insert into folders (id, description, parent, personal, userid, updatedat) values ($1, $2, $3, $4, $5, current_timestamp)',
      [newFolderId, req.body.login, Const.PW_FOLDER_PERSONALROOTID, true, newUserId]
    )

    // Add user to 'Everyone' group
    const newGroupMemberId = newUuid7()
    await PGDB.query(
      'insert into groupsmembers (id, groupid, userid, updatedat) values ($1, $2, $3, current_timestamp)',
      [newGroupMemberId, Const.PW_GROUP_EVERYONEID, newUserId]
    )

    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    res.status(R.INTERNAL_SERVER_ERROR).send(R.ko('Failed to create user'))
    return
  }

  await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_USER, newUserId)
  await Cache.resetFoldersTree()

  res.status(R.CREATED).send(R.ok({ id: newUserId }))
}

/**
 * Update a user
 * @param {object} req Express request
 * @param {object} res Express response
 * @param {Function} next Express next callback
 */
export async function update (req, res, next) {
  // Check if system is readonly
  if (await isReadOnly(req)) {
    res.status(R.CONFLICT).send(R.conflict())
    return
  }

  const userid = req.params.id

  // Must be admin if updating another user
  if (req.user !== userid) {
    if (!await Auth.isAdmin(req)) {
      res.status(R.FORBIDDEN).send(R.forbidden())
      return
    }
  }

  // Validate payload
  if (!JV.validate(req.body, 'user_update')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  // If not admin, the only change possible is the password
  if (!await Auth.isAdmin(req)) {
    if (!req.body.secret) {
      res.status(R.BAD_REQUEST).send(R.badRequest())
      return
    }
    req.body = { secret: req.body.secret }
  }

  // Search user
  let user = await PGDB.query(
    'select * from users where id = $1',
    [userid]
  )
  user = user.rows[0] || null

  if (user === null) {
    res.status(R.NOT_FOUND).send(R.ko('User not found'))
    return
  }

  // Check for login uniqueness, if changed
  if (req.body.login && req.body.login !== user.login) {
    let login = await PGDB.query(
      'select id from users where login = $1',
      [req.body.login]
    )
    login = login.rows[0] || null
    if (login) {
      res.status(R.BAD_REQUEST).send(R.ko('Login already exist'))
      return
    }
  }

  const updateStruct = {}
  if (req.body.login) {
    updateStruct.login = req.body.login.toLowerCase()
  }
  if (req.body.firstname) {
    updateStruct.firstname = req.body.firstname
  }
  if (req.body.lastname) {
    updateStruct.lastname = req.body.lastname
  }
  if (req.body.authmethod) {
    updateStruct.authmethod = req.body.authmethod
  }
  if (req.body.locale) {
    updateStruct.locale = req.body.locale
  }
  if (req.body.email) {
    updateStruct.email = req.body.email.toLowerCase()
  }
  if (req.body.secret) {
    updateStruct.secret = await Crypt.hashPassword(req.body.secret)
    updateStruct.secretexpiresat = new Date(2050, 12, 31, 23, 59, 59)
  }
  if (Object.hasOwn(req.body, 'active')) {
    updateStruct.active = req.body.active
  }

  // Updates user
  let sql = 'update users set updatedat = current_timestamp, '
  const setClauses = []
  const values = []
  let i = 1
  for (const key in updateStruct) {
    setClauses.push(`${key} = $${i}`)
    values.push(updateStruct[key])
    i++
  }
  sql += setClauses.join(', ')
  sql += ` where id = $${i}`
  values.push(userid)
  await PGDB.query(sql, values)

  // If the user is being disabled, disable all API keys
  if (req.body.active === false) {
    await PGDB.query('update apikeys set active = false where userid = $1', [userid])
  }

  await Events.add(req.user, Const.EV_ACTION_UPDATE, Const.EV_ENTITY_USER, userid)
  if (req.body.secret) {
    await Events.add(req.user, Const.EV_ACTION_PWDUPDATE, Const.EV_ENTITY_USER, userid)
  }
  res.send(R.ok())
}

/**
 * Delete a user
 * @param {object} req Express request
 * @param {object} res Express response
 * @param {Function} next Express next callback
 */
export async function remove (req, res, next) {
  // Check if system is readonly
  if (await isReadOnly(req)) {
    res.status(R.CONFLICT).send(R.conflict())
    return
  }

  // Must be admin
  if (!await Auth.isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const userid = req.params.id

  // Search user
  let user = await PGDB.query('select * from users where id = $1', [userid])
  user = user.rows[0] || null

  if (user === null) {
    res.status(R.NOT_FOUND).send(R.ko('User not found'))
    return
  }

  // Admin user cannot be removed
  if (userid === Const.PW_USER_ADMINID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Admin user cannot be removed'))
    return
  }

  // Check there is no API key associated with the user
  let apiKey = await PGDB.query('select id from apikeys where userid = $1 limit 1', [userid])
  apiKey = apiKey.rows[0] || null
  if (apiKey) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('User has associated API keys'))
    return
  }

  // Delete user
  try {
    await PGDB.query('begin')

    // Delete user groups
    await PGDB.query('delete from groupsmembers where userid = $1', [userid])

    // Delete settings
    await PGDB.query('delete from usersettings where userid = $1', [userid])

    // Delete favorites
    await PGDB.query('delete from itemsfav where userid = $1', [userid])

    // Personal folders
    let personal = await PGDB.query('select id from folders where personal = true and userid = $1', [userid])
    personal = personal.rows || []

    for (const pers of personal) {
      // Delete items in full text search
      await PGDB.query('delete from itemsfts where id in (select id from items where folderid = $1)', [pers.id])

      // Delete items in personal folder
      await PGDB.query('delete from items where folderid = $1', [pers.id])

      // Delete personal folder
      await PGDB.query('delete from folders where id = $1', [pers.id])
    }

    // Backup user
    await PGDB.query('insert into usersdeleted (id, login, lastname, firstname, authmethod, locale, email, secret, secretexpiresat, personalsecret, personalkey, personalseed, active, createdat, updatedat) ' +
      'select id, login, lastname, firstname, authmethod, locale, email, secret, secretexpiresat, personalsecret, personalkey, personalseed, active, createdat, updatedat from users where id = $1', [userid])

    // Delete user
    await PGDB.query('delete from users where id = $1', [userid])
    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    throw err
  }

  await Events.add(req.user, Const.EV_ACTION_DELETE, Const.EV_ENTITY_USER, userid)

  await Cache.resetFoldersTree(user)
  await Cache.resetGroupsTree()

  res.send(R.ok())
}

/**
 * Get user activity
 * @param {Object} req Request
 * @param {Object} res Response
 * @param {Object} next Next
 */
export async function activity (req, res, next) {
  // Must be admin
  if (!await Auth.isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const act = await Events.activity(req.query?.lastid, req.params.id, null, req.query?.sort)
  res.send(R.ok(act))
}

/**
 * Get the tree of visible folders for the user
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function folders (req, res, next) {
  // Only admin can query other users
  if (req.params.id !== req.user) {
    if (!await Auth.isAdmin(req)) {
      res.status(R.FORBIDDEN).send(R.forbidden())
      return
    }
  }

  const tree = await Folder.userTree(req.params.id, req.query?.permissions)
  res.send(R.ok(tree))
}
