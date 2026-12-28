-- Default KMS
insert into kms (id, type, description, config, active, updatedat) values
  ('0197d44b-96b2-7602-9dda-dfed2a59e862', 1, 'Local file key', '{"master_key_path":"/etc/passweaver/passweaver-master-key.txt"}', true, current_timestamp);

-- Default folders
insert into folders (id, description, parent, updatedat) values
  ('0', 'Root folder', null, current_timestamp);

insert into folders (id, description, parent, updatedat) values
  ('P', 'Personal folder root', '0', current_timestamp);

-- Groups
insert into groups (id, description, parent, updatedat) values
  ('0', 'Root group', null, current_timestamp);

insert into groups (id, description, parent, updatedat) values
  ('A', 'Admins', '0', current_timestamp);

insert into groups (id, description, parent, updatedat) values
  ('E', 'Everyone', '0', current_timestamp);

-- Users
insert into users (id, login, lastname, firstname, locale, authmethod, email, secret, secretexpiresat, personalsecret, active, updatedat) values
  ('0', 'admin', 'Admin', null, 'en_US', 'local', 'admin', '$2a$12$YIWFVQ9cU6Xv9Jf4jOz9VeyS7APLpAqmXqKM7ap8CybvJSc7ldLba', '2050-12-31', null, true, current_timestamp);

-- User/groups
-- admin in Admins
insert into groupsmembers (id, userid, groupid, updatedat) values
  (gen_random_uuid(), '0', 'A', current_timestamp);

-- admin in Everyone
insert into groupsmembers (id, userid, groupid, updatedat) values
  (gen_random_uuid(), '0', 'E', current_timestamp);

-- Folders permissions
-- admins read/write on root folder
insert into folderspermissions (id, folderid, groupid, "read", "write", updatedat) values
  (gen_random_uuid(), '0', 'A', true, true, current_timestamp);

-- Item types
insert into itemtypes (id, description, icon, updatedat) values
  (gen_random_uuid(), 'default', 'key', current_timestamp);

-- Initial schema version
insert into schema_version ("version") values (1);