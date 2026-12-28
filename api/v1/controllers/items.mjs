/**
 * Items controller module
 * @module controllers/items
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import { newId } from '../../../lib/id.mjs'
import * as R from '../../../lib/response.mjs'
import * as Auth from '../../../lib/auth.mjs'
import * as Events from '../../../lib/event.mjs'
import * as Item from '../../../model/item.mjs'
import * as Folder from '../../../model/folder.mjs'
import * as Crypt from '../../../lib/crypt.mjs'
import * as Cache from '../../../lib/cache.mjs'
import * as Const from '../../../lib/const.mjs'
import * as JV from '../../../lib/jsonvalidator.mjs'
import * as Metrics from '../../../lib/metrics.mjs'

import { isAdmin, isReadOnly } from '../../../lib/auth.mjs'

import { PGDB } from '../../../lib/db.mjs'

/**
 * Check if a personal secret has been set or used in a given session
 * @param {*} req Express request
 * @returns 0: OK, 412: Personal password not set, 417: Personal folder locked
 */
async function checkPersonalAccess (req) {
  // Validate personal key, if present
  if (req.personaltoken) {
    const valid = Auth.validatePersonalToken(req.personaltoken)
    return valid ? 0 : R.UNAUTHORIZED
  }

  let user = await PGDB.query('select personalsecret from users where id=$1', [req.user])
  user = user.rows[0]

  // User has not defined its personal secret yet
  if (user.personalsecret === null) {
    return R.PRECONDITION_FAILED
  }

  // User has set the password, but has not unlocked yet
  return R.EXPECTATION_FAILED
}

/**
 * Get an item
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function get (req, res, next) {
  const itemid = req.params.id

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

  // Admins have no access to items
  if (await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Search item
  let item = await PGDB.query('select * from items where id=$1', [itemid])
  item = item.rows[0] || null

  if (item === null) {
    res.status(R.NOT_FOUND).send(R.ko('Item not found'))
    return
  }

  // Check read permissions on folder
  const perm = await Folder.permissions(item.folderid, req.user)
  if (!perm.read) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // If linked item, get original item
  let originalItem
  let sourceItemId
  if (item.linkeditemid) {
    sourceItemId = item.linkeditemid
    originalItem = item

    item = await PGDB.query('select * from items where id=$1', [item.linkeditemid])
    item = item.rows[0] || null
  }

  // If personal item, ensure personal password has been set and activated
  if (item.personal) {
    const check = await checkPersonalAccess(req)
    if (check !== 0) {
      res.status(check).send(R.ko('Personal folder not accessible'))
      return
    }
  }

  // Decrypt content
  try {
    item.data = await Item.decrypt(item, req)
  } catch (e) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('This item is corrupted and cannot be decrypted'))
    return
  }

  // Reencrypt data with input token
  item.data = Crypt.encryptedPayload(key, item.data)

  // Removes unneeded info
  delete (item.kmsid)
  delete (item.dek)
  delete (item.kekversion)
  delete (item.dataauthtag)
  delete (item.dataiv)
  delete (item.algo)

  item.favorite = await Item.isFavorite(itemid, req.user)

  // Update last accessed on item
  await PGDB.query('update items set accessedat=current_timestamp where id=$1', [itemid])

  // If linked item, update the linked item id with the input one
  if (originalItem) {
    item.id = originalItem.id
    item.folderid = originalItem.folderid
    item.linkeditemid = sourceItemId
  }

  // Get all linked items
  let linkedItems = await PGDB.query('select id from items where linkeditemid=$1', [item.id])
  linkedItems = linkedItems.rows || []

  const linkedItemsIds = []
  for (const linked of linkedItems) {
    linkedItemsIds.push(linked.id)
  }
  item.childrenlinkeditems = linkedItemsIds

  await Events.add(req.user, Const.EV_ACTION_READ, Const.EV_ENTITY_ITEM, itemid)

  Metrics.counterInc(Const.METRICS_ITEMS_READ)

  // If reading a linked item, add read event to original item too
  if (sourceItemId) {
    await Events.add(req.user, Const.EV_ACTION_READVIALINKED, Const.EV_ENTITY_ITEM, sourceItemId)
  }

  res.send(R.ok(item))
}

/**
 * Get folder items list
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function list (req, res, next) {
  // Admins have no access to items
  if (await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const folder = req.params?.folder
  const search = req.query?.search ?? ''
  const type = req.query?.type ?? ''
  const favorite = req.query?.favorite ?? ''

  let limit = parseInt(req.query?.limit) || 100
  if (limit > 100) {
    limit = 100
  }

  let folders

  if (folder) {
    // Single folder search, if from .../folder/items
    if (!await Folder.exists(folder)) {
      res.status(R.NOT_FOUND).send(R.ko('Folder not found'))
      return
    }

    // Check read permissions on folder
    const perm = await Folder.permissions(folder, req.user)
    if (!perm.read) {
      res.status(R.FORBIDDEN).send(R.forbidden())
      return
    }

    let fld = await PGDB.query('select personal from folders where id=$1', [folder])
    fld = fld.rows[0] || null

    // Admin can see all folders, but cannot access any personal folder
    if (fld.personal && req.user === Const.PW_USER_ADMINID) {
      res.status(R.FORBIDDEN).send(R.forbidden())
      return
    }

    // If personal folder, ensure personal password has been set and activated
    if (fld.personal) {
      const check = await checkPersonalAccess(req)
      if (check !== 0) {
        res.status(check).send(R.ko('Personal folder not accessible'))
        return
      }
    }

    folders = [req.params.folder]
  } else {
    // If no folder is specified, get authorized folders from cache
    folders = await Cache.get(req.user, Cache.foldersReadableKey)
    if (!folders) {
      await Folder.userTree(req.user)
      folders = await Cache.get(req.user, Cache.foldersReadableKey)
    }
  }

  // Split search string and create array for ':*' addition in ts_query
  const contains = []
  let sanitize = search.trim()
  if (sanitize !== '') {
    sanitize = sanitize.replaceAll(':', ' ')
    sanitize = sanitize.replaceAll('&', ' ')
    sanitize = sanitize.replaceAll('*', ' ')
    sanitize = sanitize.replaceAll('|', ' ')

    const searchTokens = sanitize.trim().split(' ')
    for (const token of searchTokens) {
      contains.push(token + ':*')
    }
  }
  const tsquery = contains.join(' & ')

  // Search folder
  const folderList = folders.map((f, i) => `'${f}'`).join(',')

  const args = [req.user]
  let sql = `
    select i.id, i.folderid, i.type, i.title, i.metadata, i.createdat, i.updatedat, i.personal, i.linkeditemid, f.description folderdescription, t.description typedescription, t.icon, t.id typeid,
      case when fav.id is not null then true else false end as favorite,
      i.enterprise,
      (select array(select l.id from items l where l.linkeditemid = i.id)) childrenlinkeditems
    from   items i
    join   itemsfts fts
    on     fts.id = i.id
    join   folders f
    on     f.id = i.folderid
    left   join itemtypes t
    on     t.id = i.type
    left   join itemsfav fav
    on     fav.itemid = i.id
    and    fav.userid = $1
    where  i.folderid in (${folderList}) `

  if (tsquery && folder) {
    sql += ` and fts.fts_vectoritem @@ to_tsquery('simple',$${args.length + 1})`
    args.push(tsquery)
  }

  if (tsquery && !folder) {
    sql += ` and fts.fts_vectorfull @@ to_tsquery('simple',$${args.length + 1})`
    args.push(tsquery)
  }

  if (type) {
    sql += ` and i.type=$${args.length + 1}::uuid`
    args.push(type)
  }

  if (favorite === 'true') {
    sql += ' and fav.id is not null '
  }

  if (favorite === 'false') {
    sql += ' and fav.id is null '
  }

  sql += ' order by '
  if (tsquery && folder) {
    sql += ` ts_rank(fts.fts_vectoritem, to_tsquery('simple',$${args.length + 1})) `
    args.push(tsquery)
  }
  if (tsquery && !folder) {
    sql += ` ts_rank(fts.fts_vectorfull, to_tsquery('simple',$${args.length + 1})) `
    args.push(tsquery)
  }

  if (!tsquery) {
    sql += ' i.title '
  }

  if (!folder) {
    sql += ` limit ${limit}`
  }

  let items = await PGDB.query(sql, args)
  items = items.rows

  if (items.length === 0) {
    res.status(R.NOT_FOUND).send(R.ko('No item found'))
    return
  }

  for (let i = 0; i < items.length; i++) {
    items[i].folder = { description: items[i].folderdescription }
    items[i].itemtype = { id: items[i].typeid, description: items[i].typedescription, icon: items[i].icon }

    delete items[i].typeid
    delete items[i].icon
    delete items[i].typedescription
    delete items[i].folderdescription
  }

  res.send(R.ok(items))
}

/**
 * Create an item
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

  // Admins have no access to items
  if (await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Validate payload
  if (!JV.validate(req.body, 'item_create')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  const folder = req.params.folder

  // Search folder
  if (!await Folder.exists(folder)) {
    res.status(R.NOT_FOUND).send(R.ko('Folder not found'))
    return
  }

  // No items on root or personal folders root
  if (folder === Const.PW_FOLDER_PERSONALROOTID || folder === Const.PW_FOLDER_ROOTID) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('You cannot create items in this folder'))
    return
  }

  // Check write permissions on folder
  const perm = await Folder.permissions(folder, req.user)
  if (!perm.write) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Check if personal
  let personal = false
  if (await Folder.isPersonal(folder)) {
    const check = await checkPersonalAccess(req)
    if (check !== 0) {
      res.status(check).send(R.ko('Personal folder not accessible'))
      return
    }

    personal = true
  }

  // If type is specified, check that it exists
  if (req?.body?.type) {
    let itemtype = await PGDB.query('select id from itemtypes where id = $1', [req.body.type])
    itemtype = itemtype.rows[0] || null
    if (itemtype === null) {
      res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Specified type does not exist'))
      return
    }
  }

  // Encrypt data
  let encData
  if (personal) {
    encData = await Item.encrypt(req.body.data, req.user, req.personaltoken)
  } else {
    encData = await Item.encrypt(req.body.data)
  }

  // Creates the item
  const newid = newId()
  await PGDB.query('insert into items (id, folderid, personal, enterprise, kmsid, dek, kekversion, title, type, algo, data, dataiv, dataauthtag, metadata, updatedat) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, current_timestamp)', [
    newid,
    folder,
    personal,
    false,
    encData.kmsId,
    encData.dek,
    encData.kekversion,
    req.body.title,
    req?.body?.type || null,
    encData.algo,
    encData.encrypted,
    encData.iv,
    encData.authTag,
    req.body.metadata
  ])

  // Update tsvector
  await Item.updateFTS(newid)

  await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_ITEM, newid)
  Metrics.counterInc(Const.METRICS_ITEMS_CREATED)
  res.status(R.CREATED).send(R.ok({ id: newid }))
}

/**
 * Updates an item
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

  // Admins have no access to items
  if (await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Validate payload
  if (!JV.validate(req.body, 'item_update')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  const itemid = req.params.id

  // Search item
  let item = await PGDB.query('select * from items where id = $1', [itemid])
  item = item.rows[0] || null

  if (item === null) {
    res.status(R.NOT_FOUND).send(R.ko('Item not found'))
    return
  }

  // If linked item, it cannot be modified
  if (item.linkeditemid) {
    res.status(R.FORBIDDEN).send(R.forbidden('Linked items cannot be modified'))
    return
  }

  const folderFromURL = req.params.folder ?? req.body.folder

  // Check write permissions on current folder
  const perm1 = await Folder.permissions(item.folderid, req.user)
  if (!perm1.write) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // If a folder is given through path or payload, check for existance and permissions
  let folderChanged = false
  if (folderFromURL) {
    if (!await Folder.exists(folderFromURL)) {
      res.status(R.NOT_FOUND).send(R.ko('Folder not found'))
      return
    }

    const perm2 = await Folder.permissions(folderFromURL, req.user)
    if (!perm2.write) {
      res.status(R.FORBIDDEN).send(R.forbidden())
      return
    }

    // Check if the folder is changing
    if (item.folderid !== folderFromURL) {
      folderChanged = true
    }
  }

  // If personal item, ensure personal password has been set and activated
  if (item.personal) {
    const check = await checkPersonalAccess(req)
    if (check !== 0) {
      res.status(check).send(R.ko('Personal folder not accessible'))
      return
    }
  }

  if ('enterprise' in req.body && !item.personal) {
    res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Enterprise items is for personal items only'))
    return
  }

  // If the folder is changing, check if the new folder is personal
  if (folderChanged) {
    let newFolder = await PGDB.query('select personal from folders where id = $1', [folderFromURL])
    newFolder = newFolder.rows[0] || null

    // If the new folder is personal, check if the user has access to it
    if (newFolder.personal) {
      const check = await checkPersonalAccess(req)
      if (check !== 0) {
        res.status(check).send(R.ko('Personal folder not accessible'))
        return
      }

      if ('enterprise' in req.body && !newFolder.personal) {
        res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Enterprise items is for personal items only'))
        return
      }
    }
  }

  // If type is specified, check that it exists
  if (req?.body?.type) {
    let itemtype = await PGDB.query('select id from itemtypes where id = $1', [req.body.type])
    itemtype = itemtype.rows[0] || null
    if (itemtype === null) {
      res.status(R.UNPROCESSABLE_ENTITY).send(R.ko('Specified type does not exist'))
      return
    }
  }

  // Check if the new folder is personal
  let newIsPersonal = item.personal
  if (folderFromURL) {
    // If the folder is changing, check if the new folder is personal
    newIsPersonal = await Folder.isPersonal(folderFromURL)
  }

  // Reencrypt the data
  const updateStruct = {}
  let newData
  let encData

  // If data is given, use it, otherwise decrypt the current data
  if (req.body?.data) {
    newData = req.body.data
  } else {
    newData = await Item.decrypt(item, req)
  }

  // Encrypt according to the new folder
  if (newIsPersonal) {
    encData = await Item.encrypt(newData, req.user, req.personaltoken)
    updateStruct.personal = true
  } else {
    encData = await Item.encrypt(newData)
    updateStruct.personal = false
  }
  updateStruct.kmsid = encData.kmsId
  updateStruct.dek = encData.dek
  updateStruct.algo = encData.algo
  updateStruct.data = encData.encrypted
  updateStruct.dataiv = encData.iv
  updateStruct.dataauthtag = encData.authTag

  if (folderFromURL) {
    updateStruct.folderid = folderFromURL
  }

  if (req.body.title) {
    updateStruct.title = req.body.title
  }
  if (Object.hasOwn(req.body, 'metadata')) {
    updateStruct.metadata = req.body.metadata || null
  }
  if (Object.hasOwn(req.body, 'type')) {
    updateStruct.type = req.body.type || null
  }

  // Check if something has changed in non encrypted fields
  const changedFields = []
  if (updateStruct?.title && updateStruct.title !== item.title) {
    changedFields.push('title')
  }
  if (updateStruct?.type && updateStruct.type !== item.type) {
    changedFields.push('type')
  }
  if (updateStruct?.metadata && updateStruct.metadata !== item.metadata) {
    changedFields.push('metadata')
  }
  if (folderFromURL) {
    changedFields.push('folder')
  }

  // Check what has changed in data
  if (req.body?.data) {
    const decData = await Item.decrypt(item, req)
    if (decData !== req.body.data) {
      // If JSON, check all properties for changes
      const olddata = JSON.parse(decData)
      const newdata = JSON.parse(req.body.data)
      if (olddata !== null && newdata !== null) {
        for (const key in newdata) {
          if (newdata[key] !== olddata[key]) {
            changedFields.push(key)
          }
        }
      } else {
        changedFields.push('data')
      }
    }
  }

  if (changedFields.length) {
    let sql = 'update items set updatedat = current_timestamp, '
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
    values.push(itemid)
    await PGDB.query(sql, values)

    Metrics.counterInc(Const.METRICS_ITEMS_UPDATED)
    await Events.add(req.user, Const.EV_ACTION_UPDATE, Const.EV_ENTITY_ITEM, itemid, null, `Updated: ${changedFields.join(',')}`)
  }

  // Update tsvector
  await Item.updateFTS(itemid)

  // Sync linked items
  await Item.syncLinkedItems(itemid, updateStruct?.type, updateStruct?.title)

  // Update favorite flag
  if ('favorite' in req.body) {
    await Item.setFavorite(itemid, req.user, req.body.favorite)
  }

  // Update enterprise flag
  if ('enterprise' in req.body) {
    await Item.setEnterprise(itemid, req.body.enterprise)
  }

  res.send(R.ok())
}

/**
 * Deletes an item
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

  // Admins have no access to items
  if (await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // Search item
  let item
  item = await PGDB.query('select * from items where id = $1', [req.params.id])
  item = item.rows[0] || null

  if (item === null) {
    res.status(R.NOT_FOUND).send(R.ko('Item not found'))
    return
  }

  // If linked item, get original item
  let originalItem = null
  if (item.linkeditemid) {
    originalItem = item
    item = await PGDB.query('select * from items where id = $1', [item.linkeditemid])
    item = item.rows[0] || null
  }

  // Search folder
  let folder = await PGDB.query('select id from folders where id = $1', [item.folderid])
  folder = folder.rows[0] || null

  if (folder === null) {
    res.status(R.NOT_FOUND).send(R.ko('Folder not found'))
    return
  }

  // Check write permissions on folder
  const perm = await Folder.permissions(item.folderid, req.user)
  if (!perm.write) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // If personal item, ensure personal password has been set and activated
  if (item.personal) {
    const check = await checkPersonalAccess(req)
    if (check !== 0) {
      res.status(check).send(R.ko('Personal folder not accessible'))
      return
    }
  }

  // Delete item and move it to deleted items table
  try {
    await PGDB.query('begin')
    // If a non linked item, first delete any linked item, then the item itself
    if (originalItem === null) {
      // Find any linked item
      let linkedItems = await PGDB.query('select * from items where linkeditemid = $1', [item.id])
      linkedItems = linkedItems.rows || []
      for (const linked of linkedItems) {
        await hardDelete(linked, req.user)
      }
      await hardDelete(item, req.user)
    }

    // If a linked item, delete only the original item
    if (originalItem !== null) {
      await hardDelete(originalItem, req.user)
    }
    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    throw err
  }

  res.send(R.ok())
}

/**
 * Phisically remove an item
 * @param {Object} item Item recordset
 */
async function hardDelete (item, user) {
  try {
    await PGDB.query('begin')
    await PGDB.query('insert into itemsdeleted (id, folderid, linkeditemid, personal, type, title, kmsid, dek, kekversion, data, dataiv, dataauthtag, algo, metadata, createdat, updatedat, accessedat, enterprise) select id, folderid, linkeditemid, personal, type, title, kmsid, dek, kekversion, data, dataiv, dataauthtag, algo, metadata, createdat, updatedat, accessedat, enterprise from items where id = $1', [item.id])
    await PGDB.query('delete from itemsfts where id = $1', [item.id])
    await PGDB.query('delete from itemsfav where itemid = $1', [item.id])
    await PGDB.query('delete from itemsedata where itemid = $1', [item.id])
    await PGDB.query('delete from items where id = $1', [item.id])
    await Events.add(user, Const.EV_ACTION_DELETE, Const.EV_ENTITY_ITEM, item.id)
    Metrics.counterInc(Const.METRICS_ITEMS_DELETED)
    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    throw err
  }
}

/**
 * Clone an item
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function clone (req, res, next) {
  // Check if system is readonly
  if (await isReadOnly(req)) {
    res.status(R.CONFLICT).send(R.conflict())
    return
  }

  // Admins have no access to items
  if (await isAdmin(req)) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  const itemid = req.params.id

  // Search item
  let item = await PGDB.query('select * from items where id = $1', [itemid])
  item = item.rows[0] || null

  if (item === null) {
    res.status(R.NOT_FOUND).send(R.ko('Item not found'))
    return
  }

  // If linked item, get the original
  if (item.linkeditemid) {
    item = await PGDB.query('select * from items where id = $1', [item.linkeditemid])
    item = item.rows[0] || null
  }

  // Check write permissions on folder
  const perm = await Folder.permissions(item.folderid, req.user)
  if (!perm.write) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  // If personal item, ensure personal password has been set and activated
  if (item.personal) {
    const check = await checkPersonalAccess(req)
    if (check !== 0) {
      res.status(check).send(R.ko('Personal folder not accessible'))
      return
    }
  }

  // Reencrypt data
  const oldData = await Item.decrypt(item, req)
  let newData
  if (item.personal) {
    newData = await Item.encrypt(oldData, req.user, req.personaltoken)
  } else {
    newData = await Item.encrypt(oldData)
  }

  // Creates the item
  const newid = newId()
  const newItem = {
    id: newid,
    personal: item.personal,
    enterprise: false,
    folderid: item.folderid,
    title: `${item.title} - Copy`,
    kmsid: newData.kmsId,
    dek: newData.dek,
    type: item.type,
    algo: newData.algo,
    data: newData.encrypted,
    dataiv: newData.iv,
    dataauthtag: newData.authTag,
    metadata: item.metadata
  }

  await PGDB.query('insert into items (id, personal, enterprise, folderid, title, kmsid, dek, type, algo, data, dataiv, dataauthtag, metadata, updatedat) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, current_timestamp)', [
    newItem.id,
    newItem.personal,
    newItem.enterprise,
    newItem.folderid,
    newItem.title,
    newItem.kmsid,
    newItem.dek,
    newItem.type,
    newItem.algo,
    newItem.data,
    newItem.dataiv,
    newItem.dataauthtag,
    newItem.metadata
  ])

  // Update tsvector
  await Item.updateFTS(newid)

  await Events.add(req.user, Const.EV_ACTION_CLONE, Const.EV_ENTITY_ITEM, itemid)
  await Events.add(req.user, Const.EV_ACTION_CREATE, Const.EV_ENTITY_ITEM, newid)
  Metrics.counterInc(Const.METRICS_ITEMS_CREATED)
  res.status(R.CREATED).send(R.ok({ id: newid }))
}

/**
 * Get item activity
 * @param {Object} req Request
 * @param {Object} res Response
 * @param {Object} next Next
 */
export async function activity (req, res, next) {
  const act = await Events.activity(req.query?.lastid, null, req.params.id, req.query?.sort)
  res.send(R.ok(act))
}

/**
 * Register password read event
 * @param {Object} req Request
 * @param {Object} res Response
 * @param {Object} next Next
 */
export async function passwordRead (req, res, next) {
  const itemid = req.params.id

  // Check if item exists, and get linked item
  const itemResult = await PGDB.query('select linkeditemid, folderid from items where id = $1', [itemid])
  const item = itemResult.rows[0] || null
  if (item === null) {
    res.status(R.NOT_FOUND).send(R.ko('Item not found'))
    return
  }

  // Check read permissions on folder
  const perm = await Folder.permissions(item.folderid, req.user)
  if (!perm.read) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  await Events.add(req.user, Const.EV_ACTION_PWDREAD, Const.EV_ENTITY_ITEM, itemid)

  // If linked item, add event to original item too
  if (item.linkeditemid) {
    await Events.add(req.user, Const.EV_ACTION_PWDREADVIALINKED, Const.EV_ENTITY_ITEM, item.linkeditemid)
  }

  res.status(R.CREATED).send(R.ok())
}

/**
 * Register password copied event
 * @param {Object} req Request
 * @param {Object} res Response
 * @param {Object} next Next
 */
export async function passwordCopied (req, res, next) {
  const itemid = req.params.id

  // Check if item exists, and get linked item
  const itemResult = await PGDB.query('select linkeditemid, folderid from items where id = $1', [itemid])
  const item = itemResult.rows[0] || null
  if (item === null) {
    res.status(R.NOT_FOUND).send(R.ko('Item not found'))
    return
  }

  // Check read permissions on folder
  const perm = await Folder.permissions(item.folderid, req.user)
  if (!perm.read) {
    res.status(R.FORBIDDEN).send(R.forbidden())
    return
  }

  await Events.add(req.user, Const.EV_ACTION_PWDCOPY, Const.EV_ENTITY_ITEM, itemid)

  // If linked item, add event to original item too
  if (item.linkeditemid) {
    await Events.add(req.user, Const.EV_ACTION_PWDCOPYVIALINKED, Const.EV_ENTITY_ITEM, item.linkeditemid)
  }

  res.status(R.CREATED).send(R.ok())
}
