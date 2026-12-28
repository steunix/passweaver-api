/**
 * Item object module
 * @module model/item
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import * as Folder from './folder.mjs'
import * as Const from '../lib/const.mjs'
import { PGDB } from '../lib/db.mjs'
import * as Crypt from '../lib/crypt.mjs'
import * as crypto from 'crypto'
import * as KMS from '../lib/kms/kms.mjs'
import * as Rand from '../lib/id.mjs'

/**
 * Update ts_vector fields for full text search
 * @param {string} id Item ID
 * @returns
 */
export async function updateFTS (id) {
  const idlist = [id]

  let item = await PGDB.query('select * from items where id=$1', [id])
  item = item.rows[0]

  // Get all linked items
  const linkedItems = await PGDB.query('select * from items where linkeditemid=$1', [item.id])
  linkedItems.rows.forEach(li => idlist.push(li.id))

  const pfolders = await Folder.parents(item.folderid)
  let ftsf = ''
  for (const f of pfolders) {
    if (f.id !== Const.PW_FOLDER_ROOTID && f.id !== Const.PW_FOLDER_PERSONALROOTID) {
      ftsf += f.description + ' '
    }
  }
  ftsf += item.title + ' ' + (item.metadata || '')
  const ftsi = item.title + ' ' + (item.metadata || '')

  try {
    await PGDB.query('begin')
    for (const itmid of idlist) {
      await PGDB.query(
        `insert into itemsfts (id,fts_vectorfull,fts_vectoritem)
        values ($1, to_tsvector('simple',$2), to_tsvector('simple',$3))
        on conflict(id) do
        update set fts_vectorfull = to_tsvector('simple',$2),
          fts_vectoritem = to_tsvector('simple',$3)`,
        [itmid, ftsf, ftsi]
      )
    }
    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    throw err
  }
}

/**
 * Decrypt user data
 * @param {Object} item Item db record
 * @param {Object} req Express request
 * @returns {string} Decrypted data, base64 encoded
 */
export async function decrypt (item, req) {
  let data
  data = await KMS.decrypt(item.kmsid, item.dek, item.data, item.dataiv, item.dataauthtag, item.algo)

  // If item is personal, decrypt with personal key
  if (item.personal) {
    let user = await PGDB.query('select personalkey from users where id=$1', [req.user])
    user = user.rows[0]

    const pkey = Crypt.decryptPersonalKey(user.personalkey, req.personaltoken)

    // Decrypt with personal key
    const decipher = crypto.createDecipheriv('aes-256-ecb', pkey, '')

    let decrypted = decipher.update(data, 'base64', 'utf8')
    decrypted += decipher.final('utf8')
    data = decrypted
  }

  return data
}

/**
 * Encrypt data using given KMS
 * @param {Number} kmsmode KMS mode
 * @param {String} data Data to encrypt
 * @param {String} user If a user is given, it is encrypted as a personal item
 * @param {String} personaltoken User's personal token
 * @returns A structure containing the IV, the encrypted data and the auth tag, along other informations.
 */
export async function encrypt (data, user, personaltoken) {
  if (user !== undefined) {
    let usr = await PGDB.query('select personalkey from users where id=$1', [user])
    usr = usr.rows[0]

    const pkey = Crypt.decryptPersonalKey(usr.personalkey, personaltoken)

    // Encrypt with AES-256-ECB, it does not require IV
    const cipher = crypto.createCipheriv('aes-256-ecb', pkey, '')

    let encrypted = cipher.update(data, 'utf8', 'base64')
    encrypted += cipher.final('base64')
    data = encrypted
  }
  return await KMS.encrypt(data, 'aes-256-gcm')
}

/**
 * Set favorite item for user
 * @param {string} itemid Item ID
 * @param {string} userid User ID
 * @param {boolean} favorite Boolean value for favorite
 */
export async function setFavorite (itemid, userid, favorite) {
  await PGDB.query('delete from itemsfav where itemid=$1 and userid=$2', [itemid, userid])

  if (favorite) {
    const id = Rand.newUuid7()
    await PGDB.query('insert into itemsfav (id, itemid, userid) values ($1, $2, $3)', [id, itemid, userid])
  }

  return true
}

/**
 * Set enterprise item for user
 * @param {string} itemid Item ID
 * @param {boolean} enterprise Boolean value for enterprise
 */
export async function setEnterprise (itemid, enterprise) {
  await PGDB.query('update items set enterprise=$1 where id=$2', [enterprise, itemid])
  if (!enterprise) {
    await PGDB.query('delete from itemsedata where itemid=$1', [itemid])
  }

  return true
}

/**
 * Return favorite flag for item and user
 * @param {string} itemid Item ID
 * @param {string} userid User ID
 * @return {boolean} Favorite flag
 */
export async function isFavorite (itemid, userid) {
  const res = await PGDB.query('select id from itemsfav where itemid=$1 and userid=$2', [itemid, userid])
  return res.rows.length > 0
}

/**
 * Synchronize linked items with the original one
 * @param {string} itemid Item ID
 * @param {number} itemtypeid Item type ID
 * @param {string} title Item title
 */
export async function syncLinkedItems (itemid, itemtypeid, title) {
  let linkedItems = await PGDB.query('select id from items where linkeditemid=$1', [itemid])
  linkedItems = linkedItems.rows

  try {
    await PGDB.query('begin')

    for (const li of linkedItems) {
      if (itemtypeid) {
        await PGDB.query('update items set type=$1 where id=$2', [itemtypeid, li.id])
      }
      if (title) {
        await PGDB.query('update items set title=$1 where id=$2', [title, li.id])
      }
    }
    await PGDB.query('commit')
  } catch (err) {
    await PGDB.query('rollback')
    throw err
  }
}
