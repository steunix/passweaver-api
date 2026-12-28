/**
 * Group object module
 * @module model/group
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import * as Cache from '../lib/cache.mjs'
import * as Const from '../lib/const.mjs'
import { PGDB } from '../lib/db.mjs'

/**
 * Return true if group exists
 * @param {string} id Group ID
 * @returns
 */
export async function exists (id) {
  const res = await PGDB.query('select id from groups where id=$1', [id])
  return res.rows.length > 0
}

/**
 * Get folder parents
 * @param {string} id Folder
 * @param {boolean} includeSelf If true, passed folder is returned in the array
 * @returns
 */
export async function parents (id, includeSelf) {
  const array = []

  if (id === Const.PW_GROUP_ROOTID) {
    return array
  }

  let group = await PGDB.query('select * from groups where id=$1', [id])
  group = group.rows[0]

  // Adds itself if requested
  if (includeSelf) {
    group.tree_level = 0
    array.push(group)
  }

  let parentid = group.parent
  let search = true
  let level = 1

  // Search parents
  while (search) {
    try {
      group = await PGDB.query('select * from groups where id=$1', [parentid])
      group = group.rows[0]
      group.tree_level = level++
      array.push(group)

      if (group.id === Const.PW_GROUP_ROOTID) {
        search = false
      }
    } catch (exc) {
      search = false
    }
    parentid = group.parent
  }

  // Sort by tree_level
  array.sort((a, b) => {
    if (a.tree_level < b.tree_level) {
      return -1
    }
    if (a.tree_level > b.tree_level) {
      return 1
    }
    return 0
  })
  return array
}

/**
 * Get all children for a given group
 * @param {string} id Group id
 * @returns
 */
export async function children (id) {
  const ret = []

  let groups = await PGDB.query('select * from groups order by description asc')
  groups = groups.rows

  // Recursive to get all children
  function addChildren (id) {
    const items = groups.filter(elem => elem.parent === id)
    for (const child of items) {
      if (child.id !== Const.PW_GROUP_ROOTID) {
        ret.push(child)
        addChildren(child.id)
      }
    }
  }

  addChildren(id)

  return ret
}

/**
 * Return folder parent
 * @param {id} id Folder ID
 * @returns {Array} Folders array
 */
export async function parent (id) {
  const res = await this.parents(id, false)

  if (res.length === 0) {
    return []
  }

  return res[0]
}

/**
 * Return the tree structure of groups visible to the user
 * @param {string} user User
 * @returns {Object} Folders tree
 */
export async function tree (user) {
  const cache = await Cache.get(user, Cache.groupsTreeKey)
  if (cache) {
    return cache
  }

  // Get groups
  let data = await PGDB.query('select * from groups order by description asc')
  data = data.rows

  // Builds tree from flat data
  const tree = []
  const hashTable = Object.create(null)
  data.forEach(d => { hashTable[d.id] = { ...d, children: [] } })
  data.forEach(d => {
    if (d.parent) {
      hashTable[d.parent].children.push(hashTable[d.id])
    } else {
      tree.push(hashTable[d.id])
    }
  })

  await Cache.set(user, Cache.groupsTreeKey, tree)
  return tree
}
