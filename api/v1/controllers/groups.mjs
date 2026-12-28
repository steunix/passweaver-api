/**
 * Groups controller module
 * @module controllers/groups
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import { newId, newUuid7 } from '../../../lib/id.mjs'
import * as R from '../../../lib/response.mjs'
import * as Events from '../../../lib/event.mjs'
import * as Group from '../../../model/group.mjs'
import * as User from '../../../model/user.mjs'
import * as Cache from '../../../lib/cache.mjs'
import * as Auth from '../../../lib/auth.mjs'
import * as Const from '../../../lib/const.mjs'
import * as JV from '../../../lib/jsonvalidator.mjs'
import * as Folder from '../../../model/folder.mjs'

import { isReadOnly } from '../../../lib/auth.mjs'
import { PGDB } from '../../../lib/db.mjs'

/**
 * Get a group
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function get (req, res, next) {
  // Must be admin
  if (!await Auth.isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const groupid = req.params.id

  // Search folder
  let group = await PGDB.query('select * from groups where id=$1', [groupid])
  group = group.rows[0] || null

  if (group === null) {
    res.status(R.NOT_FOUND).send(R.ko('Group not found'))
    return
  }

  res.send(R.ok(group))
}

/**
 * Get groups list
 * @param {object} req Express request
 * @param {object} res Express response
 * @param {Function} next Express next callback
 */
export async function list (req, res, next) {
  // Must be admin
  if (!await Auth.isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Search group
  let groups
  if (req.query?.search) {
    groups = await PGDB.query('select * from groups where description ilike $1 order by description asc', [`%${req.query.search}%`])
    groups = groups.rows || []
  } else {
    groups = await PGDB.query('select * from groups order by description asc')
    groups = groups.rows || []
  }

  res.send(R.ok(groups))
}

/**
 * Get group members
 * @param {object} req Express request
 * @param {object} res Express response
 * @param {Function} next Express next callback
 */
export async function getUsers (req, res, next) {
  // Must be admin
  if (!await Auth.isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const id = req.params.id

  // Search group members
  let users = await PGDB.query('select u.id, u.login, u.lastname, u.firstname, u.locale, u.authmethod, u.active, u.createdat, u.updatedat from groupsmembers g join users u on g.userid=u.id where groupid=$1 order by u.lastname asc', [id])
  users = users.rows || []

  res.send(R.ok(users))
}

/**
 * Create a group
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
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
  if (!JV.validate(req.body, 'group_create')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  // Search parent
  if (!await Group.exists(req.params.parent)) {
    res.status(R.NOT_FOUND).send(R.ko('Parent group not found'))
    return
  }

  if (req.params.parent === Const.PW_GROUP_EVERYONEID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Cannot create groups in Everyone group'))
    return
  }

  // Creates group
  const newid = newId()
  await PGDB.query('insert into groups (id, description, parent, updatedat) values ($1, $2, $3, current_timestamp)', [newid, req.body.description, req.params.parent])

  // Tree cache doesn't need to be reset, because the group is empty
  await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_GROUP, newid)

  await Cache.resetGroupsTree()
  res.status(R.CREATED).send(R.ok({ id: newid }))
}

/**
 * Update a group
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function update (req, res, next) {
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
  if (!JV.validate(req.body, 'group_update')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  const groupid = req.params.id

  // Check for root group
  if (groupid === Const.PW_GROUP_ROOTID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Root group cannot be modified'))
    return
  }

  // Check for Admins group
  if (groupid === Const.PW_GROUP_ADMINSID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Admins group cannot be modified'))
    return
  }

  // Check for Everyone group
  if (groupid === Const.PW_GROUP_EVERYONEID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Everyone group cannot be modified'))
    return
  }

  // Search group
  if (!await Group.exists(groupid)) {
    res.status(R.NOT_FOUND).send(R.ko('Group not found'))
    return
  }

  const groupFromURL = req.params.parent || req.body.parent

  // Search parent group
  if (groupFromURL) {
    if (!await Group.exists(groupFromURL)) {
      res.status(R.NOT_FOUND).send(R.ko('Parent group not found'))
      return
    }

    // New parent cannot be one of its current children, otherwise it would break the tree
    let group = await PGDB.query('select id from groups where id=$1', [groupid])
    group = group.rows[0] || null

    const children = await Group.children(group.id)
    if (children.find((elem) => { return elem.id === req.body.parent })) {
      res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Parent group is invalid'))
      return
    }
  }

  const args = []
  let sql = 'update groups set updatedat=current_timestamp '
  if (req.body.description) {
    sql += ', description=$1 '
    args.push(req.body.description)
  }
  if (groupFromURL) {
    sql += ', parent=$' + (args.length + 1) + ' '
    args.push(groupFromURL)
  }

  // Update group
  sql += 'where id=$' + (args.length + 1)
  args.push(groupid)
  await PGDB.query(sql, args)

  await Events.add(req.user, Const.EV_ACTION_UPDATE, Const.EV_ENTITY_GROUP, groupid)
  await Cache.resetFoldersTree()
  await Cache.resetGroupsTree()
  res.send(R.ok())
}

/**
 * Delete a group
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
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

  const groupid = req.params.id

  // Root group cannot be deleted
  if (groupid === Const.PW_GROUP_ROOTID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Root group cannot be deleted'))
    return
  }

  // Everyone group cannot be deleted
  if (groupid === Const.PW_GROUP_EVERYONEID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Root group cannot be deleted'))
    return
  }

  // Everyone group cannot be deleted
  if (groupid === Const.PW_GROUP_ADMINSID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Admins group cannot be deleted'))
    return
  }

  // Gets the group
  if (!await Group.exists(groupid)) {
    res.status(R.NOT_FOUND).send(R.ko('Group not found'))
    return
  }

  // Looks for children groups
  let children = await PGDB.query('select id from groups where parent=$1', [groupid])
  children = children.rows || []
  if (children.length > 0) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Group not empty'))
    return
  }

  // Looks for members
  let members = await PGDB.query('select id from groupsmembers where groupid=$1', [groupid])
  members = members.rows || []
  if (members.length > 0) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Group has members'))
    return
  }

  // Delete user/groups
  try {
    await PGDB.query('begin')
    await PGDB.query('delete from groupsmembers where groupid=$1', [groupid])

    // Delete folder/groups
    await PGDB.query('delete from folderspermissions where groupid=$1', [groupid])

    // Delete group
    await PGDB.query('delete from groups where id=$1', [groupid])
    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    throw err
  }

  await Events.add(req.user, Const.EV_ACTION_DELETE, Const.EV_ENTITY_GROUP, groupid)
  await Cache.resetFoldersTree()
  await Cache.resetGroupsTree()
  res.send(R.ok())
}

/**
 * Add a user to a group
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function addUser (req, res, next) {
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

  const group = req.params.group
  const user = req.params.user

  // Checks the group
  if (!await Group.exists(group)) {
    res.status(R.NOT_FOUND).send(R.ko('Group not found'))
    return
  }

  // Cannot add user to Everyone
  if (group === Const.PW_GROUP_EVERYONEID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Cannot add users to Everyone group'))
    return
  }

  // Cannot add user to Root group
  if (group === Const.PW_GROUP_ROOTID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Cannot add users to Root group'))
    return
  }

  // Checks the user
  if (!await User.exists(user)) {
    res.status(R.NOT_FOUND).send(R.ko('User not found'))
    return
  }

  // Checks if already associated
  let ex = await PGDB.query('select id from groupsmembers where groupid=$1 and userid=$2', [group, user])
  ex = ex.rows || []
  if (ex.length > 0) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('User is already in the group'))
    return
  }

  const newId = newUuid7()
  await PGDB.query('insert into groupsmembers (id, groupid, userid, updatedat) values ($1, $2, $3, current_timestamp)', [newId, group, user])

  await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_GROUPMEMBERS, group, user)

  await Cache.resetFoldersTree(user)
  res.send(R.ok())
}

/**
 * Remove a user from a group
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function removeUser (req, res, next) {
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

  const group = req.params.group
  const user = req.params.user

  // Checks the group
  if (!await Group.exists(group)) {
    res.status(R.NOT_FOUND).send(R.ko('Group not found'))
    return
  }

  // Checks the user
  if (!await User.exists(user)) {
    res.status(R.NOT_FOUND).send(R.ko('User not found'))
    return
  }

  // Admin cannot be removed from Admins
  if (group === Const.PW_GROUP_ADMINSID && user === Const.PW_USER_ADMINID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Admin cannot be removed from Admins group'))
    return
  }

  // Cannot remove user from Everyone
  if (group === Const.PW_GROUP_EVERYONEID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Cannot remove users from Everyone group'))
    return
  }

  // Checks if associated
  let ex = await PGDB.query('select id from groupsmembers where groupid=$1 and userid=$2', [group, user])
  ex = ex.rows || []
  if (ex.length === 0) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('User is not in the group'))
    return
  }

  await PGDB.query('delete from groupsmembers where id=$1', [ex[0].id])

  await Events.add(req.user, Const.EV_ACTION_DELETE, Const.EV_ENTITY_GROUPMEMBERS, group, user)

  await Cache.resetFoldersTree(user)
  res.send(R.ok())
}

/**
 * Get the tree structure of groups
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function tree (req, res, next) {
  // Must be admin
  if (!await Auth.isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const tree = await Group.tree(req.user)
  res.send(R.ok(tree))
}

/**
 * Get the tree of visible folders for the user
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function folders (req, res, next) {
  // Only admin can query groups
  if (!await Auth.isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const tree = await Folder.groupTree(req.params.id)
  res.send(R.ok(tree))
}
