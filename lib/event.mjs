/**
 * Action log
 * @module lib/action
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import { PGDB } from './db.mjs'

import * as Const from './const.mjs'
import * as Rand from './id.mjs'

/**
 * Log an action
 * @param {string} user Session user
 * @param {string} action Action type
 * @param {string} entity Entity
 * @param {string} entityid1 Primary entity id
 * @param {string} entityid2 Secondary entity id
 * @param {string} note Note
 */
export async function add (user, action, entity, entityid1, entityid2, note) {
  const id = Rand.newUuid7()
  await PGDB.query('insert into events (id, "user", action, entity, entityid1, entityid2, note) values ($1, $2, $3, $4, $5, $6, $7)',
    [id, user, action, entity, entityid1, entityid2, note])
}

/**
 * Return one page (50 records) of activity, filtered by userid and or itemid
 * @param {*} lastid Start from this event id, excluded
 * @param {*} userid User filter
 * @param {*} itemid Item filter
 * @param {*} sort 0: descendent, 1: ascendent
 * @returns
 */
export async function activity (lastid, userid, itemid, sort) {
  const args = []
  let sql = `
    select ev.*, usr.lastname||' '||usr.firstname user_description,
      coalesce(itm.title, fld.description, usrs.login, itp.description, grpmembers.description||' / '||members.login, grp.description) description
    from   events ev
    left   join users usr
    on     ev."user" = usr.id
    left   join items itm
    on     itm.id = ev.entityid1
    and    ev.entity = ${Const.EV_ENTITY_ITEM}
    left   join folders fld
    on     fld.id = ev.entityid1
    and    ev.entity in (${Const.EV_ENTITY_FOLDER}, ${Const.EV_ENTITY_PERSONALFOLDER})
    left   join users usrs
    on     usrs.id = ev.entityid1
    and    ev.entity = ${Const.EV_ENTITY_USER}
    left   join itemtypes itp
    on     itp.id::varchar = ev.entityid1
    and    ev.entity = ${Const.EV_ENTITY_ITEMTYPE}
    left   join "groups" grp
    on     grp.id = ev.entityid1
    and    ev.entity in (${Const.EV_ENTITY_GROUP}, ${Const.EV_ENTITY_PERMISSIONS})
    left   join "groups" grpmembers
    on     grpmembers.id = ev.entityid1
    and    ev.entity = ${Const.EV_ENTITY_PERMISSIONS}
    left   join users members
    on     members.id = ev.entityid2
    and    ev.entity = ${Const.EV_ENTITY_PERMISSIONS}
    where  1 = 1 `

  if (lastid && sort === 1) {
    sql += ` and ev.id > $${args.length + 1}::uuid `
    args.push(lastid)
  }

  if (lastid && sort !== 0) {
    sql += ` and ev.id < $${args.length + 1}::uuid `
    args.push(lastid)
  }

  if (userid) {
    sql += ` and ev.user = $${args.length + 1} `
    args.push(userid)
  }

  if (itemid) {
    sql += ` and ev.entityid1 = $${args.length + 1} and ev.entity = ${Const.EV_ENTITY_ITEM} `
    args.push(itemid)
  }

  sql += ' order by ev.id ' + (sort === 1 ? 'asc' : 'desc')
  sql += ' limit 50 '

  const activity = await PGDB.query(sql, args)

  const data = []
  for (const event of activity.rows) {
    const ev = { ...event }

    ev.timestamp = event.timestamp.toISOString()
    ev.action_description = Const.actionDescriptions[event.action]
    ev.entity_description = Const.entityDescriptions[event.entity]

    data.push(ev)
  }

  return data
}
