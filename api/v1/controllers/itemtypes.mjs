/**
 * Item types controller module
 * @module controllers/itemtypes
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import * as R from '../../../lib/response.mjs'
import * as Events from '../../../lib/event.mjs'
import * as Const from '../../../lib/const.mjs'
import * as JV from '../../../lib/jsonvalidator.mjs'
import * as Cache from '../../../lib/cache.mjs'

import { isAdmin, isReadOnly } from '../../../lib/auth.mjs'
import { PGDB } from '../../../lib/db.mjs'
import { newUuid7 } from '../../../lib/id.mjs'

/**
 * Get item type
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Error callback
 * @returns
 */
export async function get (req, res, next) {
  const typeid = req.params.id

  // Must be admin
  if (!await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const cache = await Cache.get('all', Cache.itemTypesKey)
  let itemtype
  if (!cache) {
    // Search item
    const itemtypeResult = await PGDB.query('select * from itemtypes where id = $1', [typeid])
    itemtype = itemtypeResult.rows[0] || null
  } else {
    itemtype = cache.find(itm => {
      return itm.id === typeid
    })
  }

  if (!itemtype) {
    res.status(R.NOT_FOUND).send(R.ko('Item type not found'))
    return
  }

  await Events.add(req.user, Const.EV_ACTION_READ, Const.EV_ENTITY_ITEMTYPE, typeid)
  res.send(R.ok(itemtype))
}

/**
 * Get items types list
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @returns
 */
export async function list (req, res, next) {
  const search = req.query?.search ?? ''

  const cache = await Cache.get('all', Cache.itemTypesKey)
  let itemtypes

  // Build cache if necessary
  if (!cache) {
    const itemtypesResult = await PGDB.query('select * from itemtypes order by description asc')
    itemtypes = itemtypesResult.rows || []
    await Cache.set('all', Cache.itemTypesKey, itemtypes)
  } else {
    itemtypes = cache
  }

  // If search, filter the results
  if (search) {
    itemtypes = itemtypes.filter(itm => {
      return itm.description.toLowerCase().includes(search.toLowerCase())
    })
  }

  if (itemtypes.length === 0) {
    res.status(R.NOT_FOUND).send(R.ko('No item found'))
    return
  }

  res.send(R.ok(itemtypes))
}

/**
 * Create an item type
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @returns
 */
export async function create (req, res, next) {
  // Check if system is readonly
  if (await isReadOnly(req)) {
    res.status(R.CONFLICT).send(R.conflict())
    return
  }

  // Must be admin
  if (!await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Validate payload
  if (!JV.validate(req.body, 'itemtype_create')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  // Creates the item type
  const newid = newUuid7()
  await PGDB.query(
    'insert into itemtypes (id, description, icon, updatedat) values ($1, $2, $3, current_timestamp)',
    [newid, req.body.description, req.body?.icon]
  )

  await Cache.resetItemTypes()
  await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_ITEMTYPE, newid)
  res.status(R.CREATED).send(R.ok({ id: newid }))
}

/**
 * Update an item type
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @returns
 */
export async function update (req, res, next) {
  // Check if system is readonly
  if (await isReadOnly(req)) {
    res.status(R.CONFLICT).send(R.conflict())
    return
  }

  // Must be admin
  if (!await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Validate payload
  if (!JV.validate(req.body, 'itemtype_update')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  const typeid = req.params.id

  // Search item
  const itemtypesResult = await PGDB.query('select * from itemtypes where id = $1', [typeid])
  const itemtypes = itemtypesResult.rows[0] || null

  if (itemtypes === null) {
    res.status(R.NOT_FOUND).send(R.ko('Item type not found'))
    return
  }

  // Updates
  const updateStruct = {}
  if (req.body.description) {
    updateStruct.description = req.body.description
  }
  if (req.body.icon) {
    updateStruct.icon = req.body.icon
  }

  const setClauses = []
  const values = []
  let i = 1
  for (const key in updateStruct) {
    setClauses.push(`${key} = $${i}`)
    values.push(updateStruct[key])
    i++
  }
  values.push(typeid)
  await PGDB.query(
    `update itemtypes set ${setClauses.join(', ')}, updatedat = current_timestamp where id = $${i}`,
    values
  )

  await Cache.resetItemTypes()
  await Events.add(req.user, Const.EV_ACTION_UPDATE, Const.EV_ENTITY_ITEMTYPE, typeid)
  res.send(R.ok())
}

/**
 * Delete an item type
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @returns
 */
export async function remove (req, res, next) {
  // Check if system is readonly
  if (await isReadOnly(req)) {
    res.status(R.CONFLICT).send(R.conflict())
    return
  }

  // Must be admin
  if (!await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const typeid = req.params.id

  // Search items type
  const itemtypesResult = await PGDB.query('select * from itemtypes where id = $1', [typeid])
  const itemtypes = itemtypesResult.rows[0] || null

  if (itemtypes === null) {
    res.status(R.NOT_FOUND).send(R.ko('Item type not found'))
    return
  }

  try {
    await PGDB.query('begin')
    // Clear fields for existing items
    await PGDB.query(
      'update items set type = null where type = $1',
      [typeid]
    )

    // Deletes item
    await PGDB.query(
      'delete from itemtypes where id = $1',
      [typeid]
    )
    await PGDB.query('commit')
  } catch (e) {
    await PGDB.query('rollback')
    throw e
  }

  await Cache.resetItemTypes()
  await Events.add(req.user, Const.EV_ACTION_DELETE, Const.EV_ENTITY_ITEMTYPE, typeid)
  res.send(R.ok())
}
