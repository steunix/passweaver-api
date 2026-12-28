/**
 * Login controller module
 * @module controllers/login
 * @author Stefano Rivoir <rs4000@gmail.com>
 * @license MIT
 * @copyright (c) 2023-2025 - Stefano Rivoir <rs4000@gmail.com>
 */

import * as LDAP from 'ldapts'

import * as R from '../../../lib/response.mjs'
import * as Events from '../../../lib/event.mjs'
import * as Auth from '../../../lib/auth.mjs'
import * as Config from '../../../lib/config.mjs'
import * as Crypt from '../../../lib/crypt.mjs'
import * as Const from '../../../lib/const.mjs'
import * as JV from '../../../lib/jsonvalidator.mjs'
import * as Settings from '../../../lib/settings.mjs'
import * as ApiKey from '../../../model/apikey.mjs'
import * as User from '../../../model/user.mjs'
import * as Metrics from '../../../lib/metrics.mjs'
import * as Folder from '../../../model/folder.mjs'
import * as GOAuth2 from 'google-auth-library'

import { PGDB } from '../../../lib/db.mjs'

// Google OAuth2 setup
let GOAuth2Client = null
if (Config.get().auth?.google_oauth2?.enabled === true) {
  GOAuth2Client = new GOAuth2.OAuth2Client(
    process.env.GOOGLE_CLIENT_ID
  )
}

/**
 * Login
 * @param {Object} req Express request
 * @param {Object} res Express response
 * @param {Function} next Express next callback
 * @returns
 */
export async function login (req, res, next) {
  // Validate payload
  if (!JV.validate(req.body, 'login')) {
    res.status(R.BAD_REQUEST).send(R.badRequest())
    return
  }

  const data = {
    username: req.body.username?.toLowerCase() || '',
    password: req.body?.password || '',
    apikey: req.body?.apikey || '',
    secret: req.body?.secret || '',
    googleoauth2token: req.body?.googleoauth2token || ''
  }

  // If an API key is provided, validate it and get the user
  let isapikey = false
  let apikeydescription = ''
  let isGoogleToken = false
  if (data.apikey && data.secret) {
    if (!await ApiKey.exists(data.apikey)) {
      await Events.add(data.username, Const.EV_ACTION_LOGIN_APIKEY_NOTFOUND, Const.EV_ENTITY_APIKEY, data.apikey)
      res.status(R.UNAUTHORIZED).send(R.ko('Bad API key'))
      return
    }
    if (!await ApiKey.checkSecret(data.apikey, data.secret)) {
      await Events.add(data.username, Const.EV_ACTION_LOGIN_APIKEY_FAILED, Const.EV_ENTITY_APIKEY, data.apikey)
      res.status(R.UNAUTHORIZED).send(R.ko('Bad API key secret'))
      return
    }

    // Search the API key and check if it is active
    let apik = await PGDB.query(
      'select userid, active, ipwhitelist, timewhitelist, description from apikeys where id = $1',
      [data.apikey]
    )
    apik = apik.rows[0] || null
    apikeydescription = apik.description

    if (!apik.active) {
      await Events.add(data.username, Const.EV_ACTION_LOGIN_APIKEY_NOTVALID, Const.EV_ENTITY_APIKEY, data.apikey)
      res.status(R.UNAUTHORIZED).send(R.ko('API key not valid'))
      return
    }

    // Check if IP is whitelisted
    if (apik.ipwhitelist) {
      const clientIp = req.connection.remoteAddress
      if (!ApiKey.checkIPWhitelist(apik.ipwhitelist, clientIp)) {
        await Events.add(data.username, Const.EV_ACTION_LOGIN_APIKEY_IPNOTWHITELISTED, Const.EV_ENTITY_APIKEY, data.apikey)
        res.status(R.UNAUTHORIZED).send(R.ko('API key not valid'))
        return
      }
    }

    // Check if time is whitelisted
    if (apik.timewhitelist) {
      if (!ApiKey.checkTimeWhitelist(apik.timewhitelist)) {
        await Events.add(data.username, Const.EV_ACTION_LOGIN_APIKEY_TIMENOTWHITELISTED, Const.EV_ENTITY_APIKEY, data.apikey)
        res.status(R.UNAUTHORIZED).send(R.ko('API key not valid'))
        return
      }
    }

    // Get corresponding user
    let user = await PGDB.query(
      'select login, authmethod from users where id = $1',
      [apik.userid]
    )
    user = user.rows[0] || null

    // Mark lastused on API key
    await PGDB.query(
      'update apikeys set lastusedat = $1 where id = $2',
      [new Date(), data.apikey]
    )

    // Add event
    await Events.add(apik.userid, Const.EV_ACTION_LOGIN_APIKEY, Const.EV_ENTITY_APIKEY, data.apikey)

    data.username = user.login
    isapikey = true
  }

  // If a Google OAuth2 token is provided, validate it and get the user
  if (GOAuth2Client && data.googleoauth2token) {
    try {
      // Extract info from ID token
      const ticket = await GOAuth2Client.verifyIdToken({
        idToken: data.googleoauth2token,
        audience: process.env.GOOGLE_CLIENT_ID
      })
      const payload = ticket.getPayload()

      if (!payload?.email) {
        res.status(R.UNAUTHORIZED).send(R.ko('Google OAuth2 authentication failed'))
        return
      }

      // Get corresponding user
      let user = await PGDB.query(
        'select login from users where email = $1',
        [payload.email]
      )
      user = user.rows[0] || null

      if (user === null) {
        await Events.add(payload.email, Const.EV_ACTION_LOGIN_USERNOTFOUND, Const.EV_ENTITY_USER, payload.email)
        res.status(R.UNAUTHORIZED).send(R.ko('Bad user or wrong password'))
        return
      }

      data.username = user.login
      isGoogleToken = true
    } catch (err) {
      res.status(R.UNAUTHORIZED).send(R.ko('Google OAuth2 authentication failed'))
      return
    }
  }

  // To user LDAP:
  // - must not be an API key login
  // - must not be a Google OAuth2 login
  // - if the user exists, it must have LDAP as auth method, otherwise it may have provisioning enabled with LDAP as auth method
  let userex = await PGDB.query(
    'select * from users where login = $1',
    [data.username]
  )
  userex = userex.rows[0] || null
  const checkLdap = !isapikey && !isGoogleToken && ((userex && userex.authmethod === 'ldap') || !userex)

  // Validate user password
  let ldapClient
  if (checkLdap) {
    const ldapConf = Config.get().ldap

    // LDAP authentication
    try {
      const ldapOpts = {
        url: `${ldapConf.url}:${ldapConf.port}`,
        tlsOptions: ldapConf?.tlsOptions
      }

      // Bind to LDAP server for searching user
      try {
        ldapClient = new LDAP.Client(ldapOpts)
        await ldapClient.bind(ldapConf.bindDn, ldapConf.bindPassword)
      } catch (err) {
        res.status(R.UNAUTHORIZED).send(R.ko(err.message))
        return
      }

      // Loop in baseDNs to find user
      let authenticated = false
      let search
      for (const baseDn of ldapConf.baseDn) {
        search = await ldapClient.search(baseDn, {
          filter: `(${ldapConf.userDn}=${data.username})`,
          scope: 'sub'
        })

        // Authenticate user if found
        if (search.searchEntries.length > 0) {
          try {
            await ldapClient.bind(
              `${search.searchEntries[0].dn}`,
              data.password
            )
            authenticated = true
            break
          } catch (err) { }
        }
      }

      if (!authenticated) {
        throw new Error('User not found')
      }

      if (authenticated && !userex && ldapConf.provisioning?.enabled === true) {
        // If provisioning is enabled and user does not exist, create it
        await User.provisionLDAP(
          data.username,
          search.searchEntries[0][ldapConf.provisioning.first_name_attribute || 'givenName'] || '',
          search.searchEntries[0][ldapConf.provisioning.last_name_attribute || 'sn'] || '',
          search.searchEntries[0][ldapConf.provisioning.email_attribute || 'mail'] || '',
          'en_US',
          'ldap',
          '0'
        )
      }
    } catch (err) {
      await Events.add(null, Const.EV_ACTION_LOGINFAILED, Const.EV_ENTITY_USER, data.username)
      res.status(R.UNAUTHORIZED).send(R.ko('Bad user or wrong password'))
      return
    } finally {
      if (ldapClient) {
        ldapClient.unbind()
      }
    }
  }

  // Now we can get the final user
  let user = await PGDB.query(
    'select * from users where login = $1',
    [data.username]
  )
  user = user.rows[0] || null

  // Check user
  if (user === null) {
    await Events.add(data.username, Const.EV_ACTION_LOGIN_USERNOTFOUND, Const.EV_ENTITY_USER, data.username)
    res.status(R.UNAUTHORIZED).send(R.ko('Bad user or wrong password'))
    return
  }

  // Local authentication
  if (!isapikey && !isGoogleToken && user.authmethod === 'local') {
    if (!await Crypt.checkPassword(data.password, user.secret)) {
      await Events.add(null, Const.EV_ACTION_LOGINFAILED, Const.EV_ENTITY_USER, data.username)
      res.status(R.UNAUTHORIZED).send(R.ko('Bad user or wrong password'))
      return
    }
  }

  // Check if system is locked, if not admin
  if (!await Auth.isAdmin(user.id)) {
    const settings = await Settings.get(Const.PW_USER_ADMINID)
    for (const setting of settings) {
      if (setting.setting === Const.SYSTEM_LOCK && setting.value === '1') {
        res.status(R.UNAUTHORIZED).send(R.ko('System is locked, retry later'))
        return
      }
    }
  }

  // Check if user is valid
  if (!user.active) {
    await Events.add(data.username, Const.EV_ACTION_LOGIN_USERNOTVALID, Const.EV_ENTITY_USER, data.username)
    res.status(R.UNAUTHORIZED).send(R.ko('Bad user or wrong password'))
    return
  }

  // API key method check
  if ((!isapikey && user.authmethod === 'apikey') || (isapikey && user.authmethod !== 'apikey')) {
    await Events.add(null, Const.EV_ACTION_LOGINFAILED, Const.EV_ENTITY_USER, data.username)
    res.status(R.UNAUTHORIZED).send(R.ko('Bad user or wrong password'))
    return
  }

  // Create JWT token
  const token = await Auth.createToken(user.id, false)

  // API key metrics
  Metrics.counterInc(isapikey ? Const.METRICS_LOGIN_APIKEYS : Const.METRICS_LOGIN_USERS)
  if (isapikey) {
    Metrics.counterInc(Const.METRICS_LOGIN_APIKEYS_PER_KEY, apikeydescription)
  }

  // Create user tree cache
  await Folder.userTree(user.id)

  await Events.add(user.id, Const.EV_ACTION_LOGIN, Const.EV_ENTITY_USER, user.id)
  res.send(R.ok({ jwt: token }))
}
