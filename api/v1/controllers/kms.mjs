/**
 * KMS controller module
 * @module controllers/kms
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import * as R from '../../../lib/response.mjs'
import * as Events from '../../../lib/event.mjs'
import * as Const from '../../../lib/const.mjs'
import * as JV from '../../../lib/jsonvalidator.mjs'
import * as KMS from '../../../lib/kms/kms.mjs'

import { isAdmin, isReadOnly } from '../../../lib/auth.mjs'
import { newUuid7 } from '../../../lib/id.mjs'
import { PGDB } from '../../../lib/db.mjs'

/**
 * Get KMS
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

  // Search KMS
  let kms = await PGDB.query('select * from kms where id = $1', [typeid])
  kms = kms.rows[0] || null

  if (!kms) {
    res.status(R.NOT_FOUND).send(R.ko('KMS not found'))
    return
  }

  await Events.add(req.user, Const.EV_ACTION_READ, Const.EV_ENTITY_KMS, typeid)
  res.send(R.ok(kms))
}

/**
 * Get KMS list
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @returns
 */
export async function list (req, res, next) {
  // Must be admin
  if (!await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const search = req.query?.search ?? ''

  let kms
  if (!search) {
    const kmsResult = await PGDB.query('select * from kms order by description asc')
    kms = kmsResult.rows || []
  } else {
    const kmsResult = await PGDB.query('select * from kms where description ilike $1 order by description asc', [`%${search}%`])
    kms = kmsResult.rows || []
  }

  if (kms.length === 0) {
    res.status(R.NOT_FOUND).send(R.ko('No KMS found'))
    return
  }

  res.send(R.ok(kms))
}

/**
 * Create a KMS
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
  if (!JV.validate(req.body, 'kms_create')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  // Check that config is a valid JSON
  try {
    JSON.parse(req.body.config)
  } catch (err) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  // Creates the KMS
  const newid = newUuid7()
  await PGDB.query(
    'insert into kms (id, description, type, config, active, updatedat) values ($1, $2, $3, $4, $5, current_timestamp)',
    [newid, req.body.description, req.body.type, req.body.config, req.body.active]
  )

  // If active, set false all other KMS
  if (req.body.active === true) {
    await PGDB.query(
      'update kms set active = false where id != $1',
      [newid]
    )
  }

  KMS.resetWallet()
  await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_KMS, newid)
  res.status(R.CREATED).send(R.ok({ id: newid }))
}

/**
 * Update a KMS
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
  if (!JV.validate(req.body, 'kms_update')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  const kmsid = req.params.id

  // Search KMS
  let kms = await PGDB.query('select * from kms where id = $1', [kmsid])
  kms = kms.rows[0] || null

  if (kms === null) {
    res.status(R.NOT_FOUND).send(R.ko('KMS not found'))
    return
  }

  // Updates
  const updateStruct = {}
  if (Object.prototype.hasOwnProperty.call(req.body, 'description')) {
    updateStruct.description = req.body.description
  }
  if (Object.prototype.hasOwnProperty.call(req.body, 'type')) {
    updateStruct.type = req.body.type
  }
  if (Object.prototype.hasOwnProperty.call(req.body, 'config')) {
    updateStruct.config = req.body.config
  }
  if (Object.prototype.hasOwnProperty.call(req.body, 'active')) {
    updateStruct.active = req.body.active
  }

  const setClause = Object.keys(updateStruct).map((key, index) => `${key} = $${index + 1}`).join(', ')
  const values = Object.values(updateStruct)
  if (setClause) {
    await PGDB.query(
      `update kms set ${setClause}, updatedat = current_timestamp where id = $${values.length + 1}`,
      [...values, kmsid]
    )
  }

  // If active, set false all other KMS
  if (updateStruct.active === true) {
    await PGDB.query(
      'update kms set active = false where id != $1',
      [kmsid]
    )
  }

  KMS.resetWallet()
  await Events.add(req.user, Const.EV_ACTION_UPDATE, Const.EV_ENTITY_KMS, kmsid)
  res.send(R.ok())
}

/**
 * Delete a KMS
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

  const kmsid = req.params.id

  // Search KMS
  let kms = await PGDB.query('select * from kms where id = $1', [kmsid])
  kms = kms.rows[0] || null

  if (kms === null) {
    res.status(R.NOT_FOUND).send(R.ko('KMS not found'))
    return
  }

  // Explicitly check that KMS is not used
  const itmsResult = await PGDB.query('select * from items where kmsid = $1', [kmsid])
  const itms = itmsResult.rows[0] || null
  if (itms !== null) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('KMS is used, it cannot be deleted'))
    return
  }

  // Deletes KMS
  await PGDB.query('delete from kms where id = $1', [kmsid])

  KMS.resetWallet()
  await Events.add(req.user, Const.EV_ACTION_DELETE, Const.EV_ENTITY_KMS, kmsid)
  res.send(R.ok())
}
