/**
 * One type tokens module
 * @module controllers/onetimetokens
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import * as R from '../../../lib/response.mjs'
import { PGDB } from '../../../lib/db.mjs'
import * as Crypt from '../../../lib/crypt.mjs'
import * as Config from '../../../lib/config.mjs'
import * as Events from '../../../lib/event.mjs'
import * as Const from '../../../lib/const.mjs'
import * as JV from '../../../lib/jsonvalidator.mjs'
import * as Item from '../../../model/item.mjs'
import * as KMS from '../../../lib/kms/kms.mjs'
import * as Metrics from '../../../lib/metrics.mjs'
import { newUuid7 } from '../../../lib/id.mjs'

import jsonwebtoken from 'jsonwebtoken'

/**
 * Decrypt and return a one time secret
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Error callback
 * @returns
 */
export async function get (req, res, next) {
  const tokenid = req.params.id

  // Check supplied key
  let key
  try {
    key = Buffer.from(req.query?.key, 'base64')
    if (key.length !== 32) {
      throw new Error('Invalid key length')
    }
  } catch (e) {
    res.status(R.BAD_REQUEST).send(R.badRequest('Invalid key'))
    return
  }

  // Delete expired items
  await PGDB.query(
    'delete from onetimetokens where expiresat <= $1',
    [new Date()]
  )

  // Search token
  let ottoken = await PGDB.query(
    'select * from onetimetokens where token = $1',
    [tokenid]
  )
  ottoken = ottoken.rows[0] || null

  if (ottoken === null) {
    res.status(R.NOT_FOUND).send(R.ko('Token not found'))
    return
  }

  // If session is required, read the JWT
  if (ottoken.scope === Const.OTT_SCOPE_LOGGEDIN || ottoken.scope === Const.OTT_SCOPE_USER) {
    try {
      const token = req.headers.authorization.split(' ')[1]
      const decoded = jsonwebtoken.verify(token, Config.get().jwt_key)
      req.user = decoded.sub
    } catch (err) {}
  }

  // Check token scope
  if ((ottoken.scope === Const.OTT_SCOPE_LOGGEDIN || ottoken.scope === Const.OTT_SCOPE_USER) && req?.user === undefined) {
    res.status(R.FORBIDDEN).send(R.ko('In order to show this secret, you need to login'))
    return
  }

  if (ottoken.scope === Const.OTT_SCOPE_USER && req?.user !== ottoken.userid) {
    res.status(R.FORBIDDEN).send(R.ko('This secret was not shared with you, you are not authorized to read it'))
    return
  }

  const resp = {
    secret: '',
    item: '',
    type: ottoken.type
  }

  // Generic secret
  if (ottoken.type === 0) {
    resp.secret = await KMS.decrypt(ottoken.kmsid, ottoken.dek, ottoken.data, ottoken.dataiv, ottoken.dataauthtag, 'aes-256-gcm')

    // Reencrypt secret with key
    resp.secret = Crypt.encryptedPayload(key, resp.secret)
  }

  // Item share
  if (ottoken.type === 1) {
    // Get item relevant fields
    let item = await PGDB.query(
      'select * from items where id = $1',
      [ottoken.itemid]
    )
    item = item.rows[0] || null
    if (item === null) {
      res.status(R.NOT_FOUND).send(R.ko('Item not found'))
      return
    }
    item.data = await Item.decrypt(item, req)

    const retpayload = {
      id: item.id,
      title: item.title,
      type: item.type,
      data: item.data
    }
    resp.item = Crypt.encryptedPayload(key, JSON.stringify(retpayload))
  }

  // Delete token
  await PGDB.query(
    'delete from onetimetokens where token = $1',
    [tokenid]
  )

  if (ottoken.type === 0) {
    await Events.add(req.user, Const.EV_ACTION_READ, Const.EV_ENTITY_ONETIMESECRET, ottoken.id)
  }
  if (ottoken.type === 1) {
    await Events.add(req.user, Const.EV_ACTION_READ, Const.EV_ENTITY_ONETIMESHARE, ottoken.id)
    await Events.add(req.user, Const.EV_ACTION_READVIATOKEN, Const.EV_ENTITY_ITEM, ottoken.itemid)
  }

  // Update metrics
  Metrics.counterInc(Const.METRICS_ONETIMETOKENS_READ)
  res.send(R.ok(resp))
}

/**
 * Create a one time token
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @returns
 */
export async function create (req, res, next) {
  // Validate payload
  if (!JV.validate(req.body, 'onetimesecret_create')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  // Check data is not empty
  if (req.body.type === Const.OTT_TYPE_SECRET && (req.body?.data === '' || req.body?.data === undefined)) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Data cannot be empty for type 0'))
    return
  }

  // Check for item id
  if (req.body.type === Const.OTT_TYPE_ITEM && (req.body?.itemid === '' || req.body?.itemid === undefined)) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Item id cannot be empty for type 1'))
    return
  }

  // Check for user id
  if (req.body.scope === Const.OTT_SCOPE_USER && (req.body.userid === '' || req.body.userid === undefined)) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('User id cannot be empty for scope 2'))
    return
  }

  // Check if expiration is within limits
  if (parseInt(req.body.hours) > parseInt(Config.get().onetimetokens.max_hours)) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Hours exceed server limit'))
    return
  }

  // Delete expired items
  await PGDB.query(
    'delete from onetimetokens where expiresat <= $1',
    [new Date()]
  )

  // Creates the token
  const newToken = Crypt.randomString(20)
  const newdata = {
    token: newToken,
    type: req.body.type,
    scope: req.body.scope,
    expiresat: new Date(Date.now() + req.body.hours * (60 * 60 * 1000)),
    userid: req.body?.userid,
    itemid: req.body?.itemid
  }

  if (req.body.type === Const.OTT_TYPE_SECRET) {
    const encData = await KMS.encrypt(req.body.data, 'aes-256-gcm')
    newdata.kmsid = encData.kmsId
    newdata.dek = encData.dek
    newdata.kekversion = encData.kekversion
    newdata.data = encData.encrypted
    newdata.dataiv = encData.iv
    newdata.dataauthtag = encData.authTag
  }

  const newid = newUuid7()
  await PGDB.query(
    `insert into onetimetokens (id, token, type, scope, expiresat, userid, itemid, kmsid, dek, kekversion, data, dataiv, dataauthtag, updatedat)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, current_timestamp)`,
    [newid, newToken, req.body.type, req.body.scope, newdata.expiresat, newdata.userid, newdata.itemid, newdata.kmsid, newdata.dek, newdata.kekversion, newdata.data, newdata.dataiv, newdata.dataauthtag]
  )

  if (req.body.type === Const.OTT_TYPE_SECRET) {
    await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_ONETIMESECRET, newid)
  }
  if (req.body.type === Const.OTT_TYPE_ITEM) {
    await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_ONETIMESHARE, newid)
    await Events.add(req.user, Const.EV_ACTION_ITEMSHARE, Const.EV_ENTITY_ITEM, req.body.itemid)
  }

  // Update metrics
  Metrics.counterInc(Const.METRICS_ONETIMETOKENS_CREATED)
  res.status(R.CREATED).send(R.ok({ token: newToken }))
}
