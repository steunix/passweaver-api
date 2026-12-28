-- Replace default KMS
delete from kms where id='0197d44b-96b2-7602-9dda-dfed2a59e862';

insert into kms (id, type, description, config, active, updatedat) values
  ('0197d44b-96b2-7602-9dda-dfed2a59e862', 1, 'Local file key', '{"master_key_path":"/home/runner/work/_temp/key.txt"}', true, current_timestamp);

-- Sample folders
insert into folders (id, description, parent, updatedat) values
  ('sample1', 'Sample folder 1', '0', current_timestamp);

insert into folders (id, description, parent, updatedat) values
  ('sample2', 'Sample folder 2', '0', current_timestamp);

insert into folders (id, description, parent, updatedat) values
  ('sample3', 'Sample folder 3', '0', current_timestamp);

-- Sample users
insert into users (id, login, lastname, firstname, locale, authmethod, email, secret, secretexpiresat, personalsecret, active, updatedat)
  values ('user1', 'user1', 'user1', '', 'en_US', 'local', 'user1', '$2a$12$YIWFVQ9cU6Xv9Jf4jOz9VeyS7APLpAqmXqKM7ap8CybvJSc7ldLba', '2050-12-31', 'null', true, current_timestamp);

insert into users (id, login, lastname, firstname, locale, authmethod, email, secret, secretexpiresat, personalsecret, active, updatedat)
  values ('user2', 'user2', 'user2', '', 'en_US', 'local', 'user2', '$2a$12$YIWFVQ9cU6Xv9Jf4jOz9VeyS7APLpAqmXqKM7ap8CybvJSc7ldLba', '2050-12-31', 'null', true, current_timestamp);

-- Users to Everyone
insert into groupsmembers (id, userid, groupid, updatedat) values
  (gen_random_uuid(), 'user1', 'E', current_timestamp);

insert into groupsmembers (id, userid, groupid, updatedat) values
  (gen_random_uuid(), 'user2', 'E', current_timestamp);

-- Personal folders
insert into folders (id, description, parent, personal, userid, updatedat) values
  ('user1', 'Personal folder for user1', 'P', true, 'user1', current_timestamp);

insert into folders (id, description, parent, personal, userid, updatedat) values
  ('user2', 'Personal folder for user2', 'P', true, 'user2', current_timestamp);

-- Add rw persmissions for sample1 folder
insert into folderspermissions (id, folderid, groupid, "read", "write", updatedat) values
  (gen_random_uuid(), 'sample1', 'E', true, true, current_timestamp);
